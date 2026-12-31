// WhatsApp assistant (functions/_wabot.js, functions/api/wabot) on an in-memory database, with Meta faked.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/wabot/[[path]].js";
import { onRequest as quick } from "../functions/api/quick/[[path]].js";
import { parseDate, parseAnswer, isQuestion } from "../functions/_wabot.js";
const KEY = "k".repeat(20), SECRET = "a".repeat(32), db = new DatabaseSync(":memory:"), files = new Map();
const prepare = (sql) => { let v = []; const nums = () => { const n = Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((m) => +m[1])); assert.equal(v.length, n, "bound values: " + sql); };
  const st = { bind(...a) { v = a; return st; }, async all() { nums(); return { results: db.prepare(sql).all(...v) }; }, async first() { nums(); return db.prepare(sql).get(...v) || null; }, async run() { nums(); return { meta: { changes: Number(db.prepare(sql).run(...v).changes) } }; } }; return st; };
const env = { ADMIN_KEY: KEY, RESEND_API_KEY: "x", DB: { prepare, async batch(l) { for (const s of l) await s.run(); } },
  RESUMES: { async put(k, b) { files.set(k, b); }, async get(k) { const b = files.get(k); return b ? { body: b, async arrayBuffer() { return b; } } : null; }, async delete(k) { files.delete(k); } } };
const sent = [], mails = []; const PDF = new TextEncoder().encode("%PDF-1.4 test file");
globalThis.fetch = async (u, o = {}) => { u = String(u); const J = (x, s = 200) => new Response(JSON.stringify(x), { status: s });
  if (u.endsWith("/messages")) { sent.push(JSON.parse(o.body)); return J({ messages: [{ id: "out" + sent.length }] }); }
  if (u.includes("display_phone_number")) return o.headers.Authorization === "Bearer good" ? J({ display_phone_number: "+1 780-555-0100", verified_name: "WP" }) : J({ error: { message: "bad token" } }, 401);
  if (u.includes("graph.facebook.com")) return J({ url: u.includes("evil") ? "https://evil.example/x" : "https://lookaside.fbsbx.com/x", mime_type: "application/pdf", file_size: PDF.length });
  if (u.includes("lookaside")) return new Response(PDF);
  if (u.includes("resend")) { mails.push(JSON.parse(o.body)); return J({ id: "1" }); }
  return J({ ok: true, result: { message_id: 1 } }); };
const req = async (fn, base, p, b, h = { "x-admin-key": KEY }) => { const r = await fn({ env, params: { path: p.split("?")[0].split("/") }, request: new Request(`https://workerpool.ca/api/${base}/${p}`, { method: b ? "POST" : "GET", headers: h, body: b ? JSON.stringify(b) : undefined }) }); return { s: r.status, ...(await r.json()) }; };
const api = (p, b, h) => req(onRequest, "wabot", p, b, h);
let n = 0;
async function hook(msg, { sig, from = "919800000001" } = {}) {
  const raw = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "123456789" }, contacts: [{ profile: { name: "Asha" } }], messages: [{ from, id: "in" + ++n, ...msg }] } }] }] });
  return (await onRequest({ env, params: { path: ["hook"] }, request: new Request("https://workerpool.ca/api/wabot/hook", { method: "POST", body: raw, headers: { "x-hub-signature-256": sig || "sha256=" + createHmac("sha256", SECRET).update(raw).digest("hex") } }) })).status;
}
const text = (t, o) => hook({ type: "text", text: { body: t } }, o), last = () => { const m = sent.at(-1); return m.text ? m.text.body : m.interactive.body.text; };
const tap = (i) => { const a = sent.at(-1).interactive.action, l = a.buttons ? a.buttons.map((b) => b.reply) : a.sections[0].rows; return hook({ type: "interactive", interactive: { button_reply: l[i] } }); };
const doc = (id = "m1") => hook({ type: "document", document: { id, filename: "scan.pdf", mime_type: "application/pdf" } });
const formData = (id) => JSON.parse(db.prepare("SELECT data FROM quick_forms WHERE id = ?").get(id).data);
const chat = (id) => db.prepare("SELECT * FROM wa_chats WHERE id = ?").get(id);
let F, C, code;

test("dates and answers", () => {
  assert.equal(parseDate("15 March 1990"), "1990-03-15"); assert.equal(parseDate("March 5th, 1990"), "1990-03-05"); assert.equal(parseDate("25/12/2001"), "2001-12-25"); assert.equal(parseDate("03/04/1990"), "?"); assert.equal(parseDate("31 feb 1990"), "");
  assert.equal(parseAnswer({ t: "c" }, "usa").v, "United States"); assert.equal(parseAnswer({ t: "c" }, "india").v, "India"); assert.ok(parseAnswer({ t: "c" }, "xx").error); assert.equal(parseAnswer({ t: "s", o: ["A", "B"] }, "2").v, "B"); assert.ok(parseAnswer({ t: "yn" }, "maybe").error);
  assert.ok(isQuestion("how long will it take")); assert.ok(!isQuestion("Kaur"));
});
test("set up: admin only, checked with Meta, secrets never sent back", async () => {
  assert.equal((await api("settings", null, {})).s, 401); assert.equal((await api("settings", { token: "bad", phone_id: "123456789", secret: SECRET })).s, 400);
  assert.equal((await api("settings", { token: "good", phone_id: "123456789", secret: SECRET })).s, 200);
  const r = await api("settings"); assert.equal(r.ready, true); assert.ok(!JSON.stringify(r).includes(SECRET)); assert.ok(!JSON.stringify(r).includes("good"));
  const g = (t) => onRequest({ env, params: { path: ["hook"] }, request: new Request(`https://workerpool.ca/api/wabot/hook?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=77`) });
  assert.equal(await (await g(r.verify)).text(), "77"); assert.equal((await g("x")).status, 403);
});
test("unsigned messages are refused", async () => { assert.equal(await text("hi", { sig: "sha256=" + "0".repeat(64) }), 403); assert.equal(sent.length, 0); });
test("start link, consent, questions", async () => {
  const rc = "r1"; await req(quick, "quick", "admin/rcics", {}); db.prepare("INSERT INTO rcic_profiles (id, name, firm, email) VALUES ('r1','Rita Sample','Sample Immigration','rita@example.com')").run();
  F = (await req(quick, "quick", "admin/create", { name: "Asha Verma", email: "asha@example.com", blocks: ["marital"], docs: ["passport", "photo"], questions: [{ l: "When do you want to travel?", t: "d" }], rcic: rc })).id;
  assert.equal((await api("forms")).rows.length, 1); const r = await api("create", { form: F }); C = r.id; code = r.start.link.match(/WP-(\w{8})/)[1]; assert.match(r.start.link, /wa\.me\/17805550100/);
  assert.equal((await api("create", { form: F })).s, 409); assert.equal((await api("forms")).rows.length, 0);
  await text(`Hi, I'm ready to start. My file code is WP-${code}`); assert.match(last(), /automated assistant for Rita Sample, Sample Immigration/); assert.match(last(), /can't give immigration advice/);
  await tap(0); assert.match(last(), /Current marital status/); assert.equal(sent.at(-1).interactive.type, "list");
  await tap(0); assert.deepEqual(formData(F).marital.status, "Single"); assert.match(last(), /ever been married/);
});
test("another phone can't use the same code", async () => { const k = sent.length; await text(`WP-${code}`, { from: "15550001111" }); assert.equal(chat(C).wa, "919800000001"); assert.equal(sent.length, k + 1); assert.match(last(), /passed this to our team/); });
test("a question goes to the admin and the RCIC, then the script goes on", async () => {
  const m = mails.length; await text("How long will my visa take?"); assert.match(last(), /passed your question to Rita Sample/); assert.match(last(), /ever been married/);
  assert.equal(chat(C).needs, 1); assert.ok(mails.slice(m).some((x) => String(x.to).includes("rita@example.com"))); assert.ok(db.prepare("SELECT COUNT(*) n FROM admin_events WHERE tab = 'wabot'").get().n >= 1);
  assert.equal((await api("reply", { id: C, text: "About [CONSULTANT: add time]" })).s, 400); assert.equal((await api("reply", { id: C, text: "We will confirm after filing." })).s, 200);
  assert.equal(sent.at(-1).text.body, "We will confirm after filing."); assert.equal(chat(C).needs, 0);
});
test("old buttons, wrong answers, BACK, SKIP", async () => {
  await hook({ type: "interactive", interactive: { button_reply: { id: "marital||status=1", title: "Married" } } }); assert.equal(formData(F).marital.status, "Single"); assert.match(last(), /earlier question/);
  await text("no"); assert.equal(formData(F).marital.prev_yn, "No"); assert.match(last(), /When do you want to travel/);
  await text("back"); assert.equal(formData(F).marital.prev_yn, undefined); assert.match(last(), /ever been married/); await text("no");
  await text("03/04/2027"); assert.match(last(), /day from the month/); await text("3 April 2027"); assert.equal(formData(F).x_custom.q1, "2027-04-03"); assert.match(last(), /Please send: \*Passport/);
});
test("documents: saved to the right item, one note per document, unknown hosts refused", async () => {
  await text("done"); assert.match(last(), /SKIP if you don't have it/); await doc("evil"); assert.match(last(), /couldn't open/); assert.equal(files.size, 0);
  await doc(); assert.match(last(), /Saved/); const k = sent.length; await doc("m2"); assert.equal(sent.length, k); assert.equal(db.prepare("SELECT COUNT(*) n FROM quick_docs WHERE doc_key = 'passport'").get().n, 2);
  await text("DONE"); assert.match(last(), /Digital photo/); await text("skip"); assert.match(last(), /everything I need to ask/); assert.match(last(), /1 item was skipped/);
});
test("a file at another moment: asks which document", async () => {
  await doc("m3"); assert.match(last(), /Which document is it/); await text("9"); assert.match(last(), /number of the document/); await text("2");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM quick_docs WHERE doc_key = 'photo'").get().n, 1); assert.match(last(), /everything I need to ask/);
  await doc("m4"); await text("3"); assert.equal(db.prepare("SELECT COUNT(*) n FROM admin_client_docs").get().n, 1); assert.equal(chat(C).needs, 1);
});
test("nothing is submitted before the client confirms", async () => {
  await tap(1); assert.equal(db.prepare("SELECT state FROM quick_forms WHERE id = ?").get(F).state, "open"); await text("confirm");
  const q = db.prepare("SELECT * FROM quick_forms WHERE id = ?").get(F); assert.equal(q.state, "submitted"); assert.ok(q.consent_at); assert.equal(chat(C).state, "finished"); assert.match(last(), /for review/);
  await text("thanks"); assert.match(last(), /passed this/); const k = sent.length; await text("one more thing"); assert.equal(sent.length, k);
});
test("STOP is final until START; the same message twice counts once", async () => {
  await text("STOP"); assert.equal(chat(C).state, "stopped"); assert.equal((await api("reply", { id: C, text: "hi" })).s, 409); const k = sent.length; await text("hello"); assert.equal(sent.length, k);
  const c0 = db.prepare("SELECT COUNT(*) n FROM wa_msgs").get().n; n--; await text("hello"); assert.equal(db.prepare("SELECT COUNT(*) n FROM wa_msgs").get().n, c0);
});
test("repeating sections: rows are added until the client says no", async () => {
  const f = (await req(quick, "quick", "admin/create", { name: "Ravi Test", blocks: ["travel"], docs: [] })).id, r = await api("create", { form: f }), o = { from: "919800000002" }, c = r.start.link.match(/WP-(\w{8})/)[1];
  await text(`WP-${c}`, o); await text("yes", o);
  for (let i = 0; i < 60 && chat(r.id).state === "active" && !/everything I need/.test(last()); i++) {
    const q = last(); await text(/another one to add/.test(q) ? (/1 added/.test(q) ? "yes" : "no") : /Do you have any/.test(q) ? "no" : /Trips outside|Country visited/i.test(q) ? "India" : /\*From|From\b|\bTo\b/.test(q) ? "5 May 2024" : /Purpose/.test(q) ? "1" : /ever|abroad|has the applicant/i.test(q) ? (/outside|abroad|other countr/i.test(q) ? "yes" : "no") : "no", o);
  }
  assert.match(last(), /everything I need/); const d = formData(f); if (d.travel.abroad_yn === "Yes") assert.equal(d.trips.length, 2);
});
test("24 hours after the last message, replies are refused", async () => { const id = db.prepare("SELECT id FROM wa_chats WHERE wa = '919800000002'").get().id; db.prepare("UPDATE wa_chats SET last_in = ? WHERE id = ?").run(new Date(Date.now() - 25 * 3600e3).toISOString(), id); assert.equal((await api("reply", { id, text: "x" })).s, 409); });
test("list, chat, delete", async () => { assert.equal((await api("list")).rows.length, 3); const r = await api("chat?id=" + C); assert.ok(r.msgs.length > 10); assert.equal(r.row.rcic, "Rita Sample"); await api("delete", { id: C }); assert.equal((await api("chat?id=" + C)).s, 404); });
