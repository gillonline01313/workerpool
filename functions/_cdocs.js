// "Admin info & docs" of a client (admin/client-docs.js, functions/api/cdocs): who the client is across every tool, and
// the one Google Drive folder that holds everything for them.
//
// A client is one row in admin_clients, found from any record (intake form, CRM, eSign, …) by name + email / phone.
// Files wait in R2 only until they are sent to Google Drive; after that WorkerPool keeps the name and the Drive link.
import { rootFolder, makeFolder, driveFile } from "./_gdrive.js";

let ready = null;
export async function cdocsTables(env) {
  if (ready === env.DB) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS admin_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, emails TEXT DEFAULT '', phones TEXT DEFAULT '', partner_id TEXT DEFAULT '',
      folder_id TEXT, folder_link TEXT, folder_name TEXT, sub_id TEXT, created TEXT, updated TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS admin_client_docs (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, kind TEXT, name TEXT, type TEXT, size INTEGER,
      r2_key TEXT, created TEXT, sending TEXT, drive_id TEXT, drive_link TEXT, sent_at TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS admin_client_docs_c ON admin_client_docs (client_id, created)`),
  ]);
  ready = env.DB;
}

/* ---------- is it the same person? ---------- */
const words = (s) => [...new Set(String(s || "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean))].sort();
export const mails = (...a) => [...new Set(a.flat().flatMap((x) => String(x || "").toLowerCase().split(/[,\s]+/)).filter((x) => x.includes("@")))];
export const phoneKeys = (...a) => [...new Set(a.flat().flatMap((x) => String(x || "").split(",")).map((x) => x.replace(/\D/g, "").slice(-10)).filter((x) => x.length >= 7))];
// a, b: { name, emails: [], phones: [] }. A shared email alone is not enough (families share one): the names must agree
// too. With the same full name and nothing to compare, it's the same person; with different emails or phones, it isn't.
export function samePerson(a, b) {
  const x = words(a.name), y = words(b.name);
  if (!x.length || !y.length) return false;
  const small = x.length <= y.length ? x : y, big = small === x ? y : x;
  if (!small.every((w) => big.includes(w))) return false;
  const hit = (p, q) => p.some((v) => q.includes(v));
  if (hit(a.emails, b.emails) || hit(a.phones, b.phones)) return true;
  const comparable = (a.emails.length && b.emails.length) || (a.phones.length && b.phones.length);
  return !comparable && x.length === y.length && x.length >= 2;
}
export const asPerson = (c) => ({ name: c.name, emails: mails(c.emails), phones: phoneKeys(c.phones) });

/* ---------- a record in any tool → the person ----------
   ref: "<type>_<record id>", as in /admin/#cdocs=<ref>. "c" is an admin_clients row. */
const SRC = {
  crm: `SELECT name, email AS e1, phone AS p1, whatsapp AS p2, partner_id FROM crm_contacts WHERE id = ?1 AND COALESCE(partner_id,'') = ''`,
  cchat: `SELECT name, email AS e1, phone AS p1, partner_id FROM cc_links WHERE id = ?1 AND COALESCE(partner_id,'') = ''`,
  intake: `SELECT COALESCE(NULLIF(TRIM(COALESCE(json_extract(i.data,'$.personal.given_names'),'') || ' ' || COALESCE(json_extract(i.data,'$.personal.family_name'),'')),''), u.name) AS name,
      u.email AS e1, json_extract(i.data,'$.contact.email') AS e2, u.phone AS p1, json_extract(i.data,'$.contact.phone') AS p2, i.partner_id
    FROM intakes i JOIN users u ON u.id = i.user_id WHERE i.id = ?1`,
  invite: `SELECT COALESCE(NULLIF(label,''), email) AS name, email AS e1, partner_id FROM intake_invites WHERE code = ?1`,
  quick: `SELECT name, email AS e1, phone AS p1, partner_id FROM quick_forms WHERE id = ?1`,
  review: `SELECT client_name AS name, client_email AS e1, client_phone AS p1, partner_id FROM fr_reviews WHERE id = ?1`,
  cards: `SELECT name, email AS e1, phone AS p1, partner_id FROM card_requests WHERE id = ?1`,
  leads: `SELECT client_name AS name, email AS e1, phone AS p1, whatsapp AS p2 FROM leads WHERE id = ?1`,
  esign: `SELECT r.name, r.email AS e1 FROM esign_recipients r JOIN esign_envelopes e ON e.id = r.env_id WHERE r.id = ?1 AND e.owner = 'admin'`,
  fstatus: `SELECT name, email AS e1, phone AS p1, partner_id FROM fs_files WHERE id = ?1`,
  invoice: `SELECT client_name AS name, client_email AS e1, client_phone AS p1 FROM invoices WHERE id = ?1`,
  history: `SELECT name, email AS e1, phone AS p1 FROM fh_clients WHERE id = ?1`,
};
export async function personOf(env, type, id) {
  if (!Object.hasOwn(SRC, type)) return null;
  const r = await env.DB.prepare(SRC[type]).bind(id).first();
  if (!r) return null;
  const emails = mails(r.e1, r.e2);
  return { name: String(r.name || emails[0] || "").trim().slice(0, 120), emails, phones: phoneKeys(r.p1, r.p2), partner_id: r.partner_id || "" };
}
// The admin_clients row for this person, or null. A partner firm's client is kept apart from WorkerPool's own.
export async function findClient(env, p) {
  await cdocsTables(env);
  const rows = (await env.DB.prepare(`SELECT * FROM admin_clients WHERE COALESCE(partner_id,'') = ?1`).bind(p.partner_id || "").all()).results.filter((c) => samePerson(p, asPerson(c)));
  const score = (c) => { const q = asPerson(c); return (words(c.name).join() === words(p.name).join() ? 2 : 0) + (q.emails.some((e) => p.emails.includes(e)) ? 1 : 0); };
  return rows.sort((a, b) => score(b) - score(a))[0] || null;
}
export async function clientFor(env, p) {
  const now = new Date().toISOString(), c = await findClient(env, p);
  if (c) {   // learn the emails and phones the other tools have, so later records match too
    const e = mails(c.emails, p.emails).join(","), t = phoneKeys(c.phones, p.phones).join(",");
    if (e !== c.emails || t !== c.phones) { await env.DB.prepare(`UPDATE admin_clients SET emails = ?1, phones = ?2, updated = ?3 WHERE id = ?4`).bind(e, t, now, c.id).run(); c.emails = e; c.phones = t; }
    return c;
  }
  const n = { id: crypto.randomUUID(), name: p.name, emails: p.emails.join(","), phones: p.phones.join(","), partner_id: p.partner_id || "" };
  await env.DB.prepare(`INSERT INTO admin_clients (id, name, emails, phones, partner_id, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`).bind(n.id, n.name, n.emails, n.phones, n.partner_id, now).run();
  return await env.DB.prepare(`SELECT * FROM admin_clients WHERE id = ?1`).bind(n.id).first();
}

/* ---------- the client's Google Drive folder ----------
   1. the folder already used for this client; 2. the folder an intake form (or temporary form) of theirs was sent to;
   3. a new "<client>" folder in "WorkerPool Client Files". */
const idIn = (l) => (String(l || "").match(/\/folders\/([A-Za-z0-9_-]{10,})/) || [])[1] || "";
const live = async (env, id) => { const f = id ? await driveFile(env, id) : null; return f && !f.trashed ? f : null; };
async function earlierFolder(env, c) {
  const p = asPerson(c), opts = [];
  const ask = async (sql) => { try { return (await env.DB.prepare(sql).all()).results; } catch (e) { if (/no such (table|column)/i.test(e.message)) return []; throw e; } };
  for (const r of await ask(`SELECT i.id, i.drive_link, i.drive_at FROM intakes i WHERE COALESCE(i.drive_link,'') != '' ORDER BY i.drive_at DESC LIMIT 500`)) {
    const q = await personOf(env, "intake", r.id); if (q && q.partner_id === (c.partner_id || "") && samePerson(p, q)) opts.push(r.drive_link);
  }
  for (const r of await ask(`SELECT id, drive_parent FROM quick_forms WHERE COALESCE(drive_parent,'') != '' ORDER BY drive_at DESC LIMIT 500`)) {
    const q = await personOf(env, "quick", r.id); if (q && q.partner_id === (c.partner_id || "") && samePerson(p, q)) opts.push(r.drive_parent);
  }
  for (const l of [...new Set(opts)]) { const f = await live(env, idIn(l)); if (f) return f; }
  return null;
}
export async function clientFolder(env, c) {
  let f = await live(env, c.folder_id);
  if (f) return f;
  f = await earlierFolder(env, c);
  if (!f) {
    const twins = (await env.DB.prepare(`SELECT name FROM admin_clients WHERE id != ?1 AND folder_id IS NOT NULL`).bind(c.id).all()).results.some((x) => words(x.name).join() === words(c.name).join());
    const tag = twins ? " - " + (mails(c.emails)[0] || phoneKeys(c.phones)[0] || c.id.slice(0, 6)) : "";
    f = await driveFile(env, (await makeFolder(env, (c.name + tag).replace(/[\\/]/g, "-").slice(0, 200), await rootFolder(env))).id);
  }
  await env.DB.prepare(`UPDATE admin_clients SET folder_id = ?1, folder_link = ?2, folder_name = ?3, sub_id = NULL WHERE id = ?4`).bind(f.id, f.webViewLink || "", f.name || "", c.id).run();
  Object.assign(c, { folder_id: f.id, folder_link: f.webViewLink || "", folder_name: f.name || "", sub_id: null });
  return f;
}
export const SUB_NAME = "Admin info & docs";
export async function adminFolder(env, c) {
  const home = await clientFolder(env, c);
  if (await live(env, c.sub_id)) return c.sub_id;
  const s = await makeFolder(env, SUB_NAME, home.id);
  await env.DB.prepare(`UPDATE admin_clients SET sub_id = ?1 WHERE id = ?2`).bind(s.id, c.id).run(); c.sub_id = s.id;
  return s.id;
}
// Intake forms → Send to Google Drive: the client's existing folder, when they have one here (else null).
export async function homeFor(env, type, id) {
  const p = await personOf(env, type, id), c = p && (await findClient(env, p));
  return c && c.folder_id ? await live(env, c.folder_id) : null;
}
