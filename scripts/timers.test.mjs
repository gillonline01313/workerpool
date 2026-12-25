// Important Timelines (functions/api/timers) on an in-memory database.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/timers/[[path]].js";
const KEY = "k".repeat(20), db = new DatabaseSync(":memory:");
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a; return st; }, async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; }, async run() { return { meta: { changes: Number(db.prepare(sql).run(...v).changes) } }; } }; return st; };
const env = { ADMIN_KEY: KEY, DB: { prepare, async batch(l) { for (const s of l) await s.run(); } } }, at = (d) => new Date(Date.now() + d * 864e5).toISOString();
const api = async (p, b, k = KEY) => { const r = await onRequest({ env, params: { path: [p.split("?")[0]] }, request: new Request("https://workerpool.ca/api/timers/" + p, { method: b ? "POST" : "GET", headers: { "x-admin-key": k }, body: b ? JSON.stringify(b) : undefined }) }); return { s: r.status, ...(await r.json()) }; };
test("admin only", async () => assert.equal((await api("list", null, "x")).s, 401));
test("name, kind and date are needed", async () => { for (const b of [{ kind: "a", due: at(1) }, { client: "a", due: at(1) }, { client: "a", kind: "b", due: "soon" }]) assert.equal((await api("save", b)).s, 400); });
test("nearest first, edit keeps the start, done and restart", async () => {
  await api("save", { client: "Far", kind: "PNP", due: at(50) }); const { id } = await api("save", { client: "Near", kind: "Restoration of status", due: at(3) }); await api("save", { client: "Late", kind: "Medical", due: at(-1) });
  let r = (await api("list")).rows; assert.deepEqual(r.map((x) => x.client), ["Late", "Near", "Far"]); assert.equal((await api("badge")).n, 2);
  const start = r[1].start; await api("save", { id, client: "Near", kind: "Restoration of status", start, due: at(60) }); r = (await api("list")).rows; assert.equal(r[2].client, "Near"); assert.equal(r[2].start, start);
  await api("done", { id }); assert.equal((await api("list")).rows.length, 2); assert.equal((await api("list?done=1")).rows[0].id, id);
  await api("done", { id, done: false }); assert.equal((await api("list")).rows.length, 3); await api("delete", { id }); assert.equal((await api("list")).rows.length, 2);
});
const { timersTick } = await import("../functions/_timers.js");
const posts = []; globalThis.fetch = async (u, o) => { posts.push({ u: String(u), b: o && o.body }); return new Response('{"ok":true,"result":{"message_id":1}}'); };
const events = () => db.prepare("SELECT title, body, url FROM admin_events WHERE tab = 'timers' ORDER BY id").all();
test("alerts: sent once when due, past ones skipped, done timers stay quiet", async () => {
  const due = at(7), soon = new Date(Date.now() + 60000).toISOString(), a = (n, u, t) => ({ n, u, at: t });
  const { id } = await api("save", { client: "Asha Sample", kind: "Restoration of status", due, tz: "America/Regina", alerts: [a(30, "days", at(-23)), a(1, "weeks", soon), a(20, "minutes", at(6.98))] });
  let r = (await api("list")).rows.find((x) => x.id === id); assert.deepEqual(r.alerts.map((x) => x.sent), ["passed", null, null]);
  assert.equal(await timersTick(env), 0); assert.equal(await timersTick(env, Date.now() + 61000), 1); assert.equal(await timersTick(env, Date.now() + 62000), 0);
  assert.equal(events().length, 1); assert.match(events()[0].title, /1 week left: Asha Sample/); assert.match(events()[0].body, /Restoration of status\nDeadline: /); assert.equal(events()[0].url, "/admin/#tab=timers");
  await api("done", { id }); assert.equal(await timersTick(env, Date.now() + 8 * 864e5), 0);
  await api("done", { id, done: false }); assert.equal(await timersTick(env, Date.now() + 6.99 * 864e5), 1); assert.match(events()[1].title, /20 minutes left/);
});
test("several overdue at once: one message; bad alerts refused; delete clears them", async () => {
  const x = (n, u, t) => ({ n, u, at: at(t) }), { id } = await api("save", { client: "Ravi Test", kind: "PNP deadline", due: at(3), alerts: [x(2, "days", 1), x(1, "days", 2)] }), before = events().length;
  assert.equal(await timersTick(env, Date.now() + 2.5 * 864e5), 1); assert.equal(events().length, before + 1); assert.match(events().at(-1).title, /12 hours left/);
  for (const b of [[{ n: 0, u: "days", at: at(1) }], [{ n: 1, u: "years", at: at(1) }], [{ n: 1, u: "days", at: at(9) }]]) assert.equal((await api("save", { client: "a", kind: "b", due: at(5), alerts: b })).s, 400);
  await api("delete", { id }); assert.equal(db.prepare("SELECT COUNT(*) n FROM client_timer_alerts WHERE timer_id = ?").get(id).n, 0);
});
test("tick needs no key and gives nothing away", async () => assert.deepEqual(await api("tick", {}, ""), { s: 200, ok: true, sent: 0 }));
test("usual alerts are kept for every device", async () => {
  assert.equal((await api("list")).usual, null); assert.equal((await api("usual", { list: [{ n: 0, u: "days" }] })).s, 400);
  await api("usual", { list: [{ n: 2, u: "weeks" }], time: "08:15" }); assert.deepEqual((await api("list")).usual, { list: [{ n: 2, u: "weeks", rep: null }], time: "08:15" });
});
test("repeating alerts: each one is sent, with the time really left", async () => {
  const due = at(10), D = Date.parse(due), t = (d) => new Date(D - d * 864e5).toISOString(), rep = { n: 1, u: "days", x: 3 };
  const { id } = await api("save", { client: "Rep Sample", kind: "Restoration of status", due, alerts: [{ n: 7, u: "days", at: t(7), rep, more: [t(6), t(5), t(4)] }] }), before = events().length;
  let a = (await api("list")).rows.find((x) => x.id === id).alerts; assert.equal(a.length, 1); assert.deepEqual(a[0].rep, rep); assert.equal(a[0].more.length, 3);
  for (const d of [7, 6, 5, 4]) assert.equal(await timersTick(env, D - d * 864e5 + 50000), 1); assert.equal(await timersTick(env, D - 3 * 864e5), 0);
  assert.deepEqual(events().slice(before).map((e) => e.title.match(/(\d+ days) left/)[1]), ["7 days", "6 days", "5 days", "4 days"]);
  for (const bad of [{ rep: { n: 0, u: "days", x: 1 }, more: [t(6)] }, { rep, more: [t(-1)] }]) assert.equal((await api("save", { client: "a", kind: "b", due, alerts: [{ n: 7, u: "days", at: t(7), ...bad }] })).s, 400);
});
test("personal events: same tool, kept apart from clients' deadlines", async () => {
  const P = { board: "personal" }, n0 = (await api("list")).rows.length, b0 = (await api("badge")).n, soon = new Date(Date.now() + 60000).toISOString();
  const { id } = await api("save", { ...P, client: "Mom's birthday", kind: "Birthday", due: at(2), alerts: [{ n: 1, u: "days", at: soon }] });
  assert.equal((await api("list")).rows.length, n0); assert.equal((await api("badge")).n, b0); assert.equal((await api("badge?board=personal")).n, 1);
  assert.deepEqual((await api("list?board=personal")).rows.map((x) => x.client), ["Mom's birthday"]);
  assert.equal((await api("list?board=personal")).usual, null); await api("usual", { ...P, list: [{ n: 3, u: "days" }] });
  assert.equal((await api("list")).usual.list[0].n, 2); assert.equal((await api("list?board=personal")).usual.list[0].n, 3);
  const before = events().length; assert.equal(await timersTick(env, Date.now() + 61000), 1); assert.equal(events().length, before);
  const e = db.prepare("SELECT title, body, url FROM admin_events WHERE tab = 'personal'").all(); assert.equal(e.length, 1); assert.match(e[0].title, /1 day left: Mom's birthday/); assert.match(e[0].body, /Birthday\nDate: /); assert.equal(e[0].url, "/admin/#tab=personal");
  await api("save", { ...P, id, client: "Mom's 60th", kind: "Birthday", due: at(3) }); assert.equal((await api("list?board=personal")).rows[0].client, "Mom's 60th");
  await api("done", { ...P, id }); assert.equal((await api("list?done=1&board=personal")).rows.length, 1); assert.ok(!(await api("list?done=1")).rows.some((x) => x.id === id));
  assert.equal((await api("save", { ...P, kind: "a", due: at(1) })).error, "Enter the event.");
});
