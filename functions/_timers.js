// Important Timelines and Personal Timelines (admin/timers.js; client_timers.board: NULL = clients, "personal"): tables, and the phone alerts before each deadline.
// timersTick runs every minute (Cloudflare Worker workerpool-timers, cron/timers.js) and sends what is due: an admin push
// notification and, when connected, a Telegram message. Each alert is claimed first, so two runs never send it twice.
import { alert } from "./_telegram.js";

export const UNITS = { minutes: "minute", hours: "hour", days: "day", weeks: "week", months: "month" };
export const MAX_ALERTS = 10, MAX_REPEATS = 60;
// An alert may repeat: rep = { n, u, x }: every n units, x more times (0 = until the deadline). Each repeat is a row of its
// own (parent = the alert it belongs to), worked out in the admin's own time zone by admin/timers.js.
export const cleanRep = (r) => { if (!r) return null; const n = Math.floor(+r.n), x = Math.floor(+r.x); return n >= 1 && n <= 99 && Object.hasOwn(UNITS, r.u) && r.u !== "minutes" && x >= 0 && x <= MAX_REPEATS ? { n, u: r.u, x } : undefined; };
let ready = null;
export async function timersTables(env) {
  if (ready === env.DB) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS client_timers (id TEXT PRIMARY KEY, client TEXT NOT NULL, kind TEXT NOT NULL, start TEXT NOT NULL, due TEXT NOT NULL, all_day INTEGER DEFAULT 1, note TEXT, done_at TEXT, created TEXT, updated TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS client_timer_alerts (id TEXT PRIMARY KEY, timer_id TEXT NOT NULL, n INTEGER NOT NULL, u TEXT NOT NULL, at TEXT NOT NULL, sent TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS client_timer_alerts_due ON client_timer_alerts (sent, at)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS client_timer_meta (k TEXT PRIMARY KEY, v TEXT)`),
  ]);
  for (const c of ["client_timers ADD COLUMN tz TEXT", "client_timers ADD COLUMN alert_time TEXT", "client_timers ADD COLUMN board TEXT", "client_timer_alerts ADD COLUMN rep TEXT", "client_timer_alerts ADD COLUMN parent TEXT"]) { try { await env.DB.prepare(`ALTER TABLE ${c}`).run(); } catch (e) { if (!/duplicate column/i.test(e.message)) throw e; } }
  ready = env.DB;
}
const plural = (n, u) => `${n} ${UNITS[u]}${n === 1 ? "" : "s"}`;
export function leftText(a, due, now) {
  const onTime = now - Date.parse(a.at) < 3600e3;
  if (onTime && !a.parent) return plural(a.n, a.u);   // in the words it was set with
  const m = Math.max(1, Math.round((Date.parse(due) - (onTime ? Date.parse(a.at) : now)) / 60000));
  return m < 120 ? plural(m, "minutes") : m < 2880 ? plural(Math.floor(m / 60), "hours") : plural(Math.floor(m / 1440), "days");
}
function dueText(t) {
  const o = { month: "short", day: "numeric", year: "numeric", ...(t.all_day ? {} : { hour: "numeric", minute: "2-digit" }) };
  try { return new Date(t.due).toLocaleString("en-CA", { ...o, timeZone: t.tz || "America/Regina" }); } catch (e) { return new Date(t.due).toLocaleString("en-CA", { ...o, timeZone: "America/Regina" }); }
}
export async function timersTick(env, now = Date.now()) {
  await timersTables(env);
  const iso = new Date(now).toISOString();
  await env.DB.prepare(`INSERT INTO client_timer_meta (k, v) VALUES ('tick', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(iso).run();
  const rows = (await env.DB.prepare(`SELECT a.id, a.timer_id, a.n, a.u, a.at, a.parent, t.client, t.kind, t.due, t.all_day, t.tz, t.board FROM client_timer_alerts a JOIN client_timers t ON t.id = a.timer_id
    WHERE a.sent IS NULL AND a.at <= ?1 AND t.done_at IS NULL ORDER BY a.at DESC LIMIT 100`).bind(iso).all()).results;
  const told = new Set(); let n = 0;
  for (const a of rows) {
    const got = await env.DB.prepare(`UPDATE client_timer_alerts SET sent = ?1 WHERE id = ?2 AND sent IS NULL`).bind(iso, a.id).run();
    if (!got.meta.changes || told.has(a.timer_id)) continue;   // several due at once for one timer: only the latest is sent
    told.add(a.timer_id);
    const over = Date.parse(a.due) <= now, mine = a.board === "personal", tab = mine ? "personal" : "timers";
    const text = `⏰ ${over ? (mine ? "Event time" : "Deadline passed") : leftText(a, a.due, now) + " left"}: ${a.client}\n${a.kind}\n${mine ? "Date" : "Deadline"}: ${dueText(a)}\n\n${env.SITE_URL || "https://workerpool.ca"}/admin/#tab=${tab}`;
    await alert(env, tab, text, { push: { tag: "timer-" + a.timer_id } });
    n++;
  }
  return n;
}
