// Records one page visit (insert on first send, update sections/clicks/time on later sends).
import { json, str, readJson } from "../_lib.js";
import { isBotRequest, ensureVisitBotCols } from "../_bots.js";
const ID = /^[a-z0-9]{6,24}$/;
let evReady = false; // adds the "ev" column (saved & shared signals) once per worker
async function ensureEv(env) {
  if (evReady) return;
  try { await env.DB.prepare(`ALTER TABLE visits ADD COLUMN ev TEXT`).run(); } catch (e) { /* already there */ }
  evReady = true;
}
export async function onRequestPost({ request, env, waitUntil }) {
  const v = await readJson(request, 20000);
  if (!v || !ID.test(v.id || "") || !ID.test(v.vid || "")) return json({ ok: false }, 400);
  const cf = request.cf || {};
  const sec = (Array.isArray(v.sec) ? v.sec : []).slice(0, 40).map((s) => str(s, 60));
  const clk = (Array.isArray(v.clk) ? v.clk : []).slice(0, 60)
    .map((c) => ({ l: str(c && c.l, 120), n: Math.min(999, Math.max(1, parseInt(c && c.n) || 1)) })).filter((c) => c.l);
  const ev = (Array.isArray(v.ev) ? v.ev : []).slice(0, 30)
    .map((c) => ({ l: str(c && c.l, 80), n: Math.min(999, Math.max(1, parseInt(c && c.n) || 1)), ...(c && ID.test(c.by || "") ? { by: c.by } : {}) })).filter((c) => c.l);
  await ensureEv(env);
  await ensureVisitBotCols(env);
  const bot = isBotRequest(request) ? 1 : 0;
  await env.DB.prepare(
    `INSERT INTO visits (id, vid, page, t, tz, lang, src, dev, country, region, city, sec, clk, dur, ev, bot, asn)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
     ON CONFLICT(id) DO UPDATE SET sec = excluded.sec, clk = excluded.clk, dur = excluded.dur, ev = excluded.ev, src = excluded.src
     WHERE visits.vid = excluded.vid`
  ).bind(
    v.id, v.vid, str(v.page, 30), new Date().toISOString(), str(v.tz, 60), str(v.lang, 16), str(v.src, 60), str(v.dev, 12),
    str(cf.country, 4), str(cf.region, 60), str(cf.city, 60), JSON.stringify(sec), JSON.stringify(clk),
    Math.min(86400, Math.max(0, parseInt(v.dur) || 0)), ev.length ? JSON.stringify(ev) : null, bot, Number(cf.asn) || null
  ).run();
  const dw = (Array.isArray(v.dw) ? v.dw : []).slice(0, 20).map((d) => ({ s: str(d && d.s, 60), t: Math.min(86400, Math.max(0, parseInt(d && d.t) || 0)) })).filter((d) => d.t >= 60);
  if (dw.length && !bot) {   // a visitor passed 60 seconds on a section: phone alert (never slows the page)
    const job = dwellAlerts(env, v, cf, sec, dw).catch(() => {});
    if (waitUntil) waitUntil(job); else await job;
  }
  return json({ ok: true });
}

const PAGE_NAMES = { home: "Home", questionnaire: "Candidate questionnaire", b2b: "B2B Data Entry", ee2026: "Express Entry 2026", forum: "Forum", news: "News",
  "student-pool": "Student Pool", "ab-tool": "Alberta Pathway Check", "bc-tool": "BC Pathway Check", "mb-tool": "Manitoba Pathway Check", flights: "Flight deals",
  noc: "NOC Requirements Checker", scanner: "Profile Scanner", wages: "Median Wage Checker", privacy: "Privacy", terms: "Terms", reset: "Password reset" };
const mins = (t) => (t >= 120 ? `${Math.floor(t / 60)} min ${t % 60 ? (t % 60) + " s" : ""}`.trim() : t >= 60 ? `1 min${t % 60 ? " " + (t % 60) + " s" : ""}` : `${t} s`);
// One alert per visit and section, the same visitor and section at most once every 6 hours, and at most 30 an hour in all.
async function dwellAlerts(env, v, cf, sec, dw) {
  const { alert, ensureTg } = await import("../_telegram.js");
  await ensureTg(env);
  const now = new Date(), hour = now.toISOString().slice(0, 13);
  const page = PAGE_NAMES[v.page] || str(v.page, 30) || "a page", path = str(v.path, 120);
  for (const d of dw) {
    const keys = [`dw:${v.id}:${d.s}`, `dwv:${v.vid}:${v.page}:${d.s}`];
    const seen = await env.DB.prepare(`SELECT k, at FROM tg_log WHERE k IN (?1, ?2)`).bind(...keys).all();
    if (seen.results.some((r) => r.k === keys[0] || Date.now() - Date.parse(r.at) < 6 * 3600e3)) continue;
    const cap = await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 1) ON CONFLICT(k) DO UPDATE SET n = tg_log.n + 1 RETURNING n`).bind(`dwcap:${hour}`, now.toISOString()).first();
    if (cap && cap.n > 30) return;
    for (const k of keys) await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 1) ON CONFLICT(k) DO UPDATE SET at = excluded.at, n = tg_log.n + 1`).bind(k, now.toISOString()).run();
    const before = await env.DB.prepare(`SELECT COUNT(*) AS n FROM visits WHERE vid = ?1 AND id != ?2`).bind(v.vid, v.id).first();
    const where = [cf.city, cf.region, cf.country].filter(Boolean).join(", ") || "location unknown";
    const others = sec.filter((x) => x && x !== d.s).slice(0, 6);
    await alert(env, "dwell", [
      `👀 Visitor reading for ${mins(d.t)}`,
      `🌐 ${page}${path ? ` (${path})` : ""}`,
      d.s ? `📌 Section: ${d.s}` : "📌 Whole page",
      `📍 ${where} · ${str(v.dev, 12) || "device?"} · from ${str(v.src, 60) || "Direct"}`,
      before && before.n ? `🔁 Returning visitor (${before.n} earlier page view${before.n === 1 ? "" : "s"})` : "🆕 First visit",
      others.length ? `Also looked at: ${others.join(", ")}` : "",
      `⏱ ${mins(Math.min(86400, Math.max(0, parseInt(v.dur) || 0)))} on the page so far`,
      `🔎 This visitor: https://workerpool.ca/admin/#visitor=${v.vid}`,
    ].filter(Boolean).join("\n"));
  }
}
