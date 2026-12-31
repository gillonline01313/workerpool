// CRM → Send intake form → Temporary form: made for one contact, by an admin or a shared login (/team-crm/).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest as crm } from "../functions/api/crm/[[path]].js";
import { onRequest as quick } from "../functions/api/quick/[[path]].js";
import { onRequest as share } from "../functions/api/crm-share/[[path]].js";
import { QUICK_PRESETS, blockList } from "../assets/quick-config.js";
const KEY = "k".repeat(20), db = new DatabaseSync(":memory:"), mails = [];
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a; return st; }, async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; },
  async run() { return { meta: { changes: Number(db.prepare(sql).run(...v).changes) } }; } }; return st; };
const env = { ADMIN_KEY: KEY, RESEND_API_KEY: "x", DB: { prepare, async batch(l) { for (const s of l) await s.run(); } } };
globalThis.fetch = async (u, o = {}) => { if (String(u).includes("resend")) mails.push(JSON.parse(o.body)); return new Response(JSON.stringify({ id: "1", ok: true })); };
const hit = (fn, base) => async (p, b, h = { "x-admin-key": KEY }) => { const r = await fn({ env, waitUntil() {}, params: { path: p.split("?")[0].split("/") }, request: new Request(`https://workerpool.ca/api/${base}/${p}`, b ? { method: "POST", body: JSON.stringify(b), headers: { ...h, "content-type": "application/json", origin: "https://workerpool.ca" } } : { headers: h }) });
  return { s: r.status, cookie: r.headers.get("set-cookie"), ...await r.json() }; };
const C = hit(crm, "crm"), Q = hit(quick, "quick"), H = hit(share, "crm-share");
db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, phone TEXT)");
let id;
test("quick picks only name parts that exist", () => { const l = blockList(), docs = l.flatMap((b) => b.docList.map((d) => d.k));
  for (const [n, b, d] of QUICK_PRESETS) { for (const k of b) assert.ok(l.some((x) => x.id === k), n + k); for (const k of d) assert.ok(docs.includes(k), n + k); } });
test("only the ticked parts go on the form, sent from the RCIC and kept with the contact", async () => {
  id = (await C("capture", { phone: "7805550101", name: "Asha Verma", channel: "Phone call", detail: "Asked about a visa" })).id; assert.ok(id);
  await Q("admin/rcics", {}); db.prepare("INSERT INTO rcic_profiles (id, name, firm, email) VALUES ('r1','Rita Sample','Sample Immigration','rita@example.com')").run();
  assert.equal((await C("temp", { id, blocks: [], docs: [] })).s, 400);
  const r = await C("temp", { id, email: "asha@example.com", send: true, rcic: "r1", days: 7, blocks: ["marital"], docs: ["passport"], questions: [{ l: "When do you travel?", t: "ta" }], customDocs: [{ l: "Job offer letter" }] });
  assert.equal(r.s, 200, r.error); assert.match(r.link, /\/q\//); assert.equal(r.emailed, true);
  const m = mails.find((x) => [].concat(x.to).includes("asha@example.com")); assert.match(m.from, /Rita Sample/);
  const row = db.prepare("SELECT * FROM quick_forms WHERE id = ?").get(r.id), spec = JSON.parse(row.spec); assert.equal(row.crm_id, id); assert.equal(row.phone.replace(/\D/g, "").slice(-10), "7805550101"); assert.equal(spec.docs.length, 2);
  const it = await C("item?id=" + id); assert.equal(it.s, 200, it.error); assert.equal(it.temps.length, 1); assert.equal(it.temps[0].link, r.link); assert.equal(it.temps[0].state, "open"); assert.equal(it.contact.email, "asha@example.com");
  assert.ok(it.events.some((e) => e.type === "intake" && /^Temporary form sent/.test(e.detail)));
  assert.equal((await C("list")).rows[0].intakes_sent, 1);
});
test("someone else's form isn't shown", async () => { await Q("admin/create", { name: "Other Person", email: "o@example.com", blocks: ["marital"] }); assert.equal((await C("item?id=" + id)).temps.length, 1); });
test("a link past its date shows as expired", async () => { db.prepare("UPDATE quick_forms SET expires = '2020-01-01T00:00:00Z' WHERE crm_id = ?").run(id); assert.equal((await C("item?id=" + id)).temps[0].state, "expired"); });
test("a shared login: own people only, own links only, logged by name", async () => {
  const u = await H("admin/user", { name: "Nav Team", username: "navteam", password: "longpassword1", tag: "NPIS" }); assert.equal(u.s, 200, u.error);
  const l = await H("login", { username: "navteam", password: "longpassword1" }, {}); assert.equal(l.s, 200, l.error); const ck = { cookie: l.cookie.split(";")[0] };
  assert.notEqual((await C("temp", { id, blocks: ["marital"] }, ck)).s, 200);
  await C("update", { id, pinned: "NPIS file" });
  const r = await C("temp", { id, blocks: ["marital"] }, ck); assert.equal(r.s, 200, r.error);
  const t = (await C("item?id=" + id, null, ck)).temps; assert.equal(t.length, 2);
  assert.equal(t.find((x) => x.id === r.id).link, r.link); assert.equal(t.find((x) => x.id !== r.id).link, ""); assert.ok(t.every((x) => !("token" in x)));
  assert.match(JSON.stringify(await H("admin/activity?id=" + db.prepare("SELECT id FROM crm_share_users").get().id)), /Made a temporary form link/);
  assert.equal((await C("temp", { id, blocks: ["marital"] }, {})).s, 401);
});
