// Client notices end to end on an in-memory database, with Resend replaced by a list.
// Run: esbuild scripts/notices/notices.test.mjs --bundle --format=esm --platform=node --outfile=/tmp/t.mjs && node /tmp/t.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as notices from "../../functions/api/notices/[[path]].js";
import * as cchat from "../../functions/api/cchat/[[path]].js";
import * as fstatus from "../../functions/api/fstatus/[[path]].js";
import * as intake from "../../functions/api/intake/[[path]].js";
import * as crm from "../../functions/api/crm/[[path]].js";
import { cleanHtml } from "../../functions/_notice_mail.js";

const db = new DatabaseSync(":memory:"); db.exec(readFileSync("schema-accounts.sql", "utf8"));
const prepare = (sql) => { const make = (args) => ({ bind: (...a) => make(a),
  run: async () => { const i = db.prepare(sql).run(...args); return { meta: { changes: Number(i.changes), last_row_id: Number(i.lastInsertRowid) } }; },
  first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }) }); return make([]); };
const files = new Map();
const env = { DB: { prepare, batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } }, RESEND_API_KEY: "test", ADMIN_EMAIL: "admin@x.ca", ADMIN_KEY: "k".repeat(20), MAIL_FROM: "WorkerPool <noreply@workerpool.ca>",
  RESUMES: { put: async (k, v) => files.set(k, v), get: async (k) => files.has(k) ? { body: files.get(k), arrayBuffer: async () => files.get(k) } : null, delete: async (k) => files.delete(k) } };
const rcicGot = [];   // copies and alerts to the RCIC
let sent = [], mode = 200;
globalThis.fetch = async (u, o = {}) => { if (String(u) === "https://api.resend.com/emails") { if (mode === "throw") throw new Error("net"); if (mode !== 200) return new Response("{}", { status: mode }); { const b = { ...JSON.parse(o.body), key: o.headers["Idempotency-Key"] }; (b.to[0] === "rcic@firm.test" ? rcicGot : sent).push(b); } } return new Response(JSON.stringify({ id: "re_1", last_event: "delivered" }), { status: 200 }); };
const req = async (mod, path, method = "GET", body, headers = {}) => { const jobs = [];
  const r = await mod.onRequest({ env, params: { path: path.split("?")[0].split("/") }, waitUntil: (x) => jobs.push(x), request: new Request("https://workerpool.ca/api/x/" + path, { method, headers, ...(body ? { body: body instanceof Uint8Array ? body : JSON.stringify(body) } : {}) }) });
  await Promise.all(jobs); return r; };
const A = { "x-admin-key": env.ADMIN_KEY };
const adm = async (p, b, h) => { const r = await req(notices, "admin/" + p, b ? "POST" : "GET", b, { ...A, ...h }); return { status: r.status, ...(await r.json()) }; };
const put = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o).map(() => "?").join(",")})`).run(...Object.values(o));
for (const m of [cchat, fstatus, intake]) await req(m, "none"); await req(crm, "list", "GET", null, A); await req(notices, "none");
const N = new Date().toISOString();
put("rcic_profiles", { id: "g", name: "Test Rcic", licence: "R1", firm: "Test Firm", email: "rcic@firm.test" });
put("rcic_profiles", { id: "h", name: "No Email", firm: "F" });
put("partners", { id: "p1", firm: "Other Firm", kind: "rcic", contact: "X", email: "p@x.ca", pass_hash: "x", status: "active" });
put("users", { id: "u1", email: "Ann@Test.ca", name: "Ann Test", phone: "4035550100", pass_hash: "x", created: N });
try { db.exec("ALTER TABLE intakes ADD COLUMN rcic_id TEXT"); } catch {}
put("intakes", { id: "in1", user_id: "u1", form_key: "trv-out", status: "draft", data: "{}", created: N, updated: N, rcic_id: "g" });
put("fs_files", { id: "f1", token: "f1".padEnd(20, "x"), name: "Ann Test", email: "ann@test.ca", title: "Work permit", status: "approved", rcic_id: "g", created: N });
put("fs_files", { id: "f2", token: "f2".padEnd(20, "x"), name: "Ann Firmclient", email: "firm@test.ca", title: "Study", status: "submitted", partner_id: "p1", created: N });
put("crm_contacts", { id: "c1", name: "Ann Test", email: "ann@test.ca", service: "Spousal", status: "in-progress", rcic_name: "Test Rcic", created: N, updated: N });

assert.equal((await req(notices, "admin/list")).status, 401);
let r = await adm("people?q=ann"); assert.equal(r.rows.length, 1, JSON.stringify(r.rows)); assert.equal(r.rows[0].email, "ann@test.ca");   // grouped, and no partner firm's client
// two people on one email keep their own phones (the client search in Final review lists them separately); client history is searched too
put("fs_files", { id: "f3", token: "f3".padEnd(20, "x"), name: "Fam One", email: "fam@test.ca", phone: "111 222 3333", title: "TRV", status: "submitted", created: N });
put("fs_files", { id: "f4", token: "f4".padEnd(20, "x"), name: "Fam Two", email: "fam@test.ca", phone: "444 555 6666", title: "TRV", status: "submitted", created: N });
db.exec("CREATE TABLE IF NOT EXISTS fh_clients (id TEXT, name TEXT, email TEXT, phone TEXT, uci TEXT, created TEXT, updated TEXT)"); put("fh_clients", { id: "h1", name: "Hist Person", email: "hist@test.ca", phone: "7", created: N });
r = await adm("people?q=fam@test"); assert.equal(r.rows.length, 1); assert.deepEqual(r.rows[0].tel, { "fam one": "111 222 3333", "fam two": "444 555 6666" });
r = await adm("people?q=hist"); assert.deepEqual([r.rows[0].email, r.rows[0].in[0]], ["hist@test.ca", "Client history"]);
r = await adm("services?email=ann@test.ca"); const st = Object.fromEntries(r.rows.map((x) => [x.kind, x])); 
assert.equal(st["File status"].stage, "done"); assert.equal(st["Intake form"].stage, "starting"); assert.notEqual(st["Intake form"].service, "trv-out"); assert.equal(st.CRM.stage, "active"); assert.equal(st.CRM.rcic, "g");

const evil = cleanHtml(`<p onclick="x()">Hi <a href="java&#115;cript:alert(1)">x</a><script>alert(1)</script><img src=x onerror=alert(1)><a href='https://a.ca/?a=1&amp;b=2' onmouseover="q">ok</a><svg><script>1</script></svg><iframe src="https://e"></iframe><img src="https://i.ca/a.png"/onerror=alert(1)></p>`);
assert(!/script|onerror|onclick|onmouse|iframe|svg/i.test(evil), evil); assert(evil.includes('href="https://a.ca/?a=1&amp;b=2"'));

r = await adm("save", { subject: "Change for {{service}}", category: "Fee change", html: `<p>Dear {{name}}, see <a href="https://www.canada.ca/x?a=1&amp;b=2">IRCC</a></p>`, links: [{ url: "https://ircc.ca/fees", label: "Fees" }], ack: true, attach: true });
assert.equal(r.status, 200, r.error); const id = r.id; assert.equal(r.links.length, 2);
assert.equal((await adm("save", { subject: "x", links: [{ url: "javascript:1" }] })).status, 400);
const pdf = new TextEncoder().encode("%PDF-1.4 test file");
r = await (await req(notices, "admin/upload?id=" + id, "POST", pdf, { ...A, "x-file-name": "letter.pdf" })).json(); assert(r.ok, r.error); const doc = r.doc.id;
const to = { name: "Ann <b>Test", email: "ann@test.ca", service: "Work permit", stage: "active", rcic: "g" };
assert.equal((await adm("send", { id, to: { ...to, rcic: "" } })).status, 400);
assert.equal((await adm("send", { id, to: { ...to, service: "" } })).status, 400);
r = await adm("preview", { id, to }); assert(r.html.includes("Test Rcic") && !r.html.includes("/api/notices/open")); 
mode = 422; assert.equal((await adm("send", { id, to })).status, 502); assert.equal(db.prepare("SELECT COUNT(*) n FROM cn_sends").get().n, 0);
mode = "throw"; assert.equal((await adm("send", { id, to })).status, 502); const keep = db.prepare("SELECT * FROM cn_sends").get(); assert(keep && !keep.emailed);
mode = 200; r = await adm("send", { id, to }); assert.equal(r.status, 200, r.error); const m = sent[0];
assert.equal(m.key, "cn-" + keep.id); assert.equal(m.from, '"Test Rcic | Test Firm · powered by WorkerPool Canada" <noreply@workerpool.ca>'); assert.deepEqual(m.reply_to, ["info@workerpool.ca", "rcic@firm.test"]); assert.equal(m.subject, "Change for Work permit"); assert.equal(m.attachments.length, 1);
assert(m.html.includes("Ann &lt;b&gt;Test") && !m.html.includes("https://www.canada.ca/x") && m.text.includes("https://ircc.ca/fees"));
assert.equal((await adm("send", { id, to })).status, 409); assert.equal(sent.length, 1);
assert.equal(rcicGot.length, 1); assert.equal(rcicGot[0].subject, "Copy: Change for Work permit"); assert.equal(rcicGot[0].attachments.length, 1);
assert(rcicGot[0].text.includes("https://ircc.ca/fees") && !rcicGot[0].text.includes(keep.token) && !rcicGot[0].text.includes(keep.track) && !rcicGot[0].html);
assert((await adm("save", { id, subject: "changed" })).locked); assert.equal(db.prepare("SELECT subject FROM cn_notices WHERE id=?").get(id).subject, "Change for {{service}}"); assert.equal((await adm("delete", { id })).status, 409);

const { token: t, track: k } = keep;
await req(notices, "open?k=" + k); const go = m.html.match(/go\?k=[^"]*l=(\d)/g).map((x) => x.match(/l=(\d)/)[1]); assert.deepEqual([...new Set(go)].sort(), ["0", "1"]);
r = await req(notices, `go?k=${k}&l=1`); assert.equal(r.headers.get("location"), "https://www.canada.ca/x?a=1&b=2"); assert.equal((await req(notices, `go?k=${k}&l=9`)).status, 404);
r = await req(notices, `doc?t=${t}&id=${doc}`); assert.equal(r.status, 200); assert.equal(await r.text(), "%PDF-1.4 test file"); assert.equal((await req(notices, `doc?t=${"z".repeat(32)}&id=${doc}`)).status, 404);
r = await (await req(notices, "view?t=" + t)).json(); assert(r.ok && r.docs.length === 1 && !r.chat);
await req(notices, "ack", "POST", { t }); sent = [];
r = await (await req(notices, "ask", "POST", { t, message: "What does it mean?" })).json(); assert(r.ok, r.error); await req(notices, "ask", "POST", { t, message: "And when?" });
assert.equal(db.prepare("SELECT COUNT(*) n FROM cc_links").get().n, 1); assert.equal(sent.length, 1); assert(sent[0].from.includes("Test Rcic")); assert.equal(sent[0].to[0], "admin@x.ca");
assert.equal((await adm("badge")).questions, 1);
r = (await adm("notice?id=" + id)).sends[0]; assert(r.opened_at && r.viewed_at && r.acked_at && r.unread === 2 && r.hits.length === 2 && r.email_state === "delivered", JSON.stringify(r));
r = await (await req(cchat, "admin/send", "POST", { link: r.chat_id, body: "Here is the answer" }, A)).json(); assert(r.ok, JSON.stringify(r)); assert(sent[1].from.includes("Test Rcic") && sent[1].to[0] === "ann@test.ca");
r = await (await req(notices, "view?t=" + t)).json(); assert.equal(r.messages.length, 3);
r = await adm("copy", { id }); assert.equal((await adm("notice?id=" + r.id)).docs.length, 1); assert.equal((await adm("delete", { id: r.id })).status, 200);
await adm("withdraw", { send: keep.id }); assert.equal((await req(notices, `doc?t=${t}&id=${doc}`)).status, 410);
assert.equal((await adm("list")).rows.length, 1);
r = await adm("copy", { id }); sent = []; assert.equal((await adm("send", { id: r.id, to: { ...to, rcic: "h" } })).status, 200); assert.deepEqual(sent[0].reply_to, ["info@workerpool.ca"]);

// reminders to confirm
{ const nid = r.id; const s = () => db.prepare("SELECT * FROM cn_sends WHERE notice_id = ?").get(nid), rem = (b) => adm("remind", { send: s().id, ...b });
  db.prepare("UPDATE cn_sends SET rcic_id = (SELECT id FROM rcic_profiles WHERE email = 'rcic@firm.test') WHERE id = ?").run(s().id); sent = []; rcicGot.length = 0;
  let x = await rem(); assert.equal(x.status, 200, x.error); assert.equal(sent.length, 1); const e = sent[0];
  assert.equal(e.key, `cn-${s().id}-r1`); assert.match(e.subject, /^Reminder: please confirm/); assert(e.from.includes("Test Rcic")); assert.deepEqual(e.reply_to, ["info@workerpool.ca", "rcic@firm.test"]);
  assert(e.html.includes("/cn/" + s().token) && e.text.includes("/cn/" + s().token) && e.html.includes("Ann") && !e.html.includes("Ann <b>"));
  assert.equal(rcicGot.length, 1); assert(!rcicGot[0].text.includes(s().token)); assert.equal(s().reminders, 1);
  x = await rem(); assert.equal(x.status, 409); assert(x.recent); assert.equal(sent.length, 1);
  assert.equal((await rem({ again: true })).status, 200); assert.equal(s().reminders, 2); assert.equal(sent[1].key, `cn-${s().id}-r2`);
  const was = s().reminded_at; mode = 422; assert.equal((await rem({ again: true })).status, 502); assert.equal(s().reminders, 2); assert.equal(s().reminded_at, was); mode = 200;
  const two = await Promise.all([rem({ again: true }), rem({ again: true })]); assert.equal(two.filter((y) => y.status === 200).length, 1); assert.equal(sent.length, 3);
  db.prepare("UPDATE cn_sends SET email_state = 'bounced'").run(); assert.equal((await rem({ again: true })).status, 409); db.prepare("UPDATE cn_sends SET email_state = 'delivered'").run();
  await req(notices, "ack", "POST", { t: s().token }); x = await rem({ again: true }); assert(x.already); assert.equal(sent.length, 3); }
console.log("notices: all passed");
