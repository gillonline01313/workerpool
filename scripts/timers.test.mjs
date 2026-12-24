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
