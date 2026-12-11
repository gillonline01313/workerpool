// NOC Scanner access: each scan of a NOC is paid once (price in admin → Profile Scanner → NOC Scanner · per scan).
// A paid scan gives a signed token for that NOC, valid 24 hours, so reloading or changing the place doesn't charge again.
// The admin key, or a price of $0, opens it without paying. The live data APIs (noc-draws, noc-outlook, noc-news) check it.
import { nocPriceCents, sha } from "./_scanpass.js";

export const NOC_HOURS = 24;
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const secret = (env) => env.SCANNER_SECRET || env.ADMIN_KEY || "workerpool-dev-secret";
async function hmac(env, s) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(s))).slice(0, 40);
}
// token = <id>.<noc>.<issued epoch seconds>.<signature>
export async function nocToken(env, id, noc, issuedMs) {
  const t = Math.floor(issuedMs / 1000);
  return `${id}.${noc}.${t}.${await hmac(env, `nocscan|${id}|${noc}|${t}`)}`;
}
export async function nocTokenOk(env, token, noc) {
  const [id, n, t, sig] = String(token || "").split(".");
  if (!id || n !== noc || !/^\d+$/.test(t || "") || !sig) return false;
  if (Date.now() / 1000 - +t > NOC_HOURS * 3600) return false;
  return sig === (await hmac(env, `nocscan|${id}|${n}|${t}`));
}
// Can this request see live data for this NOC?
export async function nocAccess(env, request, noc) {
  const admin = request.headers.get("x-admin-key");
  if (admin && env.ADMIN_KEY && admin === env.ADMIN_KEY) return true;
  if (env.DB && (await nocPriceCents(env)) === 0) return true;
  return nocTokenOk(env, request.headers.get("x-noc-pass"), noc);
}
export const payRequired = () => new Response(JSON.stringify({ ok: false, error: "pay", message: "This scan needs to be paid first." }), { status: 402, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const nocIdFor = async (sessionId) => "n_" + (await sha(sessionId)).slice(0, 32);
