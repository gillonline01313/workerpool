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
    // Activity log per shared login: sign-ins, return visits, people opened, every change (with before → after) and blocked attempts.
    `CREATE TABLE IF NOT EXISTS crm_share_log (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL,
      contact_id TEXT, contact_name TEXT, detail TEXT, place TEXT)`,
    `CREATE INDEX IF NOT EXISTS crm_share_log_user ON crm_share_log (user_id, at)`,
    `CREATE INDEX IF NOT EXISTS crm_share_log_contact ON crm_share_log (user_id, contact_id, action, at)`,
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

// ---------- activity log ----------
// action: login | login_failed | visit (opened the page while still signed in) | logout | password | view (opened a person)
//         | change (anything they saved) | denied (tried to open or change someone outside their tag)
function device(ua) {
  ua = String(ua || "");
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  return [os, br].filter(Boolean).join(" ");
}
// Where the request came from: city, region, country · device · IP (Cloudflare fills these in).
export function placeOf(request) {
  const cf = (request && request.cf) || {}, h = (k) => (request && request.headers.get(k)) || "";
  return [[cf.city, cf.region, cf.country].filter(Boolean).join(", "), device(h("user-agent")), h("cf-connecting-ip")].filter(Boolean).join(" · ").slice(0, 300);
}
// Write one entry. dedupeMin: skip if the same action (for the same person) was logged within that many minutes,
// so the minute refresh and re-opening after each save don't flood the log. Never throws.
export async function logShare(env, request, userId, { action, contact_id = null, contact_name = null, detail = null, dedupeMin = 0, dedupeActions = null }) {
  try {
    if (!userId) return;
    await ensureShare(env);
    const now = new Date();
    if (dedupeMin) {
      const acts = dedupeActions || [action], since = new Date(now.getTime() - dedupeMin * 60000).toISOString();
      const ph = acts.map((_, i) => `?${i + 4}`).join(",");
      const hit = await env.DB.prepare(`SELECT id FROM crm_share_log WHERE user_id = ?1 AND at > ?2 AND IFNULL(contact_id, '') = ?3 AND action IN (${ph}) LIMIT 1`)
        .bind(userId, since, contact_id || "", ...acts).first();
      if (hit) return;
    }
    await env.DB.prepare(`INSERT INTO crm_share_log (id, user_id, at, action, contact_id, contact_name, detail, place) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
      .bind(crypto.randomUUID(), userId, now.toISOString(), action, contact_id, contact_name ? String(contact_name).slice(0, 160) : null, detail ? String(detail).slice(0, 4000) : null, placeOf(request)).run();
  } catch (e) { console.error("crm-share log", e); }
}
