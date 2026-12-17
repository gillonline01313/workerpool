// File status: keeps the status of a client's immigration file after it has been submitted to IRCC, until the final
// approval or refusal. Admin → File status (admin/file-status.js).
//
// - The admin adds a file (name, email, what was applied for, IRCC application number, date submitted, RCIC) by hand or
//   picked from Intake forms, Final review, Temporary forms or the CRM.
// - The admin sends status updates: a status, a message and any number of documents, each with a name the admin types.
//   The client is emailed from the chosen RCIC ("Name | Firm · powered by WorkerPool Canada", functions/_rcic.js) with
//   the documents attached and a link to their file status page (/fs/TOKEN → /file-status/?t=TOKEN).
// - On that page (or from the link in any email) the client sees every update and can ask for a status update. The
//   request is emailed to the admin (FSTATUS_EMAIL, else ADMIN_EMAIL, else info@), raises a phone alert / admin
//   notification (switch "File status"), and shows on the file in admin until the admin answers it with an update.
// - Approved, Refused or Withdrawn is final: the file is closed and the client can no longer ask for updates
//   (the admin can reopen it).
//
// Client routes take the link's token (?t=). Admin routes are under /api/fstatus/admin/ and need x-admin-key.
// Tables fs_files, fs_events, fs_docs are created automatically; documents go to the RESUMES R2 bucket under fstatus/.
import { json, readJson, str, isEmail, sendEmail, randomToken, fileName, fileCheck, fileResponse, toBase64 } from "../../_lib.js";
import { rcicTables, rcicList, rcicGet, asRcic } from "../../_rcic.js";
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
const site = (env) => env.SITE_URL || "https://workerpool.ca";
const linkOf = (env, token) => `${site(env)}/fs/${token}`;
const notifyTo = (env) => env.FSTATUS_EMAIL || env.ADMIN_EMAIL || "info@workerpool.ca";
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const ATTACH_MAX = 18 * 1024 * 1024;   // documents bigger than this in total go as links only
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
      if (!isAdmin(request, env)) return json({ ok: false, error: "Wrong admin key." }, 401);
      return await admin(ctx, route.slice(6), m);
    }
    return await client(ctx, route, m);
  } catch (e) {
    console.error("fstatus", route, e && e.message);   // never log request bodies
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

/* ---------- shared ---------- */
async function eventsOf(env, fileId) {
  const ev = (await env.DB.prepare(`SELECT * FROM fs_events WHERE file_id = ?1 ORDER BY at DESC`).bind(fileId).all()).results;
  const docs = (await env.DB.prepare(`SELECT id, event_id, name, orig_name, type, size, created FROM fs_docs WHERE file_id = ?1 AND event_id IS NOT NULL ORDER BY created`).bind(fileId).all()).results;
  return ev.map((e) => ({ ...e, docs: docs.filter((d) => d.event_id === e.id) }));
}
const label = (s) => STATUSES[s] || s || "";
const ext = (n) => ((String(n).match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase();
// The client's download name: the name the admin typed, with the file's own extension.
const dlName = (d) => { const e = ext(d.orig_name); const base = String(d.name || "document").replace(/[^\w .()\-]/g, "_").slice(0, 100); return e && !base.toLowerCase().endsWith("." + e) ? `${base}.${e}` : base; };
// Every email to the client: from the file's RCIC ("Name | Firm · powered by WorkerPool Canada"), replies to info@ (FSTATUS_REPLY_TO).
const replyTo = (env) => env.FSTATUS_REPLY_TO || "info@workerpool.ca";
async function sendR(env, rcicId, to, subject, text, _r, opts) { const x = await asRcic(env, rcicId, text, opts); return sendEmail(env, to, subject, x.text, replyTo(env), x.opts); }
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
    await env.DB.prepare(`UPDATE fs_files SET opens = opens + 1, last_open = ?1 WHERE id = ?2`).bind(nowIso(), f.id).run();
    const rc = await rcicGet(env, f.rcic_id).catch(() => null);
    const ev = (await eventsOf(env, f.id)).filter((e) => e.kind !== "note").map((e) => ({ at: e.at, kind: e.kind, status: e.status, label: label(e.status), body: e.body, by: e.by,
      docs: e.docs.map((d) => ({ id: d.id, name: d.name, size: d.size })) }));
    return noStore({ ok: true, name: f.name, first: first(f.name), title: f.title || "", app_no: f.app_no || "", submitted_on: f.submitted_on || "",
      status: f.status, label: label(f.status), final: FINAL.has(f.status), closed_at: f.closed_at, req_open: !!f.req_open, req_at: f.req_at,
      rcic: rc ? { name: rc.name, firm: rc.firm, licence: rc.licence } : null, events: ev });
  }
  if (route === "doc" && m === "GET") {
    const d = await env.DB.prepare(`SELECT * FROM fs_docs WHERE id = ?1 AND file_id = ?2 AND event_id IS NOT NULL`).bind(str(url.searchParams.get("id"), 64), f.id).first();
    if (!d || !env.RESUMES) return noStore({ ok: false, error: "Document not found." }, 404);
    const o = await env.RESUMES.get(d.r2_key);
    if (!o) return noStore({ ok: false, error: "Document not found." }, 404);
    return fileResponse(o, dlName(d), d.type);
  }
  if (route === "request" && m === "POST") {
    if (FINAL.has(f.status)) return noStore({ ok: false, error: `Your file is closed (${label(f.status)}). Contact us if you have a question.` }, 409);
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
    const jobs = [
      sendEmail(env, notifyTo(env), `Status update requested${reminder ? " (reminder)" : ""}: ${f.name || "Client"}${f.title ? " – " + f.title : ""}`,
        `${f.name || "A client"} asked for a status update on their file.\n\nClient: ${f.name || "–"}\nEmail: ${f.email || "–"}${f.phone ? `\nPhone: ${f.phone}` : ""}\nFile: ${f.title || "–"}${f.app_no ? `\nIRCC application: ${f.app_no}` : ""}\nCurrent status: ${label(f.status)}${f.last_update ? ` (last update ${f.last_update.slice(0, 10)})` : ""}\n\n${msg ? `Their message:\n${msg}\n\n` : ""}Answer with a status update (it's emailed to them from the file's RCIC):\n${adminUrl}\n\nWorkerPool`,
        f.email && isEmail(f.email) ? f.email : undefined),
      alert(env, "fstatus", `🔔 Status update requested${reminder ? " (reminder)" : ""}\n${f.name || "Client"} – ${f.title || "File"}${f.app_no ? ` (${f.app_no})` : ""}${msg ? `\n${msg.slice(0, 300)}` : ""}\n\n📋 Open the file:\n${adminUrl}`),
    ];
    if (f.email && isEmail(f.email)) jobs.push(sendR(env, f.rcic_id, f.email, `We got your request: ${f.title || "your file"}`,
      `Hi ${first(f.name)},\n\nThanks, we got your request for a status update on ${fileLine(f)}. We'll check and reply by email.\n\nYour file status page:\n${linkOf(env, f.token)}\n\nWorkerPool`));
    const p = Promise.all(jobs).catch(() => {}); if (waitUntil) waitUntil(p); else await p;
    return noStore({ ok: true, req_at: at });
  }
  return noStore({ ok: false, error: "Unknown request." }, 404);
}

/* ======================= admin ======================= */
async function fileRow(env, id) { return env.DB.prepare(`SELECT * FROM fs_files WHERE id = ?1`).bind(str(id, 64)).first(); }
const pub = (env, f, rcics) => ({ ...f, token: undefined, link: linkOf(env, f.token), label: label(f.status), final: FINAL.has(f.status),
  rcic_name: ((rcics || []).find((r) => r.id === f.rcic_id) || {}).name || "" });

async function admin({ request, env, waitUntil }, route, m) {
  const url = new URL(request.url);

  if (route === "list" && m === "GET") {
    const rcics = await rcicList(env).catch(() => []);
    const rows = (await env.DB.prepare(`SELECT * FROM fs_files ORDER BY req_open DESC, COALESCE(req_at, last_update, created) DESC LIMIT 2000`).all()).results;
    return json({ ok: true, rows: rows.map((f) => pub(env, f, rcics)), statuses: STATUSES, final: [...FINAL], rcics });
  }
  if (route === "badge" && m === "GET") {
    const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM fs_files WHERE req_open = 1`).first();
    return json({ ok: true, requests: r ? r.n : 0 });
  }
  if (route === "file" && m === "GET") {
    const f = await fileRow(env, url.searchParams.get("id"));
    if (!f) return json({ ok: false, error: "File not found." }, 404);
    const rcics = await rcicList(env).catch(() => []);
    return json({ ok: true, file: pub(env, f, rcics), events: await eventsOf(env, f.id), statuses: STATUSES, rcics });
  }
  // People to start a file from: submitted intake forms, final reviews, temporary forms and CRM contacts.
  if (route === "find" && m === "GET") return json({ ok: true, rows: await findPeople(env, url.searchParams.get("q") || "") });

  if (route === "create" && m === "POST") {
    const b = await readJson(request, 20000); if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const name = str(b.name, 120), email = str(b.email, 160).toLowerCase();
    if (!name) return json({ ok: false, error: "Enter the client's name." }, 400);
    if (!email || !isEmail(email)) return json({ ok: false, error: "Enter the client's email: updates are sent there." }, 400);
    const status = STATUSES[b.status] ? b.status : "submitted";
    const pr = await pickRcic(env, b.rcic, true); if (pr.error) return json({ ok: false, error: pr.error }, 400);
    const id = uid(), token = randomToken(), at = nowIso();
    const f = { id, token, name, email, phone: str(b.phone, 40) || null, title: str(b.title, 140) || null, app_no: str(b.app_no, 60) || null,
      submitted_on: /^\d{4}-\d{2}-\d{2}$/.test(b.submitted_on || "") ? b.submitted_on : null, rcic_id: pr.id, status,
      src_type: str(b.src_type, 20) || null, src_id: str(b.src_id, 64) || null, note: str(b.note, 2000) || null };
    await env.DB.prepare(`INSERT INTO fs_files (id, token, name, email, phone, title, app_no, submitted_on, rcic_id, status, closed_at, src_type, src_id, note, last_update, created, updated)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, ?15)`)
      .bind(id, token, f.name, f.email, f.phone, f.title, f.app_no, f.submitted_on, f.rcic_id, status, FINAL.has(status) ? at : null, f.src_type, f.src_id, f.note, at).run();
    const msg = str(b.message, 4000);
    let emailed = false;
    if (b.email_client !== false) emailed = await sendR(env, f.rcic_id, email, `Your file has been submitted: ${f.title || "status updates"}`,
      `Hi ${first(name)},\n\n${status === "submitted" ? `Your file${f.title ? ` (${f.title})` : ""} has been submitted to Immigration, Refugees and Citizenship Canada (IRCC)${f.submitted_on ? ` on ${f.submitted_on}` : ""}.` : `We've set up status updates for ${fileLine(f)}. Current status: ${label(status)}.`}${f.app_no ? `\nApplication number: ${f.app_no}` : ""}\n\n${msg ? msg + "\n\n" : ""}We'll email you every update until IRCC makes a final decision. You can see your file status at any time, or ask us for a status update, here:\n${linkOf(env, token)}\n\nWorkerPool`);
    await env.DB.prepare(`INSERT INTO fs_events (id, file_id, at, kind, status, body, by, emailed) VALUES (?1, ?2, ?3, 'created', ?4, ?5, 'admin', ?6)`)
      .bind(uid(), id, at, status, msg || null, emailed ? 1 : 0).run();
    return json({ ok: true, id, emailed, link: linkOf(env, token) });
  }
  if (route === "edit" && m === "POST") {
    const b = await readJson(request, 20000); if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const f = await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const email = b.email !== undefined ? str(b.email, 160).toLowerCase() : f.email;
    if (!email || !isEmail(email)) return json({ ok: false, error: "Enter a valid email." }, 400);
    const v = (k, n) => (b[k] !== undefined ? str(b[k], n) || null : f[k]);
    const name = v("name", 120); if (!name) return json({ ok: false, error: "Enter the client's name." }, 400);
    const pe = await pickRcic(env, b.rcic, false); if (pe.error) return json({ ok: false, error: pe.error }, 400);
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
    const d = await env.DB.prepare(`SELECT * FROM fs_docs WHERE id = ?1`).bind(str(url.searchParams.get("id"), 64)).first();
    if (!d || !env.RESUMES) return json({ ok: false, error: "Document not found." }, 404);
    const o = await env.RESUMES.get(d.r2_key); if (!o) return json({ ok: false, error: "Document not found." }, 404);
    return fileResponse(o, dlName(d), d.type);
  }
  // Send a status update: { id, status, message, docs: [doc ids from upload], rcic, email_client }
  if (route === "update" && m === "POST") {
    const b = await readJson(request, 20000); if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const f = await fileRow(env, b.id); if (!f) return json({ ok: false, error: "File not found." }, 404);
    const status = STATUSES[b.status] ? b.status : "update";
    const msg = str(b.message, 6000);
    const ids = (Array.isArray(b.docs) ? b.docs : []).map((x) => str(x, 64)).filter(Boolean).slice(0, 20);
    const docs = ids.length ? (await env.DB.prepare(`SELECT * FROM fs_docs WHERE file_id = ?1 AND event_id IS NULL AND id IN (${ids.map((_, i) => "?" + (i + 2)).join(",")})`).bind(f.id, ...ids).all()).results : [];
    if (status === "update" && !msg && !docs.length) return json({ ok: false, error: "Pick a status, write a message or add a document." }, 400);
    const pu = await pickRcic(env, b.rcic, false); if (pu.error) return json({ ok: false, error: pu.error }, 400);
    const rcicId = pu.id === undefined ? f.rcic_id : pu.id;
    const at = nowIso(), evId = uid(), newStatus = status === "update" ? f.status : status, closing = FINAL.has(newStatus);
    // email first, so the log says whether it went
    let emailed = false;
    if (b.email_client !== false && f.email && isEmail(f.email)) {
      const att = []; let tot = 0;
      for (const d of docs) {
        if (tot + (d.size || 0) > ATTACH_MAX || !env.RESUMES) continue;
        const o = await env.RESUMES.get(d.r2_key); if (!o) continue;
        const buf = await o.arrayBuffer(); tot += buf.byteLength; att.push({ filename: dlName(d), content: toBase64(buf) }); d._att = true;
      }
      const link = linkOf(env, f.token);
      const head = status === "update" ? `There's an update on ${fileLine(f)}.` : `There's an update on ${fileLine(f)}.\n\nStatus: ${label(status)}`;
      const final = newStatus === "approved" ? "\n\nCongratulations! Your file is now closed. Keep this email and the documents for your records."
        : newStatus === "refused" ? "\n\nWe know this isn't the news you hoped for. Reply to this email and we'll go over your options with you."
        : newStatus === "withdrawn" ? "\n\nYour file is now closed." : "";
      const docLines = docs.length ? `\n\nDocuments${att.length ? " (attached)" : ""}:\n${docs.map((d) => `• ${d.name}${d._att ? "" : " (download from your file status page)"}`).join("\n")}` : "";
      const tail = closing ? `\n\nYour file status page, with every update and document:\n${link}` : `\n\nSee every update and document, or ask us for a status update at any time:\n${link}`;
      emailed = await sendR(env, rcicId, f.email, `${status === "update" ? "Update" : label(status)}: ${f.title || "your immigration file"}`,
        `Hi ${first(f.name)},\n\n${head}${msg ? "\n\n" + msg : ""}${docLines}${final}${tail}\n\nWorkerPool`, undefined, att.length ? { attachments: att } : {});
    }
    const st = [
      env.DB.prepare(`INSERT INTO fs_events (id, file_id, at, kind, status, body, by, emailed) VALUES (?1, ?2, ?3, 'update', ?4, ?5, 'admin', ?6)`).bind(evId, f.id, at, status, msg || null, emailed ? 1 : 0),
      env.DB.prepare(`UPDATE fs_files SET status = ?1, closed_at = ?2, rcic_id = ?3, req_open = 0, last_update = ?4, updated = ?4 WHERE id = ?5`)
        .bind(newStatus, closing ? (f.closed_at || at) : null, rcicId, at, f.id),
      env.DB.prepare(`UPDATE fs_events SET answered = ?1 WHERE file_id = ?2 AND kind = 'request' AND answered IS NULL`).bind(at, f.id),
    ];
    if (docs.length) st.push(env.DB.prepare(`UPDATE fs_docs SET event_id = ?1 WHERE file_id = ?2 AND id IN (${docs.map((_, i) => "?" + (i + 3)).join(",")})`).bind(evId, f.id, ...docs.map((d) => d.id)));
    await env.DB.batch(st);
    return json({ ok: true, emailed, attached: docs.filter((d) => d._att).length, docs: docs.length, closed: closing });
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
    const ok = await sendR(env, f.rcic_id, f.email, `Your file status: ${f.title || "status updates"}`,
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
    const d = b && await env.DB.prepare(`SELECT * FROM fs_docs WHERE id = ?1 AND event_id IS NULL`).bind(str(b.doc, 64)).first();
    if (d) { if (env.RESUMES) { try { await env.RESUMES.delete(d.r2_key); } catch (e) {} } await env.DB.prepare(`DELETE FROM fs_docs WHERE id = ?1`).bind(d.id).run(); }
    return json({ ok: true });
  }
  return json({ ok: false, error: "Unknown action." }, 404);
}

/* ---------- people to start a file from ---------- */
async function findPeople(env, raw) {
  const q = String(raw).trim().toLowerCase().slice(0, 80);
  if (q.length < 2) return [];
  const like = "%" + q.replace(/[%_\\]/g, (c) => "\\" + c) + "%";
  const L = (c) => `LOWER(COALESCE(${c},'')) LIKE ?1 ESCAPE '\\'`;
  const run = async (sql, map) => { try { return (await env.DB.prepare(sql).bind(like).all()).results.map(map); } catch (e) { return []; } };
  const sets = await Promise.all([
    run(`SELECT i.id, i.form_key, i.status, i.rcic_id, u.email, u.phone, u.name AS uname,
           TRIM(COALESCE(json_extract(i.data,'$.personal.given_names'),'') || ' ' || COALESCE(json_extract(i.data,'$.personal.family_name'),'')) AS applicant,
           COALESCE(i.submitted, i.updated) AS at
         FROM intakes i JOIN users u ON u.id = i.user_id
         WHERE ${L("u.name")} OR ${L("u.email")} OR LOWER(COALESCE(json_extract(i.data,'$.personal.given_names'),'') || ' ' || COALESCE(json_extract(i.data,'$.personal.family_name'),'')) LIKE ?1 ESCAPE '\\'
         ORDER BY at DESC LIMIT 8`,
      (r) => ({ src_type: "intake", src_id: r.id, name: r.applicant || r.uname, email: r.email, phone: r.phone, rcic: r.rcic_id, title: r.form_key, sub: ["Intake form", r.form_key, r.status].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, client_name, client_email, client_phone, title, status, rcic_id, COALESCE(updated, created) AS at FROM fr_reviews
         WHERE ${L("client_name")} OR ${L("client_email")} ORDER BY at DESC LIMIT 8`,
      (r) => ({ src_type: "review", src_id: r.id, name: r.client_name, email: r.client_email, phone: r.client_phone, rcic: r.rcic_id, title: r.title, sub: ["Final review", r.title, r.status].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, phone, rcic_id, json_extract(spec,'$.title') AS title, state, COALESCE(updated, created) AS at FROM quick_forms
         WHERE ${L("name")} OR ${L("email")} ORDER BY at DESC LIMIT 6`,
      (r) => ({ src_type: "quick", src_id: r.id, name: r.name, email: r.email, phone: r.phone, rcic: r.rcic_id, title: r.title, sub: ["Temporary form", r.title, r.state].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, phone, service, status, COALESCE(updated, created) AS at FROM crm_contacts
         WHERE ${L("name")} OR ${L("email")} ORDER BY at DESC LIMIT 8`,
      (r) => ({ src_type: "crm", src_id: r.id, name: r.name, email: r.email, phone: r.phone, rcic: null, title: r.service, sub: ["CRM", r.service, r.status].filter(Boolean).join(" · "), at: r.at })),
  ]);
  return sets.flat().filter((r) => r.name || r.email).map((r) => ({ ...r, at: r.at ? String(r.at).slice(0, 10) : "" })).slice(0, 30);
}
