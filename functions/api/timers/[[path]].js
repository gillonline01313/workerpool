// Admin → Important Timelines (admin/timers.js): countdowns to clients' deadlines. WorkerPool admin only (x-admin-key).
//   GET  list             → { rows }: open timers, nearest deadline first (?done=1: finished ones, newest first)
//   GET  badge            → { n }: open timers overdue or due within 7 days
//   POST save {id?, client, kind, start, due, all_day, note, tz, alert_time, alerts: [{n, u, at, rep?, more?: [repeat times]}]}   start / due / at: ISO times
//   POST usual {list: [{n, u}], time}   the alerts every new timer starts with
//   POST done {id, done}  finished, or back to counting
//   POST delete {id}
//   POST tick    no key: sends the alerts that are due and nothing else (called every minute by cron/timers.js)
// Personal Timelines is the same with board=personal (in the address for GET, in the body for POST); the two lists never mix.
// Tables and the alert sending: functions/_timers.js.
import { json, readJson, str } from "../../_lib.js";
import { scopeOf } from "../../_scope.js";
import { sweepDrops } from "../../_drop.js";
import { timersTables as table, timersTick, UNITS, MAX_ALERTS, MAX_REPEATS, cleanRep } from "../../_timers.js";

const iso = (v) => { const t = typeof v === "string" ? Date.parse(v) : NaN; return t > 0 && t < 4102444800000 ? new Date(t).toISOString() : ""; };   // up to 2100
const usualKey = (board) => (board ? "usual_" + board : "usual");
const line = (v, n) => str(v, n).replace(/\s+/g, " ").trim();

export async function onRequest({ request, env, params }) {
  const route = (params.path || []).join("/"), m = request.method, url = new URL(request.url);
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  if (route === "tick" && m === "POST") {
    try { await sweepDrops(env); } catch (e) { console.error("drop sweep", e && e.message); }   // unopened secure drops past their end date
    const n = await timersTick(env); return json({ ok: true, sent: n }); }
  const sc = await scopeOf(request, env);
  if (!sc || !sc.admin) return json({ ok: false, error: "Wrong admin key." }, 401);
  await table(env);
  const now = new Date().toISOString();
  const which = (v) => (v === "personal" ? "personal" : ""), board = which(url.searchParams.get("board"));
  if (m === "GET" && route === "list") {
    const sql = url.searchParams.get("done") === "1" ? `done_at IS NOT NULL ORDER BY done_at DESC LIMIT 100` : `done_at IS NULL ORDER BY due, client LIMIT 500`;
    const rows = (await env.DB.prepare(`SELECT id, client, kind, start, due, all_day, note, alert_time, done_at FROM client_timers WHERE COALESCE(board, '') = ?1 AND ${sql}`).bind(board).all()).results;
    const al = (await env.DB.prepare(`SELECT id, timer_id, n, u, at, sent, rep, parent FROM client_timer_alerts ORDER BY parent IS NOT NULL, at`).all()).results, by = {}, base = {};
    for (const { id: aid, timer_id, parent, rep, ...a } of al) {
      if (parent) { if (base[parent]) base[parent].more.push({ at: a.at, sent: a.sent }); continue; }
      base[aid] = { ...a, rep: rep ? JSON.parse(rep) : null, more: [] }; (by[timer_id] = by[timer_id] || []).push(base[aid]);
    }
    const t = await env.DB.prepare(`SELECT v FROM client_timer_meta WHERE k = 'tick'`).first();
    const us = await env.DB.prepare(`SELECT v FROM client_timer_meta WHERE k = ?1`).bind(usualKey(board)).first();
    return json({ ok: true, usual: us ? JSON.parse(us.v) : null, rows: rows.map((r) => ({ ...r, alerts: by[r.id] || [] })), tick: t ? t.v : null, now });
  }
  if (m === "GET" && route === "badge") {
    const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM client_timers WHERE COALESCE(board, '') = ?2 AND done_at IS NULL AND due <= ?1`).bind(new Date(Date.now() + 7 * 864e5).toISOString(), board).first();
    return json({ ok: true, n: r.n });
  }
  if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const b = (await readJson(request, 20000)) || {}, id = str(b.id, 60), mine = which(b.board);
  if (route === "usual") {
    const L = Array.isArray(b.list) ? b.list.slice(0, MAX_ALERTS).map((a) => ({ n: Math.floor(+(a && a.n)), u: a && a.u, rep: cleanRep(a && a.rep) })) : null;
    if (!L || L.some((a) => !(a.n >= 1 && a.n <= 999) || !Object.hasOwn(UNITS, a.u) || a.rep === undefined)) return json({ ok: false, error: "Check the alerts: each one needs a number from 1 to 999 and a unit." }, 400);
    const usual = { list: L, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || "") ? b.time : "09:00" };
    await env.DB.prepare(`INSERT INTO client_timer_meta (k, v) VALUES (?2, ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(JSON.stringify(usual), usualKey(mine)).run();
    return json({ ok: true, usual });
  }
  if (route === "save") {
    const client = line(b.client, 120), kind = line(b.kind, 80), due = iso(b.due);
    let start = iso(b.start) || now;
    if (!client) return json({ ok: false, error: mine ? "Enter the event." : "Enter the client's name." }, 400);
    if (!kind) return json({ ok: false, error: mine ? "Choose the kind of event." : "Choose the kind of timeline." }, 400);
    if (!due) return json({ ok: false, error: mine ? "Enter the event date." : "Enter the deadline date." }, 400);
    if (start > due) start = due;
    const note = str(b.note, 1000).trim(), day = b.all_day === false ? 0 : 1;
    const alerts = [], seen = new Set();
    for (const a of (Array.isArray(b.alerts) ? b.alerts : []).slice(0, MAX_ALERTS)) {
      const n = Math.floor(+(a && a.n)), at = iso(a && a.at), k = n + (a && a.u);
      if (!(n >= 1 && n <= 999) || !Object.hasOwn(UNITS, a.u) || !at || at > due) return json({ ok: false, error: "Check the alerts: each one needs a number from 1 to 999 and a unit." }, 400);
      const rep = cleanRep(a.rep), more = rep ? [...new Set((Array.isArray(a.more) ? a.more : []).slice(0, MAX_REPEATS).map(iso))] : [];
      if (rep === undefined || more.some((t) => !t || t <= at || t > due)) return json({ ok: false, error: "Check how the alerts repeat." }, 400);
      if (!seen.has(k)) { seen.add(k); alerts.push({ id: crypto.randomUUID(), n, u: a.u, at, rep, more }); }
    }
    const tz = line(b.tz, 60), atime = /^([01]\d|2[0-3]):[0-5]\d$/.test(b.alert_time || "") ? b.alert_time : "09:00";
    // An alert whose time has already gone by is kept on the list but never sent.
    const extras = (tid) => [env.DB.prepare(`UPDATE client_timers SET tz = ?1, alert_time = ?2 WHERE id = ?3`).bind(tz, atime, tid), env.DB.prepare(`DELETE FROM client_timer_alerts WHERE timer_id = ?1`).bind(tid),
      ...alerts.flatMap((a) => [[a.id, a.at, a.rep ? JSON.stringify(a.rep) : null, null], ...a.more.map((t) => [crypto.randomUUID(), t, null, a.id])].map(([aid, at, rep, parent]) =>
        env.DB.prepare(`INSERT INTO client_timer_alerts (id, timer_id, n, u, at, sent, rep, parent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`).bind(aid, tid, a.n, a.u, at, at <= now ? "passed" : null, rep, parent)))];
    if (id) {
      const r = await env.DB.prepare(`UPDATE client_timers SET client = ?1, kind = ?2, start = ?3, due = ?4, all_day = ?5, note = ?6, updated = ?7 WHERE id = ?8`).bind(client, kind, start, due, day, note, now, id).run();
      if (!r.meta.changes) return json({ ok: false, error: "That timer was deleted." }, 404);
      await env.DB.batch(extras(id));
      return json({ ok: true, id });
    }
    const nid = crypto.randomUUID();
    await env.DB.batch([env.DB.prepare(`INSERT INTO client_timers (id, client, kind, start, due, all_day, note, created, updated, board) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9)`).bind(nid, client, kind, start, due, day, note, now, mine || null), ...extras(nid)]);
    return json({ ok: true, id: nid });
  }
  if (route === "done") {
    if (b.done === false) await env.DB.prepare(`UPDATE client_timer_alerts SET sent = 'passed' WHERE timer_id = ?1 AND sent IS NULL AND at <= ?2`).bind(id, now).run();   // restarted: no burst of old alerts
    await env.DB.prepare(`UPDATE client_timers SET done_at = ?1, updated = ?2 WHERE id = ?3`).bind(b.done === false ? null : now, now, id).run();
    return json({ ok: true });
  }
  if (route === "delete") { await env.DB.batch([env.DB.prepare(`DELETE FROM client_timer_alerts WHERE timer_id = ?1`).bind(id), env.DB.prepare(`DELETE FROM client_timers WHERE id = ?1`).bind(id)]); return json({ ok: true }); }
  return json({ ok: false, error: "Not found." }, 404);
}
