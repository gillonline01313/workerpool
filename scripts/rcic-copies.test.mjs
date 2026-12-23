// The RCIC on a file gets a copy of every client email and every notice about the client (functions/_rcic.js).
// Resend is replaced by a recorder: nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { sendEmail } from "../functions/_lib.js";
import { asRcic, hideLinks, withoutAdmin } from "../functions/_rcic.js";
import { noticeFrom } from "../functions/_ptools.js";
import { sendInvite, sendCompleted } from "../functions/_esign.js";
import { onRequest as fstatus } from "../functions/api/fstatus/[[path]].js";

function setup(over = {}) {
  const db = new DatabaseSync(":memory:");
  const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a.map((x) => (x === undefined ? null : typeof x === "boolean" ? +x : x)); return st; },
    async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; }, async run() { const r = db.prepare(sql).run(...v); return { meta: { changes: Number(r.changes) } }; } }; return st; };
  const env = { DB: { prepare, async batch(l) { const o = []; for (const s of l) o.push(await s.run()); return o; } }, RESEND_API_KEY: "x", MAIL_FROM: "WorkerPool <noreply@workerpool.ca>", ADMIN_EMAIL: "admin@workerpool.ca", SITE_URL: "https://workerpool.ca", ESIGN_SECRET: "s", ADMIN_KEY: "k", ...over };
  db.exec(`CREATE TABLE rcic_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, licence TEXT, firm TEXT, address TEXT, phone TEXT, email TEXT, updated TEXT);
    INSERT INTO rcic_profiles (id, name, firm, email) VALUES ('RC1','Test Consultant','Sample Immigration','rcic@example.com'),('RC2','No Email','Other Firm',NULL);`);
  const sent = []; let n = 0;
  globalThis.fetch = async (u, o = {}) => { if (String(u).endsWith("/emails")) { sent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ id: "m" + ++n })); } sent.push({ url: String(u) }); return new Response("{}"); };
  return { env, db, sent };
}
const to = (sent, a) => sent.filter((m) => m.to && m.to[0] === a);

test("a client email in an RCIC's name is copied to them, and the client's reply reaches both", async () => {
  const { env, sent } = setup(), x = await asRcic(env, "RC1", "Hi Asha,\n\nOpen: https://workerpool.ca/c/abcdefghijklmnopqrst\n\nWorkerPool");
  assert.equal(await sendEmail(env, "client@example.com", "Hello", x.text, undefined, x.opts), true);
  const c = to(sent, "client@example.com")[0], r = to(sent, "rcic@example.com");
  assert.equal(sent.length, 2); assert.deepEqual(c.reply_to, ["info@workerpool.ca", "rcic@example.com"]); assert.match(c.text, /\/c\/abcdef/);
  assert.equal(r[0].subject, "Copy: Hello"); assert.match(r[0].from, /^"Test Consultant \| Sample Immigration/); assert.equal(r[0].reply_to, "info@workerpool.ca");
  assert.doesNotMatch(r[0].text, /abcdefghij/); assert.match(r[0].text, /client@example\.com/);
});
test("no RCIC, or an RCIC without an email: only the client gets it", async () => {
  for (const id of [null, "RC2"]) { const { env, sent } = setup(), x = await asRcic(env, id, "Hi"); await sendEmail(env, "client@example.com", "S", x.text, undefined, x.opts); assert.equal(sent.length, 1); }
});
test("a client email that fails is not copied", async () => {
  const { env, sent } = setup(), x = await asRcic(env, "RC1", "Hi"); const calls = []; globalThis.fetch = async (u, o) => { calls.push(1); return new Response("{}", { status: 422 }); };
  assert.equal(await sendEmail(env, "client@example.com", "S", x.text, undefined, x.opts), false); assert.equal(calls.length, 1); assert.equal(sent.length, 0);
});
test("a partner firm's file never goes to an RCIC profile", async () => {
  const { env } = setup(); env.DB.prepare(`CREATE TABLE partners (id TEXT, firm TEXT, email TEXT)`).run(); await env.DB.prepare(`INSERT INTO partners VALUES ('P1','Firm','f@example.com')`).run();
  assert.equal((await noticeFrom(env, { partnerId: "P1", rcicId: "RC1" })).opts.rcAlert, undefined);
});
test("private links are hidden, public pages and outside links stay; admin lines go", () => {
  const env = { SITE_URL: "https://workerpool.ca" };
  const t = hideLinks(env, "a https://workerpool.ca/esign/verify/ b https://workerpool.ca/esign/sign/?t=1 c https://canada.ca/x?y=1 d https://workerpool.ca/file/#abc.");
  assert.match(t, /esign\/verify\/ b/); assert.match(t, /canada\.ca\/x\?y=1/); assert.equal(t.match(/private link/g).length, 2);
  assert.equal(withoutAdmin("Hello\n\nAnswer here:\nhttps://workerpool.ca/admin/#fstatus=1\n\nBye"), "Hello\n\nBye");
});
test("a client's status request reaches the RCIC, who can reply to the client", async () => {
  const { env, db, sent } = setup();
  await fstatus({ request: new Request("https://workerpool.ca/api/fstatus/admin/list", { headers: { "x-admin-key": "k" } }), env, params: { path: ["admin", "list"] } });
  db.exec(`INSERT INTO fs_files (id, token, name, email, phone, title, rcic_id, status, created, updated) VALUES ('F1','tok_abcdefghijklmnopqrstuvwxyz0123','Asha Sample','client@example.com','+1604','C16 work permit','RC1','submitted','2026-12-01','2026-12-01')`);
  const waits = [];
  const res = await fstatus({ request: new Request("https://workerpool.ca/api/fstatus/request", { method: "POST", headers: { "content-type": "application/json", "x-file-token": "tok_abcdefghijklmnopqrstuvwxyz0123", "x-status-token": "tok_abcdefghijklmnopqrstuvwxyz0123" }, body: JSON.stringify({ t: "tok_abcdefghijklmnopqrstuvwxyz0123", token: "tok_abcdefghijklmnopqrstuvwxyz0123", message: "Any news?" }) }), env, params: { path: ["request"] }, waitUntil: (p) => waits.push(p) });
  await Promise.all(waits); assert.equal(res.status, 200, await res.clone().text());
  const a = to(sent, "admin@workerpool.ca").find((m) => /Status update requested/.test(m.subject)), r = to(sent, "rcic@example.com").find((m) => /^Status update requested/.test(m.subject));
  assert.ok(r, "RCIC not told"); assert.deepEqual(r.reply_to, ["client@example.com", "info@workerpool.ca"]); assert.match(r.text, /Any news\?/); assert.doesNotMatch(r.text, /\/admin\//);
  assert.match(a.text, /\/admin\/#fstatus=F1/); assert.deepEqual(a.reply_to, ["client@example.com", "rcic@example.com"]);
  assert.equal(to(sent, "rcic@example.com").length, 2); assert.equal(to(sent, "client@example.com").length, 1);
});
test("a delayed update's copy waits with it and is cancelled with it", async () => {
  const { env, db, sent } = setup(), call = (path, body) => fstatus({ request: new Request("https://workerpool.ca/api/fstatus/admin/" + path, { method: body ? "POST" : "GET", headers: { "x-admin-key": "k", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, params: { path: ["admin", path] } });
  await call("list"); db.exec(`INSERT INTO fs_files (id, token, name, email, title, rcic_id, status, created, updated) VALUES ('F1','tok','Asha','client@example.com','WP','RC1','submitted','2026-12-01','2026-12-01')`);
  const j = await (await call("update", { id: "F1", status: "update", message: "News", delay: 10 })).json(); assert.ok(j.ok, JSON.stringify(j));
  const c = to(sent, "client@example.com")[0], r = to(sent, "rcic@example.com")[0]; assert.ok(c.scheduled_at, "not scheduled"); assert.equal(r.scheduled_at, c.scheduled_at);
  await call("recall", { id: "F1", event: j.event, notify: false }); assert.equal(sent.filter((m) => /\/cancel$/.test(m.url || "")).length, 2);
});
test("eSign: the invite copy has no signing link; the signed PDF is copied once", async () => {
  const { env, sent } = setup(), e = { id: "E1", owner: "admin", owner_email: "admin@workerpool.ca", title: "Retainer", rcic_id: "RC1" };
  env.DB.prepare(`CREATE TABLE esign_recipients (id TEXT, sent_at TEXT, status TEXT)`).run();
  const R = [{ id: "a", role: "signer", name: "Asha", email: "client@example.com", nonce: "n" }, { id: "b", role: "signer", name: "Boss", email: "boss@example.com", nonce: "n" }];
  await sendInvite(env, e, R[0]); const cp = to(sent, "rcic@example.com")[0]; assert.match(to(sent, "client@example.com")[0].text, /\/esign\/sign/); assert.doesNotMatch(cp.text, /\/esign\/sign/); assert.match(cp.text, /private link/);
  sent.length = 0; await sendCompleted(env, e, R, new Uint8Array([1, 2, 3])); const r = to(sent, "rcic@example.com"); assert.equal(r.length, 1); assert.equal(r[0].attachments.length, 1);
  sent.length = 0; await sendCompleted(env, e, [...R, { id: "c", role: "cc", name: "RC", email: "RCIC@example.com", nonce: "n" }], new Uint8Array([1])); assert.equal(sent.filter((m) => m.to[0].toLowerCase() === "rcic@example.com").length, 1);
});
import { notifyAdmin } from "../functions/api/cchat/[[path]].js";
import { onRequest as quick } from "../functions/api/quick/[[path]].js";
import { onRequest as review } from "../functions/api/review/[[path]].js";
import { readFileSync } from "node:fs";
const caller = (mod, env, headers = {}) => async (path, body) => { const waits = [];
  const res = await mod({ request: new Request("https://workerpool.ca/api/x/" + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, params: { path: path.split("?")[0].split("/") }, waitUntil: (p) => waits.push(p) });
  await Promise.all(waits); return res.json(); };

test("WorkerPool's own notice goes first; an email refused for speed is tried again", async () => {
  const { env, sent } = setup(), nf = await noticeFrom(env, { rcicId: "RC1" }); let limited = 0; const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => (!limited++ ? new Response("{}", { status: 429 }) : real(u, o));
  assert.equal(await sendEmail(env, "admin@workerpool.ca", "S", "T", "client@example.com", nf.opts), true);
  assert.deepEqual(sent.map((m) => m.to[0]), ["admin@workerpool.ca", "rcic@example.com"]);
});
test("a chat message reaches the RCIC even while the admin console is open", async () => {
  const { env, db, sent } = setup();
  db.exec(`CREATE TABLE cc_meta (k TEXT PRIMARY KEY, v TEXT); CREATE TABLE cc_links (id TEXT, notified TEXT)`);
  const link = { id: "L1", name: "Asha", email: "client@example.com", rcic_id: "RC1" };
  await notifyAdmin(env, link, "Hello?"); assert.deepEqual(sent.map((m) => m.to[0]), ["admin@workerpool.ca", "rcic@example.com"]); sent.length = 0;
  const p = env.DB.prepare; env.DB.prepare = (q) => (/FROM cc_meta/.test(q) ? { bind: () => ({ first: async () => ({ v: new Date().toISOString() }) }) } : p(q));
  await notifyAdmin(env, link, "Hello?"); assert.deepEqual(sent.map((m) => m.to[0]), ["rcic@example.com"]); assert.deepEqual(sent[0].reply_to, ["client@example.com", "info@workerpool.ca"]);
});
test("a temporary form: the RCIC hears who sent it and what's missing, not the answers or WorkerPool's note", async () => {
  const { env, db, sent } = setup(), adm = caller(quick, env, { "x-admin-key": "k" });
  const j = await adm("admin/create", { name: "Asha Sample", email: "client@example.com", note: "PRIVATE NOTE", rcic: "RC1", send: true, title: "Job details", questions: [{ l: "Employer" }], customDocs: [{ l: "Passport" }] });
  assert.ok(j.ok, JSON.stringify(j));
  const row = db.prepare("SELECT * FROM quick_forms").get(); assert.equal(row.rcic_id, "RC1");
  assert.equal(to(sent, "rcic@example.com").length, 1); assert.doesNotMatch(to(sent, "rcic@example.com")[0].text, new RegExp(row.token));
  const sec = JSON.parse(row.spec).sections[0], f = (sec.fields || sec.f)[0], data = { [sec.id]: { [f.k || f.id]: "SECRETANSWER" } }; db.prepare("UPDATE quick_forms SET data = ?").run(JSON.stringify(data)); sent.length = 0;
  const s = await caller(quick, env, { "x-quick-token": row.token })("submit?t=" + row.token, { consent: true, partial: true, data }); assert.ok(s.ok, JSON.stringify(s));
  const r = to(sent, "rcic@example.com").find((m) => /temporary form/.test(m.subject)), a = sent.find((m) => /workerpool\.ca/.test(m.to[0]));
  assert.match(a.text, /SECRETANSWER/); assert.match(a.text, /PRIVATE NOTE/); assert.ok(r); assert.doesNotMatch(r.text, /SECRETANSWER|PRIVATE NOTE|\/admin\/|ANSWERS\n/); assert.match(r.text, /Passport/); assert.equal(r.reply_to[0], "client@example.com");
});
test("Final review: the client's answer reaches the RCIC", async () => {
  const { env, db, sent } = setup(); const tok = "rv_abcdefghijklmnopqrstuvwxyz012345";
  await caller(review, env, { "x-admin-key": "k" })("admin/list");
  db.prepare(`INSERT INTO fr_reviews (id, token, client_name, client_email, title, rcic_id, rcic, status, round, sent_at, created, updated) VALUES ('R1',?,'Asha','client@example.com','Study permit','RC1',?,'sent',1,?,?,?)`).run(tok, JSON.stringify({ name: "Test Consultant", firm: "Sample Immigration" }), new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
  const cl = caller(review, env, { "x-review-token": tok }), j = await cl("c/respond", { decision: "changes", name: "Asha", comments: "Fix my address", agree: true }); assert.ok(j.ok, JSON.stringify(j));
  const r = to(sent, "rcic@example.com")[0]; assert.match(r.text, /Fix my address/); assert.doesNotMatch(r.text, /\/admin\//); assert.equal(to(sent, "admin@workerpool.ca").length, 1);
  db.exec("UPDATE fr_reviews SET status = 'sent', round = 2"); sent.length = 0;
  const k = await cl("c/respond", { decision: "approve", name: "Asha", agree: true }); assert.ok(k.ok, JSON.stringify(k));
  const c = to(sent, "client@example.com")[0], rs = to(sent, "rcic@example.com"); assert.deepEqual(c.reply_to, ["info@workerpool.ca", "rcic@example.com"]);
  assert.equal(rs.length, 2); assert.ok(rs.some((m) => /^Copy: Your certified/.test(m.subject) && /private link/.test(m.text))); assert.ok(rs.some((m) => /Good to go/.test(m.subject)));
});
test("one-time signing codes have no copy", () => {
  const s = readFileSync(new URL("../functions/api/esign/[[path]].js", import.meta.url), "utf8"), i = s.indexOf("is your code to sign");
  assert.ok(i > 0); assert.doesNotMatch(s.slice(i - 300, i + 1500), /rcicCopy|rcicAlert/);
});
