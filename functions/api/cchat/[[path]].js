// Client chats: a private chat link the admin makes for one client, for everything about their file.
// The client opens /c/<token> (no sign-up), and the chat picks up where it was left. Both sides can send messages,
// files, voice notes and make a voice call (WebRTC audio, signalled through this API). The link works until the admin
// turns it off (admin → Chats → Turn off link); "Replace link" gives a fresh link and stops the old one, keeping history.
//
// Client routes take the link's token (?t= or the x-cc-token header). Admin routes are under /api/cchat/admin/ and need
// x-admin-key. Tables are created automatically. Files and voice notes live privately in the RESUMES R2 bucket under cchat/.
// Optional TURN relay for calls on strict networks: TURN_KEY_ID + TURN_KEY_API_TOKEN (Cloudflare Realtime → TURN).
import { json, readJson, str, isEmail, sendEmail, randomToken, voiceCheck, fileResponse } from "../../_lib.js";
import { rcicTables, asRcic, rcicAlert } from "../../_rcic.js";
// A chat with an RCIC: its emails come from the RCIC and name them instead of "the WorkerPool team" (functions/_rcic.js).
async function sendChat(env, rcicId, to, subject, text) { const x = await asRcic(env, rcicId, text); const n = x.rc && x.rc.name;
  return sendEmail(env, to, n ? subject.replace("WorkerPool", n) : subject, n ? x.text.replace(/the WorkerPool team/g, n) : x.text, undefined, x.opts); }
import { ccAddMsg as addMsg, ccEmailClient as emailClient } from "../../_chat_core.js";
import { tgClientChat } from "../../_telegram.js";
import { noticeFrom } from "../../_ptools.js";
import { adminEvent } from "../../_admin_push.js";

import { ensureCrmBridge, logTouch } from "../../_crm_bridge.js";

const FILE_MAX = 25 * 1024 * 1024, MAX_FILES = 500, RING_SECS = 60, RING_AGAIN = 12, PING_SECS = 30, ONLINE_SECS = 30;
const site = (env) => env.SITE_URL || "https://workerpool.ca";
const linkOf = (env, token) => `${site(env)}/c/${token}`;
const now = () => new Date().toISOString();
const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const len = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
const hdr = (request, k, n) => { try { return str(decodeURIComponent(request.headers.get(k) || ""), n); } catch { return ""; } };

let ready = false;
export async function ensure(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS cc_links (id TEXT PRIMARY KEY, token TEXT NOT NULL, name TEXT, phone TEXT, email TEXT, about TEXT,
      state TEXT DEFAULT 'active', created TEXT, updated TEXT, revoked TEXT, client_seen TEXT, client_read INTEGER DEFAULT 0, admin_read INTEGER DEFAULT 0,
      opens INTEGER DEFAULT 0, first_open TEXT, last_open TEXT, notified TEXT, client_emailed TEXT)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS cc_links_token ON cc_links (token)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS cc_links_updated ON cc_links (updated)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS cc_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, link_id TEXT NOT NULL, sender TEXT NOT NULL, kind TEXT DEFAULT 'text',
      body TEXT, file_name TEXT, file_size INTEGER, file_type TEXT, r2_key TEXT, secs INTEGER, created TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS cc_msgs_link ON cc_msgs (link_id, id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS cc_calls (id TEXT PRIMARY KEY, link_id TEXT NOT NULL, caller TEXT, state TEXT, offer TEXT, answer TEXT,
      created TEXT, answered TEXT, ended TEXT, a_ping TEXT, c_ping TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS cc_calls_link ON cc_calls (link_id, created)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS cc_meta (k TEXT PRIMARY KEY, v TEXT)`),
  ]);
  try { await env.DB.prepare(`ALTER TABLE cc_calls ADD COLUMN rang INTEGER DEFAULT 0`).run(); } catch {}   // already there
  await ensureCrmBridge(env);
  ready = true;
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await ensure(env);
  const route = (params.path || []).join("/"), m = request.method;
  try {
    if (route.startsWith("admin/")) {
      if (!isAdmin(request, env)) return json({ ok: false, error: "Wrong admin key." }, 401);
      return await admin(ctx, route.slice(6), m);
    }
    return await client(ctx, route, m);
  } catch (e) {
    console.error("cchat", route, e);
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

/* ======================= shared ======================= */
const MSG_COLS = `id, sender, kind, body, file_name, file_size, file_type, secs, created`;
const msgsAfter = async (env, linkId, after, limit = 500) =>
  (await env.DB.prepare(`SELECT ${MSG_COLS} FROM cc_msgs WHERE link_id = ?1 AND id > ?2 ORDER BY id LIMIT ?3`).bind(linkId, after, limit).all()).results;

// addMsg (save a message) lives in functions/_chat_core.js, shared with Telegram replies.

// Accepted files: PDF, images, Word, Excel and ZIP, up to 25 MB, checked by their first bytes.
const TYPES = {
  pdf: ["application/pdf", (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46],
  jpg: ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8], jpeg: ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8],
  png: ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  webp: ["image/webp", (b) => b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45],
  heic: ["image/heic", (b) => b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", (b) => b[0] === 0x50 && b[1] === 0x4b],
  doc: ["application/msword", (b) => b[0] === 0xd0 && b[1] === 0xcf],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", (b) => b[0] === 0x50 && b[1] === 0x4b],
  xls: ["application/vnd.ms-excel", (b) => b[0] === 0xd0 && b[1] === 0xcf],
  zip: ["application/zip", (b) => b[0] === 0x50 && b[1] === 0x4b],
};
const FILE_HINT = "Send a PDF, photo (JPG, PNG, HEIC), Word, Excel or ZIP file.";
function checkFile(name, buf) {
  const ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase(), k = TYPES[ext];
  if (!k) return { error: FILE_HINT };
  if (buf.byteLength > FILE_MAX) return { error: "That file is over 25 MB." };
  if (buf.byteLength < 12 || !k[1](new Uint8Array(buf, 0, 12))) return { error: "That file doesn't match its type. Try saving it again as a PDF." };
  return { ext, type: k[0] };
}
const cleanName = (s) => String(s || "file").replace(/[^\w .()\-]/g, "_").slice(0, 120) || "file";

async function saveFile(env, request, link, sender) {
  if (!env.RESUMES) return json({ ok: false, error: "File sharing isn't switched on yet." }, 503);
  if (parseInt(request.headers.get("content-length") || "0") > FILE_MAX + 4096) return json({ ok: false, error: "That file is over 25 MB." }, 413);
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM cc_msgs WHERE link_id = ?1 AND r2_key IS NOT NULL`).bind(link.id).first();
  if (n && n.n >= MAX_FILES) return json({ ok: false, error: `This chat has reached its ${MAX_FILES}-file limit.` }, 400);
  const name = cleanName(hdr(request, "x-file-name", 200)), buf = await request.arrayBuffer();
  const k = checkFile(name, buf);
  if (k.error) return json({ ok: false, error: k.error }, 400);
  const key = `cchat/${link.id}/${crypto.randomUUID()}.${k.ext}`;
  await env.RESUMES.put(key, buf, { httpMetadata: { contentType: k.type }, customMetadata: { name, link: link.id, sender } });
  const id = await addMsg(env, link, sender, { kind: "file", body: hdr(request, "x-caption", 500), file_name: name, file_size: buf.byteLength, file_type: k.type, r2_key: key });
  return json({ ok: true, id });
}
async function saveVoice(env, request, link, sender) {
  if (!env.RESUMES) return json({ ok: false, error: "Voice notes aren't switched on yet." }, 503);
  const buf = await request.arrayBuffer(), k = voiceCheck(buf);
  if (k.error) return json({ ok: false, error: k.error.replace("2 minutes", "5 minutes") }, 400);
  const secs = Math.max(1, Math.min(300, parseInt(request.headers.get("x-duration")) || 0));
  const stamp = now().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})/, "$1-");
  const name = `voice-note-${stamp}.${k.ext}`, key = `cchat/${link.id}/${crypto.randomUUID()}.${k.ext}`;
  await env.RESUMES.put(key, buf, { httpMetadata: { contentType: k.type }, customMetadata: { name, link: link.id, sender, seconds: String(secs) } });
  const id = await addMsg(env, link, sender, { kind: "voice", body: "", file_name: name, file_size: buf.byteLength, file_type: k.type, r2_key: key, secs });
  return json({ ok: true, id });
}
async function getFile(env, link, id) {
  const f = await env.DB.prepare(`SELECT file_name, file_type, r2_key FROM cc_msgs WHERE id = ?1 AND link_id = ?2 AND r2_key IS NOT NULL`).bind(parseInt(id) || 0, link.id).first();
  if (!f || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
  const obj = await env.RESUMES.get(f.r2_key);
  if (!obj) return json({ ok: false, error: "That file was removed." }, 404);
  return fileResponse(obj, f.file_name, f.file_type);
}

/* ---------- voice calls (WebRTC; the offer and answer pass through here) ---------- */
// The latest call on a link, with stale ones settled: unanswered after RING_SECS → missed; nobody connected for 30 s → ended.
async function currentCall(env, link) {
  const c = await env.DB.prepare(`SELECT * FROM cc_calls WHERE link_id = ?1 ORDER BY created DESC LIMIT 1`).bind(link.id).first();
  if (!c) return null;
  if (c.state === "ringing" && c.created < ago(RING_SECS)) await finishCall(env, link, c, "missed");
  else if (c.state === "active" && (c.a_ping || c.answered) < ago(PING_SECS) && (c.c_ping || c.answered) < ago(PING_SECS)) await finishCall(env, link, c, "ended");
  return c;
}
/* A client's call on the admin's phone, also with the app closed: a notification the moment they press Call, again every
   RING_AGAIN seconds while it rings, and "Missed call" in its place if nobody answers, however it ended (they hung up,
   closed the page or it rang out). Partner firms' calls are theirs and don't come here. */
const callTag = (link) => "call:" + link.id;
const hhmm = (t) => new Date(t).toLocaleTimeString("en-CA", { timeZone: "America/Edmonton", hour: "numeric", minute: "2-digit" });
const ringPhones = (env, link, id) => adminEvent(env, "cchat", { title: `📞 ${link.name || "A client"} is calling`, body: `Tap to answer.${link.about ? "\n" + link.about : ""}`.slice(0, 300),
  url: `/admin/#cchat=${link.id}`, tag: callTag(link), count: false, ttl: 30, extra: { kind: "call", call: id } });
async function ringAgain(env, link, c) {   // from the caller's own page, every 1.5 s; each round is claimed once
  if (c.caller !== "client" || c.state !== "ringing" || link.partner_id) return;
  const n = Math.floor((Date.now() - Date.parse(c.created)) / 1000 / RING_AGAIN);
  if (n < 1 || n <= (c.rang || 0)) return;
  const r = await env.DB.prepare(`UPDATE cc_calls SET rang = ?1 WHERE id = ?2 AND state = 'ringing' AND COALESCE(rang, 0) < ?1`).bind(n, c.id).run();
  if (r.meta.changes) await ringPhones(env, link, c.id);
}
async function finishCall(env, link, c, state) {
  const t = now();
  const r = await env.DB.prepare(`UPDATE cc_calls SET state = ?1, ended = ?2, offer = NULL, answer = NULL WHERE id = ?3 AND state IN ('ringing', 'active')`).bind(state, t, c.id).run();
  if (!r.meta.changes) return;
  c.state = state; c.ended = t;
  const secs = c.answered ? Math.max(1, Math.round((Date.parse(t) - Date.parse(c.answered)) / 1000)) : 0;
  const unanswered = c.caller === "client" && !c.answered && state !== "declined";   // rang out, or they hung up first
  const body = state === "missed" || unanswered ? "Missed voice call" : state === "declined" ? "Voice call declined" : c.answered ? `Voice call · ${len(secs)}` : "Voice call cancelled";
  await addMsg(env, link, c.caller, { kind: "call", body, secs: secs || null });
  const who = c.caller === "client" ? "Client" : "Team";
  const statusWord = state === "missed" || unanswered ? "missed" : state === "declined" ? "declined" : c.answered ? "answered" : "cancelled";
  await logTouch(env, { partner_id: link.partner_id || "", name: link.name, phone: link.phone, email: link.email, source: link.partner_id ? "Consultation" : "Client chat", type: "call", channel: "WebRTC", at: c.answered || c.created || t, ref: "cc_call:" + c.id, linkId: link.id,
    detail: `WebRTC voice call · ${statusWord}${secs ? " · " + len(secs) : ""} · ${who} called`, meta: { state, secs: secs || 0, caller: c.caller, provider: "webrtc" } });
  if (unanswered && !link.partner_id) {
    const rang = Math.max(1, Math.min(RING_SECS, Math.round((Date.parse(t) - Date.parse(c.created)) / 1000)));
    await adminEvent(env, "cchat", { title: `📞 Missed call from ${link.name || "a client"}`, body: `Called at ${hhmm(c.created)}, rang for ${rang} seconds. Tap to call back.${link.about ? "\n" + link.about : ""}`,
      url: `/admin/#cchat=${link.id}`, tag: callTag(link), extra: { kind: "missed", call: c.id } });
    await tgClientChat(env, link, { call: true });
  }
  // one email for several tries in a row
  if (unanswered && !(await env.DB.prepare(`SELECT 1 AS x FROM cc_calls WHERE link_id = ?1 AND id != ?2 AND caller = 'client' AND answered IS NULL AND state IN ('missed', 'ended') AND ended > ?3 LIMIT 1`).bind(link.id, c.id, ago(600)).first())) {
    const owner = await staffAddress(env, link);
    await sendEmail(env, owner.email, `Missed call from ${link.name}`,
      `${link.name}${link.phone ? " (" + link.phone + ")" : ""} tried to call and nobody answered.\n\n${owner.back}`, link.email || undefined, owner.opts);
  }
  if (state === "missed" && c.caller === "admin") await emailClient(env, link, link.partner_id ? "We tried to call you in your consultation chat. Open your chat link to call back or send a message." : "We tried to call you in your WorkerPool chat. Open your chat link to call us back or send a message.", true);
}
async function staffAddress(env, link) {
  const { opts, line } = await noticeFrom(env, { partnerId: link.partner_id, rcicId: link.rcic_id });   // notices carry the chat's firm or RCIC
  if (link.partner_id) {
    const p = await env.DB.prepare(`SELECT email, firm FROM partners WHERE id = ?1`).bind(link.partner_id).first();
    if (p && p.email) return { email: p.email, name: p.firm || "your office", back: `Call back from your partner portal → CRM & Calls: ${site(env)}/partners/`, opts };
  }
  return { email: env.ADMIN_EMAIL, name: "WorkerPool", back: `Call back or reply in admin → Chats: ${site(env)}/admin/#chats${line}`, opts };
}
async function brandOf(env, link) {
  if (!link.partner_id) return "WorkerPool team";
  const p = await env.DB.prepare(`SELECT firm, contact FROM partners WHERE id = ?1`).bind(link.partner_id).first();
  return (p && (p.firm || p.contact)) || "your consultant";
}
const seenKey = (link) => link.partner_id ? "pseen:" + link.partner_id : "admin_seen";
const callOut = (c, me) => c && {
  id: c.id, caller: c.caller, state: c.state, created: c.created, answered: c.answered, ended: c.ended,
  // The callee needs the offer while it rings; the caller needs the answer once it's picked up.
  offer: c.state === "ringing" && c.caller !== me ? c.offer : undefined,
  answer: c.state === "active" && c.caller === me ? c.answer : undefined,
};
async function callAction(env, b, link, me, later = (p) => p) {
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  const sdp = typeof b.sdp === "string" && b.sdp.length < 30000 ? b.sdp : "";
  const c = await currentCall(env, link), t = now(), ping = me === "admin" ? "a_ping" : "c_ping";
  if (b.action === "start") {
    if (!/^v=0/.test(sdp)) return json({ ok: false, error: "Couldn't start the call." }, 400);
    if (c && (c.state === "ringing" || c.state === "active")) {
      // Both sides pressed Call at once: let the newer press answer the other's ring instead.
      if (c.state === "ringing" && c.caller !== me) return json({ ok: false, error: "They're calling you right now.", incoming: callOut(c, me) }, 409);
      return json({ ok: false, error: "A call is already going on." }, 409);
    }
    const id = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO cc_calls (id, link_id, caller, state, offer, created, partner_id, ${ping}) VALUES (?1, ?2, ?3, 'ringing', ?4, ?5, ?6, ?5)`).bind(id, link.id, me, sdp, t, link.partner_id || "").run();
    await env.DB.prepare(`UPDATE cc_links SET updated = ?1 WHERE id = ?2`).bind(t, link.id).run();
    if (me === "client" && !link.partner_id) await later(ringPhones(env, link, id));
    return json({ ok: true, call: { id, caller: me, state: "ringing", created: t } });
  }
  if (!c || c.id !== b.id) return json({ ok: false, error: "That call has ended.", call: callOut(c, me) }, 409);
  if (b.action === "answer") {
    if (c.state !== "ringing" || c.caller === me || !/^v=0/.test(sdp)) return json({ ok: false, error: "That call has ended.", call: callOut(c, me) }, 409);
    await env.DB.prepare(`UPDATE cc_calls SET state = 'active', answer = ?1, answered = ?2, offer = NULL, ${ping} = ?2 WHERE id = ?3 AND state = 'ringing'`).bind(sdp, t, c.id).run();
    return json({ ok: true, call: { ...callOut(c, me), state: "active", answered: t } });
  }
  if (b.action === "decline" || b.action === "end") {
    await finishCall(env, link, c, b.action === "decline" && c.state === "ringing" && c.caller !== me ? "declined" : "ended");
    return json({ ok: true, call: callOut(c, me) });
  }
  return json({ ok: false, error: "Unknown action." }, 400);
}
// Heartbeat while a call rings or runs, so a closed page ends the call for the other side.
async function callPing(env, link, me, id, later = (p) => p) {
  const c = await currentCall(env, link);
  if (c && c.id === id && (c.state === "ringing" || c.state === "active"))
    await env.DB.prepare(`UPDATE cc_calls SET ${me === "admin" ? "a_ping" : "c_ping"} = ?1 WHERE id = ?2`).bind(now(), c.id).run();
  if (c && c.id === id && me === "client") await later(ringAgain(env, link, c));
  return callOut(c, me);
}
async function iceServers(env) {
  const stun = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return stun;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: "POST", headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ ttl: 86400 }) });
    if (!r.ok) return stun;
    const j = await r.json(), s = j.iceServers;
    return Array.isArray(s) ? s : s ? stun.concat([s]) : stun;
  } catch { return stun; }
}

/* ---------- notifications ---------- */
// Admin gets an email for the first client message after 10 quiet minutes (the console also shows it live under Chats).
export async function notifyAdmin(env, link, text) {
  if (link.notified && Date.now() - Date.parse(link.notified) < 6e5) return;
  const seen = await env.DB.prepare(`SELECT v FROM cc_meta WHERE k = ?1`).bind(seenKey(link)).first();
  await env.DB.prepare(`UPDATE cc_links SET notified = ?1 WHERE id = ?2`).bind(now(), link.id).run();
  const owner = await staffAddress(env, link), subject = `New message from ${link.name}`;
  const body = `${link.name}${link.about ? " · " + link.about : ""} wrote in their chat:\n\n${text}\n\n${owner.back}`;
  if (seen && seen.v > ago(ONLINE_SECS)) {   // the console is open, so it already rang; the RCIC doesn't have it
    if (owner.opts.rcAlert) await rcicAlert(env, owner.opts.rcAlert, { client: link.email, subject, text: body });
    return;
  }
  await sendEmail(env, owner.email, subject, body, link.email || undefined, owner.opts);
}
// emailClient (tell an away client we replied) lives in functions/_chat_core.js.

/* ======================= client (the link's token is the key) ======================= */
async function byToken(env, t) {
  t = String(t || "").trim();
  if (t.length < 16 || t.length > 60 || !/^[A-Za-z0-9_-]+$/.test(t)) return null;
  return env.DB.prepare(`SELECT * FROM cc_links WHERE token = ?1`).bind(t).first();
}
async function client({ request, env, waitUntil }, route, m) {
  const later = (p) => { p = p.catch(() => {}); if (waitUntil) waitUntil(p); else return p; };
  const url = new URL(request.url);
  const link = await byToken(env, url.searchParams.get("t") || request.headers.get("x-cc-token"));
  if (!link) return json({ ok: false, error: "This chat link isn't valid. Check you copied all of it, or ask us for a new one." }, 404);
  if (link.state !== "active") return json({ ok: false, revoked: true, error: link.partner_id ? "This chat link was turned off. Contact the office if you still need help." : "This chat link was turned off. Contact WorkerPool if you still need help." }, 410);
  const t = now();

  if (route === "sync" && m === "GET") { // first load and every poll: new messages, call, who's online
    const after = Math.max(0, parseInt(url.searchParams.get("after")) || 0);
    const firstLoad = after === 0 && url.searchParams.get("open") === "1";
    await env.DB.prepare(firstLoad
      ? `UPDATE cc_links SET client_seen = ?1, opens = opens + 1, last_open = ?1, first_open = COALESCE(first_open, ?1) WHERE id = ?2`
      : `UPDATE cc_links SET client_seen = ?1 WHERE id = ?2`).bind(t, link.id).run();
    const msgs = await msgsAfter(env, link.id, after);
    if (msgs.length) {
      const top = msgs[msgs.length - 1].id;
      if (top > link.client_read) await env.DB.prepare(`UPDATE cc_links SET client_read = ?1 WHERE id = ?2 AND client_read < ?1`).bind(top, link.id).run();
    }
    const seen = await env.DB.prepare(`SELECT v FROM cc_meta WHERE k = ?1`).bind(seenKey(link)).first();
    const c = await currentCall(env, link);
    return json({ ok: true, name: link.name, about: link.about, brand: await brandOf(env, link), messages: msgs, adminRead: link.admin_read,
      teamOnline: !!(seen && seen.v > ago(ONLINE_SECS)), call: callOut(c, "client") });
  }
  if (route === "send" && m === "POST") {
    const b = await readJson(request, 8000);
    const body = str(b && b.body, 4000);
    if (!body) return json({ ok: false, error: "Type a message first." }, 400);
    const burst = await env.DB.prepare(`SELECT COUNT(*) AS n FROM cc_msgs WHERE link_id = ?1 AND sender = 'client' AND created > ?2`).bind(link.id, ago(600)).first();
    if (burst && burst.n >= 60) return json({ ok: false, error: "You're sending messages too fast. Wait a few minutes." }, 429);
    const id = await addMsg(env, link, "client", { body });
    await notifyAdmin(env, link, body);
    if (!link.partner_id) await tgClientChat(env, link, { text: body });
    return json({ ok: true, id });
  }
  if (route === "file" && m === "POST") {
    const r = await saveFile(env, request, link, "client");
    if (r.status === 200) { await notifyAdmin(env, link, `[Sent a file: ${hdr(request, "x-file-name", 120)}]`); if (!link.partner_id) { const { id } = await r.clone().json(); await tgClientChat(env, link, { text: hdr(request, "x-caption", 500), fileMsg: id, fileName: cleanName(hdr(request, "x-file-name", 200)) }); } }
    return r;
  }
  if (route === "voice" && m === "POST") {
    const r = await saveVoice(env, request, link, "client");
    if (r.status === 200) { await notifyAdmin(env, link, "[Sent a voice note]"); if (!link.partner_id) { const { id } = await r.clone().json(); await tgClientChat(env, link, { fileMsg: id, voice: true }); } }
    return r;
  }
  if (route === "file" && m === "GET") return getFile(env, link, url.searchParams.get("id"));
  if (route === "call" && m === "POST") return callAction(env, await readJson(request, 40000), link, "client", later);
  if (route === "call" && m === "GET") return json({ ok: true, call: await callPing(env, link, "client", url.searchParams.get("id") || "", later) });
  if (route === "ice" && m === "GET") return json({ ok: true, iceServers: await iceServers(env) });
  return json({ ok: false, error: "Not found." }, 404);
}

/* ======================= admin ======================= */
const LIST_SQL = `SELECT l.id, l.token, l.name, l.phone, l.email, l.about, l.state, l.created, l.updated, l.revoked, l.client_seen, l.client_read, l.admin_read, l.opens, l.last_open, l.crm_id,
  (SELECT COUNT(*) FROM cc_msgs m WHERE m.link_id = l.id AND m.sender = 'client' AND m.id > l.admin_read) AS unread,
  (SELECT m.sender || '|' || m.kind || '|' || COALESCE(NULLIF(m.body, ''), m.file_name, '') FROM cc_msgs m WHERE m.link_id = l.id ORDER BY m.id DESC LIMIT 1) AS last,
  (SELECT COUNT(*) FROM cc_msgs m WHERE m.link_id = l.id AND m.r2_key IS NOT NULL) AS files
  FROM cc_links l WHERE COALESCE(l.partner_id,'') = '' ORDER BY l.updated DESC LIMIT 1000`;

async function admin({ request, env }, route, m) {
  const url = new URL(request.url), t = now();
  // The console polls this every few seconds: it marks the team as online and returns every chat plus any incoming call.
  if (route === "list" && m === "GET") {
    await env.DB.prepare(`INSERT INTO cc_meta (k, v) VALUES ('admin_seen', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE cc_meta.v < ?2`).bind(t, ago(10)).run();
    const rows = (await env.DB.prepare(LIST_SQL).all()).results.map((r) => ({ ...r, link: linkOf(env, r.token) }));
    // settle stale rings first so a closed client page doesn't ring forever
    const ringing = (await env.DB.prepare(`SELECT c.*, l.name FROM cc_calls c JOIN cc_links l ON l.id = c.link_id WHERE c.state = 'ringing' AND c.caller = 'client' AND l.state = 'active' AND COALESCE(l.partner_id,'') = ''`).all()).results;
    const ring = [];
    for (const c of ringing) {
      const link = rows.find((r) => r.id === c.link_id);
      if (c.created < ago(RING_SECS)) { if (link) await finishCall(env, link, c, "missed"); } else ring.push({ id: c.id, link_id: c.link_id, name: c.name, created: c.created, offer: c.offer });
    }
    return json({ ok: true, rows, ring, turn: !!(env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN), files: !!env.RESUMES });
  }
  if (route === "create" && m === "POST") {
    const b = await readJson(request, 4000);
    const name = str(b && b.name, 100);
    if (!name) return json({ ok: false, error: "Type the client's name." }, 400);
    const email = str(b.email, 160).toLowerCase();
    if (email && !isEmail(email)) return json({ ok: false, error: "Check the email address." }, 400);
    const id = crypto.randomUUID(), token = randomToken().slice(0, 32);
    await env.DB.prepare(`INSERT INTO cc_links (id, token, name, phone, email, about, state, created, updated, partner_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', ?7, ?7, '')`)
      .bind(id, token, name, str(b.phone, 40) || null, email || null, str(b.about, 200) || null, t).run();
    const rcicId = str(b.rcic, 40) || null;   // optional: the client's emails for this chat come from this RCIC
    if (rcicId) { await rcicTables(env); await env.DB.prepare(`UPDATE cc_links SET rcic_id = ?1 WHERE id = ?2`).bind(rcicId, id).run(); }
    await logTouch(env, { partner_id: "", name, phone: str(b.phone, 40), email, source: "Client chat", type: "query", channel: "Consultation chat", linkId: id, ref: "cc_link:" + id, detail: `Consultation chat and call link created${str(b.about, 200) ? " · " + str(b.about, 200) : ""}.` });
    const hello = str(b.hello, 2000);
    if (hello) await addMsg(env, { id }, "admin", { body: hello });
    if (b.sendEmail && email) await sendChat(env, rcicId, email, "Your private chat with WorkerPool",
      `Hi ${first(name)},\n\nThis is your private chat link with the WorkerPool team. Use it for anything about your file: send messages, documents and voice notes, or call us.\n\n${linkOf(env, token)}\n\nThe link keeps your whole conversation, so you can come back to it any time. Please keep it private.\n\nWorkerPool`);
    return json({ ok: true, id, token, link: linkOf(env, token) });
  }

  // Everything below works on one chat.
  const lid = url.searchParams.get("id") || request.headers.get("x-link-id") || "";
  let body = null;
  if (m === "POST" && !/^(file|voice)$/.test(route)) { body = await readJson(request, 40000); if (!body) return json({ ok: false, error: "Invalid request." }, 400); }
  const link = await env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1 AND COALESCE(partner_id,'') = ''`).bind((body && body.link) || lid).first();
  if (!link) return json({ ok: false, error: "That chat wasn't found." }, 404);

  if (route === "thread" && m === "GET") {
    const msgs = await msgsAfter(env, link.id, Math.max(0, parseInt(url.searchParams.get("after")) || 0), 2000);
    if (msgs.length) {
      const top = msgs[msgs.length - 1].id;
      if (top > link.admin_read) await env.DB.prepare(`UPDATE cc_links SET admin_read = ?1 WHERE id = ?2 AND admin_read < ?1`).bind(top, link.id).run();
    }
    return json({ ok: true, messages: msgs, clientRead: link.client_read, clientSeen: link.client_seen, call: callOut(await currentCall(env, link), "admin") });
  }
  if (route === "file" && m === "GET") return getFile(env, link, url.searchParams.get("mid"));
  if (route === "send" && m === "POST") {
    const text = str(body.body, 4000);
    if (!text) return json({ ok: false, error: "Type a message first." }, 400);
    if (link.state !== "active") return json({ ok: false, error: "This link is turned off. Turn it back on to send." }, 400);
    const id = await addMsg(env, link, "admin", { body: text });
    const emailed = await emailClient(env, link, `We replied in your chat:\n\n${text.length > 600 ? text.slice(0, 600) + "…" : text}`);
    return json({ ok: true, id, emailed });
  }
  if ((route === "file" || route === "voice") && m === "POST") {
    if (link.state !== "active") return json({ ok: false, error: "This link is turned off. Turn it back on to send." }, 400);
    const r = route === "file" ? await saveFile(env, request, link, "admin") : await saveVoice(env, request, link, "admin");
    if (r.status === 200) await emailClient(env, link, route === "file" ? "We sent you a file in your chat." : "We sent you a voice note in your chat.");
    return r;
  }
  if (route === "call" && m === "POST") {
    if (link.state !== "active") return json({ ok: false, error: "This link is turned off." }, 400);
    return callAction(env, body, link, "admin");
  }
  if (route === "call" && m === "GET") return json({ ok: true, call: await callPing(env, link, "admin", url.searchParams.get("cid") || "") });
  if (route === "ice" && m === "GET") return json({ ok: true, iceServers: await iceServers(env) });
  if (route === "edit" && m === "POST") {
    const name = str(body.name, 100), email = str(body.email, 160).toLowerCase();
    if (!name) return json({ ok: false, error: "Type the client's name." }, 400);
    if (email && !isEmail(email)) return json({ ok: false, error: "Check the email address." }, 400);
    await env.DB.prepare(`UPDATE cc_links SET name = ?1, phone = ?2, email = ?3, about = ?4 WHERE id = ?5`).bind(name, str(body.phone, 40) || null, email || null, str(body.about, 200) || null, link.id).run();
    const fresh = await env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1`).bind(link.id).first();
    await logTouch(env, { partner_id: fresh.partner_id || "", name, phone: fresh.phone, email: fresh.email, source: fresh.partner_id ? "Consultation" : "Client chat", linkId: fresh.id, ref: fresh.crm_id ? "" : "cc_link:" + fresh.id, detail: fresh.crm_id ? "" : "Chat link linked to the CRM." });
    return json({ ok: true });
  }
  if (route === "state" && m === "POST") { // turn the link off or back on
    const on = !!body.on;
    await env.DB.prepare(`UPDATE cc_links SET state = ?1, revoked = ?2, updated = ?3 WHERE id = ?4`).bind(on ? "active" : "revoked", on ? null : t, t, link.id).run();
    if (!on) { const c = await currentCall(env, link); if (c && (c.state === "ringing" || c.state === "active")) await finishCall(env, link, c, "ended"); }
    return json({ ok: true });
  }
  if (route === "rotate" && m === "POST") { // new link for the same chat; the old one stops working
    const token = randomToken().slice(0, 32);
    await env.DB.prepare(`UPDATE cc_links SET token = ?1, state = 'active', revoked = NULL, updated = ?2 WHERE id = ?3`).bind(token, t, link.id).run();
    return json({ ok: true, link: linkOf(env, token) });
  }
  if (route === "email-link" && m === "POST") {
    if (!link.email) return json({ ok: false, error: "Add the client's email first." }, 400);
    const ok = await sendChat(env, link.rcic_id, link.email, "Your private chat with WorkerPool",
      `Hi ${first(link.name)},\n\nHere is your private chat link with the WorkerPool team. Use it for anything about your file: messages, documents, voice notes and calls.\n\n${linkOf(env, link.token)}\n\nThe link keeps your whole conversation, so you can come back to it any time. Please keep it private.\n\nWorkerPool`);
    return ok ? json({ ok: true }) : json({ ok: false, error: "The email couldn't be sent. Check RESEND_API_KEY." }, 502);
  }
  return json({ ok: false, error: "Not found." }, 404);
}

/* Desk helpers shared with the CRM contact card and the RCIC portal (the staff side is "admin"). */
export async function deskThread(env, link, me, after) {
  const msgs = await msgsAfter(env, link.id, Math.max(0, parseInt(after) || 0), 2000);
  if (me === "admin" && msgs.length) {
    const top = msgs[msgs.length - 1].id;
    if (top > link.admin_read) await env.DB.prepare(`UPDATE cc_links SET admin_read = ?1 WHERE id = ?2 AND admin_read < ?1`).bind(top, link.id).run();
  }
  return { messages: msgs, clientRead: link.client_read, clientSeen: link.client_seen, call: callOut(await currentCall(env, link), me) };
}
export async function deskSend(env, link, me, text) {
  if (link.state !== "active") return { error: "This link is turned off. Turn it back on to send." };
  const id = await addMsg(env, link, me === "client" ? "client" : "admin", { body: text });
  let emailed = false;
  if (me !== "client") emailed = await emailClient(env, link, `We replied in your chat:\n\n${text.length > 600 ? text.slice(0, 600) + "…" : text}`);
  return { id, emailed };
}
export function deskCall(env, link, me, body) { return callAction(env, body, link, me === "client" ? "client" : "admin"); }
export async function deskPing(env, link, me, id) { return callPing(env, link, me === "client" ? "client" : "admin", id || ""); }
export function deskIce(env) { return iceServers(env); }
export async function deskSeen(env, partnerId) {
  const k = partnerId ? "pseen:" + partnerId : "admin_seen";
  await env.DB.prepare(`INSERT INTO cc_meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE cc_meta.v < ?3`).bind(k, now(), ago(10)).run();
}
export async function deskRings(env, partnerId) {
  await deskSeen(env, partnerId);
  const ringing = (await env.DB.prepare(`SELECT c.*, l.name FROM cc_calls c JOIN cc_links l ON l.id = c.link_id WHERE c.state = 'ringing' AND c.caller = 'client' AND l.state = 'active' AND COALESCE(l.partner_id,'') = ?1`).bind(partnerId || "").all()).results;
  const ring = [];
  for (const c of ringing) {
    if (c.created < ago(RING_SECS)) {
      const link = await env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1`).bind(c.link_id).first();
      if (link) await finishCall(env, link, c, "missed");
    } else ring.push({ id: c.id, link_id: c.link_id, name: c.name, created: c.created, offer: c.offer });
  }
  return ring;
}
