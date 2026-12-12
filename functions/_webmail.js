// WorkerPool Mail — shared helpers: storage (D1 + R2 "RESUMES" under mail/), MIME parsing, sending through Resend.
// Inbound mail for info@workerpool.ca and the four job-board info@ addresses is stored on the same mailbox column.
import { infoMailboxes, isAllowedMailbox, mailboxForInbound } from "./_portal_channels.js";

export const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
export function same(a, b) { if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
export const isAdmin = (req, env) => !!env.ADMIN_KEY && same(req.headers.get("x-admin-key") || "", env.ADMIN_KEY);
export const now = () => new Date().toISOString();
export const uid = (n = 12) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, n * 2);
export const DOMAIN = "workerpool.ca";

/* ---------------- schema + settings ---------------- */
let ready = false;
export async function ensureMail(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS wm_messages (id TEXT PRIMARY KEY, folder TEXT, mailbox TEXT, to_address TEXT, direction TEXT,
      from_addr TEXT, from_name TEXT, to_json TEXT, cc_json TEXT, bcc_json TEXT, reply_to TEXT, subject TEXT, snippet TEXT, search TEXT,
      message_id TEXT, in_reply_to TEXT, refs TEXT, thread_id TEXT, date TEXT, read INTEGER DEFAULT 0, starred INTEGER DEFAULT 0,
      has_att INTEGER DEFAULT 0, atts_json TEXT, size INTEGER, auth TEXT, status TEXT, created_at TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS wm_folder ON wm_messages(folder, date)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS wm_thread ON wm_messages(thread_id)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS wm_msgid ON wm_messages(message_id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS wm_settings (k TEXT PRIMARY KEY, v TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS wm_contacts (email TEXT PRIMARY KEY, name TEXT, last_at TEXT, count INTEGER DEFAULT 0)`),
  ]);
  try { await env.DB.prepare(`ALTER TABLE wm_messages ADD COLUMN to_address TEXT`).run(); } catch { /* already there */ }
  // Fill the new column from the mailbox that already received the message. Does not change subject, body, or mailbox.
  try { await env.DB.prepare(`UPDATE wm_messages SET to_address = mailbox WHERE to_address IS NULL OR to_address = ''`).run(); } catch { /* table not ready */ }
  ready = true;
}
// Keep every saved address, and add any info@ mailbox that isn't there yet. Never replaces an address the owner already configured.
export function mergeMailboxes(saved) {
  const out = [];
  const seen = new Set();
  const push = (a) => {
    const address = String((a && a.address) || "").trim().toLowerCase();
    if (!isAllowedMailbox(address) || seen.has(address)) return;
    seen.add(address);
    out.push({
      address,
      name: String((a && a.name) || "").slice(0, 80) || address,
      signature: String((a && a.signature) || "").slice(0, 2000),
      color: /^#[0-9a-f]{6}$/i.test(a && a.color) ? a.color : "#0f766e",
    });
  };
  for (const a of saved || []) push(a);
  for (const a of infoMailboxes()) if (!seen.has(a.address)) push(a);
  return out;
}
export const DEFAULTS = {
  addresses: [
    { address: "info@workerpool.ca", name: "WorkerPool", signature: "WorkerPool Care Team\ninfo@workerpool.ca · workerpool.ca", color: "#0f766e" },
    { address: "admin@workerpool.ca", name: "WorkerPool Admin", signature: "WorkerPool Admin\nworkerpool.ca", color: "#1d4ed8" },
  ],
  default_from: "info@workerpool.ca",
  catch_all: true,
  blocked: [],
  load_images: false,
  last_inbound_at: null,
};
export async function getMailSettings(env) {
  await ensureMail(env);
  const r = await env.DB.prepare(`SELECT v FROM wm_settings WHERE k='main'`).first();
  let s = {}; try { s = r ? JSON.parse(r.v) : {}; } catch {}
  const merged = { ...DEFAULTS, ...s };
  merged.addresses = mergeMailboxes(s.addresses || DEFAULTS.addresses);
  return merged;
}
export async function saveMailSettings(env, s) {
  await ensureMail(env);
  await env.DB.prepare(`INSERT INTO wm_settings(k,v) VALUES('main',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(JSON.stringify(s)).run();
}

/* ---------------- MIME parsing ---------------- */
const bin2bytes = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
const bytes2bin = (u) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return s; };
function decodeCharset(bytes, cs) {
  cs = (cs || "utf-8").toLowerCase().replace(/^(x-|cs)/, "");
  if (cs === "us-ascii" || cs === "ascii") cs = "utf-8";
  try { return new TextDecoder(cs, { fatal: false }).decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
}
function qpDecode(s) { // returns binary string
  return s.replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function b64Decode(s) { try { return atob(s.replace(/[^A-Za-z0-9+/=]/g, "")); } catch { return ""; } }
export function decodeWords(v) {
  if (!v) return "";
  v = v.replace(/(=\?[^?]+\?[bBqQ]\?[^?]*\?=)\s+(?==\?)/g, "$1");
  return v.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, cs, enc, txt) => {
    const b = enc.toUpperCase() === "B" ? b64Decode(txt) : qpDecode(txt.replace(/_/g, " "));
    return decodeCharset(bin2bytes(b), cs.split("*")[0]);
  });
}
function parseHeaders(block) {
  const h = {}; const list = [];
  block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/).forEach((line) => {
    const i = line.indexOf(":"); if (i < 1) return;
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
    list.push([k, v]); h[k] = h[k] === undefined ? v : h[k];
  });
  return { h, list };
}
function param(v, name) {
  if (!v) return "";
  // RFC 2231 (filename*=utf-8''...) and continuations
  const star = new RegExp(`(?:^|;)\\s*${name}\\*0?\\*?=([^;]+)`, "i");
  const parts = [...v.matchAll(new RegExp(`(?:^|;)\\s*${name}\\*(\\d+)\\*?=([^;]+)`, "gi"))];
  if (parts.length > 1) {
    const joined = parts.sort((a, b) => a[1] - b[1]).map((m) => m[2].trim().replace(/^"|"$/g, "")).join("");
    const m = joined.match(/^([^']*)'[^']*'(.*)$/);
    return m ? decodeCharset(bin2bytes(unescape(m[2])), m[1] || "utf-8") : decodeWords(joined);
  }
  const sm = v.match(star);
  if (sm) { const raw = sm[1].trim().replace(/^"|"$/g, ""); const m = raw.match(/^([^']*)'[^']*'(.*)$/); if (m) { try { return decodeCharset(bin2bytes(unescape(m[2])), m[1] || "utf-8"); } catch {} } }
  const m = v.match(new RegExp(`(?:^|;)\\s*${name}=("([^"]*)"|[^;]+)`, "i"));
  return m ? decodeWords((m[2] !== undefined ? m[2] : m[1]).trim()) : "";
}
function parsePart(raw, out, depth = 0) {
  const sep = raw.search(/\r?\n\r?\n/);
  const head = sep < 0 ? raw : raw.slice(0, sep);
  let body = sep < 0 ? "" : raw.slice(sep).replace(/^\r?\n\r?\n/, "");
  const { h } = parseHeaders(head);
  const ct = (h["content-type"] || "text/plain").toLowerCase();
  const type = ct.split(";")[0].trim();
  if (type.startsWith("multipart/") && depth < 12) {
    const b = param(h["content-type"], "boundary");
    if (b) {
      const chunks = body.split(new RegExp(`\\r?\\n?--${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?[ \\t]*\\r?\\n?`));
      chunks.slice(1).forEach((c) => { if (c.trim()) parsePart(c, out, depth + 1); });
      return;
    }
  }
  if (type === "message/rfc822" && depth < 12) { // forwarded email: keep as attachment AND show its text
    out.atts.push({ filename: "forwarded-message.eml", type, bytes: bin2bytes(body), inline: false });
    return;
  }
  const enc = (h["content-transfer-encoding"] || "").toLowerCase().trim();
  if (enc === "base64") body = b64Decode(body);
  else if (enc === "quoted-printable") body = qpDecode(body);
  const disp = (h["content-disposition"] || "").toLowerCase();
  const filename = param(h["content-disposition"], "filename") || param(h["content-type"], "name");
  const cid = (h["content-id"] || "").replace(/[<>]/g, "").trim();
  if ((type === "text/plain" || type === "text/html") && !disp.startsWith("attachment") && !filename) {
    const text = decodeCharset(bin2bytes(body), param(h["content-type"], "charset"));
    if (type === "text/html") out.html += (out.html ? "<hr>" : "") + text; else out.text += (out.text ? "\n\n" : "") + text;
    return;
  }
  out.atts.push({ filename: filename || (cid ? "image-" + cid.split("@")[0] : "attachment") + (filename ? "" : extFor(type)), type, bytes: bin2bytes(body), inline: !!cid && !disp.startsWith("attachment"), cid });
}
const extFor = (t) => ({ "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "application/pdf": ".pdf", "text/calendar": ".ics" }[t] || "");
export function parseAddressList(v) {
  if (!v) return [];
  v = decodeWords(v);
  const out = []; let cur = "", q = false, ang = 0;
  for (const ch of v) { if (ch === '"') q = !q; if (!q && ch === "<") ang++; if (!q && ch === ">") ang--; if (ch === "," && !q && !ang) { out.push(cur); cur = ""; } else cur += ch; }
  if (cur.trim()) out.push(cur);
  return out.map((s) => {
    s = s.trim(); const m = s.match(/^(.*)<([^>]+)>\s*$/);
    if (m) return { name: m[1].trim().replace(/^"|"$/g, "").replace(/\\"/g, '"'), email: m[2].trim().toLowerCase() };
    return { name: "", email: s.replace(/[()].*$/, "").trim().toLowerCase() };
  }).filter((a) => /@/.test(a.email));
}
export function parseEmail(rawBytes) {
  const raw = bytes2bin(rawBytes);
  const sep = raw.search(/\r?\n\r?\n/);
  const { h, list } = parseHeaders(sep < 0 ? raw : raw.slice(0, sep));
  const out = { text: "", html: "", atts: [] };
  parsePart(raw, out);
  // charset of top-level headers: decode raw 8-bit header values as utf-8 when possible
  const hdr = (k) => { const v = h[k]; if (!v) return ""; try { return decodeWords(decodeCharset(bin2bytes(v), "utf-8")); } catch { return decodeWords(v); } };
  const from = parseAddressList(hdr("from"))[0] || { email: "", name: "" };
  return {
    from, to: parseAddressList(hdr("to")), cc: parseAddressList(hdr("cc")), replyTo: parseAddressList(hdr("reply-to"))[0] || null,
    subject: hdr("subject"), date: h.date ? new Date(h.date) : null,
    messageId: (h["message-id"] || "").trim(), inReplyTo: (h["in-reply-to"] || "").trim(), references: (h["references"] || "").trim(),
    deliveredTo: (h["delivered-to"] || h["x-original-to"] || "").toLowerCase(),
    auth: list.filter(([k]) => k === "authentication-results" || k === "arc-authentication-results").map(([, v]) => v).join(" | ").slice(0, 600),
    spamHeader: (h["x-spam-flag"] || h["x-spam-status"] || "").toLowerCase(),
    autoSubmitted: (h["auto-submitted"] || "").toLowerCase(), listUnsub: h["list-unsubscribe"] || "",
    ...out,
  };
}
export const htmlToText = (html) => html.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------------- storing ---------------- */
async function threadFor(env, inReplyTo, references, subject, other) {
  const ids = [inReplyTo, ...(references || "").split(/\s+/).reverse()].filter(Boolean).slice(0, 12);
  for (const mid of ids) {
    const r = await env.DB.prepare(`SELECT thread_id FROM wm_messages WHERE message_id=? LIMIT 1`).bind(mid).first();
    if (r) return r.thread_id;
  }
  // same normalised subject with the same other party within 30 days
  const norm = (subject || "").replace(/^((re|fwd?|aw|sv)\s*:\s*)+/i, "").trim().toLowerCase();
  if (norm && other) {
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const r = await env.DB.prepare(`SELECT thread_id, subject FROM wm_messages WHERE date>? AND (from_addr=? OR to_json LIKE ?) ORDER BY date DESC LIMIT 40`).bind(since, other, `%${other}%`).all();
    const hit = r.results.find((x) => (x.subject || "").replace(/^((re|fwd?|aw|sv)\s*:\s*)+/i, "").trim().toLowerCase() === norm);
    if (hit) return hit.thread_id;
  }
  return uid(8);
}
export async function saveContact(env, a) {
  if (!a || !a.email || a.email.endsWith("@" + DOMAIN)) return;
  await env.DB.prepare(`INSERT INTO wm_contacts(email,name,last_at,count) VALUES(?,?,?,1) ON CONFLICT(email) DO UPDATE SET name=CASE WHEN excluded.name<>'' THEN excluded.name ELSE wm_contacts.name END, last_at=excluded.last_at, count=wm_contacts.count+1`)
    .bind(a.email, a.name || "", now()).run();
}

export async function storeInbound(env, rawBytes, envelopeTo, envelopeFrom) {
  await ensureMail(env);
  const s = await getMailSettings(env);
  const m = parseEmail(rawBytes);
  const id = uid(10);
  const mailbox = mailboxForInbound(envelopeTo, m, s.addresses) || (envelopeTo || m.deliveredTo || m.to[0]?.email || "").toLowerCase();
  const known = s.addresses.find((a) => a.address.toLowerCase() === mailbox);
  const fromEmail = (m.from.email || envelopeFrom || "").toLowerCase();
  let folder = "inbox";
  const auth = m.auth.toLowerCase();
  if (/dmarc=fail|spf=fail/.test(auth) && !/dkim=pass/.test(auth)) folder = "spam";
  if (/^yes|score=([5-9]|\d\d)/.test(m.spamHeader)) folder = "spam";
  if ((s.blocked || []).some((b) => b && (fromEmail === b.toLowerCase() || fromEmail.endsWith("@" + b.toLowerCase().replace(/^@/, ""))))) folder = "trash";
  if (!known && !s.catch_all) folder = "spam";
  // attachments -> R2
  const atts = [];
  for (let i = 0; i < m.atts.length; i++) {
    const a = m.atts[i];
    const key = `mail/att/${id}/${i}`;
    await env.RESUMES.put(key, a.bytes, { httpMetadata: { contentType: a.type || "application/octet-stream" } });
    atts.push({ n: i, filename: a.filename, type: a.type, size: a.bytes.length, inline: !!a.inline, cid: a.cid || "" });
  }
  await env.RESUMES.put(`mail/raw/${id}.eml`, rawBytes, { httpMetadata: { contentType: "message/rfc822" } });
  const text = m.text || htmlToText(m.html);
  await env.RESUMES.put(`mail/body/${id}.json`, JSON.stringify({ text: m.text, html: m.html }), { httpMetadata: { contentType: "application/json" } });
  const thread = await threadFor(env, m.inReplyTo, m.references, m.subject, fromEmail);
  const date = (m.date && !isNaN(m.date) && m.date < new Date(Date.now() + 864e5) ? m.date : new Date()).toISOString();
  await env.DB.prepare(`INSERT INTO wm_messages(id,folder,mailbox,to_address,direction,from_addr,from_name,to_json,cc_json,bcc_json,reply_to,subject,snippet,search,message_id,in_reply_to,refs,thread_id,date,read,starred,has_att,atts_json,size,auth,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,?,?,?,?,?)`).bind(
    id, folder, mailbox, mailbox, "in", fromEmail, m.from.name || "", JSON.stringify(m.to), JSON.stringify(m.cc), "[]", m.replyTo ? m.replyTo.email : "",
    m.subject || "(no subject)", text.replace(/\s+/g, " ").slice(0, 180), (m.subject + " " + fromEmail + " " + m.from.name + " " + text).toLowerCase().slice(0, 4000),
    m.messageId, m.inReplyTo, m.references.slice(0, 2000), thread, date, atts.some((a) => !a.inline) ? 1 : 0, JSON.stringify(atts), rawBytes.length, m.auth, "received", now()
  ).run();
  if (folder === "inbox") await saveContact(env, { email: fromEmail, name: m.from.name });
  try {   // phone alert (admin → Phone alerts → New emails)
    const { tgMail } = await import("./_telegram.js");
    await tgMail(env, { folder, mailbox, thread, from: fromEmail, fromName: m.from.name || "", subject: m.subject, snippet: text, atts: atts.filter((a) => !a.inline).length });
  } catch (e) { /* never block mail */ }
  s.last_inbound_at = now();
  await saveMailSettings(env, s);
  return { id, folder, mailbox, thread };
}

/* ---------------- sending ---------------- */
const SENDER_FALLBACK = "info@workerpool.ca";
function senderRejected(status, message) {
  const m = String(message || "").toLowerCase();
  if (/recipient|invalid `?to`?|not a valid email/.test(m)) return false;
  return status === 401 || status === 403 || status === 422 || /domain|verif|sender|from address|not authorized/.test(m);
}
async function postResend(env, body) {
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  const error = d.message || (Array.isArray(d.errors) ? d.errors.map((e) => e.message).filter(Boolean).join("; ") : "") || (r.ok ? "" : "Send failed (" + r.status + ")");
  return { ok: r.ok, status: r.status, error, id: d.id || "" };
}
export async function sendMail(env, { from, fromName, to, cc, bcc, subject, html, text, inReplyTo, references, attachments }) {
  if (!env.RESEND_API_KEY) return { ok: false, error: "RESEND_API_KEY is not set" };
  const requested = String(from || "").toLowerCase();
  const messageId = `<${uid(10)}.${Date.now()}@${DOMAIN}>`;
  const headers = { "Message-ID": messageId };
  if (inReplyTo) { headers["In-Reply-To"] = inReplyTo; headers["References"] = (references ? references + " " : "") + inReplyTo; }
  const build = (addr, name) => ({
    from: name ? `${String(name).replace(/[<>"]/g, "")} <${addr}>` : addr,
    to, subject, html, text, headers,
    ...(cc && cc.length ? { cc } : {}), ...(bcc && bcc.length ? { bcc } : {}),
    reply_to: requested || addr,
    ...(attachments && attachments.length ? { attachments: attachments.map((a) => ({ filename: a.filename, content: a.content })) } : {}),
  });
  let attempt = await postResend(env, build(requested, fromName));
  let used = requested, fallback = false, notice = "";
  if (!attempt.ok && requested !== SENDER_FALLBACK && senderRejected(attempt.status, attempt.error)) {
    const second = await postResend(env, build(SENDER_FALLBACK, fromName || "WorkerPool"));
    if (!second.ok) return { ok: false, error: `${requested} was rejected (${attempt.error}). Fallback from ${SENDER_FALLBACK} also failed (${second.error}).`, requested_from: requested, status: attempt.status };
    attempt = second; used = SENDER_FALLBACK; fallback = true;
    notice = `Sent from ${SENDER_FALLBACK} because ${requested} isn't verified with the email provider yet. Replies are directed back to ${requested}.`;
  }
  if (!attempt.ok) return { ok: false, error: attempt.error || "Send failed", requested_from: requested, status: attempt.status };
  return { ok: true, resend_id: attempt.id, messageId, references: headers["References"] || "", from: used, requested_from: requested, fallback, notice };
}
