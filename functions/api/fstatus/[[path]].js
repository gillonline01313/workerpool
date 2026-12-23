// File status: keeps the status of a client's immigration file after it has been submitted to IRCC, until the final
// approval or refusal. Admin → File status (admin/file-status.js).
//
// - The admin adds a file (name, email, what was applied for, IRCC application number, date submitted, RCIC) by hand or
//   picked from Intake forms, Final review, Temporary forms or the CRM.
// - The admin sends status updates: a status, a message and any number of documents, each with a name the admin types.
//   The client is emailed from the chosen RCIC ("Name | Firm · powered by WorkerPool Canada", functions/_rcic.js;
//   replies go to info@workerpool.ca) with a link to their file status page (/fs/TOKEN → /file-status/?t=TOKEN), where
//   the documents are downloaded (not attached, so a recall really takes them back).
// - Seen: each update records when its email was opened (tracking image), when the client viewed it on the status page
//   and when they downloaded each document. Resend's delivery state is shown too.
// - Recall: an update can be sent with a recall window (Resend schedules it). Recall within the window cancels the
//   email at Resend, and the answer from Resend is the confirmation. After it went out, recall takes the update and its
//   documents off the client's page (and can send a "please disregard" email); the copy in their inbox stays.
// - On that page (or from the link in any email) the client sees every update and can ask for a status update. The
//   request is emailed to the admin (FSTATUS_EMAIL, else ADMIN_EMAIL, else info@), raises a phone alert / admin
//   notification (switch "File status"), and shows on the file in admin until the admin answers it with an update.
// - Approved, Refused or Withdrawn is final: the file is closed and the client can no longer ask for updates
//   (the admin can reopen it).
//
// Client routes take the link's token (?t=). Admin routes are under /api/fstatus/admin/ and need x-admin-key, or a
// signed-in partner firm (functions/_scope.js): a firm sees only its own files, uses one credit (or its plan) per
// file, emails go out as the firm, and its clients' update requests go to the firm, not to WorkerPool.
// Tables fs_files, fs_events, fs_docs are created automatically; documents go to the RESUMES R2 bucket under fstatus/.
import { scopeOf, own, charge, needCredit, denySql, visibleTo } from "../../_scope.js";
import { firmDeliver, firmInbox, noticeFrom } from "../../_ptools.js";
import { json, readJson, str, isEmail, sendEmail, randomToken, fileName, fileCheck, fileResponse } from "../../_lib.js";
import { rcicTables, rcicList, rcicGet, asRcic, rcicReplyTo, rcicCopy, resendPost } from "../../_rcic.js";
import { alert } from "../../_telegram.js";

export const STATUSES = {
  submitted: "Submitted to IRCC",
  aor: "Acknowledgement of receipt (AOR)",
  biometrics: "Biometrics requested",
  bio_done: "Biometrics completed",
  medical: "Medical exam requested",
  medical_done: "Medical exam completed",
  docs_requested: "Additional documents requested",
  docs_sent: "Additional documents sent to IRCC",
  processing: "In processing",
  interview: "Interview scheduled",
  ppr: "Passport request (PPR)",
  update: "General update",
  approved: "Approved",
  refused: "Refused",
  withdrawn: "Withdrawn",
};
const FINAL = new Set(["approved", "refused", "withdrawn"]);
const DELAYS = [0, 10, 30, 60];   // recall window choices (minutes)
const site = (env) => env.SITE_URL || "https://workerpool.ca";
const linkOf = (env, token) => `${site(env)}/fs/${token}`;
const notifyTo = (env) => env.FSTATUS_EMAIL || env.ADMIN_EMAIL || "info@workerpool.ca";
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
const noStore = (o, s) => json(o, s);

const readyDbs = new WeakSet();
export async function fsTables(env) {
  if (!env.DB || readyDbs.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fs_files (id TEXT PRIMARY KEY, token TEXT NOT NULL, name TEXT, email TEXT, phone TEXT, title TEXT,
      app_no TEXT, submitted_on TEXT, rcic_id TEXT, status TEXT DEFAULT 'submitted', closed_at TEXT, src_type TEXT, src_id TEXT, note TEXT,
      req_open INTEGER DEFAULT 0, req_at TEXT, req_count INTEGER DEFAULT 0, last_update TEXT, opens INTEGER DEFAULT 0, last_open TEXT,
      created TEXT, updated TEXT)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS fs_files_token ON fs_files (token)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fs_events (id TEXT PRIMARY KEY, file_id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL,
      status TEXT, body TEXT, by TEXT, emailed INTEGER DEFAULT 0, answered TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS fs_events_file ON fs_events (file_id, at)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fs_docs (id TEXT PRIMARY KEY, file_id TEXT NOT NULL, event_id TEXT, name TEXT, orig_name TEXT,
      type TEXT, size INTEGER, r2_key TEXT, created TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS fs_docs_file ON fs_docs (file_id)`),
  ]);
  try { await env.DB.prepare(`ALTER TABLE fs_files ADD COLUMN partner_id TEXT`).run(); } catch (e) {}
  for (const c of ["copy_id TEXT", "resend_id TEXT", "send_at TEXT", "track TEXT", "opened_at TEXT", "opens INTEGER DEFAULT 0", "viewed_at TEXT", "recalled_at TEXT",
    "recall_note TEXT", "prev_status TEXT", "email_state TEXT", "state_at TEXT", "subject TEXT"]) { try { await env.DB.prepare(`ALTER TABLE fs_events ADD COLUMN ${c}`).run(); } catch (e) {} }
  for (const c of ["downloaded_at TEXT", "downloads INTEGER DEFAULT 0"]) { try { await env.DB.prepare(`ALTER TABLE fs_docs ADD COLUMN ${c}`).run(); } catch (e) {} }
  try { await env.DB.prepare(`CREATE INDEX IF NOT EXISTS fs_events_track ON fs_events (track)`).run(); } catch (e) {}
  try { await rcicTables(env); } catch (e) {}
  readyDbs.add(env.DB);
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await fsTables(env);
  const route = (params.path || []).join("/"), m = request.method;
  try {
    if (route.startsWith("admin/")) {
      const sc = await scopeOf(request, env);
      if (!sc) return json({ ok: false, error: isAdmin(request, env) ? "Wrong admin key." : "Sign in again: your session ended." }, 401);
      return await admin(ctx, route.slice(6), m, sc);
    }
    if (route === "open" && m === "GET") return pixel(ctx);
    return await client(ctx, route, m);
  } catch (e) {
    console.error("fstatus", route, e && e.message);   // never log request bodies
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

/* ---------- shared ---------- */
async function eventsOf(env, fileId) {
  const ev = (await env.DB.prepare(`SELECT * FROM fs_events WHERE file_id = ?1 ORDER BY at DESC`).bind(fileId).all()).results;
  const docs = (await env.DB.prepare(`SELECT id, event_id, name, orig_name, type, size, created, downloaded_at, downloads FROM fs_docs WHERE file_id = ?1 AND event_id IS NOT NULL ORDER BY created`).bind(fileId).all()).results;
  return ev.map((e) => ({ ...e, docs: docs.filter((d) => d.event_id === e.id) }));
}
const label = (s) => STATUSES[s] || s || "";
const ext = (n) => ((String(n).match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase();
// The client's download name: the name the admin typed, with the file's own extension.
const dlName = (d) => { const e = ext(d.orig_name); const base = String(d.name || "document").replace(/[^\w .()\-]/g, "_").slice(0, 100); return e && !base.toLowerCase().endsWith("." + e) ? `${base}.${e}` : base; };
// Every email to the client: from the file's RCIC ("Name | Firm · powered by WorkerPool Canada"), replies to info@ (FSTATUS_REPLY_TO) and the RCIC, who also gets a copy.
const replyTo = (env, rc) => rcicReplyTo({ RCIC_REPLY_TO: env.FSTATUS_REPLY_TO || "info@workerpool.ca" }, rc);
// To a file's client, from its firm (partner) or its RCIC.
const sendRf = async (env, f, subject, text) => (await deliver(env, { rcicId: f.rcic_id, partnerId: f.partner_id, name: f.name, to: f.email, subject, text })).ok;
async function sendR(env, rcicId, to, subject, text, partnerId) { return (await deliver(env, { rcicId, to, subject, text, partnerId })).ok; }
const escH = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// The client's email: from the RCIC, reply-to info@, plain text plus the same text as HTML with a tracking image
// (track = the event's key) so admin sees when it was opened. sendAt (ISO) schedules it at Resend: it can then be
// cancelled until that time. Returns { ok, id } (id = Resend's email id).
async function deliver(env, { rcicId, to, subject, text, track, sendAt, partnerId, name }) {
  if (!env.RESEND_API_KEY || !to) return { ok: false };
  if (partnerId) {   // a partner firm's client: from the firm's RCIC, replies to the firm
    const p = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(partnerId).first();
    if (p) return firmDeliver(env, p, { to, name, subject, text, ref_type: "fstatus", sendAt, log: !sendAt,
      htmlTail: track ? `<img src="${site(env)}/api/fstatus/open?k=${track}" width="1" height="1" alt="" style="display:block;border:0">` : "" });
  }
  const x = await asRcic(env, rcicId, text);
  let from = env.MAIL_FROM || "WorkerPool <noreply@workerpool.ca>";
  if (x.opts.fromName) { const addr = (from.match(/<([^>]+)>/) || [, from])[1]; from = `"${String(x.opts.fromName).replace(/[<>"\\\r\n]/g, "").trim()}" <${addr}>`; }
  const html = `<!doctype html><html><body style="margin:0;padding:16px;font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1a2629">`
    + escH(x.text).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#24514b">${u}</a>`).replace(/\n/g, "<br>")
    + (track ? `<img src="${site(env)}/api/fstatus/open?k=${track}" width="1" height="1" alt="" style="display:block;border:0">` : "") + `</body></html>`;
  try {
    const r = await resendPost( { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text: x.text, html, reply_to: replyTo(env, x.rc), ...(sendAt ? { scheduled_at: sendAt } : {}) }) });
    const j = await r.json().catch(() => ({}));
    const copy = r.ok && x.rc ? await rcicCopy(env, x.rc, { to, subject, text: x.text, sendAt }) : null;   // scheduled with the client's, cancelled with it
    return { ok: r.ok, id: j.id || null, copy: (copy && copy.id) || null };
  } catch { return { ok: false }; }
}
async function resendGet(env, id) {
  try { const r = await fetch(`https://api.resend.com/emails/${id}`, { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } }); return r.ok ? await r.json() : null; } catch { return null; }
}
// The tracking image in an update email: first open, latest open, count. Always answers with the image.
const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));
async function pixel({ request, env, waitUntil }) {
  const k = new URL(request.url).searchParams.get("k") || "";
  if (/^[A-Za-z0-9_-]{16,64}$/.test(k)) {
    const p = env.DB.prepare(`UPDATE fs_events SET opened_at = COALESCE(opened_at, ?1), opens = COALESCE(opens, 0) + 1 WHERE track = ?2 AND recalled_at IS NULL`).bind(nowIso(), k).run().catch(() => {});
    if (waitUntil) waitUntil(p); else await p;
  }
  return new Response(GIF, { headers: { "content-type": "image/gif", "cache-control": "no-store, no-cache, must-revalidate, max-age=0" } });
}
// What the client can see: not recalled, and already sent (a scheduled update shows once its time comes).
const visible = (e, now = Date.now()) => !e.recalled_at && (!e.send_at || Date.parse(e.send_at) <= now);
// The status the client sees: the file's status, unless an update that changed it is still waiting to go out.
function clientStatus(f, events) {
  const waiting = events.filter((e) => e.kind === "update" && !e.recalled_at && e.status !== "update" && !visible(e)).sort((a, b) => a.at.localeCompare(b.at));
  return waiting.length && waiting[0].prev_status ? waiting[0].prev_status : f.status;
}
// The RCIC picked in admin: an RCIC id, or "none" for WorkerPool. "" = not chosen. Returns { id } or { error }.
async function pickRcic(env, v, required) {
  v = str(v, 40);
  if (v === "none") return { id: null };
  if (!v) return required ? { error: "Choose the RCIC the client's emails come from (or No RCIC)." } : { id: undefined };
  if (!(await rcicGet(env, v).catch(() => null))) return { error: "That RCIC isn't in your RCIC list any more. Pick another." };
  return { id: v };
}
const fileLine = (f) => [f.title || "your immigration file", f.app_no ? `IRCC application ${f.app_no}` : ""].filter(Boolean).join(", ");

/* ======================= client (no sign-in: the link's token is the key) ======================= */
async function byToken(env, t) {
  t = String(t || "").trim();
  if (t.length < 16 || t.length > 60 || !/^[A-Za-z0-9_-]+$/.test(t)) return null;
  return env.DB.prepare(`SELECT * FROM fs_files WHERE token = ?1`).bind(t).first();
}
async function client({ request, env, waitUntil }, route, m) {
  const url = new URL(request.url);
  let b = null;
  if (m === "POST") { b = await readJson(request, 8000); if (!b) return noStore({ ok: false, error: "Invalid request." }, 400); }
  const f = await byToken(env, url.searchParams.get("t") || (b && b.t));
  if (!f) return noStore({ ok: false, error: "This link isn't valid. Check you copied all of it, or contact us for a new one." }, 404);

  if (route === "view" && m === "GET") {
    const now = nowIso();
    await env.DB.prepare(`UPDATE fs_files SET opens = opens + 1, last_open = ?1 WHERE id = ?2`).bind(now, f.id).run();
    const rc = await rcicGet(env, f.rcic_id).catch(() => null);
    const all = await eventsOf(env, f.id), shown = all.filter((e) => e.kind !== "note" && visible(e));
    // seen on the page: every update shown here that wasn't seen before
    const unseen = shown.filter((e) => (e.kind === "update" || e.kind === "created") && !e.viewed_at).map((e) => e.id);
    if (unseen.length) await env.DB.prepare(`UPDATE fs_events SET viewed_at = ?1 WHERE id IN (${unseen.map((_, i) => "?" + (i + 2)).join(",")})`).bind(now, ...unseen).run();
    const ev = shown.map((e) => ({ at: e.send_at && e.send_at > e.at ? e.send_at : e.at, kind: e.kind, status: e.status, label: label(e.status), body: e.body, by: e.by,
      docs: e.docs.map((d) => ({ id: d.id, name: d.name, size: d.size })) }));
    const st = clientStatus(f, all);
    return noStore({ ok: true, name: f.name, first: first(f.name), title: f.title || "", app_no: f.app_no || "", submitted_on: f.submitted_on || "",
      status: st, label: label(st), final: FINAL.has(st), closed_at: FINAL.has(st) ? f.closed_at : null, req_open: !!f.req_open, req_at: f.req_at,
      rcic: rc ? { name: rc.name, firm: rc.firm, licence: rc.licence } : null, events: ev });
  }
  if (route === "doc" && m === "GET") {
    const d = await env.DB.prepare(`SELECT d.*, e.recalled_at, e.send_at FROM fs_docs d JOIN fs_events e ON e.id = d.event_id WHERE d.id = ?1 AND d.file_id = ?2`).bind(str(url.searchParams.get("id"), 64), f.id).first();
    if (!d || !env.RESUMES || !visible(d)) return noStore({ ok: false, error: d && d.recalled_at ? "This document was withdrawn. Contact us if you need it." : "Document not found." }, 404);
    const o = await env.RESUMES.get(d.r2_key);
    if (!o) return noStore({ ok: false, error: "Document not found." }, 404);
    await env.DB.prepare(`UPDATE fs_docs SET downloaded_at = COALESCE(downloaded_at, ?1), downloads = COALESCE(downloads, 0) + 1 WHERE id = ?2`).bind(nowIso(), d.id).run();
    return fileResponse(o, dlName(d), d.type);
  }
  if (route === "request" && m === "POST") {
    const cst = clientStatus(f, await eventsOf(env, f.id));
    if (FINAL.has(cst)) return noStore({ ok: false, error: `Your file is closed (${label(cst)}). Contact us if you have a question.` }, 409);
    const msg = str(b.message, 1500);
    // one open request at a time; a second one within 24 hours is refused, after that it's a reminder
    if (f.req_open && f.req_at && Date.now() - Date.parse(f.req_at) < 864e5)
      return noStore({ ok: false, error: "You already asked for an update. We'll reply by email as soon as we can." }, 429);
    const at = nowIso(), evId = uid(), reminder = !!f.req_open;
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO fs_events (id, file_id, at, kind, body, by) VALUES (?1, ?2, ?3, 'request', ?4, 'client')`).bind(evId, f.id, at, msg || null),
      env.DB.prepare(`UPDATE fs_files SET req_open = 1, req_at = ?1, req_count = req_count + 1, updated = ?1 WHERE id = ?2`).bind(at, f.id),
    ]);
    const adminUrl = `${site(env)}/admin/#fstatus=${f.id}`;
    const firm = f.partner_id ? await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(f.partner_id).first() : null;
    const nf = await noticeFrom(env, { partnerId: f.partner_id, rcicId: f.rcic_id });   // same sender as the updates the client gets
    const jobs = firm ? [   // a partner firm's client: only the firm is told
      sendEmail(env, firmInbox(firm), `Status update requested${reminder ? " (reminder)" : ""}: ${f.name || "Client"}${f.title ? " – " + f.title : ""}`,
        `${f.name || "A client"} asked for a status update on their file.\n\nClient: ${f.name || "–"}\nEmail: ${f.email || "–"}\nFile: ${f.title || "–"}${f.app_no ? `\nIRCC application: ${f.app_no}` : ""}\nCurrent status: ${label(f.status)}\n\n${msg ? `Their message:\n${msg}\n\n` : ""}Answer with a status update in your partner portal → File status:\n${site(env)}/partners/`,
        f.email && isEmail(f.email) ? f.email : undefined, nf.opts),
    ] : [
      sendEmail(env, notifyTo(env), `Status update requested${reminder ? " (reminder)" : ""}: ${f.name || "Client"}${f.title ? " – " + f.title : ""}`,
        `${f.name || "A client"} asked for a status update on their file.\n\nClient: ${f.name || "–"}\nEmail: ${f.email || "–"}${f.phone ? `\nPhone: ${f.phone}` : ""}\nFile: ${f.title || "–"}${f.app_no ? `\nIRCC application: ${f.app_no}` : ""}\nCurrent status: ${label(f.status)}${f.last_update ? ` (last update ${f.last_update.slice(0, 10)})` : ""}\n\n${msg ? `Their message:\n${msg}\n\n` : ""}Answer with a status update (it's emailed to them from the file's RCIC):\n${adminUrl}${nf.line || "\n\nWorkerPool"}`,
        f.email && isEmail(f.email) ? f.email : undefined, nf.opts),
      alert(env, "fstatus", `🔔 Status update requested${reminder ? " (reminder)" : ""}\n${f.name || "Client"} – ${f.title || "File"}${f.app_no ? ` (${f.app_no})` : ""}${msg ? `\n${msg.slice(0, 300)}` : ""}\n\n📋 Open the file:\n${adminUrl}`),
    ];
    if (f.email && isEmail(f.email)) jobs.push(sendRf(env, f, `We got your request: ${f.title || "your file"}`,
      `Hi ${first(f.name)},\n\nThanks, we got your request for a status update on ${fileLine(f)}. We'll check and reply by email.\n\nYour file status page:\n${linkOf(env, f.token)}\n\nWorkerPool`));
    const p = Promise.all(jobs).catch(() => {}); if (waitUntil) waitUntil(p); else await p;
    return noStore({ ok: true, req_at: at });
  }
  return noStore({ ok: false, error: "Unknown request." }, 404);
}

/* ======================= admin ======================= */
async function fileRow(env, id) { return env.DB.prepare(`SELECT * FROM fs_files WHERE id = ?1`).bind(str(id, 64)).first(); }
const pub = (env, f, rcics) => ({ ...f, token: undefined, link: linkOf(env, f.token), label: label(f.status), final: FINAL.has(f.status),
  rcic_name: ((rcics || []).find((r) => r.id === f.rcic_id) || {}).name || "", rcic_firm: ((rcics || []).find((r) => r.id === f.rcic_id) || {}).firm || "" });

async function admin({ request, env, waitUntil }, route, m, sc) {
  const url = new URL(request.url), PID = sc.admin ? null : sc.pid;
  const fileRow = async (env, id) => { const f = await env.DB.prepare(`SELECT * FROM fs_files WHERE id = ?1`).bind(str(id, 64)).first(); return own(sc, f) ? f : null; };

  if (route === "list" && m === "GET") {
    const rcics = await rcicList(env).catch(() => []);
    const rows = (await env.DB.prepare(`SELECT f.*, (SELECT CASE WHEN e.viewed_at IS NOT NULL THEN 'viewed' WHEN e.opened_at IS NOT NULL THEN 'opened' ELSE 'unseen' END FROM fs_events e
        WHERE e.file_id = f.id AND e.kind IN ('update','created') AND e.recalled_at IS NULL ORDER BY e.at DESC LIMIT 1) AS seen FROM fs_files f${PID ? " WHERE f.partner_id = ?1" : " WHERE 1=1" + denySql(sc, "f.partner_id")} ORDER BY req_open DESC, COALESCE(req_at, last_update, created) DESC LIMIT 2000`).bind(...(PID ? [PID] : [])).all()).results;
    return json({ ok: true, rows: rows.map((f) => pub(env, f, rcics)), statuses: STATUSES, final: [...FINAL], rcics });
  }
  if (route === "badge" && m === "GET") {
    const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM fs_files WHERE req_open = 1${PID ? " AND partner_id = ?1" : denySql(sc)}`).bind(...(PID ? [PID] : [])).first();
    return json({ ok: true, requests: r ? r.n : 0 });
  }
  if (route === "file" && m === "GET") {
    const f = await fileRow(env, url.searchParams.get("id"));
    if (!f) return json({ ok: false, error: "File not found." }, 404);
    const rcics = await rcicList(env).catch(() => []);
    let events = await eventsOf(env, f.id);
    // delivery state from Resend for recent emails (scheduled, sent, delivered, opened, bounced, canceled …)
    const fresh = events.filter((e) => e.resend_id && !e.recalled_at && !["bounced", "canceled", "complained"].includes(e.email_state)
      && Date.now() - Date.parse(e.send_at || e.at) < 14 * 864e5 && (!e.state_at || Date.now() - Date.parse(e.state_at) > 60000)).slice(0, 6);
    if (fresh.length && env.RESEND_API_KEY) {
      const at = nowIso(), got = await Promise.all(fresh.map((e) => resendGet(env, e.resend_id)));
      const st = []; fresh.forEach((e, i) => { const le = got[i] && got[i].last_event; if (le) { e.email_state = le; st.push(env.DB.prepare(`UPDATE fs_events SET email_state = ?1, state_at = ?2 WHERE id = ?3`).bind(le, at, e.id)); } });
      if (st.length) await env.DB.batch(st);
    }
    return json({ ok: true, file: pub(env, f, rcics), events, statuses: STATUSES, rcics, now: nowIso() });
  }
  // People to start a file from: submitted intake forms, final reviews, temporary forms and CRM contacts.
  if (route === "find" && m === "GET") return json({ ok: true, rows: visibleTo(sc, await findPeople(env, url.searchParams.get("q") || "", PID)) });

  if (route === "create" && m === "POST") {
    const b = await readJson(request, 20000); if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const name = str(b.name, 120), email = str(b.email, 160).toLowerCase();
    if (!name) return json({ ok: false, error: "Enter the client's name." }, 400);
    if (!email || !isEmail(email)) return json({ ok: false, error: "Enter the client's email: updates are sent there." }, 400);
    const status = STATUSES[b.status] ? b.status : "submitted";
    const pr = PID ? { id: null } : await pickRcic(env, b.rcic, true); if (pr.error) return json({ ok: false, error: pr.error }, 400);
    const id = uid(), token = randomToken(), at = nowIso();
    const f = { id, token, name, email, phone: str(b.phone, 40) || null, title: str(b.title, 140) || null, app_no: str(b.app_no, 60) || null,
      submitted_on: /^\d{4}-\d{2}-\d{2}$/.test(b.submitted_on || "") ? b.submitted_on : null, rcic_id: pr.id, status,
      src_type: str(b.src_type, 20) || null, src_id: str(b.src_id, 64) || null, note: str(b.note, 2000) || null };
    if (!(await charge(env, sc, "fs", `File status: ${name}${f.title ? " – " + f.title : ""}`, id))) return needCredit(json, "File status");
    await env.DB.prepare(`INSERT INTO fs_files (id, token, name, email, phone, title, app_no, submitted_on, rcic_id, status, closed_at, src_type, src_id, note, last_update, created, updated)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, ?15)`)
      .bind(id, token, f.name, f.email, f.phone, f.title, f.app_no, f.submitted_on, f.rcic_id, status, FINAL.has(status) ? at : null, f.src_type, f.src_id, f.note, at).run();
    if (PID) await env.DB.prepare(`UPDATE fs_files SET partner_id = ?1 WHERE id = ?2`).bind(PID, id).run();
    const msg = str(b.message, 4000);
    let emailed = false, sent = {};
    const evId = uid(), track = randomToken().slice(0, 32), subject = `Your file has been submitted: ${f.title || "status updates"}`;
    if (b.email_client !== false) emailed = (sent = await deliver(env, { rcicId: f.rcic_id, partnerId: PID, name, to: email, subject, track, text:
      `Hi ${first(name)},\n\n${status === "submitted" ? `Your file${f.title ? ` (${f.title})` : ""} has been submitted to Immigration, Refugees and Citizenship Canada (IRCC)${f.submitted_on ? ` on ${f.submitted_on}` : ""}.` : `We've set up status updates for ${fileLine(f)}. Current status: ${label(status)}.`}${f.app_no ? `\nApplication number: ${f.app_no}` : ""}\n\n${msg ? msg + "\n\n" : ""}We'll email you every update until IRCC makes a final decision. You can see your file status at any time, or ask us for a status update, here:\n${linkOf(env, token)}\n\nWorkerPool` })).ok;
    await env.DB.prepare(`INSERT INTO fs_events (id, file_id, at, kind, status, body, by, emailed, resend_id, track, subject) VALUES (?1, ?2, ?3, 'created', ?4, ?5, 'admin', ?6, ?7, ?8, ?9)`)
      .bind(evId, id, at, status, msg || null, emailed ? 1 : 0, sent.id || null, track, subject).run();
    return json({ ok: true, id, emailed, link: linkOf(env, token) });
  }
  if (route === "edit" && m === "POST") {
    const b = await readJson(request, 20000); if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const f = await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const email = b.email !== undefined ? str(b.email, 160).toLowerCase() : f.email;
    if (!email || !isEmail(email)) return json({ ok: false, error: "Enter a valid email." }, 400);
    const v = (k, n) => (b[k] !== undefined ? str(b[k], n) || null : f[k]);
    const name = v("name", 120); if (!name) return json({ ok: false, error: "Enter the client's name." }, 400);
    const pe = PID ? { id: undefined } : await pickRcic(env, b.rcic, false); if (pe.error) return json({ ok: false, error: pe.error }, 400);
    const sub = b.submitted_on !== undefined ? (/^\d{4}-\d{2}-\d{2}$/.test(b.submitted_on || "") ? b.submitted_on : null) : f.submitted_on;
    await env.DB.prepare(`UPDATE fs_files SET name = ?1, email = ?2, phone = ?3, title = ?4, app_no = ?5, submitted_on = ?6, rcic_id = ?7, note = ?8, updated = ?9 WHERE id = ?10`)
      .bind(name, email, v("phone", 40), v("title", 140), v("app_no", 60), sub, pe.id === undefined ? f.rcic_id : pe.id, v("note", 2000), nowIso(), f.id).run();
    return json({ ok: true });
  }
  // Upload one document for the next update (body = the file; x-file-name; x-doc-name = the name the client sees).
  if (route === "upload" && m === "POST") {
    if (!env.RESUMES) return json({ ok: false, error: "File storage (RESUMES) isn't connected." }, 503);
    const f = await fileRow(env, url.searchParams.get("id")); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const name = fileName(request), buf = await request.arrayBuffer(), chk = fileCheck(name, buf);
    if (chk.error) return json({ ok: false, error: chk.error }, 400);
    let docName = ""; try { docName = decodeURIComponent(request.headers.get("x-doc-name") || ""); } catch (e) {}
    docName = docName.replace(/[\r\n<>]/g, " ").trim().slice(0, 120) || name.replace(/\.[a-z0-9]+$/i, "");
    const id = uid(), key = `fstatus/${f.id}/${id}.${chk.ext}`;
    await env.RESUMES.put(key, buf, { httpMetadata: { contentType: chk.type } });
    await env.DB.prepare(`INSERT INTO fs_docs (id, file_id, name, orig_name, type, size, r2_key, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
      .bind(id, f.id, docName, name, chk.type, buf.byteLength, key, nowIso()).run();
    return json({ ok: true, doc: { id, name: docName, size: buf.byteLength } });
  }
  if (route === "doc" && m === "GET") {
    const d = await env.DB.prepare(`SELECT d.*, f.partner_id FROM fs_docs d JOIN fs_files f ON f.id = d.file_id WHERE d.id = ?1`).bind(str(url.searchParams.get("id"), 64)).first();
    if (!own(sc, d) || !env.RESUMES) return json({ ok: false, error: "Document not found." }, 404);
    const o = await env.RESUMES.get(d.r2_key); if (!o) return json({ ok: false, error: "Document not found." }, 404);
    return fileResponse(o, dlName(d), d.type);
  }
  // Send a status update: { id, status, message, docs: [doc ids from upload], rcic, email_client, delay (minutes: recall window) }
  if (route === "update" && m === "POST") {
    const b = await readJson(request, 20000); if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const f = await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const status = STATUSES[b.status] ? b.status : "update";
    const msg = str(b.message, 6000);
    const ids = (Array.isArray(b.docs) ? b.docs : []).map((x) => str(x, 64)).filter(Boolean).slice(0, 20);
    const docs = ids.length ? (await env.DB.prepare(`SELECT * FROM fs_docs WHERE file_id = ?1 AND event_id IS NULL AND id IN (${ids.map((_, i) => "?" + (i + 2)).join(",")})`).bind(f.id, ...ids).all()).results : [];
    if (status === "update" && !msg && !docs.length) return json({ ok: false, error: "Pick a status, write a message or add a document." }, 400);
    const pu = PID ? { id: undefined } : await pickRcic(env, b.rcic, false); if (pu.error) return json({ ok: false, error: pu.error }, 400);
    const rcicId = pu.id === undefined ? f.rcic_id : pu.id;
    const delay = DELAYS.includes(+b.delay) ? +b.delay : 0;
    const at = nowIso(), evId = uid(), newStatus = status === "update" ? f.status : status, closing = FINAL.has(newStatus);
    const sendAt = delay ? new Date(Date.now() + delay * 60000).toISOString() : null, track = randomToken().slice(0, 32);
    const subject = `${status === "update" ? "Update" : label(status)}: ${f.title || "your immigration file"}`;
    let sent = { ok: false };
    if (b.email_client !== false && f.email && isEmail(f.email)) {
      const link = linkOf(env, f.token);
      const head = status === "update" ? `There's an update on ${fileLine(f)}.` : `There's an update on ${fileLine(f)}.\n\nStatus: ${label(status)}`;
      const final = newStatus === "approved" ? "\n\nCongratulations! Your file is now closed. Keep this email for your records."
        : newStatus === "refused" ? "\n\nWe know this isn't the news you hoped for. Reply to this email and we'll go over your options with you."
        : newStatus === "withdrawn" ? "\n\nYour file is now closed." : "";
      const docLines = docs.length ? `\n\nDocuments for you (download them securely from your file status page):\n${docs.map((d) => `• ${d.name}`).join("\n")}` : "";
      const tail = closing ? `\n\nYour file status page, with every update and document:\n${link}` : `\n\nSee every update${docs.length ? " and download your documents" : ""}, or ask us for a status update at any time:\n${link}`;
      sent = await deliver(env, { rcicId, partnerId: f.partner_id, name: f.name, to: f.email, subject, track, sendAt,
        text: `Hi ${first(f.name)},\n\n${head}${msg ? "\n\n" + msg : ""}${docLines}${final}${tail}\n\nWorkerPool` });
    }
    const st = [
      env.DB.prepare(`INSERT INTO fs_events (id, file_id, at, kind, status, body, by, emailed, resend_id, send_at, track, prev_status, subject, email_state)
        VALUES (?1, ?2, ?3, 'update', ?4, ?5, 'admin', ?6, ?7, ?8, ?9, ?10, ?11, ?12)`)
        .bind(evId, f.id, at, status, msg || null, sent.ok ? 1 : 0, sent.id || null, sendAt, track, f.status, subject, sent.ok ? (sendAt ? "scheduled" : "sent") : null),
      env.DB.prepare(`UPDATE fs_files SET status = ?1, closed_at = ?2, rcic_id = ?3, req_open = 0, last_update = ?4, updated = ?4 WHERE id = ?5`)
        .bind(newStatus, closing ? (f.closed_at || at) : null, rcicId, at, f.id),
      env.DB.prepare(`UPDATE fs_events SET answered = ?1 WHERE file_id = ?2 AND kind = 'request' AND answered IS NULL`).bind(at, f.id),
    ];
    if (docs.length) st.push(env.DB.prepare(`UPDATE fs_docs SET event_id = ?1 WHERE file_id = ?2 AND id IN (${docs.map((_, i) => "?" + (i + 3)).join(",")})`).bind(evId, f.id, ...docs.map((d) => d.id)));
    await env.DB.batch(st);
    if (sent.copy) await env.DB.prepare(`UPDATE fs_events SET copy_id = ?1 WHERE id = ?2`).bind(sent.copy, evId).run();
    return json({ ok: true, emailed: sent.ok, scheduled: sent.ok ? sendAt : null, docs: docs.length, closed: closing, event: evId });
  }
  // Recall an update the client hasn't seen: { id, event, notify }.
  //  • still inside its recall window: the email is cancelled at Resend, and Resend's own state ("canceled") is the confirmation;
  //  • already sent: it can't be taken out of their inbox, but it comes off their status page, its documents stop
  //    downloading, the status goes back, and (notify) a short "please disregard" email follows.
  if (route === "recall" && m === "POST") {
    const b = await readJson(request, 4000); if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const f = await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const e = await env.DB.prepare(`SELECT * FROM fs_events WHERE id = ?1 AND file_id = ?2 AND kind = 'update'`).bind(str(b.event, 64), f.id).first();
    if (!e) return json({ ok: false, error: "Update not found." }, 404);
    if (e.recalled_at) return json({ ok: false, error: "This update was already recalled." }, 409);
    if (e.viewed_at) return json({ ok: false, error: `The client already viewed this update on their page (${e.viewed_at.slice(0, 16).replace("T", " ")} UTC), so it can't be recalled.` }, 409);
    const at = nowIso();
    let result = "page", state = e.email_state || null, confirmed = null;
    if (e.resend_id) {
      if (e.send_at && Date.parse(e.send_at) > Date.now()) {
        if (e.copy_id) try { await fetch(`https://api.resend.com/emails/${e.copy_id}/cancel`, { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } }); } catch (x) {}
        try { await fetch(`https://api.resend.com/emails/${e.resend_id}/cancel`, { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } }); } catch (x) {}
      }
      const g = await resendGet(env, e.resend_id);   // the confirmation: what Resend says happened to the email
      state = g && g.last_event ? g.last_event : state;
      if (state === "canceled") { result = "cancelled"; confirmed = at; }
      else result = "sent";
    } else if (!e.emailed) result = "not_emailed";
    let notified = false;
    if (result === "sent" && b.notify !== false && f.email && isEmail(f.email))
      notified = await sendRf(env, f, `Please disregard: ${e.subject || "our last update"}`,
        `Hi ${first(f.name)},\n\nPlease disregard our email "${e.subject || "update"}" sent ${new Date(e.send_at || e.at).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "long", timeStyle: "short" })}. It was sent in error and has been withdrawn${(await env.DB.prepare(`SELECT COUNT(*) AS n FROM fs_docs WHERE event_id = ?1`).bind(e.id).first()).n ? ", along with its documents" : ""}.\n\nYour file status page shows your current status:\n${linkOf(env, f.token)}\n\nWorkerPool`);
    const note = result === "cancelled" ? `Email cancelled before delivery (Resend confirmed: canceled)`
      : result === "sent" ? `Email had already gone out (Resend: ${state || "sent"}); taken off the status page, documents blocked${notified ? ", disregard email sent" : ""}`
      : `Taken off the status page, documents blocked (no email had been sent)`;
    // the status goes back if this update set it and nothing since changed it
    const revert = e.status !== "update" && f.status === e.status && e.prev_status;
    await env.DB.batch([
      env.DB.prepare(`UPDATE fs_events SET recalled_at = ?1, recall_note = ?2, email_state = ?3, state_at = ?1 WHERE id = ?4`).bind(at, note, state, e.id),
      env.DB.prepare(`UPDATE fs_files SET status = ?1, closed_at = ?2, updated = ?3 WHERE id = ?4`)
        .bind(revert ? e.prev_status : f.status, revert ? (FINAL.has(e.prev_status) ? f.closed_at : null) : f.closed_at, at, f.id),
    ]);
    return json({ ok: true, result, state, confirmed, notified, note });
  }
  // A private note on the file (never shown to the client).
  if (route === "note" && m === "POST") {
    const b = await readJson(request, 8000); if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const f = await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const msg = str(b.message, 3000); if (!msg) return json({ ok: false, error: "Write the note." }, 400);
    await env.DB.prepare(`INSERT INTO fs_events (id, file_id, at, kind, body, by) VALUES (?1, ?2, ?3, 'note', ?4, 'admin')`).bind(uid(), f.id, nowIso(), msg).run();
    return json({ ok: true });
  }
  // Mark the client's request as handled without emailing them (e.g. answered by phone).
  if (route === "dismiss" && m === "POST") {
    const b = await readJson(request, 2000); const f = b && await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const at = nowIso();
    await env.DB.batch([
      env.DB.prepare(`UPDATE fs_files SET req_open = 0, updated = ?1 WHERE id = ?2`).bind(at, f.id),
      env.DB.prepare(`UPDATE fs_events SET answered = ?1 WHERE file_id = ?2 AND kind = 'request' AND answered IS NULL`).bind(at, f.id),
      env.DB.prepare(`INSERT INTO fs_events (id, file_id, at, kind, body, by) VALUES (?1, ?2, ?3, 'note', 'Request marked as handled (client not emailed).', 'admin')`).bind(uid(), f.id, at),
    ]);
    return json({ ok: true });
  }
  if (route === "reopen" && m === "POST") {
    const b = await readJson(request, 2000); const f = b && await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const at = nowIso(), status = STATUSES[b.status] && !FINAL.has(b.status) ? b.status : "processing";
    await env.DB.batch([
      env.DB.prepare(`UPDATE fs_files SET status = ?1, closed_at = NULL, updated = ?2 WHERE id = ?3`).bind(status, at, f.id),
      env.DB.prepare(`INSERT INTO fs_events (id, file_id, at, kind, status, body, by) VALUES (?1, ?2, ?3, 'note', ?4, ?5, 'admin')`).bind(uid(), f.id, at, status, `File reopened (was ${label(f.status)}).`),
    ]);
    return json({ ok: true });
  }
  if (route === "resend-link" && m === "POST") {
    const b = await readJson(request, 2000); const f = b && await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    if (!f.email || !isEmail(f.email)) return json({ ok: false, error: "This file has no valid email." }, 400);
    const ok = await sendRf(env, f, `Your file status: ${f.title || "status updates"}`,
      `Hi ${first(f.name)},\n\nHere's the link to the status of ${fileLine(f)}. Current status: ${label(f.status)}.\n\nSee every update and document, or ask us for a status update at any time:\n${linkOf(env, f.token)}\n\nWorkerPool`);
    return json({ ok, error: ok ? undefined : "The email couldn't be sent." }, ok ? 200 : 502);
  }
  if (route === "delete" && m === "POST") {
    const b = await readJson(request, 2000); const f = b && await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    if (b.confirm !== "DELETE") return json({ ok: false, error: "Confirm the deletion." }, 400);
    const docs = (await env.DB.prepare(`SELECT r2_key FROM fs_docs WHERE file_id = ?1`).bind(f.id).all()).results;
    if (env.RESUMES) for (const d of docs) { try { await env.RESUMES.delete(d.r2_key); } catch (e) {} }
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM fs_docs WHERE file_id = ?1`).bind(f.id),
      env.DB.prepare(`DELETE FROM fs_events WHERE file_id = ?1`).bind(f.id),
      env.DB.prepare(`DELETE FROM fs_files WHERE id = ?1`).bind(f.id),
    ]);
    return json({ ok: true });
  }
  // A document uploaded for an update that wasn't sent.
  if (route === "discard" && m === "POST") {
    const b = await readJson(request, 2000);
    const d0 = b && await env.DB.prepare(`SELECT d.*, f.partner_id FROM fs_docs d JOIN fs_files f ON f.id = d.file_id WHERE d.id = ?1 AND d.event_id IS NULL`).bind(str(b.doc, 64)).first();
    const d = own(sc, d0) ? d0 : null;
    if (d) { if (env.RESUMES) { try { await env.RESUMES.delete(d.r2_key); } catch (e) {} } await env.DB.prepare(`DELETE FROM fs_docs WHERE id = ?1`).bind(d.id).run(); }
    return json({ ok: true });
  }
  return json({ ok: false, error: "Unknown action." }, 404);
}

/* ---------- people to start a file from ---------- */
async function findPeople(env, raw, pid) {
  const q = String(raw).trim().toLowerCase().slice(0, 80);
  if (q.length < 2) return [];
  // every word, in any order and any of the columns; a phone number however it's typed
  const words = [...new Set(q.split(/\s+/).filter(Boolean))].slice(0, 6), digits = q.replace(/\D/g, ""), n = words.length;
  const likes = words.map((w) => "%" + w.slice(0, 40).replace(/[%_\\]/g, (c) => "\\" + c) + "%"), ph = digits.length >= 4 ? "%" + digits + "%" : "~";
  const ANY = (phone, ...cols) => "((" + words.map((_, i) => "(" + cols.map((c) => `LOWER(COALESCE(${c},'')) LIKE ?${i + 1} ESCAPE '\\'`).join(" OR ") + ")").join(" AND ")
    + `) OR REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${phone},''),' ',''),'-',''),'(',''),')',''),'+','') LIKE ?${n + 1})`;
  // a partner firm searches only its own clients (and not the admin CRM): every WHERE gets "AND partner_id = …"
  const run = async (sql, map) => { if (pid && /FROM crm_contacts/.test(sql)) return [];
    if (pid) sql = sql.replace(/\s+ORDER BY/, (m0) => ` AND ${/FROM intakes i/.test(sql) ? "i." : ""}partner_id = ?${n + 2}` + m0);
    try { return (await env.DB.prepare(sql).bind(...likes, ph, ...(pid ? [pid] : [])).all()).results.map(map); } catch (e) { if (!/no such (table|column)/i.test(e.message)) console.log("find:", e.message); return []; } };
  const sets = await Promise.all([
    run(`SELECT i.id, i.partner_id, i.form_key, i.status, i.rcic_id, u.email, u.phone, u.name AS uname,
           TRIM(COALESCE(json_extract(i.data,'$.personal.given_names'),'') || ' ' || COALESCE(json_extract(i.data,'$.personal.family_name'),'')) AS applicant,
           COALESCE(i.submitted, i.updated) AS at
         FROM intakes i JOIN users u ON u.id = i.user_id
         WHERE ${ANY("u.phone", "u.name", "u.email", "json_extract(i.data,'$.personal.given_names')", "json_extract(i.data,'$.personal.family_name')")}
         ORDER BY at DESC LIMIT 8`,
      (r) => ({ partner_id: r.partner_id, src_type: "intake", src_id: r.id, name: r.applicant || r.uname, email: r.email, phone: r.phone, rcic: r.rcic_id, title: r.form_key, sub: ["Intake form", r.form_key, r.status].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, partner_id, client_name, client_email, client_phone, title, status, rcic_id, COALESCE(updated, created) AS at FROM fr_reviews
         WHERE ${ANY("client_phone", "client_name", "client_email")} ORDER BY at DESC LIMIT 8`,
      (r) => ({ partner_id: r.partner_id, src_type: "review", src_id: r.id, name: r.client_name, email: r.client_email, phone: r.client_phone, rcic: r.rcic_id, title: r.title, sub: ["Final review", r.title, r.status].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, partner_id, name, email, phone, rcic_id, json_extract(spec,'$.title') AS title, state, COALESCE(updated, created) AS at FROM quick_forms
         WHERE ${ANY("phone", "name", "email")} ORDER BY at DESC LIMIT 6`,
      (r) => ({ partner_id: r.partner_id, src_type: "quick", src_id: r.id, name: r.name, email: r.email, phone: r.phone, rcic: r.rcic_id, title: r.title, sub: ["Temporary form", r.title, r.state].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, phone, service, status, COALESCE(updated, created) AS at FROM crm_contacts
         WHERE COALESCE(partner_id,'') = '' AND ${ANY("phone", "name", "email")} ORDER BY at DESC LIMIT 8`,
      (r) => ({ src_type: "crm", src_id: r.id, name: r.name, email: r.email, phone: r.phone, rcic: null, title: r.service, sub: ["CRM", r.service, r.status].filter(Boolean).join(" · "), at: r.at })),
  ]);
  return sets.flat().filter((r) => r.name || r.email).map((r) => ({ ...r, at: r.at ? String(r.at).slice(0, 10) : "" })).slice(0, 30);
}
