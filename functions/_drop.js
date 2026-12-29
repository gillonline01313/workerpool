// Secure drop (Admin → Secure drop): one-time encrypted messages and files. Encryption: assets/drop-crypto.js (browser only).
// Kept here: the SHA-256 of the link's id, the SHA-256 of the proof key, size, dates and state. Never kept or logged: who sent
// it, who opened it, IP addresses, browsers, file names, the link, the passcode. The encrypted contents sit in the private
// RESUMES bucket under drops/ until the first opening, the end date, 5 wrong passcodes or a cancel, whichever comes first.
// The line that says "opened" or "expired" goes 7 days later.
const KEEP = 7 * 86400000;
export const objKey = (id) => "drops/" + id;
let ready = false;
export async function dropTable(env) {
  if (ready) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS secure_drops (id TEXT PRIMARY KEY, auth TEXT NOT NULL, pass INTEGER DEFAULT 0, size INTEGER,
    created TEXT, expires TEXT, state TEXT DEFAULT 'waiting', ended TEXT, tries INTEGER DEFAULT 0, gone INTEGER DEFAULT 0)`).run();
  ready = true;
}
// Ends a drop that is still waiting. Only one caller can ever get true, so the contents go out once.
export async function endDrop(env, id, state) {
  const r = await env.DB.prepare(`UPDATE secure_drops SET state = ?2, ended = ?3 WHERE id = ?1 AND state = 'waiting'`).bind(id, state, new Date().toISOString()).run();
  return !!(r.meta && r.meta.changes);
}
export async function eraseDrop(env, id) {
  await env.RESUMES.delete(objKey(id));
  await env.DB.prepare(`UPDATE secure_drops SET gone = 1 WHERE id = ?1`).bind(id).run();
}
// Every minute (/api/timers/tick) and whenever the admin list opens. Also retries any delete that failed.
export async function sweepDrops(env) {
  if (!env.DB || !env.RESUMES) return;
  await dropTable(env);
  const now = new Date().toISOString();
  await env.DB.prepare(`UPDATE secure_drops SET state = 'expired', ended = ?1 WHERE state = 'waiting' AND expires <= ?1`).bind(now).run();
  for (const r of (await env.DB.prepare(`SELECT id FROM secure_drops WHERE state != 'waiting' AND gone = 0 LIMIT 50`).all()).results) await eraseDrop(env, r.id);
  await env.DB.prepare(`DELETE FROM secure_drops WHERE gone = 1 AND ended < ?1`).bind(new Date(Date.now() - KEEP).toISOString()).run();
}
