// How many times a client opened their intake form (functions/_intake_live.js countOpen). node --test scripts/intake-opens.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/intake/[[path]].js";
import { ensureIntake } from "../functions/_partners.js";
import { countOpen } from "../functions/_intake_live.js";
import { sha256hex } from "../functions/_lib.js";
const KEY = "k".repeat(20), db = new DatabaseSync(":memory:");
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a.map((x) => x ?? null); return st; }, async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; }, async run() { return { meta: { changes: Number(db.prepare(sql).run(...v).changes) } }; } }; return st; };
const env = { ADMIN_KEY: KEY, SITE_URL: "https://workerpool.ca", DB: { prepare, async batch(l) { for (const s of l) await s.run(); } } };
const call = async (path, body, headers) => { const u = new URL("https://workerpool.ca/api/intake/" + path); const r = await onRequest({ env, params: { path: u.pathname.split("/").slice(3) }, waitUntil() {}, request: new Request(u, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined }) }); return r.json(); };
const admin = (p, b) => call("admin/" + p, b, { "x-admin-key": KEY }), client = (p, b) => call(p, b, { cookie: COOKIE });
const row = async (id) => (await admin("list")).rows.find((r) => r.id === id);
let COOKIE = "";
db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, phone TEXT); INSERT INTO users VALUES ('u1','Asha Rai','a@example.com','1')`);
await ensureIntake(env);
db.exec(`INSERT INTO intake_invites (code, form_key, created, opens, first_open, last_open) VALUES ('old', 'wp-ext', '2026-01-01', 4, '2026-01-02', '2026-01-09');
  INSERT INTO intakes (id, user_id, form_key, invite_code, status, data, created, updated) VALUES ('o1','u1','wp-ext','old','draft','{}','2026-01-03','2026-01-08'), ('o2','u1','wp-ext',NULL,'draft','{}','2026-01-03','2026-01-08');
  INSERT INTO intakes (id, user_id, form_key, status, data, created, updated, copied) VALUES ('o3','u1','wp-ext','draft','{}','2026-01-03','2026-01-03','{"at":"2026-01-03"}');`);
await admin("list");   // creates the columns and fills in the forms from before counting

test("forms from before counting show what is known, marked as a minimum", async () => {
  const a = await row("o1"); assert.deepEqual([a.opens, a.opens_est, a.first_open, a.last_open, a.updated], [4, 1, "2026-01-02", "2026-01-09", "2026-01-08"]);
  const b = await row("o2"); assert.deepEqual([b.opens, b.opens_est, b.first_open, b.last_open], [1, 1, "2026-01-03", "2026-01-03"]);
  const c = await row("o3"); assert.deepEqual([c.opens, c.opens_est, c.first_open], [0, null, null]);
});
test("a new form: link visits, then each opening; refreshes and the admin don't count", async () => {
  const cols = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'sessions'").get();
  if (!cols) db.exec("CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, expires TEXT)");
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, 'u1', '2099-01-01')").run(await sha256hex("tok")); COOKIE = process.env.CK || "wp_s=tok";
  const code = (await admin("invite", { f: "wp-ext", label: "Asha" })).code;
  await call("link?i=" + code); await call("link?i=" + code);
  const s = await client("start", { i: code }); assert.ok(s.ok, JSON.stringify(s));
  assert.ok((await client("item?id=" + s.id)).ok);
  let r = await row(s.id); assert.equal(r.opens, 2); assert.ok(r.first_open <= r.last_open); assert.ok(!r.opens_est);
  await client("item?id=" + s.id); await admin("item?id=" + s.id); assert.equal((await row(s.id)).opens, 2);
  const first = r.first_open, later = Date.now() + 5 * 60e3; await countOpen(env, s.id, later);
  r = await row(s.id); assert.deepEqual([r.opens, r.first_open, r.last_open], [3, first, new Date(later).toISOString()]);
});
test("a form the team made from an earlier file counts from its first real opening", async () => {
  await client("item?id=o3"); const c = await row("o3"); assert.equal(c.opens, 1); assert.ok(c.first_open && c.first_open === c.last_open);
});
