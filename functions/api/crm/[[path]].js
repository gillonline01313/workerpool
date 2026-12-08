// Admin CRM: every person who contacts WorkerPool, matched by phone number (or email), with a dated history of each
// call, email, WhatsApp or query, plus retention, service type, RCIC retention, intake forms sent and internal notes.
// Admin only (x-admin-key). Tables are created automatically.
//
// GET  list?q=&status=&service=     contacts (also pulls in new website candidates who asked for a consultant call)
// GET  lookup?phone=&email=          an existing contact for a number/email being typed
// GET  item?id=                      one contact: details, history, intake forms
// POST capture { phone, name, email, channel, at, detail, service }   punch a query (new person or existing)
// POST update  { id, name, phone, email, location, status, service, pinned }
// POST event   { id, type, channel, at, detail }      type: query | call | email | whatsapp | telegram | meeting | note
// POST event-delete { id, eid }
// POST retain  { id, at, service, fee, detail }      POST unretain { id }
// POST rcic    { id, at, name, firm, licence, detail }
// POST intake  { id, form, email, send }               send an intake form link (a personal link tied to this contact)
// POST task   { id, tid?, kind, title, due, note }      add or edit a task (deadline = due date)
// POST task-done { id, tid, done }   POST task-delete { id, tid }
// POST delete  { id }
//
// Shared logins (wp_cs cookie, page /team-crm/, see functions/_crmshare.js) use the same routes, limited to people whose
// internal notes carry their tag (e.g. NPIS): everything else is invisible to them, they can't delete people, and a
// person they punch is tagged automatically. Their entries are stamped with their name.
// Everything a shared login does is written to crm_share_log (admin → CRM → Shared logins → Activity): return visits,
// each person they open, every change with before → after, and attempts to open or change someone outside their tag.
import { json, readJson, str, isEmail, sendEmail, randomToken } from "../../_lib.js";
import { getShareUser, hasTag, likeOf, logShare } from "../../_crmshare.js";
import { ensureIntake } from "../../_partners.js";
import { FORMS, applicantName, upgradeIntake } from "../../../assets/intake-config.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
function same(a, b) { if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
// Phone numbers are matched on their last 10 digits, so +1 780…, (780) … and 780… are the same person.
export const phoneKey = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 7 ? d.slice(-10) : ""; };
const emailKey = (e) => String(e || "").trim().toLowerCase();
// WhatsApp: a number (matched like a phone, so a WhatsApp number finds the same person as their phone) or a username.
export const waKey = (w) => { const v = String(w || "").trim(); if (!v) return ""; const p = phoneKey(v); if (p && !/[a-z]/i.test(v)) return p; const u = v.toLowerCase().replace(/^@/, "").replace(/\s+/g, ""); return u.length >= 2 ? "u:" + u : ""; };
// Telegram: username without @ or t.me/, lower case.
export const tgKey = (t) => { const u = String(t || "").trim().toLowerCase().replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//, "").replace(/^@/, "").replace(/[^a-z0-9_]/g, ""); return u.length >= 3 ? u : ""; };
const parse = (s) => { try { return upgradeIntake(JSON.parse(s || "{}")); } catch { return {}; } };

export const STATUSES = { new: "New query", "follow-up": "Following up", retained: "Retained", "in-progress": "File in progress", submitted: "Application submitted", done: "Completed", lost: "Not proceeding", cancelled: "Cancelled", refunded: "Refunded" };
export const CHANNELS = ["Phone call", "WhatsApp", "Telegram", "Email", "Text / SMS", "In person", "Website", "Referral", "Other"];
export const SERVICES = ["Visitor visa (TRV)", "Super visa", "Study permit", "Study permit extension", "College / university admission", "Work permit – LMIA", "Work permit – LMIA-exempt",
  "Work permit extension / new employer", "PGWP", "Spousal open work permit", "Bridging open work permit (BOWP)", "Vulnerable worker OWP", "Restoration of status", "Temporary resident permit (TRP)",
  "Visitor record", "PR – Express Entry", "PR – Provincial nominee (PNP)", "PR – RCIP / FCIP", "Spousal / common-law sponsorship", "Parents & grandparents sponsorship", "Humanitarian & compassionate (H&C)",
  "Citizenship", "PR card / PRTD", "LMIA (employer)", "Federal Court judicial review", "Job search / Employer Match", "Other"];
const TYPES = ["query", "call", "email", "whatsapp", "telegram", "meeting", "note"];
export const TASK_KINDS = ["File preparation", "File review", "Document collection", "Submit application", "Follow up", "Call back", "Payment follow-up", "Refund", "Send intake form", "Other"];

let ready = false;
async function ensure(env) {
  if (ready) return;
  await ensureIntake(env);
  for (const q of [
    `CREATE TABLE IF NOT EXISTS crm_contacts (id TEXT PRIMARY KEY, name TEXT, phone TEXT, phone_key TEXT, email TEXT, location TEXT, status TEXT DEFAULT 'new', service TEXT,
      retained_at TEXT, fee TEXT, rcic_name TEXT, rcic_firm TEXT, rcic_licence TEXT, rcic_at TEXT, pinned TEXT, source TEXT, created TEXT, updated TEXT, last_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS crm_contacts_phone ON crm_contacts (phone_key)`,
    `CREATE INDEX IF NOT EXISTS crm_contacts_email ON crm_contacts (email)`,
    `CREATE TABLE IF NOT EXISTS crm_events (id TEXT PRIMARY KEY, contact_id TEXT NOT NULL, type TEXT NOT NULL, channel TEXT, at TEXT NOT NULL, detail TEXT, meta TEXT, ref TEXT, created TEXT)`,
    `CREATE INDEX IF NOT EXISTS crm_events_contact ON crm_events (contact_id, at)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS crm_events_ref ON crm_events (ref)`,
    `CREATE TABLE IF NOT EXISTS crm_tasks (id TEXT PRIMARY KEY, contact_id TEXT NOT NULL, kind TEXT, title TEXT, note TEXT, due TEXT, status TEXT DEFAULT 'open', created TEXT, updated TEXT, done_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS crm_tasks_contact ON crm_tasks (contact_id)`,
    `CREATE INDEX IF NOT EXISTS crm_tasks_open ON crm_tasks (status, due)`,
  ]) await env.DB.prepare(q).run();
  try { await env.DB.prepare(`ALTER TABLE intake_invites ADD COLUMN crm_id TEXT`).run(); } catch {}
  // WhatsApp, Telegram and who referred them
  for (const col of ["whatsapp TEXT", "wa_key TEXT", "telegram TEXT", "tg_key TEXT", "referred_by TEXT"]) { try { await env.DB.prepare(`ALTER TABLE crm_contacts ADD COLUMN ${col}`).run(); } catch {} }
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS crm_contacts_wa ON crm_contacts (wa_key)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS crm_contacts_tg ON crm_contacts (tg_key)`).run();
  ready = true;
}
// A date/time typed in the admin (datetime-local, browser's local time) arrives as ISO already; anything else → now.
const atOf = (v) => { const t = Date.parse(v || ""); return isNaN(t) ? nowIso() : new Date(Math.min(t, Date.now() + 864e5)).toISOString(); };

// Same person if any of phone, WhatsApp, Telegram or email matches (a phone number also matches a WhatsApp number).
async function findContact(env, { phone, email, whatsapp, telegram } = {}, exceptId = "") {
  const first = (sql, v) => env.DB.prepare(`SELECT * FROM crm_contacts WHERE (${sql}) AND id != ?2 ORDER BY created LIMIT 1`).bind(v, exceptId).first();
  const pk = phoneKey(phone), wk = waKey(whatsapp), tk = tgKey(telegram), ek = emailKey(email);
  for (const k of [pk, wk && !wk.startsWith("u:") ? wk : ""]) if (k) { const c = await first("phone_key = ?1 OR wa_key = ?1", k); if (c) return c; }
  if (wk.startsWith("u:")) { const c = await first("wa_key = ?1", wk); if (c) return c; }
  if (tk) { const c = await first("tg_key = ?1", tk); if (c) return c; }
  if (ek) { const c = await first("email = ?1", ek); if (c) return c; }
  return null;
}
async function addEvent(env, contactId, { type, channel, at, detail, meta, ref }) {
  if (env._by) meta = { ...(meta || {}), by: env._by };   // made by a shared login
  const e = { id: uid(), contact_id: contactId, type, channel: channel || null, at: at || nowIso(), detail: detail || null, meta: meta ? JSON.stringify(meta) : null, ref: ref || null, created: nowIso() };
  await env.DB.prepare(`INSERT OR IGNORE INTO crm_events (id, contact_id, type, channel, at, detail, meta, ref, created) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)`)
    .bind(e.id, e.contact_id, e.type, e.channel, e.at, e.detail, e.meta, e.ref, e.created).run();
  // "Last contact" counts only real contact with the person, not notes, status changes or forms
  const talk = ["query", "call", "email", "whatsapp", "telegram", "meeting"].includes(type) ? 1 : 0;
  await env.DB.prepare(`UPDATE crm_contacts SET updated = ?1, last_at = CASE WHEN ?3 = 1 AND (last_at IS NULL OR last_at < ?2) THEN ?2 ELSE last_at END WHERE id = ?4`)
    .bind(nowIso(), e.at, talk, contactId).run();
  return e;
}
// New person or the same person again: fills in anything we didn't have (name, email, phone) without overwriting.
async function upsert(env, { phone, name, email, whatsapp, telegram, referred_by, location, service, source }) {
  let c = await findContact(env, { phone, email, whatsapp, telegram });
  const now = nowIso();
  if (c) {
    const fill = { name: c.name || name || null, email: c.email || emailKey(email) || null, phone: c.phone || phone || null, phone_key: c.phone_key || phoneKey(phone) || null,
      whatsapp: c.whatsapp || whatsapp || null, wa_key: c.wa_key || waKey(whatsapp) || null, telegram: c.telegram || (tgKey(telegram) ? "@" + tgKey(telegram) : null), tg_key: c.tg_key || tgKey(telegram) || null,
      referred_by: c.referred_by || referred_by || null, location: c.location || location || null, service: c.service || service || null };
    await env.DB.prepare(`UPDATE crm_contacts SET name = ?1, email = ?2, phone = ?3, phone_key = ?4, location = ?5, service = ?6, updated = ?7, whatsapp = ?9, wa_key = ?10, telegram = ?11, tg_key = ?12, referred_by = ?13 WHERE id = ?8`)
      .bind(fill.name, fill.email, fill.phone, fill.phone_key, fill.location, fill.service, now, c.id, fill.whatsapp, fill.wa_key, fill.telegram, fill.tg_key, fill.referred_by).run();
    return { contact: { ...c, ...fill }, created: false };
  }
  c = { id: uid(), name: name || null, phone: phone || null, phone_key: phoneKey(phone) || null, email: emailKey(email) || null, whatsapp: whatsapp || null, wa_key: waKey(whatsapp) || null,
    telegram: tgKey(telegram) ? "@" + tgKey(telegram) : null, tg_key: tgKey(telegram) || null, referred_by: referred_by || null, location: location || null, service: service || null, source: source || null };
  await env.DB.prepare(`INSERT INTO crm_contacts (id, name, phone, phone_key, email, location, status, service, source, created, updated, whatsapp, wa_key, telegram, tg_key, referred_by)
      VALUES (?1,?2,?3,?4,?5,?6,'new',?7,?8,?9,?9,?10,?11,?12,?13,?14)`)
    .bind(c.id, c.name, c.phone, c.phone_key, c.email, c.location, c.service, c.source, now, c.whatsapp, c.wa_key, c.telegram, c.tg_key, c.referred_by).run();
  return { contact: c, created: true };
}

// Website candidates who asked for a consultant call become CRM queries automatically (once each).
async function syncWebsite(env) {
  let rows = [];
  try {
    rows = (await env.DB.prepare(`SELECT s.id, s.created, s.name, s.email, s.phone, s.location, s.country, s.province, s.profile, s.wants_match FROM submissions s
      WHERE s.wants_imm = 1 AND NOT EXISTS (SELECT 1 FROM crm_events e WHERE e.ref = 'sub:' || s.id) ORDER BY s.created LIMIT 200`).all()).results;
  } catch { return 0; }
  for (const s of rows) {
    let p = {}; try { p = JSON.parse(s.profile || "{}"); } catch {}
    const where = [p.city, s.location === "outside" ? s.country : s.province].filter(Boolean).join(", ");
    const { contact } = await upsert(env, { phone: s.phone, name: s.name, email: s.email, location: where, source: "Website" });
    await addEvent(env, contact.id, { type: "query", channel: "Website", at: s.created, ref: "sub:" + s.id,
      detail: `Filled the WorkerPool profile and asked for a call back from a consultant${s.wants_match ? " (also wants Employer Match)" : ""}.${where ? ` Location: ${where}.` : ""}${p.status ? ` Status: ${p.status}.` : ""}` });
  }
  return rows.length;
}

// Ids of the people a tag covers: the tag in their pinned notes or in any internal note (whole word, any case).
async function scopeIds(env, tag, id) {
  const one = id ? " AND id = ?2" : "", oneE = id ? " AND contact_id = ?2" : "", like = likeOf(tag), args = id ? [like, id] : [like];
  const a = (await env.DB.prepare(`SELECT id, pinned AS t FROM crm_contacts WHERE pinned LIKE ?1 ESCAPE '\\'${one}`).bind(...args).all()).results;
  const b = (await env.DB.prepare(`SELECT contact_id AS id, detail AS t FROM crm_events WHERE type = 'note' AND detail LIKE ?1 ESCAPE '\\'${oneE}`).bind(...args).all()).results;
  return new Set([...a, ...b].filter((r) => hasTag(r.t, tag)).map((r) => r.id));
}
const inScope = async (env, tag, id) => !!id && (await scopeIds(env, tag, id)).has(id);

export async function onRequest(ctx) {
  const { request, params } = ctx;
  let env = ctx.env;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  let share = null;
  if (!isAdmin(request, env)) {
    share = await getShareUser(request, env);
    if (!share) return json({ ok: false, error: "Please sign in again.", auth: true }, 401);
    env = Object.assign(Object.create(env), { _by: share.name });   // per request: stamps their entries with their name
  }
  await ensure(env);
  const route = (params.path || []).join("/"), m = request.method, url = new URL(request.url), q = (k) => url.searchParams.get(k) || "";
  try {
    if (share) { const r = await shared(env, share, route, m, q, request); if (r) return r; }
    if (!share) return await main(env, route, m, q, request);
    const before = await snapshot(env, route, m, request);
    const res = await main(env, route, m, q, request);
    await logActivity(env, share, route, m, q, request, before, res);
    return res;
  } catch (e) {
    console.error("crm", route, e);
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

async function main(env, route, m, q, request) {
  if (route === "list" && m === "GET") return await list(env, q);
  if (route === "count" && m === "GET") {   // for the CRM tab button: tasks overdue or due today (by the admin's own date)
    const d = /^\d{4}-\d{2}-\d{2}$/.test(q("today")) ? q("today") : nowIso().slice(0, 10);
    const r = await env.DB.prepare(`SELECT SUM(CASE WHEN due < ?1 THEN 1 ELSE 0 END) AS over, SUM(CASE WHEN due = ?1 THEN 1 ELSE 0 END) AS today FROM crm_tasks WHERE status = 'open'`).bind(d).first();
    return json({ ok: true, over: (r && r.over) || 0, today: (r && r.today) || 0 });
  }
  if (route === "lookup" && m === "GET") {
    const c = await findContact(env, { phone: q("phone"), email: q("email"), whatsapp: q("whatsapp"), telegram: q("telegram") });
    if (!c) return json({ ok: true, contact: null });
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM crm_events WHERE contact_id = ?1 AND type IN ('query','call','email','whatsapp','telegram','meeting')`).bind(c.id).first();
    return json({ ok: true, contact: { id: c.id, name: c.name, phone: c.phone, email: c.email, status: c.status, service: c.service, last_at: c.last_at, contacts: n ? n.n : 0, rcic_name: c.rcic_name, whatsapp: c.whatsapp, telegram: c.telegram } });
  }
  if (route === "item" && m === "GET") return await item(env, q("id"));
  if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const b = await readJson(request, 40000) || {};
  if (route === "capture") return await capture(env, b);
  const c = await env.DB.prepare(`SELECT * FROM crm_contacts WHERE id = ?1`).bind(str(b.id, 60)).first();
  if (!c) return json({ ok: false, error: "Contact not found." }, 404);
  if (route === "update") return await update(env, c, b);
  if (route === "event") {
    const type = TYPES.includes(b.type) ? b.type : "query", detail = str(b.detail, 8000);
    if (!detail && type === "note") return json({ ok: false, error: "Write the note first." }, 400);
    const e = await addEvent(env, c.id, { type, channel: type === "note" ? null : str(b.channel, 40) || null, at: atOf(b.at), detail });
    if (type !== "note" && ["lost", "cancelled", "refunded"].includes(c.status)) await env.DB.prepare(`UPDATE crm_contacts SET status = 'follow-up' WHERE id = ?1`).bind(c.id).run();
    return json({ ok: true, event: e });
  }
  if (route === "event-delete") {
    await env.DB.prepare(`DELETE FROM crm_events WHERE id = ?1 AND contact_id = ?2`).bind(str(b.eid, 60), c.id).run();
    const l = await env.DB.prepare(`SELECT MAX(at) AS at FROM crm_events WHERE contact_id = ?1 AND type IN ('query','call','email','whatsapp','telegram','meeting')`).bind(c.id).first();
    await env.DB.prepare(`UPDATE crm_contacts SET last_at = ?1, updated = ?2 WHERE id = ?3`).bind(l && l.at, nowIso(), c.id).run();
    return json({ ok: true });
  }
  if (route === "retain") {
    const at = atOf(b.at), service = str(b.service, 120) || c.service, fee = str(b.fee, 60) || null;
    await env.DB.prepare(`UPDATE crm_contacts SET status = CASE WHEN status IN ('in-progress','submitted','done') THEN status ELSE 'retained' END, retained_at = ?1, service = ?2, fee = ?3, updated = ?4 WHERE id = ?5`)
      .bind(at, service, fee, nowIso(), c.id).run();
    await addEvent(env, c.id, { type: "retained", at, detail: [`Retained WorkerPool${service ? ` for ${service}` : ""}${fee ? ` · fee ${fee}` : ""}.`, str(b.detail, 4000)].filter(Boolean).join("\n"), meta: { service, fee } });
    return json({ ok: true });
  }
  if (route === "unretain") {
    await env.DB.prepare(`UPDATE crm_contacts SET status = 'follow-up', retained_at = NULL, fee = NULL, updated = ?1 WHERE id = ?2`).bind(nowIso(), c.id).run();
    await addEvent(env, c.id, { type: "status", at: nowIso(), detail: "Retention removed." });
    return json({ ok: true });
  }
  if (route === "rcic") {
    const name = str(b.name, 120), firm = str(b.firm, 160), lic = str(b.licence, 40), at = atOf(b.at);
    if (!name && !firm) return json({ ok: false, error: "Enter the RCIC's name or firm." }, 400);
    await env.DB.prepare(`UPDATE crm_contacts SET rcic_name = ?1, rcic_firm = ?2, rcic_licence = ?3, rcic_at = ?4, updated = ?5 WHERE id = ?6`).bind(name || null, firm || null, lic || null, at, nowIso(), c.id).run();
    await addEvent(env, c.id, { type: "rcic", at, detail: [`Retained RCIC: ${[name, firm].filter(Boolean).join(" – ")}${lic ? ` (licence ${lic})` : ""}.`, str(b.detail, 4000)].filter(Boolean).join("\n"), meta: { name, firm, licence: lic } });
    return json({ ok: true });
  }
  if (route === "intake") return await sendIntake(env, c, b);
  if (route === "task") {
    const kind = TASK_KINDS.includes(b.kind) ? b.kind : "Other", title = str(b.title, 300), note = str(b.note, 4000) || null;
    const due = /^\d{4}-\d{2}-\d{2}$/.test(b.due || "") ? b.due : null;   // a calendar date (deadline), no time
    if (!due) return json({ ok: false, error: "Pick a deadline." }, 400);
    const now = nowIso(), label = title || kind;
    if (b.tid) {
      const t = await env.DB.prepare(`SELECT * FROM crm_tasks WHERE id = ?1 AND contact_id = ?2`).bind(str(b.tid, 60), c.id).first();
      if (!t) return json({ ok: false, error: "Task not found." }, 404);
      await env.DB.prepare(`UPDATE crm_tasks SET kind = ?1, title = ?2, note = ?3, due = ?4, updated = ?5 WHERE id = ?6`).bind(kind, title || null, note, due, now, t.id).run();
      if (t.due !== due) await addEvent(env, c.id, { type: "task", at: now, detail: `Task deadline moved: ${label} · ${t.due} → ${due}` });
      return json({ ok: true, id: t.id });
    }
    const id = uid();
    await env.DB.prepare(`INSERT INTO crm_tasks (id, contact_id, kind, title, note, due, status, created, updated) VALUES (?1,?2,?3,?4,?5,?6,'open',?7,?7)`).bind(id, c.id, kind, title || null, note, due, now).run();
    await addEvent(env, c.id, { type: "task", at: now, detail: `Task added: ${kind}${title ? ` – ${title}` : ""} · due ${due}${note ? `\n${note}` : ""}` });
    return json({ ok: true, id });
  }
  if (route === "task-done" || route === "task-delete") {
    const t = await env.DB.prepare(`SELECT * FROM crm_tasks WHERE id = ?1 AND contact_id = ?2`).bind(str(b.tid, 60), c.id).first();
    if (!t) return json({ ok: false, error: "Task not found." }, 404);
    const now = nowIso(), label = `${t.kind}${t.title ? ` – ${t.title}` : ""}`;
    if (route === "task-delete") { await env.DB.prepare(`DELETE FROM crm_tasks WHERE id = ?1`).bind(t.id).run(); await addEvent(env, c.id, { type: "task", at: now, detail: `Task removed: ${label}` }); return json({ ok: true }); }
    const done = b.done !== false;
    await env.DB.prepare(`UPDATE crm_tasks SET status = ?1, done_at = ?2, updated = ?3 WHERE id = ?4`).bind(done ? "done" : "open", done ? now : null, now, t.id).run();
    await addEvent(env, c.id, { type: "task", at: now, detail: done ? `Task done: ${label}${t.due < now.slice(0, 10) ? ` (was due ${t.due})` : ""}` : `Task reopened: ${label}` });
    return json({ ok: true });
  }
  if (route === "delete") {
    await env.DB.batch([env.DB.prepare(`DELETE FROM crm_tasks WHERE contact_id = ?1`).bind(c.id), env.DB.prepare(`DELETE FROM crm_events WHERE contact_id = ?1`).bind(c.id), env.DB.prepare(`DELETE FROM crm_contacts WHERE id = ?1`).bind(c.id)]);
    return json({ ok: true });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

// A shared login's requests: checks the person is theirs before handing over to the normal route. Returns a response
// to stop there, or null to carry on with the normal handler.
async function shared(env, u, route, m, q, request) {
  const tag = u.tag;
  const deny = async (detail, id) => { const c = id ? await env.DB.prepare(`SELECT name FROM crm_contacts WHERE id = ?1`).bind(id).first() : null;
    await logShare(env, request, u.id, { action: "denied", contact_id: c ? id : null, contact_name: c && c.name, detail }); };
  const no = async (what, id) => { if (what) await deny(what, id); return json({ ok: false, error: "Contact not found." }, 404); };
  if (route === "list" && m === "GET") return await list(env, q, tag);
  if (route === "count" && m === "GET") {
    const ids = [...await scopeIds(env, tag)], d = /^\d{4}-\d{2}-\d{2}$/.test(q("today")) ? q("today") : nowIso().slice(0, 10);
    const open = ids.length ? (await env.DB.prepare(`SELECT due, contact_id FROM crm_tasks WHERE status = 'open'`).all()).results.filter((t) => ids.includes(t.contact_id)) : [];
    return json({ ok: true, over: open.filter((t) => t.due < d).length, today: open.filter((t) => t.due === d).length });
  }
  if (route === "lookup" && m === "GET") {
    const c = await findContact(env, { phone: q("phone"), email: q("email"), whatsapp: q("whatsapp"), telegram: q("telegram") });
    if (c && !(await inScope(env, tag, c.id))) return json({ ok: true, contact: null, elsewhere: true });
    return null;
  }
  if (route === "item" && m === "GET") return (await inScope(env, tag, q("id"))) ? null : no(q("id") ? `Tried to open a person outside "${tag}"` : "", q("id"));
  if (route === "me" && m === "GET") {   // the page opened while still signed in (cookie): counts as a visit, once per 30 minutes
    await logShare(env, request, u.id, { action: "visit", detail: "Opened the shared CRM (still signed in)", dedupeMin: 30, dedupeActions: ["visit", "login"] });
    return json({ ok: true, me: { name: u.name, username: u.username, tag } });
  }
  if (m !== "POST") return no();
  const b = await readJson(request.clone(), 40000) || {};
  if (route === "capture") {
    const hit = await findContact(env, { phone: str(b.phone, 40), email: str(b.email, 160), whatsapp: str(b.whatsapp, 60), telegram: str(b.telegram, 80) });
    if (hit && !(await inScope(env, tag, hit.id))) { await deny(`Tried to punch someone who is in the main CRM but not tagged "${tag}" (${[b.name, b.phone, b.email].filter(Boolean).join(", ")})`, hit.id); return json({ ok: false, error: `This person is already in the main WorkerPool CRM. Ask the admin to add "${tag}" to their internal notes so you can see them.` }, 409); }
    const res = await capture(env, b), out = await res.clone().json().catch(() => ({}));
    if (out.ok && out.created) await env.DB.prepare(`UPDATE crm_contacts SET pinned = ?1 WHERE id = ?2`).bind(tag, out.id).run();   // theirs from the start
    if (out.ok) await logActivity(env, u, route, m, q, request, { b, contact: null, event: null, task: null }, res);
    return res;
  }
  const id = str(b.id, 60);
  if (route === "delete") { await deny("Tried to delete this person (not allowed)", (await inScope(env, tag, id)) ? id : null); return json({ ok: false, error: "Only the WorkerPool admin can delete a person." }, 403); }
  if (!(await inScope(env, tag, id))) return no(`Tried to change a person outside "${tag}" (${route})`, id);
  // Don't let them take the tag off the last place it is, or the person would drop out of their view.
  const keep = json({ ok: false, error: `Keep "${tag}" in the pinned notes or in an internal note, or this person leaves your shared CRM. Ask the admin if they should be removed.` }, 400);
  if (route === "update" && b.pinned !== undefined && !hasTag(b.pinned, tag)) {
    const notes = (await env.DB.prepare(`SELECT detail FROM crm_events WHERE contact_id = ?1 AND type = 'note'`).bind(id).all()).results;
    if (!notes.some((n) => hasTag(n.detail, tag))) { await deny(`Tried to remove "${tag}" from the pinned notes (refused)`, id); return keep; }
  }
  if (route === "event-delete") {
    const ev = await env.DB.prepare(`SELECT type, detail FROM crm_events WHERE id = ?1 AND contact_id = ?2`).bind(str(b.eid, 60), id).first();
    if (ev && ev.type === "note" && hasTag(ev.detail, tag)) {
      const c = await env.DB.prepare(`SELECT pinned FROM crm_contacts WHERE id = ?1`).bind(id).first();
      const others = (await env.DB.prepare(`SELECT detail FROM crm_events WHERE contact_id = ?1 AND type = 'note' AND id != ?2`).bind(id, str(b.eid, 60)).all()).results;
      if (!hasTag(c && c.pinned, tag) && !others.some((n) => hasTag(n.detail, tag))) { await deny(`Tried to delete the last internal note carrying "${tag}" (refused)`, id); return keep; }
    }
  }
  return null;
}

// Every contact (query, call, email, WhatsApp, Telegram, meeting) as "time|type" pairs, plus the first one, so the list can be
// filtered by date of first contact, latest contact, or any contact on a given day.
const CONTACT_DATES = `(SELECT MIN(e.at) FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting')) AS first_contact,
      (SELECT MAX(e.at) FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting')) AS latest_contact,
      (SELECT group_concat(e.at || '|' || e.type, ';') FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting')) AS contact_log`;
async function list(env, q, tag) {
  if (tag) return await listShared(env, tag);
  const synced = await syncWebsite(env);
  const r = await env.DB.prepare(`SELECT c.*, (SELECT COUNT(*) FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting')) AS touches,
      (SELECT e.channel FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting') ORDER BY e.at DESC LIMIT 1) AS last_channel,
      (SELECT COUNT(*) FROM intake_invites v WHERE v.crm_id = c.id) AS intakes_sent,
      (SELECT COUNT(*) FROM crm_tasks t WHERE t.contact_id = c.id AND t.status = 'open') AS tasks_open,
      (SELECT MIN(t.due) FROM crm_tasks t WHERE t.contact_id = c.id AND t.status = 'open') AS next_due,
      ${CONTACT_DATES}
    FROM crm_contacts c ORDER BY COALESCE(c.last_at, c.created) DESC LIMIT 5000`).all();
  const used = await env.DB.prepare(`SELECT DISTINCT service FROM crm_contacts WHERE service IS NOT NULL AND service != ''`).all();
  const refs = await env.DB.prepare(`SELECT referred_by AS r, COUNT(*) AS n FROM crm_contacts WHERE referred_by IS NOT NULL AND referred_by != '' GROUP BY LOWER(referred_by) ORDER BY n DESC LIMIT 200`).all();
  const rc = await env.DB.prepare(`SELECT rcic_name AS name, rcic_firm AS firm, rcic_licence AS licence, MAX(rcic_at) AS at FROM crm_contacts WHERE rcic_name IS NOT NULL OR rcic_firm IS NOT NULL GROUP BY LOWER(COALESCE(rcic_name,'')), LOWER(COALESCE(rcic_firm,'')) ORDER BY at DESC LIMIT 100`).all();
  let firms = []; try { firms = (await env.DB.prepare(`SELECT contact AS name, firm, licence FROM partners WHERE status = 'active' ORDER BY firm LIMIT 200`).all()).results; } catch {}
  const tasks = (await env.DB.prepare(`SELECT t.*, c.name, c.phone, c.service, c.status AS c_status FROM crm_tasks t JOIN crm_contacts c ON c.id = t.contact_id
    WHERE t.status = 'open' ORDER BY t.due, t.created LIMIT 2000`).all()).results;
  return json({ ok: true, synced, rows: r.results, tasks, task_kinds: TASK_KINDS, statuses: STATUSES, channels: CHANNELS,
    services: [...new Set([...SERVICES, ...used.results.map((x) => x.service)])], rcics: [...rc.results, ...firms], referrers: refs.results.map((x) => x.r) });
}

// The list for a shared login: only their people, and pick-lists (RCICs, referrers, services) built from those people only.
async function listShared(env, tag) {
  const ids = await scopeIds(env, tag);
  const rows = (await env.DB.prepare(`SELECT c.*, (SELECT COUNT(*) FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting')) AS touches,
      (SELECT e.channel FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting') ORDER BY e.at DESC LIMIT 1) AS last_channel,
      (SELECT COUNT(*) FROM intake_invites v WHERE v.crm_id = c.id) AS intakes_sent,
      (SELECT COUNT(*) FROM crm_tasks t WHERE t.contact_id = c.id AND t.status = 'open') AS tasks_open,
      (SELECT MIN(t.due) FROM crm_tasks t WHERE t.contact_id = c.id AND t.status = 'open') AS next_due,
      ${CONTACT_DATES}
    FROM crm_contacts c ORDER BY COALESCE(c.last_at, c.created) DESC LIMIT 5000`).all()).results.filter((r) => ids.has(r.id));
  const tasks = (await env.DB.prepare(`SELECT t.*, c.name, c.phone, c.service, c.status AS c_status FROM crm_tasks t JOIN crm_contacts c ON c.id = t.contact_id
    WHERE t.status = 'open' ORDER BY t.due, t.created LIMIT 5000`).all()).results.filter((t) => ids.has(t.contact_id));
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  const rcics = []; const seen = new Set();
  for (const r of rows) { if (!r.rcic_name && !r.rcic_firm) continue; const k = (r.rcic_name || "").toLowerCase() + "|" + (r.rcic_firm || "").toLowerCase(); if (seen.has(k)) continue; seen.add(k); rcics.push({ name: r.rcic_name, firm: r.rcic_firm, licence: r.rcic_licence, at: r.rcic_at }); }
  return json({ ok: true, synced: 0, rows, tasks, task_kinds: TASK_KINDS, statuses: STATUSES, channels: CHANNELS, tag,
    services: uniq([...SERVICES, ...rows.map((x) => x.service)]), rcics, referrers: uniq(rows.map((x) => x.referred_by)) });
}

async function capture(env, b) {
  const phone = str(b.phone, 40), email = str(b.email, 160), name = str(b.name, 120), detail = str(b.detail, 8000);
  const whatsapp = str(b.whatsapp, 60), telegram = str(b.telegram, 80), referred_by = str(b.referred_by, 160) || null;
  if (phone && !phoneKey(phone)) return json({ ok: false, error: "That phone number looks too short." }, 400);
  if (telegram && !tgKey(telegram)) return json({ ok: false, error: "That Telegram username doesn't look right." }, 400);
  if (!phoneKey(phone) && !isEmail(emailKey(email)) && !waKey(whatsapp) && !tgKey(telegram)) return json({ ok: false, error: "Add at least one way to reach them: phone, WhatsApp, Telegram or email." }, 400);
  if (email && !isEmail(emailKey(email))) return json({ ok: false, error: "That email doesn't look right." }, 400);
  if (!detail) return json({ ok: false, error: "Write what they asked about." }, 400);
  const service = str(b.service, 120) || null;
  const { contact, created } = await upsert(env, { phone, name, email, whatsapp, telegram, referred_by, location: str(b.location, 120), service, source: str(b.channel, 40) });
  if (!created && service && !contact.service) await env.DB.prepare(`UPDATE crm_contacts SET service = ?1 WHERE id = ?2`).bind(service, contact.id).run();
  if (!created && ["lost", "cancelled", "refunded"].includes(contact.status)) await env.DB.prepare(`UPDATE crm_contacts SET status = 'follow-up' WHERE id = ?1`).bind(contact.id).run();
  await addEvent(env, contact.id, { type: "query", channel: str(b.channel, 40) || null, at: atOf(b.at), detail: service && !created && service !== contact.service ? `${detail}\n(Asked about: ${service})` : detail });
  return json({ ok: true, id: contact.id, created });
}

async function update(env, c, b) {
  const f = {
    name: b.name !== undefined ? str(b.name, 120) || null : c.name,
    phone: b.phone !== undefined ? str(b.phone, 40) || null : c.phone,
    email: b.email !== undefined ? emailKey(str(b.email, 160)) || null : c.email,
    whatsapp: b.whatsapp !== undefined ? str(b.whatsapp, 60) || null : c.whatsapp,
    telegram: b.telegram !== undefined ? (tgKey(b.telegram) ? "@" + tgKey(b.telegram) : null) : c.telegram,
    referred_by: b.referred_by !== undefined ? str(b.referred_by, 160) || null : c.referred_by,
    location: b.location !== undefined ? str(b.location, 120) || null : c.location,
    status: STATUSES[b.status] ? b.status : c.status,
    service: b.service !== undefined ? str(b.service, 120) || null : c.service,
    pinned: b.pinned !== undefined ? str(b.pinned, 8000) || null : c.pinned,
  };
  if (f.email && !isEmail(f.email)) return json({ ok: false, error: "That email doesn't look right." }, 400);
  if (b.telegram && !f.telegram) return json({ ok: false, error: "That Telegram username doesn't look right." }, 400);
  const pk = phoneKey(f.phone), wk = waKey(f.whatsapp), tk = tgKey(f.telegram);
  if (f.phone && !pk) return json({ ok: false, error: "That phone number looks too short." }, 400);
  const other = await findContact(env, { phone: f.phone, whatsapp: f.whatsapp, telegram: f.telegram, email: f.email }, c.id);
  if (other) return json({ ok: false, error: `That phone, WhatsApp, Telegram or email already belongs to ${other.name || "another contact"}.` }, 409);
  await env.DB.prepare(`UPDATE crm_contacts SET name = ?1, phone = ?2, phone_key = ?3, email = ?4, location = ?5, status = ?6, service = ?7, pinned = ?8, updated = ?9,
      whatsapp = ?11, wa_key = ?12, telegram = ?13, tg_key = ?14, referred_by = ?15 WHERE id = ?10`)
    .bind(f.name, f.phone, pk || null, f.email, f.location, f.status, f.service, f.pinned, nowIso(), c.id, f.whatsapp, wk || null, f.telegram, tk || null, f.referred_by).run();
  if (f.status !== c.status) await addEvent(env, c.id, { type: "status", at: nowIso(), detail: `Status: ${STATUSES[c.status] || c.status || "–"} → ${STATUSES[f.status]}` });
  if ((f.service || "") !== (c.service || "")) await addEvent(env, c.id, { type: "status", at: nowIso(), detail: `Service type: ${c.service || "–"} → ${f.service || "–"}` });
  return json({ ok: true });
}

async function item(env, id) {
  const c = await env.DB.prepare(`SELECT * FROM crm_contacts WHERE id = ?1`).bind(id).first();
  if (!c) return json({ ok: false, error: "Contact not found." }, 404);
  const ev = (await env.DB.prepare(`SELECT * FROM crm_events WHERE contact_id = ?1 ORDER BY at DESC, created DESC LIMIT 1000`).bind(c.id).all()).results
    .map((e) => ({ ...e, meta: e.meta ? JSON.parse(e.meta) : null }));
  const invites = (await env.DB.prepare(`SELECT code, form_key, label, email, created, opens, last_open, archived FROM intake_invites WHERE crm_id = ?1 ORDER BY created DESC`).bind(c.id).all()).results;
  // Intake forms: started from a link sent here, or filled by an account with this contact's email.
  const codes = invites.map((v) => v.code), ph = codes.map((_, i) => `?${i + 2}`).join(",");
  const forms = (await env.DB.prepare(`SELECT i.id, i.form_key, i.status, i.progress, i.partial, i.created, i.updated, i.submitted, i.resubmitted, i.admin_status, i.invite_code, i.data
      FROM intakes i JOIN users u ON u.id = i.user_id WHERE (?1 != '' AND LOWER(u.email) = ?1)${codes.length ? ` OR i.invite_code IN (${ph})` : ""} ORDER BY i.created DESC LIMIT 50`)
    .bind(c.email || "", ...codes).all()).results.map((x) => { const d = parse(x.data); delete x.data; return { ...x, name: applicantName(d), form: (FORMS[x.form_key] || {}).name || x.form_key }; });
  const tasks = (await env.DB.prepare(`SELECT * FROM crm_tasks WHERE contact_id = ?1 ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, due, created`).bind(c.id).all()).results;
  return json({ ok: true, contact: c, events: ev, invites, forms, tasks, task_kinds: TASK_KINDS, link: site(env) });
}

async function sendIntake(env, c, b) {
  const fk = str(b.form, 40);
  if (!FORMS[fk]) return json({ ok: false, error: "Pick a form that's ready." }, 400);
  const email = emailKey(str(b.email, 160) || c.email || "");
  if (email && !isEmail(email)) return json({ ok: false, error: "That email doesn't look right." }, 400);
  const code = randomToken().slice(0, 12), now = nowIso(), link = `${site(env)}/intake/?i=${code}`;
  await env.DB.prepare(`INSERT INTO intake_invites (code, form_key, label, email, note, created, crm_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
    .bind(code, fk, c.name || null, email || null, "Sent from CRM", now, c.id).run();
  let emailed = false;
  if (b.send && email) {
    const first = String(c.name || "").split(/\s+/)[0] || "there";
    emailed = await sendEmail(env, email, `Your ${FORMS[fk].name} form`,
      `Hi ${first},\n\nPlease use this secure link to fill in your information and upload your documents for: ${FORMS[fk].name}.\n\n${link}\n\nCreate an account (or sign in), then fill the form. Your answers save as you go, so you can come back to it any time before you submit.\n\nIf you have questions, reply to this email.\n\nWorkerPool`);
  }
  if (email && !c.email) await env.DB.prepare(`UPDATE crm_contacts SET email = ?1 WHERE id = ?2`).bind(email, c.id).run();
  await addEvent(env, c.id, { type: "intake", at: now, detail: `Intake form sent: ${FORMS[fk].name}${emailed ? ` (emailed to ${email})` : " (link copied to send)"}`, meta: { code, form: fk, link } });
  if (["new", "follow-up"].includes(c.status) && b.mark !== false) await env.DB.prepare(`UPDATE crm_contacts SET status = CASE WHEN retained_at IS NOT NULL THEN 'in-progress' ELSE status END WHERE id = ?1`).bind(c.id).run();
  return json({ ok: true, link, emailed, code });
}

// ---------- shared-login activity (see functions/_crmshare.js) ----------
const cut = (t, n = 300) => { t = String(t ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const FIELD_LABEL = { name: "Name", phone: "Phone", email: "Email", whatsapp: "WhatsApp", telegram: "Telegram", referred_by: "Referred by", location: "Location", status: "Status", service: "Service type", pinned: "Pinned notes" };
const EV_LABEL = { query: "query", call: "call", email: "email", whatsapp: "WhatsApp", telegram: "Telegram", meeting: "meeting", note: "internal note" };
// What the record looked like before a shared login's change, so the log can show before → after.
async function snapshot(env, route, m, request) {
  if (m !== "POST") return null;
  const b = await readJson(request.clone(), 40000) || {}, id = str(b.id, 60);
  const contact = id ? await env.DB.prepare(`SELECT * FROM crm_contacts WHERE id = ?1`).bind(id).first() : null;
  const event = route === "event-delete" ? await env.DB.prepare(`SELECT type, channel, at, detail FROM crm_events WHERE id = ?1 AND contact_id = ?2`).bind(str(b.eid, 60), id).first() : null;
  const task = b.tid ? await env.DB.prepare(`SELECT * FROM crm_tasks WHERE id = ?1 AND contact_id = ?2`).bind(str(b.tid, 60), id).first() : null;
  return { b, contact, event, task };
}
async function logActivity(env, u, route, m, q, request, before, res) {
  try {
    if (!res || !res.ok) return;
    if (route === "item" && m === "GET") {   // opened a person: once per 10 minutes per person (the page re-opens it after every save)
      const c = await env.DB.prepare(`SELECT name FROM crm_contacts WHERE id = ?1`).bind(q("id")).first();
      return await logShare(env, request, u.id, { action: "view", contact_id: q("id"), contact_name: c && c.name, detail: "Opened this person (details, history, tasks, intake forms)", dedupeMin: 10 });
    }
    if (m !== "POST" || !before) return;
    const { b, contact: c0, event: e0, task: t0 } = before, out = await res.clone().json().catch(() => ({}));
    const id = c0 ? c0.id : out.id, c1 = id ? await env.DB.prepare(`SELECT * FROM crm_contacts WHERE id = ?1`).bind(id).first() : null;
    const name = (c1 && c1.name) || (c0 && c0.name) || null;
    let d = "";
    if (route === "capture") d = out.created ? `Added a new person${b.name ? ` (${cut(b.name, 80)})` : ""} with a query${b.channel ? ` by ${b.channel}` : ""}: ${cut(b.detail)}` : `Punched a new query${b.channel ? ` by ${b.channel}` : ""}: ${cut(b.detail)}`;
    else if (route === "update") {
      const lines = [];
      for (const k of Object.keys(FIELD_LABEL)) {
        const a = (c0 && c0[k]) || "", z = (c1 && c1[k]) || "";
        if (a === z) continue;
        const show = (v) => v ? (k === "status" ? STATUSES[v] || v : cut(v, k === "pinned" ? 400 : 120)) : "(empty)";
        lines.push(`${FIELD_LABEL[k]}: ${show(a)} → ${show(z)}`);
      }
      if (!lines.length) return;   // saved without changing anything
      d = "Edited details\n" + lines.join("\n");
    }
    else if (route === "event") d = `Added ${EV_LABEL[b.type] || "entry"}${b.type !== "note" && b.channel ? ` (${b.channel})` : ""}: ${cut(b.detail, 600)}`;
    else if (route === "event-delete") d = e0 ? `Deleted a history entry (${EV_LABEL[e0.type] || e0.type}, ${String(e0.at || "").slice(0, 10)}): ${cut(e0.detail, 600)}` : "Deleted a history entry";
    else if (route === "retain") d = `Marked retained${b.service ? ` for ${b.service}` : ""}${b.fee ? ` · fee ${b.fee}` : ""}${b.detail ? `: ${cut(b.detail)}` : ""}`;
    else if (route === "unretain") d = "Removed the retention";
    else if (route === "rcic") d = `Set RCIC: ${[b.name, b.firm].filter(Boolean).join(" – ")}${b.licence ? ` (licence ${b.licence})` : ""}${c0 && (c0.rcic_name || c0.rcic_firm) ? ` (was ${[c0.rcic_name, c0.rcic_firm].filter(Boolean).join(" – ")})` : ""}`;
    else if (route === "intake") d = `${b.send ? "Sent" : "Made"} an intake form link: ${(FORMS[b.form] || {}).name || b.form || "form"}${b.email ? ` to ${b.email}` : ""}`;
    else if (route === "task") d = t0 ? `Edited task: ${t0.kind}${t0.title ? ` – ${t0.title}` : ""}${t0.due !== b.due ? ` · due ${t0.due} → ${b.due}` : ""}` : `Added task: ${b.kind || "Other"}${b.title ? ` – ${cut(b.title, 120)}` : ""} · due ${b.due}`;
    else if (route === "task-done") d = `${b.done === false ? "Reopened" : "Completed"} task: ${t0 ? `${t0.kind}${t0.title ? ` – ${t0.title}` : ""}` : ""}`;
    else if (route === "task-delete") d = `Removed task: ${t0 ? `${t0.kind}${t0.title ? ` – ${t0.title}` : ""} (due ${t0.due})` : ""}`;
    else d = `Changed: ${route}`;
    await logShare(env, request, u.id, { action: "change", contact_id: id || null, contact_name: name, detail: d });
  } catch (e) { console.error("crm share activity", e); }
}
