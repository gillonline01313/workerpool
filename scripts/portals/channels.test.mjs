// Portal chat, Contact Us, and the five info@ mailboxes share WorkerPool's admin console.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { onRequestPost as chatPost } from "../../functions/api/chat.js";
import { onRequestPost as voicePost } from "../../functions/api/chat-voice.js";
import { onRequestGet as adminGet } from "../../functions/api/admin/[[path]].js";
import { onRequestPost as inboundPost, onRequestGet as inboundGet } from "../../functions/api/mail/inbound.js";
import { onRequestGet as mailGet, onRequestPost as mailPost } from "../../functions/api/admin/webmail.js";
import { handleJobs, jobPageResponse } from "../../functions/_jobs.js";
import { PORTALS } from "../../assets/job-check.js";
import { infoMailboxes } from "../../functions/_portal_channels.js";
import { validCallbackContact } from "../../functions/api/chat.js";

const root = path.resolve(import.meta.dirname, "../..");
const db = new DatabaseSync(":memory:");
function d1() {
  return {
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
}
function memoryR2() {
  const files = new Map();
  return {
    files,
    async put(key, body, opts) { files.set(key, { body, opts }); },
    async get(key) {
      const v = files.get(key);
      if (!v) return null;
      const buf = v.body;
      return {
        body: buf,
        httpMetadata: (v.opts && v.opts.httpMetadata) || {},
        async json() { return JSON.parse(typeof buf === "string" ? buf : new TextDecoder().decode(buf)); },
        async text() { return typeof buf === "string" ? buf : new TextDecoder().decode(buf); },
        async arrayBuffer() { return buf instanceof Uint8Array ? buf.buffer : buf; },
      };
    },
    async delete(key) {
      if (Array.isArray(key)) for (const k of key) files.delete(k);
      else files.delete(key);
    },
  };
}
const env = { DB: d1(), RESUMES: memoryR2(), ADMIN_KEY: "test-admin-key", SITE_URL: "https://workerpool.ca" };
db.exec(`CREATE TABLE chat_threads (
  id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, name TEXT, email TEXT, page TEXT, ip_hash TEXT,
  status TEXT DEFAULT 'open', created TEXT, updated TEXT, visitor_seen TEXT, admin_read INTEGER DEFAULT 0, last_notified TEXT);
  CREATE TABLE chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, sender TEXT NOT NULL, body TEXT, created TEXT);
  CREATE TABLE chat_files (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, msg_id INTEGER, sender TEXT, name TEXT, size INTEGER, type TEXT, r2_key TEXT, created TEXT);`);
const t0 = new Date().toISOString();
db.prepare(`INSERT INTO chat_threads (id, token_hash, name, email, page, ip_hash, status, created, updated, visitor_seen, admin_read)
  VALUES ('legacy-thread', 'legacy-hash', 'Existing Person', 'old@workerpool.test', '/', 'legacy-ip', 'open', ?, ?, ?, 0)`).run(t0, t0, t0);
db.prepare(`INSERT INTO chat_messages (thread_id, sender, body, created) VALUES ('legacy-thread', 'visitor', 'Original workerpool question', ?)`).run(t0);

const BOARDS = [
  ["newcomer", "newcomerjobspool.ca", "Newcomer Jobs Pool", "info@newcomerjobspool.ca"],
  ["youth", "youthjobspool.ca", "Youth Jobs Pool", "info@youthjobspool.ca"],
  ["aboriginal", "aboriginaljobspool.ca", "Aboriginal Jobs Pool", "info@aboriginaljobspool.ca"],
  ["jobsforall", "jobsforallpool.ca", "Jobs For All Pool", "info@jobsforallpool.ca"],
];

async function read(res) {
  const text = await res.text();
  let body = {};
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  return { status: res.status, body, text };
}
function chatReq(host, json, ip) {
  return new Request("https://" + host + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify(json),
  });
}

test("walkthrough requests accept either contact method with consent, including phone-only outside live hours", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-13T12:00:00Z") });
  for (const contact of ["not a contact", "12", "x@", "+1 abc 7805550199", "1234567890123456"]) assert.equal(validCallbackContact(contact), false);
  const post = async (fields, ip = "203.0.113.201") => read(await chatPost({ env, request: chatReq("workerpool.ca", { callback: true, contact: "+1 780 555 0199", consent: true, page: "Student Pool walkthrough", where: "/student-pool/ · Matches", sourceUrl: "https://workerpool.ca/student-pool/", visitId: "testvisit", ...fields }, ip) }));
  assert.equal((await post({ consent: false })).status, 400);
  assert.equal((await post({ contact: "invalid" })).status, 400);
  assert.equal((await post({})).body.ok, true);
  const phone = db.prepare("SELECT * FROM chat_threads WHERE phone = ?").get("+1 780 555 0199");
  assert.ok(phone);
  assert.equal(phone.email, null);
  assert.equal(phone.page, "Student Pool walkthrough");
  const message = db.prepare("SELECT * FROM chat_messages WHERE thread_id = ?").get(phone.id);
  assert.match(message.body, /Consent recorded: 2026-12-13/);
  assert.match(message.body, /testvisit/);
  assert.equal(message.ctx, "/student-pool/ · Matches");
  assert.equal((await post({ contact: "walkthrough@example.test" }, "203.0.113.202")).body.ok, true);
  assert.ok(db.prepare("SELECT * FROM chat_threads WHERE email = 'walkthrough@example.test'").get());
});

test("portal chats and voice notes carry the board and the person, and the admin inbox can filter them", async () => {
  const denied = await read(await adminGet({ request: new Request("https://workerpool.ca/api/admin/chat"), env, params: { path: ["chat"] } }));
  assert.equal(denied.status, 401);

  for (const [slug, host, name] of BOARDS) {
    const sent = await read(await chatPost({
      request: chatReq(host, {
        name: name + " Seeker",
        email: slug + "@seeker.example",
        phone: "403-555-01" + slug.length,
        body: "Hello from " + name,
        page: name,
        source: "workerpool",
        sourceUrl: "https://" + host + "/jobs/abc",
      }, "203.0.113." + slug.length),
      env,
    }));
    assert.equal(sent.body.ok, true, sent.body.error);
  }

  const preview = await read(await chatPost({
    request: chatReq("workerpool.ca", {
      name: "Preview Seeker",
      email: "preview@seeker.example",
      phone: "780-555-0199",
      body: "Chatting from the preview URL",
      page: "/portals/youth/",
      source: "youth",
      sourceUrl: "https://workerpool.ca/portals/youth/",
    }, "203.0.113.50"),
    env,
  }));
  assert.equal(preview.body.ok, true, preview.body.error);

  const needsEmail = await read(await chatPost({
    request: chatReq("youthjobspool.ca", { name: "No Email", body: "Hi", sourceUrl: "https://youthjobspool.ca/" }, "203.0.113.60"),
    env,
  }));
  assert.equal(needsEmail.status, 400);

  const voice = new Uint8Array(220);
  voice[0] = 0x1a; voice[1] = 0x45; voice[2] = 0xdf; voice[3] = 0xa3;
  const voiced = await voicePost({
    request: new Request("https://aboriginaljobspool.ca/api/chat-voice", {
      method: "POST",
      headers: {
        "content-type": "application/octet-stream",
        "cf-connecting-ip": "203.0.113.70",
        "x-name": encodeURIComponent("Voice Person"),
        "x-email": encodeURIComponent("voice@aboriginal.example"),
        "x-phone": encodeURIComponent("587-555-0142"),
        "x-duration": "12",
        "x-page": encodeURIComponent("Aboriginal Jobs Pool"),
        "x-source": encodeURIComponent("aboriginal"),
        "x-source-url": encodeURIComponent("https://aboriginaljobspool.ca/jobs/voice"),
      },
      body: voice,
    }),
    env,
  });
  const voiceBody = await read(voiced);
  assert.equal(voiceBody.body.ok, true, voiceBody.body.error);

  const admin = (source) => adminGet({
    request: new Request("https://workerpool.ca/api/admin/chat" + (source ? "?source=" + source : ""), { headers: { "x-admin-key": env.ADMIN_KEY } }),
    env,
    params: { path: ["chat"] },
  });
  const all = await read(await admin(""));
  assert.equal(all.body.ok, true);
  const youth = all.body.rows.filter((r) => r.source === "youth");
  assert.ok(youth.length >= 2);
  const tagged = youth.find((r) => r.email === "youth@seeker.example");
  assert.equal(tagged.source_name, "Youth Jobs Pool");
  assert.equal(tagged.source_host, "youthjobspool.ca");
  assert.equal(tagged.source_url, "https://youthjobspool.ca/jobs/abc");
  assert.equal(tagged.name, "Youth Jobs Pool Seeker");
  assert.match(tagged.phone, /403/);

  for (const [slug, , name] of BOARDS) {
    const filtered = await read(await admin(slug));
    assert.ok(filtered.body.rows.length >= 1);
    assert.ok(filtered.body.rows.every((r) => r.source === slug && r.source_name === name));
  }
  const pool = await read(await admin("workerpool"));
  assert.ok(pool.body.rows.some((r) => r.id === "legacy-thread" && r.source_name === "WorkerPool"));
  assert.ok(pool.body.rows.every((r) => r.source === "workerpool"));
  const onlyYouth = await read(await admin("youth"));
  assert.equal(onlyYouth.body.rows.some((r) => r.id === "legacy-thread"), false);

  const legacy = db.prepare(`SELECT name, email, page, source, body FROM chat_threads t JOIN chat_messages m ON m.thread_id = t.id WHERE t.id = 'legacy-thread'`).get();
  assert.equal(legacy.name, "Existing Person");
  assert.equal(legacy.email, "old@workerpool.test");
  assert.equal(legacy.page, "/");
  assert.equal(legacy.source, null);
  assert.equal(legacy.body, "Original workerpool question");

  const voiceRow = db.prepare(`SELECT t.source, t.email, t.phone, t.source_url, m.body, f.type FROM chat_threads t JOIN chat_messages m ON m.thread_id = t.id JOIN chat_files f ON f.thread_id = t.id WHERE t.email = 'voice@aboriginal.example'`).get();
  assert.equal(voiceRow.source, "aboriginal");
  assert.equal(voiceRow.phone, "587-555-0142");
  assert.match(voiceRow.body, /Voice note/);
  assert.equal(voiceRow.type, "audio/webm");
  assert.equal(voiceRow.source_url, "https://aboriginaljobspool.ca/jobs/voice");
});

test("each board's Contact Us form is stored with its source and can be listed and replied to", async () => {
  const noKey = await handleJobs(new Request("https://workerpool.ca/api/jobs/admin/inquiries"), env);
  assert.equal(noKey.status, 401);

  for (const [slug, host, name, email] of BOARDS) {
    const res = await handleJobs(new Request("https://" + host + "/api/jobs/contact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        portal: "jobsforall",
        name: name + " Writer",
        email: "writer-" + slug + "@example.com",
        phone: "416-555-010" + slug.length,
        subject: "Question for " + name,
        message: "Please call me about a posting.",
        page: "https://" + host + "/#contact",
      }),
    }), env);
    const body = await res.json();
    assert.equal(body.ok, true, body.error);
    assert.equal(body.portal, slug);
    assert.equal(body.mailbox, email);
  }
  const honeypot = await handleJobs(new Request("https://youthjobspool.ca/api/jobs/contact", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ portal: "youth", name: "Bot", email: "bot@example.com", subject: "Spam", message: "Buy", website: "http://spam" }),
  }), env);
  assert.equal((await honeypot.json()).ok, true);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM portal_inquiries WHERE email = 'bot@example.com'`).get().n, 0);

  const list = await handleJobs(new Request("https://workerpool.ca/api/jobs/admin/inquiries?portal=newcomer", { headers: { "x-admin-key": env.ADMIN_KEY } }), env);
  const listed = await list.json();
  assert.equal(listed.ok, true);
  assert.equal(listed.rows.length, 1);
  assert.equal(listed.rows[0].portal_name, "Newcomer Jobs Pool");
  assert.equal(listed.rows[0].mailbox, "info@newcomerjobspool.ca");
  assert.equal(listed.rows[0].email, "writer-newcomer@example.com");

  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const payload = JSON.parse(opts.body);
    calls.push(payload);
    if (String(payload.from).includes("info@newcomerjobspool.ca")) {
      return new Response(JSON.stringify({ message: "The newcomerjobspool.ca domain is not verified" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ id: "re_test" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  env.RESEND_API_KEY = "re_test_key";
  try {
    const reply = await handleJobs(new Request("https://workerpool.ca/api/jobs/admin/inquiry-reply", {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-key": env.ADMIN_KEY },
      body: JSON.stringify({ id: listed.rows[0].id, reply: "Thanks, we got your note." }),
    }), env);
    const sent = await reply.json();
    assert.equal(sent.ok, true, sent.error);
    assert.equal(sent.sent, true);
    assert.equal(sent.fallback, true);
    assert.equal(sent.requested_from, "info@newcomerjobspool.ca");
    assert.equal(sent.from, "info@workerpool.ca");
    assert.match(sent.notice, /isn't verified/);
    assert.equal(calls.length, 2);
    assert.match(calls[1].reply_to, /info@newcomerjobspool.ca/);
    const row = db.prepare(`SELECT reply, reply_status, status FROM portal_inquiries WHERE id = ?`).get(listed.rows[0].id);
    assert.equal(row.reply, "Thanks, we got your note.");
    assert.equal(row.reply_status, "replied_fallback");
    assert.equal(row.status, "replied");
  } finally {
    globalThis.fetch = prev;
    delete env.RESEND_API_KEY;
  }

  const refused = await handleJobs(new Request("https://workerpool.ca/api/jobs/admin/inquiry-reply", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: listed.rows[0].id, reply: "nope" }),
  }), env);
  assert.equal(refused.status, 401);
});

test("inbound mail for all five info@ addresses is stored, filtered, and send selects the mailbox with a fallback", async () => {
  const locked = await read(await inboundGet({ request: new Request("https://workerpool.ca/api/mail/inbound"), env }));
  assert.equal(locked.status, 401);
  const open = await read(await mailGet({ request: new Request("https://workerpool.ca/api/admin/webmail?folder=inbox"), env }));
  assert.equal(open.status, 401);

  const addresses = ["info@workerpool.ca", ...BOARDS.map((b) => b[3])];
  const ids = {};
  for (const addr of addresses) {
    const raw = `From: Pat Example <pat@example.com>\r\nTo: ${addr}\r\nSubject: Hello ${addr}\r\nMessage-ID: <${addr.replace("@", "-")}@example.com>\r\nDate: Sat, 12 Dec 2026 12:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlease help with ${addr}.\r\n`;
    const res = await inboundPost({
      request: new Request("https://workerpool.ca/api/mail/inbound", {
        method: "POST",
        headers: { "x-admin-key": env.ADMIN_KEY, "x-envelope-to": addr, "x-envelope-from": "pat@example.com", "content-type": "message/rfc822" },
        body: new TextEncoder().encode(raw),
      }),
      env,
    });
    const body = await res.json();
    assert.equal(body.ok, true, body.error);
    assert.equal(body.mailbox, addr);
    ids[addr] = body.id;
  }
  const workerpoolRow = db.prepare(`SELECT mailbox, to_address, subject FROM wm_messages WHERE id = ?`).get(ids["info@workerpool.ca"]);
  assert.equal(workerpoolRow.mailbox, "info@workerpool.ca");
  assert.equal(workerpoolRow.to_address, "info@workerpool.ca");
  assert.equal(workerpoolRow.subject, "Hello info@workerpool.ca");

  const all = await read(await mailGet({
    request: new Request("https://workerpool.ca/api/admin/webmail?folder=inbox", { headers: { "x-admin-key": env.ADMIN_KEY } }),
    env,
  }));
  assert.equal(all.body.ok, true);
  assert.ok(all.body.threads.length >= 5);
  for (const addr of addresses) {
    const one = await read(await mailGet({
      request: new Request("https://workerpool.ca/api/admin/webmail?folder=inbox&mailbox=" + encodeURIComponent(addr), { headers: { "x-admin-key": env.ADMIN_KEY } }),
      env,
    }));
    assert.ok(one.body.threads.some((t) => t.mailbox === addr && t.to_address === addr && t.subject === "Hello " + addr));
    assert.ok(one.body.threads.every((t) => t.mailbox === addr || t.to_address === addr || String(t.from_addr) === addr));
  }
  const still = db.prepare(`SELECT subject, mailbox FROM wm_messages WHERE id = ?`).get(ids["info@workerpool.ca"]);
  assert.equal(still.subject, "Hello info@workerpool.ca");
  assert.equal(still.mailbox, "info@workerpool.ca");

  const settings = await read(await mailGet({
    request: new Request("https://workerpool.ca/api/admin/webmail?settings=1", { headers: { "x-admin-key": env.ADMIN_KEY } }),
    env,
  }));
  const have = new Set(settings.body.settings.addresses.map((a) => a.address));
  for (const a of infoMailboxes()) assert.ok(have.has(a.address), a.address);

  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const payload = JSON.parse(opts.body);
    calls.push(payload.from);
    if (/info@(newcomerjobspool|youthjobspool|aboriginaljobspool|jobsforallpool)\.ca/.test(String(payload.from))) {
      return new Response(JSON.stringify({ message: "domain is not verified" }), { status: 422, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ id: "re_out_" + calls.length }), { status: 200, headers: { "content-type": "application/json" } });
  };
  env.RESEND_API_KEY = "re_test_key";
  try {
    for (const addr of addresses) {
      const before = calls.length;
      const res = await mailPost({
        request: new Request("https://workerpool.ca/api/admin/webmail", {
          method: "POST",
          headers: { "content-type": "application/json", "x-admin-key": env.ADMIN_KEY },
          body: JSON.stringify({ action: "send", from: addr, to: ["person@example.com"], subject: "From " + addr, html: "<p>Hello from " + addr + "</p>" }),
        }),
        env,
      });
      const body = await res.json();
      assert.equal(body.ok, true, body.error);
      assert.equal(body.requested_from, addr);
      const stored = db.prepare(`SELECT mailbox, to_address, status, from_addr FROM wm_messages WHERE id = ?`).get(body.id);
      assert.equal(stored.mailbox, addr);
      assert.equal(stored.to_address, addr);
      if (addr === "info@workerpool.ca") {
        assert.equal(body.fallback, false);
        assert.equal(calls.length, before + 1);
        assert.match(stored.status, /^sent:/);
        assert.equal(stored.from_addr, addr);
      } else {
        assert.equal(body.fallback, true);
        assert.equal(body.from, "info@workerpool.ca");
        assert.match(body.notice, /isn't verified/);
        assert.equal(calls.length, before + 2);
        assert.match(stored.status, /^sent:fallback:/);
        assert.equal(stored.from_addr, "info@workerpool.ca");
      }
    }
  } finally {
    globalThis.fetch = prev;
    delete env.RESEND_API_KEY;
  }

  const kept = db.prepare(`SELECT subject FROM wm_messages WHERE id = ?`).get(ids["info@workerpool.ca"]);
  assert.equal(kept.subject, "Hello info@workerpool.ca");
});

test("the four portal pages link Contact Us, the mailto address, the chat widget, and matching browser colours", async () => {
  for (const [slug, host, , email] of BOARDS) {
    const html = fs.readFileSync(path.join(root, "portals", slug, "index.html"), "utf8");
    assert.match(html, /href="#contact"/);
    assert.match(html, new RegExp("mailto:" + email.replace(/\./g, "\\.")));
    assert.match(html, /id="contact"/);
    assert.match(html, /id="contactForm"/);
    assert.match(html, /\/assets\/chat\.js/);
    const theme = html.match(/<meta name="theme-color" content="#[0-9a-f]{6}">/i)[0];
    assert.match(html, new RegExp('data-portal="' + slug + '"'));
    const job = await jobPageResponse(null, PORTALS[slug], "", "https://" + host + "/").text();
    assert.match(job, new RegExp("mailto:" + email.replace(/\./g, "\\.")));
    assert.match(job, /\/assets\/chat\.js/);
    assert.ok(job.includes(theme));
    assert.match(job, /#contact/);
  }
  const css = fs.readFileSync(path.join(root, "assets/job-portal.css"), "utf8");
  assert.ok(css.includes("--accent:var(--ink)"));
  const chat = fs.readFileSync(path.join(root, "assets/chat.js"), "utf8");
  assert.ok(chat.includes("--voice:var(--accent)"));
  assert.doesNotMatch(chat, /#D80621/i);
  const network = fs.readFileSync(path.join(root, "job-network/index.html"), "utf8");
  assert.match(network, /data-mode="network"/);
  assert.doesNotMatch(network, /#D80621/);
});
