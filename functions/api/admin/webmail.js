// Admin API for WorkerPool Mail (admin/mail/). Auth: x-admin-key header (attachment links use a signed ?sig= instead).
import { json, isAdmin, same, ensureMail, getMailSettings, saveMailSettings, sendMail, saveContact, htmlToText, esc, uid, now, DOMAIN, mergeMailboxes } from "../../_webmail.js";

const FOLDERS = ["inbox", "sent", "archive", "spam", "trash"];
async function sign(env, key) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode("wm-att:" + env.ADMIN_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(key));
  return [...new Uint8Array(mac)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}
const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const row = (m) => ({ ...m, to: JSON.parse(m.to_json || "[]"), cc: JSON.parse(m.cc_json || "[]"), bcc: JSON.parse(m.bcc_json || "[]"), atts: JSON.parse(m.atts_json || "[]"), to_json: undefined, cc_json: undefined, bcc_json: undefined, atts_json: undefined, search: undefined });

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url), q = u.searchParams;
  // attachments: signed link so <img> tags and downloads work without the header
  if (q.get("att")) {
    const key = q.get("att");
    if (!/^[a-z0-9]+\/\d+$/.test(key) || !env.ADMIN_KEY || !same(q.get("sig") || "", await sign(env, key))) return new Response("Forbidden", { status: 403 });
    const obj = await env.RESUMES.get("mail/att/" + key);
    if (!obj) return new Response("Not found", { status: 404 });
    const name = (q.get("name") || "attachment").replace(/[^\w.\- ()]/g, "_");
    return new Response(obj.body, { headers: { "content-type": obj.httpMetadata?.contentType || "application/octet-stream", "content-disposition": `${q.get("dl") ? "attachment" : "inline"}; filename="${name}"`, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "sandbox" } });
  }
  if (!isAdmin(request, env)) return json({ ok: false, error: "Wrong admin key." }, 401);
  await ensureMail(env);
  const s = await getMailSettings(env);

  if (q.has("settings")) return json({ ok: true, settings: s, has: { resend: !!env.RESEND_API_KEY, r2: !!env.RESUMES } });

  if (q.has("counts")) {
    const r = await env.DB.prepare(`SELECT folder, mailbox, SUM(CASE WHEN read=0 THEN 1 ELSE 0 END) unread, COUNT(*) total FROM wm_messages GROUP BY folder, mailbox`).all();
    const st = await env.DB.prepare(`SELECT COUNT(*) c FROM wm_messages WHERE starred=1 AND folder<>'trash'`).first();
    return json({ ok: true, rows: r.results, starred: st.c, last_inbound_at: s.last_inbound_at });
  }

  if (q.has("contacts")) {
    const w = (q.get("q") || "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5).map((x) => "%" + x.slice(0, 40) + "%");
    const r = await env.DB.prepare(`SELECT email,name FROM wm_contacts WHERE ${w.map(() => "(lower(email) LIKE ? OR lower(COALESCE(name,'')) LIKE ?)").join(" AND ") || "1=1"} ORDER BY count DESC, last_at DESC LIMIT 12`).bind(...w.flatMap((x) => [x, x])).all();
    return json({ ok: true, contacts: r.results });
  }

  if (q.get("thread")) {
    const r = await env.DB.prepare(`SELECT * FROM wm_messages WHERE thread_id=? ORDER BY date`).bind(q.get("thread")).all();
    const showTrash = ["trash", "any"].includes(q.get("folder"));
    const msgs = r.results.filter((m) => showTrash || m.folder !== "trash");
    const out = [];
    for (const m of msgs) {
      const b = await env.RESUMES.get(`mail/body/${m.id}.json`);
      const body = b ? await b.json() : { text: "", html: "" };
      const atts = JSON.parse(m.atts_json || "[]");
      for (const a of atts) { const key = `${m.id}/${a.n}`; a.url = `/api/admin/webmail?att=${key}&sig=${await sign(env, key)}&name=${encodeURIComponent(a.filename)}`; }
      let html = body.html || "";
      for (const a of atts) if (a.cid) html = html.split(`cid:${a.cid}`).join(a.url);
      out.push({ ...row({ ...m, atts_json: JSON.stringify(atts) }), text: body.text, html });
    }
    if (msgs.some((m) => !m.read)) await env.DB.prepare(`UPDATE wm_messages SET read=1 WHERE thread_id=?`).bind(q.get("thread")).run();
    return json({ ok: true, messages: out });
  }

  // list: one row per conversation (latest message), filtered by folder / mailbox / search
  const folder = q.get("folder") || "inbox", mailbox = (q.get("mailbox") || "").toLowerCase(), term = (q.get("q") || "").toLowerCase().trim();
  const page = Math.max(0, parseInt(q.get("page") || "0"));
  let where = [], args = [];
  if (folder === "starred") where.push("starred=1 AND folder<>'trash'");
  else if (folder === "any") where.push("1=1");   // search: every folder, Sent, Spam and Trash too
  else if (folder === "all") where.push("folder NOT IN ('trash','spam')");
  else { where.push("folder=?"); args.push(folder); }
  if (mailbox) { where.push("(mailbox=? OR to_address=? OR from_addr=? OR to_json LIKE ? OR cc_json LIKE ?)"); args.push(mailbox, mailbox, mailbox, `%${mailbox}%`, `%${mailbox}%`); }
  if (term) { for (const w of term.split(/\s+/).slice(0, 5)) { where.push("(search LIKE ? OR lower(COALESCE(to_json,'')) LIKE ? OR lower(COALESCE(cc_json,'')) LIKE ? OR lower(COALESCE(to_address,'')) LIKE ?)"); args.push(...Array(4).fill("%" + w.slice(0, 40) + "%")); } }
  const r = await env.DB.prepare(`SELECT id,folder,mailbox,to_address,direction,from_addr,from_name,to_json,subject,snippet,thread_id,date,read,starred,has_att FROM wm_messages WHERE ${where.join(" AND ")} ORDER BY date DESC LIMIT 1500`).bind(...args).all();
  const threads = new Map();
  for (const m of r.results) {
    const t = threads.get(m.thread_id);
    if (!t) threads.set(m.thread_id, { ...m, to: JSON.parse(m.to_json || "[]"), to_json: undefined, count: 1, unread: m.read ? 0 : 1, people: [m.direction === "out" ? "me" : (m.from_name || m.from_addr)] });
    else { t.count++; if (!m.read) t.unread++; if (m.starred) t.starred = 1; if (m.has_att) t.has_att = 1; const p = m.direction === "out" ? "me" : (m.from_name || m.from_addr); if (!t.people.includes(p)) t.people.push(p); }
  }
  const all = [...threads.values()];
  return json({ ok: true, total: all.length, threads: all.slice(page * 50, page * 50 + 50), page });
}

export async function onRequestPost({ request, env }) {
  if (!isAdmin(request, env)) return json({ ok: false, error: "Wrong admin key." }, 401);
  await ensureMail(env);
  const b = await request.json().catch(() => ({}));
  const s = await getMailSettings(env);
  const ids = (Array.isArray(b.ids) ? b.ids : []).filter((x) => /^[a-z0-9]+$/.test(x)).slice(0, 500);
  const inList = ids.map(() => "?").join(",");
  const byThread = Array.isArray(b.threads) ? b.threads.filter((x) => /^[a-z0-9]+$/.test(x)).slice(0, 200) : [];
  const scope = async (sql, ...extra) => {
    if (ids.length) await env.DB.prepare(`${sql} WHERE id IN (${inList})`).bind(...extra, ...ids).run();
    if (byThread.length) await env.DB.prepare(`${sql} WHERE thread_id IN (${byThread.map(() => "?").join(",")})${b.fromFolder ? " AND folder=?" : ""}`).bind(...extra, ...byThread, ...(b.fromFolder ? [b.fromFolder] : [])).run();
  };

  switch (b.action) {
    case "read": await scope(`UPDATE wm_messages SET read=?`, b.value ? 1 : 0); return json({ ok: true });
    case "star": await scope(`UPDATE wm_messages SET starred=?`, b.value ? 1 : 0); return json({ ok: true });
    case "move": {
      if (!FOLDERS.includes(b.folder)) return json({ ok: false, error: "Bad folder" }, 400);
      // sent mail moved "back to inbox" stays in sent
      await scope(`UPDATE wm_messages SET folder=CASE WHEN direction='out' AND ?='inbox' THEN 'sent' ELSE ? END`, b.folder, b.folder);
      if (b.folder === "spam" && b.block) { const r = await env.DB.prepare(`SELECT DISTINCT from_addr FROM wm_messages WHERE ${ids.length ? `id IN (${inList})` : `thread_id IN (${byThread.map(() => "?").join(",")})`} AND direction='in'`).bind(...(ids.length ? ids : byThread)).all();
        s.blocked = [...new Set([...(s.blocked || []), ...r.results.map((x) => x.from_addr)])]; await saveMailSettings(env, s); }
      return json({ ok: true });
    }
    case "delete_forever": {
      const where = ids.length ? `id IN (${inList})` : `thread_id IN (${byThread.map(() => "?").join(",")})`;
      const r = await env.DB.prepare(`SELECT id FROM wm_messages WHERE folder='trash' AND ${where}`).bind(...(ids.length ? ids : byThread)).all();
      await purge(env, r.results.map((x) => x.id));
      return json({ ok: true, deleted: r.results.length });
    }
    case "empty": {
      if (!["trash", "spam"].includes(b.folder)) return json({ ok: false, error: "Only Trash or Spam can be emptied" }, 400);
      const r = await env.DB.prepare(`SELECT id FROM wm_messages WHERE folder=?`).bind(b.folder).all();
      await purge(env, r.results.map((x) => x.id));
      return json({ ok: true, deleted: r.results.length });
    }
    case "save_settings": {
      const n = b.settings || {};
      const addresses = mergeMailboxes(n.addresses || []);
      if (!addresses.some((a) => a.address.endsWith("@" + DOMAIN))) return json({ ok: false, error: `Add at least one @${DOMAIN} address` }, 400);
      const next = { ...s, addresses, default_from: addresses.find((a) => a.address === n.default_from)?.address || addresses[0].address, catch_all: !!n.catch_all, load_images: !!n.load_images,
        blocked: (n.blocked || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 500) };
      await saveMailSettings(env, next);
      return json({ ok: true, settings: next });
    }
    case "send": return send(env, s, b);
    default: return json({ ok: false, error: "Unknown action" }, 400);
  }
}

async function purge(env, list) {
  for (const id of list) {
    const m = await env.DB.prepare(`SELECT atts_json FROM wm_messages WHERE id=?`).bind(id).first();
    const keys = [`mail/raw/${id}.eml`, `mail/body/${id}.json`, ...JSON.parse(m?.atts_json || "[]").map((a) => `mail/att/${id}/${a.n}`)];
    try { await env.RESUMES.delete(keys); } catch { for (const k of keys) await env.RESUMES.delete(k).catch(() => {}); }
    await env.DB.prepare(`DELETE FROM wm_messages WHERE id=?`).bind(id).run();
  }
}

const clean = (list) => [...new Set((list || []).map((x) => String(x).trim().toLowerCase()).filter((x) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(x)))];

async function send(env, s, b) {
  const from = String(b.from || s.default_from).toLowerCase();
  const me = s.addresses.find((a) => a.address === from);
  if (!me) return json({ ok: false, error: "Choose a From address set up in Mail settings" }, 400);
  const to = clean(b.to), cc = clean(b.cc), bcc = clean(b.bcc);
  if (!to.length) return json({ ok: false, error: "Add at least one valid recipient" }, 400);
  const subject = String(b.subject || "").slice(0, 300) || "(no subject)";
  const htmlBody = String(b.html || "").slice(0, 2_000_000);
  const text = htmlToText(htmlBody);
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#0f172a">${htmlBody}</body></html>`;

  // Reply / forward context
  let orig = null;
  if (b.reply_to_id) orig = await env.DB.prepare(`SELECT * FROM wm_messages WHERE id=?`).bind(b.reply_to_id).first();
  const atts = [];
  let total = 0;
  for (const a of (b.attachments || []).slice(0, 20)) {
    const bytes = unb64(a.content || ""); total += bytes.length;
    atts.push({ filename: String(a.filename || "file").slice(0, 150), type: a.type || "application/octet-stream", bytes });
  }
  if (b.forward_id && b.forward_atts) { // include the original email's attachments
    const f = await env.DB.prepare(`SELECT id, atts_json FROM wm_messages WHERE id=?`).bind(b.forward_id).first();
    for (const a of JSON.parse(f?.atts_json || "[]").filter((x) => !x.inline)) {
      const o = await env.RESUMES.get(`mail/att/${f.id}/${a.n}`); if (!o) continue;
      const bytes = new Uint8Array(await o.arrayBuffer()); total += bytes.length;
      atts.push({ filename: a.filename, type: a.type, bytes });
    }
  }
  if (total > 35 * 1024 * 1024) return json({ ok: false, error: "Attachments are too large (35 MB max in total)" }, 400);

  const r = await sendMail(env, { from, fromName: me.name, to, cc, bcc, subject, html, text, inReplyTo: orig?.message_id || "", references: orig?.refs || orig?.in_reply_to || "", attachments: atts.map((a) => ({ filename: a.filename, content: b64(a.bytes) })) });
  if (!r.ok) return json({ ok: false, error: r.error, requested_from: from }, 502);

  const id = uid(10);
  const stored = [];
  for (let i = 0; i < atts.length; i++) {
    await env.RESUMES.put(`mail/att/${id}/${i}`, atts[i].bytes, { httpMetadata: { contentType: atts[i].type } });
    stored.push({ n: i, filename: atts[i].filename, type: atts[i].type, size: atts[i].bytes.length, inline: false, cid: "" });
  }
  await env.RESUMES.put(`mail/body/${id}.json`, JSON.stringify({ text, html: htmlBody }), { httpMetadata: { contentType: "application/json" } });
  const thread = orig?.thread_id || uid(8);
  const sentStatus = r.fallback ? "sent:fallback:" + r.from : "sent:" + r.resend_id;
  await env.DB.prepare(`INSERT INTO wm_messages(id,folder,mailbox,to_address,direction,from_addr,from_name,to_json,cc_json,bcc_json,reply_to,subject,snippet,search,message_id,in_reply_to,refs,thread_id,date,read,starred,has_att,atts_json,size,auth,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,0,?,?,?,?,?,?)`).bind(
    id, "sent", from, from, "out", r.from || from, me.name, JSON.stringify(to.map((e) => ({ email: e, name: "" }))), JSON.stringify(cc.map((e) => ({ email: e, name: "" }))), JSON.stringify(bcc.map((e) => ({ email: e, name: "" }))), requestedReply(from, r),
    subject, text.replace(/\s+/g, " ").slice(0, 180), (subject + " " + to.join(" ") + " " + cc.join(" ") + " " + text).toLowerCase().slice(0, 4000),
    r.messageId, orig?.message_id || "", (r.references || "").slice(0, 2000), thread, now(), stored.length ? 1 : 0, JSON.stringify(stored), total, "", sentStatus, now()
  ).run();
  for (const e of [...to, ...cc]) await saveContact(env, { email: e, name: "" });
  return json({ ok: true, id, thread, from: r.from || from, requested_from: from, fallback: !!r.fallback, notice: r.notice || "" });
}
function requestedReply(from, r) { return r && r.fallback ? from : ""; }
