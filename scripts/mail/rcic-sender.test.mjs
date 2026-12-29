// Every email about a file with an RCIC (or partner firm) carries that name as the sender: the ones the client gets AND
// the notices that come back. Runs the real client routes on an in-memory database with Resend replaced by a list.
// Run: esbuild scripts/mail/rcic-sender.test.mjs --bundle --format=esm --platform=node --outfile=/tmp/t.mjs && node /tmp/t.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as review from "../../functions/api/review/[[path]].js";
import * as quick from "../../functions/api/quick/[[path]].js";
import * as cards from "../../functions/api/cards/[[path]].js";
import * as fstatus from "../../functions/api/fstatus/[[path]].js";
import * as intake from "../../functions/api/intake/[[path]].js";
import * as cchat from "../../functions/api/cchat/[[path]].js";
import * as esign from "../../functions/api/esign/[[path]].js";
import { signLink } from "../../functions/_esign.js";
import { sendBack } from "../../functions/_intake_return.js";
import { ptoolsTables } from "../../functions/_ptools.js";
import { sha256hex } from "../../functions/_lib.js";
import { buildSpec } from "../../assets/quick-config.js";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync("schema-accounts.sql", "utf8"));
const prepare = (sql) => { const make = (args) => ({
  bind: (...a) => make(a),
  run: async () => { const i = db.prepare(sql).run(...args); return { meta: { changes: Number(i.changes), last_row_id: Number(i.lastInsertRowid) } }; },
  first: async () => db.prepare(sql).get(...args) || null,
  all: async () => ({ results: db.prepare(sql).all(...args) }) }); return make([]); };
const DB = { prepare, batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } };
const env = { DB, RESEND_API_KEY: "test", ADMIN_EMAIL: "admin@workerpool.ca", ADMIN_KEY: "k".repeat(20), MAIL_FROM: "WorkerPool <noreply@workerpool.ca>", SITE_URL: "https://workerpool.ca", ESIGN_SECRET: "s".repeat(32) };
let sent = [];
globalThis.fetch = async (u, o) => { if (String(u) === "https://api.resend.com/emails") sent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ id: "x", ok: true }), { status: 200 }); };
const call = async (mod, path, method, body, headers = {}) => {
  const jobs = [], [p] = path.split("?");
  const r = await mod.onRequest({ env, params: { path: p.split("/") }, waitUntil: (x) => jobs.push(x),
    request: new Request("https://workerpool.ca/api/x/" + path, { method, headers: { "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }) });
  await Promise.all(jobs); return { status: r.status, body: await r.json().catch(() => null) };
};
const put = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o).map(() => "?").join(",")})`).run(...Object.values(o));
const RC = "Gurdeep Test | Falcon Test · powered by WorkerPool Canada", FIRM = "Ruby Rep | Ruby Test · powered by WorkerPool Canada";
const LATER = new Date(Date.now() + 9e8).toISOString(), NOW = new Date().toISOString(), tok = (s) => (s + "x".repeat(30)).slice(0, 30);
const nameOf = (m) => m.from.replace(/^"?(.*?)"? <.*$/, "$1");
const rid = (id) => Buffer.from(id.replace(/ /g, "_")).toString("hex").padEnd(20, "0").slice(0, 20);
let fails = 0;
const check = (label, who, n) => {
  const bad = sent.filter((m) => nameOf(m) !== who);
  // with an RCIC on the file, each email also goes to that RCIC (functions/_rcic.js); not the signing code or a forward to a rep
  const main = sent.filter((m) => m.to[0] !== "g@falcon.test"), copies = sent.length - main.length;
  const want = who === RC && !/^(eSign start|Final review forwarded)/.test(label) ? n : 0;
  const ok = main.length === n && copies === want && !bad.length;
  if (!ok) fails++;
  console.log(ok ? "ok  " : "FAIL", label, sent.map((m) => `\n       ${m.to[0]} <- ${nameOf(m)} | reply ${m.reply_to} | ${m.subject}`).join(""));
  if (who !== "WorkerPool" && !who.startsWith("WorkerPool ")) for (const m of sent) assert.notEqual(m.reply_to, env.ADMIN_EMAIL, label + ": reply goes to the admin inbox");
  sent = [];
};

for (const m of [review, quick, cards, fstatus, intake, cchat]) await call(m, "none", "GET");
await call(esign, "s/info?t=none", "GET"); await ptoolsTables(env);
await call(review, "admin/rcics", "GET", null, { "x-admin-key": env.ADMIN_KEY });
db.exec("CREATE TABLE IF NOT EXISTS rcic_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, licence TEXT, firm TEXT, address TEXT, phone TEXT, email TEXT, updated TEXT)");
for (const t of ["cc_links", "intakes", "intake_invites", "esign_envelopes"]) try { db.exec(`ALTER TABLE ${t} ADD COLUMN rcic_id TEXT`); } catch {}   // _rcic.js adds these once per isolate
put("rcic_profiles", { id: "g", name: "Gurdeep Test", licence: "R1", firm: "Falcon Test", email: "g@falcon.test" });
put("partners", { id: "p1", firm: "Ruby Test", kind: "rcic", licence: "R2", contact: "Ruby Rep", email: "ruby@firm.test", pass_hash: "x", status: "active" });
put("users", { id: "u1", email: "client@test.ca", name: "Client Test", phone: "1", pass_hash: "x", created: NOW });
put("sessions", { token_hash: await sha256hex("sess"), user_id: "u1", expires: LATER });
sent = [];

const kinds = [["RCIC", { rcic_id: "g" }, RC], ["firm", { partner_id: "p1" }, FIRM], ["no RCIC", {}, "WorkerPool"]];
let n = 0;
for (const [k, own, who] of kinds) {
  n++;
  for (const decision of ["approve", "changes"]) {
    const id = `rv${n}${decision}`;
    put("fr_reviews", { id, token: tok(id), client_name: "Client Test", client_email: "client@test.ca", title: "PNP", status: "opened", expires: LATER, created: NOW, ...own,
      ...(k === "RCIC" ? { rcic: JSON.stringify({ name: "Gurdeep Test", licence: "R1", firm: "Falcon Test" }) } : k === "firm" ? { rcic: JSON.stringify({ name: "Ruby Rep", firm: "Ruby Test", email: "ruby@firm.test" }) } : {}) });
    const r = await call(review, "c/respond", "POST", { decision, name: "Client Test", agree: true, comments: "fix" }, { "x-review-token": tok(id) }); assert.equal(r.status, 200, JSON.stringify(r.body));
    check(`Final review ${decision} (${k})`, who, decision === "approve" ? 2 : 1);
  }
  const resp = db.prepare("SELECT id FROM fr_responses WHERE review_id = ?").get(`rv${n}approve`).id;
  if (k !== "firm") {
    const mk = await call(review, "admin/forward", "POST", { id: `rv${n}approve`, response_id: resp, name: "Rep" }, { "x-admin-key": env.ADMIN_KEY }); assert.equal(mk.status, 200, JSON.stringify(mk.body));
    const fw = await call(review, "admin/forward-email", "POST", { id: `rv${n}approve`, fid: mk.body.fid, to: "rep@test.ca", email: "rep@test.ca" }, { "x-admin-key": env.ADMIN_KEY }); assert.equal(fw.status, 200, JSON.stringify(fw.body));
    check(`Final review forwarded (${k})`, who, 1);
  }
  put("quick_forms", { id: "q" + n, token: tok("q" + n), name: "Client Test", email: "client@test.ca", spec: JSON.stringify({ title: "Temp", sections: [], docs: [] }), state: "open", expires: LATER, created: NOW, ...own });
  let r = await call(quick, `submit?t=${tok("q" + n)}`, "POST", { consent: true, partial: true }); assert.equal(r.status, 200, JSON.stringify(r.body));
  check(`Temporary form submitted (${k})`, who, 2);
  put("fs_files", { id: "f" + n, token: tok("f" + n), name: "Client Test", email: "client@test.ca", title: "PNP", status: "submitted", created: NOW, ...own });
  r = await call(fstatus, `request?t=${tok("f" + n)}`, "POST", { message: "any news?" }); assert.equal(r.status, 200, JSON.stringify(r.body));
  check(`Status update requested (${k})`, who, 2);
  put("card_vault", { id: own.partner_id ? "p:p1" : "main" + (k === "no RCIC" ? "2" : ""), pub: "p", fp: "fp", wrapped: "w", created: NOW });
  put("card_requests", { id: "c" + n, token: tok("c" + n), name: "Client Test", email: "client@test.ca", purpose: "Fee", state: "open", expires: LATER, created: NOW, ...own });
  r = await call(cards, `submit?t=${tok("c" + n)}`, "POST", { fp: "fp", enc: { ek: "A".repeat(512), iv: "A".repeat(16), ct: "A".repeat(120) }, holder: "Client Test", email: "client@test.ca", phone: "4035550100",
    addr: { line1: "1 St", city: "Calgary", postal: "T1T1T1", country: "Canada" }, last4: "1111", brand: "Visa", sign: "Client Test", consent: "yes", agree: true }); assert.equal(r.status, 200, JSON.stringify(r.body));
  check(`Card details received (${k})`, who, 1);
  put("cc_links", { id: "l" + n, token: tok("l" + n), name: "Client Test", email: "client@test.ca", state: "active", created: NOW, ...own });
  r = await call(cchat, `send?t=${tok("l" + n)}`, "POST", { body: "hello" }); assert.equal(r.status, 200, JSON.stringify(r.body));
  check(`Chat message from client (${k})`, who, 1);
  put("intakes", { id: "i" + n, user_id: "u1", form_key: "trv-out", status: "draft", data: "{}", created: NOW, updated: NOW, ...own });
  const ck = { cookie: "wp_s=sess" };
  r = await call(intake, "submit", "POST", { id: "i" + n, partial: true, consent: true, keep: "no" }, ck); assert.equal(r.status, 200, JSON.stringify(r.body));
  check(`Intake form submitted (${k})`, who, own.partner_id ? (sent.length === 3 ? 3 : 2) : 2);
  r = await call(intake, "reopen", "POST", { id: "i" + n }, ck); assert.equal(r.status, 200, JSON.stringify(r.body));
  check(`Intake form reopened (${k})`, who, own.partner_id ? (sent.length === 2 ? 2 : 1) : 1);
  await sendBack(env, db.prepare("SELECT * FROM intakes WHERE id = ?").get("i" + n), { questions: [{ l: "Q?" }] });
  if (k === "RCIC") assert.deepEqual(sent[0].reply_to, ["info@workerpool.ca", "g@falcon.test"]);   // replies reach WorkerPool and the RCIC
  check(`Intake sections sent back (${k})`, who, 1);
}
for (const [k, rc, who] of [["RCIC", "g", RC], ["no RCIC", null, "WorkerPool via WorkerPool eSign"]]) for (const what of ["start", "decline", "expired"]) {
  const id = `e${k[0]}${what}`, e = { id, owner: "admin", owner_name: "WorkerPool", owner_email: "admin@workerpool.ca", title: "Retainer", status: "sent", rcic_id: rc, created: NOW, sent_at: NOW, expires_at: what === "expired" ? "2020-01-01" : LATER };
  put("esign_envelopes", e);
  put("esign_recipients", { id: rid(id), env_id: id, role: "signer", name: "Client Test", email: "client@test.ca", nonce: "n1", status: "sent", sess_hash: await sha256hex("esign-sess|s1"), sess_expires: LATER });
  const t = (await signLink(env, db.prepare("SELECT * FROM esign_recipients WHERE id = ?").get(rid(id)))).match(/[?&#]t=([^&]+)/)[1];
  const r = await call(esign, `s/${what === "expired" ? "start" : what}`, "POST", { t: decodeURIComponent(t), s: "s1", reason: "no thanks" });
  assert.equal(r.status, what === "expired" ? 410 : 200, JSON.stringify(r.body));
  if (what === "decline" && rc) assert.deepEqual(sent.find((m) => m.to[0] === "admin@workerpool.ca").reply_to, ["client@test.ca", "info@workerpool.ca", "g@falcon.test"]);   // Reply reaches the client
  check(`eSign ${what} (${k})`, who, 1);
}
console.log(fails ? `${fails} FAILED` : "all passed"); process.exit(fails ? 1 : 0);
