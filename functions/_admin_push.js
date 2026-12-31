/* Admin push notifications (admin → 🔔 Notifications, and the admin app installed on a phone's home screen).
   Every admin event (intake forms, chats, emails, leads, payments, new draws …) is:
     1. logged in admin_events, so each admin tab shows a count of what's new since it was last opened, and
     2. pushed to every device that turned notifications on, unless that device switched the event's tab off.
   Works on its own: Telegram (admin → Phone alerts) doesn't need to be set up. Uses the site's Web Push keys from
   _flights.js (VAPID, made once and kept in D1). Never throws: a notification must not break the request behind it.
   Tables (created automatically): admin_push_subs, admin_events, admin_push_log (grouping). */
import { sendPush, vapid, ensureAlertTables } from "./_flights.js";

// Admin tab ids (data-t in admin/index.html) that can raise events, with their labels.
export const PUSH_TABS = {
  intake: "Intake forms", quick: "Temporary forms", wabot: "WhatsApp & Telegram bot (a client needs a reply)", cchat: "Chats", chat: "Live chat", inbox: "Mail (new emails)", leads: "Lead Desk",
  invoices: "Invoices", review: "Final review", fstatus: "File status", notices: "Client notices (client confirmed reading)", cards: "Card requests", esign: "eSign", students: "Student Pool",
  timers: "Important Timelines (deadline alerts)", personal: "Personal Timelines (event alerts)", submissions: "Candidates", interest: "Employer interest", scanner: "Scanner passes", payatt: "Payment attempts",
  jobs: "Job Network", partners: "Partners", b2b: "B2B applications", assessments: "Shared assessments", forum: "Forum", draws: "Latest draws",
  analytics: "Analytics (visitors reading a page, daily report)",
};
// Telegram alert switches (functions/_telegram.js EVENTS) → admin tab.
export const EVENT_TAB = {
  start: "intake", upload: "intake", submit: "intake", reopen: "intake", esign_signed: "esign", esign_done: "esign", esign_declined: "esign",
  chat_live: "chat", chat_client: "cchat", quick: "quick", wabot: "wabot", leads: "leads", invoice: "invoices", mail: "inbox", inquiry: "jobs",
  dwell: "analytics", analytics: "analytics", scanner: "scanner", review: "review", student: "students", cards: "cards", fstatus: "fstatus", timers: "timers", personal: "personal",
};
const DAYS_KEPT = 30;
const ready = new WeakSet();
export async function ensurePush(env) {
  if (!env.DB || ready.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS admin_push_subs (id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      label TEXT, off TEXT, created TEXT, last_ok TEXT, fails INTEGER DEFAULT 0)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS admin_events (id INTEGER PRIMARY KEY AUTOINCREMENT, tab TEXT NOT NULL, at TEXT NOT NULL, title TEXT, body TEXT, url TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS admin_events_at ON admin_events (at)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS admin_push_log (k TEXT PRIMARY KEY, at TEXT, n INTEGER DEFAULT 0)`),
  ]);
  await ensureAlertTables(env);   // flight_settings keeps the VAPID keys
  ready.add(env.DB);
}
const site = (env) => env.SITE_URL || "https://workerpool.ca";
const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);

// Turns a Telegram-style alert text into a notification: first line = title, the rest without links = body,
// the first admin link = where a tap opens (otherwise that tab).
export function fromText(env, text, tab) {
  const lines = String(text || "").split("\n");
  const title = (lines.shift() || "WorkerPool").trim();
  let url = "";
  const m = String(text).match(/https?:\/\/[^\s]*?(\/admin\/[^\s)]*)/);
  if (m) url = m[1];
  const body = lines.filter((l) => l.trim() && !/https?:\/\//.test(l) && !/^(↩️|📋 Open|📂|📄|🔗|Document links|Listen|Open \(24)/.test(l.trim()))
    .join("\n").replace(/\n{2,}/g, "\n").trim().slice(0, 400);
  return { title: title.slice(0, 120), body, url: url && url !== "/admin/" ? url : tabUrl(tab) };
}
export const tabUrl = (tab) => tab === "invoices" ? "/admin/invoices/" : tab === "inbox" ? "/admin/mail/" : `/admin/#tab=${tab}`;

/* Records one event and pushes it.
   tab: one of PUSH_TABS. title / body / url: what the notification shows and where a tap goes (an /admin/ path).
   group: { key, minutes } sends at most one push per key in that time (the event is still counted on the tab).
   tag: notifications with the same tag replace each other on the phone (default: the url).
   count: false only pushes (not counted on the tab). ttl: seconds it is still worth delivering. extra: more for sw.js (calls). */
export async function adminEvent(env, tab, { title, body = "", url = "", group = null, tag = "", count = true, ttl = 86400, extra = {} } = {}) {
  try {
    if (!env.DB || !PUSH_TABS[tab]) return false;
    await ensurePush(env);
    const now = new Date(), iso = now.toISOString();
    url = url && url.startsWith("/admin") ? url : tabUrl(tab);
    if (count) await env.DB.prepare(`INSERT INTO admin_events (tab, at, title, body, url) VALUES (?1, ?2, ?3, ?4, ?5)`)
      .bind(tab, iso, String(title || PUSH_TABS[tab]).slice(0, 160), String(body || "").slice(0, 500), url).run();
    if (Math.random() < 0.02) await env.DB.prepare(`DELETE FROM admin_events WHERE at < ?1`).bind(new Date(now - DAYS_KEPT * 864e5).toISOString()).run();
    let held = 0;
    if (group && group.key) {
      const k = "g:" + group.key, row = await env.DB.prepare(`SELECT at, n FROM admin_push_log WHERE k = ?1`).bind(k).first();
      if (row && now - Date.parse(row.at) < (group.minutes || 15) * 60000) {
        await env.DB.prepare(`UPDATE admin_push_log SET n = n + 1 WHERE k = ?1`).bind(k).run();
        return true;
      }
      held = row ? row.n || 0 : 0;
      await env.DB.prepare(`INSERT INTO admin_push_log (k, at, n) VALUES (?1, ?2, 0) ON CONFLICT(k) DO UPDATE SET at = excluded.at, n = 0`).bind(k, iso).run();
    }
    const subs = (await env.DB.prepare(`SELECT * FROM admin_push_subs`).all()).results
      .filter((s) => { try { return !JSON.parse(s.off || "[]").includes(tab); } catch { return true; } });
    if (!subs.length) return true;
    const payload = { title: String(title || PUSH_TABS[tab]).slice(0, 120), body: (String(body || "") + (held ? `\n(+${held} more since the last notification)` : "")).slice(0, 400),
      url, tag: tag || url, tab, at: iso, icon: "/assets/icon-192.png", ...extra };
    await Promise.allSettled(subs.map(async (s) => {
      const status = await Promise.race([sendPush(env, { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, ttl),
        new Promise((r) => setTimeout(() => r(0), 8000))]);
      if (status === 404 || status === 410) await env.DB.prepare(`DELETE FROM admin_push_subs WHERE id = ?1`).bind(s.id).run();
      else if (status >= 200 && status < 300) await env.DB.prepare(`UPDATE admin_push_subs SET last_ok = ?1, fails = 0 WHERE id = ?2`).bind(iso, s.id).run();
      else await env.DB.prepare(`UPDATE admin_push_subs SET fails = fails + 1 WHERE id = ?1`).bind(s.id).run();
    }));
    return true;
  } catch { return false; }
}
/* New draws → one push (Latest draws tab), whichever reader found them: "Refresh now" in admin, the GitHub reader
   (data/draws.json, shipped with each deploy) or a scheduled Worker. Called wherever the site reads the draws; the
   ids already announced are kept in site_data ('draws_seen') and swapped atomically, so a draw is announced once. */
export async function checkNewDraws(env, auto) {
  try {
    if (!env.DB || !auto || !Array.isArray(auto.draws) || !auto.draws.length) return false;
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS site_data (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated TEXT)`).run();
    const row = await env.DB.prepare(`SELECT v FROM site_data WHERE k = 'draws_seen'`).first();
    const ids = auto.draws.map((d) => d.id).filter(Boolean), now = new Date().toISOString();
    if (!row) { await env.DB.prepare(`INSERT OR IGNORE INTO site_data (k, v, updated) VALUES ('draws_seen', ?1, ?2)`).bind(JSON.stringify(ids), now).run(); return false; }   // first run: remember, don't announce the whole list
    let seen = []; try { seen = JSON.parse(row.v); } catch {}
    const had = new Set(seen), fresh = auto.draws.filter((d) => d.id && !had.has(d.id));
    if (!fresh.length) return false;
    const keep = [...new Set([...ids, ...seen])].slice(0, 3000);
    const r = await env.DB.prepare(`UPDATE site_data SET v = ?1, updated = ?2 WHERE k = 'draws_seen' AND v = ?3`).bind(JSON.stringify(keep), now, row.v).run();
    if (!(r.meta && r.meta.changes)) return false;   // another request announced them
    const recent = fresh.filter((d) => !d.date || Date.parse(d.date) > Date.now() - 45 * 864e5);   // a source re-listing old rounds isn't news
    if (!recent.length) return false;
    const line = (d) => `${d.program}${d.stream ? " · " + d.stream : ""}${d.invites ? " · " + d.invites + " invited" : ""}${d.score != null ? " · score " + d.score : ""} (${d.date})`;
    return adminEvent(env, "draws", { title: recent.length === 1 ? `🆕 New draw: ${recent[0].program}` : `🆕 ${recent.length} new draws`,
      body: recent.slice(0, 6).map(line).join("\n") + (recent.length > 6 ? `\n+${recent.length - 6} more` : ""), tag: "draws" });
  } catch { return false; }
}
// For the Telegram alert functions: same text as the Telegram message.
export function adminEventText(env, event, text, extra = {}) {
  const tab = EVENT_TAB[event];
  if (!tab) return Promise.resolve(false);
  return adminEvent(env, tab, { ...fromText(env, text, tab), ...extra });
}

/* ---- admin API (routes under /api/admin/push-*, admin key checked by the caller) ---- */
export async function pushRoute(env, route, b, method) {
  await ensurePush(env);
  if (route === "push-key") return { ok: true, key: (await vapid(env)).pub, tabs: PUSH_TABS };
  if (route === "push-subscribe" && method === "POST") {
    const sub = b && b.sub, keys = sub && sub.keys;
    if (!sub || !/^https:\/\//.test(sub.endpoint || "") || !keys || !keys.p256dh || !keys.auth) return { ok: false, error: "This browser didn't give a push subscription." };
    const id = await hex(sub.endpoint), off = JSON.stringify((Array.isArray(b.off) ? b.off : []).filter((t) => PUSH_TABS[t]));
    await env.DB.prepare(`INSERT INTO admin_push_subs (id, endpoint, p256dh, auth, label, off, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
      ON CONFLICT(id) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, off = excluded.off`)
      .bind(id, sub.endpoint, keys.p256dh, keys.auth, String(b.label || "").slice(0, 80), off, new Date().toISOString()).run();
    return { ok: true, id };
  }
  if (route === "push-settings" && method === "POST") {
    const id = await hex(String(b && b.endpoint || ""));
    const off = JSON.stringify((Array.isArray(b.off) ? b.off : []).filter((t) => PUSH_TABS[t]));
    const r = await env.DB.prepare(`UPDATE admin_push_subs SET off = ?1 WHERE id = ?2`).bind(off, id).run();
    return r.meta && r.meta.changes ? { ok: true } : { ok: false, error: "This device isn't subscribed. Turn notifications on first." };
  }
  if (route === "push-unsubscribe" && method === "POST") {
    if (b && b.id) await env.DB.prepare(`DELETE FROM admin_push_subs WHERE id = ?1`).bind(String(b.id).slice(0, 40)).run();
    else await env.DB.prepare(`DELETE FROM admin_push_subs WHERE id = ?1`).bind(await hex(String(b && b.endpoint || ""))).run();
    return { ok: true };
  }
  if (route === "push-devices") {
    const r = (await env.DB.prepare(`SELECT id, label, off, created, last_ok, fails FROM admin_push_subs ORDER BY created`).all()).results;
    return { ok: true, devices: r.map((d) => ({ ...d, off: JSON.parse(d.off || "[]") })) };
  }
  if (route === "push-test" && method === "POST") {
    const tab = PUSH_TABS[b && b.tab] ? b.tab : "draws";
    await adminEvent(env, tab, { title: "🔔 Test notification", body: `WorkerPool admin notifications are working (${PUSH_TABS[tab]}).`, tag: "test" });
    return { ok: true };
  }
  if (route === "push-events") {   // counts per tab since the times the browser last opened each tab
    const since = (b && b.since) || {}, oldest = new Date(Date.now() - DAYS_KEPT * 864e5).toISOString();
    const rows = (await env.DB.prepare(`SELECT tab, MAX(at) AS last, COUNT(*) AS n FROM admin_events WHERE at > ?1 GROUP BY tab`).bind(oldest).all()).results;
    const counts = {};
    for (const r of rows) {
      const s = typeof since[r.tab] === "string" ? since[r.tab] : oldest;
      if (r.last > s) counts[r.tab] = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM admin_events WHERE tab = ?1 AND at > ?2`).bind(r.tab, s).first()).n;
    }
    const recent = (await env.DB.prepare(`SELECT tab, at, title, body, url FROM admin_events ORDER BY id DESC LIMIT 40`).all()).results;
    return { ok: true, now: new Date().toISOString(), counts, recent };
  }
  return null;
}
