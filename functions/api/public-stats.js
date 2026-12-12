// Real usage numbers for the home page proof strip: GET → { scans, profiles, alerts }.
// Counted straight from the database; the page shows a number only once it is big enough to mean something.
// Free passes (comp passes and 100% coupons) are not counted as paid scans. Cached at the edge for an hour.
import { json } from "../_lib.js";

async function count(env, sql) {
  try { const r = await env.DB.prepare(sql).first(); return (r && r.n) || 0; } catch (e) { return 0; } // table not made yet
}

export async function onRequestGet({ env }) {
  if (!env.DB) return json({ ok: false }, 503);
  const [passes, noc, profiles, alerts] = await Promise.all([
    count(env, `SELECT COUNT(*) AS n FROM scan_passes WHERE kind NOT IN ('comp', 'coupon') OR COALESCE(amount, 0) > 0`),
    count(env, `SELECT COUNT(*) AS n FROM noc_scans`),
    count(env, `SELECT COUNT(*) AS n FROM submissions`),
    count(env, `SELECT COUNT(*) AS n FROM draw_alerts`),
  ]);
  const r = json({ ok: true, scans: passes + noc, profiles, alerts });
  r.headers.set("cache-control", "public, max-age=3600");
  return r;
}
