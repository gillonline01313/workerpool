import { noEmail, hideStandIn } from "./_noemail.js";
import { rcicCopy, rcicAlert, rcicEmail, resendPost } from "./_rcic.js";
export const json = (o, status = 200) =>
  new Response(hideStandIn(JSON.stringify(o) ?? ""), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const str = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
export const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !noEmail(e);
export async function readJson(request, max) {
  const raw = await request.text();
  if (raw.length > max) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
export const id = () => crypto.randomUUID();

/* ---------- crypto helpers ---------- */
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const randomToken = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export async function sha256hex(s) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const ITER = 100000;
async function pbkdf2(password, salt, iter) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256);
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(await pbkdf2(password, salt, ITER))}`;
}
export async function checkPassword(password, stored) {
  const [alg, iter, salt, hash] = String(stored || "").split("$");
  if (alg !== "pbkdf2") return false;
  const got = b64(await pbkdf2(password, unb64(salt), parseInt(iter)));
  if (got.length !== hash.length) return false;
  let d = 0; for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ hash.charCodeAt(i);
  return d === 0;
}

/* ---------- sessions ---------- */
const COOKIE = "wp_s";
const SESSION_DAYS = 30;
export function sessionCookie(token, maxAge) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export async function createSession(env, userId) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await env.DB.prepare(`INSERT INTO sessions (token_hash, user_id, expires) VALUES (?1, ?2, ?3)`)
    .bind(await sha256hex(token), userId, expires).run();
  return sessionCookie(token, SESSION_DAYS * 86400);
}
export function readCookie(request) {
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)wp_s=([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}
export async function getUser(request, env) {
  const token = readCookie(request);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires > ?2`
  ).bind(await sha256hex(token), new Date().toISOString()).first();
  return row || null;
}
export const publicUser = (u) => ({ name: u.name, email: u.email, phone: u.phone });

/* ---------- email (Resend) ---------- */
// Replies never go back to the noreply sender: by default they reach REPLY_TO (or ADMIN_EMAIL).
// Admin alerts pass the candidate's own email as replyTo, so hitting Reply answers them directly.
// opts.fromName shows another sender name (e.g. a job board) on the same verified sending address.
// opts.attachments: [{ filename, content (base64) }], passed to Resend as is. opts.html: an HTML body sent with the text one.
export async function sendEmail(env, to, subject, text, replyTo, opts = {}) {
  // a notice about a client: the file's RCIC gets it too, whatever happens to WorkerPool's own (functions/_rcic.js)
  const alertRcic = async () => { if (opts.rcAlert) await rcicAlert(env, opts.rcAlert, { client: replyTo, subject, text }).catch(() => {}); };
  if (!env.RESEND_API_KEY || !to || noEmail(to)) { await alertRcic(); return false; }
  // opts.replyTo wins: replies to emails sent as an RCIC go to info@ and the RCIC (functions/_rcic.js)
  let reply = [opts.replyTo, replyTo, env.REPLY_TO, env.ADMIN_EMAIL].map((e) => [].concat(e || []).filter((x) => isEmail(x) && x !== to)).find((l) => l.length) || [env.REPLY_TO || env.ADMIN_EMAIL].filter(Boolean);
  // answering the client from a notice keeps the RCIC on it
  if (opts.rcAlert && replyTo && rcicEmail(opts.rcAlert) && !reply.includes(rcicEmail(opts.rcAlert))) reply = [...reply, rcicEmail(opts.rcAlert)];
  if (reply.length < 2) reply = reply[0];
  let from = env.MAIL_FROM || "WorkerPool <noreply@workerpool.ca>";
  if (opts.fromName) { const addr = (from.match(/<([^>]+)>/) || [, from])[1]; from = `"${String(opts.fromName).replace(/[<>"\\\r\n]/g, "").trim()}" <${addr}>`; }
  let sent = false;
  try {
    const r = await resendPost( {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], ...(opts.attachments && opts.attachments.length ? { attachments: opts.attachments } : {}), subject, text, ...(opts.html ? { html: opts.html } : {}), ...(reply ? { reply_to: reply } : {}) }),
    });
    sent = r.ok;
  } catch {}
  if (sent && opts.rcCopy) await rcicCopy(env, opts.rcCopy, { to, subject, text, attachments: opts.attachments }).catch(() => {});
  await alertRcic();
  return sent;
}

/* ---------- live chat hours (8:00 to 23:00 Edmonton time, daily) ---------- */
export const CHAT_TZ = "America/Edmonton", CHAT_OPEN = 8, CHAT_CLOSE = 23;
export function chatOpen(d = new Date()) {
  const h = parseInt(new Intl.DateTimeFormat("en-CA", { timeZone: CHAT_TZ, hour: "numeric", hourCycle: "h23" }).format(d));
  return h >= CHAT_OPEN && h < CHAT_CLOSE;
}

/* ---------- chat helpers ---------- */
export async function chatThread(env, request) {
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)wp_chat=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  return env.DB.prepare(`SELECT * FROM chat_threads WHERE token_hash = ?1`).bind(await sha256hex(m[1])).first();
}
// chat_messages.ctx: where the client was when they sent the message (intake form section and question).
// chat_threads.source / source_host / source_url: which site the chat came from (workerpool or a job board).
// Existing rows are left NULL, which the admin inbox treats as WorkerPool. Columns are added once per database.
const chatReadyDbs = new WeakSet();
export async function chatSchema(env) {
  if (!env.DB || chatReadyDbs.has(env.DB)) return;
  let missing = false;
  const add = async (sql) => {
    try { await env.DB.prepare(sql).run(); }
    catch (e) { if (/no such table/i.test(String((e && e.message) || e))) missing = true; }
  };
  await add(`ALTER TABLE chat_messages ADD COLUMN ctx TEXT`);
  await add(`ALTER TABLE chat_threads ADD COLUMN source TEXT`);
  await add(`ALTER TABLE chat_threads ADD COLUMN source_host TEXT`);
  await add(`ALTER TABLE chat_threads ADD COLUMN source_url TEXT`);
  await add(`ALTER TABLE chat_threads ADD COLUMN phone TEXT`);
  if (!missing) chatReadyDbs.add(env.DB);
}
export const CHAT_MSG_SQL = `SELECT m.id, m.sender, m.body, m.ctx, m.created, f.id AS file_id, f.name AS file_name, f.size AS file_size, f.type AS file_type
  FROM chat_messages m LEFT JOIN chat_files f ON f.msg_id = m.id WHERE m.thread_id = ?1 AND m.id > ?2 ORDER BY m.id LIMIT ?3`;
// Email the admin for a new chat, any message outside live hours, or after 10 quiet minutes on an ongoing chat.
export async function chatNotify(env, t, { open, isNew, text, voice, where, fileId, body, phone }) {
  // Phone is added for the Telegram copy only. The email below still uses the thread as it was stored.
  const thread = { ...t, phone: t.phone || phone || "" };
  try { const { tgLiveChat } = await import("./_telegram.js"); await tgLiveChat(env, thread, { text: body !== undefined ? body : text, where, fileId, voice, isNew }); } catch (e) { /* alerts never block the chat */ }
  if (!(voice || isNew || !open || !t.last_notified || Date.now() - Date.parse(t.last_notified) > 6e5)) return;
  await env.DB.prepare(`UPDATE chat_threads SET last_notified = ?1 WHERE id = ?2`).bind(new Date().toISOString(), t.id).run();
  const fromBoard = t.source && t.source !== "workerpool" ? (t.source_name || t.source_host || t.source) : "";
  await sendEmail(env, env.ADMIN_EMAIL, `${voice ? "Voice note" : open ? "Live chat" : "Offline chat message"} from ${t.name}${fromBoard ? " · " + fromBoard : ""}`,
    `${t.name}${t.email ? " (" + t.email + ")" : ""}${t.phone ? " · " + t.phone : ""} ${voice ? "left a voice note" : isNew ? "started a chat" : "sent a message"}${open ? "" : " outside live hours"}${fromBoard ? " on " + fromBoard + (t.source_host ? " (" + t.source_host + ")" : "") : ""}${/^Intake form/.test(t.page || "") ? " from their " + t.page.replace(/^Intake form/, "intake form") : ""}:\n\n${text}${where ? "\n\nWhere they are in the form: " + where : ""}${t.source_url ? "\n\nPage: " + t.source_url : ""}\n\nReply in the admin dashboard: ${env.SITE_URL || "https://workerpool.ca"}/admin/ (Live chat tab)`, t.email);
}

/* ---------- uploaded file checks (PDF, JPG, PNG, DOC, DOCX up to 10 MB) ---------- */
export const FILE_MAX = 10 * 1024 * 1024;
const FILE_TYPES = {
  pdf: ["application/pdf", (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46],
  jpg: ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8],
  jpeg: ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8],
  png: ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", (b) => b[0] === 0x50 && b[1] === 0x4b],
  doc: ["application/msword", (b) => b[0] === 0xd0 && b[1] === 0xcf],
};
export function fileName(request) {
  try { return decodeURIComponent(request.headers.get("x-file-name") || "file").replace(/[^\w .()\-]/g, "_").slice(0, 120) || "file"; } catch { return "file"; }
}
// Returns { ext, type } for an allowed file, or { error }.
export function fileCheck(name, buf) {
  const ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase();
  const k = FILE_TYPES[ext];
  if (!k) return { error: "Send a PDF, JPG, PNG, DOC or DOCX file." };
  if (buf.byteLength > FILE_MAX) return { error: "That file is over 10 MB." };
  if (buf.byteLength < 8 || !k[1](new Uint8Array(buf, 0, 8))) return { error: "That file doesn't match its type. Try saving it again as a PDF." };
  return { ext, type: k[0] };
}
export function fileResponse(obj, name, type) {
  const inline = /^(image\/(png|jpeg)|audio\/(webm|ogg|mp4))$/.test(type);
  return new Response(obj.body, { headers: {
    "content-type": type || "application/octet-stream",
    "content-disposition": `${inline ? "inline" : "attachment"}; filename="${String(name || "file").replace(/"/g, "")}"`,
    "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } });
}

/* ---------- voice notes (recorded in the chat widget, up to 2 minutes) ---------- */
export const VOICE_MAX = 6 * 1024 * 1024, VOICE_SECS = 120;
// Accepts what browsers record: WebM/Opus (Chrome, Edge, Firefox, Android), MP4/AAC (Safari, iPhone), Ogg.
export function voiceCheck(buf) {
  if (buf.byteLength < 200) return { error: "That recording is empty. Try again." };
  if (buf.byteLength > VOICE_MAX) return { error: "That recording is too long. Keep it under 2 minutes." };
  const b = new Uint8Array(buf, 0, 12);
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { ext: "webm", type: "audio/webm" };
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return { ext: "ogg", type: "audio/ogg" };
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return { ext: "m4a", type: "audio/mp4" };
  return { error: "We couldn't read that recording. Try again, or type a message instead." };
}

/* ---------- start a visitor chat (shared by text messages and voice notes) ---------- */
// Returns { t, cookie } for a new thread, or { error, status }.
export async function chatStartThread(env, request, { name, email, page, open, callbackPhone, source, sourceHost, sourceUrl, sourceName }) {
  if (!name) return { error: "Enter your name.", status: 400 };
  if (!open && !email && !callbackPhone) return { error: "We're offline right now. Add your email so we can reply.", status: 400 };
  const portal = source && source !== "workerpool";
  if (portal && !email) return { error: "Add your email so we know who to reply to.", status: 400 };
  await chatSchema(env);
  const ipHash = await sha256hex("chat:" + (request.headers.get("cf-connecting-ip") || ""));
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_threads WHERE ip_hash = ?1 AND created > ?2`).bind(ipHash, new Date(Date.now() - 36e5).toISOString()).first();
  if (recent && recent.n >= 5) return { error: "Too many new chats from this connection. Try again later or email hello@workerpool.ca.", status: 429 };
  const token = randomToken(), now = new Date().toISOString();
  const t = { id: id(), name, email, page: page || "", last_notified: null, source: source || "workerpool", source_host: sourceHost || "", source_url: sourceUrl || "", source_name: sourceName || "" };
  await env.DB.prepare(`INSERT INTO chat_threads (id, token_hash, name, email, page, ip_hash, status, created, updated, visitor_seen, source, source_host, source_url) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open', ?7, ?7, ?7, ?8, ?9, ?10)`)
    .bind(t.id, await sha256hex(token), name, email || null, page || "", ipHash, now, t.source, t.source_host || null, t.source_url || null).run();
  return { t, cookie: `wp_chat=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 86400}` };
}

/* ---------- sign-up report (admin → Analytics → Sign-ups) ---------- */
// One row per sign-up event: successful accounts, attempts the server turned down (with the reason),
// attempts the form itself stopped, and people who opened the sign-up form. Passwords are never logged.
export function parseUA(ua) {
  const u = ua || "";
  if (/bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse|curl|wget|python|axios/i.test(u)) return { dev: "Bot", os: "", browser: "Bot" };
  const dev = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(u) ? "Tablet" : /Mobi|iPhone|iPod|Android/i.test(u) ? "Mobile" : "Desktop";
  let os = "Other", m;
  if ((m = u.match(/(?:iPhone|CPU) OS (\d+)/))) os = (/iPad/.test(u) ? "iPadOS " : "iOS ") + m[1];
  else if ((m = u.match(/Android (\d+(?:\.\d+)?)/))) os = "Android " + m[1];
  else if (/Windows NT 10/.test(u)) os = "Windows 10/11";
  else if (/Mac OS X/.test(u)) os = "macOS";
  else if (/CrOS/.test(u)) os = "ChromeOS";
  else if (/Linux/.test(u)) os = "Linux";
  let browser = "Other";
  if ((m = u.match(/Edg(?:A|iOS)?\/(\d+)/))) browser = "Edge " + m[1];
  else if ((m = u.match(/SamsungBrowser\/(\d+)/))) browser = "Samsung Internet " + m[1];
  else if (/FBAN|FBAV|FB_IAB/.test(u)) browser = "Facebook app";
  else if (/Instagram/.test(u)) browser = "Instagram app";
  else if (/; wv\)/.test(u)) browser = "In-app browser";
  else if ((m = u.match(/(?:Firefox|FxiOS)\/(\d+)/))) browser = "Firefox " + m[1];
  else if ((m = u.match(/(?:Chrome|CriOS)\/(\d+)/))) browser = "Chrome " + m[1];
  else if ((m = u.match(/Version\/(\d+).*Safari/))) browser = "Safari " + m[1];
  return { dev, os, browser };
}
export async function ensureSignupLog(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS signup_log (id INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL,
    reason TEXT, name TEXT, email TEXT, phone TEXT, username TEXT, user_id TEXT, vid TEXT, country TEXT, region TEXT, city TEXT, tz TEXT,
    dev TEXT, os TEXT, browser TEXT, lang TEXT, ref TEXT, ua TEXT)`).run();
}
// Never throws: a logging problem must not break sign-up.
export async function logSignup(request, env, e) {
  try {
    if (!env.DB) return;
    await ensureSignupLog(env);
    const cf = request.cf || {}, ua = request.headers.get("user-agent") || "", d = parseUA(ua);
    const ref = e.ref || request.headers.get("referer") || "";
    await env.DB.prepare(`INSERT INTO signup_log (t, source, outcome, reason, name, email, phone, username, user_id, vid, country, region, city, tz, dev, os, browser, lang, ref, ua)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)`).bind(
      new Date().toISOString(), str(e.source, 30), str(e.outcome, 12), str(e.reason, 200) || null, str(e.name, 120) || null, str(e.email, 120).toLowerCase() || null,
      str(e.phone, 40) || null, str(e.username, 30) || null, e.userId || null, /^[a-z0-9]{6,24}$/.test(e.vid || "") ? e.vid : null,
      str(cf.country, 4) || null, str(cf.region, 60) || null, str(cf.city, 60) || null, str(e.tz || cf.timezone || "", 60) || null,
      d.dev, d.os, d.browser, str((request.headers.get("accept-language") || "").split(",")[0], 16) || null, str(ref, 200) || null, str(ua, 300) || null).run();
  } catch (x) { console.warn("signup log", x.message); }
}

// ArrayBuffer -> base64, in chunks so large files don't overflow the call stack.
export function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
