// Copying a client's recent intake file into another application (functions/_intake_copy.js). Runs the real intake API on
// an in-memory database and file store; Resend is replaced by a recorder. node --test scripts/intake-copy.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/intake/[[path]].js";
import { sha256hex } from "../functions/_lib.js";
import { ensureIntake } from "../functions/_partners.js";
import { FORMS, FORM_V } from "../assets/intake-config.js";
import { copyAnswers } from "../functions/_intake_copy.js";

const ago = (d) => new Date(Date.now() - d * 864e5).toISOString(), KEY = "k".repeat(20);
export const PERSON = { personal: { family_name: "Kaur", given_names: "Asha", dob: "1995-04-02" }, about: { for_whom: "Myself", has_uci: "Yes", uci: "1111-2222", service_lang: "English", source: "Ad" },
  passport: { number: "X123", country: "India", issue: "2020-01-01", expiry: "2035-01-01", old_yn: "No" }, marital: {}, contact: { email: "asha@example.com", phone: "+1 555 0100", mail_city: "Edmonton" },
  background: { tb: "No", refused: "Yes", refused_details: "USA 2019", crime: "No" }, status: { current: "Worker", doc_type: "Work permit", doc_no: "U1" },
  jobs: [{ employer: "Cafe", title: "Cook" }], extra: { notes: "WP only" }, declare: { true: true, name: "Asha Kaur" } };
const db = new DatabaseSync(":memory:"), files = new Map(), sent = [];
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a.map((x) => (x === undefined ? null : typeof x === "boolean" ? +x : x)); return st; },
  async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; }, async run() { const r = db.prepare(sql).run(...v); return { meta: { changes: Number(r.changes) } }; } }; return st; };
export const env = { DB: { prepare, async batch(l) { const o = []; for (const s of l) o.push(await s.run()); return o; } }, ADMIN_KEY: KEY, RESEND_API_KEY: "x", MAIL_FROM: "WorkerPool <noreply@workerpool.ca>", ADMIN_EMAIL: "admin@example.com", SITE_URL: "https://workerpool.ca",
  RESUMES: { async put(k, b) { files.set(k, b); }, async get(k) { return files.has(k) ? { body: files.get(k), arrayBuffer: async () => files.get(k) } : null; }, async delete(k) { files.delete(k); } } };
globalThis.fetch = async (u, o = {}) => { if (String(u).endsWith("/emails")) sent.push(JSON.parse(o.body)); return new Response('{"id":"m"}'); };
const api = async (path, body, { cookie, method } = {}) => { const [p] = path.split("?");
  const r = await onRequest({ env, params: { path: p.split("/") }, waitUntil() {}, request: new Request("https://workerpool.ca/api/intake/" + path, { method: method || (body ? "POST" : "GET"), headers: { "x-admin-key": cookie ? "" : KEY, ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }) });
  return { s: r.status, j: await r.json() }; };
let n = 0;
async function intake(o) { const id = o.id || "i" + ++n; await prepare(`INSERT INTO intakes (id, user_id, form_key, status, data, progress, created, updated, submitted, form_v, partner_id, rcic_id) VALUES (?1,?2,?3,?4,?5,?6,?7,?7,?8,?9,?10,?11)`).bind(id, o.user || "u1", o.form, o.status || "submitted", JSON.stringify(o.data || PERSON), o.pct ?? 100, ago(o.days ?? 40), o.status ? null : ago(o.days ?? 40), FORM_V, o.partner || null, o.rcic || null).run(); return id; }
async function doc(i, k, days = 40) { const id = "d" + ++n, key = `intake/u1/${i}/${id}.pdf`; files.set(key, new TextEncoder().encode(k).buffer); await prepare(`INSERT INTO intake_docs (id, intake_id, doc_key, name, size, type, r2_key, uploaded) VALUES (?1,?2,?3,?4,10,'application/pdf',?5,?6)`).bind(id, i, k, k + ".pdf", key, ago(days)).run(); return id; }

db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, phone TEXT); CREATE TABLE sessions (token_hash TEXT, user_id TEXT, expires TEXT);
  INSERT INTO users VALUES ('u1','Asha Kaur','asha@example.com','+1 555 0100'),('u2','Other Person','o@example.com','1');`);
await ensureIntake(env); await api("admin/rcics");
await prepare(`INSERT INTO rcic_profiles (id, name, firm) VALUES ('R1','Test Consultant','Sample Immigration')`).run();
const cookie = "wp_s=tok";
await prepare(`INSERT INTO sessions VALUES (?1,'u1','2999-01-01')`).bind(await sha256hex("tok")).run();

const wp = await intake({ form: "wp-ext", rcic: "R1" });
for (const k of ["passport", "marriage", "refusals", "status_doc", "other"]) await doc(wp, k);
await doc(wp, "paystubs3", 10); await doc(wp, "bank", 60);

test("the plan keeps facts, asks application questions again and leaves stale documents out", async () => {
  const { j } = await api("admin/copy-plan", { from: wp, f: "trv-in" }); assert.equal(j.ok, true, j.error);
  const S = Object.fromEntries(j.secs.map((s) => [s.id, s.on])); assert.equal(S.personal, true); assert.equal(S.status, false); assert.ok(!("declare" in S) && !("extra" in S));
  const D = Object.fromEntries(j.docs.map((d) => [d.k, d.on])); assert.deepEqual([D.passport, D.marriage, D.refusals, D.status_doc], [true, true, true, false]); assert.equal(D.payslips, true, "pay stubs go to the matching slot"); assert.ok(!("other" in D));
  if ("bank" in D) assert.equal(D.bank, false);
  assert.ok(j.left_info.length && j.left_docs.length);
});
test("copying makes a separate draft with marks, separate files, the RCIC and an email", async () => {
  const { j } = await api("admin/copy", { from: wp, f: "trv-in", email: true }); assert.equal(j.ok, true, j.error);
  const r = await prepare(`SELECT * FROM intakes WHERE id = ?1`).bind(j.id).first(), d = JSON.parse(r.data);
  assert.equal(r.status, "draft"); assert.equal(r.rcic_id, "R1"); assert.equal(d.passport.number, "X123"); assert.equal(d.jobs[0].employer, "Cafe");
  assert.equal(d.background.refused, "Yes"); assert.equal(d.background.refused_details, "USA 2019"); assert.ok(!("tb" in d.background) && !("crime" in d.background));
  assert.ok(!d.declare && !d.extra && !d.status && !d.about.source); assert.deepEqual(JSON.parse(r.copied).secs.jobs, 1);
  const a = (await prepare(`SELECT * FROM intake_docs WHERE intake_id = ?1`).bind(j.id).all()).results, old = (await prepare(`SELECT r2_key FROM intake_docs WHERE intake_id = ?1`).bind(wp).all()).results.map((x) => x.r2_key);
  assert.equal(a.length, 4); assert.ok(a.every((x) => files.has(x.r2_key) && !old.includes(x.r2_key) && x.copied_from === wp));
  const m = sent.find((x) => x.to[0] === "asha@example.com"); assert.match(m.from, /Test Consultant/); assert.match(m.text, new RegExp("/intake/\\?o=" + j.id)); assert.match(m.text, /Upload these documents/);
  // the client sees the marks; a page opened before the copy can't save over it
  const c = await api("item?id=" + j.id, null, { cookie }); assert.equal(c.s, 200, JSON.stringify(c.j)); assert.ok(c.j.row.copied.secs.personal.includes("dob")); assert.ok(c.j.docs[0].copied);
  assert.ok(!JSON.stringify(c.j.row.copied).includes(wp), "the old file's id stays private");
  assert.equal((await api("item", { id: j.id, data: {} }, { cookie, method: "PUT" })).s, 409);
  assert.equal((await api("item", { id: j.id, data: { ...d, _checked: ["personal"] }, cv: c.j.row.copied.at }, { cookie, method: "PUT" })).s, 200);
  // destroying the first file leaves the copies, and says so
  sent.length = 0; assert.equal((await api("admin/destroy", { id: wp, force: true })).j.ok, true);
  assert.ok(a.every((x) => files.has(x.r2_key)) && old.every((k) => !files.has(k))); assert.match(sent.find((x) => x.to[0] === "asha@example.com").text, /Separate copies.*Temporary|Separate copies.*visa/i);
  const again = (await api("admin/copy-plan", { from: wp, f: "sowp-in" })).j; assert.equal(again.from.destroyed, true); assert.equal(again.docs.length, 0); assert.ok(again.answers > 5);
});
test("a form the client already started: offered once, keeps what they typed, refused while they are typing", async () => {
  const to = await intake({ form: "sowp-in", status: "draft", pct: 5, days: 0, data: { personal: { family_name: "Kaur", given_names: "Asha" }, passport: { number: "NEW9" } } });
  assert.ok((await api("admin/item?id=" + to)).j.copy_from.some((x) => x.id === wp));
  await prepare(`UPDATE intakes SET active_at = ?1 WHERE id = ?2`).bind(new Date().toISOString(), to).run();
  assert.equal((await api("admin/copy", { from: wp, to })).s, 409);
  await prepare(`UPDATE intakes SET active_at = NULL WHERE id = ?1`).bind(to).run();
  assert.equal((await api("admin/copy", { from: wp, to })).j.ok, true);
  const d = JSON.parse((await prepare(`SELECT data FROM intakes WHERE id = ?1`).bind(to).first()).data); assert.equal(d.passport.number, "NEW9"); assert.equal(d.passport.country, "India");
  assert.equal((await api("admin/item?id=" + to)).j.copy_from.length, 0); assert.equal((await api("admin/copy", { from: wp, to })).s, 409);
  const no = await intake({ form: "vr-in", status: "draft", pct: 5, days: 0, data: {} }); await api("admin/copy-no", { id: no }); assert.equal((await api("admin/item?id=" + no)).j.copy_from.length, 0);
});
test("never: old files, other people, other accounts, partner firms' files", async () => {
  const old = await intake({ form: "wp-ext", days: 200 }), firm = await intake({ form: "wp-ext", partner: "P1" }), other = await intake({ form: "wp-ext", user: "u2" });
  const to = await intake({ form: "pgwp", status: "draft", pct: 1, days: 0, data: { personal: { family_name: "Singh", given_names: "Ravi", dob: "2015-01-01" } } });
  for (const b of [{ from: old, f: "trv-in" }, { from: firm, f: "trv-in" }, { from: other, to }, { from: wp, to }]) assert.equal((await api("admin/copy", b)).s, 409, JSON.stringify(b));
  assert.equal((await api("admin/item?id=" + to)).j.copy_from.length, 0);
  const f = (await api("admin/copy-find", { email: "ASHA@example.com" })).j.rows.map((x) => x.id); assert.ok(f.includes(wp) && !f.includes(old) && !f.includes(firm) && !f.includes(other));
  assert.equal((await api("admin/copy", { from: wp, f: "trv-in" }, { cookie })).s, 401);
});
test("the client picker: by name or email, a spouse on the same account, and the name must match the file", async () => {
  const find = async (q) => (await api("admin/client-find", { q })).j.rows, files = async (email, name) => (await api("admin/copy-find", { email, name })).j;
  db.exec(`INSERT INTO users VALUES ('u3','Asha Kaur','asha.two@example.com','1'),('u4','Asha Firmclient','firm@example.com','1')`);
  await intake({ form: "wp-ext", user: "u4", partner: "P1" });
  const sp = await intake({ form: "sowp-in", data: { ...PERSON, personal: { given_names: "Ravi", family_name: "Singh", dob: "1990-01-01" } } });
  await prepare(`INSERT INTO intake_invites (code, form_key, label, email, created) VALUES ('c1','trv-in','Ashaka Link','link@example.com',?1)`).bind(ago(1)).run();
  const a = await find("asha"); assert.deepEqual([...new Set(a.map((x) => x.email))].sort(), ["asha.two@example.com", "asha@example.com", "link@example.com", "o@example.com"], "every Asha (one is an applicant on another account), the link, never the firm's client");
  assert.ok(a.find((x) => x.email === "asha@example.com").recent); assert.equal(a.find((x) => x.email === "asha.two@example.com").recent, null);
  assert.equal((await find("kaur asha")).length, 3); assert.equal((await find("asha.two@")).length, 1); assert.equal((await find("a")).length, 0); assert.equal((await find("%%")).length, 0);
  const r = await find("ravi"); assert.equal(r[0].email, "asha@example.com"); assert.equal(r[0].acct, "Asha Kaur"); assert.ok(r[0].recent);
  assert.deepEqual((await files("asha@example.com", "Ravi Singh")).rows.map((x) => x.id), [sp]);
  const k = await files("asha@example.com", "asha kaur"); assert.ok(k.rows.some((x) => x.id === wp) && !k.rows.some((x) => x.id === sp)); assert.ok(k.others.includes("Ravi Singh"));
  assert.equal((await files("asha@example.com", "Someone Else")).rows.length, 0); assert.equal((await files("firm@example.com", "")).account, null);
  assert.equal((await api("admin/client-find", { q: "asha" }, { cookie })).s, 401);
});
test("every pair of forms copies cleanly: only questions that exist, with valid choices", () => {
  const val = (f) => f.t === "s" ? f.o[0] : f.t === "yn" ? "Yes" : f.t === "cb" ? true : f.t === "d" ? "2020-01-01" : f.t === "n" ? "5" : "x";
  let pairs = 0; for (const a of Object.values(FORMS)) { const src = {}; for (const s of a.sections) { const row = Object.fromEntries(s.fields.filter((f) => f.t !== "h").map((f) => [f.k, val(f)])); src[s.id] = s.rep ? [row] : row; }
    for (const b of Object.values(FORMS)) { const { data } = copyAnswers(a, src, b, {}, null); pairs++;
      for (const [id, v] of Object.entries(data)) { const s = b.sections.find((x) => x.id === id); assert.ok(s, id); for (const row of s.rep ? v : [v]) for (const [k, x] of Object.entries(row)) { const f = s.fields.find((y) => y.k === k); assert.ok(f, id + "." + k); if (f.t === "s") assert.ok(f.o.includes(x)); } }
      assert.ok(!data.declare); } }
  assert.equal(pairs, Object.keys(FORMS).length ** 2); assert.ok(pairs >= 1600);
});
