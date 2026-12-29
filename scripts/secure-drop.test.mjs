// Secure drop: opens once, never early, and is really deleted. Run: node --test scripts/secure-drop.test.mjs
import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/drop/[[path]].js";
import { sweepDrops } from "../functions/_drop.js";
import * as C from "../assets/drop-crypto.js";

const db = new DatabaseSync(":memory:"), store = new Map();
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a; return st; }, async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; }, async run() { return { meta: { changes: Number(db.prepare(sql).run(...v).changes) } }; } }; return st; };
const env = { ADMIN_KEY: "k", DB: { prepare, async batch(l) { const o = []; for (const s of l) o.push(await s.run()); return o; } },
  RESUMES: { async put(k, b) { store.set(k, b.slice(0)); }, async get(k) { const b = store.get(k); return b ? { arrayBuffer: async () => b } : null; }, async delete(k) { store.delete(k); } } };
const call = (path, o = {}) => onRequest({ env, params: { path: path.split("?")[0].split("/") }, request: new Request("https://workerpool.ca/api/drop/" + path, o) });
const post = (path, b) => call(path, { method: "POST", body: JSON.stringify(b) });
async function make(pass = "", d = { message: "Hello é", files: [new File([new Uint8Array([1, 2, 3])], "a b.pdf")] }) {
  const secret = C.newCode(), id = await C.idFor(secret), k = await C.keysFor(secret, pass), box = await C.seal(k.enc, d);
  const r = await call(`admin/create?hours=24&pass=${pass ? 1 : 0}`, { method: "POST", body: box, headers: { "x-admin-key": "k", "x-drop-id": await C.sha256hex(id), "x-drop-auth": await C.sha256hex(k.auth) } });
  return { ...(await r.json()), id, secret, k };
}
test("only the admin can make or list drops", async () => {
  assert.equal((await call("admin/list")).status, 401);
  assert.equal((await call("admin/create?hours=24", { method: "POST", body: "x", headers: { "x-admin-key": "no" } })).status, 401);
});
test("looking doesn't open it; it opens once and is deleted", async () => {
  const d = await make();
  for (let i = 0; i < 3; i++) assert.equal((await post("peek", { id: d.id })).status, 200);
  const r = await post("open", { id: d.id, auth: d.k.auth }), got = await C.unseal(d.k.enc, await r.arrayBuffer());
  assert.equal(got.message, "Hello é"); assert.equal(got.files[0].name, "a b.pdf"); assert.deepEqual([...got.files[0].data], [1, 2, 3]);
  assert.equal(store.size, 0);
  assert.equal((await post("open", { id: d.id, auth: d.k.auth })).status, 410);
});
test("two openings at once: one gets it", async () => {
  const d = await make(), a = await Promise.all([1, 2, 3].map(() => post("open", { id: d.id, auth: d.k.auth })));
  assert.deepEqual(a.map((r) => r.status).sort(), [200, 410, 410]);
});
test("passcode: wrong tries count, the fifth deletes it", async () => {
  const d = await make("secret12"), bad = await C.keysFor(d.secret, "secret13");
  assert.equal((await C.keysFor(d.secret, " secret12 ")).auth, d.k.auth);
  for (let i = 4; i >= 1; i--) { const r = await post("open", { id: d.id, auth: bad.auth }); assert.equal(r.status, 403); assert.equal((await r.json()).left, i); }
  assert.equal((await post("open", { id: d.id, auth: bad.auth })).status, 410);
  assert.equal((await post("open", { id: d.id, auth: d.k.auth })).status, 410); assert.equal(store.size, 0);
});
test("past its end date it can't be opened and the sweep deletes it", async () => {
  const d = await make(); db.prepare("UPDATE secure_drops SET expires = '2020-01-01' WHERE id = ?").run(d.row);
  assert.equal((await post("open", { id: d.id, auth: d.k.auth })).status, 410);
  await sweepDrops(env); assert.equal(store.size, 0);
});
test("cancel deletes it", async () => {
  const d = await make(); const r = await call("admin/cancel", { method: "POST", body: JSON.stringify({ id: d.row }), headers: { "x-admin-key": "k" } });
  assert.equal(r.status, 200); assert.equal(store.size, 0); assert.equal((await post("peek", { id: d.id })).status, 410);
});
test("nothing about people is stored, nor the link or its secret", async () => {
  const d = await make(), row = JSON.stringify(db.prepare("SELECT * FROM secure_drops").all());
  for (const s of [d.id, d.secret, d.k.auth, "a b.pdf"]) assert.ok(!row.includes(s));
  assert.deepEqual(Object.keys(db.prepare("SELECT * FROM secure_drops").get()), ["id", "auth", "pass", "size", "created", "expires", "state", "ended", "tries", "gone"]);
});
test("links are short, use the neutral address, and nothing the recipient loads names the company", async () => {
  assert.match(C.newCode(), /^[A-Za-z0-9]{16}$/);
  assert.equal((await make()).base, "https://workerpool.ca/drop/");
  env.DROP_ORIGIN = "https://neutral.example/"; assert.equal((await make()).base, "https://neutral.example/"); delete env.DROP_ORIGIN;
  for (const f of ["drop/index.html", "assets/drop-crypto.js"]) assert.doesNotMatch(readFileSync(new URL("../" + f, import.meta.url), "utf8"), /worker\s*pool|admin/i);
});
