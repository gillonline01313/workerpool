// Global search and client notices from Telegram, through the real webhook, on an in-memory database (Telegram and Resend are lists).
// Run: esbuild scripts/notices/telegram.test.mjs --bundle --format=esm --platform=node --outfile=/tmp/t.mjs && node /tmp/t.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as notices from "../../functions/api/notices/[[path]].js";
import * as cchat from "../../functions/api/cchat/[[path]].js";
import * as fstatus from "../../functions/api/fstatus/[[path]].js";
import * as intake from "../../functions/api/intake/[[path]].js";
import * as crm from "../../functions/api/crm/[[path]].js";
import { tgHook, tgSet } from "../../functions/_telegram.js";
import { toHtml } from "../../functions/_tg_notices.js";

const db = new DatabaseSync(":memory:"); db.exec(readFileSync("schema-accounts.sql", "utf8"));
const prepare = (sql) => { const make = (args) => ({ bind: (...a) => make(a),
  run: async () => { const i = db.prepare(sql).run(...args); return { meta: { changes: Number(i.changes), last_row_id: Number(i.lastInsertRowid) } }; },
  first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }) }); return make([]); };
const env = { DB: { prepare, batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } }, RESEND_API_KEY: "test", ADMIN_KEY: "k".repeat(20), MAIL_FROM: "WorkerPool <noreply@workerpool.ca>" };
const rcicGot = [];   // the RCIC's copies
let mails = [], failFor = "", tg = [], mid = 100, menu = null;
globalThis.fetch = async (u, o = {}) => {
  u = String(u); const b = o.body ? JSON.parse(o.body) : {};
  if (u.includes("api.telegram.org")) { const m = u.split("/").pop(); if (m === "setMyCommands") menu = b.commands;
    for (const r of (b.reply_markup && b.reply_markup.inline_keyboard || []).flat()) { assert(!r.callback_data || Buffer.byteLength(r.callback_data) <= 64, r.callback_data); assert(r.text); }
    if (m === "sendMessage") b.message_id = ++mid; tg.push({ m, ...b }); return new Response(JSON.stringify({ ok: true, result: { message_id: b.message_id } })); }
  if (u === "https://api.resend.com/emails") { if (failFor && b.to[0] === failFor) return new Response("{}", { status: 422 }); (b.to[0] === "rcic@firm.test" ? rcicGot : mails).push(b); }
  return new Response(JSON.stringify({ id: "re_1", last_event: "delivered" }));
};
const req = async (mod, path, method = "GET", body) => (await mod.onRequest({ env, params: { path: path.split("?")[0].split("/") }, request: new Request("https://workerpool.ca/api/x/" + path, { method, headers: { "x-admin-key": env.ADMIN_KEY }, ...(body ? { body: JSON.stringify(body) } : {}) }) })).json();
const put = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o).map(() => "?").join(",")})`).run(...Object.values(o));
for (const m of [cchat, fstatus, intake, notices]) await req(m, "none"); await req(crm, "list");
const N = new Date().toISOString(), R = crypto.randomUUID(), C = crypto.randomUUID();
put("rcic_profiles", { id: R, name: "Test Rcic", firm: "Test Firm", email: "rcic@firm.test" });
put("fs_files", { id: "file0001", token: "f1".padEnd(20, "x"), name: "Ann Test", email: "ann@test.ca", title: "Work permit", status: "submitted", rcic_id: R, created: N });
put("fs_files", { id: "file0002", token: "f2".padEnd(20, "x"), name: "Bob Test", email: "bob@test.ca", title: "Study permit", status: "submitted", created: N });
put("fs_files", { id: "file0003", token: "f3".padEnd(20, "x"), name: "Ann Firmclient", email: "firm@test.ca", title: "Visit", status: "submitted", partner_id: "p1", created: N });
put("crm_contacts", { id: C, name: "Ann Test", email: "ann@test.ca", phone: "403 555 0100", service: "Spousal", status: "in-progress", created: N, updated: N });
await tgSet(env, "token", "1:x"); await tgSet(env, "chat_id", "5"); await tgSet(env, "hook_secret", "sec"); await tgSet(env, "hook_v", "9");

const hook = async (u, secret = "sec") => { tg = []; await tgHook(env, new Request("https://workerpool.ca/api/alerts/hook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify(u) })); return tg.filter((x) => x.text && x.m !== "answerCallbackQuery").pop() || {}; };
const say = (text, reply, chat = 5) => hook({ message: { message_id: 1, chat: { id: chat }, text, ...(reply ? { reply_to_message: { message_id: reply } } : {}) } });
const tap = (scr, label) => { const b = scr.reply_markup.inline_keyboard.flat().find((x) => x.text.includes(label)); assert(b, `no button ${label}: ${JSON.stringify(scr.reply_markup)}`); return press(b.callback_data, scr.message_id, scr.text); };
const press = (data, id, text) => hook({ callback_query: { id: "c", data, message: { message_id: id, chat: { id: 5 }, text } } });

// search
let s = await say("/search ann"); assert(menu.some((c) => c.command === "notice") && menu.some((c) => c.command === "search"));
assert.match(s.text, /Ann Test/); assert.match(s.text, /CRM/); assert.match(s.text, /File status/);
const flat = s.reply_markup.inline_keyboard.flat(); assert(flat.some((b) => b.callback_data === "c:" + C)); assert(flat.some((b) => b.url === "https://workerpool.ca/admin/#fstatus=file0001"));
assert.match((await tap(s, "CRM")).text, /👤 Ann Test/);
assert.match((await say("4035550100")).text, /Ann Test/);   // no command
assert.match((await say("thanks, will do")).text, /Who is this for/);
assert.match((await say("/search zzzz")).text, /Nothing matches/);
assert.equal((await say("/search ann", 0, 6)).text, undefined);   // another chat
await hook({ message: { message_id: 1, chat: { id: 5 }, text: "/search ann" } }, "bad"); assert(!tg.some((x) => x.m === "sendMessage"));
for (let i = 0; i < 8; i++) put("fs_files", { id: "many000" + i, token: ("m" + i).padEnd(20, "x"), name: "Many " + i, title: "T", status: "submitted", created: N });
put("crm_contacts", { id: crypto.randomUUID(), name: "Many CRM", status: "new", created: "2020-01-01", updated: "2020-01-01" });
s = await say("/s many"); s = await tap(s, "More"); assert.match(s.text, /9\. .*Many CRM/); assert.equal(s.m, "editMessageText");

// notice: one match → service → RCIC comes from the file
s = await say("/notice ann"); assert.match(s.text, /Which service/); assert(!s.text.includes("firm@test.ca"));
const old = s; s = await tap(s, "Work permit"); s.message_id ||= old.message_id;
assert.match(s.text, /Ann Test \(ann@test\.ca\)[\s\S]*from Test Rcic \| Test Firm/);
let p = await tap(s, "Preview"); assert.equal(p.text, undefined); assert.equal(mails.length, 0);   // nothing written yet
s = await tap(s, "Type of notice"); s = await tap(s, "Fee change"); assert.match(s.text, /IRCC fee change/);
const main = s.message_id;
s = await say("The fee is changing.\nSee https://www.canada.ca/fees?a=1&b=2.\n\n- Old: $100\n- New <b>: $120", main); assert.match(s.text, /Message saved/);
const stale = s;
s = await say("add: bob", s.message_id); s = await tap(s, "Study permit"); assert.match(s.text, /Which RCIC/); s = await tap(s, "Test Rcic");
assert.match(s.text, /To \(2\)/);
p = await tap(s, "Preview"); assert.match(p.text, /nothing sent yet/); assert.match(p.text, /From: Test Rcic \| Test Firm · powered by WorkerPool Canada · replies to info@workerpool\.ca, rcic@firm\.test/); assert.equal(mails.length, 0);
assert.equal(db.prepare("SELECT COUNT(*) n FROM cn_notices").get().n, 1);
// changed after the preview: the old Yes button must not send
s = await say("more: Last line", p.message_id); await tap(p, "Yes, send"); assert.equal(mails.length, 0);
await tap(stale, "Preview"); assert.equal(mails.length, 0);   // old message: only shows the notice again
p = await tap(s, "Preview"); assert.match(p.text, /Last line/);
failFor = "bob@test.ca"; s = await tap(p, "Yes, send"); assert.equal(mails.length, 1); assert.match(s.text, /emailed to Ann Test[\s\S]*Not sent:\n• Bob Test/);
let m = mails[0]; assert.equal(m.from, '"Test Rcic | Test Firm · powered by WorkerPool Canada" <noreply@workerpool.ca>'); assert.deepEqual(m.reply_to, ["info@workerpool.ca", "rcic@firm.test"]); assert.equal(m.subject, "IRCC fee change for your Work permit");
assert(m.html.includes("<li>New &lt;b&gt;: $120</li>") && m.html.includes("/api/notices/go?k=") && m.html.includes("Last line"));
failFor = ""; s.message_id ||= p.message_id; const retry = s; s = await tap(s, "Try the other"); assert.equal(mails.length, 2); assert.equal(mails[1].to[0], "bob@test.ca");
await tap(retry, "Try the other"); await tap(p, "Yes, send"); assert.equal(mails.length, 2);   // taps after it's sent
assert.match((await say("oops", p.message_id)).text, /already sent/);
s = await say("/notices"); assert.match(s.text, /opened 0\/2/); s = await tap(s, "1."); assert.match(s.text, /Ann Test[\s\S]*delivered/);

// a double tap sends once
s = await tap(await say("/notice ann"), "Work permit"); s = await say("subject: Hello {{service}}\nBody here", s.message_id || mid); p = await tap(s, "Preview"); assert.match(p.text, /Subject: Hello Work permit/);
const y = p.reply_markup.inline_keyboard[0][0].callback_data; await Promise.all([press(y, p.message_id), press(y, p.message_id)]); assert.equal(mails.length, 3);

// changed in admin after the preview: neither sent nor written over
s = await tap(await say("/notice ann"), "Work permit"); s = await say("Mine", s.message_id || mid); p = await tap(s, "Preview");
const id = db.prepare("SELECT id FROM cn_notices WHERE sent_at IS NULL").get().id; await new Promise((r) => setTimeout(r, 5));
await req(notices, "admin/save", "POST", { id, subject: "Admin's", html: "<p>Admin's</p>", recips: [] });
await tap(p, "Yes, send"); assert(tg.some((x) => /changed in admin/.test(x.text || ""))); await tap(p, "Change it");
s = await say("again", p.message_id); await tap(s, "Preview"); assert.equal(mails.length, 3); assert.equal(db.prepare("SELECT subject FROM cn_notices WHERE id = ?").get(id).subject, "Admin's");
await tap(s, "Cancel"); assert.match(tg.map((x) => x.text).join(), /Nothing was sent/);

// no email on file
put("crm_contacts", { id: crypto.randomUUID(), name: "Cara Nomail", phone: "7805550199", service: "PR", status: "new", created: N, updated: N });
s = await say("/notice cara"); assert.match(s.text, /no email on file/); s = await say("email: cara@test.ca", s.message_id); s = await say("service: PR card", s.message_id); s = await tap(s, "WorkerPool (no RCIC)"); assert.match(s.text, /Cara Nomail \(cara@test\.ca\)\n   PR card · from WorkerPool/);
assert.equal(toHtml("a\nb\n\n• c <x>"), "<p>a<br>b</p><ul><li>c &lt;x&gt;</li></ul>");
console.log("telegram search and notices: all passed");
