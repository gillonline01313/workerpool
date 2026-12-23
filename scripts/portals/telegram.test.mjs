// Telegram alerts for the four job boards: inbound info@ mail, Contact Us, live chat and voice,
// 60-second visit alerts, and the combined visitor report. WorkerPool's own wording stays as it is.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { handleJobs } from "../../functions/_jobs.js";
import { onRequestPost as chatPost } from "../../functions/api/chat.js";
import { onRequestPost as voicePost } from "../../functions/api/chat-voice.js";
import { storeInbound } from "../../functions/_webmail.js";
import {
  formatMailAlert, formatInquiryAlert, liveChatText, mailboxList, tgMail, tgSet,
} from "../../functions/_telegram.js";
import {
  analyticsDigest, digestSlot, formatAnalyticsReport, formatPortalDwell, pushAnalyticsReport, summarizeTraffic,
} from "../../functions/_tg_analytics.js";

const root = path.resolve(import.meta.dirname, "../..");
const BOARDS = [
  ["newcomer", "newcomerjobspool.ca", "Newcomer Jobs Pool", "info@newcomerjobspool.ca"],
  ["youth", "youthjobspool.ca", "Youth Jobs Pool", "info@youthjobspool.ca"],
  ["aboriginal", "aboriginaljobspool.ca", "Aboriginal Jobs Pool", "info@aboriginaljobspool.ca"],
  ["jobsforall", "jobsforallpool.ca", "Jobs For All Pool", "info@jobsforallpool.ca"],
];

function d1() {
  const db = new DatabaseSync(":memory:");
  const api = {
    db,
    prepare(sql) {
      const make = (args) => ({
        async run() {
          const info = db.prepare(sql).run(...args);
          return { success: true, meta: { changes: info.changes ?? 0, last_row_id: Number(info.lastInsertRowid || 0) } };
        },
        async first() { return db.prepare(sql).get(...args) || null; },
        async all() { return { results: db.prepare(sql).all(...args) }; },
      });
      const stmt = make([]);
      stmt.bind = (...args) => make(args);
      return stmt;
    },
    async batch(list) {
      const out = [];
      for (const s of list) out.push(await s.run());
      return out;
    },
  };
  return api;
}
function memoryR2() {
  const files = new Map();
  return {
    files,
    async put(key, body) { files.set(key, body); },
    async get(key) { const body = files.get(key); return body ? { body } : null; },
    async delete(key) { files.delete(key); },
  };
}
function envOf() {
  return { DB: d1(), RESUMES: memoryR2(), ADMIN_KEY: "test-admin-key", SITE_URL: "https://workerpool.ca", LINK_SECRET: "link-secret" };
}
function mockTelegram() {
  const messages = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (!u.includes("api.telegram.org")) return prev(url, opts);
    const body = opts && opts.body ? JSON.parse(opts.body) : {};
    const method = u.split("/").pop();
    if (method === "sendMessage" && body.text) messages.push(body.text);
    return new Response(JSON.stringify({ ok: true, result: { message_id: messages.length + 1, username: "wp_alerts_bot" } }), { headers: { "content-type": "application/json" } });
  };
  return { messages, restore() { globalThis.fetch = prev; } };
}
function withCf(req, cf) {
  return new Proxy(req, { get(t, p, r) { if (p === "cf") return cf; const v = Reflect.get(t, p, r); return typeof v === "function" ? v.bind(t) : v; } });
}
const rawMail = (addr, extra = "") => `From: Pat Example <pat@example.com>\r\nTo: ${addr}\r\nSubject: Hello ${addr}\r\nMessage-ID: <${addr.replace("@", "-")}@example.com>\r\nDate: Sat, 12 Dec 2026 12:00:00 +0000\r\n${extra}Content-Type: text/plain; charset=utf-8\r\n\r\nPlease help with ${addr}.\r\n`;

test("workerpool mail, chat and dwell wording is unchanged, and the four inboxes are always monitored", async () => {
  const env = { SITE_URL: "https://workerpool.ca" };
  const mail = formatMailAlert(env, { mailbox: "info@workerpool.ca", from: "pat@example.com", fromName: "Pat Example", subject: "Question", snippet: "Can you call me?", thread: "th1", atts: 0 });
  assert.equal(mail, "📧 New email to info@workerpool.ca\nFrom: Pat Example <pat@example.com>\nSubject: Question\n\nCan you call me?\n\n🔗 Open the full email (admin key):\nhttps://workerpool.ca/admin/mail/#inbox/info@workerpool.ca/th1");
  const hello = formatMailAlert(env, { mailbox: "hello@workerpool.ca", from: "a@b.co", subject: "", snippet: "", thread: "" });
  assert.match(hello, /^📧 New email to hello@workerpool\.ca\n/);
  assert.doesNotMatch(hello, /New email ·/);
  const saved = mailboxList("info@workerpool.ca\nhello@workerpool.ca");
  assert.deepEqual(saved.slice(0, 2), ["info@workerpool.ca", "hello@workerpool.ca"]);
  for (const [, , , email] of BOARDS) assert.ok(saved.includes(email));
  assert.deepEqual(mailboxList(undefined).slice(0, 4), ["info@workerpool.ca", "hello@workerpool.ca", "admin@workerpool.ca", "noreply@workerpool.ca"]);

  const chat = await liveChatText(env, { name: "Sam", source: "workerpool", page: "Home" }, { text: "Hello there", isNew: true });
  assert.equal(chat, "💬 Sam · website chat (new)\n\nHello there\n\n↩️ Reply to this message to answer");
  const intake = await liveChatText(env, { name: "Sam", page: "Intake form: Study" }, { text: "Hi", where: "Step 2" });
  assert.equal(intake, "💬 Sam · website chat\nIntake form: Study\n\nHi\n\n📍 Step 2\n\n↩️ Reply to this message to answer");

  const collect = fs.readFileSync(path.join(root, "functions/api/collect.js"), "utf8");
  assert.match(collect, /👀 Visitor reading for \$\{mins\(d\.t\)\}/);
  assert.doesNotMatch(collect, /jobspool/);
});

test("inbound email alerts fire for info@workerpool.ca and all four portal inboxes", async () => {
  const env = envOf();
  const tg = mockTelegram();
  try {
    await tgSet(env, "token", "123456789:AAHabcdefghijklmnopqrstuvwxyz0123456789");
    await tgSet(env, "chat_id", "555");
    const addresses = ["info@workerpool.ca", ...BOARDS.map((b) => b[3])];
    for (const addr of addresses) {
      const saved = await storeInbound(env, new TextEncoder().encode(rawMail(addr)), addr, "pat@example.com");
      assert.equal(saved.mailbox, addr);
      assert.equal(saved.folder, "inbox");
    }
    assert.equal(tg.messages.length, 5);
    const worker = tg.messages[0];
    assert.match(worker, /^📧 New email to info@workerpool\.ca\nFrom: Pat Example <pat@example\.com>\nSubject: Hello info@workerpool\.ca\n\nPlease help with info@workerpool\.ca\./);
    assert.match(worker, /🔗 Open the full email \(admin key\):\nhttps:\/\/workerpool\.ca\/admin\/mail\/#inbox\/info@workerpool\.ca\//);
    assert.doesNotMatch(worker, /New email ·/);
    BOARDS.forEach(([,, name, email], i) => {
      const text = tg.messages[i + 1];
      assert.match(text, new RegExp("^📧 New email · " + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(text, new RegExp("Mailbox: " + email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(text, /From: Pat Example <pat@example\.com>/);
      assert.match(text, new RegExp("Subject: Hello " + email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(text, new RegExp("Please help with " + email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(text, new RegExp("🔗 Admin → Mail \\(admin key\\):\\nhttps://workerpool\\.ca/admin/mail/#inbox/" + email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/"));
    });

    const spam = await storeInbound(env, new TextEncoder().encode(rawMail("info@youthjobspool.ca", "X-Spam-Flag: YES\r\n")), "info@youthjobspool.ca", "pat@example.com");
    assert.equal(spam.folder, "spam");
    assert.equal(tg.messages.length, 5);

    assert.equal(await tgMail(env, { folder: "inbox", mailbox: "hello@workerpool.ca", from: "a@b.co", subject: "Hi", snippet: "Hello", thread: "t" }), true);
    assert.match(tg.messages.at(-1), /^📧 New email to hello@workerpool\.ca\n/);
    await tgSet(env, "mail_boxes", "info@workerpool.ca");
    assert.equal(await tgMail(env, { folder: "inbox", mailbox: "hello@workerpool.ca", from: "a@b.co", subject: "Hi", snippet: "x", thread: "t" }), false);
    assert.equal(await tgMail(env, { folder: "trash", mailbox: "info@youthjobspool.ca", from: "a@b.co", subject: "Hi", snippet: "x", thread: "t" }), false);
    assert.equal(await tgMail(env, { folder: "inbox", mailbox: "info@youthjobspool.ca", from: "Ada <ada@example.com>", fromName: "", subject: "Hours", snippet: "Are you open?", thread: "thread9" }), true);
    const youth = tg.messages.at(-1);
    assert.match(youth, /Youth Jobs Pool/);
    assert.match(youth, /Mailbox: info@youthjobspool\.ca/);
    assert.match(youth, /Subject: Hours/);
    assert.match(youth, /Are you open\?/);
    assert.match(youth, /admin\/mail\/#inbox\/info@youthjobspool\.ca\/thread9/);
  } finally { tg.restore(); }
});

test("Contact Us inquiries label the portal, sender and message", async () => {
  const env = envOf();
  const sample = formatInquiryAlert(env, { portal: "newcomer", name: "Priya Shah", email: "priya@example.com", phone: "403-555-0101", subject: "A posting", message: "Please call me about the cook ad." });
  assert.match(sample, /^✉️ Contact Us · Newcomer Jobs Pool\ninfo@newcomerjobspool\.ca\nFrom: Priya Shah <priya@example\.com> · 403-555-0101\nSubject: A posting\n\nPlease call me about the cook ad\./);
  assert.match(sample, /Admin → Job Network → Inquiries/);

  const tg = mockTelegram();
  try {
    await tgSet(env, "token", "123456789:AAHabcdefghijklmnopqrstuvwxyz0123456789");
    await tgSet(env, "chat_id", "555");
    for (const [slug, host, name, email] of BOARDS) {
      const res = await handleJobs(new Request("https://" + host + "/api/jobs/contact", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ portal: "jobsforall", name: name + " Writer", email: "writer-" + slug + "@example.com", phone: "416-555-0199", subject: "Question for " + name, message: "Please call me about a posting on " + host + "." }),
      }), env);
      const body = await res.json();
      assert.equal(body.ok, true, body.error);
      assert.equal(body.mailbox, email);
    }
    assert.equal(tg.messages.length, 4);
    BOARDS.forEach(([slug, host, name, email], i) => {
      const text = tg.messages[i];
      assert.match(text, new RegExp("Contact Us · " + name));
      assert.match(text, new RegExp(email.replace(".", "\\.")));
      assert.match(text, new RegExp("From: " + name + " Writer <writer-" + slug + "@example\\.com> · 416-555-0199"));
      assert.match(text, new RegExp("Subject: Question for " + name));
      assert.match(text, new RegExp("Please call me about a posting on " + host.replace(".", "\\.")));
    });
    const before = tg.messages.length;
    const bot = await handleJobs(new Request("https://youthjobspool.ca/api/jobs/contact", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ portal: "youth", name: "Bot", email: "bot@example.com", subject: "Spam", message: "Buy", website: "http://spam" }),
    }), env);
    assert.equal((await bot.json()).ok, true);
    assert.equal(tg.messages.length, before);
  } finally { tg.restore(); }
});

test("portal live chat and voice notes name the board and the sender; workerpool chats do not", async () => {
  const env = envOf();
  const voice = await liveChatText(env, {
    id: "t1", source: "youth", source_name: "Youth Jobs Pool", source_host: "youthjobspool.ca",
    name: "Ada Lovelace", email: "ada@example.com", phone: "403-555-0199",
  }, { text: "🎤 Voice note · 0:12", voice: true, isNew: true, fileId: "file123" });
  assert.match(voice, /^💬 Youth Jobs Pool · youthjobspool\.ca\ninfo@youthjobspool\.ca\nFrom: Ada Lovelace · ada@example\.com · 403-555-0199\nvoice note \(new\)/);
  assert.match(voice, /🎤 Voice note · 0:12/);
  assert.match(voice, /🎤 Listen/);
  assert.match(voice, /\/admin\/doc\/\?k=c&id=file123/);
  const plain = await liveChatText(env, { name: "Sam", source: null }, { text: "Still here", voice: true, fileId: "f2" });
  assert.match(plain, /^💬 Sam · website chat\n\nStill here/);
  assert.doesNotMatch(plain, /Jobs Pool|jobspool/);

  const tg = mockTelegram();
  try {
    await tgSet(env, "token", "123456789:AAHabcdefghijklmnopqrstuvwxyz0123456789");
    await tgSet(env, "chat_id", "555");
    env.DB.db.exec(`CREATE TABLE chat_threads (
      id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, name TEXT, email TEXT, page TEXT, ip_hash TEXT,
      status TEXT DEFAULT 'open', created TEXT, updated TEXT, visitor_seen TEXT, admin_read INTEGER DEFAULT 0, last_notified TEXT);
      CREATE TABLE chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, sender TEXT NOT NULL, body TEXT, created TEXT);
      CREATE TABLE chat_files (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, msg_id INTEGER, sender TEXT, name TEXT, size INTEGER, type TEXT, r2_key TEXT, created TEXT);`);
    const sent = await chatPost({
      request: new Request("https://newcomerjobspool.ca/api/chat", {
        method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.10" },
        body: JSON.stringify({ name: "Nora Nguyen", email: "nora@example.com", phone: "604-555-0144", body: "Is the cook job still open?", sourceUrl: "https://newcomerjobspool.ca/#contact" }),
      }), env,
    });
    assert.equal((await sent.json()).ok, true);
    assert.match(tg.messages.at(-1), /Newcomer Jobs Pool · newcomerjobspool\.ca/);
    assert.match(tg.messages.at(-1), /info@newcomerjobspool\.ca/);
    assert.match(tg.messages.at(-1), /From: Nora Nguyen · nora@example\.com · 604-555-0144/);
    assert.match(tg.messages.at(-1), /Is the cook job still open\?/);
    assert.match(tg.messages.at(-1), /website chat \(new\)/);

    const pool = await chatPost({
      request: new Request("https://workerpool.ca/api/chat", {
        method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.11" },
        body: JSON.stringify({ name: "Sam", email: "sam@example.com", phone: "403-555-0100", body: "A workerpool question" }),
      }), env,
    });
    assert.equal((await pool.json()).ok, true);
    assert.match(tg.messages.at(-1), /^💬 Sam · website chat \(new\)\n\nA workerpool question/);
    assert.doesNotMatch(tg.messages.at(-1), /jobspool|Jobs Pool/);

    const webm = new Uint8Array(240);
    webm.set([0x1a, 0x45, 0xdf, 0xa3], 0);
    const note = await voicePost({
      request: new Request("https://aboriginaljobspool.ca/api/chat-voice", {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream", "content-length": String(webm.byteLength), "cf-connecting-ip": "203.0.113.12",
          "x-name": "Jordan", "x-email": "jordan@example.com", "x-phone": "587-555-0142", "x-duration": "12",
          "x-source-url": "https://aboriginaljobspool.ca/jobs/voice",
        },
        body: webm,
      }), env,
    });
    const noteBody = await note.json();
    assert.equal(noteBody.ok, true, noteBody.error);
    const heard = tg.messages.at(-1);
    assert.match(heard, /Aboriginal Jobs Pool · aboriginaljobspool\.ca/);
    assert.match(heard, /info@aboriginaljobspool\.ca/);
    assert.match(heard, /From: Jordan · jordan@example\.com · 587-555-0142/);
    assert.match(heard, /voice note \(new\)/);
    assert.match(heard, /Voice note · 0:12/);
    assert.match(heard, /🎤 Listen/);
  } finally { tg.restore(); }
});

test("portal visits of 60 seconds alert like WorkerPool, labelled with the board and the place", async () => {
  const env = envOf();
  const tg = mockTelegram();
  const cf = { country: "CA", region: "Alberta", city: "Calgary" };
  const post = (host, json) => handleJobs(withCf(new Request("https://" + host + "/api/jobs/collect", {
    method: "POST", headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (iPhone)" },
    body: JSON.stringify(json),
  }), cf), env);
  try {
    await tgSet(env, "token", "123456789:AAHabcdefghijklmnopqrstuvwxyz0123456789");
    await tgSet(env, "chat_id", "555");
    const quick = await post("youthjobspool.ca", { id: "visit01", vid: "visitor01", portal: "youth", page: "home", path: "/", dur: 12, dev: "Mobile" });
    assert.equal((await quick.json()).ok, true);
    assert.equal(tg.messages.length, 0);

    const stay = await post("youthjobspool.ca", { id: "visit02", vid: "visitor02", portal: "jobsforall", page: "home", path: "/", dur: 75, dev: "Mobile", src: "google.com" });
    assert.equal((await stay.json()).portal, "youth");
    assert.equal(tg.messages.length, 1);
    assert.match(tg.messages[0], /👀 Youth Jobs Pool · visitor reading for 1 min 15 s/);
    assert.match(tg.messages[0], /info@youthjobspool\.ca · youthjobspool\.ca/);
    assert.match(tg.messages[0], /🌐 home \(\/\)/);
    assert.match(tg.messages[0], /📍 Calgary, Alberta, CA · Mobile · from google\.com/);
    assert.match(tg.messages[0], /🆕 First visit/);
    assert.match(tg.messages[0], /\/admin\/#visitor=visitor02/);

    const again = await post("youthjobspool.ca", { id: "visit02", vid: "visitor02", page: "home", path: "/", dur: 90, dev: "Mobile" });
    assert.equal((await again.json()).ok, true);
    assert.equal(tg.messages.length, 1);

    const back = await post("newcomerjobspool.ca", { id: "visit03", vid: "visitor02", page: "job", path: "/jobs/cook", dur: 125, dev: "Desktop", src: "Direct" });
    assert.equal((await back.json()).portal, "newcomer");
    assert.equal(tg.messages.length, 2);
    assert.match(tg.messages[1], /Newcomer Jobs Pool/);
    assert.match(tg.messages[1], /info@newcomerjobspool\.ca · newcomerjobspool\.ca/);
    assert.match(tg.messages[1], /\/jobs\/cook/);
    assert.match(tg.messages[1], /2 min 5 s/);
    assert.match(formatPortalDwell({ name: "Youth Jobs Pool", email: "info@youthjobspool.ca", host: "youthjobspool.ca" }, { page: "home", path: "/", where: "Calgary, Alberta, CA", dev: "Mobile", src: "google.com", earlier: 2, dur: 75 }), /Returning visitor \(2 earlier page views\)/);
  } finally { tg.restore(); }
});

test("analytics report lists hits, visitors, pages and geography for WorkerPool and each board", async () => {
  const empty = summarizeTraffic([], (r) => r.path);
  assert.deepEqual(empty, { hits: 0, visitors: 0, pages: [], geo: [] });
  const rolled = summarizeTraffic([
    { vid: "a", path: "/", country: "CA", region: "Alberta", city: "Calgary" },
    { vid: "a", path: "/jobs/cook", country: "CA", region: "Alberta", city: "Calgary" },
    { vid: "b", path: "/", country: "CA", region: "Ontario", city: "Toronto" },
  ], (r) => r.path);
  assert.equal(rolled.hits, 3);
  assert.equal(rolled.visitors, 2);
  assert.deepEqual(rolled.pages[0], ["/", 2]);
  assert.deepEqual(rolled.geo[0], ["CA, Alberta, Calgary", 2]);

  const env = envOf();
  const text = formatAnalyticsReport(env, {
    days: 7,
    workerpool: summarizeTraffic([{ vid: "w", page: "home", country: "CA", region: "Alberta", city: "Edmonton" }], (r) => r.page),
    portals: BOARDS.map(([slug, host, name, email]) => ({
      slug, host, name, email,
      summary: slug === "aboriginal" ? empty : summarizeTraffic([{ vid: slug, path: "/", country: "CA", region: "British Columbia", city: "Vancouver" }], () => "/"),
    })),
  });
  assert.match(text, /^📊 Visitor analytics · last 7 days/);
  assert.match(text, /WorkerPool · workerpool\.ca\ninfo@workerpool\.ca\nHits: 1 · Unique visitors: 1\nTop pages:\n• home — 1 hit\nGeography \(country, region, city\):\n• CA, Alberta, Edmonton — 1/);
  for (const [, host, name, email] of BOARDS) {
    assert.match(text, new RegExp(name + " · " + host.replace(".", "\\.")));
    assert.match(text, new RegExp(email.replace(".", "\\.")));
  }
  assert.match(text, /Aboriginal Jobs Pool · aboriginaljobspool\.ca\ninfo@aboriginaljobspool\.ca\nHits: 0 · Unique visitors: 0\nTop pages:\n• none yet/);
  const youthAt = text.indexOf("Youth Jobs Pool");
  const workerAt = text.indexOf("WorkerPool · workerpool.ca");
  assert.ok(workerAt >= 0 && workerAt < youthAt);

  const tg = mockTelegram();
  try {
    const closed = await handleJobs(new Request("https://workerpool.ca/api/jobs/admin/analytics-telegram", {
      method: "POST", headers: { "content-type": "application/json", "x-admin-key": env.ADMIN_KEY }, body: JSON.stringify({ days: 7 }),
    }), env);
    assert.equal(closed.status, 400);
    assert.match((await closed.json()).error, /Connect Telegram/);

    await tgSet(env, "token", "123456789:AAHabcdefghijklmnopqrstuvwxyz0123456789");
    await tgSet(env, "chat_id", "555");
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 40 * 864e5).toISOString();
    env.DB.db.exec(`CREATE TABLE visits (id TEXT PRIMARY KEY, vid TEXT, page TEXT, t TEXT, country TEXT, region TEXT, city TEXT)`);
    env.DB.db.prepare(`INSERT INTO visits (id, vid, page, t, country, region, city) VALUES ('v1','wp1','home',?,'CA','Alberta','Edmonton'), ('v2','wp1','noc',?,'CA','Alberta','Edmonton'), ('v3','wp2','home',?,'CA','Ontario','Toronto'), ('old','wp9','home',?,'US','Texas','Austin'), ('adm','wp3','admin',?,'CA','Alberta','Edmonton')`).run(now, now, now, old, now);
    env.DB.db.prepare(`INSERT INTO jn_visits (id, vid, portal, page, path, t, country, region, city) VALUES ('j1','n1','newcomer','home','/',?,'CA','Alberta','Calgary'), ('j2','n1','newcomer','job','/jobs/cook',?,'CA','Alberta','Calgary'), ('j3','y1','youth','home','/',?,'CA','Ontario','Toronto'), ('j4','a1','jobsforall','home','/portals/jobsforall/',?,'CA','British Columbia','Vancouver')`).run(now, now, now, now);

    const earlyAt = new Date("2026-12-12T10:00:00.000Z");
    const laterAt = new Date("2026-12-12T16:00:00.000Z");
    assert.ok(digestSlot(earlyAt).hour < 7, "Edmonton hour " + digestSlot(earlyAt).hour);
    assert.ok(digestSlot(laterAt).hour >= 7, "Edmonton hour " + digestSlot(laterAt).hour);
    assert.equal(digestSlot(earlyAt).day, digestSlot(laterAt).day);
    assert.equal((await analyticsDigest(env, earlyAt)).skipped, "too early");
    assert.equal(tg.messages.length, 0);

    const sent = await analyticsDigest(env, laterAt);
    assert.equal(sent.sent, true);
    assert.equal((await analyticsDigest(env, new Date(laterAt.getTime() + 3 * 3600e3))).skipped, "already sent today");
    assert.equal(tg.messages.length, 1);
    const daily = tg.messages[0];
    assert.match(daily, /last 24 hours/);
    const wp = daily.split("Newcomer Jobs Pool")[0];
    assert.match(wp, /Hits: 3 · Unique visitors: 2/);
    assert.match(wp, /home — 2 hits/);
    assert.match(wp, /noc — 1 hit/);
    assert.match(wp, /CA, Alberta, Edmonton — 2/);
    assert.match(wp, /CA, Ontario, Toronto — 1/);
    assert.doesNotMatch(wp, /Texas|Austin/);
    assert.match(daily, /Newcomer Jobs Pool · newcomerjobspool\.ca\ninfo@newcomerjobspool\.ca\nHits: 2 · Unique visitors: 1/);
    assert.match(daily, /\/jobs\/cook — 1 hit/);
    assert.match(daily, /CA, Alberta, Calgary — 2/);
    assert.match(daily, /Youth Jobs Pool · youthjobspool\.ca\ninfo@youthjobspool\.ca\nHits: 1 · Unique visitors: 1/);
    assert.match(daily, /Aboriginal Jobs Pool · aboriginaljobspool\.ca\ninfo@aboriginaljobspool\.ca\nHits: 0 · Unique visitors: 0/);
    assert.match(daily, /Jobs For All Pool · jobsforallpool\.ca\ninfo@jobsforallpool\.ca\nHits: 1 · Unique visitors: 1/);
    assert.match(daily, /British Columbia, Vancouver — 1/);
    assert.match(daily, /Admin → Job Network → 4-portal analytics/);

    await tgSet(env, "events", JSON.stringify({ analytics: false }));
    assert.equal((await analyticsDigest(env, new Date("2026-12-13T15:00:00.000Z"))).skipped, "analytics alerts are off");
    const manual = await handleJobs(new Request("https://workerpool.ca/api/jobs/admin/analytics-telegram", {
      method: "POST", headers: { "content-type": "application/json", "x-admin-key": env.ADMIN_KEY }, body: JSON.stringify({ days: 7 }),
    }), env);
    const manualBody = await manual.json();
    assert.equal(manualBody.ok, true, manualBody.error);
    assert.equal(manualBody.sent, true);
    assert.match(tg.messages.at(-1), /last 7 days/);
    assert.match(tg.messages.at(-1), /Hits: 3 · Unique visitors: 2/);
    for (const [, , name] of BOARDS) assert.match(tg.messages.at(-1), new RegExp(name));
  } finally { tg.restore(); }
});
