// Visitor reports for Telegram. WorkerPool's own dwell alerts stay in functions/api/collect.js.
// This file adds the same kind of 60-second alert for the four job boards, and one combined report
// (WorkerPool, then each board) with hits, unique visitors, top pages and geography.
// The daily report rides on the cron Worker's existing call to /api/esign/tick. No separate cron deploy.
import { PORTAL_ORDER, PORTALS } from "../assets/job-check.js";
import { boardBySlug } from "./_portal_channels.js";
import { alert, ensureTg, tgSend, tgSettings } from "./_telegram.js";
import { humanSql } from "./_bots.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const mins = (t) => (t >= 120 ? `${Math.floor(t / 60)} min ${t % 60 ? (t % 60) + " s" : ""}`.trim() : t >= 60 ? `1 min${t % 60 ? " " + (t % 60) + " s" : ""}` : `${t} s`);

export function summarizeTraffic(rows, pageKey) {
  const vids = new Set();
  const pages = new Map();
  const geo = new Map();
  for (const r of rows || []) {
    if (r.vid) vids.add(r.vid);
    const page = String(pageKey(r) || "/").slice(0, 80);
    pages.set(page, (pages.get(page) || 0) + 1);
    const place = [r.country, r.region, r.city].map((x) => String(x || "").trim()).filter(Boolean).join(", ") || "Unknown";
    geo.set(place, (geo.get(place) || 0) + 1);
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, 5);
  return { hits: (rows || []).length, visitors: vids.size, pages: top(pages), geo: top(geo) };
}

function linesOf(pairs, empty) {
  return pairs.length ? pairs.map(([name, n]) => `• ${name} — ${n}`).join("\n") : `• ${empty}`;
}
function block(title, sub, summary) {
  const pages = summary.pages.length ? summary.pages.map(([name, n]) => `• ${name} — ${n} hit${n === 1 ? "" : "s"}`).join("\n") : "• none yet";
  return `${title}\n${sub}\nHits: ${summary.hits} · Unique visitors: ${summary.visitors}\nTop pages:\n${pages}\nGeography (country, region, city):\n${linesOf(summary.geo, "none yet")}`;
}

export function formatAnalyticsReport(env, { days, workerpool, portals }) {
  const label = Number(days) === 1 ? "last 24 hours" : `last ${days} days`;
  const wp = block("WorkerPool · workerpool.ca", "info@workerpool.ca", workerpool);
  const rest = (portals || []).map((p) => block(`${p.name} · ${p.host}`, p.email, p.summary)).join("\n\n");
  return `📊 Visitor analytics · ${label}\n\n${wp}\n\n${rest}\n\nAdmin → Analytics, and Admin → Job Network → 4-portal analytics:\n${site(env)}/admin/`;
}

export function digestSlot(now = new Date()) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const hour = parseInt(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", hour: "numeric", hourCycle: "h23" }).format(now), 10);
  return { day, hour };
}

async function rows(env, sql, since) {
  try {
    const r = await env.DB.prepare(sql).bind(since).all();
    return (r && r.results) || [];
  } catch { return []; }
}

export async function loadAnalyticsReport(env, days) {
  const span = Math.min(3650, Math.max(1, parseInt(days, 10) || 1));
  const since = new Date(Date.now() - span * 864e5).toISOString();
  try { const { ensureVisitBotCols } = await import("./_bots.js"); await ensureVisitBotCols(env); } catch { /* counted as before */ }
  const wpRows = await rows(env, `SELECT vid, page, country, region, city FROM visits WHERE t >= ?1 AND (page IS NULL OR page <> 'admin') AND ${humanSql()}`, since);
  let jn = [];
  try {
    const { ensureJobs } = await import("./_jobs.js");
    await ensureJobs(env);
    try { const { ensureVisitBotColumns } = await import("./_jn_admin.js"); await ensureVisitBotColumns(env); } catch { /* counted as before */ }
    jn = await rows(env, `SELECT vid, portal, page, path, country, region, city FROM jn_visits WHERE t >= ?1 AND ${humanSql()}`, since);
  } catch { jn = []; }
  const portals = PORTAL_ORDER.map((slug) => {
    const p = PORTALS[slug];
    return {
      slug, name: p.name, host: p.host, email: p.email,
      summary: summarizeTraffic(jn.filter((r) => r.portal === slug), (r) => r.path || r.page || "/"),
    };
  });
  return { days: span, workerpool: summarizeTraffic(wpRows, (r) => r.page || "/"), portals };
}

export async function pushAnalyticsReport(env, { days = 1, force = false, now = new Date() } = {}) {
  if (!env.DB) return { ok: false, error: "Database not connected." };
  const s = await tgSettings(env);
  if (!s.token || !s.chat) return { ok: false, error: "Connect Telegram first (Admin → Phone alerts)." };
  if (!force && !s.events.analytics) return { ok: true, skipped: "analytics alerts are off" };
  const loaded = await loadAnalyticsReport(env, days);
  const text = formatAnalyticsReport(env, loaded);
  const sent = await tgSend(env, text, s);
  if (!sent) return { ok: false, error: "Telegram didn't deliver the report. If you blocked or deleted the bot, connect again." };
  return { ok: true, sent: true, at: now.toISOString() };
}

// Once a day after 7 a.m. Edmonton time. Safe to call often (the 3-hourly esign tick does).
export async function analyticsDigest(env, now = new Date()) {
  if (!env.DB) return { ok: true, skipped: "no database" };
  const { day, hour } = digestSlot(now);
  if (hour < 7) return { ok: true, skipped: "too early" };
  await ensureTg(env);
  // the same daily report as an admin push notification (Analytics tab), whether or not Telegram is set up
  const pkey = "an-push:" + day;
  if (!(await env.DB.prepare(`SELECT at FROM tg_log WHERE k = ?1`).bind(pkey).first())) {
    await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 1) ON CONFLICT(k) DO NOTHING`).bind(pkey, now.toISOString()).run();
    try { const { adminEventText } = await import("./_admin_push.js"); await adminEventText(env, "analytics", formatAnalyticsReport(env, await loadAnalyticsReport(env, 1)), { tag: "an-digest" }); } catch { /* never blocks */ }
  }
  const key = "an-digest:" + day;
  const row = await env.DB.prepare(`SELECT at FROM tg_log WHERE k = ?1`).bind(key).first();
  if (row) return { ok: true, skipped: "already sent today" };
  const r = await pushAnalyticsReport(env, { days: 1, now });
  if (r.sent) await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 1) ON CONFLICT(k) DO UPDATE SET at = excluded.at, n = tg_log.n + 1`).bind(key, now.toISOString()).run();
  return r;
}

export function formatPortalDwell(board, { page, path, where, dev, src, earlier, dur, vid }) {
  const spent = Math.min(86400, Math.max(0, parseInt(dur, 10) || 0));
  return [
    `👀 ${board.name} · visitor reading for ${mins(spent)}`,
    `${board.email} · ${board.host}`,
    `🌐 ${page || "page"}${path ? ` (${path})` : ""}`,
    "📌 Whole page",
    `📍 ${where || "location unknown"} · ${dev || "device?"} · from ${src || "Direct"}`,
    earlier ? `🔁 Returning visitor (${earlier} earlier page view${earlier === 1 ? "" : "s"})` : "🆕 First visit",
    `⏱ ${mins(spent)} on the page so far`,
    ...(vid ? [`🔎 This visitor: https://workerpool.ca/admin/#visitor=${vid}`] : []),
  ].join("\n");
}

// One alert per visit, the same visitor on a board at most once every 6 hours, and at most 30 an hour.
// Uses its own counter (jndwcap) so WorkerPool's dwell cap is unchanged.
export async function portalDwellAlert(env, { portal, page, path, dur, vid, visitId, cf, dev, src }) {
  try {
    const board = boardBySlug(portal);
    if (!board || !env.DB) return false;
    const spent = Math.min(86400, Math.max(0, parseInt(dur, 10) || 0));
    if (spent < 60) return false;
    await ensureTg(env);
    const now = new Date(), hour = now.toISOString().slice(0, 13);
    const keys = [`jndw:${visitId}`, `jndwv:${vid}:${portal}`];
    const seen = await env.DB.prepare(`SELECT k, at FROM tg_log WHERE k IN (?1, ?2)`).bind(...keys).all();
    if ((seen.results || []).some((r) => r.k === keys[0] || Date.now() - Date.parse(r.at) < 6 * 3600e3)) return false;
    const cap = await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 1) ON CONFLICT(k) DO UPDATE SET n = tg_log.n + 1 RETURNING n`).bind(`jndwcap:${hour}`, now.toISOString()).first();
    if (cap && cap.n > 30) return false;
    for (const k of keys) await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 1) ON CONFLICT(k) DO UPDATE SET at = excluded.at, n = tg_log.n + 1`).bind(k, now.toISOString()).run();
    const before = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jn_visits WHERE vid = ?1 AND id != ?2`).bind(vid, visitId).first();
    const earlier = before && before.n ? before.n : 0;
    const where = [cf && cf.city, cf && cf.region, cf && cf.country].filter(Boolean).join(", ");
    return await alert(env, "dwell", formatPortalDwell(board, { page, path, where, dev, src, earlier, dur: spent, vid }));
  } catch { return false; }
}
