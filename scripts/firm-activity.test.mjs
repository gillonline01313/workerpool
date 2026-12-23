// Admin → Partners → Activity: what a firm did and what failed, never whose file it was.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest as partners } from "../functions/api/partners/[[path]].js";
import { wantsLog, logPortal, scrub, portalRoute } from "../functions/_firm_log.js";
import { FORMS } from "../assets/intake-config.js";
import { kindOf } from "../functions/_partners.js";
import { hashPassword } from "../functions/_lib.js";

const db = new DatabaseSync(":memory:");
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a.map((x) => (x === undefined ? null : typeof x === "boolean" ? +x : x)); return st; },
  async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; }, async run() { const r = db.prepare(sql).run(...v); return { meta: { changes: Number(r.changes) } }; } }; return st; };
const env = { DB: { prepare, async batch(l) { const o = []; for (const s of l) o.push(await s.run()); return o; } }, ADMIN_KEY: "k", SITE_URL: "https://workerpool.ca" };
globalThis.fetch = async () => new Response("{}");
const ctx = (path, body, headers = {}) => { const u = new URL("https://workerpool.ca/api/partners/" + path);
  return { env, params: { path: u.pathname.replace("/api/partners/", "").split("/") }, request: new Request(u, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140", ...headers }, body: body ? JSON.stringify(body) : undefined }) }; };
let cookie = "";
const go = async (path, body) => { const c = ctx(path, body, { cookie }), r = await partners(c), copy = r.clone(); if (wantsLog(c.request)) await logPortal(c.request, env, copy); return { s: r.status, j: await r.json(), r }; };
const adm = async (path) => (await partners(ctx("admin/" + path, null, { "x-admin-key": "k" }))).json();

test("setup: a paying firm", async () => {
  await adm("list");
  db.prepare(`INSERT INTO partners (id, firm, email, contact, pass_hash, status, created, credits_tr, agreed_at) VALUES ('firm-0001', 'Sample Firm', 'rep@example.com', 'Rep', ?, 'active', '2026-12-01T00:00:00.000Z', 1, '2026-12-01T00:00:00.000Z')`).run(await hashPassword("correct horse 1"));
});
test("sign-ins, wrong passwords, an action and an error are recorded; the same thing again is counted", async () => {
  await go("login", { email: "rep@example.com", password: "nope" }); await go("login", { email: "rep@example.com", password: "nope" });
  const ok = await go("login", { email: "rep@example.com", password: "correct horse 1" }); assert.equal(ok.s, 200); cookie = ok.r.headers.get("set-cookie").split(";")[0];
  await go("me"); await go("me");
  const f = { f: Object.keys(FORMS).find((k) => kindOf(k) === "tr"), label: "Asha Secret", email: "asha@secret.example" }, one = await go("link", f); assert.equal(one.s, 200, JSON.stringify(one.j));
  const two = await go("link", f); assert.equal(two.s, 402);
  await go("oops", { msg: "x is undefined “Asha Secret”", at: "index.html:10" });
  const a = await adm("activity?id=firm-0001"), T = a.rows.map((x) => x.text);
  assert.deepEqual(a.rows.filter((x) => x.text === "Sign-in failed").map((x) => [x.n, x.detail, x.dev]), [[2, "Wrong password", "Windows · Chrome"]]);
  for (const t of ["Signed in", "Opened the portal", "Accepted the partner terms"]) assert.equal(T.filter((x) => x === t).length, 1, t);
  assert.equal(T.filter((x) => /^Client link created: /.test(x)).length, 1);
  const bad = a.rows.find((x) => x.text === "Create a client link"); assert.ok(bad.bad); assert.match(bad.detail, /no .* credits left/); assert.equal(bad.code, 402);
  assert.equal(a.problems, 4); assert.equal(a.checks[0].text, "Can sign in"); assert.equal((await adm("list")).rows[0].problems, 4);
  assert.doesNotMatch(JSON.stringify(a), /asha|secret/i);
});
test("credit history of a private firm names nobody", async () => {
  for (const r of ["eSign: Asha Secret retainer", "Payroll: Secret Farms Ltd pay run", "Refund: link turned off before use – Asha Secret"]) db.prepare(`INSERT INTO partner_ledger (partner_id, kind, delta, reason, created) VALUES ('firm-0001', 'es', 1, ?, '2026-12-02')`).run(r);
  assert.doesNotMatch(JSON.stringify((await adm("ledger?id=firm-0001")).ledger), /Secret/); assert.doesNotMatch(JSON.stringify(await adm("activity?id=firm-0001")), /Secret/);
});
test("names in error texts are removed; only portal requests with the firm's session count", async () => {
  assert.equal(scrub("“Asha IMM5257.pdf” doesn't match its file type."), "[name] doesn't match its file type.");
  assert.equal(scrub("Open every document before you confirm. Not opened yet: Asha passport, Letter."), "Open every document before you confirm. Not opened yet: [documents]");
  assert.equal(scrub("Asha Secret passport was removed from storage."), "[file] was removed from storage.");
  assert.equal(scrub("Mail to a@b.ca or 604 555 0100 failed"), "Mail to [email] or [number] failed");
  assert.equal(portalRoute("/api/partners/admin/list"), null); assert.equal(portalRoute("/api/intake/save"), null); assert.equal(portalRoute("/api/review/admin/upload"), "review/upload");
  assert.equal(wantsLog(new Request("https://workerpool.ca/api/partners/me")), false); assert.equal(wantsLog(new Request("https://workerpool.ca/api/partners/me", { headers: { cookie: "wp_p=a", "x-admin-key": "k" } })), false);
  assert.equal((await partners(ctx("admin/activity?id=firm-0001"))).status, 401);
});
test("emergency access shows who the clients are, is logged, and hides them again when closed", async () => {
  const post = async (path, b) => (await partners(ctx("admin/" + path, b, { "x-admin-key": "k" }))).json(), act = () => adm("activity?id=firm-0001");
  let a = await act(); assert.deepEqual([a.names, a.open, a.passcode], [false, null, false]);
  assert.equal((await post("passcode-set", { passcode: "long enough 1" })).ok, true);
  assert.equal((await post("emergency", { id: "firm-0001", passcode: "wrong", reason: "client can't open form" })).ok, false); assert.equal((await act()).names, false);
  assert.equal((await post("emergency", { id: "firm-0001", passcode: "long enough 1", reason: "client can't open form" })).ok, true);
  a = await act(); assert.equal(a.open.kind, "emergency"); assert.equal(a.rows.find((x) => /^Client link created/.test(x.text)).who, "Asha Secret");
  assert.ok((await adm("privacy?id=firm-0001")).log.some((x) => x.what === "Client names in Activity"));
  await post("access-end", { id: "firm-0001" }); a = await act(); assert.equal(a.names, false); assert.doesNotMatch(JSON.stringify(a), /asha/i);
});
test("a visitor alert links to that visitor", async () => {
  const { formatPortalDwell } = await import("../functions/_tg_analytics.js"), { fromText } = await import("../functions/_admin_push.js");
  const t = formatPortalDwell({ name: "Youth", email: "e", host: "h" }, { page: "home", path: "/", dur: 70, vid: "abc123def4" }), n = fromText({}, t, "analytics");
  assert.equal(n.url, "/admin/#visitor=abc123def4"); assert.match(n.body, /🌐 home/); assert.doesNotMatch(n.body, /https/);
});
test("a paused firm says so", async () => { db.exec(`UPDATE partners SET status = 'suspended'`); assert.equal((await adm("activity?id=firm-0001")).checks[0].text, "Account is paused"); });
