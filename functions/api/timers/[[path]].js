// Admin → Important Timelines (admin/timers.js): countdowns to clients' deadlines. WorkerPool admin only (x-admin-key).
//   GET  list             → { rows }: open timers, nearest deadline first (?done=1: finished ones, newest first)
//   GET  badge            → { n }: open timers overdue or due within 7 days
//   POST save {id?, client, kind, start, due, all_day, note}   start / due: ISO times
//   POST done {id, done}  finished, or back to counting
//   POST delete {id}
// Table client_timers is created automatically.
import { json, readJson, str } from "../../_lib.js";
import { scopeOf } from "../../_scope.js";

let ready = null;
async function table(env) {
  if (ready === env.DB) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS client_timers (id TEXT PRIMARY KEY, client TEXT NOT NULL, kind TEXT NOT NULL, start TEXT NOT NULL, due TEXT NOT NULL, all_day INTEGER DEFAULT 1, note TEXT, done_at TEXT, created TEXT, updated TEXT)`).run();
  ready = env.DB;
}
const iso = (v) => { const t = typeof v === "string" ? Date.parse(v) : NaN; return t > 0 && t < 4102444800000 ? new Date(t).toISOString() : ""; };   // up to 2100
const line = (v, n) => str(v, n).replace(/\s+/g, " ").trim();

export async function onRequest({ request, env, params }) {
  const route = (params.path || []).join("/"), m = request.method, url = new URL(request.url);
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  const sc = await scopeOf(request, env);
  if (!sc || !sc.admin) return json({ ok: false, error: "Wrong admin key." }, 401);
  await table(env);
  const now = new Date().toISOString();
  if (m === "GET" && route === "list") {
    const sql = url.searchParams.get("done") === "1" ? `done_at IS NOT NULL ORDER BY done_at DESC LIMIT 100` : `done_at IS NULL ORDER BY due, client LIMIT 500`;
    return json({ ok: true, rows: (await env.DB.prepare(`SELECT id, client, kind, start, due, all_day, note, done_at FROM client_timers WHERE ${sql}`).all()).results });
  }
  if (m === "GET" && route === "badge") {
    const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM client_timers WHERE done_at IS NULL AND due <= ?1`).bind(new Date(Date.now() + 7 * 864e5).toISOString()).first();
    return json({ ok: true, n: r.n });
  }
  if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const b = (await readJson(request, 20000)) || {}, id = str(b.id, 60);
  if (route === "save") {
    const client = line(b.client, 120), kind = line(b.kind, 80), due = iso(b.due);
    let start = iso(b.start) || now;
    if (!client) return json({ ok: false, error: "Enter the client's name." }, 400);
    if (!kind) return json({ ok: false, error: "Choose the kind of timeline." }, 400);
    if (!due) return json({ ok: false, error: "Enter the deadline date." }, 400);
    if (start > due) start = due;
    const note = str(b.note, 1000).trim(), day = b.all_day === false ? 0 : 1;
    if (id) {
      const r = await env.DB.prepare(`UPDATE client_timers SET client = ?1, kind = ?2, start = ?3, due = ?4, all_day = ?5, note = ?6, updated = ?7 WHERE id = ?8`).bind(client, kind, start, due, day, note, now, id).run();
      return r.meta.changes ? json({ ok: true, id }) : json({ ok: false, error: "That timer was deleted." }, 404);
    }
    const nid = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO client_timers (id, client, kind, start, due, all_day, note, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`).bind(nid, client, kind, start, due, day, note, now).run();
    return json({ ok: true, id: nid });
  }
  if (route === "done") { await env.DB.prepare(`UPDATE client_timers SET done_at = ?1, updated = ?2 WHERE id = ?3`).bind(b.done === false ? null : now, now, id).run(); return json({ ok: true }); }
  if (route === "delete") { await env.DB.prepare(`DELETE FROM client_timers WHERE id = ?1`).bind(id).run(); return json({ ok: true }); }
  return json({ ok: false, error: "Not found." }, 404);
}
