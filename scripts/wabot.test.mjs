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
await (await import("../functions/_partners.js")).ensureIntake(env);   // the live database has the intake tables already
const sent = [], mails = [], tgOut = []; const PDF = new TextEncoder().encode("%PDF-1.4 test file");
db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, phone TEXT, pass_hash TEXT NOT NULL, created TEXT, step TEXT, profile TEXT, fail_count INTEGER DEFAULT 0, locked_until TEXT DEFAULT '')");
globalThis.fetch = async (u, o = {}) => { u = String(u); const J = (x, s = 200) => new Response(JSON.stringify(x), { status: s });
  if (u.endsWith("/messages")) { sent.push(JSON.parse(o.body)); return J({ messages: [{ id: "out" + sent.length }] }); }
  if (u.includes("display_phone_number")) return o.headers.Authorization === "Bearer good" ? J({ display_phone_number: "+1 780-555-0100", verified_name: "WP" }) : J({ error: { message: "bad token" } }, 401);
  if (u.includes("graph.facebook.com")) return J({ url: u.includes("evil") ? "https://evil.example/x" : "https://lookaside.fbsbx.com/x", mime_type: "application/pdf", file_size: PDF.length });
  if (u.includes("lookaside")) return new Response(PDF);
  if (u.includes("resend")) { mails.push(JSON.parse(o.body)); return J({ id: "1" }); }
  if (u.includes("api.telegram.org/file/")) return new Response(PDF);
  if (u.includes("api.telegram.org")) { const m = u.split("/").pop(), b = JSON.parse(o.body || "{}"); tgOut.push({ m, ...b, bot: u.match(/bot(\d+):/)[1] });
    return J({ ok: true, result: m === "getMe" ? { username: "WorkerPoolCaBot", first_name: "WP" } : m === "getFile" ? { file_path: b.file_id === "bad" ? "../x" : "documents/f1.pdf" } : { message_id: tgOut.length } }); }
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
const formDocs = (id) => JSON.parse(db.prepare("SELECT spec FROM quick_forms WHERE id = ?").get(id).spec).docs;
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
  await text(`Hi, I'm ready to start. My file code is WP-${code}`); assert.match(last(), /automated assistant for Rita Sample, Sample Immigration/); assert.match(last(), /can't give immigration advice/); assert.match(last(), /finish in one go/); assert.equal(sent.at(-1).type, "interactive"); assert.ok(last().length < 950);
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
  await doc("m4"); await text("3"); assert.equal(db.prepare("SELECT COUNT(*) n FROM quick_docs WHERE doc_key = 'x_chat'").get().n, 1); assert.equal(formDocs(F).at(-1).l, "Other documents sent in chat"); assert.equal(chat(C).needs, 1);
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

const TOK = "123456789:" + "A".repeat(35), tgMsgs = () => tgOut.filter((x) => x.m === "sendMessage" && x.bot === "123456789"), tl = () => tgMsgs().at(-1);
const secret = () => db.prepare("SELECT v FROM wa_settings WHERE k = 'tg_hook'").get().v;
const tg = async (u, sec) => (await onRequest({ env, params: { path: ["tg"] }, request: new Request("https://workerpool.ca/api/wabot/tg", { method: "POST", body: JSON.stringify(u), headers: { "x-telegram-bot-api-secret-token": sec ?? secret() } }) })).status;
let mid = 0; const say = (x, o = {}) => tg({ message: { message_id: ++mid, chat: { id: 555, type: "private", first_name: "Meena", ...o }, from: { id: 555 }, ...(typeof x === "string" ? { text: x } : x) } });
const press = (i) => { const k = tl(); return tg({ callback_query: { id: "c" + ++mid, data: k.reply_markup.inline_keyboard[i][0].callback_data, message: { message_id: 9, chat: { id: 555, type: "private", first_name: "Meena" }, reply_markup: k.reply_markup } } }); };
let TF, TC;
test("Telegram: connect a clients' bot, never the alerts bot", async () => {
  assert.equal((await api("telegram", { token: "x" })).s, 400); db.prepare("INSERT OR REPLACE INTO tg_settings (k, v) VALUES ('token', ?)").run(TOK);
  assert.match((await api("telegram", { token: TOK })).error, /admin alerts/); db.prepare("DELETE FROM tg_settings WHERE k = 'token'").run();
  assert.equal((await api("telegram", { token: TOK }, {})).s, 401); assert.equal((await api("telegram", { token: TOK })).bot, "WorkerPoolCaBot");
  const h = tgOut.find((x) => x.m === "setWebhook"); assert.equal(h.url, "https://workerpool.ca/api/wabot/tg"); assert.equal(h.secret_token, secret()); assert.ok(!JSON.stringify(await api("settings")).includes(TOK));
  assert.equal(await tg({ message: {} }, "wrong"), 403);
});
test("Telegram: both links, start, buttons, questions", async () => {
  TF = (await req(quick, "quick", "admin/create", { name: "Meena <Rao>", email: "meena@example.com", blocks: ["marital"], docs: ["passport"], rcic: "r1" })).id;
  const r = await api("create", { form: TF }), code = r.start.tg.match(/start=(\w{8})$/)[1]; TC = r.id; assert.match(r.start.message, /WhatsApp: https:\/\/wa\.me[\s\S]*Telegram: https:\/\/t\.me\/WorkerPoolCaBot/);
  const k = db.prepare("SELECT COUNT(*) n FROM wa_chats").get().n; await say("/start"); assert.match(tl().text, /personal link/); assert.equal(db.prepare("SELECT COUNT(*) n FROM wa_chats").get().n, k);
  await say("/start " + code, { id: -7, type: "group" }); assert.equal(chat(TC).wa, null);
  await say("/start " + code); assert.equal(chat(TC).wa, "tg:555"); assert.match(tl().text, /automated assistant for Rita Sample/); const wa = sent.length;
  await press(0); assert.match(tl().text, /<b>Marital status<\/b>/); assert.equal(tgOut.filter((x) => x.m === "editMessageReplyMarkup").at(-1).reply_markup.inline_keyboard[0][0].text, "✓ I agree");
  await press(0); assert.equal(formData(TF).marital.status, "Single"); await say("what is the fee?"); assert.equal(chat(TC).needs, 1); assert.match(tl().text, /passed your question/);
  await say("no"); assert.match(tl().text, /Please send: <b>Passport/); await say("/start"); assert.match(tl().text, /Please send: <b>Passport/); assert.equal(sent.length, wa);
});
test("Telegram: files, voice notes, sending, replying after a day", async () => {
  await say({ voice: { file_id: "v" } }); assert.match(tl().text, /can't open that kind/);
  await say({ document: { file_id: "bad", file_name: "p.pdf", mime_type: "application/pdf" } }); assert.match(tl().text, /couldn't open/);
  await say({ document: { file_id: "big", file_name: "p.pdf", mime_type: "application/pdf", file_size: 2e7 } }); assert.match(tl().text, /over 10 MB/);
  await say({ document: { file_id: "ok", file_name: "p.pdf", mime_type: "application/pdf", file_size: 18 } }); assert.match(tl().text, /Saved/); assert.equal(db.prepare("SELECT COUNT(*) n FROM quick_docs WHERE form_id = ?").get(TF).n, 1);
  await press(0); assert.match(tl().text, /everything I need/); await press(0); assert.equal(db.prepare("SELECT state FROM quick_forms WHERE id = ?").get(TF).state, "submitted");
  db.prepare("UPDATE wa_chats SET last_in = ? WHERE id = ?").run(new Date(Date.now() - 9 * 864e5).toISOString(), TC);
  assert.equal((await api("reply", { id: TC, text: "All good <3 *thanks*" })).s, 200); assert.equal(tl().text, "All good <3 *thanks*"); assert.equal(tl().parse_mode, undefined);
  // asked for after the form was sent in: saved on the form, under what was asked
  const pdf = (n) => ({ document: { file_id: "ok", file_name: n, mime_type: "application/pdf", file_size: 18 } }), cnt = (k) => db.prepare("SELECT COUNT(*) n FROM quick_docs WHERE form_id = ? AND doc_key LIKE ?").get(TF, k).n;
  db.prepare("UPDATE quick_forms SET admin_seen = 'x' WHERE id = ?").run(TF); await api("reply", { id: TC, text: "Can you send your passport" }); await say(pdf("pass2.pdf")); assert.equal(cnt("passport"), 2);
  assert.equal(db.prepare("SELECT admin_seen FROM quick_forms WHERE id = ?").get(TF).admin_seen, null); assert.equal(db.prepare("SELECT state FROM quick_forms WHERE id = ?").get(TF).state, "submitted");
  await api("reply", { id: TC, text: "Please send your job offer letter" }); const k = tgMsgs().length; await Promise.all([say(pdf("offer1.pdf")), say(pdf("offer2.pdf"))]); assert.equal(cnt("x_chat_%"), 2); assert.ok(tgMsgs().length - k <= 2); assert.match(tl().text, /Saved/);
  assert.equal(formDocs(TF).length, 2); assert.equal(formDocs(TF)[1].l, "Asked in chat: Please send your job offer letter"); assert.ok((await api("chat?id=" + TC)).msgs.some((x) => x.status === "saved: Asked in chat: Please send your job offer letter"));
  const it = await req(quick, "quick", "admin/item?id=" + TF); assert.equal(it.docs.length, 4); assert.equal(it.missing.length, 0); assert.ok(!db.prepare("SELECT name FROM sqlite_master WHERE name = 'admin_client_docs'").get() || !db.prepare("SELECT COUNT(*) n FROM admin_client_docs").get().n);
  await say("/stop"); assert.equal(chat(TC).state, "stopped"); assert.equal((await api("list")).rows.find((x) => x.id === TC).app, "Telegram");
});
test("Telegram: every question's button fits Telegram's 64 bytes, or falls back to numbers", async () => {
  const { tgPayload } = await import("../functions/_wabot.js"); const p = tgPayload("1", "Q", [["k".repeat(70), "A"], ["b", "B"]]); assert.ok(!p.reply_markup); assert.match(p.text, /1\. A/);
});
/* ---------- regular intake forms ---------- */
const { onRequest: intakeApi } = await import("../functions/api/intake/[[path]].js");
const { formOf, missing: missingOf } = await import("../assets/intake-config.js");
const ik = (p, b) => req(intakeApi, "intake", p, b), irow = (id) => db.prepare("SELECT * FROM intakes WHERE id = ?").get(id), fid = (c) => chat(c).form_id;
// answers every question by its type until the last one, over Telegram as chat user `u`
async function fill(cid, u, { upto = 900, docs = 2 } = {}) {
  let sentDocs = 0, hist = [];
  for (let i = 0; i < upto && chat(cid).state === "active"; i++) {
    const cur = JSON.parse(chat(cid).st).cur || ""; hist.push(cur);
    assert.ok(hist.filter((x) => x === cur).length < 6, "asked again and again: " + cur + " / " + tl().text);
    if (cur === "confirm") return hist;
    const p = (k) => say(k, { id: u });
    if (cur === "agree") { await p("yes"); continue; }
    if (cur.startsWith("more|")) { await p("no"); continue; }
    if (cur.startsWith("doc|")) { if (sentDocs++ < docs) { await p({ document: { file_id: "ok", file_name: "d.pdf", mime_type: "application/pdf", file_size: 18 } }); await p("done"); } else await p("skip"); continue; }
    const a = irow(fid(cid)), [sid, , k] = cur.split("|"), fld = formOf(a).sections.find((s) => s.id === sid).fields.find((f) => f.k === k);
    await p(fld.t === "s" ? fld.o[0] : { yn: "no", cb: "yes", d: "5 May 2024", e: "x@example.com", p: "+1 780 555 0199", n: "3", c: "India" }[fld.t] || "Kaur");
  }
  return hist;
}
test("regular forms: a new one for a client without an account, asked to the end and sent in", async () => {
  assert.equal((await api("create", { new: { f: "eta", name: "Noor Gill", email: "bad" } })).s, 400); assert.equal((await api("create", { new: { f: "nope", name: "N", email: "n@example.com" } })).s, 400);
  const r = await api("create", { new: { f: "eta", name: "Noor Gill", email: "Noor@example.com", phone: "+17805550111", rcic: "r1" } }); assert.equal(r.s, 200, r.error);
  const a = irow(fid(r.id)); assert.equal(a.rcic_id, "r1"); assert.equal(a.status, "draft"); assert.equal(db.prepare("SELECT email FROM users WHERE id = ?").get(a.user_id).email, "noor@example.com");
  await say("/start " + chat(r.id).code, { id: 701 }); assert.match(tl().text, /assistant for Rita Sample/); assert.match(tl().text, /come back to this chat any time/);
  await fill(r.id, 701); assert.match(tl().text, /\/intake\/\?o=/); assert.match(tl().text, /permanently destroy/);
  const b = irow(a.id), d = JSON.parse(b.data); assert.strictEqual(d.declare.consent, true); assert.ok(db.prepare("SELECT COUNT(*) n FROM intake_docs WHERE intake_id = ?").get(a.id).n >= 1); assert.equal(b.status, "draft");
  await say("yes", { id: 701 }); assert.match(tl().text, /whether we keep a copy/); assert.equal(irow(a.id).status, "draft");
  const m = mails.length; await say("2", { id: 701 }); const c = irow(a.id); assert.equal(c.status, "submitted"); assert.equal(c.keep_file, 0); assert.match(c.consent_text, /Keep a copy: No/); assert.equal(chat(r.id).state, "finished");
  assert.ok(mails.slice(m).some((x) => String(x.to).includes("noor@example.com") && /Rita Sample/.test(x.from)));
  // after it's sent in: files go on the form under what was asked, and the form counts as new again
  await ik("admin/item?id=" + a.id); await api("reply", { id: r.id, text: "Please send your job offer letter" }); await say({ document: { file_id: "ok", file_name: "offer.pdf", mime_type: "application/pdf", file_size: 18 } }, { id: 701 });
  const it = await ik("admin/item?id=" + a.id); assert.ok(it.row.req_new); assert.equal(it.extra.at(-1).l, "Asked in chat: Please send your job offer letter"); assert.equal(it.docs.at(-1).doc_key, it.extra.at(-1).k); assert.equal(it.asked.length, 0);
  const ch = await api("chat?id=" + r.id); assert.equal(ch.row.kind, "intake"); assert.equal(ch.row.rcic, "Rita Sample"); assert.equal((await api("list")).rows.find((x) => x.id === r.id).title, formOf(a).name);
});
test("regular forms: no email, kept under the phone number until one is known", async () => {
  assert.match((await api("create", { new: { f: "eta", name: "Kajal Rani" } })).error, /email or phone/); assert.match((await api("create", { new: { f: "eta", name: "Kajal Rani", phone: "123" } })).error, /country code/);
  const mk = (o = {}) => api("create", { new: { f: "eta", name: "Kajal Rani", phone: "+91 98765 43210", rcic: "r1", ...o } }), usr = (c) => db.prepare("SELECT * FROM users WHERE id = ?").get(irow(fid(c)).user_id);
  const r = await mk(), r2 = await mk({ name: "kajal rani " }), r3 = await mk({ name: "Brother Rani" }); assert.equal(r.s, 200, r.error); assert.equal(usr(r.id).id, usr(r2.id).id); assert.notEqual(usr(r.id).id, usr(r3.id).id);
  assert.match(usr(r.id).email, /^phone-919876543210\./); assert.equal(JSON.parse(irow(fid(r.id)).data).contact.email, undefined);
  const noLeak = async () => { for (const p of ["admin/list", "admin/item?id=" + fid(r3.id)]) assert.ok(!JSON.stringify(await ik(p)).includes("no-email"), p); };
  await noLeak(); assert.equal((await api("chat?id=" + r.id)).row.phone_only, "+91 98765 43210");
  // never gives an email: asked to the end, "not yet" goes to a person, sent in, and nothing is mailed to the stand-in
  const m = mails.length; await say("/start " + chat(r3.id).code, { id: 711 });
  for (let i = 0; i < 400 && !/everything I need/.test(tl().text); i++) { if (JSON.parse(chat(r3.id).st).cur === "contact||email") await say("skip", { id: 711 }); else await fill(r3.id, 711, { upto: 1 }); }
  assert.match(tl().text, /reply BACK/); assert.ok(!/Sign in with|no-email/.test(tl().text));
  await say("3", { id: 711 }); assert.equal(chat(r3.id).state, "paused"); assert.match(tl().text, /nothing was sent/); await api("state", { id: r3.id, to: "active" }); await say("1", { id: 711 }); assert.equal(irow(fid(r3.id)).status, "submitted");
  const out = mails.slice(m); assert.ok(out.length); assert.ok(!JSON.stringify(out).includes("no-email")); assert.ok(out.some((x) => String(x.to).includes("rita@example.com"))); await noLeak();
  // gives one in chat: the account moves to it
  await say("/start " + chat(r.id).code, { id: 712 }); for (let i = 0; i < 400 && JSON.parse(chat(r.id).st).cur !== "contact||email"; i++) await fill(r.id, 712, { upto: 1 });
  await say("Kajal@example.com", { id: 712 }); assert.equal(usr(r.id).email, "kajal@example.com"); assert.equal((await api("chat?id=" + r.id)).row.phone_only, "");
  // the admin adds one; a taken address is refused
  assert.match((await api("email", { id: r3.id, email: "kajal@example.com" })).error, /already uses/); assert.equal((await api("email", { id: r3.id, email: "bro@example.com" })).s, 200); assert.equal(usr(r3.id).email, "bro@example.com"); assert.match((await api("email", { id: r3.id, email: "x@example.com" })).error, /already has/);
  const v = (await ik("admin/invite", { f: "wp-ext", label: "Link Only" })).code, r4 = await api("create", { invite: v, phone: "780 555 0142" }); assert.equal(r4.s, 200, r4.error); assert.match(usr(r4.id).email, /^phone-17805550142\./);
  const { isEmail } = await import("../functions/_lib.js"); assert.ok(!isEmail(usr(r4.id).email));
});
test("questions that aren't required are asked too: given names, and Skip leaves them blank", async () => {
  const f = (await req(quick, "quick", "admin/create", { name: "Gill Test", blocks: ["personal"], docs: [], questions: [{ l: "Pick one", t: "yn" }] })).id, r = await api("create", { form: f }), P = (t) => say(t, { id: 740 });
  db.prepare("UPDATE quick_forms SET data = '{}', spec = replace(spec, '\"Pick one\",\"t\":\"yn\",\"r\":1', '\"Pick one\",\"t\":\"yn\",\"r\":0') WHERE id = ?").run(f);   // the admin's typed name fills the name in
  await say("/start " + chat(r.id).code, { id: 740 }); await P("yes"); assert.match(tl().text, /<b>Personal details<\/b>/);
  const cur = () => JSON.parse(chat(r.id).st).cur; while (cur() !== "personal||family_name") await P("skip");
  await P("Gill"); assert.match(tl().text, /Given names[\s\S]*\d+% complete: \d+ done, \d+ left/); assert.equal(tl().reply_markup.inline_keyboard.at(-1)[0].text, "Skip / NA"); await P("Gurjit Singh"); assert.equal(formData(f).personal.given_names, "Gurjit Singh"); assert.match(tl().text, /any other name/);
  await P("back"); assert.match(tl().text, /Given names/); await P("skip"); assert.match(tl().text, /any other name/); assert.equal(formData(f).personal.given_names, undefined);
  for (let i = 0; i < 60 && cur() !== "x_custom||q1"; i++) await P("skip"); assert.deepEqual(tl().reply_markup.inline_keyboard.map((x) => x[0].text), ["Yes", "No", "Skip / NA"]);
  await P("3"); assert.equal(cur(), "confirm"); assert.equal((formData(f).x_custom || {}).q1, undefined);
  // comes back after the link ran out: greeted, asked the same question, the greeting not saved as an answer
  await P("back"); const q0 = cur(); db.prepare("UPDATE quick_forms SET expires = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(f); for (const g of ["Hi", "hello, I'm back", "continue"]) { await P(g); assert.match(tl().text, /Welcome back/, g); assert.equal(cur(), q0); }
  assert.ok(!JSON.stringify(formData(f)).match(/hello|continue/i)); assert.ok(db.prepare("SELECT expires FROM quick_forms WHERE id = ?").get(f).expires > new Date().toISOString()); await P("skip"); assert.equal(cur(), "confirm");
  // a client already past it is asked for it next
  const st = JSON.parse(chat(r.id).st); delete st.skip["personal||given_names"]; db.prepare("UPDATE wa_chats SET st = ? WHERE id = ?").run(JSON.stringify(st), r.id); await P("confirm"); assert.match(tl().text, /Given names/);
});
test("any question can be skipped, required too, by button or in words, and the count goes up", async () => {
  const f = (await req(quick, "quick", "admin/create", { name: "Skip Test", blocks: ["entry"], docs: ["passport"] })).id, r = await api("create", { form: f }), P = (t) => say(t, { id: 741 });
  const cur = () => JSON.parse(chat(r.id).st).cur, far = () => tl().text.match(/(\d+)% complete: (\d+) done, (\d+) left/).slice(1).map(Number);
  await say("/start " + chat(r.id).code, { id: 741 }); assert.match(tl().text, /To skip any question/); await P("yes"); assert.equal(cur(), "entry||first_entry"); const a = far(); assert.equal(a[1], 0);
  const k = tl(); await tg({ callback_query: { id: "sk1", data: k.reply_markup.inline_keyboard.at(-1)[0].callback_data, message: { message_id: 9, chat: { id: 741, type: "private", first_name: "S" }, reply_markup: k.reply_markup } } });
  assert.equal(cur(), "entry||first_place"); assert.deepEqual(far().slice(1), [1, a[2] - 1]); await P("Skip this question."); assert.equal(cur(), "entry||first_purpose"); assert.equal(far()[1], 2);
  assert.equal(tl().reply_markup.inline_keyboard.at(-1)[0].text, "Skip / NA"); await P("6"); assert.equal(cur(), "entry||first_via"); let last = far()[0];
  for (let i = 0; i < 40 && !cur().startsWith("doc|"); i++) { await P(["skip", "NA", "n/a", "not applicable"][i % 4]); if (/complete/.test(tl().text)) { assert.ok(far()[0] >= last); last = far()[0]; } }
  assert.equal(far()[2], 1); assert.equal(tl().reply_markup.inline_keyboard[0][0].text, "Skip / NA"); await P("N/A"); assert.equal(cur(), "confirm"); assert.match(tl().text, /everything I need to ask/);
  assert.ok(!JSON.stringify(formData(f).entry || {}).match(/"(na|n\/a|not applicable)"/i));
});
test("the tab gets every part a new temporary form can ask for, and each one builds a form", async () => {
  const { parts: p } = await api("forms"); assert.ok(p.blocks.length > 10 && p.presets.length); const ids = new Set(p.blocks.map((b) => b.id)), docs = new Set(p.blocks.flatMap((b) => b.docs.map((d) => d[0])));
  for (const b of p.blocks) assert.ok(p.groups.includes(b.group) && (b.asks || b.docs.length), b.id); for (const x of p.presets) { assert.ok(x[1].every((i) => ids.has(i))); assert.ok(x[2].every((i) => docs.has(i))); }
  const q = await req(quick, "quick", "admin/create", { name: "From Bot", days: 30, blocks: p.blocks.filter((b) => b.asks).map((b) => b.id), docs: [...docs], questions: [], customDocs: [{ l: "Offer letter" }] }); assert.ok(q.id, q.error); assert.equal((await api("create", { form: q.id })).s, 200);
});
test("regular forms: a link not used yet, one the client started, and ones that can't be picked", async () => {
  const v1 = (await ik("admin/invite", { f: "wp-ext", label: "Ekam Singh", rcic: "r1" })).code, v2 = (await ik("admin/invite", { f: "trv-out", label: "Used Link", email: "meena@example.com" })).code;
  let f = await api("forms"); assert.deepEqual(f.invites.map((x) => x.code).sort(), [v1, v2].sort()); assert.ok(f.types.length > 3); assert.equal(f.rcics[0].name, "Rita Sample");
  assert.match((await api("create", { invite: v1 })).error, /email/);
  const r = await api("create", { invite: v1, email: "ekam@example.com" }); assert.equal(r.s, 200, r.error); assert.equal(irow(fid(r.id)).invite_code, v1); assert.equal(irow(fid(r.id)).rcic_id, "r1"); assert.equal((await api("create", { invite: v1, email: "ekam@example.com" })).s, 409);
  const u = irow(fid(r.id)).user_id, mk = (id, st, p, d = "{}") => db.prepare("INSERT INTO intakes (id, user_id, form_key, status, data, created, updated, form_v, partner_id, opens) VALUES (?, ?, 'eta', ?, ?, '2027', '2027', 4, ?, 1)").run(id, u, st, d, p);
  mk("open1", "draft", null, '{"personal":{"given_names":"Jas","family_name":"Kaur"}}'); mk("sent1", "submitted", null); mk("firm1", "draft", "p1"); mk("ret1", "editing", null); db.prepare("INSERT INTO intake_returns (id, intake_id, sections, status, created) VALUES ('t1', 'ret1', '[\"contact\"]', 'open', '2027')").run();
  f = await api("forms"); assert.deepEqual(f.intakes.map((x) => x.id), ["open1"]); assert.equal(f.intakes[0].name, "Jas Kaur"); assert.deepEqual(f.invites.map((x) => x.code), [v2]);
  for (const id of ["sent1", "firm1", "ret1"]) assert.equal((await api("create", { intake: id })).s, 400);
  const o = await api("create", { intake: "open1" }); assert.equal(o.s, 200); assert.equal((await api("create", { intake: "open1" })).s, 409);
  await say("/start " + chat(o.id).code, { id: 702 }); const h = await fill(o.id, 702, { upto: 12 }); assert.ok(!h.includes("personal||given_names"));   // already answered on the page
  // sent back for review meanwhile: a person handles it, nothing is asked in a loop
  db.prepare("UPDATE intakes SET status = 'editing' WHERE id = 'open1'").run(); db.prepare("INSERT INTO intake_returns (id, intake_id, sections, status, created) VALUES ('t2', 'open1', '[\"contact\"]', 'open', '2027')").run();
  await say("hello", { id: 702 }); assert.match(tl().text, /passed this/);
  db.prepare("DELETE FROM intakes WHERE id = 'open1'").run(); await say("still there", { id: 702 }); assert.equal((await api("list")).s, 200);
});
test("regular forms: every form type can be asked to the end", async () => {
  const types = (await api("forms")).types.flatMap((g) => g.forms.map((x) => x[0])); let u = 800;
  for (const f of types) { const r = await api("create", { new: { f, name: "Test Client", email: `c${++u}@example.com` } }); assert.equal(r.s, 200, r.error); db.prepare("DELETE FROM wa_msgs").run();
    await say("/start " + chat(r.id).code, { id: u }); for (let i = 0; i < 4 && JSON.parse(chat(r.id).st).cur !== "confirm"; i++) { await fill(r.id, u, { upto: 400, docs: 1 }); db.prepare("DELETE FROM wa_msgs").run(); }
    assert.equal(JSON.parse(chat(r.id).st).cur, "confirm", f); const a = irow(fid(r.id)), left = missingOf(formOf(a), JSON.parse(a.data), new Set(db.prepare("SELECT doc_key FROM intake_docs WHERE intake_id = ?").all(a.id).map((x) => x.doc_key)));
    assert.deepEqual(left.filter((x) => !x.startsWith("Document: ")), [], f); }
});
test("Telegram: disconnect", async () => { await api("telegram", { off: true }); assert.equal((await api("settings")).tg_bot, ""); assert.equal(await tg({ message: {} }, ""), 403); });

test("which document the admin asked for", async () => {
  const { askedDoc } = await import("../functions/_wabot.js"), D = [{ k: "passport", l: "Passport: bio page and every page" }, { k: "photo", l: "Digital photo" }, { k: "marriage", l: "Marriage certificate" }, { k: "bank", l: "Bank statements for the last 6 months" }], a = (t) => (askedDoc(D, t) || {}).k;
  assert.equal(a("Can you send your passport"), "passport"); assert.equal(a("need latest bank statement pls"), "bank"); assert.equal(a("send a new photo"), "photo"); assert.equal(a("Please send the birth certificate"), undefined); assert.equal(a("send passport and photo"), undefined);
});
