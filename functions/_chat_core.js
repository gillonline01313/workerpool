/* Shared chat writes, used by the client-chat API (functions/api/cchat) and by Telegram replies (functions/_telegram.js).
   cc*   = client chat links (/c/<token>, admin → Chats)
   live* = website live chat (admin → Live chat) */
import { sendEmail } from "./_lib.js";
import { asRcic } from "./_rcic.js";
import { noticeFrom } from "./_ptools.js";
import { logTouch } from "./_crm_bridge.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const now = () => new Date().toISOString();
const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
export const CC_ONLINE_SECS = 30;

// Add a message to a client chat; your own message counts as read by you.
export async function ccAddMsg(env, link, sender, m) {
  const t = now();
  const r = await env.DB.prepare(`INSERT INTO cc_msgs (link_id, sender, kind, body, file_name, file_size, file_type, r2_key, secs, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`)
    .bind(link.id, sender, m.kind || "text", m.body || "", m.file_name || null, m.file_size || null, m.file_type || null, m.r2_key || null, m.secs || null, t).run();
  const mid = r.meta.last_row_id;
  await env.DB.prepare(`UPDATE cc_links SET updated = ?1, ${sender === "admin" ? "admin_read" : "client_read"} = ?2 WHERE id = ?3`).bind(t, mid, link.id).run();
  if (sender === "client" && (m.kind || "text") !== "call") {
    const kind = m.kind || "text";
    const detail = kind === "file" ? `Sent a file: ${m.file_name || "file"}${m.body ? "\n" + m.body : ""}` : kind === "voice" ? `Voice note${m.secs ? " · " + m.secs + "s" : ""}` : (m.body || "");
    if (detail) await logTouch(env, { partner_id: link.partner_id || "", name: link.name, phone: link.phone, email: link.email, source: link.partner_id ? "Consultation" : "Client chat", type: "query", channel: "Consultation chat", detail, ref: "cc_msg:" + mid, linkId: link.id, meta: { kind, msg_id: mid } });
  }
  return mid;
}
// The client gets an email (if we have one) when we reply while they're away, at most every 30 minutes.
export async function ccEmailClient(env, link, text, force) {
  if (!link.email || link.state !== "active") return false;
  if (link.client_seen && link.client_seen > ago(CC_ONLINE_SECS * 2)) return false;
  if (!force && link.client_emailed && Date.now() - Date.parse(link.client_emailed) < 18e5) return false;
  await env.DB.prepare(`UPDATE cc_links SET client_emailed = ?1 WHERE id = ?2`).bind(now(), link.id).run();
  let brand = "WorkerPool";
  if (link.partner_id) {
    try { const p = await env.DB.prepare(`SELECT firm FROM partners WHERE id = ?1`).bind(link.partner_id).first(); if (p && p.firm) brand = p.firm; } catch {}
  }
  const body = `Hi ${first(link.name)},\n\n${text}\n\nOpen your chat: ${site(env)}/c/${link.token}\n\nKeep this link private. It opens your conversation.\n\n${brand}`;
  if (!link.partner_id && link.rcic_id) {   // a chat with an RCIC: the email comes from them (functions/_rcic.js)
    const x = await asRcic(env, link.rcic_id, body);
    if (x.rc) return sendEmail(env, link.email, `You have a new message from ${x.rc.name}`, x.text, undefined, x.opts);
  }
  return sendEmail(env, link.email, `You have a new message from ${brand}`, body, undefined, (await noticeFrom(env, { partnerId: link.partner_id })).opts);
}
export async function ccReply(env, linkId, text) {
  const link = await env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1`).bind(linkId).first();
  if (!link) return { error: "That chat no longer exists." };
  if (link.state !== "active") return { error: `${link.name}'s chat link is turned off. Turn it back on in admin → Chats to reply.` };
  await ccAddMsg(env, link, "admin", { body: text });
  const emailed = await ccEmailClient(env, link, `We replied in your chat:\n\n${text.length > 600 ? text.slice(0, 600) + "…" : text}`);
  return { name: link.name, emailed };
}

// Website live chat: same steps as admin → Live chat → Reply.
export async function liveReply(env, threadId, text) {
  const t = await env.DB.prepare(`SELECT * FROM chat_threads WHERE id = ?1`).bind(threadId).first();
  if (!t) return { error: "That chat no longer exists." };
  const n = now();
  await env.DB.prepare(`INSERT INTO chat_messages (thread_id, sender, body, created) VALUES (?1, 'admin', ?2, ?3)`).bind(t.id, text, n).run();
  await env.DB.prepare(`UPDATE chat_threads SET status = 'open', updated = ?1, admin_read = (SELECT MAX(id) FROM chat_messages WHERE thread_id = ?2) WHERE id = ?2`).bind(n, t.id).run();
  let emailed = false;
  if (t.email && !(t.visitor_seen && Date.now() - Date.parse(t.visitor_seen) <= 12e4))
    emailed = await sendEmail(env, t.email, "WorkerPool replied to your message",
      `Hi ${first(t.name)},\n\n${text}\n\nTo continue, open the chat at ${site(env)}/#chat on the same device, or email hello@workerpool.ca.\nLive chat hours: 8:00 a.m. to 11:00 p.m. Mountain Time, daily.\n\nWorkerPool`);
  return { name: t.name, emailed };
}
