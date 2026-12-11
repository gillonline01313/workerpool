/* RCIC partner CRM, consultation chat and WebRTC calls. Every query is scoped to the signed-in firm's id.
   Cookie: wp_p (same session as /partners/). Pending or paused firms cannot use this. */
import { json, readJson, str, isEmail } from "../../_lib.js";
import { ensurePartners, getPartner } from "../../_partners.js";
import { STATUSES, CHANNELS, SERVICES, TASK_KINDS, phoneKey } from "../crm/[[path]].js";
import { ensureCrmBridge, findContact, upsertContact, addContactEvent, ensureChatLink, chatLinkUrl, consultCodeFor, consultUrl, pidOf, emailKey } from "../../_crm_bridge.js";
import { deskThread, deskSend, deskCall, deskPing, deskIce, deskRings } from "../cchat/[[path]].js";

const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const atOf = (v) => { const t = Date.parse(v || ""); return isNaN(t) ? nowIso() : new Date(Math.min(t, Date.now() + 864e5)).toISOString(); };
const e164ish = (p) => { const d = String(p || "").replace(/\D/g, ""); if (d.length === 10) return "+1" + d; if (d.length === 11 && d.startsWith("1")) return "+" + d; if (d.length >= 10 && d.length <= 15) return "+" + d; return ""; };

async function own(env, partnerId, id) {
  if (!id) return null;
  return env.DB.prepare(`SELECT * FROM crm_contacts WHERE id = ?1 AND COALESCE(partner_id,'') = ?2`).bind(id, partnerId).first();
}
async function activeLink(env, contact) {
  return env.DB.prepare(`SELECT * FROM cc_links WHERE crm_id = ?1 AND COALESCE(partner_id,'') = ?2 AND state = 'active' ORDER BY updated DESC LIMIT 1`).bind(contact.id, pidOf(contact.partner_id)).first();
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await ensurePartners(env);
  await ensureCrmBridge(env);
  const p = await getPartner(request, env);
  if (!p) return json({ ok: false, error: "Sign in to continue.", auth: true }, 401);
  if (p.status !== "active") return json({ ok: false, error: "Your partner account can't use CRM & Calls yet.", auth: true }, 403);
  const route = (params.path || []).join("/"), m = request.method, url = new URL(request.url), q = (k) => url.searchParams.get(k) || "";
  try {
    if (route === "list" && m === "GET") return await list(env, p);
    if (route === "item" && m === "GET") return await item(env, p, q("id"));
    if (route === "thread" && m === "GET") return await thread(env, p, q("id"), q("after"));
    if (route === "ice" && m === "GET") return json({ ok: true, iceServers: await deskIce(env) });
    if (route === "call" && m === "GET") return await ping(env, p, q("id"), q("cid"), q("link"));
    if (route === "link" && m === "GET") return json({ ok: true, ...(await publicLink(env, p)) });
    if (route === "phone" && m === "GET") return json({ ok: true, ...(await phoneView(env, p)) });
    if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
    const b = await readJson(request, 40000) || {};
    if (route === "capture") return await capture(env, p, b);
    if (route === "phone-request") return await phoneRequest(env, p, b);
    if (route === "phone-save") return await phoneSave(env, p, b);
    if (route === "call") return await placeCall(env, p, b);
    const c = await own(env, p.id, str(b.id, 60));
    if (!c) return json({ ok: false, error: "Contact not found." }, 404);
    if (route === "update") return await update(env, p, c, b);
    if (route === "event") return await event(env, c, b);
    if (route === "event-delete") return await eventDelete(env, c, b);
    if (route === "task") return await task(env, c, b);
    if (route === "task-done" || route === "task-delete") return await taskChange(env, c, b, route);
    if (route === "chat-link") return await chatLink(env, c);
    if (route === "send") return await send(env, c, b);
    return json({ ok: false, error: "Not found." }, 404);
  } catch (e) {
    console.error("pcrm", route, e);
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

async function publicLink(env, p) {
  const code = await consultCodeFor(env, p);
  return { code, url: code ? consultUrl(env, code) : "" };
}
async function phoneView(env, p) {
  const number = await env.DB.prepare(`SELECT id, phone_number, forward_to, greeting_text, record_calls, status, provider, updated_at FROM partner_phone_numbers WHERE partner_id = ?1 ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, updated_at DESC LIMIT 1`).bind(p.id).first();
  const request = await env.DB.prepare(`SELECT id, area_code, forward_to, note, status, created_at FROM partner_number_requests WHERE partner_id = ?1 ORDER BY created_at DESC LIMIT 1`).bind(p.id).first();
  return { number: number || null, request: request || null };
}
async function list(env, p) {
  const ring = await deskRings(env, p.id);
  const rows = (await env.DB.prepare(`SELECT c.*, (SELECT COUNT(*) FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting')) AS touches,
      (SELECT e.channel FROM crm_events e WHERE e.contact_id = c.id AND e.type IN ('query','call','email','whatsapp','telegram','meeting') ORDER BY e.at DESC LIMIT 1) AS last_channel
    FROM crm_contacts c WHERE COALESCE(c.partner_id,'') = ?1 ORDER BY COALESCE(c.last_at, c.created) DESC LIMIT 2000`).bind(p.id).all()).results;
  const tasks = (await env.DB.prepare(`SELECT t.*, c.name FROM crm_tasks t JOIN crm_contacts c ON c.id = t.contact_id WHERE t.status = 'open' AND COALESCE(c.partner_id,'') = ?1 ORDER BY t.due LIMIT 400`).bind(p.id).all()).results;
  return json({ ok: true, rows, tasks, statuses: STATUSES, channels: CHANNELS, services: SERVICES, task_kinds: TASK_KINDS, ring, ...(await publicLink(env, p)), ...(await phoneView(env, p)) });
}
async function item(env, p, id) {
  const c = await own(env, p.id, id);
  if (!c) return json({ ok: false, error: "Contact not found." }, 404);
  const events = (await env.DB.prepare(`SELECT * FROM crm_events WHERE contact_id = ?1 AND COALESCE(partner_id,'') = ?2 ORDER BY at DESC, created DESC LIMIT 1000`).bind(c.id, p.id).all()).results
    .map((e) => ({ ...e, meta: e.meta ? JSON.parse(e.meta) : null }));
  const tasks = (await env.DB.prepare(`SELECT * FROM crm_tasks WHERE contact_id = ?1 ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, due`).bind(c.id).all()).results;
  const link = await activeLink(env, c);
  const chat = link ? { id: link.id, state: link.state, link: chatLinkUrl(env, link.token) } : null;
  return json({ ok: true, contact: c, events, tasks, chat, task_kinds: TASK_KINDS, statuses: STATUSES, channels: CHANNELS });
}
async function thread(env, p, id, after) {
  const c = await own(env, p.id, id);
  if (!c) return json({ ok: false, error: "Contact not found." }, 404);
  const ring = await deskRings(env, p.id);
  const link = await activeLink(env, c);
  if (!link) return json({ ok: true, chat: null, messages: [], call: null, ring });
  const t = await deskThread(env, link, "admin", after);
  return json({ ok: true, chat: { id: link.id, state: link.state, link: chatLinkUrl(env, link.token) }, ring, ...t });
}
async function ping(env, p, id, cid, linkId) {
  let link = null;
  if (linkId) link = await env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1 AND COALESCE(partner_id,'') = ?2`).bind(linkId, p.id).first();
  if (!link && id) {
    const c = await own(env, p.id, id);
    if (c) link = await activeLink(env, c);
  }
  if (!link) return json({ ok: true, call: null });
  return json({ ok: true, call: await deskPing(env, link, "admin", cid || "") });
}
async function capture(env, p, b) {
  const phone = str(b.phone, 40), email = str(b.email, 160), name = str(b.name, 120), detail = str(b.detail, 8000);
  if (phone && !phoneKey(phone)) return json({ ok: false, error: "That phone number looks too short." }, 400);
  if (email && !isEmail(emailKey(email))) return json({ ok: false, error: "That email doesn't look right." }, 400);
  if (!phoneKey(phone) && !isEmail(emailKey(email))) return json({ ok: false, error: "Add a phone number or an email." }, 400);
  if (!detail) return json({ ok: false, error: "Write what they asked about." }, 400);
  const { contact, created } = await upsertContact(env, { phone, name, email, location: str(b.location, 120), service: str(b.service, 120), source: "Partner CRM", partner_id: p.id });
  await addContactEvent(env, contact.id, { type: "query", channel: str(b.channel, 40) || "Phone call", at: atOf(b.at), detail });
  return json({ ok: true, id: contact.id, created });
}
async function update(env, p, c, b) {
  const f = {
    name: b.name !== undefined ? str(b.name, 120) || null : c.name,
    phone: b.phone !== undefined ? str(b.phone, 40) || null : c.phone,
    email: b.email !== undefined ? emailKey(str(b.email, 160)) || null : c.email,
    location: b.location !== undefined ? str(b.location, 120) || null : c.location,
    status: STATUSES[b.status] ? b.status : c.status,
    service: b.service !== undefined ? str(b.service, 120) || null : c.service,
    pinned: b.pinned !== undefined ? str(b.pinned, 8000) || null : c.pinned,
  };
  if (f.email && !isEmail(f.email)) return json({ ok: false, error: "That email doesn't look right." }, 400);
  if (f.phone && !phoneKey(f.phone)) return json({ ok: false, error: "That phone number looks too short." }, 400);
  const other = await findContact(env, { phone: f.phone, email: f.email, partner_id: p.id }, c.id);
  if (other) return json({ ok: false, error: `That phone or email already belongs to ${other.name || "another contact"}.` }, 409);
  await env.DB.prepare(`UPDATE crm_contacts SET name = ?1, phone = ?2, phone_key = ?3, email = ?4, location = ?5, status = ?6, service = ?7, pinned = ?8, updated = ?9 WHERE id = ?10 AND COALESCE(partner_id,'') = ?11`)
    .bind(f.name, f.phone, phoneKey(f.phone) || null, f.email, f.location, f.status, f.service, f.pinned, nowIso(), c.id, p.id).run();
  if (f.status !== c.status) await addContactEvent(env, c.id, { type: "status", at: nowIso(), detail: `Status: ${STATUSES[c.status] || c.status || "–"} → ${STATUSES[f.status]}` });
  return json({ ok: true });
}
async function event(env, c, b) {
  const type = ["query", "call", "email", "whatsapp", "telegram", "meeting", "note"].includes(b.type) ? b.type : "note";
  const detail = str(b.detail, 8000);
  if (!detail) return json({ ok: false, error: "Write the note first." }, 400);
  const e = await addContactEvent(env, c.id, { type, channel: type === "note" ? null : str(b.channel, 40) || "Phone call", at: atOf(b.at), detail });
  return json({ ok: true, event: e });
}
async function eventDelete(env, c, b) {
  await env.DB.prepare(`DELETE FROM crm_events WHERE id = ?1 AND contact_id = ?2 AND COALESCE(partner_id,'') = ?3`).bind(str(b.eid, 60), c.id, pidOf(c.partner_id)).run();
  return json({ ok: true });
}
async function task(env, c, b) {
  const kind = TASK_KINDS.includes(b.kind) ? b.kind : "Other", title = str(b.title, 300), note = str(b.note, 2000) || null;
  const due = /^\d{4}-\d{2}-\d{2}$/.test(b.due || "") ? b.due : null;
  if (!due) return json({ ok: false, error: "Pick a deadline." }, 400);
  const now = nowIso(), id = uid();
  await env.DB.prepare(`INSERT INTO crm_tasks (id, contact_id, kind, title, note, due, status, created, updated, partner_id) VALUES (?1,?2,?3,?4,?5,?6,'open',?7,?7,?8)`).bind(id, c.id, kind, title || null, note, due, now, pidOf(c.partner_id)).run();
  await addContactEvent(env, c.id, { type: "task", at: now, detail: `Task added: ${kind}${title ? ` – ${title}` : ""} · due ${due}` });
  return json({ ok: true, id });
}
async function taskChange(env, c, b, route) {
  const t = await env.DB.prepare(`SELECT * FROM crm_tasks WHERE id = ?1 AND contact_id = ?2`).bind(str(b.tid, 60), c.id).first();
  if (!t) return json({ ok: false, error: "Task not found." }, 404);
  const now = nowIso();
  if (route === "task-delete") { await env.DB.prepare(`DELETE FROM crm_tasks WHERE id = ?1`).bind(t.id).run(); return json({ ok: true }); }
  const done = b.done !== false;
  await env.DB.prepare(`UPDATE crm_tasks SET status = ?1, done_at = ?2, updated = ?3 WHERE id = ?4`).bind(done ? "done" : "open", done ? now : null, now, t.id).run();
  return json({ ok: true });
}
async function placeCall(env, p, b) {
  let link = null;
  const lid = str(b.link, 80);
  if (lid) link = await env.DB.prepare(`SELECT * FROM cc_links WHERE id = ?1 AND COALESCE(partner_id,'') = ?2`).bind(lid, p.id).first();
  if (!link) {
    const c = await own(env, p.id, str(b.id, 60));
    if (c) link = await ensureChatLink(env, c);
  }
  if (!link) return json({ ok: false, error: "That chat wasn't found." }, 404);
  return deskCall(env, link, "admin", { action: b.action, sdp: b.sdp, id: b.call || b.cid || "" });
}
async function chatLink(env, c) {
  const link = await ensureChatLink(env, c);
  return json({ ok: true, chat: { id: link.id, state: link.state, link: chatLinkUrl(env, link.token) } });
}
async function send(env, c, b) {
  const text = str(b.body, 4000);
  if (!text) return json({ ok: false, error: "Type a message first." }, 400);
  const link = await ensureChatLink(env, c);
  const out = await deskSend(env, link, "admin", text);
  if (out.error) return json({ ok: false, error: out.error }, 400);
  return json({ ok: true, ...out });
}
async function phoneRequest(env, p, b) {
  const area = str(b.area_code, 3), fwd = e164ish(b.forward_to);
  if (!/^[2-9]\d{2}$/.test(area)) return json({ ok: false, error: "Enter a 3-digit Canadian area code." }, 400);
  if (!fwd) return json({ ok: false, error: "Enter the mobile or office number calls should forward to." }, 400);
  const active = await env.DB.prepare(`SELECT id FROM partner_phone_numbers WHERE partner_id = ?1 AND status = 'active' LIMIT 1`).bind(p.id).first();
  if (active) return json({ ok: false, error: "You already have an active number. Update its forwarding number instead." }, 409);
  const open = await env.DB.prepare(`SELECT id FROM partner_number_requests WHERE partner_id = ?1 AND status = 'open' LIMIT 1`).bind(p.id).first();
  if (open) return json({ ok: false, error: "You already have a number request waiting for WorkerPool." }, 409);
  const id = uid(), now = nowIso();
  await env.DB.prepare(`INSERT INTO partner_number_requests (id, partner_id, area_code, forward_to, note, status, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,'open',?6,?6)`)
    .bind(id, p.id, area, fwd, str(b.note, 500) || null, now).run();
  return json({ ok: true, id });
}
async function phoneSave(env, p, b) {
  const row = await env.DB.prepare(`SELECT * FROM partner_phone_numbers WHERE partner_id = ?1 AND status = 'active' ORDER BY updated_at DESC LIMIT 1`).bind(p.id).first();
  if (!row) return json({ ok: false, error: "You don't have an active number yet." }, 404);
  const fwd = e164ish(b.forward_to);
  if (!fwd) return json({ ok: false, error: "Enter the number calls should ring." }, 400);
  await env.DB.prepare(`UPDATE partner_phone_numbers SET forward_to = ?1, greeting_text = ?2, updated_at = ?3 WHERE id = ?4 AND partner_id = ?5`)
    .bind(fwd, str(b.greeting_text, 500) || row.greeting_text, nowIso(), row.id, p.id).run();
  return json({ ok: true });
}
