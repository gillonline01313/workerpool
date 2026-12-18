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
  if (k && env.ADMIN_KEY && same(k, env.ADMIN_KEY)) return { admin: true };
  const p = await getPartner(request, env).catch(() => null);
  if (p && p.status === "active") { await ptoolsTables(env); return { partner: p, pid: p.id }; }
  return null;
}
export const denied = (json) => json({ ok: false, error: "Sign in again: your session ended." }, 401);
// Can this caller see / change this row?
export const own = (sc, row) => !!row && (sc.admin || (row.partner_id && row.partner_id === sc.pid));
// SQL filter for lists: "" for admin, " AND <col> = ?N" for a firm (bind sc.pid).
export const scoped = (sc, col = "partner_id") => (sc.admin ? { sql: "", args: [] } : { sql: ` AND ${col} = ?`, args: [sc.pid] });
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
