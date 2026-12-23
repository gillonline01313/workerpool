// Final review: the admin sends a client the complete, final application file (picked from Google Drive or uploaded,
// IMM / XFA forms already flattened in the admin's browser) through a private link. The client views or downloads
// every document, then either certifies the file is good to go or says what needs to change. The RCIC on the file is
// named in the email and on the page. Google Drive names, folders and links are never shown to the client: each
// document is copied into the RESUMES R2 bucket (under review/) with the display name the admin chose.
//
//   Client (header x-review-token, optional x-review-code):
//     GET  /api/review/c/open            the file, its documents and the client's answer
//     GET  /api/review/c/file?d=DOC      one document (marks it viewed)
//     POST /api/review/c/upload          attach a file to a change request (binary, x-file-name)
//     POST /api/review/c/upload-del      { id }
//     POST /api/review/c/respond         { decision: "approve" | "changes", name, comments, doc_comments, agree }
//   RCIC a certified file was forwarded to (header x-forward-token; link /rf/TOKEN → /review/?f=TOKEN):
//     GET  /api/review/f/open            the certified file: client's signed certification and the documents
//     GET  /api/review/f/file?d=DOC      one document · GET /api/review/f/record  the certification record PDF
//   Partner firms use the same admin routes with their portal sign-in (functions/_scope.js): only their own files,
//   one credit (or their plan) per file, the "RCIC" is the firm itself, client emails come from the firm, and the
//   client's answer goes to the firm only (no WorkerPool email, alert or Mail log).
//   Admin (x-admin-key) under /api/review/admin/: forward (make the RCIC link, record PDF attached), forward-email,
//     forward-off, and list, get, count, rcics, rcic-save, save, doc (binary), doc-update,
//     doc-order, doc-delete, file, cfile, send, link, seen, email (correct the client's email after sending), void, unvoid, delete.
// Tables (created automatically): fr_reviews, fr_docs, fr_views, fr_responses, fr_uploads, fr_events, fr_forwards.
import { scopeOf, own, charge, needCredit, denySql } from "../../_scope.js";
import { firmizeMsg, rcicOfFirm, firmInbox, noticeFrom } from "../../_ptools.js";
import { json, readJson, str, isEmail, randomToken, fileName, fileCheck, FILE_MAX, sendEmail } from "../../_lib.js";
import { rcicFromName, quotedFrom, rcicReplyTo, rcicCopy, resendPost } from "../../_rcic.js";
import { FROM, ensureMailTables, logSend } from "../../_mail.js";
import { tgReview } from "../../_telegram.js";

const DOC_MAX = 40 * 1024 * 1024, MAX_DOCS = 80, MAX_CLIENT_FILES = 8, CODE_TRIES = 10;
const site = (env) => env.SITE_URL || "https://workerpool.ca";
export const reviewLink = (env, token) => `${site(env)}/r/${token}`;
const forwardLink = (env, token) => `${site(env)}/rf/${token}`;
const now = () => new Date().toISOString();
const P = (s, d) => { try { const v = JSON.parse(s || ""); return v ?? d; } catch { return d; } };
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const day = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Edmonton", dateStyle: "long" });
const escH = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hdr = (request, k, n) => { try { return str(decodeURIComponent(request.headers.get(k) || ""), n); } catch { return ""; } };
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);

// What the client confirms. Kept with every answer so the record shows the exact words they agreed to.
export const APPROVE_TEXT = "I have opened and reviewed every document in this file. The information in it is true, complete and correct to the best of my knowledge, and I confirm the application is good to go and may be submitted to IRCC. I understand that giving false or misleading information, or leaving out important facts, can lead to a refusal and a five-year ban from applying (misrepresentation, section 40 of the Immigration and Refugee Protection Act).";
export const CHANGES_TEXT = "I have reviewed this file and it is NOT ready to be submitted. The changes I need are described below.";

// File types the admin can add. Display type comes from the bytes, never from Google Drive.
const DOC_TYPES = {
  pdf: ["application/pdf", (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46],
  jpg: ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8], jpeg: ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8],
  png: ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50], webp: ["image/webp", (b) => b[0] === 0x52 && b[8] === 0x57],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", (b) => b[0] === 0x50 && b[1] === 0x4b],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", (b) => b[0] === 0x50 && b[1] === 0x4b],
};
const safeName = (s) => String(s || "Document").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Document";

let ready = false;
async function ensure(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fr_reviews (id TEXT PRIMARY KEY, token TEXT NOT NULL, client_name TEXT, client_email TEXT, client_phone TEXT,
      title TEXT, rcic_id TEXT, rcic TEXT, message TEXT, status TEXT DEFAULT 'draft', link_on INTEGER DEFAULT 1, round INTEGER DEFAULT 1,
      code TEXT, code_fails INTEGER DEFAULT 0, days INTEGER DEFAULT 30, expires TEXT, created TEXT, updated TEXT, sent_at TEXT, emailed_at TEXT,
      opened_at TEXT, last_open TEXT, opens INTEGER DEFAULT 0, responded_at TEXT, admin_seen TEXT, note TEXT)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS fr_reviews_token ON fr_reviews (token)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fr_docs (id TEXT PRIMARY KEY, review_id TEXT NOT NULL, pos INTEGER DEFAULT 0, name TEXT, kind TEXT,
      orig_name TEXT, source TEXT, drive_id TEXT, type TEXT, size INTEGER, pages INTEGER, sha256 TEXT, r2_key TEXT, created TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS fr_docs_review ON fr_docs (review_id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fr_views (review_id TEXT NOT NULL, round INTEGER NOT NULL, doc_id TEXT NOT NULL, first_at TEXT, last_at TEXT,
      n INTEGER DEFAULT 0, PRIMARY KEY (review_id, round, doc_id))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fr_responses (id TEXT PRIMARY KEY, review_id TEXT NOT NULL, round INTEGER, decision TEXT, name TEXT,
      declaration TEXT, comments TEXT, doc_comments TEXT, docs TEXT, files TEXT, at TEXT, ip TEXT, place TEXT, ua TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS fr_responses_review ON fr_responses (review_id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fr_uploads (id TEXT PRIMARY KEY, review_id TEXT NOT NULL, round INTEGER, response_id TEXT, name TEXT,
      type TEXT, size INTEGER, r2_key TEXT, created TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fr_events (id INTEGER PRIMARY KEY AUTOINCREMENT, review_id TEXT NOT NULL, at TEXT, kind TEXT, text TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS fr_events_review ON fr_events (review_id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fr_forwards (id TEXT PRIMARY KEY, review_id TEXT NOT NULL, response_id TEXT NOT NULL, round INTEGER, token TEXT NOT NULL,
      name TEXT, email TEXT, phone TEXT, message TEXT, record_key TEXT, created TEXT, expires TEXT, revoked TEXT, emailed_at TEXT, emailed_to TEXT,
      opened_at TEXT, last_open TEXT, opens INTEGER DEFAULT 0)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS fr_forwards_token ON fr_forwards (token)`),
  ]);
  try { await env.DB.prepare(`ALTER TABLE fr_forwards ADD COLUMN audience TEXT`).run(); } catch (e) {}   // 'client' = the client's own 30-day copy
  // The untouched original of an IMM (XFA) or fillable form: what the RCIC gets for IRCC (the client sees the flattened copy).
  for (const c of ["orig_key TEXT", "orig_size INTEGER", "orig_sha TEXT"]) { try { await env.DB.prepare(`ALTER TABLE fr_docs ADD COLUMN ${c}`).run(); } catch (e) {} }
  ready = true;
}
const event = (env, id, kind, text) => env.DB.prepare(`INSERT INTO fr_events (review_id, at, kind, text) VALUES (?1, ?2, ?3, ?4)`).bind(id, now(), kind, text).run();
// "expired" and "off" are worked out on read.
export const linkState = (r) => (!r.link_on ? "off" : r.expires && Date.parse(r.expires) < Date.now() ? "expired" : "on");
const docsOf = async (env, id) => (await env.DB.prepare(`SELECT * FROM fr_docs WHERE review_id = ?1 ORDER BY pos, created`).bind(id).all()).results;
const rcicOf = (r) => P(r.rcic, null);
const place = (request) => { const cf = request.cf || {}; return [cf.city, cf.region, cf.country].filter(Boolean).join(", "); };

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await ensure(env);
  const route = (params.path || []).join("/"), m = request.method;
  try {
    if (route.startsWith("admin/")) {
      const sc = await scopeOf(request, env);
      if (!sc) return json({ ok: false, error: isAdmin(request, env) ? "Wrong admin key." : "Sign in again: your session ended." }, 401);
      return await admin(ctx, route.slice(6), m, sc);
    }
    if (route.startsWith("c/")) return await client(ctx, route.slice(2), m);
    if (route.startsWith("f/")) return await forwarded(ctx, route.slice(2), m);
    return json({ ok: false, error: "Not found." }, 404);
  } catch (e) {
    console.error("review", route, e);
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

/* ======================= client ======================= */
async function client(ctx, route, m) {
  const { request, env } = ctx;
  const token = request.headers.get("x-review-token") || "";
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return json({ ok: false, error: "This link isn't complete. Open it again from your email or message." }, 400);
  const r = await env.DB.prepare(`SELECT * FROM fr_reviews WHERE token = ?1`).bind(token).first();
  if (r && r.status === "void") return json({ ok: false, error: "This review has been cancelled by the person who sent it. Contact them if you have questions." }, 410);
  if (!r || r.status === "draft") return json({ ok: false, error: "This link isn't valid. Ask the person who sent it for a new one." }, 404);
  const ls = linkState(r);
  if (ls !== "on") return json({ ok: false, error: ls === "expired" ? "This review link has expired. Ask the person who sent it to turn it back on." : "This review link has been turned off. Ask the person who sent it for a new one." }, 410);
  // Optional access code, sent to the client separately.
  if (r.code) {
    if ((r.code_fails || 0) >= CODE_TRIES) return json({ ok: false, error: "Too many wrong codes. Ask the person who sent the link to unlock it.", code: true, locked: true }, 423);
    const c = String(request.headers.get("x-review-code") || "").replace(/\D/g, "");
    if (!c) return json({ ok: false, code: true, error: "" }, 401);
    if (!same(c, r.code)) {
      await env.DB.prepare(`UPDATE fr_reviews SET code_fails = COALESCE(code_fails, 0) + 1 WHERE id = ?1`).bind(r.id).run();
      return json({ ok: false, code: true, error: "That code isn't right. Check the message you were sent with it." }, 401);
    }
    if (r.code_fails) await env.DB.prepare(`UPDATE fr_reviews SET code_fails = 0 WHERE id = ?1`).bind(r.id).run();
  }

  if (route === "open" && m === "GET") {
    const t = now(), firstOpen = !r.opened_at, roundOpen = r.status === "sent";
    await env.DB.prepare(`UPDATE fr_reviews SET opened_at = COALESCE(opened_at, ?1), last_open = ?1, opens = COALESCE(opens, 0) + 1,
      status = CASE WHEN status = 'sent' THEN 'opened' ELSE status END, updated = ?1 WHERE id = ?2`).bind(t, r.id).run();
    if (roundOpen) {
      await event(env, r.id, "opened", `Client opened the link${r.round > 1 ? ` (version ${r.round})` : ""}${place(request) ? " from " + place(request) : ""}`);
      ctx.waitUntil(tgReview(env, r, "opened").catch(() => {}));
    }
    return json({ ok: true, ...(await clientView(env, { ...r, status: roundOpen ? "opened" : r.status })), first: firstOpen });
  }
  if (route === "file" && m === "GET") {
    const u = new URL(request.url), d = await env.DB.prepare(`SELECT * FROM fr_docs WHERE id = ?1 AND review_id = ?2`).bind(u.searchParams.get("d") || "", r.id).first();
    if (!d || !d.r2_key || !env.RESUMES) return json({ ok: false, error: "That document isn't available." }, 404);
    const obj = await env.RESUMES.get(d.r2_key);
    if (!obj) return json({ ok: false, error: "That document isn't available." }, 404);
    const t = now();
    // "Download all" (z=1) doesn't count as opening a document: the client has to open each one to certify it.
    if (u.searchParams.get("z") !== "1") await env.DB.prepare(`INSERT INTO fr_views (review_id, round, doc_id, first_at, last_at, n) VALUES (?1, ?2, ?3, ?4, ?4, 1)
      ON CONFLICT(review_id, round, doc_id) DO UPDATE SET last_at = excluded.last_at, n = n + 1`).bind(r.id, r.round, d.id, t).run();
    return new Response(obj.body, { headers: { "content-type": d.type || "application/octet-stream",
      "content-disposition": `attachment; filename="${safeName(d.name).replace(/"/g, "")}"`, "cache-control": "private, no-store",
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
  }
  const answered = await env.DB.prepare(`SELECT id FROM fr_responses WHERE review_id = ?1 AND round = ?2`).bind(r.id, r.round).first();
  if (answered) return json({ ok: false, error: "You've already answered for this version of the file. If you need to change your answer, reply to the email or contact the person who sent it." }, 409);

  if (route === "upload" && m === "POST") {
    if (!env.RESUMES) return json({ ok: false, error: "File uploads aren't set up." }, 503);
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM fr_uploads WHERE review_id = ?1 AND round = ?2 AND response_id IS NULL`).bind(r.id, r.round).first();
    if ((n && n.n) >= MAX_CLIENT_FILES) return json({ ok: false, error: `You can attach up to ${MAX_CLIENT_FILES} files.` }, 400);
    const name = fileName(request), buf = await request.arrayBuffer(), chk = fileCheck(name, buf);
    if (chk.error) return json({ ok: false, error: chk.error }, 400);
    const id = crypto.randomUUID(), key = `review/${r.id}/client/${id}.${chk.ext}`;
    await env.RESUMES.put(key, buf, { httpMetadata: { contentType: chk.type } });
    await env.DB.prepare(`INSERT INTO fr_uploads (id, review_id, round, name, type, size, r2_key, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
      .bind(id, r.id, r.round, name, chk.type, buf.byteLength, key, now()).run();
    return json({ ok: true, file: { id, name, size: buf.byteLength } });
  }
  if (route === "upload-del" && m === "POST") {
    const b = await readJson(request, 2000) || {};
    const u = await env.DB.prepare(`SELECT * FROM fr_uploads WHERE id = ?1 AND review_id = ?2 AND response_id IS NULL`).bind(str(b.id, 60), r.id).first();
    if (u) { if (env.RESUMES) await env.RESUMES.delete(u.r2_key).catch(() => {}); await env.DB.prepare(`DELETE FROM fr_uploads WHERE id = ?1`).bind(u.id).run(); }
    return json({ ok: true });
  }
  if (route === "respond" && m === "POST") {
    const b = await readJson(request, 60000);
    if (!b) return json({ ok: false, error: "Invalid request." }, 400);
    const decision = b.decision === "approve" ? "approve" : b.decision === "changes" ? "changes" : "";
    const name = str(b.name, 120), comments = str(b.comments, 8000);
    if (!decision) return json({ ok: false, error: "Choose whether the file is good to go or needs changes." }, 400);
    if (name.length < 2) return json({ ok: false, error: "Type your full name." }, 400);
    if (b.agree !== true) return json({ ok: false, error: "Tick the box to confirm." }, 400);
    const docs = await docsOf(env, r.id);
    const views = (await env.DB.prepare(`SELECT doc_id, first_at FROM fr_views WHERE review_id = ?1 AND round = ?2`).bind(r.id, r.round).all()).results;
    const seen = new Map(views.map((v) => [v.doc_id, v.first_at]));
    const docComments = {};
    for (const d of docs) { const c = str((b.doc_comments || {})[d.id], 3000); if (c) docComments[d.id] = c; }
    if (decision === "approve") {
      const left = docs.filter((d) => !seen.has(d.id));
      if (left.length) return json({ ok: false, error: `Open every document before you confirm. Not opened yet: ${left.map((d) => d.name).join(", ")}.` }, 400);
    } else if (!comments && !Object.keys(docComments).length) return json({ ok: false, error: "Tell us what needs to change: write a note on a document or in the box at the end." }, 400);
    const ups = (await env.DB.prepare(`SELECT id, name, size FROM fr_uploads WHERE review_id = ?1 AND round = ?2 AND response_id IS NULL`).bind(r.id, r.round).all()).results;
    const id = crypto.randomUUID(), t = now(), ua = str(request.headers.get("user-agent") || "", 300);
    const snap = docs.map((d) => ({ id: d.id, name: d.name, pages: d.pages, size: d.size, sha256: d.sha256, kind: d.kind, viewed: seen.get(d.id) || null }));
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO fr_responses (id, review_id, round, decision, name, declaration, comments, doc_comments, docs, files, at, ip, place, ua)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`).bind(id, r.id, r.round, decision, name, decision === "approve" ? APPROVE_TEXT : CHANGES_TEXT,
        comments || null, JSON.stringify(docComments), JSON.stringify(snap), JSON.stringify(ups), t, request.headers.get("cf-connecting-ip") || "", place(request), ua),
      env.DB.prepare(`UPDATE fr_uploads SET response_id = ?1 WHERE review_id = ?2 AND round = ?3 AND response_id IS NULL`).bind(id, r.id, r.round),
      env.DB.prepare(`UPDATE fr_reviews SET status = ?1, responded_at = ?2, updated = ?2, admin_seen = NULL WHERE id = ?3`).bind(decision === "approve" ? "approved" : "changes", t, r.id),
    ]);
    await event(env, r.id, decision, decision === "approve" ? `Client certified the file as good to go (signed "${name}")` : `Client asked for changes (${Object.keys(docComments).length} document note(s)${ups.length ? `, ${ups.length} file(s) attached` : ""})`);
    const resp = { decision, name, comments, docComments, docs: snap, files: ups };
    ctx.waitUntil(Promise.all([r.partner_id ? null : tgReview(env, r, decision, resp).catch(() => {}), adminEmail(env, r, resp).catch(() => {}),
      ...(decision === "approve" ? [clientCopy(env, r, id).catch(() => {})] : [])]));
    return json({ ok: true, ...(await clientView(env, { ...r, status: decision === "approve" ? "approved" : "changes" })) });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

async function clientView(env, r) {
  const docs = await docsOf(env, r.id);
  const views = (await env.DB.prepare(`SELECT doc_id FROM fr_views WHERE review_id = ?1 AND round = ?2`).bind(r.id, r.round).all()).results;
  const seen = new Set(views.map((v) => v.doc_id));
  const resp = await env.DB.prepare(`SELECT decision, name, comments, doc_comments, files, at FROM fr_responses WHERE review_id = ?1 AND round = ?2`).bind(r.id, r.round).first();
  const ups = resp ? [] : (await env.DB.prepare(`SELECT id, name, size FROM fr_uploads WHERE review_id = ?1 AND round = ?2 AND response_id IS NULL ORDER BY created`).bind(r.id, r.round).all()).results;
  const rc = rcicOf(r);
  return {
    review: { title: r.title, name: r.client_name, first: first(r.client_name), message: r.message || "", round: r.round, expires: r.expires, status: r.status,
      rcic: rc ? { name: rc.name, licence: rc.licence || "", firm: rc.firm || "" } : null },
    // Only what the client needs: never the Drive id, original file name or storage key.
    docs: docs.map((d) => ({ id: d.id, name: d.name, kind: d.kind, type: d.type, size: d.size, pages: d.pages, viewed: seen.has(d.id) })),
    response: resp ? { decision: resp.decision, name: resp.name, comments: resp.comments || "", doc_comments: P(resp.doc_comments, {}), files: P(resp.files, []), at: resp.at } : null,
    uploads: ups, approveText: APPROVE_TEXT, changesText: CHANGES_TEXT,
  };
}

async function adminEmail(env, r, resp) {
  let to = env.ADMIN_EMAIL, where = `Open it in admin: ${site(env)}/admin/#review=${r.id}`;
  if (r.partner_id) {   // a partner firm's client: the firm is told, not WorkerPool
    const f = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(r.partner_id).first();
    to = f ? firmInbox(f) : null; where = `Open it in your partner portal → Final review: ${site(env)}/partners/`;
  }
  if (!to) return;
  const ok = resp.decision === "approve";
  const notes = Object.entries(resp.docComments || {}).map(([id, c]) => `• ${(resp.docs.find((d) => d.id === id) || {}).name || "Document"}: ${c}`).join("\n");
  const nf = await noticeFrom(env, { partnerId: r.partner_id, rcicId: r.rcic_id, rc: rcicOf(r) });   // from the file's RCIC, like the emails the client got
  await sendEmail(env, to, `${ok ? "✅ Good to go" : "✏️ Changes requested"}: ${r.client_name} – ${r.title}`,
    `${r.client_name} ${ok ? "certified the final file as good to go" : "asked for changes to the final file"} (${r.title}${r.round > 1 ? `, version ${r.round}` : ""}).\n` +
    `Signed: ${resp.name}\n` + (notes ? `\nNotes on documents:\n${notes}\n` : "") + (resp.comments ? `\nComments:\n${resp.comments}\n` : "") +
    (resp.files.length ? `\nFiles attached: ${resp.files.length}\n` : "") + `\n${where}${nf.line}`, r.client_email || undefined, nf.opts);
}

/* ======================= admin ======================= */
async function rcicTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS rcic_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, licence TEXT, firm TEXT, address TEXT, phone TEXT, email TEXT, updated TEXT)`).run();
}
// A partner firm's "RCIC" on its files is the firm itself (functions/_ptools.js rcicOfFirm).
const firmRc = (p) => { const r = rcicOfFirm(p); return { id: "firm", name: r.name, licence: r.licence, firm: r.firm, phone: p.phone || null, email: firmInbox(p) }; };
async function admin(ctx, route, m, sc) {
  const { request, env } = ctx, url = new URL(request.url), q = (k) => url.searchParams.get(k) || "";
  try { await env.DB.prepare(`ALTER TABLE fr_reviews ADD COLUMN partner_id TEXT`).run(); } catch (e) {}
  const PID = sc.admin ? null : sc.pid, A = PID ? " AND partner_id = ?1" : denySql(sc), W = PID ? " WHERE r.partner_id = ?1" : denySql(sc, "r.partner_id") ? " WHERE 1=1" + denySql(sc, "r.partner_id") : "", BA = PID ? [PID] : [];
  const mine = async (id) => { if (!id) return false; const x = await env.DB.prepare(`SELECT partner_id FROM fr_reviews WHERE id = ?1`).bind(String(id).slice(0, 40)).first(); return own(sc, x); };
  if (PID && route === "rcic-save") return json({ ok: false, error: "Your firm's RCIC details are in Account." }, 403);
  if (PID && route === "rcics") return json({ ok: true, rows: [firmRc(sc.partner)] });
  if (route === "count" && m === "GET") {
    const c = await env.DB.prepare(`SELECT COUNT(*) AS n FROM fr_reviews WHERE status IN ('approved', 'changes') AND admin_seen IS NULL${A}`).bind(...BA).first();
    return json({ ok: true, unseen: (c && c.n) || 0 });
  }
  if (route === "list" && m === "GET") {
    const rows = (await env.DB.prepare(`SELECT r.id, r.token, r.client_name, r.client_email, r.client_phone, r.title, r.rcic, r.status, r.link_on, r.round, r.expires,
      r.created, r.updated, r.sent_at, r.opened_at, r.last_open, r.responded_at, r.admin_seen,
      (SELECT COUNT(*) FROM fr_docs d WHERE d.review_id = r.id) AS docs,
      (SELECT COUNT(*) FROM fr_views v WHERE v.review_id = r.id AND v.round = r.round AND v.doc_id IN (SELECT id FROM fr_docs d2 WHERE d2.review_id = r.id)) AS viewed
      FROM fr_reviews r${W} ORDER BY COALESCE(r.responded_at, r.updated) DESC LIMIT 500`).bind(...BA).all()).results;
    return json({ ok: true, rows: rows.map((r) => ({ ...r, rcic: rcicOf(r), link: reviewLink(env, r.token), link_state: linkState(r) })) });
  }
  if (route === "get" && m === "GET") {
    const r = await env.DB.prepare(`SELECT * FROM fr_reviews WHERE id = ?1`).bind(q("id")).first();
    if (!own(sc, r)) return json({ ok: false, error: "Not found." }, 404);
    const [docs, views, responses, uploads, events] = await Promise.all([
      docsOf(env, r.id),
      env.DB.prepare(`SELECT * FROM fr_views WHERE review_id = ?1`).bind(r.id).all().then((x) => x.results),
      env.DB.prepare(`SELECT * FROM fr_responses WHERE review_id = ?1 ORDER BY at DESC`).bind(r.id).all().then((x) => x.results),
      env.DB.prepare(`SELECT id, round, response_id, name, type, size, created FROM fr_uploads WHERE review_id = ?1 ORDER BY created`).bind(r.id).all().then((x) => x.results),
      env.DB.prepare(`SELECT at, kind, text FROM fr_events WHERE review_id = ?1 ORDER BY id DESC LIMIT 300`).bind(r.id).all().then((x) => x.results),
    ]);
    const forwards = (await env.DB.prepare(`SELECT id, response_id, round, token, name, email, phone, audience, created, expires, revoked, emailed_at, emailed_to, opened_at, last_open, opens
      FROM fr_forwards WHERE review_id = ?1 ORDER BY created DESC`).bind(r.id).all()).results.map((f) => ({ ...f, link: forwardLink(env, f.token), state: fwdState(f) }));
    return json({ ok: true, review: { ...r, rcic: rcicOf(r), link: reviewLink(env, r.token), link_state: linkState(r) }, docs, views,
      responses: responses.map((x) => ({ ...x, doc_comments: P(x.doc_comments, {}), docs: P(x.docs, []), files: P(x.files, []) })), uploads, events, forwards,
      files_on: !!env.RESUMES, mail_on: !!env.RESEND_API_KEY });
  }
  if (route === "rcics" && m === "GET") {
    await rcicTable(env);
    return json({ ok: true, rows: (await env.DB.prepare(`SELECT * FROM rcic_profiles ORDER BY name`).all()).results });
  }
  if (route === "file" || route === "cfile") {
    const t = route === "file" ? "fr_docs" : "fr_uploads";
    const d = await env.DB.prepare(`SELECT x.name, x.type, x.r2_key, r.partner_id FROM ${t} x JOIN fr_reviews r ON r.id = x.review_id WHERE x.id = ?1`).bind(q("id")).first();
    if (!own(sc, d) || !d.r2_key || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const obj = await env.RESUMES.get(d.r2_key);
    if (!obj) return json({ ok: false, error: "That file was removed." }, 404);
    return new Response(obj.body, { headers: { "content-type": d.type || "application/octet-stream", "content-disposition": `attachment; filename="${safeName(d.name).replace(/"/g, "")}"`,
      "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
  }
  if ((route === "doc" || route === "doc-orig") && !(await mine(q("id")))) return json({ ok: false, error: "Not found." }, 404);
  if (route === "doc" && m === "POST") return addDoc(request, env, q("id"));
  if (route === "doc-orig" && m === "POST") return addOriginal(request, env, q("id"), q("doc"));
  if (route === "forward" && m === "POST") return makeForward(ctx, sc);
  if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const b = await readJson(request, 40000);
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  const t = now();

  if (route === "rcic-save") {
    await rcicTable(env);
    const name = str(b.name, 120);
    if (!name) return json({ ok: false, error: "Type the RCIC's name." }, 400);
    const id = str(b.id, 40) || crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO rcic_profiles (id, name, licence, firm, address, phone, email, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, licence = excluded.licence, firm = excluded.firm, address = excluded.address, phone = excluded.phone, email = excluded.email, updated = excluded.updated`)
      .bind(id, name, str(b.licence, 40) || null, str(b.firm, 160) || null, str(b.address, 300) || null, str(b.phone, 40) || null, str(b.email, 160) || null, t).run();
    return json({ ok: true, id });
  }
  if (route === "save") {
    const name = str(b.client_name, 120), title = str(b.title, 160), email = str(b.client_email, 160).toLowerCase();
    if (!name) return json({ ok: false, error: "Type the client's name." }, 400);
    if (!title) return json({ ok: false, error: "Say which application this is (for example: Work permit (C16) – complete file)." }, 400);
    if (email && !isEmail(email)) return json({ ok: false, error: "That email doesn't look right." }, 400);
    await rcicTable(env);
    const rc = PID ? firmRc(sc.partner) : b.rcic_id ? await env.DB.prepare(`SELECT id, name, licence, firm, phone, email FROM rcic_profiles WHERE id = ?1`).bind(str(b.rcic_id, 40)).first() : null;
    if (!rc) return json({ ok: false, error: "Pick the RCIC who is sending this file (or add one)." }, 400);
    const days = Math.min(90, Math.max(1, parseInt(b.days, 10) || 30));
    const v = [name, email || null, str(b.client_phone, 40) || null, title, PID ? null : rc.id, JSON.stringify(rc), str(b.message, 3000) || null, days, str(b.note, 2000) || null];
    if (b.id) {
      const r = await env.DB.prepare(`SELECT * FROM fr_reviews WHERE id = ?1`).bind(str(b.id, 40)).first();
      if (!own(sc, r)) return json({ ok: false, error: "Not found." }, 404);
      let code = r.code;
      if (b.code === false) code = null; else if (b.code === true && !code) code = newCode(); else if (b.code === "new") code = newCode();
      await env.DB.prepare(`UPDATE fr_reviews SET client_name = ?1, client_email = ?2, client_phone = ?3, title = ?4, rcic_id = ?5, rcic = ?6, message = ?7, days = ?8, note = ?9,
        code = ?10, code_fails = 0, updated = ?11 WHERE id = ?12`).bind(...v, code, t, r.id).run();
      return json({ ok: true, id: r.id });
    }
    const id = crypto.randomUUID();
    if (!(await charge(env, sc, "fr", `Final review: ${name} – ${title}`, id))) return needCredit(json, "Final review");
    await env.DB.prepare(`INSERT INTO fr_reviews (id, token, client_name, client_email, client_phone, title, rcic_id, rcic, message, days, note, code, status, link_on, round, created, updated)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'draft', 1, 1, ?13, ?13)`).bind(id, randomToken(), ...v, b.code ? newCode() : null, t).run();
    if (PID) await env.DB.prepare(`UPDATE fr_reviews SET partner_id = ?1 WHERE id = ?2`).bind(PID, id).run();
    await event(env, id, "created", "Final review started");
    return json({ ok: true, id });
  }
  const r0 = await env.DB.prepare(`SELECT * FROM fr_reviews WHERE id = ?1`).bind(str(b.id || b.review_id, 40)).first(), r = own(sc, r0) ? r0 : null;
  if (!r && route !== "doc-update" && route !== "doc-delete") return json({ ok: false, error: "Not found." }, 404);

  if (route === "doc-update" || route === "doc-delete") {   // these name the document, not the file: check its file is the caller's
    const dd = await env.DB.prepare(`SELECT r.partner_id FROM fr_docs d JOIN fr_reviews r ON r.id = d.review_id WHERE d.id = ?1`).bind(str(b.doc_id, 40)).first();
    if (!own(sc, dd)) return json({ ok: false, error: "Not found." }, 404);
  }
  if (route === "doc-update") {
    const name = safeName(str(b.name, 140));
    await env.DB.prepare(`UPDATE fr_docs SET name = ?1 WHERE id = ?2`).bind(name, str(b.doc_id, 40)).run();
    return json({ ok: true, name });
  }
  if (route === "doc-delete") {
    const d = await env.DB.prepare(`SELECT * FROM fr_docs WHERE id = ?1`).bind(str(b.doc_id, 40)).first();
    if (d) {
      if (d.r2_key && env.RESUMES) await env.RESUMES.delete(d.r2_key).catch(() => {});
      if (d.orig_key && env.RESUMES) await env.RESUMES.delete(d.orig_key).catch(() => {});
      await env.DB.batch([env.DB.prepare(`DELETE FROM fr_docs WHERE id = ?1`).bind(d.id), env.DB.prepare(`DELETE FROM fr_views WHERE doc_id = ?1`).bind(d.id)]);
      await event(env, d.review_id, "doc", `Removed “${d.name}”`);
    }
    return json({ ok: true });
  }
  if (route === "doc-order") {
    const ids = Array.isArray(b.ids) ? b.ids.slice(0, MAX_DOCS).map((x) => str(x, 40)) : [];
    if (ids.length) await env.DB.batch(ids.map((d, i) => env.DB.prepare(`UPDATE fr_docs SET pos = ?1 WHERE id = ?2 AND review_id = ?3`).bind(i + 1, d, r.id)));
    return json({ ok: true });
  }
  if (r && r.status === "void" && route !== "unvoid" && route !== "note" && route !== "forward-off") return json({ ok: false, error: "This review is voided. Restore it first." }, 400);
  if (route === "email") {
    // Correct the client's email on a review that was already sent. Optionally make a new link (so the copy that went to
    // the wrong address stops working) and email the review to the corrected address.
    const email = str(b.email, 160).toLowerCase();
    if (!email || !isEmail(email)) return json({ ok: false, error: "That email doesn't look right." }, 400);
    const old = r.client_email || "";
    const token = b.replace ? randomToken() : r.token;
    await env.DB.prepare(`UPDATE fr_reviews SET client_email = ?1, token = ?2, updated = ?3 WHERE id = ?4`).bind(email, token, t, r.id).run();
    await event(env, r.id, "email-fix", old ? `Client email corrected: ${old} → ${email}` : `Client email added: ${email}`);
    if (b.replace) await event(env, r.id, "link", "Link replaced: the link sent to the old address no longer works");
    let emailed = null;
    if (b.resend && r.status !== "draft") {
      const rr = { ...r, client_email: email, token };
      if (!rr.expires || Date.parse(rr.expires) < Date.now() || !rr.link_on) {
        rr.expires = new Date(Date.now() + (r.days || 30) * 864e5).toISOString(); rr.link_on = 1;
        await env.DB.prepare(`UPDATE fr_reviews SET link_on = 1, expires = ?1 WHERE id = ?2`).bind(rr.expires, r.id).run();
      }
      emailed = await clientEmail(env, rr, await docsOf(env, r.id), { update: false, again: false });
      if (emailed.ok) { await env.DB.prepare(`UPDATE fr_reviews SET emailed_at = ?1 WHERE id = ?2`).bind(t, r.id).run(); await event(env, r.id, "email", `Email sent to ${email}`); }
    }
    return json({ ok: true, link: reviewLink(env, token), emailed });
  }
  if (route === "void") {
    // Cancels a sent review but keeps its record (documents, answers, activity). The client's link stops working.
    if (r.status === "draft") return json({ ok: false, error: "This review hasn't been sent: delete it instead." }, 400);
    const why = str(b.reason, 500);
    await env.DB.prepare(`UPDATE fr_reviews SET status = 'void', link_on = 0, admin_seen = COALESCE(admin_seen, ?1), updated = ?1 WHERE id = ?2`).bind(t, r.id).run();
    await event(env, r.id, "void", `Voided: the client's link no longer works${why ? ` (reason: ${why})` : ""}`);
    return json({ ok: true });
  }
  if (route === "unvoid") {
    if (r.status !== "void") return json({ ok: true });
    const resp = await env.DB.prepare(`SELECT decision FROM fr_responses WHERE review_id = ?1 AND round = ?2`).bind(r.id, r.round).first();
    const st = resp ? (resp.decision === "approve" ? "approved" : "changes") : r.opened_at ? "opened" : "sent";
    await env.DB.prepare(`UPDATE fr_reviews SET status = ?1, updated = ?2 WHERE id = ?3`).bind(st, t, r.id).run();
    await event(env, r.id, "void", "Restored (no longer void). The link is still off: turn it back on to let the client open it");
    return json({ ok: true });
  }
  if (route === "send") {
    const docs = await docsOf(env, r.id);
    if (!docs.length) return json({ ok: false, error: "Add the documents first." }, 400);
    const answered = await env.DB.prepare(`SELECT id FROM fr_responses WHERE review_id = ?1 AND round = ?2`).bind(r.id, r.round).first();
    const round = answered ? r.round + 1 : r.round, expires = new Date(Date.now() + (r.days || 30) * 864e5).toISOString();
    await env.DB.prepare(`UPDATE fr_reviews SET status = 'sent', round = ?1, sent_at = ?2, expires = ?3, link_on = 1, code_fails = 0, responded_at = CASE WHEN ?4 THEN NULL ELSE responded_at END,
      admin_seen = ?2, updated = ?2 WHERE id = ?5`).bind(round, t, expires, answered ? 1 : 0, r.id).run();
    const rr = { ...r, round, expires, status: "sent" };
    await event(env, r.id, "sent", r.sent_at ? (answered ? `New version ${round} sent for review` : "Sent again") : "Sent to the client for final review");
    let emailed = null;
    if (b.email !== false) {
      if (!r.client_email) emailed = { ok: false, error: "No email for this client: copy the link or send it on WhatsApp." };
      else emailed = await clientEmail(env, rr, docs, { update: round > 1 || !!r.sent_at, again: !!r.sent_at && !answered });
      if (emailed.ok) { await env.DB.prepare(`UPDATE fr_reviews SET emailed_at = ?1 WHERE id = ?2`).bind(t, r.id).run(); await event(env, r.id, "email", `Email sent to ${r.client_email}`); }
    }
    return json({ ok: true, round, link: reviewLink(env, r.token), code: r.code || "", emailed });
  }
  if (route === "link") {
    const a = str(b.action, 20);
    if (a === "off") { await env.DB.prepare(`UPDATE fr_reviews SET link_on = 0, updated = ?1 WHERE id = ?2`).bind(t, r.id).run(); await event(env, r.id, "link", "Link turned off"); }
    else if (a === "on" || a === "extend") {
      const days = Math.min(90, Math.max(1, parseInt(b.days, 10) || r.days || 30));
      const exp = new Date(Date.now() + days * 864e5).toISOString();
      await env.DB.prepare(`UPDATE fr_reviews SET link_on = 1, expires = ?1, code_fails = 0, updated = ?2 WHERE id = ?3`).bind(exp, t, r.id).run();
      await event(env, r.id, "link", `Link on until ${day(exp)}`);
    } else if (a === "replace") {
      await env.DB.prepare(`UPDATE fr_reviews SET token = ?1, updated = ?2 WHERE id = ?3`).bind(randomToken(), t, r.id).run();
      await event(env, r.id, "link", "Link replaced: the old link no longer works");
    } else if (a === "reopen") {
      // Lets the client answer again on the same documents (for example they ticked the wrong choice).
      await env.DB.prepare(`UPDATE fr_reviews SET round = round + 1, status = 'sent', responded_at = NULL, link_on = 1, updated = ?1 WHERE id = ?2`).bind(t, r.id).run();
      await event(env, r.id, "link", `Reopened so the client can answer again (version ${r.round + 1})`);
    } else return json({ ok: false, error: "Unknown action." }, 400);
    return json({ ok: true });
  }
  if (route === "forward-email") {
    const f = await env.DB.prepare(`SELECT * FROM fr_forwards WHERE id = ?1 AND review_id = ?2`).bind(str(b.fid, 40), r.id).first();
    if (!f || f.revoked) return json({ ok: false, error: "That forward link is turned off. Make a new one." }, 400);
    const to = str(b.email, 160).toLowerCase();
    if (!isEmail(to)) return json({ ok: false, error: "Type the RCIC's email." }, 400);
    const res = await forwardEmail(env, r, f, to, str(b.message, 3000), !!b.attach_docs);
    if (!res.ok) return json({ ok: false, error: res.error }, 502);
    await env.DB.prepare(`UPDATE fr_forwards SET emailed_at = ?1, emailed_to = ?2, email = ?2 WHERE id = ?3`).bind(t, to, f.id).run();
    await event(env, r.id, "forward", `Certified file emailed to ${to}${res.attached ? ` with ${res.attached} document(s) attached` : ""}${res.note ? ` (${res.note})` : ""}`);
    return json({ ok: true, attached: res.attached, note: res.note || "" });
  }
  if (route === "forward-off") {
    const f = await env.DB.prepare(`SELECT * FROM fr_forwards WHERE id = ?1 AND review_id = ?2`).bind(str(b.fid, 40), r.id).first();
    if (f && !f.revoked) { await env.DB.prepare(`UPDATE fr_forwards SET revoked = ?1 WHERE id = ?2`).bind(t, f.id).run(); await event(env, r.id, "forward", `Forward link to ${f.name || "the RCIC"} turned off`); }
    return json({ ok: true });
  }
  if (route === "seen") { await env.DB.prepare(`UPDATE fr_reviews SET admin_seen = ?1 WHERE id = ?2`).bind(t, r.id).run(); return json({ ok: true }); }
  if (route === "note") { await env.DB.prepare(`UPDATE fr_reviews SET note = ?1, updated = ?2 WHERE id = ?3`).bind(str(b.note, 4000) || null, t, r.id).run(); return json({ ok: true }); }
  if (route === "delete") {
    const keys = [...(await docsOf(env, r.id)).map((d) => d.r2_key),
      ...(await env.DB.prepare(`SELECT r2_key FROM fr_uploads WHERE review_id = ?1`).bind(r.id).all()).results.map((u) => u.r2_key),
      ...(await env.DB.prepare(`SELECT record_key FROM fr_forwards WHERE review_id = ?1`).bind(r.id).all()).results.map((f) => f.record_key),
      ...(await env.DB.prepare(`SELECT orig_key FROM fr_docs WHERE review_id = ?1`).bind(r.id).all()).results.map((d) => d.orig_key)].filter(Boolean);
    if (env.RESUMES) for (const k of keys) await env.RESUMES.delete(k).catch(() => {});
    await env.DB.batch(["fr_docs", "fr_views", "fr_responses", "fr_uploads", "fr_events", "fr_forwards"].map((tb) => env.DB.prepare(`DELETE FROM ${tb} WHERE review_id = ?1`).bind(r.id))
      .concat([env.DB.prepare(`DELETE FROM fr_reviews WHERE id = ?1`).bind(r.id)]));
    return json({ ok: true });
  }
  return json({ ok: false, error: "Not found." }, 404);
}
/* ======================= forwarding a certified file to the RCIC ======================= */
const fwdState = (f) => (f.revoked ? "off" : f.expires && Date.parse(f.expires) < Date.now() ? "expired" : "on");
const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
const ATTACH_MAX = 20 * 1024 * 1024;

// Makes the RCIC's private link for one certified answer. Body: { id, response_id, name, email, phone, days, record (base64 PDF made in the admin's browser) }.
async function makeForward(ctx, sc) {
  const { request, env } = ctx;
  const b = await readJson(request, 6 * 1024 * 1024);
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  const r = await env.DB.prepare(`SELECT * FROM fr_reviews WHERE id = ?1`).bind(str(b.id, 40)).first();
  if (!own(sc, r)) return json({ ok: false, error: "Not found." }, 404);
  if (r.status === "void") return json({ ok: false, error: "This review is voided. Restore it first." }, 400);
  const resp = await env.DB.prepare(`SELECT * FROM fr_responses WHERE id = ?1 AND review_id = ?2`).bind(str(b.response_id, 60), r.id).first();
  if (!resp || resp.decision !== "approve") return json({ ok: false, error: "Only a file the client certified as good to go can be forwarded." }, 400);
  const id = crypto.randomUUID(), t = now(), days = Math.min(90, Math.max(1, parseInt(b.days, 10) || 30));
  let recordKey = null;
  if (b.record && env.RESUMES) {
    let pdf = null; try { pdf = unb64(String(b.record)); } catch {}
    if (pdf && pdf.length > 8 && pdf[0] === 0x25 && pdf[1] === 0x50) { recordKey = `review/${r.id}/forward/${id}.pdf`; await env.RESUMES.put(recordKey, pdf, { httpMetadata: { contentType: "application/pdf" } }); }
  }
  const token = randomToken(), exp = new Date(Date.now() + days * 864e5).toISOString(), name = str(b.name, 120) || (rcicOf(r) || {}).name || "RCIC";
  await env.DB.prepare(`INSERT INTO fr_forwards (id, review_id, response_id, round, token, name, email, phone, record_key, created, expires, opens) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0)`)
    .bind(id, r.id, resp.id, resp.round, token, name, str(b.email, 160).toLowerCase() || null, str(b.phone, 40) || null, recordKey, t, exp).run();
  await event(env, r.id, "forward", `Forward link made for ${name} (certified version ${resp.round}, works until ${day(exp)})`);
  return json({ ok: true, fid: id, link: forwardLink(env, token), expires: exp });
}

// The certified documents: the ones the client was shown when they certified (unchanged copies only flagged if changed).
async function forwardDocs(env, r, resp) {
  const snap = P(resp.docs, []), docs = await docsOf(env, r.id), byId = new Map(docs.map((d) => [d.id, d]));
  return snap.map((s) => { const d = byId.get(s.id); return { id: s.id, name: (d && d.name) || s.name, kind: s.kind, pages: s.pages, size: (d && d.size) || s.size, sha256: s.sha256,
    viewed: s.viewed, type: d ? d.type : null, r2_key: d ? d.r2_key : null, orig_key: d ? d.orig_key || null : null, orig_size: d ? d.orig_size || null : null, missing: !d, changed: !!(d && s.sha256 && d.sha256 && d.sha256 !== s.sha256) }; });
}

async function forwardEmail(env, r, f, to, message, attachDocs) {
  if (!env.RESEND_API_KEY) return { ok: false, error: "Email isn't set up (RESEND_API_KEY)." };
  const resp = await env.DB.prepare(`SELECT * FROM fr_responses WHERE id = ?1`).bind(f.response_id).first();
  if (!resp) return { ok: false, error: "The client's certification wasn't found." };
  const rc = rcicOf(r) || {}, link = forwardLink(env, f.token), base = FROM(env), from = (base.match(/<([^>]+)>/) || [])[1] || base;
  const docs = await forwardDocs(env, r, resp), when = new Date(resp.at).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "long", timeStyle: "short" });
  const attachments = []; let size = 0, attached = 0, note = "";
  if (f.record_key && env.RESUMES) { const o = await env.RESUMES.get(f.record_key); if (o) { const u = new Uint8Array(await o.arrayBuffer()); size += u.length;
    attachments.push({ filename: `Certification record - ${safeName(r.client_name)}.pdf`, content: b64(u) }); } }
  if (attachDocs && env.RESUMES) {
    const ok = docs.filter((d) => d.r2_key && !d.changed), total = ok.reduce((a, d) => a + ((d.orig_key ? d.orig_size : d.size) || 0), 0);
    if (size + total > ATTACH_MAX) note = "documents not attached: over 20 MB, the RCIC uses the link";
    // IMM forms: the original XFA for IRCC
    else for (const d of ok) { const o = await env.RESUMES.get(d.orig_key || d.r2_key); if (!o) continue; const u = new Uint8Array(await o.arrayBuffer()); size += u.length; attachments.push({ filename: safeName(d.name), content: b64(u) }); attached++; }
  }
  const first = String(f.name || rc.name || "").trim().split(/\s+/)[0] || "there";
  const subject = `Certified by the client: ${r.client_name} – ${r.title}`;
  const lines = [`${r.client_name} reviewed the final file for ${r.title}${resp.round > 1 ? ` (version ${resp.round})` : ""} and certified it as good to go on ${when} (Edmonton time), signed "${resp.name}".`,
    `The certified file has ${docs.length} document${docs.length === 1 ? "" : "s"}. Open them, and the client's signed certification, through the secure link below${attachments.length ? "; the certification record PDF" + (attached ? " and the documents are" : " is") + " attached" : ""}.`];
  const text = `Hello ${first},\n\n${lines.join("\n\n")}\n\nOpen the certified file: ${link}\n${message ? `\n${message}\n` : ""}\nThis link is private and works until ${day(f.expires)}.\n\nWorkerPool (workerpool.ca)`;
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f3f6f5"><div style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1b2628">
<div style="background:#ffffff;border:1px solid #d3dcda;border-radius:12px;padding:24px">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#2f7a4f;font-weight:700;margin-bottom:6px">✓ Certified by the client</div>
<div style="font-weight:700;font-size:20px;margin-bottom:14px">${escH(r.client_name)} · ${escH(r.title)}</div>
<p style="margin:0 0 12px">Hello ${escH(first)},</p>${lines.map((l) => `<p style="margin:0 0 12px">${escH(l)}</p>`).join("")}
<p style="margin:0 0 18px"><a href="${escH(link)}" style="display:inline-block;background:#24514b;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">Open the certified file</a></p>
${message ? `<p style="margin:0 0 12px;white-space:pre-wrap;background:#f3f6f5;border-radius:8px;padding:10px 12px">${escH(message)}</p>` : ""}
<p style="margin:0;font-size:13px;color:#5a696b">This link is private and works until ${escH(day(f.expires))}. If the button doesn't work, copy this link: ${escH(link)}</p></div></div></body></html>`;
  const nf = await noticeFrom(env, { partnerId: r.partner_id, rcicId: r.rcic_id, rc: rcicOf(r) });
  const msg = { from: nf.opts.fromName ? quotedFrom(nf.opts.fromName, from) : `WorkerPool <${from}>`, to: [to], reply_to: r.partner_id && isEmail(rc.email) ? rc.email : nf.opts.fromName ? rcicReplyTo(env) : env.BULK_REPLY_TO || from, subject, text, html, ...(attachments.length ? { attachments } : {}) };
  let res;
  try {
    const x = await resendPost( { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(msg) });
    const j = await x.json().catch(() => ({}));
    res = x.ok ? { ok: true } : { ok: false, error: "The email couldn't be sent: " + (j.message || String(x.status)).slice(0, 300) };
  } catch (e) { res = { ok: false, error: "The email couldn't be sent: " + String(e.message || e).slice(0, 300) }; }
  try {
    if (r.partner_id) throw 0;   // a firm's emails are not in WorkerPool's Mail log
    await ensureMailTables(env);
    const logged = { ...msg, attachments: undefined, text: text + (attachments.length ? `\n\n[${attachments.length} attachment(s)]` : "") };
    await logSend(env, { id: "review-fwd-" + crypto.randomUUID(), subject, body: logged.text, audience: "Final review forwarded to RCIC: " + r.client_name, total: 1, sent: res.ok ? 1 : 0, failed: res.ok ? 0 : 1,
      skipped: 0, error: res.error || null, style: "review", sender: rc.name || "WorkerPool", from: msg.from }, [logged], [{ name: f.name || to }], [res]);
  } catch {}
  return res.ok ? { ok: true, attached, note } : res;
}

/* ======================= the client's own copy of the certified file (30 days) ======================= */
const CLIENT_DAYS = 30;
// The RCIC the client should contact once the link has ended: the saved profile as it is now, else the one on the review.
async function rcicContact(env, r) {
  let rc = null;
  if (r.rcic_id) { try { rc = await env.DB.prepare(`SELECT name, licence, firm, email, phone FROM rcic_profiles WHERE id = ?1`).bind(r.rcic_id).first(); } catch (e) {} }
  rc = rc || rcicOf(r) || null;
  return rc && rc.name ? { name: rc.name, licence: rc.licence || "", firm: rc.firm || "", email: rc.email || "", phone: rc.phone || "" } : null;
}
const contactLine = (c) => c ? [c.name, c.firm, c.email, c.phone].filter(Boolean).join(", ") : "your consultant";
// When the client certifies the file as good to go: a private link to the complete certified file, emailed to them
// (from the RCIC), working for 30 days. After that the page tells them to contact the RCIC.
export async function clientCopy(env, r, responseId) {
  if (!r.client_email || !isEmail(r.client_email)) return;
  const resp = await env.DB.prepare(`SELECT * FROM fr_responses WHERE id = ?1`).bind(responseId).first();
  if (!resp) return;
  const id = crypto.randomUUID(), token = randomToken(), t = now(), exp = new Date(Date.now() + CLIENT_DAYS * 864e5).toISOString();
  await env.DB.prepare(`INSERT INTO fr_forwards (id, review_id, response_id, round, token, name, email, created, expires, opens, audience) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, 'client')`)
    .bind(id, r.id, resp.id, resp.round, token, r.client_name, r.client_email, t, exp).run();
  const c = await rcicContact(env, r), link = forwardLink(env, token), until = day(exp), docs = P(resp.docs, []).length;
  const base = FROM(env), from = (base.match(/<([^>]+)>/) || [])[1] || base;
  const fromHdr = c ? quotedFrom(rcicFromName(c), from) : `WorkerPool <${from}>`;
  const notice = `IMPORTANT: this link works for ${CLIENT_DAYS} days, until ${until}. Please download your complete file before then. After ${until}, to view the complete file, contact ${c ? `${c.name}${c.firm ? ` (${c.firm})` : ""}${c.email ? `, email ${c.email}` : ""}${c.phone ? `, phone ${c.phone}` : ""}` : "your consultant"}.`;
  const subject = `Your certified application file: ${r.title}`;
  const text = `${notice}\n\nHi ${first(r.client_name)},\n\nThank you for certifying your final application file for ${r.title} as good to go (signed "${resp.name}" on ${new Date(resp.at).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "long", timeStyle: "short" })}).\n\nHere is your complete certified file: the ${docs} document${docs === 1 ? "" : "s"} you approved and your signed certification. You can view and download every document, or all of them at once:\n\n${link}\n\nKeep this link private.` +
    (c ? `\n\n${c.name}, Regulated Canadian Immigration Consultant${c.licence ? ` (CICC licence ${c.licence})` : ""}${c.firm ? `\n${c.firm}` : ""}${c.email ? `\nEmail: ${c.email}` : ""}${c.phone ? `\nPhone: ${c.phone}` : ""}\nPowered by WorkerPool Canada · workerpool.ca` : "\n\nWorkerPool");
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f3f6f5"><div style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1b2628">
<div style="background:#fff6e5;border:1px solid #e8c37a;border-radius:12px;padding:14px 16px;margin-bottom:14px;font-size:14px"><b>⚠️ This link works for ${CLIENT_DAYS} days, until ${escH(until)}.</b> Please download your complete file before then.<br>After ${escH(until)}, to view the complete file, contact <b>${escH(c ? c.name : "your consultant")}</b>${c && c.firm ? `, ${escH(c.firm)}` : ""}${c && c.email ? `<br>Email: <a href="mailto:${escH(c.email)}">${escH(c.email)}</a>` : ""}${c && c.phone ? `<br>Phone: ${escH(c.phone)}` : ""}</div>
<div style="background:#ffffff;border:1px solid #d3dcda;border-radius:12px;padding:24px">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#2f7a4f;font-weight:700;margin-bottom:6px">✓ Certified as good to go</div>
<div style="font-weight:700;font-size:20px;margin-bottom:14px">${escH(r.title)}</div>
<p style="margin:0 0 12px">Hi ${escH(first(r.client_name))},</p>
<p style="margin:0 0 12px">Thank you for certifying your final application file as good to go. Here is your complete certified file: the ${docs} document${docs === 1 ? "" : "s"} you approved and your signed certification. You can view and download every document, or all of them at once.</p>
<p style="margin:0 0 18px"><a href="${escH(link)}" style="display:inline-block;background:#24514b;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">Open my certified file</a></p>
<p style="margin:0;font-size:13px;color:#5a696b">Keep this link private. If the button doesn't work, copy this link: ${escH(link)}</p>
${c ? `<p style="margin:16px 0 0;font-size:13px;color:#5a696b">${escH(c.name)}, Regulated Canadian Immigration Consultant${c.licence ? ` (CICC licence ${escH(c.licence)})` : ""}${c.firm ? `<br>${escH(c.firm)}` : ""}<br>Powered by WorkerPool Canada</p>` : ""}</div></div></body></html>`;
  const msg = { from: fromHdr, to: [r.client_email], reply_to: c ? rcicReplyTo(env, c) : env.BULK_REPLY_TO || from, subject, text, html };
  let res = { ok: false, error: "Email isn't set up (RESEND_API_KEY)." };
  if (env.RESEND_API_KEY) {
    try { await firmizeMsg(env, r.partner_id, msg, { name: r.client_name, ref_type: "review", ref_id: r.id });
    const x = await resendPost( { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(msg) });
      const j = await x.json().catch(() => ({})); res = x.ok ? { ok: true } : { ok: false, error: (j.message || String(x.status)).slice(0, 300) }; } catch (e) { res = { ok: false, error: String(e.message || e).slice(0, 300) }; }
  }
  if (res.ok && c && !r.partner_id) await rcicCopy(env, c, { to: r.client_email, subject, text });
  if (res.ok) await env.DB.prepare(`UPDATE fr_forwards SET emailed_at = ?1, emailed_to = ?2 WHERE id = ?3`).bind(now(), r.client_email, id).run();
  await event(env, r.id, "forward", res.ok ? `Certified file link emailed to the client (${r.client_email}), works until ${until}` : `Couldn't email the client their certified file link: ${res.error}`);
  try {
    if (r.partner_id) throw 0;   // a firm's emails are not in WorkerPool's Mail log
    await ensureMailTables(env);
    await logSend(env, { id: "review-copy-" + crypto.randomUUID(), subject, body: text, audience: "Final review certified copy: " + r.client_name, total: 1, sent: res.ok ? 1 : 0, failed: res.ok ? 0 : 1,
      skipped: 0, error: res.error || null, style: "review", sender: c ? c.name : "WorkerPool", from: msg.from }, [msg], [{ name: r.client_name }], [res]);
  } catch {}
}

/* ======================= RCIC (forwarded certified file) ======================= */
async function forwarded(ctx, route, m) {
  const { request, env } = ctx;
  const token = request.headers.get("x-forward-token") || "";
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return json({ ok: false, error: "This link isn't complete. Open it again from the email or message." }, 400);
  const f = await env.DB.prepare(`SELECT * FROM fr_forwards WHERE token = ?1`).bind(token).first();
  if (!f) return json({ ok: false, error: "This link isn't valid. Ask the person who sent it for a new one." }, 404);
  const st = fwdState(f);
  const r = await env.DB.prepare(`SELECT * FROM fr_reviews WHERE id = ?1`).bind(f.review_id).first();
  if (st !== "on" && f.audience === "client") {   // the client's 30 days are over: who to contact
    const c = r ? await rcicContact(env, r) : null;
    return json({ ok: false, error: `This link ${st === "expired" ? `ended on ${day(f.expires)}` : "has been turned off"}. To view your complete file, contact ${contactLine(c)}.` }, 410);
  }
  if (st !== "on") return json({ ok: false, error: st === "expired" ? "This link has expired. Ask the person who sent it for a new one." : "This link has been turned off. Ask the person who sent it for a new one." }, 410);
  const resp = r && await env.DB.prepare(`SELECT * FROM fr_responses WHERE id = ?1`).bind(f.response_id).first();
  if (!r || !resp || r.status === "void") return json({ ok: false, error: "This file is no longer available. Ask the person who sent it." }, 410);
  const docs = await forwardDocs(env, r, resp);
  if (route === "open" && m === "GET") {
    const t = now();
    await env.DB.prepare(`UPDATE fr_forwards SET opened_at = COALESCE(opened_at, ?1), last_open = ?1, opens = COALESCE(opens, 0) + 1 WHERE id = ?2`).bind(t, f.id).run();
    if (!f.opened_at) await event(env, r.id, "forward", `${f.name || "The RCIC"} opened the forwarded certified file${place(request) ? " from " + place(request) : ""}`);
    const rc = rcicOf(r);
    return json({ ok: true, rcicMode: true, audience: f.audience || "rcic", ...(f.audience === "client" ? { contact: await rcicContact(env, r) } : {}),
      review: { title: r.title, client: r.client_name, round: resp.round, expires: f.expires, to: f.name || "", rcic: rc ? { name: rc.name, licence: rc.licence || "", firm: rc.firm || "" } : null },
      cert: { name: resp.name, at: resp.at, place: resp.place || "", declaration: resp.declaration },
      record: !!f.record_key,
      docs: docs.map((d) => ({ id: d.id, name: d.name, kind: d.kind, type: d.type, size: f.audience === "client" || !d.orig_key ? d.size : d.orig_size, pages: d.pages, sha256: d.sha256, viewed_by_client: d.viewed, missing: d.missing, changed: d.changed,
        ...(f.audience !== "client" && d.orig_key ? { original: true } : {}),
        ...(f.audience !== "client" && ["xfa", "form"].includes(d.kind) && !d.orig_key ? { no_original: true } : {}) })) });
  }
  const headers = (name, type) => ({ "content-type": type || "application/octet-stream", "content-disposition": `attachment; filename="${safeName(name).replace(/"/g, "")}"`,
    "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" });
  if (route === "file" && m === "GET") {
    const sp = new URL(request.url).searchParams, d = docs.find((x) => x.id === sp.get("d"));
    if (!d || !d.r2_key || !env.RESUMES) return json({ ok: false, error: "That document isn't available." }, 404);
    // The RCIC downloads an IMM form's original (XFA) for IRCC; &flat=1 is the flattened copy, for viewing in the browser.
    const useOrig = f.audience !== "client" && d.orig_key && sp.get("flat") !== "1";
    const obj = await env.RESUMES.get(useOrig ? d.orig_key : d.r2_key); if (!obj) return json({ ok: false, error: "That document isn't available." }, 404);
    return new Response(obj.body, { headers: headers(d.name, d.type) });
  }
  if (route === "record" && m === "GET") {
    const obj = f.record_key && env.RESUMES ? await env.RESUMES.get(f.record_key) : null;
    if (!obj) return json({ ok: false, error: "The certification record isn't available." }, 404);
    return new Response(obj.body, { headers: headers(`Certification record - ${r.client_name}.pdf`, "application/pdf") });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

const newCode = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));

// One document, already processed in the admin's browser (XFA flattened, names and PDF details cleaned).
async function addDoc(request, env, reviewId) {
  if (!env.RESUMES) return json({ ok: false, error: "File storage (RESUMES bucket) isn't connected." }, 503);
  const r = await env.DB.prepare(`SELECT id FROM fr_reviews WHERE id = ?1`).bind(reviewId).first();
  if (!r) return json({ ok: false, error: "Not found." }, 404);
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(MAX(pos), 0) AS p FROM fr_docs WHERE review_id = ?1`).bind(r.id).first();
  if (n.n >= MAX_DOCS) return json({ ok: false, error: `A file can have up to ${MAX_DOCS} documents.` }, 400);
  const name = safeName(hdr(request, "x-file-name", 140));
  const buf = await request.arrayBuffer();
  if (buf.byteLength > DOC_MAX) return json({ ok: false, error: "That document is over 40 MB. Compress it in PDF tools first." }, 400);
  const ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase(), k = DOC_TYPES[ext];
  if (!k) return json({ ok: false, error: "Add PDF, JPG, PNG, WEBP, DOCX or XLSX files." }, 400);
  if (buf.byteLength < 8 || !k[1](new Uint8Array(buf, 0, 12))) return json({ ok: false, error: `“${name}” doesn't match its file type.` }, 400);
  const id = crypto.randomUUID(), key = `review/${r.id}/${id}.${ext}`, t = now();
  const kind = ["xfa", "form", "pdf", "image", "word", "sheet"].includes(hdr(request, "x-kind", 10)) ? hdr(request, "x-kind", 10) : (ext === "pdf" ? "pdf" : "image");
  const sha = /^[a-f0-9]{64}$/.test(hdr(request, "x-sha256", 64)) ? hdr(request, "x-sha256", 64) : null;
  await env.RESUMES.put(key, buf, { httpMetadata: { contentType: k[0] } });
  await env.DB.prepare(`INSERT INTO fr_docs (id, review_id, pos, name, kind, orig_name, source, drive_id, type, size, pages, sha256, r2_key, created)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`).bind(id, r.id, n.p + 1, name, kind, hdr(request, "x-orig-name", 200) || null,
    hdr(request, "x-source", 10) === "drive" ? "drive" : "upload", hdr(request, "x-drive-id", 100) || null, k[0], buf.byteLength,
    parseInt(hdr(request, "x-pages", 6), 10) || null, sha, key, t).run();
  await env.DB.prepare(`UPDATE fr_reviews SET updated = ?1 WHERE id = ?2`).bind(t, r.id).run();
  await event(env, r.id, "doc", `Added “${name}”${kind === "xfa" ? " (IMM form flattened for viewing)" : ""}`);
  return json({ ok: true, doc: { id, name, kind, type: k[0], size: buf.byteLength } });
}

// The original of an IMM (XFA) or fillable form, kept beside its flattened copy: sent to the RCIC, never shown to the client.
async function addOriginal(request, env, reviewId, docId) {
  if (!env.RESUMES) return json({ ok: false, error: "File storage (RESUMES bucket) isn't connected." }, 503);
  const d = await env.DB.prepare(`SELECT * FROM fr_docs WHERE id = ?1 AND review_id = ?2`).bind(String(docId || "").slice(0, 40), String(reviewId || "").slice(0, 40)).first();
  if (!d) return json({ ok: false, error: "Not found." }, 404);
  if (!["xfa", "form"].includes(d.kind)) return json({ ok: false, error: "Only IMM and fillable forms keep an original." }, 400);
  const buf = await request.arrayBuffer(), u = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
  if (buf.byteLength > 60 * 1048576) return json({ ok: false, error: "That form is over 60 MB." }, 400);
  if (buf.byteLength < 8 || String.fromCharCode(...u.slice(0, 4)) !== "%PDF") return json({ ok: false, error: "The original must be a PDF." }, 400);
  const key = `review/${d.review_id}/${d.id}.orig.pdf`, sha = /^[a-f0-9]{64}$/.test(hdr(request, "x-sha256", 64)) ? hdr(request, "x-sha256", 64) : null;
  await env.RESUMES.put(key, buf, { httpMetadata: { contentType: "application/pdf" } });
  await env.DB.prepare(`UPDATE fr_docs SET orig_key = ?1, orig_size = ?2, orig_sha = ?3 WHERE id = ?4`).bind(key, buf.byteLength, sha, d.id).run();
  await event(env, d.review_id, "doc", `Original ${d.kind === "xfa" ? "IMM (XFA)" : "fillable"} form kept for the RCIC: “${d.name}”`);
  return json({ ok: true });
}

// "<RCIC> has sent your file for final review", from info@workerpool.ca, logged in admin → Email with receipts.
async function clientEmail(env, r, docs, { update, again }) {
  if (!env.RESEND_API_KEY) return { ok: false, error: "Email isn't set up (RESEND_API_KEY)." };
  const contact = await rcicContact(env, r);   // the RCIC's email as saved now
  const rc = rcicOf(r) || {}, link = reviewLink(env, r.token), base = FROM(env), from = (base.match(/<([^>]+)>/) || [])[1] || base;
  const rcLine = [rc.name, "RCIC" + (rc.licence ? `, CICC licence ${rc.licence}` : ""), rc.firm].filter(Boolean).join(" · ");
  const subject = `${rc.name} has sent your ${r.title} for final review${update && !again ? " (updated file)" : ""}`;
  const lead = update && !again
    ? `${rc.name} has sent you an updated version of your ${r.title} for final review.`
    : `${rc.name} has sent your ${r.title} for final review before it is submitted to Immigration, Refugees and Citizenship Canada (IRCC).`;
  const steps = [
    `Open the secure link and view every document (${docs.length} in total). You can also download them.`,
    "If everything is correct, confirm that the application is good to go.",
    "If anything is wrong or missing (a spelling, a date, an address, a document), choose “Changes needed” and tell us exactly what to fix.",
  ];
  const extra = [r.message ? r.message : "", r.code ? "You'll be asked for an access code when you open the link. It has been sent to you separately." : "",
    `This link is private to you and works until ${day(r.expires)}. Please don't forward it.`].filter(Boolean);
  const text = `Hello ${first(r.client_name)},\n\n${lead}\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n\nOpen your file: ${link}\n\n${extra.join("\n\n")}\n\nSent by: ${rcLine}\nThrough WorkerPool (workerpool.ca), on behalf of ${rc.name}. Reply to this email with any question.`;
  const track = randomToken();
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f3f6f5">
<div style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1b2628">
<div style="background:#ffffff;border:1px solid #d3dcda;border-radius:12px;padding:24px">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#3f7a72;font-weight:700;margin-bottom:6px">Final review before submission</div>
<div style="font-weight:700;font-size:20px;margin-bottom:14px">${escH(rc.name)} has sent your file for final review</div>
<p style="margin:0 0 12px">Hello ${escH(first(r.client_name))},</p>
<p style="margin:0 0 12px">${escH(lead)}</p>
<ol style="margin:0 0 16px;padding-left:20px">${steps.map((s) => `<li style="margin-bottom:4px">${escH(s)}</li>`).join("")}</ol>
<p style="margin:0 0 18px"><a href="${escH(link)}" style="display:inline-block;background:#24514b;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">Review my application</a></p>
${extra.map((p) => `<p style="margin:0 0 12px;white-space:pre-wrap">${escH(p)}</p>`).join("")}
<div style="border-top:1px solid #d3dcda;margin-top:16px;padding-top:12px;font-size:13px;color:#5a696b">
<b style="color:#1b2628">Sent by ${escH(rc.name)}</b><br>Regulated Canadian Immigration Consultant${rc.licence ? ` · CICC licence ${escH(rc.licence)}` : ""}${rc.firm ? `<br>${escH(rc.firm)}` : ""}</div></div>
<p style="font-size:12px;color:#5a696b;margin:16px 4px 0">Sent through WorkerPool (workerpool.ca) on behalf of ${escH(rc.name)}. If the button doesn't work, copy this link into your browser: ${escH(link)}<br>Reply to this email with any question.</p>
<img src="${site(env)}/api/mail-open?k=${track}" width="1" height="1" alt="" data-wp-open style="display:block;width:1px;height:1px;border:0;opacity:0"></div></body></html>`;
  const msg = { from: rc.name ? quotedFrom(rcicFromName(rc), from) : `WorkerPool <${from}>`, to: [r.client_email], reply_to: rc.name ? rcicReplyTo(env, contact || rc) : env.BULK_REPLY_TO || from, subject, text, html };
  let res;
  try {
    await firmizeMsg(env, r.partner_id, msg, { name: r.client_name, ref_type: "review", ref_id: r.id });
    const x = await resendPost( { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(msg) });
    const j = await x.json().catch(() => ({}));
    res = x.ok ? { ok: true, id: j.id || null } : { ok: false, error: (j.message || String(x.status)).slice(0, 300) };
  } catch (e) { res = { ok: false, error: String(e.message || e).slice(0, 300) }; }
  try {
    if (r.partner_id) throw 0;   // a firm's emails are not in WorkerPool's Mail log
    await ensureMailTables(env);
    Object.defineProperty(msg, "_track", { value: track, enumerable: false });
    await logSend(env, { id: "review-" + crypto.randomUUID(), subject, body: text, audience: "Final review: " + r.client_name, total: 1, sent: res.ok ? 1 : 0, failed: res.ok ? 0 : 1, skipped: 0,
      error: res.error || null, style: "review", sender: rc.name, from: msg.from }, [msg], [{ name: r.client_name }], [res]);
  } catch {}
  if (res.ok && contact && !r.partner_id) await rcicCopy(env, contact, { to: r.client_email, subject, text });
  return res.ok ? { ok: true } : { ok: false, error: "The email couldn't be sent: " + res.error };
}
