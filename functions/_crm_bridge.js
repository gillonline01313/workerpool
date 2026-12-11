/* Tenant-aware CRM linking for WorkerPool admin (partner_id '') and RCIC partners.
   Columns are added with ALTER TABLE … ADD COLUMN; "already exists" is ignored so production rows stay put.
   Existing contacts with no partner_id belong to WorkerPool admin ('' or NULL). Phone matching is always
   scoped by partner_id, so two firms can keep the same client number without seeing each other.
   Automated chats, WebRTC calls, website live chat and phone/SMS webhooks call logTouch with an idempotent ref. */
import { isEmail, randomToken } from "./_lib.js";

export const phoneKey = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 7 ? d.slice(-10) : ""; };
export const emailKey = (e) => String(e || "").trim().toLowerCase();
export const waKey = (w) => { const v = String(w || "").trim(); if (!v) return ""; const p = phoneKey(v); if (p && !/[a-z]/i.test(v)) return p; const u = v.toLowerCase().replace(/^@/, "").replace(/\s+/g, ""); return u.length >= 2 ? "u:" + u : ""; };
export const tgKey = (t) => { const u = String(t || "").trim().toLowerCase().replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//, "").replace(/^@/, "").replace(/[^a-z0-9_]/g, ""); return u.length >= 3 ? u : ""; };
export const pidOf = (v) => { const s = v == null ? "" : String(v).trim(); return s && s !== "null" ? s.slice(0, 64) : ""; };
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

const done = new Set();
async function once(env, key, sql) {
  if (done.has(key)) return true;
  try { await env.DB.prepare(sql).run(); done.add(key); return true; }
  catch (e) {
    const m = String((e && e.message) || e);
    if (/duplicate column|already exists/i.test(m)) { done.add(key); return true; }
    return false;
  }
}

// Safe to call often. A statement that fails because its table is not created yet is retried on a later call.
export async function ensureCrmBridge(env) {
  if (!env.DB) return;
  // Base tables, in case this runs before admin CRM or Chats has been opened. IF NOT EXISTS leaves production data alone.
  await once(env, "tbl.crm_contacts", `CREATE TABLE IF NOT EXISTS crm_contacts (id TEXT PRIMARY KEY, name TEXT, phone TEXT, phone_key TEXT, email TEXT, location TEXT, status TEXT DEFAULT 'new', service TEXT,
      retained_at TEXT, fee TEXT, rcic_name TEXT, rcic_firm TEXT, rcic_licence TEXT, rcic_at TEXT, pinned TEXT, source TEXT, created TEXT, updated TEXT, last_at TEXT)`);
  await once(env, "tbl.crm_events", `CREATE TABLE IF NOT EXISTS crm_events (id TEXT PRIMARY KEY, contact_id TEXT NOT NULL, type TEXT NOT NULL, channel TEXT, at TEXT NOT NULL, detail TEXT, meta TEXT, ref TEXT, created TEXT)`);
  await once(env, "tbl.crm_tasks", `CREATE TABLE IF NOT EXISTS crm_tasks (id TEXT PRIMARY KEY, contact_id TEXT NOT NULL, kind TEXT, title TEXT, note TEXT, due TEXT, status TEXT DEFAULT 'open', created TEXT, updated TEXT, done_at TEXT)`);
  await once(env, "ix.crm_events_ref", `CREATE UNIQUE INDEX IF NOT EXISTS crm_events_ref ON crm_events (ref)`);
  await once(env, "ix.crm_events_contact", `CREATE INDEX IF NOT EXISTS crm_events_contact ON crm_events (contact_id, at)`);
  await once(env, "ix.crm_contacts_phone", `CREATE INDEX IF NOT EXISTS crm_contacts_phone ON crm_contacts (phone_key)`);
  await once(env, "tbl.cc_links", `CREATE TABLE IF NOT EXISTS cc_links (id TEXT PRIMARY KEY, token TEXT NOT NULL, name TEXT, phone TEXT, email TEXT, about TEXT,
      state TEXT DEFAULT 'active', created TEXT, updated TEXT, revoked TEXT, client_seen TEXT, client_read INTEGER DEFAULT 0, admin_read INTEGER DEFAULT 0,
      opens INTEGER DEFAULT 0, first_open TEXT, last_open TEXT, notified TEXT, client_emailed TEXT)`);
  await once(env, "ix.cc_links_token", `CREATE UNIQUE INDEX IF NOT EXISTS cc_links_token ON cc_links (token)`);
  await once(env, "tbl.cc_msgs", `CREATE TABLE IF NOT EXISTS cc_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, link_id TEXT NOT NULL, sender TEXT NOT NULL, kind TEXT DEFAULT 'text',
      body TEXT, file_name TEXT, file_size INTEGER, file_type TEXT, r2_key TEXT, secs INTEGER, created TEXT)`);
  await once(env, "tbl.cc_calls", `CREATE TABLE IF NOT EXISTS cc_calls (id TEXT PRIMARY KEY, link_id TEXT NOT NULL, caller TEXT, state TEXT, offer TEXT, answer TEXT,
      created TEXT, answered TEXT, ended TEXT, a_ping TEXT, c_ping TEXT)`);
  await once(env, "tbl.cc_meta", `CREATE TABLE IF NOT EXISTS cc_meta (k TEXT PRIMARY KEY, v TEXT)`);
  const add = (table, col) => once(env, table + "." + col.split(" ")[0], `ALTER TABLE ${table} ADD COLUMN ${col}`);
  await add("crm_contacts", "whatsapp TEXT");
  await add("crm_contacts", "wa_key TEXT");
  await add("crm_contacts", "telegram TEXT");
  await add("crm_contacts", "tg_key TEXT");
  await add("crm_contacts", "referred_by TEXT");
  await add("crm_contacts", "partner_id TEXT DEFAULT ''");
  await add("crm_events", "partner_id TEXT DEFAULT ''");
  await add("crm_tasks", "partner_id TEXT DEFAULT ''");
  await add("cc_links", "crm_id TEXT");
  await add("cc_links", "partner_id TEXT DEFAULT ''");
  await add("cc_links", "origin TEXT");
  await add("cc_calls", "partner_id TEXT DEFAULT ''");
  await add("chat_threads", "crm_id TEXT");
  await add("chat_threads", "phone TEXT");
  await add("chat_threads", "phone_key TEXT");
  await add("chat_threads", "partner_id TEXT DEFAULT ''");
  await add("partners", "consult_code TEXT");
  await once(env, "ix.crm_contacts_partner_phone", `CREATE INDEX IF NOT EXISTS crm_contacts_partner_phone ON crm_contacts (partner_id, phone_key)`);
  await once(env, "ix.crm_contacts_partner_email", `CREATE INDEX IF NOT EXISTS crm_contacts_partner_email ON crm_contacts (partner_id, email)`);
  await once(env, "ix.crm_events_partner", `CREATE INDEX IF NOT EXISTS crm_events_partner ON crm_events (partner_id, contact_id)`);
  await once(env, "ix.cc_links_crm", `CREATE INDEX IF NOT EXISTS cc_links_crm ON cc_links (crm_id)`);
  await once(env, "ix.cc_links_partner", `CREATE INDEX IF NOT EXISTS cc_links_partner ON cc_links (partner_id, updated)`);
  await once(env, "ix.partners_consult", `CREATE UNIQUE INDEX IF NOT EXISTS partners_consult ON partners (consult_code)`);
  await once(env, "ix.chat_threads_crm", `CREATE INDEX IF NOT EXISTS chat_threads_crm ON chat_threads (crm_id)`);
  await once(env, "tbl.partner_phone_numbers", `CREATE TABLE IF NOT EXISTS partner_phone_numbers (
      id TEXT PRIMARY KEY, partner_id TEXT DEFAULT '', provider TEXT NOT NULL, phone_number TEXT NOT NULL, phone_key TEXT NOT NULL,
      forward_to TEXT, greeting_text TEXT, record_calls INTEGER DEFAULT 0, webhook_secret TEXT,
      status TEXT DEFAULT 'pending', created_at TEXT, updated_at TEXT)`);
  await once(env, "ix.ppn_number", `CREATE UNIQUE INDEX IF NOT EXISTS ppn_number ON partner_phone_numbers (phone_number)`);
  await once(env, "ix.ppn_key", `CREATE INDEX IF NOT EXISTS ppn_key ON partner_phone_numbers (phone_key, status)`);
  await once(env, "ix.ppn_partner", `CREATE INDEX IF NOT EXISTS ppn_partner ON partner_phone_numbers (partner_id, status)`);
  await once(env, "tbl.partner_number_requests", `CREATE TABLE IF NOT EXISTS partner_number_requests (
      id TEXT PRIMARY KEY, partner_id TEXT NOT NULL, area_code TEXT, forward_to TEXT, note TEXT,
      status TEXT DEFAULT 'open', number_id TEXT, created_at TEXT, updated_at TEXT)`);
  await once(env, "ix.pnr_partner", `CREATE INDEX IF NOT EXISTS pnr_partner ON partner_number_requests (partner_id, status)`);
}

const TALK = ["query", "call", "email", "whatsapp", "telegram", "meeting"];

export async function findContact(env, { phone, email, whatsapp, telegram, partner_id } = {}, exceptId = "") {
  const pid = pidOf(partner_id);
  const first = (sql, v) => env.DB.prepare(`SELECT * FROM crm_contacts WHERE (${sql}) AND id != ?2 AND COALESCE(partner_id,'') = ?3 ORDER BY created LIMIT 1`).bind(v, exceptId || "", pid).first();
  const pk = phoneKey(phone), wk = waKey(whatsapp), tk = tgKey(telegram), ek = emailKey(email);
  for (const k of [pk, wk && !wk.startsWith("u:") ? wk : ""]) if (k) { const c = await first("phone_key = ?1 OR wa_key = ?1", k); if (c) return c; }
  if (wk.startsWith("u:")) { const c = await first("wa_key = ?1", wk); if (c) return c; }
  if (tk) { const c = await first("tg_key = ?1", tk); if (c) return c; }
  if (ek) { const c = await first("LOWER(email) = ?1", ek); if (c) return c; }
  return null;
}

export async function addContactEvent(env, contactId, { type, channel, at, detail, meta, ref } = {}) {
  await ensureCrmBridge(env);
  const c = await env.DB.prepare(`SELECT partner_id FROM crm_contacts WHERE id = ?1`).bind(contactId).first();
  if (!c) return null;
  if (env._by) meta = { ...(meta || {}), by: env._by };
  const e = { id: uid(), contact_id: contactId, type: type || "query", channel: channel || null, at: at || nowIso(), detail: detail || null, meta: meta ? JSON.stringify(meta) : null, ref: ref || null, created: nowIso(), partner_id: pidOf(c.partner_id) };
  const r = await env.DB.prepare(`INSERT OR IGNORE INTO crm_events (id, contact_id, type, channel, at, detail, meta, ref, created, partner_id) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`)
    .bind(e.id, e.contact_id, e.type, e.channel, e.at, e.detail, e.meta, e.ref, e.created, e.partner_id).run();
  if (!r.meta || !r.meta.changes) return null;
  const talk = TALK.includes(e.type) ? 1 : 0;
  await env.DB.prepare(`UPDATE crm_contacts SET updated = ?1, last_at = CASE WHEN ?3 = 1 AND (last_at IS NULL OR last_at < ?2) THEN ?2 ELSE last_at END WHERE id = ?4`)
    .bind(nowIso(), e.at, talk, contactId).run();
  return e;
}

export async function upsertContact(env, { phone, name, email, whatsapp, telegram, referred_by, location, service, source, partner_id } = {}) {
  await ensureCrmBridge(env);
  const pid = pidOf(partner_id);
  let c = await findContact(env, { phone, email, whatsapp, telegram, partner_id: pid });
  const now = nowIso();
  if (c) {
    const fill = { name: c.name || name || null, email: c.email || emailKey(email) || null, phone: c.phone || phone || null, phone_key: c.phone_key || phoneKey(phone) || null,
      whatsapp: c.whatsapp || whatsapp || null, wa_key: c.wa_key || waKey(whatsapp) || null, telegram: c.telegram || (tgKey(telegram) ? "@" + tgKey(telegram) : null), tg_key: c.tg_key || tgKey(telegram) || null,
      referred_by: c.referred_by || referred_by || null, location: c.location || location || null, service: c.service || service || null };
    await env.DB.prepare(`UPDATE crm_contacts SET name = ?1, email = ?2, phone = ?3, phone_key = ?4, location = ?5, service = ?6, updated = ?7, whatsapp = ?9, wa_key = ?10, telegram = ?11, tg_key = ?12, referred_by = ?13 WHERE id = ?8`)
      .bind(fill.name, fill.email, fill.phone, fill.phone_key, fill.location, fill.service, now, c.id, fill.whatsapp, fill.wa_key, fill.telegram, fill.tg_key, fill.referred_by).run();
    return { contact: { ...c, ...fill, partner_id: pidOf(c.partner_id) }, created: false };
  }
  c = { id: uid(), name: name || null, phone: phone || null, phone_key: phoneKey(phone) || null, email: emailKey(email) || null, whatsapp: whatsapp || null, wa_key: waKey(whatsapp) || null,
    telegram: tgKey(telegram) ? "@" + tgKey(telegram) : null, tg_key: tgKey(telegram) || null, referred_by: referred_by || null, location: location || null, service: service || null, source: source || null, partner_id: pid };
  await env.DB.prepare(`INSERT INTO crm_contacts (id, name, phone, phone_key, email, location, status, service, source, created, updated, whatsapp, wa_key, telegram, tg_key, referred_by, partner_id)
      VALUES (?1,?2,?3,?4,?5,?6,'new',?7,?8,?9,?9,?10,?11,?12,?13,?14,?15)`)
    .bind(c.id, c.name, c.phone, c.phone_key, c.email, c.location, c.service, c.source, now, c.whatsapp, c.wa_key, c.telegram, c.tg_key, c.referred_by, c.partner_id).run();
  return { contact: c, created: true };
}

// Find or create the contact in this tenant and write one history row. Repeated refs are ignored.
export async function logTouch(env, o = {}) {
  try {
    await ensureCrmBridge(env);
    const pid = pidOf(o.partner_id);
    let contact = null;
    if (o.linkId) {
      const link = await env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1`).bind(o.linkId).first();
      if (link && pidOf(link.partner_id) === pid && link.crm_id)
        contact = await env.DB.prepare(`SELECT * FROM crm_contacts WHERE id = ?1 AND COALESCE(partner_id,'') = ?2`).bind(link.crm_id, pid).first();
    }
    if (!contact && o.threadId) {
      const th = await env.DB.prepare(`SELECT crm_id, partner_id FROM chat_threads WHERE id = ?1`).bind(o.threadId).first();
      if (th && th.crm_id && pidOf(th.partner_id) === pid)
        contact = await env.DB.prepare(`SELECT * FROM crm_contacts WHERE id = ?1 AND COALESCE(partner_id,'') = ?2`).bind(th.crm_id, pid).first();
    }
    const phone = o.phone || "", email = o.email || "";
    if (!contact) {
      if (!phoneKey(phone) && !(email && isEmail(emailKey(email))) && !waKey(o.whatsapp) && !tgKey(o.telegram)) return null;
      contact = (await upsertContact(env, { phone, name: o.name, email, whatsapp: o.whatsapp, telegram: o.telegram, location: o.location, service: o.service, source: o.source, partner_id: pid })).contact;
    } else if ((phone && !contact.phone) || (email && !contact.email) || (o.name && !contact.name)) {
      const nm = contact.name || o.name || null, ph = contact.phone || phone || null, em = contact.email || (email && isEmail(emailKey(email)) ? emailKey(email) : null);
      await env.DB.prepare(`UPDATE crm_contacts SET name = ?1, phone = ?2, phone_key = COALESCE(phone_key, ?3), email = ?4, updated = ?5 WHERE id = ?6 AND COALESCE(partner_id,'') = ?7`)
        .bind(nm, ph, phoneKey(ph) || null, em, nowIso(), contact.id, pid).run();
      contact = { ...contact, name: nm, phone: ph, phone_key: contact.phone_key || phoneKey(ph) || null, email: em };
    }
    if (o.ref && o.detail) await addContactEvent(env, contact.id, { type: o.type || "query", channel: o.channel || null, at: o.at, detail: String(o.detail).slice(0, 4000), meta: o.meta, ref: o.ref });
    if (o.linkId) await env.DB.prepare(`UPDATE cc_links SET crm_id = ?1 WHERE id = ?2 AND COALESCE(partner_id,'') = ?3 AND (crm_id IS NULL OR crm_id = '' OR crm_id = ?1)`).bind(contact.id, o.linkId, pid).run();
    if (o.threadId) await env.DB.prepare(`UPDATE chat_threads SET crm_id = ?1, phone = COALESCE(NULLIF(phone,''), ?2), phone_key = COALESCE(NULLIF(phone_key,''), ?3), partner_id = CASE WHEN partner_id IS NULL OR partner_id = '' THEN ?4 ELSE partner_id END WHERE id = ?5 AND (crm_id IS NULL OR crm_id = '' OR crm_id = ?1)`)
      .bind(contact.id, phone || null, phoneKey(phone) || null, pid, o.threadId).run();
    return contact;
  } catch (e) { console.error("logTouch", e); return null; }
}

const site = (env) => env.SITE_URL || "https://workerpool.ca";
export const chatLinkUrl = (env, token) => `${site(env)}/c/${token}`;
export const consultUrl = (env, code) => `${site(env)}/consult/${code}`;

// Active consultation link for this contact, reusing one that already matches their phone or email in the same tenant.
export async function ensureChatLink(env, contact, { origin } = {}) {
  await ensureCrmBridge(env);
  const pid = pidOf(contact.partner_id);
  let link = await env.DB.prepare(`SELECT * FROM cc_links WHERE crm_id = ?1 AND COALESCE(partner_id,'') = ?2 AND state = 'active' ORDER BY updated DESC LIMIT 1`).bind(contact.id, pid).first();
  if (!link) {
    const pk = phoneKey(contact.phone), em = emailKey(contact.email);
    const rows = (await env.DB.prepare(`SELECT * FROM cc_links WHERE COALESCE(partner_id,'') = ?1 AND state = 'active' ORDER BY updated DESC LIMIT 400`).bind(pid).all()).results;
    link = rows.find((r) => (!r.crm_id || r.crm_id === contact.id) && ((pk && phoneKey(r.phone) === pk) || (em && emailKey(r.email) === em))) || null;
    if (link && link.crm_id !== contact.id) await env.DB.prepare(`UPDATE cc_links SET crm_id = ?1 WHERE id = ?2 AND (crm_id IS NULL OR crm_id = '')`).bind(contact.id, link.id).run();
  }
  if (link) return link;
  const id = uid(), token = randomToken().slice(0, 32), t = nowIso();
  await env.DB.prepare(`INSERT INTO cc_links (id, token, name, phone, email, about, state, created, updated, crm_id, partner_id, origin) VALUES (?1,?2,?3,?4,?5,?6,'active',?7,?7,?8,?9,?10)`)
    .bind(id, token, contact.name || "Client", contact.phone || null, contact.email || null, contact.partner_id ? "Consultation" : "Client file", t, contact.id, pid, origin || null).run();
  await addContactEvent(env, contact.id, { type: "query", channel: "Consultation chat", at: t, ref: "cc_link:" + id, detail: "Consultation chat and call link created.", meta: { link: chatLinkUrl(env, token) } });
  return await env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1`).bind(id).first();
}

export async function consultCodeFor(env, partner) {
  await ensureCrmBridge(env);
  if (partner.consult_code) return partner.consult_code;
  for (let i = 0; i < 5; i++) {
    const code = randomToken().replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
    if (code.length < 8) continue;
    try {
      const r = await env.DB.prepare(`UPDATE partners SET consult_code = ?1 WHERE id = ?2 AND (consult_code IS NULL OR consult_code = '')`).bind(code, partner.id).run();
      if (r.meta && r.meta.changes) return code;
    } catch { /* unique clash: try another */ }
    const row = await env.DB.prepare(`SELECT consult_code FROM partners WHERE id = ?1`).bind(partner.id).first();
    if (row && row.consult_code) return row.consult_code;
  }
  return "";
}

export function hooksFor(env, row) {
  const base = site(env).replace(/\/$/, "");
  const q = row.webhook_secret ? `?token=${encodeURIComponent(row.webhook_secret)}` : "";
  if (row.provider === "twilio") return {
    voice: `${base}/api/telephony/twilio/voice${q}`,
    sms: `${base}/api/telephony/twilio/sms${q}`,
    status: `${base}/api/telephony/twilio/status${q}`,
  };
  return {
    voice: `${base}/api/telephony/telnyx/voice${q}`,
    sms: `${base}/api/telephony/telnyx/sms${q}`,
    texml: `${base}/api/telephony/telnyx/texml${q}`,
  };
}
