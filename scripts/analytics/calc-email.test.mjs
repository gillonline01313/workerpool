// "Email me my results" on the calculators: saved for admin Analytics, emailed as plain text and HTML, optional draw alerts.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequestPost } from "../../functions/api/calc-email.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  const make = (sql, args) => ({
    async run() { db.prepare(sql).run(...args); return { success: true }; },
    async first() { return db.prepare(sql).get(...args) || null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
  });
  return { db, prepare(sql) { const s = make(sql, []); s.bind = (...a) => make(sql, a); return s; } };
}
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const body = (over = {}) => ({
  email: "Asha@Example.com", consent: true, calc: "fcip", name: "FCIP Calculator", page: "/tools/calculators/fcip/", short: "FCIP points", alerts: "rcip",
  answers: [["Community", "Kelowna, BC"], ["Job offer NOC", "60010"]],
  result: { main: { title: "Kelowna, BC ranking score", total: 74, max: 125, verdict: "You meet the federal basics <script>x</script>",
    rows: [["Job offer (estimate)", 20, null], ["Work experience", 10, 25]], checks: [{ name: "Federal FCIP eligibility", ok: true, items: [[true, "NCLC 5 in French"]] }], notes: ["Most communities need 50 points"] },
    panels: [], draws: { title: "FCIP – Kelowna, BC", page: "/draws/rcip-fcip/", lines: [], status: ["FCIP – Kelowna: Doesn't publish draw results. https://www.sdecb.com/en/pilot-program/"], you: "" } },
  ...over,
});
const call = (env, b, ua = PHONE) => onRequestPost({ env, request: new Request("https://workerpool.ca/api/calc-email", { method: "POST", headers: { "content-type": "application/json", "user-agent": ua }, body: JSON.stringify(b) }) });

test("emails the results, keeps them for the admin and adds the draw alert", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { sent.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); });
  const DB = d1(), env = { DB, RESEND_API_KEY: "re_test" };
  const res = await (await call(env, body())).json();
  assert.equal(res.ok, true);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["asha@example.com"]);
  assert.match(sent[0].subject, /FCIP results: 74 \/ 125/);
  assert.match(sent[0].text, /Kelowna, BC ranking score: 74 \/ 125/);
  assert.match(sent[0].text, /Doesn't publish draw results/);
  assert.match(sent[0].html, /&lt;script&gt;/, "text from the browser is escaped");
  assert.doesNotMatch(sent[0].html, /<script>/);
  const row = DB.db.prepare("SELECT email, calc, total, max, alerts, sent, payload FROM calc_emails").get();
  assert.equal(row.email, "asha@example.com"); assert.equal(row.total, 74); assert.equal(row.alerts, "rcip"); assert.equal(row.sent, 1);
  assert.deepEqual(JSON.parse(row.payload).answers[0], ["Community", "Kelowna, BC"]);
  assert.equal(DB.db.prepare("SELECT programs FROM draw_alerts").get().programs, "rcip");
});

test("needs consent and a real email, and ignores bots and the spam trap", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 200 }));
  const env = { DB: d1(), RESEND_API_KEY: "re_test" };
  assert.equal((await call(env, body({ consent: false }))).status, 400);
  assert.equal((await call(env, body({ email: "nope" }))).status, 400);
  assert.equal((await (await call(env, body({ website: "x" }))).json()).ok, true);
  assert.equal((await (await call(env, body(), "curl/8.0")).json()).ok, true);
  assert.equal(env.DB.db.prepare("SELECT name FROM sqlite_master WHERE name='calc_emails'").get(), undefined, "nothing saved for spam or bots");
});
