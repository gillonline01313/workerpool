// Temporary forms: a short form the admin builds for one client (only the parts needed: personal details, passport,
// family information, documents…). The client opens the link WITHOUT signing up, fills it, uploads documents and
// submits. Each submission shows up in admin → Temporary forms and is emailed to info@workerpool.ca (or QUICK_EMAIL)
// with the answers and, when they fit, the documents attached.
//
// Client routes take the link's token (?t= or the x-quick-token header). Admin routes are under /api/quick/admin/
// and need x-admin-key. Tables are created automatically. Files live privately in the RESUMES R2 bucket under quick/.
import { json, readJson, str, isEmail, sendEmail, randomToken, fileName, fileCheck, fileResponse, FILE_MAX } from "../../_lib.js";
import { rcicTables, rcicList, asRcic } from "../../_rcic.js";
async function sendR(env, rcicId, to, subject, text, replyTo, opts) { const x = await asRcic(env, rcicId, text, opts); return sendEmail(env, to, subject, x.text, replyTo, x.opts); }
import { tgQuick } from "../../_telegram.js";
import { sectionOn, fieldOn, missing, progress } from "../../../assets/intake-config.js";
import { buildSpec, QUICK_CONSENT } from "../../../assets/quick-config.js";
import { summaryPdf, zip } from "../../_intake_file.js";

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
      if (!isAdmin(request, env)) return json({ ok: false, error: "Wrong admin key." }, 401);
      return await admin(ctx, route.slice(6), m);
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
    if (!r.first_open) await tgQuick(env, r, "opened");
    const docs = (await docsOf(env, r.id)).map(({ r2_key, ...d }) => d);
    return json({ ok: true, name: first(r.name), full_name: r.name || "", title: spec.title, message: r.message || "", state, expires: r.expires,
      submitted: r.submitted, done: r.admin_status === "done", spec: { sections: spec.sections, docs: spec.docs }, data, docs, consent: QUICK_CONSENT });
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
    await tgQuick(env, r, "reopen");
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
    await tgQuick(env, r, "upload", { doc: (spec.docs.find((d) => d.k === dk) || {}).l || dk, docId: id, total: ((c && c.n) || 0) + 1 });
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
        consent_at = ?3, consent_text = ?5, admin_seen = NULL WHERE id = ?6`).bind(pct, miss.length, now, resub ? now : null, QUICK_CONSENT, r.id).run();
    const row = { ...r, state: "submitted", progress: pct, missing_n: miss.length, submitted: r.submitted || now, resubmitted: resub ? now : null, consent_at: now };
    const sent = await notify(env, row, spec, data, docs, miss, resub);
    await tgQuick(env, r, "submit", { resub, partial: !!miss.length, pct, files: docs.length, missing: miss.length });
    if (sent) await env.DB.prepare(`UPDATE quick_forms SET notified = ?1 WHERE id = ?2`).bind(now, r.id).run();
    if (r.email) await sendR(env, r.rcic_id, r.email, `We received your information`,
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
  const to = notifyTo(env);
  if (!env.RESEND_API_KEY || !isEmail(to)) return false;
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

Open it in the admin dashboard: ${site(env)}/admin/ (Temporary forms tab)`;
  const subject = `${resub ? "Updated" : "New"}${miss.length ? " (partial)" : ""} temporary form: ${r.name || "client"} – ${spec.title}`.slice(0, 200);
  const body = { from: env.MAIL_FROM || "WorkerPool <noreply@workerpool.ca>", to: [to], subject, text, ...(r.email && isEmail(r.email) ? { reply_to: r.email } : {}), ...(attach.length ? { attachments: attach } : {}) };
  try {
    let res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok && attach.length) {   // if the attachments were refused, still send the answers
      delete body.attachments; body.text = text.replace(/\n\d+ files? (is|are) attached to this email\./, "\nThe documents couldn't be attached. Download them in the admin.");
      res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    }
    return res.ok;
  } catch { return false; }
}

/* ======================= admin ======================= */
const LIST_COLS = `id, token, name, email, phone, note, message, state, progress, missing_n, created, expires, updated, opens, first_open, last_open, submitted, resubmitted, admin_seen, admin_status, admin_note, emailed, notified`;
async function admin({ request, env }, route, m) {
  const url = new URL(request.url);
  if (route === "list" && m === "GET") {
    const r = await env.DB.prepare(`SELECT ${LIST_COLS}, json_extract(spec, '$.title') AS title, (SELECT COUNT(*) FROM quick_docs d WHERE d.form_id = q.id) AS files
      FROM quick_forms q ORDER BY COALESCE(resubmitted, submitted, created) DESC LIMIT 1000`).all();
    return json({ ok: true, rows: r.results.map((x) => ({ ...x, state: live(x), link: linkOf(env, x.token) })) });
  }
  if (route === "count" && m === "GET") {
    const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM quick_forms WHERE state = 'submitted' AND admin_seen IS NULL`).first();
    return json({ ok: true, unseen: (r && r.n) || 0 });
  }
  if (route === "item" && m === "GET") {
    const r = await env.DB.prepare(`SELECT * FROM quick_forms WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!r) return json({ ok: false, error: "Not found." }, 404);
    if (r.state === "submitted" && !r.admin_seen) await env.DB.prepare(`UPDATE quick_forms SET admin_seen = ?1 WHERE id = ?2`).bind(new Date().toISOString(), r.id).run();
    const spec = P(r.spec, { sections: [], docs: [] }), data = P(r.data, {}), docs = (await docsOf(env, r.id)).map(({ r2_key, ...d }) => d);
    return json({ ok: true, row: { ...r, spec: undefined, data: undefined, pick: P(r.pick, {}), state: live(r), link: linkOf(env, r.token) }, spec, data, docs, missing: missing(spec, data, keysOf(docs)) });
  }
  if (route === "doc" && m === "GET") {
    const d = await env.DB.prepare(`SELECT * FROM quick_docs WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!d || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const obj = await env.RESUMES.get(d.r2_key);
    if (!obj) return json({ ok: false, error: "That file was removed." }, 404);
    const inline = url.searchParams.get("view") === "1" && /^(application\/pdf|image\/(png|jpeg))$/.test(d.type || "");
    return new Response(obj.body, { headers: { "content-type": d.type || "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${String(d.name).replace(/"/g, "")}"`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  }
  if (route === "zip" && m === "GET") {   // answers summary PDF plus every uploaded document, built on the spot
    const r = await env.DB.prepare(`SELECT * FROM quick_forms WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!r || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const spec = P(r.spec, { sections: [], docs: [] }), data = P(r.data, {}), docs = await docsOf(env, r.id), name = r.name || "Client";
    const B = [{ t: "title", a: name }, { t: "sub", a: `Temporary form: ${spec.title}. Created ${fmt(r.created)}; submitted ${fmt(r.resubmitted || r.submitted)} (Edmonton time).${r.email ? " Email " + r.email + "." : ""}${r.phone ? " Phone " + r.phone + "." : ""}` },
      { t: "p", a: "Confidential client information. WorkerPool." }];
    for (const b of answerBlocks(spec, data)) {
      B.push({ t: "h", a: b.title });
      if (b.reps) { if (!b.reps.length) B.push({ t: "p", a: "None" }); b.reps.forEach((p, i) => { B.push({ t: "n", a: `${i + 1}.` }); p.forEach(([a, v]) => B.push({ t: "kv", a, b: v })); }); }
      else if (!b.pairs.length) B.push({ t: "p", a: "Not answered" }); else b.pairs.forEach(([a, v]) => B.push({ t: "kv", a, b: v }));
    }
    B.push({ t: "h", a: "Documents" });
    const out = [], used = new Set(); let total = 0;
    spec.docs.forEach((d, i) => {
      const mine = docs.filter((x) => x.doc_key === d.k);
      B.push({ t: "kv", a: d.l, b: mine.length ? mine.map((x) => x.name).join("\n") : "Not uploaded" });
      mine.forEach((x) => { let n = `${String(i + 1).padStart(2, "0")} ${safe(d.l.split(/[:(]/)[0])}/${safe(x.name)}`; let k = 2; while (used.has(n)) n = n.replace(/(\.[^./]+)?$/, ` (${k++})$1`); used.add(n); out.push({ name: n, doc: x }); });
    });
    if (r.consent_at) { B.push({ t: "h", a: "Consent recorded" }); B.push({ t: "kv", a: "Given", b: fmt(r.consent_at) }); B.push({ t: "p", a: r.consent_text || QUICK_CONSENT }); }
    const files = [{ name: `00 Summary - ${safe(name)}.pdf`, data: summaryPdf(B) }];
    for (const f of out) {
      const obj = await env.RESUMES.get(f.doc.r2_key); if (!obj) continue;
      const buf = new Uint8Array(await obj.arrayBuffer()); total += buf.length;
      if (total > ZIP_MAX) return json({ ok: false, error: "The documents are too large for one ZIP (over 95 MB). Download them one by one." }, 400);
      files.push({ name: f.name, data: buf });
    }
    const ascii = (t) => safe(t).normalize("NFKD").replace(/[^\x20-\x7e]/g, "").trim();
    return new Response(zip(files), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${(ascii(name) || "Client").replace(/"/g, "")} - temporary form.zip"`, "cache-control": "private, no-store" } });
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
    const row = { id: crypto.randomUUID(), token: randomToken().slice(0, 24), name, email: email || null, phone: phone || null, note: str(b.note, 500) || null, message: str(b.message, 2000) || null,
      created: now, expires: new Date(Date.now() + days * 864e5).toISOString() };
    await env.DB.prepare(`INSERT INTO quick_forms (id, token, name, email, phone, note, pick, spec, message, state, data, progress, created, expires, updated)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'open', ?10, ?11, ?12, ?13, ?12)`)
      .bind(row.id, row.token, row.name, row.email, row.phone, row.note, JSON.stringify(pick), JSON.stringify(spec), row.message, JSON.stringify(data), progress(spec, data, new Set()), now, row.expires).run();
    // optional RCIC: the client's emails then come from them (functions/_rcic.js)
    if (b.rcic) { await rcicTables(env); row.rcic_id = str(b.rcic, 40); await env.DB.prepare(`UPDATE quick_forms SET rcic_id = ?1 WHERE id = ?2`).bind(row.rcic_id, row.id).run(); }
    const emailed = b.send && email ? await emailLink(env, row, spec) : false;
    return json({ ok: true, id: row.id, link: linkOf(env, row.token), title: spec.title, expires: row.expires, emailed });
  }

  const r = await env.DB.prepare(`SELECT * FROM quick_forms WHERE id = ?1`).bind(str(b.id, 60)).first();
  if (!r) return json({ ok: false, error: "Not found." }, 404);
  const spec = P(r.spec, { title: "your form" }), now = new Date().toISOString();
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
async function emailLink(env, r, spec, again) {
  const ok = await sendR(env, r.rcic_id, r.email, again ? "Please update your information" : "Information and documents needed",
    `Hi ${first(r.name)},\n\nPlease use this secure link to ${again ? "add or change" : "fill in"} the information and upload the documents we need${spec.title ? ` (${spec.title})` : ""}:\n\n${linkOf(env, r.token)}\n\nNo account or sign-up is needed. Your answers save as you go, so you can come back to the same link until ${day(r.expires)}.${r.message ? `\n\nMessage from our team:\n${r.message}` : ""}\n\nIf you have questions, reply to this email.\n\nWorkerPool`);
  if (ok) await env.DB.prepare(`UPDATE quick_forms SET emailed = ?1 WHERE id = ?2`).bind(new Date().toISOString(), r.id).run();
  return ok;
}
