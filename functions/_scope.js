// Who is calling a tool's "admin" routes (Temporary forms, Final review, Card requests, File status):
//   { admin: true }          the WorkerPool admin (x-admin-key): every file;
//   { partner: <firm row> }  a signed-in, approved partner firm (wp_p cookie): only files with its partner_id.
// The same screens (admin/quick.js, review.js, cards.js, file-status.js) run in admin and in the partner portal, so
// both use one system. Tools call own(scope, row) before showing or changing a file, and stamp partner_id on create.
import { getPartner } from "./_partners.js";
import { ptoolsTables, useTool, firmMail } from "./_ptools.js";

function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
export async function scopeOf(request, env) {
  const k = request.headers.get("x-admin-key") || "";
  if (k && env.ADMIN_KEY && same(k, env.ADMIN_KEY)) {
    const pv = await adminPrivacy(env);
    const sc = { admin: true, deny: pv.deny, open: pv.open };
    const u = new URL(request.url), id = u.searchParams.get("id");
    if (pv.open.size && /\/api\/(quick|review|cards|fstatus|intake)\/admin\//.test(u.pathname) && (id || request.method !== "GET")) await logAccess(env, sc, u.pathname.replace(/^\/api\//, ""), id || "");
    return sc;
  }
  const p = await getPartner(request, env).catch(() => null);
  if (p && p.status === "active") { await ptoolsTables(env); return { partner: p, pid: p.id }; }
  return null;
}
export const denied = (json) => json({ ok: false, error: "Sign in again: your session ended." }, 401);
// Can this caller see / change this row?
export const own = (sc, row) => !!row && (sc.admin ? !(row.partner_id && sc.deny && sc.deny.has(row.partner_id)) : (row.partner_id && row.partner_id === sc.pid));
// SQL filter for lists: "" for admin, " AND <col> = ?N" for a firm (bind sc.pid).
export const scoped = (sc, col = "partner_id") => (sc.admin ? { sql: denySql(sc, col), args: [] } : { sql: ` AND ${col} = ?`, args: [sc.pid] });
// One use of a tool by a firm (credits / plan / $0). Admin: always fine. Returns null when the firm must buy.
export async function charge(env, sc, kind, reason, ref) { return sc.admin ? { how: "admin" } : await useTool(env, sc.partner, kind, reason, ref); }
export const needCredit = (json, label) => json({ ok: false, error: `You have no ${label} credits left. Buy credits or a monthly plan under Credits & billing.`, need: true }, 402);
// Email a firm's client as the firm (RCIC | Firm, replies to the firm), else fallback() (admin / RCIC sender).
export async function asFirmOr(env, partnerId, m, fallback) {
  if (partnerId) {
    await ptoolsTables(env);
    const p = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(partnerId).first();
    if (p) return firmMail(env, p, m);
  }
  return fallback();
}

/* ======================= Phase 3: privacy of paying firms =======================
   A paying firm (any tool priced above $0 for it) is PRIVATE: the WorkerPool admin doesn't see its clients' files,
   names or messages anywhere (tool lists, files, downloads, console search, phone alerts, admin emails), unless:
   - the firm approved an access request from its own signed-in portal (written consent: its typed name, for a
     number of days it can withdraw at any time), or
   - the admin opened an emergency session with the separate passcode (reason required, 60 minutes, logged; the firm
     is not notified: the owner's choice).
   A complimentary firm (every tool $0) is visible to the admin as before. Every admin request to a firm's files
   during an access session is logged (access_log). Tables are created automatically. */
import { isComplimentary, firmPrices, standardPrices } from "./_ptools.js";
export const EMERGENCY_MIN = 60;
let privReady = false;
export async function privacyTables(env) {
  if (privReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS access_unlocks (id TEXT PRIMARY KEY, partner_id TEXT, kind TEXT NOT NULL, reason TEXT, status TEXT NOT NULL,
      token_hash TEXT, days INTEGER, created TEXT, answered TEXT, signed_name TEXT, start TEXT, until TEXT, ended TEXT, ended_by TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS access_unlocks_p ON access_unlocks (partner_id, status)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, unlock_id TEXT, partner_id TEXT, kind TEXT, what TEXT, ref TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS access_log_p ON access_log (partner_id, at)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS access_passcode (k TEXT PRIMARY KEY, hash TEXT, set_at TEXT, fails INTEGER DEFAULT 0, locked_until TEXT)`),
  ]);
  privReady = true;
}
// The firms the admin can't see right now: paying firms without an active consent or emergency session.
// Returns { deny: Set, open: Map(firm id or "*" → unlock) }.
export async function adminPrivacy(env) {
  await ptoolsTables(env); await privacyTables(env);
  let firms = [];
  try { firms = (await env.DB.prepare(`SELECT * FROM partners`).all()).results; } catch (e) { return { deny: new Set(), open: new Map() }; }
  const std = await standardPrices(env), now = new Date().toISOString(), deny = new Set(), open = new Map();
  const unlocks = (await env.DB.prepare(`SELECT * FROM access_unlocks WHERE status = 'active' AND until > ?1`).bind(now).all()).results;
  for (const u of unlocks) open.set(u.partner_id || "*", u);
  for (const f of firms) {
    if (await isComplimentary(env, f, await firmPrices(env, f, std))) continue;
    if (open.has(f.id) || open.has("*")) continue;
    deny.add(f.id);
  }
  return { deny, open };
}
// Is this firm private from the admin right now? (alerts and admin emails use this)
export async function hiddenFirm(env, partnerId) {
  if (!partnerId) return false;
  try { return (await adminPrivacy(env)).deny.has(partnerId); } catch (e) { return true; }   // unsure: keep it private
}
// SQL that drops private firms' rows from an admin list: " AND (col IS NULL OR col NOT IN ('…'))".
export function denySql(sc, col = "partner_id") {
  if (!sc || !sc.admin || !sc.deny || !sc.deny.size) return "";
  const ids = [...sc.deny].filter((x) => /^[A-Za-z0-9-]{8,64}$/.test(x)).map((x) => `'${x}'`).join(",");
  return ids ? ` AND (${col} IS NULL OR ${col} NOT IN (${ids}))` : "";
}
export const visibleTo = (sc, rows, col = "partner_id") => (sc && sc.admin && sc.deny && sc.deny.size ? rows.filter((r) => !r[col] || !sc.deny.has(r[col])) : rows);
// Log an admin request touching a firm's files during an access session.
export async function logAccess(env, sc, what, ref, partnerId) {
  if (!sc || !sc.admin || !sc.open || !sc.open.size) return;
  const u = (partnerId && sc.open.get(partnerId)) || sc.open.get("*") || (sc.open.size === 1 ? [...sc.open.values()][0] : null);
  if (!u) return;
  try { await env.DB.prepare(`INSERT INTO access_log (at, unlock_id, partner_id, kind, what, ref) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
    .bind(new Date().toISOString(), u.id, partnerId || u.partner_id || null, u.kind, String(what).slice(0, 200), String(ref || "").slice(0, 120)).run(); } catch (e) {}
}
