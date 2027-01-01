// Copy a client's recent intake file into another application for the same client (admin → Intake forms).
// The admin sees a plan first (what can be copied, what is left out and why, what the client still has to give) and
// decides; nothing is copied by itself. Answers go across question by question (same section, same key, same type, still
// a valid choice) and only into empty questions. Documents become separate copies, so destroying one file never touches the
// other. The new form keeps marks of what was copied (intakes.copied), so the client sees "Copied" on those and
// "Still needed" on the rest, and is asked to check each copied section.
// Partner firms' forms are left out: each of those is paid for and belongs to the firm.
import { realEmail } from "./_noemail.js";
import { FORMS, FORM_V, formOf, upgradeIntake, missing, progress, applicantName, sectionOn, fieldOn } from "../assets/intake-config.js";

export const COPY_DAYS = 183;                    // only a file from the last 6 months can be copied
const DAY = 864e5;
const parse = (s) => { try { return upgradeIntake(JSON.parse(s || "{}")); } catch { return {}; } };
const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const full = (v) => v === true || (v != null && v !== false && String(v).trim() !== "");
const words = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/* ---------- what may be copied ---------- */
// Facts about the person. Anything else (purpose, job offer, money, plans, declarations...) belongs to one application.
const SECTIONS = new Set(["about", "personal", "residence", "prev_res", "marital", "language", "passport", "contact", "education", "schools", "jobs", "work", "now",
  "travel", "trips", "family", "background", "military", "govpos", "memberships", "entry", "exits", "status", "permits", "addresses", "exp", "famsize", "canada_family",
  "relation", "partner", "sponsor", "spouse", "spouse_jobs", "deps", "offences", "rehab_ev", "med", "immhist", "refs"]);
const ABOUT = new Set(["for_whom", "filler_name", "filler_rel", "has_uci", "uci", "service_lang", "bio_yn", "bio_date"]);
// These applications don't give a new status, so "Your status in Canada now" is still what it was.
const KEEPS_STATUS = new Set(["trv-in", "trv-out", "supervisa-out", "eta", "transit-out"]);
// Documents that stay true: identity, civil status, education, history, tax slips.
const LASTING = new Set(("passport old_passports national_id res_status name_docs marriage marriage_proof common_law divorce custody birth_cert family_docs kids_docs kids_permits kids_birth children_school " +
  "canada_visas other_visas visa uspr us_visa refusals refusal prev_permits first_stamp entry_stamp prev_c11 prev_c16 prev_trp_docs permits court court_docs sentence_proof fbi driving pardon rehab_file probation removal_docs service ircc_letters departure " +
  "language language2 fr_test language_fr education marks eca edu_canada transcripts transcript training trade_cert licence resume experience exp_letters pay_proof t4 noa noa_3 itr " +
  "property assets farm business own_biz pension translations ime medical_exam spouse_status partner_passport partner_permit spouse_passport spouse_edu spouse_lang spouse_work spouse_docs kids_passports " +
  "host_status sp_status sp_id relation_proof rel_birth rel_status rel_parent rel_grandparent adoption guardian pr_doc pr_card roe").split(" "));
// Documents that go stale: copied by default only when uploaded within this many days.
const FRESH = { photo: 150, police: 90, police_certs: 90, bank: 30, payslips: 45, paystubs3: 45, pay_stubs: 45, job_letter: 45, emp_letter: 45, host_job: 45, host_funds: 45, sponsor_funds: 30, funds: 30, support_funds: 30, funds_stmts: 30, enrolment: 60, ties: 90, ties_docs: 90, host_noa: 183 };
// The same document under another name on some forms.
const ALIAS = [["education", "marks"], ["marriage", "marriage_proof"], ["payslips", "paystubs3", "pay_stubs"], ["police", "police_certs"], ["language", "lang_test"], ["language_fr", "fr_test"], ["birth_cert", "kids_birth"]];
const target = (form, k) => { if (form.docs.some((d) => d.k === k)) return k; const g = ALIAS.find((a) => a.includes(k)) || []; return g.find((x) => form.docs.some((d) => d.k === x)) || null; };

const rowsOf = (v) => (Array.isArray(v) ? v.filter((r) => isObj(r) && Object.values(r).some(full)) : []);
const fits = (sf, tf, v) => sf && sf.t === tf.t && (tf.t !== "s" || (tf.o || []).includes(v)) && (tf.t !== "yn" || v === "Yes" || v === "No");

// Fills the empty questions of dst from src for the chosen sections. marks: { section: [keys] } or { section: number of rows }.
export function copyAnswers(sForm, src, tForm, dst, pick) {
  const data = structuredClone(dst || {}), marks = {};
  for (const t of tForm.sections) {
    if (!SECTIONS.has(t.id) || (pick && !pick.has(t.id))) continue;
    const s = sForm.sections.find((x) => x.id === t.id);
    if (!s || !!s.rep !== !!t.rep || !sectionOn(s, src)) continue;
    const ok = (f, row) => {
      if (f.t === "h" || (t.id === "about" && !ABOUT.has(f.k))) return false;
      const sf = s.fields.find((x) => x.k === f.k), v = row[f.k];
      if (!sf || !full(v) || !fieldOn(sf, src, s.rep ? row : undefined) || !fits(sf, f, v)) return false;
      // the background questions are a declaration for each application: a past "No" is asked again, a past "Yes" and its details are kept
      return !(t.id === "background" && f.t === "yn" && v === "No");
    };
    if (t.rep) {
      if (rowsOf(data[t.id]).length) continue;
      const rows = rowsOf(src[t.id]).slice(0, t.rep.max || 20).map((r) => Object.fromEntries(t.fields.filter((f) => ok(f, r)).map((f) => [f.k, r[f.k]]))).filter((r) => Object.keys(r).length);
      if (rows.length) { data[t.id] = rows; marks[t.id] = rows.length; }
      continue;
    }
    const from = isObj(src[t.id]) ? src[t.id] : {}, to = isObj(data[t.id]) ? { ...data[t.id] } : {}, got = [];
    for (const f of t.fields) if (!full(to[f.k]) && ok(f, from)) { to[f.k] = from[f.k]; got.push(f.k); }
    if (got.length) { data[t.id] = to; marks[t.id] = got; }
  }
  return { data, marks };
}
const count = (marks, data) => Object.entries(marks).reduce((n, [id, m]) => n + (Array.isArray(m) ? m.length : data[id].reduce((a, r) => a + Object.keys(r).length, 0)), 0);

// Is this the same applicant? Date of birth decides when both have it; otherwise the names. null = can't tell yet.
export function sameApplicant(a, b) {
  const p = (a && a.personal) || {}, q = (b && b.personal) || {};
  if (p.dob && q.dob) return p.dob === q.dob && (words(p.given_names).split(" ")[0] === words(q.given_names).split(" ")[0] || !p.given_names || !q.given_names);
  const x = words(applicantName(a)), y = words(applicantName(b));
  return x && y ? x.split(" ").sort().join(" ") === y.split(" ").sort().join(" ") : null;
}

const stamp = (r) => r.submitted && r.submitted > (r.updated || "") ? r.submitted : r.updated || r.submitted || r.created;
const ageDays = (r) => Math.max(0, Math.floor((Date.now() - Date.parse(stamp(r))) / DAY));
const brief = (r) => { const f = formOf(r); return { id: r.id, form_key: r.form_key, form: f ? f.name : r.form_key, name: applicantName(parse(r.data)), at: stamp(r), days: ageDays(r), status: r.status, progress: r.progress || 0, files: r.files || 0, destroyed: !!r.docs_destroyed_at }; };

// Recent files of an account that could be copied, newest first. row: the form they would go into (left out of the list).
export async function recentFiles(env, userId, row) {
  const since = new Date(Date.now() - COPY_DAYS * DAY).toISOString();
  const r = await env.DB.prepare(`SELECT i.*, (SELECT COUNT(*) FROM intake_docs d WHERE d.intake_id = i.id) AS files FROM intakes i
    WHERE i.user_id = ?1 AND i.partner_id IS NULL AND i.id != ?2 AND COALESCE(i.updated, i.created) > ?3 ORDER BY COALESCE(i.submitted, i.updated) DESC LIMIT 20`).bind(userId, (row && row.id) || "", since).all();
  const mine = row ? parse(row.data) : null;
  // only files with something real in them, and never another family member's
  return r.results.filter((x) => (x.submitted || (!x.copied && (x.progress || 0) >= 25)) && formOf(x) && (!mine || sameApplicant(parse(x.data), mine) !== false)).map(brief);
}
// Two names for one person: every word of the shorter one is in the longer one ("Asha Kaur" / "Asha Devi Kaur").
export function nameMatches(a, b) {
  const x = words(a).split(" ").filter(Boolean), y = words(b).split(" ").filter(Boolean), [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length > 0 && s.every((w) => l.includes(w));
}
// New-link box: recent files of the account with this email that are for the named person. others: names on its other files.
export async function filesFor(env, email, name) {
  const u = await env.DB.prepare(`SELECT id, name FROM users WHERE lower(email) = ?1`).bind(String(email || "").trim().toLowerCase().slice(0, 160)).first();
  if (!u) return { account: null, rows: [], others: [] };
  const all = await recentFiles(env, u.id), hit = (r) => !words(name) || nameMatches(r.name || u.name, name), other = all.filter((r) => !hit(r));
  // an account seen only through a partner firm is that firm's client: say nothing about it
  const firm = await env.DB.prepare(`SELECT SUM(partner_id IS NOT NULL) AS f, SUM(partner_id IS NULL) AS o FROM intakes WHERE user_id = ?1`).bind(u.id).first();
  return { account: firm && firm.f && !firm.o ? null : u.name || "", rows: all.filter(hit), others: [...new Set(other.map((r) => r.name || u.name))] };
}
// New-link box: clients whose name or email contains every typed word. Looks at accounts, applicants on forms (a spouse on
// someone's account has that account's email) and earlier personal links. One row per person and email.
export async function findClients(env, q) {
  const t = String(q || "").toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (t.join("").length < 2) return [];
  const has = (col) => t.map((_, i) => `lower(${col}) LIKE ?${i + 1} ESCAPE '\\'`).join(" AND "), args = t.map((w) => `%${w.slice(0, 60).replace(/[\\%_]/g, "\\$&")}%`);
  const app = `CASE WHEN json_valid(i.data) THEN trim(COALESCE(json_extract(i.data, '$.personal.given_names'), '') || ' ' || COALESCE(json_extract(i.data, '$.personal.family_name'), '')) ELSE '' END`;
  const all = async (sql) => (await env.DB.prepare(sql).bind(...args).all()).results;
  const [forms, users, links] = await Promise.all([
    all(`SELECT * FROM (SELECT ${app} AS name, u.email, u.name AS acct, i.updated AS at FROM intakes i JOIN users u ON u.id = i.user_id WHERE i.partner_id IS NULL) WHERE name != '' AND ${has("name || ' ' || email")} ORDER BY at DESC LIMIT 30`),
    all(`SELECT u.name, u.email, u.name AS acct FROM users u WHERE ${has("COALESCE(u.name, '') || ' ' || u.email")}
      AND NOT (EXISTS (SELECT 1 FROM intakes i WHERE i.user_id = u.id AND i.partner_id IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM intakes i WHERE i.user_id = u.id AND i.partner_id IS NULL)) ORDER BY u.name LIMIT 30`),
    all(`SELECT label AS name, email, NULL AS acct FROM intake_invites WHERE partner_id IS NULL AND email IS NOT NULL AND ${has("COALESCE(label, '') || ' ' || email")} ORDER BY created DESC LIMIT 30`),
  ]);
  const out = [];
  for (const r of [...forms, ...users, ...links]) {
    const email = String(r.email || "").toLowerCase(); if (!email) continue;
    if (!out.some((x) => x.email === email && (nameMatches(x.name, r.name) || !words(r.name)))) out.push({ name: r.name || "", email, acct: r.acct && !nameMatches(r.acct, r.name) ? r.acct : "" });
  }
  const starts = (x) => (words(x.name).startsWith(words(q)) ? 0 : 1);
  const top = out.sort((a, b) => starts(a) - starts(b)).slice(0, 10);
  await Promise.all(top.map(async (x) => { const f = (await filesFor(env, x.email, x.name)).rows[0]; x.recent = f ? { form: f.form, days: f.days } : null; }));
  return top;
}
// Shown on an opened form the client hasn't submitted yet, until the admin copies or says no.
export async function offerFor(env, r) {
  if (r.partner_id || r.copied || r.copy_no || r.submitted || r.status === "submitted") return [];
  return (await recentFiles(env, r.user_id, r)).slice(0, 3);
}

/* ---------- plan and copy ---------- */
const OFF_STATUS = "A new permit or status may have been issued since. Ask for the current one.";
async function plan(env, src, to, fk, b) {
  const sForm = formOf(src), tRow = to || { form_key: fk, form_v: FORM_V }, tForm = formOf(tRow);
  const sData = parse(src.data), tData = to ? parse(to.data) : {};
  const all = copyAnswers(sForm, sData, tForm, tData, null), changed = !KEEPS_STATUS.has(src.form_key);
  const secs = Object.keys(all.marks).map((id) => {
    const m = all.marks[id], off = id === "status" && changed;
    return { id, title: tForm.sections.find((s) => s.id === id).title, n: count({ [id]: m }, all.data), rows: Array.isArray(m) ? 0 : m, on: !off,
      why: off ? OFF_STATUS : id === "background" ? "Past “No” answers are asked again: they are a new declaration." : "" };
  });
  const files = src.docs_destroyed_at ? [] : (await env.DB.prepare(`SELECT * FROM intake_docs WHERE intake_id = ?1 ORDER BY uploaded`).bind(src.id).all()).results;
  const have = to ? new Set((await env.DB.prepare(`SELECT DISTINCT doc_key FROM intake_docs WHERE intake_id = ?1`).bind(to.id).all()).results.map((d) => d.doc_key)) : new Set();
  const docs = [], notOn = [];
  for (const d of files) {
    const k = target(tForm, d.doc_key), sl = (sForm.docs.find((x) => x.k === d.doc_key) || {}).l;
    if (!k || k === "other") { notOn.push(sl || d.name); continue; }
    const age = Math.floor((Date.now() - Date.parse(d.uploaded)) / DAY), lim = FRESH[d.doc_key];
    let on = true, why = "";
    if (have.has(k)) { on = false; why = "The new form already has this document."; }
    else if (d.doc_key === "status_doc") { on = !changed; why = on ? "" : OFF_STATUS; }
    else if (lim) { on = age <= lim; why = on ? "" : `Uploaded ${age} days ago: usually needs a recent one.`; }
    else if (!LASTING.has(d.doc_key)) { on = false; why = "Usually prepared for each application."; }
    if (d.doc_key === "passport" && (sData.passport || {}).expiry && Date.parse(sData.passport.expiry) < Date.now()) { on = false; why = "This passport has expired."; }
    docs.push({ id: d.id, k, l: tForm.docs.find((x) => x.k === k).l, name: d.name, size: d.size, uploaded: d.uploaded, on, why, _: d });
  }
  const sPick = Array.isArray(b.secs) ? new Set(b.secs.map(String)) : new Set(secs.filter((s) => s.on).map((s) => s.id));
  const dPick = Array.isArray(b.docs) ? new Set(b.docs.map(String)) : new Set(docs.filter((d) => d.on).map((d) => d.id));
  const out = copyAnswers(sForm, sData, tForm, tData, sPick);
  // a new form knows the account's email and phone, like one the client starts
  if (!to) { const u = await env.DB.prepare(`SELECT email, phone FROM users WHERE id = ?1`).bind(src.user_id).first() || {}; u.email = realEmail(u.email); out.data.contact = { ...(out.data.contact || {}) }; for (const k of ["email", "phone"]) if (!full(out.data.contact[k]) && u[k]) out.data.contact[k] = u[k]; }
  const take = docs.filter((d) => dPick.has(d.id)), keys = new Set([...have, ...take.map((d) => d.k)]), left = missing(tForm, out.data, keys);
  return { tForm, sForm, out, take, keys, left, view: { ok: true, from: brief(src), to: to ? to.id : null, form_key: tRow.form_key, form: tForm.name,
    same: to ? sameApplicant(sData, tData) : true, secs, docs: docs.map(({ _, ...d }) => d), not_on: [...new Set(notOn)],
    picked: { secs: [...sPick], docs: take.map((d) => d.id) }, answers: count(out.marks, out.data), progress: progress(tForm, out.data, keys),
    left_info: left.filter((x) => !x.startsWith("Document: ")), left_docs: left.filter((x) => x.startsWith("Document: ")).map((x) => x.slice(10)) } };
}

// POST copy-plan / copy / copy-no. h: { json, own(row), send(rcicId, to, subject, text), site }
export async function copyRoutes(env, route, b, h) {
  const { json } = h, get = async (id) => { const r = id ? await env.DB.prepare(`SELECT * FROM intakes WHERE id = ?1`).bind(String(id).slice(0, 60)).first() : null; return r && h.own(r) ? r : null; };
  if (route === "copy-no") { // "No, start fresh": don't ask again for this form
    const r = await get(b.id); if (!r) return json({ ok: false, error: "Not found." }, 404);
    await env.DB.prepare(`UPDATE intakes SET copy_no = 1 WHERE id = ?1`).bind(r.id).run(); return json({ ok: true });
  }
  const src = await get(b.from), to = b.to ? await get(b.to) : null, fk = to ? to.form_key : String(b.f || "");
  if (!src || (b.to && !to)) return json({ ok: false, error: "Form not found." }, 404);
  if (!FORMS[fk]) return json({ ok: false, error: "That form isn't ready yet." }, 400);
  if (src.partner_id || (to && to.partner_id)) return json({ ok: false, error: "Partner firms' forms can't be copied." }, 409);
  if (ageDays(src) > COPY_DAYS) return json({ ok: false, error: "That file is more than 6 months old. Ask the client to fill a new form." }, 409);
  if (to) {
    if (to.id === src.id || to.user_id !== src.user_id) return json({ ok: false, error: "Both forms must belong to the same client account." }, 409);
    if (to.status === "submitted" || to.submitted) return json({ ok: false, error: "The client already submitted that form." }, 409);
    if (to.copied) return json({ ok: false, error: "This form already has a copied file in it." }, 409);
    if (sameApplicant(parse(src.data), parse(to.data)) === false) return json({ ok: false, error: "These forms are for two different people." }, 409);
  }
  const P = await plan(env, src, to, fk, b);
  if (route === "copy-plan") {
    const dup = to ? [] : (await env.DB.prepare(`SELECT * FROM intakes WHERE user_id = ?1 AND form_key = ?2 AND submitted IS NULL AND partner_id IS NULL`).bind(src.user_id, fk).all()).results.filter((x) => x.id !== src.id && sameApplicant(parse(x.data), parse(src.data)) !== false);
    const u = await env.DB.prepare(`SELECT name, email FROM users WHERE id = ?1`).bind(src.user_id).first();
    return json({ ...P.view, account: u, rcic_id: src.rcic_id || "", open_draft: dup.length ? { id: dup[0].id, created: dup[0].created, copied: !!dup[0].copied } : null });
  }
  if (!P.view.answers && !P.take.length) return json({ ok: false, error: "Pick something to copy." }, 400);
  if (to && Date.now() - Date.parse(to.active_at || 0) < 5 * 60e3) return json({ ok: false, error: "The client is working on this form right now. Try again in a few minutes, so nothing they type is lost." }, 409);
  if (P.take.length && !env.RESUMES) return json({ ok: false, error: "File storage isn't connected." }, 503);

  const id = to ? to.id : crypto.randomUUID(), now = new Date().toISOString(), done = [], failed = [];
  const undo = async () => { for (const d of done) await env.RESUMES.delete(d.key).catch(() => {}); };
  for (let i = 0; i < P.take.length; i += 4) await Promise.all(P.take.slice(i, i + 4).map(async (d) => {
    try {
      const o = await env.RESUMES.get(d._.r2_key); if (!o) throw new Error("gone");
      const nid = crypto.randomUUID(), ext = (String(d._.r2_key).match(/\.([a-z0-9]+)$/i) || [, "bin"])[1], key = `intake/${src.user_id}/${id}/${nid}.${ext}`;
      await env.RESUMES.put(key, await o.arrayBuffer(), { httpMetadata: { contentType: d._.type }, customMetadata: { name: d.name, intake: id, doc: d.k } });
      done.push({ nid, key, d });
    } catch (e) { console.error("intake copy", e && e.message); failed.push(d.name); }
  }));
  const have = new Set([...P.keys].filter((k) => !P.take.some((d) => d.k === k) || done.some((x) => x.d.k === k)));
  if (to) for (const x of (await env.DB.prepare(`SELECT DISTINCT doc_key FROM intake_docs WHERE intake_id = ?1`).bind(id).all()).results) have.add(x.doc_key);
  const pct = progress(P.tForm, P.out.data, have), left = missing(P.tForm, P.out.data, have);
  const rcic = b.rcic !== undefined ? String(b.rcic || "").slice(0, 40) || null : (to && to.rcic_id) || src.rcic_id || null;
  const copied = JSON.stringify({ at: now, from: src.id, form: P.sForm.name, from_at: stamp(src), answers: P.view.answers, files: done.length, secs: P.out.marks });
  try {
    if (to) {
      const w = await env.DB.prepare(`UPDATE intakes SET data = ?1, progress = ?2, updated = ?3, copied = ?4, rcic_id = ?5 WHERE id = ?6 AND updated = ?7 AND status != 'submitted'`).bind(JSON.stringify(P.out.data), pct, now, copied, rcic, id, to.updated).run();
      if (!(w.meta && w.meta.changes)) { await undo(); return json({ ok: false, error: "The client changed this form just now. Open it again and retry." }, 409); }
    } else await env.DB.prepare(`INSERT INTO intakes (id, user_id, form_key, status, data, progress, created, updated, form_v, copied, rcic_id, opens) VALUES (?1, ?2, ?3, 'draft', ?4, ?5, ?6, ?6, ?7, ?8, ?9, 0)`)
      .bind(id, src.user_id, fk, JSON.stringify(P.out.data), pct, now, FORM_V, copied, rcic).run();
    if (done.length) await env.DB.batch(done.map((x) => env.DB.prepare(`INSERT INTO intake_docs (id, intake_id, doc_key, name, size, type, r2_key, uploaded, copied_from) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`)
      .bind(x.nid, id, x.d.k, x.d.name, x.d.size, x.d._.type, x.key, now, src.id)));
  } catch (e) { await undo(); if (!to) await env.DB.prepare(`DELETE FROM intakes WHERE id = ?1`).bind(id).run().catch(() => {}); throw e; }

  const link = `${h.site}/intake/?o=${id}`; let emailed = false;
  if (b.email) {
    const u = await env.DB.prepare(`SELECT name, email FROM users WHERE id = ?1`).bind(src.user_id).first(), who = applicantName(P.out.data);
    const info = left.filter((x) => !x.startsWith("Document: ")).length, dl = left.filter((x) => x.startsWith("Document: ")).map((x) => x.slice(10));
    if (u && realEmail(u.email)) emailed = await h.send(rcic, u.email, `Your ${P.tForm.name} form: only a few things left`,
      `Hi ${String(u.name || "").split(" ")[0] || "there"},\n\nWe started your ${P.tForm.name} form${who && who !== u.name ? ` (applicant: ${who})` : ""} with the information${done.length ? " and documents" : ""} you gave us for ${P.sForm.name}, so you don't have to enter everything again.\n\nPlease sign in and:\n  1. Check the copied answers and change anything that is different now.\n  2. ${info ? `Answer the ${info} question${info === 1 ? "" : "s"} marked "Still needed".` : "Look over the form: every required question has an answer."}${dl.length ? `\n  3. Upload these documents:\n${dl.map((x) => "       - " + x).join("\n")}` : ""}\n\nOpen your form:\n${link}\n\nIf you don't want your earlier information or documents used for this application, reply to this email and we will remove them.\n\nWorkerPool`);
  }
  return json({ ok: true, id, link, answers: P.view.answers, files: done.length, failed, progress: pct, left: left.length, emailed });
}

// Forms that hold copies of this file's documents (for the "your documents were destroyed" email).
export async function copiesOf(env, id) {
  const r = await env.DB.prepare(`SELECT DISTINCT i.form_key, i.form_v FROM intake_docs d JOIN intakes i ON i.id = d.intake_id WHERE d.copied_from = ?1 AND i.id != ?1`).bind(id).all();
  return r.results.map((x) => (formOf(x) || {}).name).filter(Boolean);
}
