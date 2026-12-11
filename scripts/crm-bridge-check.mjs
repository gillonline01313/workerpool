// In-memory check for tenant CRM linking, consultation links, and the telephony bridge.
// Run: node scripts/crm-bridge-check.mjs
import { DatabaseSync } from "node:sqlite";
import { sha256hex } from "../functions/_lib.js";
import { onRequest as crm } from "../functions/api/crm/[[path]].js";
import { onRequest as pcrm } from "../functions/api/pcrm/[[path]].js";
import { onRequest as consult } from "../functions/api/consult/[[path]].js";
import { onRequest as tel } from "../functions/api/telephony/[[path]].js";
import { onRequestPost as chat } from "../functions/api/chat.js";

const db = new DatabaseSync(":memory:");
function d1(database) {
  return {
    prepare(sql) {
      const stmt = { sql, args: [] };
      return {
        bind(...a) { stmt.args = a; return this; },
        async first() { return database.prepare(stmt.sql).get(...stmt.args) || null; },
        async all() { return { results: database.prepare(stmt.sql).all(...stmt.args) }; },
        async run() {
          const r = database.prepare(stmt.sql).run(...stmt.args);
          return { meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid || 0) } };
        },
      };
    },
    async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; },
  };
}
const env = { DB: d1(db), ADMIN_KEY: "adminkey", SITE_URL: "https://workerpool.ca", ADMIN_EMAIL: "admin@workerpool.ca" };
db.exec(`CREATE TABLE chat_threads (
  id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, name TEXT, email TEXT, page TEXT, ip_hash TEXT,
  status TEXT DEFAULT 'open', created TEXT, updated TEXT, visitor_seen TEXT, admin_read INTEGER DEFAULT 0, last_notified TEXT);
  CREATE TABLE chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, sender TEXT NOT NULL, body TEXT, ctx TEXT, created TEXT);
  CREATE TABLE chat_files (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, msg_id INTEGER, sender TEXT, name TEXT, size INTEGER, type TEXT, r2_key TEXT, created TEXT);`);

const req = (url, { method = "GET", body, headers = {} } = {}) => new Request(url, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
async function hit(fn, url, opts, path) {
  const r = await fn({ request: req(url, opts), env, params: { path } });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json, text, headers: r.headers };
}
const assert = (cond, msg) => { if (!cond) { console.error("FAIL", msg); process.exit(1); } };

const adminH = { "x-admin-key": "adminkey" };
const a = await hit(crm, "https://workerpool.ca/api/crm/capture", { method: "POST", headers: adminH, body: { name: "Ada Admin", phone: "780-555-0101", email: "ada@example.com", channel: "Phone call", detail: "Asked about a work permit." } }, ["capture"]);
assert(a.json.ok && a.json.created, "admin capture creates a contact");
const a2 = await hit(crm, "https://workerpool.ca/api/crm/capture", { method: "POST", headers: adminH, body: { name: "Ada", phone: "+1 (780) 555-0101", channel: "Phone call", detail: "Called again." } }, ["capture"]);
assert(a2.json.ok && a2.json.created === false && a2.json.id === a.json.id, "same phone matches inside the admin tenant");

const list = await hit(crm, "https://workerpool.ca/api/crm/list", { headers: adminH }, ["list"]);
assert(list.json.rows.length === 1, "admin list has the one WorkerPool contact");

const p1 = crypto.randomUUID(), p2 = crypto.randomUUID();
const exp = new Date(Date.now() + 864e5).toISOString();
const t1 = "partner-one-token-0123456789", t2 = "partner-two-token-0123456789";
db.prepare(`INSERT INTO partners (id, firm, email, pass_hash, status, created, consult_code) VALUES (?, ?, ?, 'x', 'active', ?, ?)`).run(p1, "North Star Immigration", "a@firm.test", exp, "northstar01");
db.prepare(`INSERT INTO partners (id, firm, email, pass_hash, status, created, consult_code) VALUES (?, ?, ?, 'x', 'active', ?, ?)`).run(p2, "Prairie Legal", "b@firm.test", exp, "prairielegal");
db.prepare(`INSERT INTO partner_sessions (token_hash, partner_id, expires) VALUES (?, ?, ?)`).run(await sha256hex(t1), p1, exp);
db.prepare(`INSERT INTO partner_sessions (token_hash, partner_id, expires) VALUES (?, ?, ?)`).run(await sha256hex(t2), p2, exp);
const h1 = { cookie: "wp_p=" + t1 }, h2 = { cookie: "wp_p=" + t2 };

const c1 = await hit(pcrm, "https://workerpool.ca/api/pcrm/capture", { method: "POST", headers: h1, body: { name: "Sam Client", phone: "7805550101", detail: "Wants a study permit.", channel: "Phone call" } }, ["capture"]);
const c2 = await hit(pcrm, "https://workerpool.ca/api/pcrm/capture", { method: "POST", headers: h2, body: { name: "Sam Other Firm", phone: "(780) 555-0101", detail: "Different firm, same number.", channel: "Phone call" } }, ["capture"]);
assert(c1.json.ok && c2.json.ok && c1.json.id !== c2.json.id, "two firms keep separate contacts for the same phone");
const l1 = await hit(pcrm, "https://workerpool.ca/api/pcrm/list", { headers: h1 }, ["list"]);
const l2 = await hit(pcrm, "https://workerpool.ca/api/pcrm/list", { headers: h2 }, ["list"]);
assert(l1.json.rows.length === 1 && l1.json.rows[0].name === "Sam Client", "firm A sees only its contact");
assert(l2.json.rows.length === 1 && l2.json.rows[0].name === "Sam Other Firm", "firm B sees only its contact");
assert(l1.json.url.endsWith("/consult/northstar01"), "consultation link uses the firm code");
const leak = await hit(pcrm, "https://workerpool.ca/api/pcrm/item?id=" + c1.json.id, { headers: h2 }, ["item"]);
assert(leak.status === 404, "firm B cannot open firm A's contact");
const adminAgain = await hit(crm, "https://workerpool.ca/api/crm/list", { headers: adminH }, ["list"]);
assert(adminAgain.json.rows.length === 1 && adminAgain.json.rows[0].name === "Ada Admin", "admin CRM stays on the WorkerPool tenant");
const noKey = await hit(pcrm, "https://workerpool.ca/api/pcrm/list", {}, ["list"]);
assert(noKey.status === 401, "partner CRM requires the wp_p session");

const info = await hit(consult, "https://workerpool.ca/api/consult/info?c=northstar01", {}, ["info"]);
assert(info.json.firm === "North Star Immigration", "public link names the firm");
const start = await hit(consult, "https://workerpool.ca/api/consult/start", { method: "POST", body: { code: "northstar01", name: "Priya Shah", phone: "4035550199", email: "priya@example.com", query: "Can we talk about a visitor visa?" } }, ["start"]);
assert(start.json.ok && start.json.token, "consultation start returns a chat token");
const after = await hit(pcrm, "https://workerpool.ca/api/pcrm/list", { headers: h1 }, ["list"]);
assert(after.json.rows.some((r) => r.name === "Priya Shah" && r.phone === "4035550199"), "consultation punches the phone into that firm's CRM");
const other = await hit(pcrm, "https://workerpool.ca/api/pcrm/list", { headers: h2 }, ["list"]);
assert(!other.json.rows.some((r) => r.phone && r.phone.includes("4035550199")), "the other firm does not see the consultation");
const priya = after.json.rows.find((r) => r.name === "Priya Shah");
const events = db.prepare(`SELECT type, ref, detail FROM crm_events WHERE contact_id = ?`).all(priya.id);
assert(events.some((e) => String(e.ref || "").startsWith("cc_link:")), "chat link is on the timeline");
assert(events.some((e) => String(e.ref || "").startsWith("cc_msg:")), "the visitor's question is on the timeline");
const again = await hit(consult, "https://workerpool.ca/api/consult/start", { method: "POST", body: { code: "northstar01", name: "Priya Shah", phone: "403-555-0199", query: "Following up." } }, ["start"]);
assert(again.json.token === start.json.token, "the same phone reuses the consultation link");
const nPriya = db.prepare(`SELECT COUNT(*) AS n FROM crm_contacts WHERE phone_key = '4035550199' AND partner_id = ?`).get(p1).n;
assert(nPriya === 1, "repeat visit does not duplicate the contact");

const live = await hit(chat, "https://workerpool.ca/api/chat", { method: "POST", body: { name: "Website Visitor", email: "web@example.com", phone: "5875550144", body: "I have a question about wages." } }, []);
assert(live.json.ok, "live chat accepts an optional phone");
const web = db.prepare(`SELECT id, partner_id FROM crm_contacts WHERE phone_key = '5875550144'`).get();
assert(web && (web.partner_id === "" || web.partner_id == null), "website chat files under WorkerPool admin");
const webEvents = db.prepare(`SELECT COUNT(*) AS n FROM crm_events WHERE ref LIKE 'webchat:%' AND contact_id = ?`).get(web.id).n;
assert(webEvents === 1, "website query is one timeline row");

const saved = await hit(tel, "https://workerpool.ca/api/telephony/admin/save", { method: "POST", headers: adminH, body: { partner_id: p1, provider: "twilio", phone_number: "+14035551000", forward_to: "7805550177", greeting_text: "Hello & welcome", record_calls: true, status: "active" } }, ["admin", "save"]);
assert(saved.json.ok && saved.json.number.hooks.voice.includes("token="), "assigning a number returns webhook URLs and does not call a carrier");
const secret = saved.json.number.webhook_secret;
const form = new URLSearchParams({ From: "+17805550199", To: "+14035551000", CallSid: "CA-test-1", CallStatus: "ringing" });
const vr = await tel({ request: new Request(`https://workerpool.ca/api/telephony/twilio/voice?token=${encodeURIComponent(secret)}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form }), env, params: { path: ["twilio", "voice"] } });
const xml = await vr.text();
assert(vr.status === 200 && xml.includes("<Dial") && xml.includes("+17805550177") && xml.includes("Hello &amp; welcome") && xml.includes("may be recorded"), "Twilio voice returns forwarding TwiML");
const bad = await tel({ request: new Request(`https://workerpool.ca/api/telephony/twilio/voice?token=nope`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form }), env, params: { path: ["twilio", "voice"] } });
assert(bad.status === 403, "wrong webhook token is rejected");
const st = new URLSearchParams({ From: "+17805550199", To: "+14035551000", CallSid: "CA-test-1", DialCallStatus: "completed", DialCallDuration: "42" });
await tel({ request: new Request(`https://workerpool.ca/api/telephony/twilio/status?token=${encodeURIComponent(secret)}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: st }), env, params: { path: ["twilio", "status"] } });
const callRows = db.prepare(`SELECT detail, partner_id FROM crm_events WHERE ref = 'tel:voice:twilio:CA-test-1'`).all();
assert(callRows.length === 1 && callRows[0].detail.includes("42s") && callRows[0].partner_id === p1, "call status updates the same CRM row");
const caller = db.prepare(`SELECT name, phone_key, partner_id FROM crm_contacts WHERE phone_key = '7805550199' AND partner_id = ?`).get(p1);
assert(caller, "caller is filed on the firm that owns the number");
const smsBody = new URLSearchParams({ From: "+17805550199", To: "+14035551000", MessageSid: "SM-1", Body: "Please call me about the visa." });
const sms = await tel({ request: new Request(`https://workerpool.ca/api/telephony/twilio/sms?token=${encodeURIComponent(secret)}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: smsBody }), env, params: { path: ["twilio", "sms"] } });
assert(sms.status === 200 && (await sms.text()).includes("<Response"), "SMS webhook returns TwiML");
const smsRow = db.prepare(`SELECT type, channel, detail FROM crm_events WHERE ref = 'sms:twilio:SM-1'`).get();
assert(smsRow && smsRow.type === "query" && smsRow.channel === "sms" && smsRow.detail.includes("visa"), "SMS is on the same timeline");
const notMine = db.prepare(`SELECT COUNT(*) AS n FROM crm_events WHERE ref = 'sms:twilio:SM-1' AND partner_id = ?`).get(p2).n;
assert(notMine === 0, "the text is not copied to the other firm");

const ask = await hit(pcrm, "https://workerpool.ca/api/pcrm/phone-request", { method: "POST", headers: h2, body: { area_code: "403", forward_to: "4035550100" } }, ["phone-request"]);
assert(ask.json.ok, "a firm can request a number without buying one");
const reqs = await hit(tel, "https://workerpool.ca/api/telephony/admin/list", { headers: adminH }, ["admin", "list"]);
assert(reqs.json.requests.some((r) => r.partner_id === p2 && r.status === "open"), "admin sees the request");

console.log("crm-bridge-check: ok");
