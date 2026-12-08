// Shared CRM logins: admin gives someone a username and password that opens the CRM at /team-crm/, limited to the
// people whose internal notes carry their tag (e.g. "NPIS"). They see and manage those people in the same live CRM
// tables (no copy, so every change shows on both sides at once) and can't open, find or change anyone else.
// A person is in a tag's scope when their pinned internal notes or any internal note in their history contains the tag.
// Admin creates, pauses, re-passwords and removes these logins in admin → CRM → Shared logins.
import { randomToken, sha256hex } from "./_lib.js";

const COOKIE = "wp_cs", SESSION_DAYS = 14;
export const MAX_FAILS = 5, LOCK_MIN = 15;

let ready = false;
export async function ensureShare(env) {
  if (ready) return;
  for (const q of [
    `CREATE TABLE IF NOT EXISTS crm_share_users (id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL,
      tag TEXT NOT NULL, status TEXT DEFAULT 'active', created TEXT, last_login TEXT, fail_count INTEGER DEFAULT 0, locked_until TEXT DEFAULT '')`,
    `CREATE TABLE IF NOT EXISTS crm_share_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires TEXT NOT NULL)`,
  ]) await env.DB.prepare(q).run();
  ready = true;
}

export const shareCookie = (token, maxAge) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
export function shareToken(request) {
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)wp_cs=([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}
export async function createShareSession(env, userId) {
  const token = randomToken(), expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await env.DB.prepare(`INSERT INTO crm_share_sessions (token_hash, user_id, expires) VALUES (?1, ?2, ?3)`).bind(await sha256hex(token), userId, expires).run();
  return shareCookie(token, SESSION_DAYS * 86400);
}
// The signed-in shared user (active accounts only), or null.
export async function getShareUser(request, env) {
  const t = shareToken(request);
  if (!t) return null;
  await ensureShare(env);
  return await env.DB.prepare(`SELECT u.* FROM crm_share_sessions s JOIN crm_share_users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires > ?2 AND u.status = 'active'`)
    .bind(await sha256hex(t), new Date().toISOString()).first() || null;
}

// Tag text: letters, digits, spaces, - and _ (case doesn't matter when matching).
export const cleanTag = (t) => String(t || "").trim().replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 30);
export const cleanUsername = (u) => String(u || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 40);
// SQL LIKE pattern for a tag (LIKE is case-insensitive for plain letters in SQLite; escape % and _)
export const likeOf = (tag) => "%" + String(tag).replace(/[\\%_]/g, (c) => "\\" + c) + "%";
// Is this text carrying the tag? Whole word, any case: "NPIS", "npis case", "#NPIS" match; "SNPISX" doesn't.
export function hasTag(text, tag) {
  if (!text || !tag) return false;
  const t = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${t}($|[^A-Za-z0-9])`, "i").test(String(text));
}
