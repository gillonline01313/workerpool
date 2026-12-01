// Client history: tables, and the daily alert email (expiring documents, deadlines, status checks due).
// The email goes once a day to HISTORY_EMAIL or ADMIN_EMAIL; it rides on the cron Worker's 3-hourly call to /api/esign/tick.
import { sendEmail } from "./_lib.js";
import { alerts, today } from "../assets/history-rules.js";

let ready = false;
export async function ensureHistory(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fh_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, uci TEXT, dob TEXT, country TEXT, rcic TEXT, notes TEXT, created TEXT, updated TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fh_files (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, title TEXT, category TEXT, app_no TEXT, submitted TEXT, method TEXT,
      file_link TEXT, status TEXT DEFAULT 'submitted', status_date TEXT, decision TEXT, decision_date TEXT, response_note TEXT, follow_days INTEGER DEFAULT 30,
      next_check TEXT, expected TEXT, notes TEXT, created TEXT, updated TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS fh_files_client ON fh_files (client_id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fh_docs (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, file_id TEXT, kind TEXT DEFAULT 'document', doc_type TEXT, label TEXT,
      number TEXT, issued TEXT, expires TEXT, alert_off INTEGER DEFAULT 0, notes TEXT, name TEXT, size INTEGER, type TEXT, r2_key TEXT, uploaded TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS fh_docs_client ON fh_docs (client_id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fh_events (id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, file_id TEXT, at TEXT, kind TEXT, text TEXT, created TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS fh_events_client ON fh_events (client_id, at)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fh_meta (k TEXT PRIMARY KEY, v TEXT)`),
  ]);
  ready = true;
}

export async function historyAll(env) {
  const [c, f, d] = await Promise.all([
    env.DB.prepare(`SELECT * FROM fh_clients ORDER BY updated DESC`).all(),
    env.DB.prepare(`SELECT * FROM fh_files ORDER BY COALESCE(submitted, created) DESC`).all(),
    env.DB.prepare(`SELECT id, client_id, file_id, kind, doc_type, label, number, issued, expires, alert_off, notes, name, size, type, uploaded, (r2_key IS NOT NULL) AS has_file FROM fh_docs ORDER BY uploaded DESC`).all(),
  ]);
  return { clients: c.results, files: f.results, docs: d.results };
}

// Once a day after 7 a.m. Edmonton time. Safe to call often.
export async function historyDigest(env, force) {
  if (!env.DB) return { skipped: "no database" };
  await ensureHistory(env);
  const day = today().toISOString().slice(0, 10);
  const hour = parseInt(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const last = await env.DB.prepare(`SELECT v FROM fh_meta WHERE k = 'digest'`).first();
  if (!force && ((last && last.v === day) || hour < 7)) return { skipped: "already sent today or too early" };
  const { clients, files, docs } = await historyAll(env);
  const list = alerts(clients, files, docs).filter((a) => a.level !== "blue" || a.n <= 0);
  await env.DB.prepare(`INSERT INTO fh_meta (k, v) VALUES ('digest', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(day).run();
  if (!list.length) return { sent: false, alerts: 0 };
  const sect = (lv, title) => { const xs = list.filter((a) => a.level === lv); return xs.length ? `${title}\n${xs.map((a) => `• ${a.client}: ${a.text}${a.tip ? "\n  " + a.tip : ""}`).join("\n")}\n\n` : ""; };
  const to = env.HISTORY_EMAIL || env.ADMIN_EMAIL;
  const ok = await sendEmail(env, to, `Client history: ${list.length} item${list.length === 1 ? "" : "s"} need attention`,
    `${sect("red", "ACT NOW")}${sect("amber", "COMING UP")}${sect("blue", "STATUS CHECKS DUE")}Open admin → Client history: ${env.SITE_URL || "https://workerpool.ca"}/admin/#history`);
  return { sent: ok, alerts: list.length };
}
