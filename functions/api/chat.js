// Live chat for visitors: read your conversation, or send a message to the admin.
// Live hours are 8:00 to 23:00 Edmonton time; outside them messages are still taken (email required) and answered later.
import { json, readJson, str, isEmail, chatOpen, chatThread, chatNotify, chatStartThread, chatSchema, CHAT_MSG_SQL } from "../_lib.js";
import { ensureCrmBridge, logTouch, phoneKey } from "../_crm_bridge.js";
import { resolveChatSource, chatSourceName } from "../_portal_channels.js";
const thread = (env, req) => chatThread(env, req);
const msgs = (env, tid, after) => env.DB.prepare(CHAT_MSG_SQL).bind(tid, after, 300).all();

export function validCallbackContact(value) {
  if (value.includes("@")) return isEmail(value);
  const digits = value.replace(/\D/g, "");
  return /^[+\d() .-]+$/.test(value) && digits.length >= 7 && digits.length <= 15;
}

export async function onRequestGet({ request, env }) {
  await chatSchema(env);
  const open = chatOpen();
  const t = await thread(env, request);
  if (!t) return json({ ok: true, open, thread: null, messages: [] });
  const after = Math.max(0, parseInt(new URL(request.url).searchParams.get("after")) || 0);
  const r = await msgs(env, t.id, after);
  await env.DB.prepare(`UPDATE chat_threads SET visitor_seen = ?1 WHERE id = ?2`).bind(new Date().toISOString(), t.id).run();
  return json({ ok: true, open, thread: { name: t.name, hasEmail: !!t.email, status: t.status }, messages: r.results });
}

export async function onRequestPost({ request, env }) {
  const b = await readJson(request, 6000);
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  if (b.website) return json({ ok: true, messages: [] }); // honeypot
  const callback = b.callback === true;
  const contact = str(b.contact, 160);
  if (callback && (b.consent !== true || !validCallbackContact(contact)))
    return json({ ok: false, error: "Enter a valid email or phone number and agree to be contacted." }, 400);
  await chatSchema(env);
  const body = callback ? `WorkerPool tools walkthrough requested. Contact: ${contact}\nConsent: Please contact me about this walkthrough request.\nConsent recorded: ${new Date().toISOString()}\nVisit: ${str(b.visitId, 60)}\nVisitor: ${str(b.visitorId, 60)}` : str(b.body, 2000), where = str(b.where, 300);
  if (!body) return json({ ok: false, error: "Type a message first." }, 400);
  const open = chatOpen(), now = new Date().toISOString();
  const email = callback ? (contact.includes("@") ? contact.toLowerCase() : "") : str(b.email, 160).toLowerCase();
  const phone = (callback ? (email ? "" : contact) : str(b.phone, 40)).replace(/[^\d+()\-. ]/g, "");
  if (email && !isEmail(email)) return json({ ok: false, error: "Check your email address." }, 400);
  const src = resolveChatSource(request, { source: b.source, sourceUrl: b.sourceUrl || b.url, page: str(b.page, 200) });
  await ensureCrmBridge(env);
  let t = await thread(env, request), cookie = null, isNew = false;
  if (!t) {
    const r = await chatStartThread(env, request, { name: str(b.name, 80) || (callback ? "Walkthrough request" : ""), email, page: str(b.page, 120), open, callbackPhone: callback ? phone : "", source: src.source, sourceHost: src.source_host, sourceUrl: src.source_url, sourceName: src.source_name });
    if (r.error) return json({ ok: false, error: r.error }, r.status);
    t = r.t; cookie = r.cookie; isNew = true;
  } else {
    const burst = await env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE thread_id = ?1 AND sender = 'visitor' AND created > ?2`).bind(t.id, new Date(Date.now() - 6e5).toISOString()).first();
    if (burst && burst.n >= 30) return json({ ok: false, error: "You're sending messages too fast. Wait a few minutes." }, 429);
    if (!open && !t.email && !email && !(callback && phone)) return json({ ok: false, error: "We're offline right now. Add your email so we can reply.", needEmail: true }, 400);
    // A chat continued from an intake form is tagged with that form, so the admin sees what the client is working on.
    const pg = str(b.page, 120), tag = /^Intake form/.test(pg) ? pg : null;
    await env.DB.prepare(`UPDATE chat_threads SET status = 'open', updated = ?1, visitor_seen = ?1, email = COALESCE(email, ?2), page = COALESCE(?4, page) WHERE id = ?3`).bind(now, email || null, t.id, tag).run();
    if (tag) t.page = tag;
    if (!t.email && email) t.email = email;
    if (phone && !t.phone) { t.phone = phone; await env.DB.prepare(`UPDATE chat_threads SET phone = ?1, phone_key = ?2 WHERE id = ?3 AND (phone IS NULL OR phone = '')`).bind(phone, phoneKey(phone) || null, t.id).run(); }
  }
  if (isNew && phone) await env.DB.prepare(`UPDATE chat_threads SET phone = ?1, phone_key = ?2 WHERE id = ?3`).bind(phone, phoneKey(phone) || null, t.id).run();
  const ins = await env.DB.prepare(`INSERT INTO chat_messages (thread_id, sender, body, ctx, created) VALUES (?1, 'visitor', ?2, ?3, ?4)`).bind(t.id, body, where || null, now).run();
  const board = t.source && t.source !== "workerpool" ? chatSourceName(t.source) : "";
  await logTouch(env, { partner_id: "", name: t.name, phone: phone || t.phone, email: email || t.email, source: board ? board + " live chat" : "Live chat", type: "query", channel: "Live chat", at: now, threadId: t.id, ref: "webchat:" + ins.meta.last_row_id, detail: body + (phone ? `\nPhone: ${phone}` : ""), meta: { thread: t.id, page: t.page || "", source: t.source || "workerpool", source_host: t.source_host || "", source_url: t.source_url || "" } });
  await chatNotify(env, t, { open, isNew, text: body, where, phone });
  const r = await msgs(env, t.id, Math.max(0, parseInt(b.after) || 0));
  const res = json({ ok: true, open, messages: r.results });
  if (cookie) res.headers.append("set-cookie", cookie);
  return res;
}
