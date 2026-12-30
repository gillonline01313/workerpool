// Client notices: important IRCC information (rule changes, requests, deadlines, fees) sent to clients as an HTML email
// from their RCIC. Admin → Client notices (admin/notices.js); the client's page is /cn/TOKEN → /notice/?t=TOKEN.
//
// - Recipients come from the console's global search (functions/api/admin globalSearch), grouped by person, then one of
//   that person's services (about to start, in process, completed). Every recipient has their own RCIC, link and receipts.
//   Partner firms' clients aren't offered: they are written to by their firm.
// - One notice = subject, HTML message, links and documents. It can be saved as a draft; once sent to someone its content
//   can't change (it is the record of what they got), but it can be sent to more clients, or copied to a new notice.
// - The email comes from "RCIC | Firm · powered by WorkerPool Canada" (functions/_rcic.js), replies go to
//   info@workerpool.ca and the RCIC's own email (from their profile).
// - Receipts per client: delivery (Resend), email opened (image), page viewed, each link clicked, each document
//   downloaded, and "I've read this" when the notice asks for it. Clients who haven't confirmed can be sent a reminder
//   (one by one or all at once, never by itself), from the same RCIC, with a copy to the RCIC.
// - Questions: the client writes on their page. That starts a client chat (cc_links, admin → Chats) for this notice only,
//   so a forwarded notice never opens the client's other chats. Alerts and replies work as for every client chat.
// Tables cn_notices, cn_docs, cn_sends, cn_hits are created automatically; documents: RESUMES R2 bucket under notices/.
import { json, readJson, str, isEmail, randomToken, fileName, fileCheck, fileResponse, toBase64 } from "../../_lib.js";
import { rcicTables, rcicList, rcicGet, rcicFromName, rcicReplyTo, rcicCopy, resendPost, quotedFrom } from "../../_rcic.js";
import { ccAddMsg } from "../../_chat_core.js";
import { tgClientChat } from "../../_telegram.js";
import { adminEvent } from "../../_admin_push.js";
import { scopeOf } from "../../_scope.js";
import { globalSearch } from "../admin/[[path]].js";
import { ensure as chatTables, notifyAdmin } from "../cchat/[[path]].js";
import { FORMS } from "../../../assets/intake-config.js";
import { cleanHtml, linksIn, isWeb, noticeMail, reminderMail, fill } from "../../_notice_mail.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const linkOf = (env, token) => `${site(env)}/cn/${token}`;
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
// A client's email reply reaches both WorkerPool (info@) and the RCIC, when the RCIC's profile has an email.
const replyTo = (env, rc) => [].concat(rcicReplyTo(env, rc));
const STAGES = { starting: "About to start", active: "In process", done: "Completed" };
const MAX_ATTACH = 15 * 1024 * 1024;

const readyDbs = new WeakSet();
export async function noticeTables(env) {
  if (!env.DB || readyDbs.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS cn_notices (id TEXT PRIMARY KEY, subject TEXT, category TEXT, html TEXT, links TEXT, attach INTEGER DEFAULT 0, ack INTEGER DEFAULT 1,
      recips TEXT, created TEXT, updated TEXT, sent_at TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS cn_docs (id TEXT PRIMARY KEY, notice_id TEXT NOT NULL, name TEXT, orig_name TEXT, type TEXT, size INTEGER, r2_key TEXT, created TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS cn_docs_n ON cn_docs (notice_id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS cn_sends (id TEXT PRIMARY KEY, notice_id TEXT NOT NULL, token TEXT NOT NULL, track TEXT NOT NULL, name TEXT, email TEXT, phone TEXT,
      service TEXT, stage TEXT, src TEXT, rcic_id TEXT, at TEXT, emailed INTEGER DEFAULT 0, resend_id TEXT, email_state TEXT, state_at TEXT, opened_at TEXT, opens INTEGER DEFAULT 0,
      viewed_at TEXT, views INTEGER DEFAULT 0, last_view TEXT, acked_at TEXT, chat_id TEXT, withdrawn_at TEXT)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS cn_sends_token ON cn_sends (token)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS cn_sends_track ON cn_sends (track)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS cn_sends_once ON cn_sends (notice_id, email)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS cn_sends_email ON cn_sends (email)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS cn_hits (send_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, first_at TEXT, last_at TEXT, n INTEGER DEFAULT 1, PRIMARY KEY (send_id, kind, ref))`),
  ]);
  for (const c of ["reminders INTEGER DEFAULT 0", "reminded_at TEXT"]) { try { await env.DB.prepare(`ALTER TABLE cn_sends ADD COLUMN ${c}`).run(); } catch {} }   // already there
  await rcicTables(env);
  readyDbs.add(env.DB);
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  const route = (params.path || []).join("/"), m = request.method;
  try {
    await noticeTables(env);
    if (route.startsWith("admin/")) {
      const sc = await scopeOf(request, env);
      if (!sc || !sc.admin) return json({ ok: false, error: "Wrong admin key." }, 401);
      return await admin(ctx, route.slice(6), m);
    }
    return await client(ctx, route, m);
  } catch (e) {
    console.error("notices", route, e && e.message);   // never log request bodies
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

/* ======================= client (the link's token is the key) ======================= */
const TOKEN = /^[A-Za-z0-9_-]{16,60}$/;
const hit = (env, sendId, kind, ref) => env.DB.prepare(`INSERT INTO cn_hits (send_id, kind, ref, first_at, last_at) VALUES (?1, ?2, ?3, ?4, ?4)
  ON CONFLICT(send_id, kind, ref) DO UPDATE SET last_at = excluded.last_at, n = n + 1`).bind(sendId, kind, ref, now()).run();
const docsOf = async (env, id) => (await env.DB.prepare(`SELECT * FROM cn_docs WHERE notice_id = ?1 ORDER BY created`).bind(id).all()).results;
const ext = (n) => ((String(n).match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase();
const dlName = (d) => { const e = ext(d.orig_name), b = String(d.name || "document").replace(/[^\w .()\-]/g, "_").slice(0, 100); return e && !b.toLowerCase().endsWith("." + e) ? `${b}.${e}` : b; };
const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));
const page = (text, status) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

async function client({ request, env, waitUntil }, route, m) {
  const url = new URL(request.url), later = async (p) => { p = p.catch(() => {}); if (waitUntil) waitUntil(p); else await p; };
  if (route === "open" && m === "GET") {   // the image in the email
    const k = url.searchParams.get("k") || "";
    if (TOKEN.test(k)) await later(env.DB.prepare(`UPDATE cn_sends SET opened_at = COALESCE(opened_at, ?1), opens = opens + 1 WHERE track = ?2`).bind(now(), k).run());
    return new Response(GIF, { headers: { "content-type": "image/gif", "cache-control": "no-store, no-cache, must-revalidate, max-age=0" } });
  }
  if (route === "go" && (m === "GET" || m === "HEAD")) {   // a link in the message: only addresses saved with the notice
    const k = url.searchParams.get("k") || "", i = parseInt(url.searchParams.get("l"), 10);
    const s = TOKEN.test(k) && await env.DB.prepare(`SELECT s.id, n.links FROM cn_sends s JOIN cn_notices n ON n.id = s.notice_id WHERE s.track = ?1`).bind(k).first();
    const l = s && parse(s.links, [])[i];
    if (!l || !isWeb(l.url)) return page("This link isn't valid any more. Open the message from your email again.", 404);
    if (m === "GET") await later(hit(env, s.id, "link", l.url));
    return new Response(null, { status: 302, headers: { location: l.url, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  }
  let b = null;
  if (m === "POST") { b = await readJson(request, 12000); if (!b) return json({ ok: false, error: "Invalid request." }, 400); }
  const t = String(url.searchParams.get("t") || (b && b.t) || "");
  const s = TOKEN.test(t) ? await env.DB.prepare(`SELECT * FROM cn_sends WHERE token = ?1`).bind(t).first() : null;
  if (!s) return json({ ok: false, error: "This link isn't valid. Check you copied all of it, or contact us for a new one." }, 404);
  if (s.withdrawn_at) return json({ ok: false, error: "This message was withdrawn. Contact us at info@workerpool.ca if you have a question." }, 410);
  const n = await env.DB.prepare(`SELECT * FROM cn_notices WHERE id = ?1`).bind(s.notice_id).first();
  if (!n) return json({ ok: false, error: "This message is no longer available." }, 404);

  if (route === "view" && m === "GET") {
    const at = now(), rc = await rcicGet(env, s.rcic_id), links = parse(n.links, []);
    await env.DB.prepare(`UPDATE cn_sends SET viewed_at = COALESCE(viewed_at, ?1), last_view = ?1, views = views + 1 WHERE id = ?2`).bind(at, s.id).run();
    const chat = s.chat_id ? await env.DB.prepare(`SELECT id, token, state FROM cc_links WHERE id = ?1`).bind(s.chat_id).first() : null;
    const msgs = chat && chat.state === "active" ? (await env.DB.prepare(`SELECT sender, kind, body, file_name, created FROM cc_msgs WHERE link_id = ?1 ORDER BY id DESC LIMIT 30`).bind(chat.id).all()).results.reverse() : [];
    return json({ ok: true, name: s.name, first: first(s.name), service: s.service || "", at: s.at, subject: fill(n.subject, s), category: n.category || "", html: fill(n.html, s, true),
      links: links.map((l, i) => ({ ...l, go: `/api/notices/go?k=${s.track}&l=${i}` })),
      docs: (await docsOf(env, n.id)).map((d) => ({ id: d.id, name: d.name, size: d.size })), ack: !!n.ack, acked_at: s.acked_at,
      rcic: rc ? { name: rc.name, firm: rc.firm, licence: rc.licence } : null, chat: chat && chat.state === "active" ? `/c/${chat.token}` : "", messages: msgs });
  }
  if (route === "doc" && m === "GET") {
    const d = await env.DB.prepare(`SELECT * FROM cn_docs WHERE id = ?1 AND notice_id = ?2`).bind(str(url.searchParams.get("id"), 64), n.id).first();
    const o = d && env.RESUMES ? await env.RESUMES.get(d.r2_key) : null;
    if (!o) return json({ ok: false, error: "Document not found." }, 404);
    await hit(env, s.id, "doc", d.id);
    return fileResponse(o, dlName(d), d.type);
  }
  if (route === "ack" && m === "POST") {
    const at = now(), r = await env.DB.prepare(`UPDATE cn_sends SET acked_at = ?1 WHERE id = ?2 AND acked_at IS NULL`).bind(at, s.id).run();
    if (r.meta.changes) await later(adminEvent(env, "notices", { title: `✅ ${s.name} confirmed reading`, body: fill(n.subject, s), url: `/admin/#notices=${n.id}`, group: { key: "cn:" + n.id, minutes: 15 } }));
    return json({ ok: true, acked_at: s.acked_at || at });
  }
  if (route === "ask" && m === "POST") {   // a question, or (no message) just open the chat
    const q = str(b.message, 4000);
    const chat = await chatFor(env, n, s);
    if (chat.state !== "active") return json({ ok: false, error: "This chat was closed. Email info@workerpool.ca and we'll help you." }, 410);
    if (q) {
      const c = await env.DB.prepare(`SELECT COUNT(*) AS n FROM cc_msgs WHERE link_id = ?1 AND sender = 'client' AND created > ?2`).bind(chat.id, new Date(Date.now() - 6e5).toISOString()).first();
      if (c.n >= 20) return json({ ok: false, error: "You're sending messages too fast. Wait a few minutes." }, 429);
      await ccAddMsg(env, chat, "client", { body: q });
      await later(Promise.all([notifyAdmin(env, chat, q), tgClientChat(env, chat, { text: q })]));
    }
    return json({ ok: true, chat: `/c/${chat.token}`, at: now() });
  }
  return json({ ok: false, error: "Unknown request." }, 404);
}
// The notice's own chat with this client (made with their first question). The claim on chat_id keeps two quick taps to one chat.
async function chatFor(env, n, s) {
  await chatTables(env);
  try { await env.DB.prepare(`ALTER TABLE cc_links ADD COLUMN rcic_id TEXT`).run(); } catch {}   // already there, except on a new database
  const get = (id) => env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1`).bind(id).first();
  const old = s.chat_id && await get(s.chat_id); if (old) return old;
  const id = uid(), at = now(), about = `Notice: ${fill(n.subject, s)}${s.service ? " · " + s.service : ""}`.slice(0, 200);
  await env.DB.prepare(`INSERT INTO cc_links (id, token, name, phone, email, about, state, created, updated, partner_id, rcic_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', ?7, ?7, '', ?8)`)
    .bind(id, randomToken().slice(0, 32), s.name, s.phone || null, s.email, about, at, s.rcic_id || null).run();
  const r = await env.DB.prepare(`UPDATE cn_sends SET chat_id = ?1 WHERE id = ?2 AND COALESCE(chat_id, '') = ?3`).bind(id, s.id, s.chat_id || "").run();
  if (!r.meta.changes) { await env.DB.prepare(`DELETE FROM cc_links WHERE id = ?1`).bind(id).run(); return get((await env.DB.prepare(`SELECT chat_id FROM cn_sends WHERE id = ?1`).bind(s.id).first()).chat_id); }
  return get(id);
}

/* ======================= admin ======================= */
async function resendGet(env, id) {
  try { const r = await fetch(`https://api.resend.com/emails/${id}`, { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } }); return r.ok ? await r.json() : null; } catch { return null; }
}
const UNREAD = `(SELECT COUNT(*) FROM cc_msgs m JOIN cc_links l ON l.id = m.link_id WHERE l.id = s.chat_id AND m.sender = 'client' AND m.id > l.admin_read)`;

async function admin({ request, env }, route, m) {
  const url = new URL(request.url), G = (k, n = 80) => str(url.searchParams.get(k) || "", n);
  let b = null;
  if (m === "POST" && route !== "upload") { b = await readJson(request, 400000); if (!b) return json({ ok: false, error: "That message is too large. Take out pasted pictures or shorten it." }, 400); }
  const notice = (id) => env.DB.prepare(`SELECT * FROM cn_notices WHERE id = ?1`).bind(str(id, 64)).first();
  const sentCount = async (id) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM cn_sends WHERE notice_id = ?1`).bind(id).first()).n;

  if (route === "list" && m === "GET") {
    await chatTables(env);
    const rows = (await env.DB.prepare(`SELECT n.id, n.subject, n.category, n.created, n.updated, n.sent_at, n.recips, n.ack FROM cn_notices n ORDER BY COALESCE(n.sent_at, n.updated) DESC LIMIT 500`).all()).results;
    const sends = (await env.DB.prepare(`SELECT s.notice_id, s.name, s.email, s.service, s.stage, s.emailed, s.email_state, s.opened_at, s.viewed_at, s.acked_at, s.withdrawn_at, s.chat_id, ${UNREAD} AS unread FROM cn_sends s ORDER BY s.at DESC LIMIT 10000`).all()).results;
    return json({ ok: true, stages: STAGES, rcics: await rcicList(env), rows: rows.map((r) => ({ ...r, recips: parse(r.recips, []).length, sends: sends.filter((s) => s.notice_id === r.id) })) });
  }
  if (route === "badge" && m === "GET") {
    await chatTables(env);
    const r = await env.DB.prepare(`SELECT COALESCE(SUM(${UNREAD} > 0), 0) AS n FROM cn_sends s WHERE s.chat_id IS NOT NULL`).first();
    return json({ ok: true, questions: r.n });
  }
  if (route === "people" && m === "GET") return json({ ok: true, rows: await people(env, G("q")) });
  if (route === "services" && m === "GET") return json({ ok: true, rows: await services(env, G("email", 160).toLowerCase()) });

  if (route === "notice" && m === "GET") {
    await chatTables(env);
    const n = await notice(G("id")); if (!n) return json({ ok: false, error: "Notice not found." }, 404);
    const sends = (await env.DB.prepare(`SELECT s.*, ${UNREAD} AS unread, (SELECT COUNT(*) FROM cc_msgs m WHERE m.link_id = s.chat_id AND m.sender = 'client') AS asked FROM cn_sends s WHERE s.notice_id = ?1 ORDER BY s.at DESC`).bind(n.id).all()).results;
    // what Resend says about recent emails (delivered, bounced …), a few at a time
    const fresh = sends.filter((s) => s.resend_id && !["bounced", "complained", "failed"].includes(s.email_state) && Date.now() - Date.parse(s.at) < 14 * 864e5 && (!s.state_at || Date.now() - Date.parse(s.state_at) > 60000))
      .sort((a, c) => (a.state_at || "").localeCompare(c.state_at || "")).slice(0, 5);
    if (fresh.length && env.RESEND_API_KEY) {
      const at = now(), got = await Promise.all(fresh.map((s) => resendGet(env, s.resend_id)));
      await env.DB.batch(fresh.map((s, i) => { s.email_state = (got[i] && got[i].last_event) || s.email_state; return env.DB.prepare(`UPDATE cn_sends SET email_state = ?1, state_at = ?2 WHERE id = ?3`).bind(s.email_state, at, s.id); }));
    }
    const hits = (await env.DB.prepare(`SELECT h.* FROM cn_hits h JOIN cn_sends s ON s.id = h.send_id WHERE s.notice_id = ?1`).bind(n.id).all()).results;
    return json({ ok: true, stages: STAGES, rcics: await rcicList(env), notice: { ...n, links: parse(n.links, []), recips: parse(n.recips, []) }, docs: (await docsOf(env, n.id)).map(({ r2_key, ...d }) => d),
      sends: sends.map(({ token, track, ...s }) => ({ ...s, link: linkOf(env, token), hits: hits.filter((h) => h.send_id === s.id) })) });
  }
  // Save a draft: { id?, subject, category, html, links: [{ url, label }] (extra ones), attach, ack, recips }
  if (route === "save" && m === "POST") {
    let n = b.id ? await notice(b.id) : null;
    if (b.id && !n) return json({ ok: false, error: "Notice not found." }, 404);
    const recips = JSON.stringify((Array.isArray(b.recips) ? b.recips : []).slice(0, 100).map(recip)), at = now();
    if (n && await sentCount(n.id)) {   // already with a client: only who gets it next can change
      await env.DB.prepare(`UPDATE cn_notices SET recips = ?1, updated = ?2 WHERE id = ?3`).bind(recips, at, n.id).run();
      return json({ ok: true, id: n.id, locked: true });
    }
    const html = cleanHtml(b.html), extra = [];
    for (const l of (Array.isArray(b.links) ? b.links : []).slice(0, 30)) {
      const u = str(l && l.url, 1500); if (!u) continue;
      if (!isWeb(u)) return json({ ok: false, error: `This link isn't a web address (https://…): ${u.slice(0, 80)}` }, 400);
      if (!extra.some((x) => x.url === u)) extra.push({ url: u, label: str(l.label, 160) || u, extra: true });
    }
    const links = [...extra, ...linksIn(html).filter((l) => !extra.some((x) => x.url === l.url))];
    const id = n ? n.id : uid();
    await env.DB.prepare(`INSERT INTO cn_notices (id, subject, category, html, links, attach, ack, recips, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
      ON CONFLICT(id) DO UPDATE SET subject = excluded.subject, category = excluded.category, html = excluded.html, links = excluded.links, attach = excluded.attach, ack = excluded.ack, recips = excluded.recips, updated = excluded.updated`)
      .bind(id, str(b.subject, 200), str(b.category, 60), html, JSON.stringify(links), b.attach ? 1 : 0, b.ack === false ? 0 : 1, recips, at).run();
    return json({ ok: true, id, links });
  }
  if (route === "upload" && m === "POST") {
    if (!env.RESUMES) return json({ ok: false, error: "File storage (RESUMES) isn't connected." }, 503);
    const n = await notice(G("id")); if (!n) return json({ ok: false, error: "Notice not found." }, 404);
    if (await sentCount(n.id)) return json({ ok: false, error: "This notice was already sent, so its documents can't change." }, 409);
    if ((await docsOf(env, n.id)).length >= 15) return json({ ok: false, error: "A notice can have up to 15 documents." }, 400);
    const orig = fileName(request), buf = await request.arrayBuffer(), chk = fileCheck(orig, buf);
    if (chk.error) return json({ ok: false, error: chk.error }, 400);
    const id = uid(), key = `notices/${n.id}/${id}.${chk.ext}`, name = orig.replace(/\.[a-z0-9]+$/i, "");
    await env.RESUMES.put(key, buf, { httpMetadata: { contentType: chk.type } });
    await env.DB.prepare(`INSERT INTO cn_docs (id, notice_id, name, orig_name, type, size, r2_key, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`).bind(id, n.id, name, orig, chk.type, buf.byteLength, key, now()).run();
    return json({ ok: true, doc: { id, name, orig_name: orig, size: buf.byteLength, type: chk.type } });
  }
  if (route === "doc" && m === "GET") {
    const d = await env.DB.prepare(`SELECT * FROM cn_docs WHERE id = ?1`).bind(G("id")).first(), o = d && env.RESUMES ? await env.RESUMES.get(d.r2_key) : null;
    return o ? fileResponse(o, dlName(d), d.type) : json({ ok: false, error: "Document not found." }, 404);
  }
  if ((route === "doc-name" || route === "doc-remove") && m === "POST") {
    const d = await env.DB.prepare(`SELECT * FROM cn_docs WHERE id = ?1`).bind(str(b.id, 64)).first();
    if (!d) return json({ ok: false, error: "Document not found." }, 404);
    if (await sentCount(d.notice_id)) return json({ ok: false, error: "This notice was already sent, so its documents can't change." }, 409);
    if (route === "doc-name") await env.DB.prepare(`UPDATE cn_docs SET name = ?1 WHERE id = ?2`).bind(str(b.name, 120).replace(/[\r\n<>]/g, " ") || d.name, d.id).run();
    else { await env.DB.prepare(`DELETE FROM cn_docs WHERE id = ?1`).bind(d.id).run(); if (env.RESUMES) await env.RESUMES.delete(d.r2_key).catch(() => {}); }
    return json({ ok: true });
  }
  if (route === "preview" && m === "POST") {   // the exact email, for one recipient; nothing is saved, sent or counted
    const n = await notice(b.id); if (!n) return json({ ok: false, error: "Notice not found." }, 404);
    const r = recip(b.to || {}), rc = await rcicGet(env, r.rcic), links = parse(n.links, []);
    const mail = noticeMail({ n, r, rc, links, docs: await docsOf(env, n.id), url: site(env) + "/", goUrl: (i) => links[i].url, docUrl: () => site(env) + "/", pixel: "" });
    return json({ ok: true, html: mail.html, from: rc ? rcicFromName(rc) : "WorkerPool", reply: replyTo(env, rc), subject: fill(n.subject, r) });
  }
  // Send to one client: { id, to: { name, email, phone, service, stage, src, rcic } }. The admin screen calls this once per client.
  if (route === "send" && m === "POST") {
    const n = await notice(b.id); if (!n) return json({ ok: false, error: "Notice not found." }, 404);
    const r = recip(b.to || {});
    if (!n.subject) return json({ ok: false, error: "Add a subject." }, 400);
    if (!n.html || !n.html.replace(/<[^>]*>|&nbsp;|\s/g, "")) return json({ ok: false, error: "Write the message." }, 400);
    if (!r.name) return json({ ok: false, error: "Enter the client's name." }, 400);
    if (!isEmail(r.email)) return json({ ok: false, error: `${r.name} needs a valid email.` }, 400);
    if (!r.service) return json({ ok: false, error: `Choose the service for ${r.name}.` }, 400);
    const rc = r.rcic && r.rcic !== "none" ? await rcicGet(env, r.rcic) : null;
    if (r.rcic !== "none" && !rc) return json({ ok: false, error: `Choose the RCIC for ${r.name} (or No RCIC).` }, 400);
    if (!env.RESEND_API_KEY) return json({ ok: false, error: "Email sending (Resend) isn't connected." }, 503);
    const at = now(), links = parse(n.links, []), docs = await docsOf(env, n.id);
    let s = await env.DB.prepare(`SELECT * FROM cn_sends WHERE notice_id = ?1 AND email = ?2`).bind(n.id, r.email).first();
    if (s && s.emailed) return json({ ok: false, already: true, error: `${s.name} (${s.email}) already got this notice.` }, 409);
    if (s) await env.DB.prepare(`UPDATE cn_sends SET name = ?1, phone = ?2, service = ?3, stage = ?4, src = ?5, rcic_id = ?6, at = ?7 WHERE id = ?8`).bind(r.name, r.phone || null, r.service, r.stage, r.src || null, rc ? rc.id : null, at, s.id).run();
    else {
      s = { id: uid(), token: randomToken().slice(0, 32), track: randomToken().slice(0, 32) };
      const ins = await env.DB.prepare(`INSERT OR IGNORE INTO cn_sends (id, notice_id, token, track, name, email, phone, service, stage, src, rcic_id, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`)
        .bind(s.id, n.id, s.token, s.track, r.name, r.email, r.phone || null, r.service, r.stage, r.src || null, rc ? rc.id : null, at).run();
      if (!ins.meta.changes) return json({ ok: false, already: true, error: `${r.name} is already being sent this notice.` }, 409);
    }
    const mail = noticeMail({ n, r, rc, links, docs, url: linkOf(env, s.token), goUrl: (i) => `${site(env)}/api/notices/go?k=${s.track}&l=${i}`,
      docUrl: (d) => `${site(env)}/api/notices/doc?t=${s.token}&id=${d.id}`, pixel: `${site(env)}/api/notices/open?k=${s.track}` });
    const attachments = [];
    if (n.attach && env.RESUMES && docs.reduce((a, d) => a + d.size, 0) <= MAX_ATTACH) for (const d of docs) { const o = await env.RESUMES.get(d.r2_key); if (o) attachments.push({ filename: dlName(d), content: toBase64(await o.arrayBuffer()) }); }
    const base = env.MAIL_FROM || "WorkerPool <noreply@workerpool.ca>", addr = (base.match(/<([^>]+)>/) || [, base])[1];
    let ok = false, rid = null, why = "unknown";
    try {
      const x = await resendPost( { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `cn-${s.id}` },
        body: JSON.stringify({ from: rc ? quotedFrom(rcicFromName(rc), addr) : base, to: [r.email], subject: fill(n.subject, r).replace(/[\r\n]+/g, " "), html: mail.html, text: mail.text, reply_to: replyTo(env, rc), ...(attachments.length ? { attachments } : {}) }) });
      const j = await x.json().catch(() => ({})); ok = x.ok; rid = j.id || null; why = x.status === 429 ? "busy" : x.status >= 500 ? "unknown" : "refused";
    } catch {}
    // refused: nothing went out, so forget it. No clear answer: keep the row, so a retry has the same links and key (never two emails).
    if (!ok) { if (why !== "unknown") await env.DB.prepare(`DELETE FROM cn_sends WHERE id = ?1 AND emailed = 0`).bind(s.id).run(); return json({ ok: false, busy: why === "busy", error: `The email to ${r.name} couldn't be sent. Try again.` }, why === "busy" ? 429 : 502); }
    const left = parse(n.recips, []).filter((x) => x.email !== r.email);
    await env.DB.batch([
      env.DB.prepare(`UPDATE cn_sends SET emailed = 1, resend_id = ?1, email_state = 'sent' WHERE id = ?2`).bind(rid, s.id),
      env.DB.prepare(`UPDATE cn_notices SET sent_at = ?1, updated = ?1, recips = ?2 WHERE id = ?3`).bind(at, JSON.stringify(left), n.id),
    ]);
    // the RCIC's copy: the plain web addresses instead of the client's tracked ones, and no private page link
    if (rc) { const c = noticeMail({ n, r, rc, links, docs, url: linkOf(env, s.token), goUrl: (i) => links[i].url, docUrl: () => linkOf(env, s.token), pixel: "" });
      await rcicCopy(env, rc, { to: r.email, subject: fill(n.subject, r).replace(/[\r\n]+/g, " "), text: c.text, attachments, idem: `cn-${s.id}-rcic` }); }
    return json({ ok: true, link: linkOf(env, s.token) });
  }
  // Ask one client again to confirm they read it: { send, again? }. Nothing goes to someone who confirmed, was withdrawn or
  // bounced; within a day of the last reminder only with again. The count is claimed first, so two presses send one email.
  if (route === "remind" && m === "POST") {
    const s = await env.DB.prepare(`SELECT * FROM cn_sends WHERE id = ?1`).bind(str(b.send, 64)).first(), n = s && await notice(s.notice_id);
    const no = (error, status = 409, more = {}) => json({ ok: false, error, ...more }, status);
    if (!n) return no("Not found.", 404);
    if (!n.ack) return no("This notice doesn't ask clients to confirm.", 400);
    if (s.acked_at) return no(`${s.name} already confirmed.`, 409, { already: true });
    if (s.withdrawn_at) return no(`This notice was withdrawn from ${s.name}.`);
    if (!s.emailed) return no(`The notice to ${s.name} isn't confirmed as sent. Send it first.`);
    if (/bounced|failed|suppressed|complained/.test(s.email_state || "")) return no(`Emails to ${s.email} aren't being accepted. Check the address, or contact ${s.name} another way.`);
    if (s.reminded_at && !b.again && Date.now() - Date.parse(s.reminded_at) < 864e5) return no(`${s.name} was reminded less than a day ago.`, 409, { recent: true });
    if (!env.RESEND_API_KEY) return no("Email sending (Resend) isn't connected.", 503);
    const at = now(), k = s.reminders || 0;
    const claim = await env.DB.prepare(`UPDATE cn_sends SET reminders = ?1, reminded_at = ?2 WHERE id = ?3 AND COALESCE(reminders, 0) = ?4 AND acked_at IS NULL AND withdrawn_at IS NULL`).bind(k + 1, at, s.id, k).run();
    if (!claim.meta.changes) return no(`${s.name} was just reminded or has just confirmed.`, 409, { recent: true });
    const rc = s.rcic_id ? await rcicGet(env, s.rcic_id) : null, mail = reminderMail({ n, r: s, rc, url: linkOf(env, s.token), sentAt: s.at });
    const base = env.MAIL_FROM || "WorkerPool <noreply@workerpool.ca>", addr = (base.match(/<([^>]+)>/) || [, base])[1];
    let ok = false, busy = false;
    try {
      const x = await resendPost({ method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `cn-${s.id}-r${k + 1}` },
        body: JSON.stringify({ from: rc ? quotedFrom(rcicFromName(rc), addr) : base, to: [s.email], subject: mail.subject, html: mail.html, text: mail.text, reply_to: replyTo(env, rc) }) });
      ok = x.ok; busy = x.status === 429;
    } catch {}
    if (!ok) {   // not sent: give the count back
      await env.DB.prepare(`UPDATE cn_sends SET reminders = ?1, reminded_at = ?2 WHERE id = ?3 AND reminders = ?4`).bind(k, s.reminded_at || null, s.id, k + 1).run();
      return no(`The reminder to ${s.name} couldn't be sent. Try again.`, busy ? 429 : 502, { busy });
    }
    if (rc) await rcicCopy(env, rc, { to: s.email, subject: mail.subject, text: mail.text, idem: `cn-${s.id}-r${k + 1}-rcic` });
    return json({ ok: true, reminded_at: at, reminders: k + 1 });
  }
  if (route === "withdraw" && m === "POST") {   // the client's page, documents and questions stop; the email in their inbox stays
    const r = await env.DB.prepare(`UPDATE cn_sends SET withdrawn_at = ?1 WHERE id = ?2`).bind(b.on === false ? null : now(), str(b.send, 64)).run();
    return r.meta.changes ? json({ ok: true }) : json({ ok: false, error: "Not found." }, 404);
  }
  if (route === "copy" && m === "POST") {   // same content in a new draft
    const n = await notice(b.id); if (!n) return json({ ok: false, error: "Notice not found." }, 404);
    const id = uid(), at = now();
    await env.DB.prepare(`INSERT INTO cn_notices (id, subject, category, html, links, attach, ack, recips, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, '[]', ?8, ?8)`).bind(id, n.subject, n.category, n.html, n.links, n.attach, n.ack, at).run();
    for (const d of await docsOf(env, n.id)) {
      const o = env.RESUMES && await env.RESUMES.get(d.r2_key); if (!o) continue;
      const did = uid(), key = `notices/${id}/${did}.${ext(d.orig_name)}`;
      await env.RESUMES.put(key, await o.arrayBuffer(), { httpMetadata: { contentType: d.type } });
      await env.DB.prepare(`INSERT INTO cn_docs (id, notice_id, name, orig_name, type, size, r2_key, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`).bind(did, id, d.name, d.orig_name, d.type, d.size, key, now()).run();
    }
    return json({ ok: true, id });
  }
  if (route === "delete" && m === "POST") {   // drafts only: a sent notice is the record of what the client got
    const n = await notice(b.id); if (!n) return json({ ok: false, error: "Notice not found." }, 404);
    if (await sentCount(n.id)) return json({ ok: false, error: "This notice was sent, so it stays on record. You can withdraw it from a client instead." }, 409);
    if (env.RESUMES) for (const d of await docsOf(env, n.id)) await env.RESUMES.delete(d.r2_key).catch(() => {});
    await env.DB.batch([env.DB.prepare(`DELETE FROM cn_docs WHERE notice_id = ?1`).bind(n.id), env.DB.prepare(`DELETE FROM cn_notices WHERE id = ?1`).bind(n.id)]);
    return json({ ok: true });
  }
  return json({ ok: false, error: "Unknown action." }, 404);
}
const recip = (r) => ({ name: str(r && r.name, 120), email: str(r && r.email, 160).toLowerCase(), phone: str(r && r.phone, 40), service: str(r && r.service, 160), stage: STAGES[r && r.stage] ? r.stage : "active", src: str(r && r.src, 90), rcic: str(r && r.rcic, 40) });

/* ---------- people and their services ---------- */
const stageOf = {
  crm: (s) => (["done"].includes(s) ? "done" : ["in-progress", "submitted"].includes(s) ? "active" : ["lost", "cancelled", "refunded"].includes(s) ? "done" : "starting"),
  intake: (s) => (s === "submitted" ? "active" : "starting"), quick: (s) => (s === "submitted" ? "active" : "starting"),
  fstatus: (s) => (["approved", "refused", "withdrawn"].includes(s) ? "done" : "active"), review: () => "active", leads: () => "starting", esign: (s) => (s === "completed" ? "active" : "starting"),
};
// One SELECT per kind of record; {W} is the filter. WorkerPool's own clients only (no partner firm's).
const NOFIRM = (c) => `COALESCE(${c}, '') = ''`;
const SRC = {
  crm: `SELECT id, name, email, phone, service, status, NULL AS rcic, rcic_name, COALESCE(updated, created) AS at FROM crm_contacts WHERE ${NOFIRM("partner_id")} AND {W}`,
  intake: `SELECT i.id, COALESCE(NULLIF(TRIM(COALESCE(json_extract(i.data,'$.personal.given_names'),'') || ' ' || COALESCE(json_extract(i.data,'$.personal.family_name'),'')), ''), u.name) AS name,
      u.email AS email, u.phone AS phone, i.form_key AS service, i.status, i.rcic_id AS rcic, COALESCE(i.submitted, i.updated, i.created) AS at FROM intakes i JOIN users u ON u.id = i.user_id WHERE ${NOFIRM("i.partner_id")} AND {W}`,
  "tool:intake": `SELECT code AS id, label AS name, email, NULL AS phone, form_key AS service, 'invited' AS status, rcic_id AS rcic, created AS at FROM intake_invites WHERE ${NOFIRM("partner_id")} AND archived = 0 AND NOT EXISTS (SELECT 1 FROM intakes x WHERE x.invite_code = intake_invites.code) AND {W}`,
  quick: `SELECT id, name, email, phone, json_extract(spec,'$.title') AS service, state AS status, rcic_id AS rcic, COALESCE(updated, created) AS at FROM quick_forms WHERE ${NOFIRM("partner_id")} AND {W}`,
  review: `SELECT id, client_name AS name, client_email AS email, client_phone AS phone, title AS service, status, rcic_id AS rcic, json_extract(rcic,'$.name') AS rcic_name, COALESCE(updated, created) AS at FROM fr_reviews WHERE ${NOFIRM("partner_id")} AND {W}`,
  fstatus: `SELECT id, name, email, phone, title AS service, status, rcic_id AS rcic, COALESCE(last_update, created) AS at FROM fs_files WHERE ${NOFIRM("partner_id")} AND {W}`,
  leads: `SELECT id, client_name AS name, email, phone, service, status, NULL AS rcic, rcic_name, COALESCE(updated, created) AS at FROM leads WHERE {W}`,
  esign: `SELECT e.id, r.name, r.email, NULL AS phone, e.title AS service, e.status, e.rcic_id AS rcic, COALESCE(e.updated, e.created) AS at FROM esign_recipients r JOIN esign_envelopes e ON e.id = r.env_id WHERE e.owner = 'admin' AND r.role <> 'cc' AND {W}`,
  cchat: `SELECT id, name, email, phone, NULL AS service, state AS status, rcic_id AS rcic, created AS at FROM cc_links WHERE ${NOFIRM("partner_id")} AND {W}`,
  cards: `SELECT id, name, email, phone, NULL AS service, state AS status, rcic_id AS rcic, created AS at FROM card_requests WHERE ${NOFIRM("partner_id")} AND {W}`,
  invoice: `SELECT id, client_name AS name, client_email AS email, client_phone AS phone, NULL AS service, status, NULL AS rcic, COALESCE(updated_at, created_at) AS at FROM invoices WHERE {W}`,
  "tool:history": `SELECT id, name, email, phone, NULL AS service, '' AS status, NULL AS rcic, COALESCE(updated, created) AS at FROM fh_clients WHERE {W}`,
  "tool:students": `SELECT id, name, email, phone, NULL AS service, status, NULL AS rcic, COALESCE(updated, created) AS at FROM student_profiles WHERE {W}`,
};
const IDCOL = { intake: "i.id", "tool:intake": "code", esign: "e.id" }, MAILCOL = { intake: "u.email", review: "client_email", esign: "r.email" };
const KIND = { crm: "CRM", intake: "Intake form", "tool:intake": "Intake form (link sent)", quick: "Temporary form", review: "Final review", fstatus: "File status", leads: "Lead", esign: "eSign" };
const KIND2 = { cchat: "Chat", cards: "Card request", invoice: "Invoice", "tool:history": "Client history", "tool:students": "Student Pool" };   // found by the client search, but not a service
async function rowsOf(env, kind, where, args) {
  try { return (await env.DB.prepare(SRC[kind].replace("{W}", where) + " ORDER BY at DESC LIMIT 60").bind(...args).all()).results.map((r) => ({ ...r, kind })); } catch { return []; }   // a tool never used has no table yet
}
// The console's global search, turned into people with an email and phone (records of one email = one person).
async function people(env, q) {
  if (q.trim().length < 2) return [];
  const found = (await globalSearch(env, q)).rows.filter((r) => SRC[r.type] && r.via !== "title"), by = {};
  for (const r of found) (by[r.type] = by[r.type] || []).push(String(r.id));
  const recs = (await Promise.all(Object.entries(by).map(([k, ids]) => rowsOf(env, k, `${IDCOL[k] || "id"} IN (${ids.map((_, i) => "?" + (i + 1)).join(",")})`, ids)))).flat();
  // an envelope has several signers: keep the ones the search was about
  const w = q.trim().toLowerCase().split(/\s+/), keep = recs.filter((r) => r.kind !== "esign" || w.every((x) => `${r.name} ${r.email}`.toLowerCase().includes(x)) || found.some((f) => f.type === "esign" && f.id === r.id && f.name === r.name));
  const P = new Map();
  for (const r of keep.sort((a, c) => String(c.at || "").localeCompare(String(a.at || "")))) {
    const email = String(r.email || "").trim().toLowerCase(), k = email || `${r.kind}:${r.id}`, p = P.get(k) || { name: r.name || email, email, phone: r.phone || "", in: [], at: String(r.at || "").slice(0, 10), names: [], tel: {} };
    if (!p.phone && r.phone) p.phone = r.phone;
    if (r.name && !p.names.includes(r.name)) p.names.push(r.name);
    const n = String(r.name || "").trim().toLowerCase().replace(/\s+/g, " "); if (r.phone && !p.tel[n]) p.tel[n] = r.phone;   // a family can share one email: each name keeps its own phone
    const l = KIND[r.kind] || KIND2[r.kind]; if (!p.in.includes(l)) p.in.push(l);
    P.set(k, p);
  }
  return [...P.values()].slice(0, 25);
}
// Every service one person has with us, newest first, with where it stands and the RCIC on it.
async function services(env, email) {
  if (!isEmail(email)) return [];
  const rc = await rcicList(env), byName = (n) => (rc.find((r) => n && r.name.trim().toLowerCase() === String(n).trim().toLowerCase()) || {}).id || "";
  const kinds = Object.keys(KIND), all = (await Promise.all(kinds.map((k) => rowsOf(env, k, `LOWER(TRIM(COALESCE(${MAILCOL[k] || "email"}, ''))) = ?1`, [email])))).flat();
  return all.filter((r) => r.service).sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))).slice(0, 40)
    .map((r) => ({ src: `${r.kind}:${r.id}`, kind: KIND[r.kind], service: (/intake$/.test(r.kind) && FORMS[r.service] && FORMS[r.service].name) || r.service, status: r.status || "", stage: (stageOf[r.kind] || (() => "starting"))(r.status), name: r.name || "", rcic: r.rcic || byName(r.rcic_name), at: String(r.at || "").slice(0, 10) }));
}
