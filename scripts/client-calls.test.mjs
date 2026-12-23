// A client's call reaches the admin's phone with the app closed: rings at once, rings again, then "Missed call" however it
// ended. Push services, Resend and Telegram are replaced by a recorder: nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/cchat/[[path]].js";
import { ensurePush } from "../functions/_admin_push.js";

const db = new DatabaseSync(":memory:"); db.exec(readFileSync(new URL("../schema-accounts.sql", import.meta.url), "utf8"));
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a.map((x) => (x === undefined ? null : x)); return st; }, async all() { return { results: db.prepare(sql).all(...v) }; },
  async first() { return db.prepare(sql).get(...v) || null; }, async run() { const r = db.prepare(sql).run(...v); return { meta: { changes: Number(r.changes) } }; } }; return st; };
const env = { DB: { prepare, async batch(l) { const o = []; for (const s of l) o.push(await s.run()); return o; } }, ADMIN_KEY: "k".repeat(20), ADMIN_EMAIL: "admin@x.ca", RESEND_API_KEY: "x", MAIL_FROM: "WorkerPool <noreply@workerpool.ca>", SITE_URL: "https://workerpool.ca" };
let pushes = [], mails = [];
globalThis.fetch = async (u, o = {}) => { u = String(u); if (u.startsWith("https://push.test/")) { pushes.push(+o.headers.TTL); return new Response("", { status: 201 }); } if (u.endsWith("/emails")) { mails.push(JSON.parse(o.body)); return new Response('{"id":"m"}'); } return new Response("{}"); };
const T = "tok_abcdefghijklmnopqrstuvwxyz", P = "ptk_abcdefghijklmnopqrstuvwxyz";
const go = async (path, body, h) => { const w = []; const r = await onRequest({ env, params: { path: path.split("?")[0].split("/") }, waitUntil: (p) => w.push(p),
  request: new Request("https://workerpool.ca/api/cchat/" + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...h }, ...(body ? { body: JSON.stringify(body) } : {}) }) }); await Promise.all(w); return r.json(); };
const cl = (p, b, t = T) => go(p, b, { "x-cc-token": t }), adm = (p, b) => go("admin/" + p, b, { "x-admin-key": env.ADMIN_KEY });
const start = async (t) => { const j = await cl("call", { action: "start", sdp: "v=0 test" }, t); assert.ok(j.ok, JSON.stringify(j)); return j.call.id; };
const events = () => db.prepare("SELECT title, body, url FROM admin_events WHERE tab = 'cchat' ORDER BY id").all();
const reset = () => { pushes = []; mails = []; db.exec("DELETE FROM admin_events; DELETE FROM cc_calls"); };

test("setup", async () => {
  await adm("list"); await ensurePush(env);
  db.exec(`INSERT INTO cc_links (id, token, name, email, state, created, updated, partner_id) VALUES ('link01','${T}','Asha Sample','asha@example.com','active','2026','2026',''),('link02','${P}','Firm Client','fc@example.com','active','2026','2026','P1')`);
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]), b = (a) => Buffer.from(a).toString("base64url");
  db.prepare("INSERT INTO admin_push_subs (id, endpoint, p256dh, auth, label, off, created) VALUES ('d','https://push.test/1',?,?,'phone','[]','2026')").run(b(await crypto.subtle.exportKey("raw", kp.publicKey)), b(crypto.getRandomValues(new Uint8Array(16))));
});
test("rings the phone at once and again while it rings, without counting", async () => {
  reset(); const id = await start(); assert.deepEqual(pushes, [30]); assert.equal(events().length, 0);
  await cl("call?id=" + id); assert.equal(pushes.length, 1);
  db.prepare("UPDATE cc_calls SET created = ?").run(new Date(Date.now() - 13000).toISOString());
  await Promise.all([cl("call?id=" + id), cl("call?id=" + id)]); assert.equal(pushes.length, 2);
  db.prepare("UPDATE cc_calls SET created = ?").run(new Date(Date.now() - 50000).toISOString()); await cl("call?id=" + id); assert.equal(pushes.length, 3); assert.equal((await adm("list")).ring.length, 1);
});
test("the client hangs up first: a missed call, one email for several tries", async () => {
  reset(); let id = await start(); await cl("call", { action: "end", id });
  const e = events(); assert.equal(e.length, 1); assert.match(e[0].title, /Missed call from Asha Sample/); assert.equal(e[0].url, "/admin/#cchat=link01"); assert.equal(pushes.length, 2); assert.equal(pushes[1], 86400);
  assert.equal(mails.length, 1); assert.match(mails[0].subject, /Missed call/); assert.equal(db.prepare("SELECT body FROM cc_msgs ORDER BY id DESC LIMIT 1").get().body, "Missed voice call");
  id = await start(); await cl("call", { action: "end", id }); assert.equal(events().length, 2); assert.equal(mails.length, 1);
});
test("rings out: missed once", async () => {
  reset(); const id = await start(); db.prepare("UPDATE cc_calls SET created = ?").run(new Date(Date.now() - 61000).toISOString());
  await cl("call?id=" + id); await adm("list"); assert.equal(events().length, 1); assert.equal(db.prepare("SELECT state FROM cc_calls").get().state, "missed");
});
test("answered or declined: no missed call", async () => {
  reset(); let id = await start(); await adm("call", { link: "link01", action: "answer", id, sdp: "v=0 a" }); await cl("call", { action: "end", id }); assert.equal(events().length, 0);
  id = await start(); await adm("call", { link: "link01", action: "decline", id }); assert.equal(events().length, 0); assert.equal(mails.length, 0);
});
test("the team calls and hangs up: no missed call; a partner firm's call stays with the firm", async () => {
  reset(); const j = await adm("call", { link: "link01", action: "start", sdp: "v=0 a" }); await adm("call", { link: "link01", action: "end", id: j.call.id }); assert.equal(pushes.length, 0);
  const id = await start(P); await cl("call", { action: "end", id }, P); assert.equal(pushes.length, 0); assert.equal(events().length, 0);
});
