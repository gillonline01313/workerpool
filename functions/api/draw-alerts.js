// "Get draw alerts" sign-up on the home page: POST { email, programs: [...], noc?, consent: true }.
// Saved in draw_alerts (created automatically). Sign-ups show in admin → Email as the group "Draw alert sign-ups",
// so draw news can be sent from the same bulk email tool (with its unsubscribe link). Nothing is sent automatically yet.
import { json, str, isEmail, readJson } from "../_lib.js";

const PROGRAMS = ["ee", "bc", "ab", "on", "mb", "sk", "rcip", "other"];

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: "The database isn't connected." }, 503);
  const b = await readJson(request, 3000);
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  if (b.website) return json({ ok: true }); // spam trap
  const email = str(b.email, 120).toLowerCase();
  if (!isEmail(email)) return json({ ok: false, error: "Enter a valid email address." }, 400);
  if (b.consent !== true) return json({ ok: false, error: "Tick the box to agree to draw alert emails." }, 400);
  const programs = (Array.isArray(b.programs) ? b.programs : []).filter((p) => PROGRAMS.includes(p));
  const noc = /^\d{5}$/.test(String(b.noc || "")) ? String(b.noc) : null;
  const now = new Date().toISOString(), cf = request.cf || {};
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS draw_alerts (email TEXT PRIMARY KEY, programs TEXT, noc TEXT, country TEXT,
    created TEXT NOT NULL, updated TEXT NOT NULL, consent TEXT NOT NULL)`).run();
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM draw_alerts WHERE created > ?1`).bind(new Date(Date.now() - 3600e3).toISOString()).first();
  if (recent && recent.n > 200) return json({ ok: false, error: "Too many sign-ups right now. Please try again later." }, 429);
  await env.DB.prepare(`INSERT INTO draw_alerts (email, programs, noc, country, created, updated, consent) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)
    ON CONFLICT(email) DO UPDATE SET programs = ?2, noc = COALESCE(?3, noc), updated = ?5, consent = ?6`)
    .bind(email, programs.join(",") || null, noc, str(cf.country, 4) || null, now,
      "Agreed on workerpool.ca to receive draw alert emails, unsubscribe any time · " + now).run();
  // Someone who unsubscribed earlier and signs up again wants the emails.
  try { await env.DB.prepare(`DELETE FROM email_unsubs WHERE email = ?1`).bind(email).run(); } catch (e) {}
  return json({ ok: true });
}
