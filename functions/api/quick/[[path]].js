// Temporary forms: a short form the admin builds for one client (only the parts needed: personal details, passport,
// family information, documents…). The client opens the link WITHOUT signing up, fills it, uploads documents and
// submits. Each submission shows up in admin → Temporary forms and is emailed to info@workerpool.ca (or QUICK_EMAIL)
// with the answers and, when they fit, the documents attached.
//
// Client routes take the link's token (?t= or the x-quick-token header). Admin routes are under /api/quick/admin/
// and need x-admin-key, or a signed-in partner firm (functions/_scope.js): a firm sees only its own forms, uses one
// credit (or its plan) per form, its clients' emails come from the firm, and submissions go to the firm only (no
// WorkerPool email, Telegram alert or Google Drive). Tables are created automatically. Files live privately in the RESUMES R2 bucket under quick/.
import { scopeOf, own, charge, needCredit, asFirmOr, denySql } from "../../_scope.js";
import { firmInbox, noticeFrom } from "../../_ptools.js";
import { json, readJson, str, isEmail, sendEmail, randomToken, fileName, fileCheck, fileResponse, FILE_MAX } from "../../_lib.js";
import { rcicTables, rcicList, asRcic, quotedFrom, rcicAlert, rcicEmail, resendPost } from "../../_rcic.js";
async function sendR(env, rcicId, to, subject, text, replyTo, opts) { const x = await asRcic(env, rcicId, text, opts); return sendEmail(env, to, subject, x.text, replyTo, x.opts); }
// The consent a client gives: to WorkerPool, or (a partner firm's form) to that firm.
async function consentOf(env, r) {
  if (!r.partner_id) return { consent: QUICK_CONSENT };
  const f = await env.DB.prepare(`SELECT firm FROM partners WHERE id = ?1`).bind(r.partner_id).first(), firm = (f && f.firm) || "my representative";
  return { firm, consent: `I confirm the information I give in this form is true and complete. I give my consent to ${firm} to use this information and these documents only to prepare my application. WorkerPool stores them securely for ${firm} and doesn't use them for anything else.` };
}
// To a form's client: from its partner firm, else from its RCIC (or WorkerPool).
const sendQ = (env, r, subject, text) => asFirmOr(env, r.partner_id, { to: r.email, name: r.name, subject, text, ref_type: "quick", ref_id: r.id }, () => sendR(env, r.rcic_id, r.email, subject, text));
import { tgQuick } from "../../_telegram.js";
import { sectionOn, fieldOn, missing, progress } from "../../../assets/intake-config.js";
import { buildSpec, QUICK_CONSENT } from "../../../assets/quick-config.js";
import { summaryPdf, zip } from "../../_intake_file.js";
import { homeFor } from "../../_cdocs.js";
import { makeFolder, upload as driveUpload, folderAlive, forAccount } from "../../_gdrive.js";

const MAX_FILES = 80, MAX_PER_DOC = 15, ATTACH_MAX = 25 * 1024 * 1024, ZIP_MAX = 95 * 1024 * 1024;
const site = (env) => env.SITE_URL || "https://workerpool.ca";
const notifyTo = (env) => env.QUICK_EMAIL || "info@workerpool.ca";
const linkOf = (env, token) => `${site(env)}/q/${token}`;
const P = (s, d) => { try { const v = JSON.parse(s || ""); return v && typeof v === "object" ? v : d; } catch { return d; } };
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const fmt = (t) => (t ? new Date(t).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "medium", timeStyle: "short" }) : "-");
const day = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Edmonton", dateStyle: "long" });
const shown = (v) => (v === true ? "Yes" : String(v ?? "").trim());
const safe = (s) => String(s || "file").replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 90);
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);

let ready = false;
async function ensure(env) {
  if (ready) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS quick_forms (id TEXT PRIMARY KEY, token TEXT NOT NULL, name TEXT, email TEXT, phone TEXT, note TEXT,
    pick TEXT, spec TEXT, message TEXT, state TEXT DEFAULT 'open', data TEXT, progress INTEGER DEFAULT 0, missing_n INTEGER DEFAULT 0,
    created TEXT, expires TEXT, updated TEXT, opens INTEGER DEFAULT 0, first_open TEXT, last_open TEXT, submitted TEXT, resubmitted TEXT,
    consent_at TEXT, consent_text TEXT, admin_seen TEXT, admin_status TEXT DEFAULT 'new', admin_note TEXT, emailed TEXT, notified TEXT)`).run();
  await env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS quick_forms_token ON quick_forms (token)`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS quick_docs (id TEXT PRIMARY KEY, form_id TEXT NOT NULL, doc_key TEXT, name TEXT, size INTEGER, type TEXT, r2_key TEXT, uploaded TEXT)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS quick_docs_form ON quick_docs (form_id)`).run();
  for (const c of ["partner_id TEXT", "rcic_id TEXT"]) { try { await env.DB.prepare(`ALTER TABLE quick_forms ADD COLUMN ${c}`).run(); } catch (e) {} }
  ready = true;
}
// "expired" is worked out on read, so no clean-up job is needed.
const live = (r) => (r.state === "open" && r.expires && Date.parse(r.expires) < Date.now() ? "expired" : r.state);
const docsOf = async (env, id) => (await env.DB.prepare(`SELECT id, doc_key, name, size, type, r2_key, uploaded FROM quick_docs WHERE form_id = ?1 ORDER BY uploaded`).bind(id).all()).results;
const keysOf = (docs) => new Set(docs.map((d) => d.doc_key));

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
    return await client(ctx, route, m);
  } catch (e) {
    console.error("quick", route, e);
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

/* ======================= client (no sign-in: the link's token is the key) ======================= */
async function byToken(env, t) {
  t = String(t || "").trim();
  if (t.length < 16 || t.length > 60 || !/^[A-Za-z0-9_-]+$/.test(t)) return null;
  return env.DB.prepare(`SELECT * FROM quick_forms WHERE token = ?1`).bind(t).first();
}
const closedMsg = { closed: "This link was turned off. Contact us if you still need to send something.", expired: "This link has expired. Ask us for a new one." };

async function client({ request, env }, route, m) {
  const url = new URL(request.url);
  const r = await byToken(env, url.searchParams.get("t") || request.headers.get("x-quick-token"));
  if (!r) return json({ ok: false, error: "This link isn't valid. Check you copied all of it, or ask us for a new one." }, 404);
  const state = live(r), spec = P(r.spec, { sections: [], docs: [] }), data = P(r.data, {});

  if (route === "form" && m === "GET") {
    if (state === "closed" || state === "expired") return json({ ok: false, error: closedMsg[state] }, 410);
    const now = new Date().toISOString();
    await env.DB.prepare(`UPDATE quick_forms SET opens = opens + 1, last_open = ?1, first_open = COALESCE(first_open, ?1) WHERE id = ?2`).bind(now, r.id).run();
    if (!r.first_open) if (!r.partner_id) await tgQuick(env, r, "opened");
    const docs = (await docsOf(env, r.id)).map(({ r2_key, ...d }) => d);
    return json({ ok: true, name: first(r.name), full_name: r.name || "", title: spec.title, message: r.message || "", state, expires: r.expires,
      submitted: r.submitted, done: r.admin_status === "done", spec: { sections: spec.sections, docs: spec.docs }, data, docs, ...(await consentOf(env, r)) });
  }
  if (route === "doc" && m === "GET") {   // the client re-opens a file they uploaded through this link
    const d = await env.DB.prepare(`SELECT * FROM quick_docs WHERE id = ?1 AND form_id = ?2`).bind(url.searchParams.get("id") || "", r.id).first();
    if (!d || !env.RESUMES) return json({ ok: false, error: "File not found." }, 404);
    const obj = await env.RESUMES.get(d.r2_key);
    if (!obj) return json({ ok: false, error: "That file was removed." }, 404);
    return fileResponse(obj, d.name, d.type);
  }
  if (state === "closed" || state === "expired") return json({ ok: false, error: closedMsg[state] }, 410);

  if (route === "reopen" && m === "POST") {   // the client wants to change something after submitting
    if (state !== "submitted") return json({ ok: true, already: true });
    if (r.admin_status === "done") return json({ ok: false, error: "Our team has finished with this form. Contact us to make a change." }, 409);
    await env.DB.prepare(`UPDATE quick_forms SET state = 'open', updated = ?1 WHERE id = ?2`).bind(new Date().toISOString(), r.id).run();
    if (!r.partner_id) await tgQuick(env, r, "reopen");
    return json({ ok: true });
  }
  if (state !== "open") return json({ ok: false, error: "This form was already submitted. Press Make changes to edit it." }, 409);

  if (route === "form" && m === "PUT") {
    const b = await readJson(request, 300000);
    if (!b || typeof b.data !== "object" || Array.isArray(b.data) || !b.data) return json({ ok: false, error: "Invalid request." }, 400);
    const keep = {}; for (const s of spec.sections) if (s.id in b.data) keep[s.id] = b.data[s.id];   // only the parts on this form
    const pct = progress(spec, keep, keysOf(await docsOf(env, r.id)));
    await env.DB.prepare(`UPDATE quick_forms SET data = ?1, progress = ?2, updated = ?3 WHERE id = ?4`).bind(JSON.stringify(keep), pct, new Date().toISOString(), r.id).run();
    return json({ ok: true, progress: pct });
  }
  if (route === "doc" && m === "POST") {
    if (!env.RESUMES) return json({ ok: false, error: "Document upload isn't switched on yet." }, 503);
    const dk = request.headers.get("x-doc-key") || "";
    if (!spec.docs.some((d) => d.k === dk)) return json({ ok: false, error: "That document wasn't asked for." }, 400);
    if (parseInt(request.headers.get("content-length") || "0") > FILE_MAX + 1024) return json({ ok: false, error: "That file is over 10 MB." }, 413);
    const name = fileName(request), buf = await request.arrayBuffer(), chk = fileCheck(name, buf);
    if (chk.error) return json({ ok: false, error: chk.error }, 400);
    const c = await env.DB.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN doc_key = ?2 THEN 1 ELSE 0 END) AS k FROM quick_docs WHERE form_id = ?1`).bind(r.id, dk).first();
    if ((c && c.n) >= MAX_FILES) return json({ ok: false, error: `This form has reached the ${MAX_FILES}-file limit. Contact us.` }, 400);
    if ((c && c.k) >= MAX_PER_DOC) return json({ ok: false, error: `Up to ${MAX_PER_DOC} files per document. Combine pages into one PDF.` }, 400);
    const id = crypto.randomUUID(), key = `quick/${r.id}/${id}.${chk.ext}`, now = new Date().toISOString();
    await env.RESUMES.put(key, buf, { httpMetadata: { contentType: chk.type }, customMetadata: { name, quick: r.id, doc: dk } });
    await env.DB.prepare(`INSERT INTO quick_docs (id, form_id, doc_key, name, size, type, r2_key, uploaded) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
      .bind(id, r.id, dk, name, buf.byteLength, chk.type, key, now).run();
    const pct = progress(spec, data, keysOf(await docsOf(env, r.id)));
    await env.DB.prepare(`UPDATE quick_forms SET progress = ?1, updated = ?2 WHERE id = ?3`).bind(pct, now, r.id).run();
    if (!r.partner_id) await tgQuick(env, r, "upload", { doc: (spec.docs.find((d) => d.k === dk) || {}).l || dk, docId: id, total: ((c && c.n) || 0) + 1 });
    return json({ ok: true, doc: { id, doc_key: dk, name, size: buf.byteLength, uploaded: now }, progress: pct });
  }
  if (route === "doc" && m === "DELETE") {
    const d = await env.DB.prepare(`SELECT * FROM quick_docs WHERE id = ?1 AND form_id = ?2`).bind(url.searchParams.get("id") || "", r.id).first();
    if (!d) return json({ ok: false, error: "File not found." }, 404);
    if (env.RESUMES) await env.RESUMES.delete(d.r2_key).catch(() => {});
    await env.DB.prepare(`DELETE FROM quick_docs WHERE id = ?1`).bind(d.id).run();
    const pct = progress(spec, data, keysOf(await docsOf(env, r.id)));
    await env.DB.prepare(`UPDATE quick_forms SET progress = ?1, updated = ?2 WHERE id = ?3`).bind(pct, new Date().toISOString(), r.id).run();
    return json({ ok: true, progress: pct });
  }
  if (route === "submit" && m === "POST") {
    const b = await readJson(request, 2000) || {};
    if (b.consent !== true) return json({ ok: false, error: "Tick the box to confirm and give your consent before submitting." }, 400);
    const docs = await docsOf(env, r.id), miss = missing(spec, data, keysOf(docs)), pct = progress(spec, data, keysOf(docs));
    if (miss.length && b.partial !== true) return json({ ok: false, error: `${miss.length} item${miss.length === 1 ? " is" : "s are"} still missing. Confirm you want to send what you have so far.`, missing: miss }, 400);
    const now = new Date().toISOString(), resub = !!r.submitted;
    await env.DB.prepare(`UPDATE quick_forms SET state = 'submitted', progress = ?1, missing_n = ?2, updated = ?3, submitted = COALESCE(submitted, ?3), resubmitted = ?4,
        consent_at = ?3, consent_text = ?5, admin_seen = NULL WHERE id = ?6`).bind(pct, miss.length, now, resub ? now : null, (await consentOf(env, r)).consent, r.id).run();
    const row = { ...r, state: "submitted", progress: pct, missing_n: miss.length, submitted: r.submitted || now, resubmitted: resub ? now : null, consent_at: now };
    const sent = await notify(env, row, spec, data, docs, miss, resub);
    if (!r.partner_id) await tgQuick(env, r, "submit", { resub, partial: !!miss.length, pct, files: docs.length, missing: miss.length });
    if (sent) await env.DB.prepare(`UPDATE quick_forms SET notified = ?1 WHERE id = ?2`).bind(now, r.id).run();
    if (r.email) await sendQ(env, r, `We received your information`,
      `Hi ${first(r.name)},\n\nThank you. We received ${resub ? "the changes to " : ""}your information${docs.length ? ` and ${docs.length} document${docs.length === 1 ? "" : "s"}` : ""} (${spec.title}).${miss.length ? `\n\nYou sent what you had so far. Open your link again any time before ${day(r.expires)} to add the rest:\n${linkOf(env, r.token)}` : ""}\n\nOur team will review everything and contact you if anything else is needed.\n\nWorkerPool`);
    return json({ ok: true, partial: !!miss.length });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

/* ---------- the answers as plain text (email) and as summary-PDF blocks (ZIP) ---------- */
function answerBlocks(spec, data) {
  const out = [];
  for (const s of spec.sections) {
    if (!sectionOn(s, data)) continue;
    const one = (row) => s.fields.filter((f) => f.t !== "h" && fieldOn(f, data, row) && shown((row || {})[f.k])).map((f) => [f.l, shown(row[f.k])]);
    if (s.rep) { const R = Array.isArray(data[s.id]) ? data[s.id] : []; out.push({ title: s.title, reps: R.map(one) }); }
    else out.push({ title: s.title, pairs: one(data[s.id] || {}) });
  }
  return out;
}
function answersText(spec, data) {
  return answerBlocks(spec, data).map((b) => {
    const kv = (p) => p.map(([l, v]) => `  ${l}: ${String(v).replace(/\n/g, "\n    ")}`).join("\n");
    const body = b.reps ? (b.reps.length ? b.reps.map((p, i) => `  #${i + 1}\n${kv(p).replace(/^ {2}/gm, "    ")}`).join("\n") : "  (none)") : (b.pairs.length ? kv(b.pairs) : "  (not answered)");
    return `== ${b.title.toUpperCase()} ==\n${body}`;
  }).join("\n\n");
}
const docLabel = (spec, k) => (spec.docs.find((d) => d.k === k) || {}).l || k;

/* ---------- email to info@workerpool.ca with the answers, and the documents attached when they fit ---------- */
function b64(bytes) {
  let s = ""; const n = 0x8000;
  for (let i = 0; i < bytes.length; i += n) s += String.fromCharCode.apply(null, bytes.subarray(i, i + n));
  return btoa(s);
}
async function notify(env, r, spec, data, docs, miss, resub) {
  let to = notifyTo(env);
  if (r.partner_id) {   // a partner firm's client: the submission goes to the firm only
    const f = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(r.partner_id).first();
    if (!f) return false; to = firmInbox(f);
  }
  if (!env.RESEND_API_KEY || !isEmail(to)) return false;
  const nf = await noticeFrom(env, { partnerId: r.partner_id, rcicId: r.rcic_id });
  const attach = [], left = [];
  let total = 0;
  for (const d of docs) {
    if (!env.RESUMES || total + d.size > ATTACH_MAX) { left.push(d); continue; }
    const obj = await env.RESUMES.get(d.r2_key); if (!obj) continue;
    const bytes = new Uint8Array(await obj.arrayBuffer()); total += bytes.length;
    attach.push({ filename: `${safe(docLabel(spec, d.doc_key).split(/[:(]/)[0]).slice(0, 40)} - ${safe(d.name)}`, content: b64(bytes) });
  }
  const docLines = spec.docs.map((d) => { const f = docs.filter((x) => x.doc_key === d.k); return `  ${f.length ? "✓" : "✗"} ${d.l}${f.length ? ` (${f.length} file${f.length === 1 ? "" : "s"})` : " — not uploaded"}`; }).join("\n");
  const text = `${resub ? "The client made changes and resubmitted their temporary form." : "A client submitted their temporary form."}
${miss.length ? `\nPARTIAL: ${r.progress}% complete, ${miss.length} item${miss.length === 1 ? "" : "s"} still missing:\n${miss.slice(0, 30).map((x) => "  - " + x).join("\n")}${miss.length > 30 ? `\n  …and ${miss.length - 30} more` : ""}\n` : ""}
Client: ${r.name || "-"}${r.email ? `\nEmail: ${r.email}` : ""}${r.phone ? `\nPhone: ${r.phone}` : ""}
Asked for: ${spec.title}
Submitted: ${fmt(new Date().toISOString())} (Edmonton time)
Consent: given
${r.note ? `Your note: ${r.note}\n` : ""}
DOCUMENTS
${docLines || "  (none asked)"}
${attach.length ? `\n${attach.length} file${attach.length === 1 ? " is" : "s are"} attached to this email.` : ""}${left.length ? `\n${left.length} file${left.length === 1 ? " was" : "s were"} too large to attach. Download ${left.length === 1 ? "it" : "them"} in the admin.` : ""}

ANSWERS
${spec.sections.length ? answersText(spec, data) : "(documents only)"}

${r.partner_id ? `Open it in your partner portal: ${site(env)}/partners/ (Temporary forms)` : `Open it in the admin dashboard: ${site(env)}/admin/ (Temporary forms tab)`}${nf.line}`;
  const subject = `${resub ? "Updated" : "New"}${miss.length ? " (partial)" : ""} temporary form: ${r.name || "client"} – ${spec.title}`.slice(0, 200);
  const base = env.MAIL_FROM || "WorkerPool <noreply@workerpool.ca>";
  const from = nf.opts.fromName ? quotedFrom(nf.opts.fromName, (base.match(/<([^>]+)>/) || [, base])[1]) : base;   // the file's firm or RCIC
  const body = { from, to: [to], subject, text, ...(r.email && isEmail(r.email) ? { reply_to: [r.email, rcicEmail(nf.opts.rcAlert)].filter(Boolean) } : {}), ...(attach.length ? { attachments: attach } : {}) };
  try {
    let res = await resendPost( { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok && attach.length) {   // if the attachments were refused, still send the answers
      delete body.attachments; body.text = text.replace(/\n\d+ files? (is|are) attached to this email\./, "\nThe documents couldn't be attached. Download them in the admin.");
      res = await resendPost( { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    }
    return res.ok;
  } catch { return false; }
  // the RCIC: who sent what and what's missing; the answers and documents themselves stay in the admin
  finally { if (nf.opts.rcAlert) await rcicAlert(env, nf.opts.rcAlert, { client: r.email, subject, text: text.replace(/\nANSWERS\n[\s\S]*$/, "\n").replace(/\n\d+ files? (is|are) attached to this email\.[^\n]*/, "").replace(/Your note: [^\n]*\n/, "") + "\nAsk WorkerPool for the answers and documents." }); }
}

/* ======================= admin ======================= */
const LIST_COLS = `id, token, name, email, phone, note, message, state, progress, missing_n, created, expires, updated, opens, first_open, last_open, submitted, resubmitted, admin_seen, admin_status, admin_note, emailed, notified`;
async function admin({ request, env }, route, m, sc) {
  const url = new URL(request.url), PID = sc.admin ? null : sc.pid, W = PID ? " WHERE partner_id = ?1" : denySql(sc) ? " WHERE 1=1" + denySql(sc) : "", A = PID ? " AND partner_id = ?1" : denySql(sc), BA = PID ? [PID] : [];
  const one = async (id) => { const r = await env.DB.prepare(`SELECT * FROM quick_forms WHERE id = ?1`).bind(str(id, 60)).first(); return own(sc, r) ? r : null; };
  if (PID && route === "rcics") return json({ ok: true, rows: [] });
  const denv = forAccount(env, PID ? "p:" + PID : "main");   // Google Drive: a firm uses its own connected Drive
  if (route === "list" && m === "GET") {
    const r = await env.DB.prepare(`SELECT ${LIST_COLS}, json_extract(spec, '$.title') AS title, (SELECT COUNT(*) FROM quick_docs d WHERE d.form_id = q.id) AS files
      FROM quick_forms q${W} ORDER BY COALESCE(resubmitted, submitted, created) DESC LIMIT 1000`).bind(...BA).all();
    return json({ ok: true, rows: r.results.map((x) => ({ ...x, state: live(x), link: linkOf(env, x.token) })) });
  }
  if (route === "count" && m === "GET") {
    const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM quick_forms WHERE state = 'submitted' AND admin_seen IS NULL${A}`).bind(...BA).first();
    return json({ ok: true, unseen: (r && r.n) || 0 });
  }
  if (route === "item" && m === "GET") {
    const r = await one(url.searchParams.get("id") || "");
    if (!r) return json({ ok: false, error: "Not found." }, 404);
    if (r.state === "submitted" && !r.admin_seen) await env.DB.prepare(`UPDATE quick_forms SET admin_seen = ?1 WHERE id = ?2`).bind(new Date().toISOString(), r.id).run();
    const spec = P(r.spec, { sections: [], docs: [] }), data = P(r.data, {}), docs = (await docsOf(env, r.id)).map(({ r2_key, ...d }) => d);
    return json({ ok: true, row: { ...r, spec: undefined, data: undefined, pick: P(r.pick, {}), state: live(r), link: linkOf(env, r.token) }, spec, data, docs, missing: missing(spec, data, keysOf(docs)) });
  }
  if (route === "doc" && m === "GET") {
    const d = await env.DB.prepare(`SELECT d.*, q.partner_id FROM quick_docs d JOIN quick_forms q ON q.id = d.form_id WHERE d.id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!own(sc, d) || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const obj = await env.RESUMES.get(d.r2_key);
    if (!obj) return json({ ok: false, error: "That file was removed." }, 404);
    const inline = url.searchParams.get("view") === "1" && /^(application\/pdf|image\/(png|jpeg))$/.test(d.type || "");
    return new Response(obj.body, { headers: { "content-type": d.type || "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${String(d.name).replace(/"/g, "")}"`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  }
  if (route === "zip" && m === "GET") {   // answers summary PDF plus every uploaded document, built on the spot
    const r = await one(url.searchParams.get("id") || "");
    if (!r || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const { name, files: summary, out } = await pack(env, r);
    const files = summary.slice();
    let total = 0;
    for (const f of out) {
      const obj = await env.RESUMES.get(f.doc.r2_key); if (!obj) continue;
      const buf = new Uint8Array(await obj.arrayBuffer()); total += buf.length;
      if (total > ZIP_MAX) return json({ ok: false, error: "The documents are too large for one ZIP (over 95 MB). Download them one by one." }, 400);
      files.push({ name: f.name, data: buf });
    }
    const ascii = (t) => safe(t).normalize("NFKD").replace(/[^\x20-\x7e]/g, "").trim();
    return new Response(zip(files), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${(ascii(name) || "Client").replace(/"/g, "")} - temporary form.zip"`, "cache-control": "private, no-store" } });
  }
  if (route === "drive-suggest" && m === "GET") {   // intake-form Drive folders already made for this person (match by email, then name)
    const r = await one(url.searchParams.get("id") || "");
    if (!r) return json({ ok: false, error: "Not found." }, 404);
    let rows = [];
    try {
      rows = (await env.DB.prepare(`SELECT i.id, i.form_key, i.drive_link, i.drive_at, u.name, u.email FROM intakes i JOIN users u ON u.id = i.user_id
        WHERE i.drive_link IS NOT NULL AND i.drive_link != '' AND ((?1 != '' AND lower(u.email) = ?1) OR (?2 != '' AND lower(trim(u.name)) = ?2))
          AND COALESCE(i.partner_id, '') = ?3 ORDER BY i.drive_at DESC LIMIT 6`)
        .bind(String(r.email || "").toLowerCase(), String(r.name || "").trim().toLowerCase(), PID || "").all()).results;
    } catch (e) { rows = []; }
    if (!PID) { try { const h = await homeFor(denv, "quick", r.id); if (h && !rows.some((x) => x.drive_link.includes(h.id))) rows.unshift({ form_key: "Client folder", drive_link: h.webViewLink, drive_at: new Date().toISOString() }); } catch (e) {} }
    return json({ ok: true, rows });
  }
  if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const b = await readJson(request, 60000) || {};

  if (route === "rcics") return json({ ok: true, rows: await rcicList(env) });
  if (route === "create") {
    const name = str(b.name, 120);
    if (!name) return json({ ok: false, error: "Type the client's name." }, 400);
    const email = str(b.email, 120).toLowerCase(), phone = str(b.phone, 40);
    if (email && !isEmail(email)) return json({ ok: false, error: "That email doesn't look right." }, 400);
    const pick = { blocks: (Array.isArray(b.blocks) ? b.blocks : []).map((x) => str(x, 30)).slice(0, 40), docs: (Array.isArray(b.docs) ? b.docs : []).map((x) => str(x, 40)).slice(0, 80),
      questions: (Array.isArray(b.questions) ? b.questions : []).slice(0, 30).map((q) => ({ l: str(q && q.l, 300), t: str(q && q.t, 4), h: str(q && q.h, 300) })).filter((q) => q.l),
      customDocs: (Array.isArray(b.customDocs) ? b.customDocs : []).slice(0, 30).map((d) => ({ l: str(d && d.l, 200), h: str(d && d.h, 300) })).filter((d) => d.l), title: str(b.title, 120) };
    let spec; try { spec = buildSpec(pick); } catch (e) { return json({ ok: false, error: "Couldn't build the form: " + e.message }, 400); }
    if (!spec.sections.length && !spec.docs.length) return json({ ok: false, error: "Pick at least one section or document." }, 400);
    // start the client off with what we already know
    const data = {}, ids = new Set(spec.sections.map((s) => s.id)), parts = name.split(/\s+/);
    if (ids.has("personal") && parts.length > 1) data.personal = { given_names: parts.slice(0, -1).join(" "), family_name: parts[parts.length - 1] };
    if (ids.has("contact") && (email || phone)) data.contact = { ...(email ? { email } : {}), ...(phone ? { phone } : {}) };
    const days = Math.min(90, Math.max(1, parseInt(b.days) || 14)), now = new Date().toISOString();
    const qid = crypto.randomUUID();
    if (!(await charge(env, sc, "qf", `Temporary form: ${name}`, qid))) return needCredit(json, "Temporary intake form");
    const row = { id: qid, partner_id: PID, token: randomToken().slice(0, 24), name, email: email || null, phone: phone || null, note: str(b.note, 500) || null, message: str(b.message, 2000) || null,
      created: now, expires: new Date(Date.now() + days * 864e5).toISOString() };
    await env.DB.prepare(`INSERT INTO quick_forms (id, token, name, email, phone, note, pick, spec, message, state, data, progress, created, expires, updated)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'open', ?10, ?11, ?12, ?13, ?12)`)
      .bind(row.id, row.token, row.name, row.email, row.phone, row.note, JSON.stringify(pick), JSON.stringify(spec), row.message, JSON.stringify(data), progress(spec, data, new Set()), now, row.expires).run();
    // optional RCIC: the client's emails then come from them (functions/_rcic.js)
    if (PID) await env.DB.prepare(`UPDATE quick_forms SET partner_id = ?1 WHERE id = ?2`).bind(PID, row.id).run();
    else if (b.rcic) { await rcicTables(env); row.rcic_id = str(b.rcic, 40); await env.DB.prepare(`UPDATE quick_forms SET rcic_id = ?1 WHERE id = ?2`).bind(row.rcic_id, row.id).run(); }
    const emailed = b.send && email ? await emailLink(env, row, spec) : false;
    return json({ ok: true, id: row.id, link: linkOf(env, row.token), title: spec.title, expires: row.expires, emailed });
  }

  const r = await one(b.id);
  if (!r) return json({ ok: false, error: "Not found." }, 404);
  const spec = P(r.spec, { title: "your form" }), now = new Date().toISOString();
  /* ---- Send to Google Drive: into a folder the admin pastes (e.g. the folder an intake form was sent to) ----
     drive-start {id, folder: link or id} → checks the folder, makes "Temporary form - <title> - <date>" inside it,
       uploads the answers summary PDF and returns the documents to copy
     drive-doc {id, doc, folder, name} → copies one document (one per request, so big files never pile up)
     drive-done {id, folder, parent} → records the folder on the form */
  if (route.startsWith("drive-")) {
    for (const c of ["drive_link TEXT", "drive_at TEXT", "drive_parent TEXT"]) { try { await env.DB.prepare(`ALTER TABLE quick_forms ADD COLUMN ${c}`).run(); } catch (e) {} }
    try {
      if (route === "drive-start") {
        if (!env.RESUMES) return json({ ok: false, error: "File storage isn't connected." }, 503);
        const raw = str(b.folder, 400);
        const fid = (raw.match(/\/folders\/([A-Za-z0-9_-]{10,})/) || raw.match(/[?&]id=([A-Za-z0-9_-]{10,})/) || raw.match(/^([A-Za-z0-9_-]{10,})$/) || [])[1];
        if (!fid) return json({ ok: false, error: "Paste a Google Drive folder link (it looks like https://drive.google.com/drive/folders/…)." }, 400);
        const parent = await folderAlive(denv, fid);
        if (!parent) return json({ ok: false, error: "WorkerPool can't open that folder. It can only add to folders it made itself, such as the folder an intake form was sent to (copy that link from the intake form). Also check the folder isn't in the trash and Google Drive is still connected." }, 404);
        const { spec, files, out } = await pack(env, r);
        const stamp = new Date().toLocaleString("sv-SE", { timeZone: "America/Edmonton" }).slice(0, 16).replace(" ", " at ").replace(":", "h");
        const folder = await makeFolder(denv, `Temporary form - ${spec.title || "information"} - ${stamp}`.replace(/[\\/]/g, "-").slice(0, 200), fid);
        for (const f of files) await driveUpload(denv, folder.id, f.name, "application/pdf", f.data);
        return json({ ok: true, folder: folder.id, parent: fid, parentLink: parent.webViewLink, docs: out.map((f) => ({ doc: f.doc.id, name: f.name.replace("/", " - "), size: f.doc.size })) });
      }
      if (route === "drive-doc") {
        const d = await env.DB.prepare(`SELECT * FROM quick_docs WHERE id = ?1 AND form_id = ?2`).bind(str(b.doc, 60), r.id).first();
        if (!d) return json({ ok: false, error: "That document isn't on this form." }, 404);
        const obj = await env.RESUMES.get(d.r2_key);
        if (!obj) return json({ ok: false, error: `${d.name} was removed from storage.` }, 404);
        await driveUpload(denv, str(b.folder, 100), str(b.name, 220).replace(/[\\/]/g, "-") || d.name, d.type || "application/octet-stream", await obj.arrayBuffer());
        return json({ ok: true });
      }
      if (route === "drive-done") {
        const f = await folderAlive(denv, str(b.folder, 100));
        if (!f) return json({ ok: false, error: "The Drive folder couldn't be found." }, 404);
        const pf = await folderAlive(denv, str(b.parent, 100));
        await env.DB.prepare(`UPDATE quick_forms SET drive_link = ?1, drive_at = ?2, drive_parent = ?3 WHERE id = ?4`).bind(f.webViewLink || "", now, (pf && pf.webViewLink) || "", r.id).run();
        return json({ ok: true, link: f.webViewLink, parentLink: pf && pf.webViewLink });
      }
    } catch (e) { return json({ ok: false, error: String(e.message || e).slice(0, 300) }, 502); }
    return json({ ok: false, error: "Not found." }, 404);
  }
  if (route === "status") {
    const st = ["new", "reviewing", "need-info", "done"].includes(b.status) ? b.status : r.admin_status;
    await env.DB.prepare(`UPDATE quick_forms SET admin_status = ?1, admin_note = ?2, admin_seen = COALESCE(admin_seen, ?3) WHERE id = ?4`)
      .bind(st, typeof b.note === "string" ? b.note.slice(0, 5000) : r.admin_note, now, r.id).run();
    return json({ ok: true });
  }
  if (route === "email") {   // (re)send the link to the client
    const email = str(b.email, 120).toLowerCase() || r.email;
    if (!email || !isEmail(email)) return json({ ok: false, error: "Add the client's email first." }, 400);
    if (email !== r.email) await env.DB.prepare(`UPDATE quick_forms SET email = ?1 WHERE id = ?2`).bind(email, r.id).run();
    const ok = await emailLink(env, { ...r, email }, spec, live(r) === "submitted");
    return json({ ok, error: ok ? undefined : "The email couldn't be sent. Copy the link instead." });
  }
  if (route === "unlock") {   // let the client change or add things (also reopens an expired or turned-off link)
    const days = Math.min(90, Math.max(1, parseInt(b.days) || 14)), exp = new Date(Date.now() + days * 864e5).toISOString();
    await env.DB.prepare(`UPDATE quick_forms SET state = 'open', expires = ?1, message = COALESCE(?2, message), updated = ?3 WHERE id = ?4`).bind(exp, str(b.message, 2000) || null, now, r.id).run();
    const emailed = b.send && r.email ? await emailLink(env, { ...r, message: str(b.message, 2000) || r.message, expires: exp }, spec, true) : false;
    return json({ ok: true, expires: exp, emailed });
  }
  if (route === "extend") {
    const days = Math.min(90, Math.max(1, parseInt(b.days) || 14)), exp = new Date(Date.now() + days * 864e5).toISOString();
    await env.DB.prepare(`UPDATE quick_forms SET expires = ?1, state = CASE WHEN state = 'closed' THEN (CASE WHEN submitted IS NOT NULL THEN 'submitted' ELSE 'open' END) ELSE state END WHERE id = ?2`).bind(exp, r.id).run();
    return json({ ok: true, expires: exp });
  }
  if (route === "close") { await env.DB.prepare(`UPDATE quick_forms SET state = 'closed' WHERE id = ?1`).bind(r.id).run(); return json({ ok: true }); }
  if (route === "unseen") { await env.DB.prepare(`UPDATE quick_forms SET admin_seen = NULL WHERE id = ?1`).bind(r.id).run(); return json({ ok: true }); }
  if (route === "delete") {   // permanent: answers and every file
    const docs = await docsOf(env, r.id);
    if (env.RESUMES) for (const d of docs) await env.RESUMES.delete(d.r2_key).catch(() => {});
    await env.DB.batch([env.DB.prepare(`DELETE FROM quick_docs WHERE form_id = ?1`).bind(r.id), env.DB.prepare(`DELETE FROM quick_forms WHERE id = ?1`).bind(r.id)]);
    return json({ ok: true, files: docs.length });
  }
  if (route === "destroy-docs") {   // delete the uploaded files but keep the answers
    const docs = await docsOf(env, r.id);
    if (env.RESUMES) for (const d of docs) await env.RESUMES.delete(d.r2_key).catch(() => {});
    await env.DB.prepare(`DELETE FROM quick_docs WHERE form_id = ?1`).bind(r.id).run();
    await env.DB.prepare(`UPDATE quick_forms SET admin_note = COALESCE(admin_note, '') || ?1 WHERE id = ?2`).bind(`${r.admin_note ? "\n" : ""}[${now.slice(0, 10)}] ${docs.length} uploaded document(s) destroyed.`, r.id).run();
    return json({ ok: true, files: docs.length });
  }
  return json({ ok: false, error: "Not found." }, 404);
}
// The answers summary PDF and the list of uploaded files (named "NN Document/file"), for the ZIP and for Google Drive.
async function pack(env, r) {
  const spec = P(r.spec, { sections: [], docs: [] }), data = P(r.data, {}), docs = await docsOf(env, r.id), name = r.name || "Client";
    const B = [{ t: "title", a: name }, { t: "sub", a: `Temporary form: ${spec.title}. Created ${fmt(r.created)}; submitted ${fmt(r.resubmitted || r.submitted)} (Edmonton time).${r.email ? " Email " + r.email + "." : ""}${r.phone ? " Phone " + r.phone + "." : ""}` },
      { t: "p", a: "Confidential client information. WorkerPool." }];
    for (const b of answerBlocks(spec, data)) {
      B.push({ t: "h", a: b.title });
      if (b.reps) { if (!b.reps.length) B.push({ t: "p", a: "None" }); b.reps.forEach((p, i) => { B.push({ t: "n", a: `${i + 1}.` }); p.forEach(([a, v]) => B.push({ t: "kv", a, b: v })); }); }
      else if (!b.pairs.length) B.push({ t: "p", a: "Not answered" }); else b.pairs.forEach(([a, v]) => B.push({ t: "kv", a, b: v }));
    }
    B.push({ t: "h", a: "Documents" });
    const out = [], used = new Set();
    spec.docs.forEach((d, i) => {
      const mine = docs.filter((x) => x.doc_key === d.k);
      B.push({ t: "kv", a: d.l, b: mine.length ? mine.map((x) => x.name).join("\n") : "Not uploaded" });
      mine.forEach((x) => { let n = `${String(i + 1).padStart(2, "0")} ${safe(d.l.split(/[:(]/)[0])}/${safe(x.name)}`; let k = 2; while (used.has(n)) n = n.replace(/(\.[^./]+)?$/, ` (${k++})$1`); used.add(n); out.push({ name: n, doc: x }); });
    });
    if (r.consent_at) { B.push({ t: "h", a: "Consent recorded" }); B.push({ t: "kv", a: "Given", b: fmt(r.consent_at) }); B.push({ t: "p", a: r.consent_text || QUICK_CONSENT }); }
    return { name, spec, files: [{ name: `00 Summary - ${safe(name)}.pdf`, data: summaryPdf(B) }], out };
}

async function emailLink(env, r, spec, again) {
  const ok = await sendQ(env, r, again ? "Please update your information" : "Information and documents needed",
    `Hi ${first(r.name)},\n\nPlease use this secure link to ${again ? "add or change" : "fill in"} the information and upload the documents we need${spec.title ? ` (${spec.title})` : ""}:\n\n${linkOf(env, r.token)}\n\nNo account or sign-up is needed. Your answers save as you go, so you can come back to the same link until ${day(r.expires)}.${r.message ? `\n\nMessage from our team:\n${r.message}` : ""}\n\nIf you have questions, reply to this email.\n\nWorkerPool`);
  if (ok) await env.DB.prepare(`UPDATE quick_forms SET emailed = ?1 WHERE id = ?2`).bind(new Date().toISOString(), r.id).run();
  return ok;
}
