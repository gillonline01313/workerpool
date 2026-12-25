// Deleting intake forms of any status from admin (functions/api/intake). node --test scripts/intake-delete.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/intake/[[path]].js";
import { ensureIntake } from "../functions/_partners.js";
const KEY = "k".repeat(20), db = new DatabaseSync(":memory:"), files = new Map([["f1", 1]]);
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a.map((x) => x ?? null); return st; }, async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; }, async run() { return { meta: { changes: Number(db.prepare(sql).run(...v).changes) } }; } }; return st; };
const env = { ADMIN_KEY: KEY, SITE_URL: "https://workerpool.ca", DB: { prepare, async batch(l) { for (const s of l) await s.run(); } }, RESUMES: { async delete(k) { files.delete(k); } } };
const api = async (path, body, key = KEY) => { const r = await onRequest({ env, params: { path: ["admin", path] }, waitUntil() {}, request: new Request("https://workerpool.ca/api/intake/admin/" + path, { method: body ? "POST" : "GET", headers: { "x-admin-key": key }, body: body ? JSON.stringify(body) : undefined }) }); return { s: r.status, ...(await r.json()) }; };
db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, phone TEXT); INSERT INTO users VALUES ('u1','Asha','a@example.com','1')`);
await ensureIntake(env); await api("rcics"); await api("list");
const inv = async (label) => (await api("invite", { f: "trv-out", label })).code || (await api("invite", { f: "wp-ext", label })).code;
const start = (id, code, status = "draft") => db.prepare("INSERT INTO intakes (id, user_id, form_key, invite_code, status, data, created, updated) VALUES (?, 'u1', 'wp-ext', ?, ?, '{}', '2026-01-01', '2026-01-01')").run(id, code, status);
test("a sent form that wasn't started can be deleted, only by the admin", async () => {
  const c = await inv("Sample"); assert.ok(c); assert.equal((await api("invite-delete", { code: c }, "x")).s, 401);
  assert.equal((await api("invite-delete", { code: c })).ok, true); assert.ok(!(await api("list")).invites.some((v) => v.code === c)); assert.equal((await api("invite-delete", { code: c })).s, 404);
});
test("a started form isn't lost by deleting its link; a firm's link is refused", async () => {
  const c = await inv("Started"); start("i1", c); assert.equal((await api("invite-delete", { code: c })).s, 409); assert.equal((await api("list")).rows.length, 1);
  db.prepare("INSERT INTO intake_invites (code, form_key, created, partner_id) VALUES ('firm1', 'wp-ext', '2026-01-01', 'p1')").run(); assert.equal((await api("invite-delete", { code: "firm1" })).s, 404); assert.ok(db.prepare("SELECT 1 FROM intake_invites WHERE code = 'firm1'").get());
});
test("deleting a form of any status takes its files, messages and personal link, so it doesn't come back", async () => {
  for (const st of ["draft", "editing", "submitted"]) {
    const c = await inv("X " + st), id = "x" + st; start(id, c, st); files.set("k" + st, 1);
    db.prepare("INSERT INTO intake_docs (id, intake_id, r2_key) VALUES (?, ?, ?)").run("d" + st, id, "k" + st); db.prepare("INSERT INTO intake_msgs (id, intake_id, sender, created) VALUES (?, ?, 'admin', '2026')").run("m" + st, id);
    assert.equal((await api("delete", { id })).ok, true);
    const l = await api("list"); assert.ok(!l.rows.some((r) => r.id === id)); assert.ok(!l.invites.some((v) => v.code === c)); assert.ok(!files.has("k" + st));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM intake_msgs WHERE intake_id = ?").get(id).n, 0);
  }
  assert.ok(files.has("f1"));
});
