/* Option B: real Canadian number bridge. Nothing here orders or pays for a number.
   Paste the webhook URLs into Telnyx (TeXML) or Twilio after an RCIC has paid and a number is assigned.
   Inbound voice is forwarded to the firm's forward_to number. Inbound SMS is written to that firm's CRM.
   Webhook token is optional: when webhook_secret is set, ?token= or x-telephony-token must match. */
import { json, readJson, str, randomToken } from "../../_lib.js";
import { ensurePartners } from "../../_partners.js";
import { ensureCrmBridge, phoneKey, logTouch, hooksFor, pidOf } from "../../_crm_bridge.js";

const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
const xml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
const twiml = (inner) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, { headers: { "content-type": "text/xml; charset=utf-8" } });
const e164 = (p) => {
  const d = String(p || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.startsWith("1")) return "+" + d;
  if (d.length >= 10 && d.length <= 15) return "+" + d;
  return "";
};
const safeUrl = (u) => { const s = String(u || "").trim(); return /^https?:\/\/[^\s<>"]+$/i.test(s) ? s.slice(0, 500) : ""; };

async function readBody(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  const raw = await request.text();
  if (type.includes("application/json")) { try { return JSON.parse(raw || "{}"); } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(raw));
}
function tokenOk(request, secret) {
  if (!secret) return true;
  const url = new URL(request.url);
  const q = url.searchParams.get("token") || "";
  const h = request.headers.get("x-telephony-token") || "";
  return same(q, secret) || same(h, secret);
}
async function numberFor(env, to) {
  const k = phoneKey(to);
  if (!k) return null;
  return env.DB.prepare(`SELECT * FROM partner_phone_numbers WHERE phone_key = ?1 AND status = 'active' ORDER BY updated_at DESC LIMIT 1`).bind(k).first();
}
async function patchEvent(env, ref, detail, meta) {
  const cur = await env.DB.prepare(`SELECT meta FROM crm_events WHERE ref = ?1`).bind(ref).first();
  let prev = {}; try { prev = cur && cur.meta ? JSON.parse(cur.meta) : {}; } catch {}
  const next = { ...prev, ...meta };
  if (!meta.recording_url && prev.recording_url) next.recording_url = prev.recording_url;
  if (!meta.duration && prev.duration) next.duration = prev.duration;
  await env.DB.prepare(`UPDATE crm_events SET detail = ?1, meta = ?2 WHERE ref = ?3`).bind(callDetail(next), JSON.stringify(next), ref).run();
}
function callDetail(meta) {
  const bits = [`${meta.provider === "twilio" ? "Twilio" : "Telnyx"} call · ${meta.direction || "inbound"}`, meta.from ? `from ${meta.from}` : "", meta.status || "", meta.duration ? `${meta.duration}s` : "", meta.recording_url ? `recording ${meta.recording_url}` : ""];
  return bits.filter(Boolean).join(" · ");
}

async function logVoice(env, row, { from, to, sid, provider, status, duration, recording }) {
  const ref = `tel:voice:${provider}:${sid}`;
  const meta = { provider, direction: "inbound", from, to, call_id: sid, status: status || "ringing", duration: duration || 0, recording_url: safeUrl(recording), number_id: row.id };
  const detail = callDetail(meta);
  const contact = await logTouch(env, { partner_id: row.partner_id || "", name: "", phone: from, source: "Phone", type: "call", channel: provider, ref, detail, meta });
  await patchEvent(env, ref, detail, meta);
  return contact;
}
async function logSms(env, row, { from, to, sid, provider, text }) {
  const ref = `sms:${provider}:${sid}`;
  const body = String(text || "").slice(0, 2000);
  await logTouch(env, { partner_id: row.partner_id || "", phone: from, source: "SMS", type: "query", channel: "sms", ref, detail: body || "(empty text)", meta: { provider, direction: "inbound", from, to, sms_id: sid, number_id: row.id } });
}

function dialXml(row, request, provider) {
  const to = e164(row.phone_number), fwd = e164(row.forward_to);
  const greet = [row.greeting_text || "Thank you for calling. Please hold while we connect you.", row.record_calls ? "This call may be recorded." : ""].filter(Boolean).join(" ");
  if (!fwd) return twiml(`<Say>${xml(greet)} This number is not set up to forward calls yet.</Say><Hangup/>`);
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const statusPath = provider === "twilio" ? "twilio/status" : "telnyx/texml";
  const status = `${url.origin}/api/telephony/${statusPath}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
  const rec = row.record_calls ? ` record="record-from-answer-dual" recordingStatusCallback="${xml(status)}" recordingStatusCallbackMethod="POST"` : "";
  return twiml(`<Say>${xml(greet)}</Say><Dial callerId="${xml(to)}" timeout="25" action="${xml(status)}" method="POST"${rec}><Number>${xml(fwd)}</Number></Dial>`);
}

async function onVoice(env, request, provider) {
  const b = await readBody(request);
  const from = b.From || b.from || "", to = b.To || b.to || "", sid = b.CallSid || b.CallSid || b.call_sid || uid();
  const row = await numberFor(env, to);
  if (!row) return twiml(`<Say>This number is not in service.</Say><Hangup/>`);
  if (!tokenOk(request, row.webhook_secret)) return new Response("Forbidden", { status: 403 });
  if (b.DialCallStatus) return onStatus(env, request, provider, b, row);
  await logVoice(env, row, { from, to: row.phone_number, sid, provider, status: b.CallStatus || "ringing" });
  return dialXml(row, request, provider);
}
async function onStatus(env, request, provider, preset, presetRow) {
  const b = preset || await readBody(request);
  const to = b.To || b.to || "", from = b.From || b.from || "";
  const sid = b.CallSid || b.call_sid || "";
  const row = presetRow || await numberFor(env, to);
  if (!row) return twiml("");
  if (!tokenOk(request, row.webhook_secret)) return new Response("Forbidden", { status: 403 });
  if (!sid) return twiml("");
  const duration = parseInt(b.DialCallDuration || b.CallDuration || b.RecordingDuration || "0") || 0;
  const recording = b.RecordingUrl || b.recording_url || "";
  const status = b.DialCallStatus || b.RecordingStatus || b.CallStatus || "completed";
  await logVoice(env, row, { from, to: row.phone_number, sid, provider, status, duration, recording });
  return twiml("");
}
async function onSms(env, request, provider) {
  const b = await readBody(request);
  const from = b.From || b.from || "", to = b.To || b.to || "", sid = b.MessageSid || b.SmsSid || b.message_id || uid();
  const text = b.Body || b.body || b.text || "";
  const row = await numberFor(env, to);
  if (!row) return provider === "twilio" ? twiml("") : json({ ok: true });
  if (!tokenOk(request, row.webhook_secret)) return new Response("Forbidden", { status: 403 });
  await logSms(env, row, { from, to: row.phone_number, sid, provider, text });
  return provider === "twilio" ? twiml("") : json({ ok: true });
}

function telnyxPhone(v) {
  if (!v) return "";
  if (typeof v === "string") return v;
  return v.phone_number || v.phone || "";
}
async function onTelnyxJson(env, request, kind) {
  const b = await readBody(request);
  const data = b.data || b;
  const ev = data.event_type || b.event_type || "";
  const p = data.payload || data;
  const to = telnyxPhone(Array.isArray(p.to) ? p.to[0] : p.to) || p.to || "";
  const from = telnyxPhone(p.from) || p.from || "";
  const row = await numberFor(env, to);
  if (!row) return json({ ok: true, ignored: true });
  if (!tokenOk(request, row.webhook_secret)) return json({ ok: false, error: "Forbidden" }, 403);
  if (kind === "sms" || /message\.received/i.test(ev)) {
    const sid = p.id || data.id || uid();
    await logSms(env, row, { from, to: row.phone_number, sid, provider: "telnyx", text: p.text || p.body || "" });
    return json({ ok: true });
  }
  const sid = p.call_session_id || p.call_control_id || p.call_leg_id || uid();
  if (/call\.initiated/i.test(ev) || !ev) await logVoice(env, row, { from, to: row.phone_number, sid, provider: "telnyx", status: "ringing" });
  if (/call\.hangup|call\.recording/i.test(ev)) {
    const duration = parseInt(p.duration_secs || p.duration || "0") || 0;
    const recording = (p.recording_urls && (p.recording_urls.mp3 || p.recording_urls.wav)) || p.recording_url || "";
    await logVoice(env, row, { from, to: row.phone_number, sid, provider: "telnyx", status: p.hangup_cause || "completed", duration, recording });
  }
  // TeXML is the $0 forwarding path. Call Control transfer runs only when TELNYX_API_KEY is already set; this does not buy a number.
  if (/call\.initiated/i.test(ev) && p.call_control_id && env.TELNYX_API_KEY && e164(row.forward_to) && String(p.direction || "incoming") !== "outgoing") {
    try {
      await fetch(`https://api.telnyx.com/v2/calls/${encodeURIComponent(p.call_control_id)}/actions/transfer`, {
        method: "POST", headers: { Authorization: `Bearer ${env.TELNYX_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ to: e164(row.forward_to) }),
      });
    } catch (e) { console.error("telnyx transfer", e); }
  }
  return json({ ok: true });
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await ensurePartners(env);
  await ensureCrmBridge(env);
  const route = (params.path || []).join("/"), m = request.method;
  try {
    if (route.startsWith("admin")) return await admin(request, env, route.slice(6).replace(/^\//, ""), m);
    if (m !== "POST") return json({ ok: false, error: "POST a provider webhook here." }, 405);
    if (route === "twilio/voice") return await onVoice(env, request, "twilio");
    if (route === "twilio/status") return await onStatus(env, request, "twilio");
    if (route === "twilio/sms") return await onSms(env, request, "twilio");
    if (route === "telnyx/texml") return await onVoice(env, request, "telnyx");
    if (route === "telnyx/voice") return await onTelnyxJson(env, request, "voice");
    if (route === "telnyx/sms") return await onTelnyxJson(env, request, "sms");
    return json({ ok: false, error: "Not found." }, 404);
  } catch (e) {
    console.error("telephony", route, e);
    return json({ ok: false, error: "Something went wrong." }, 500);
  }
}

async function admin(request, env, route, m) {
  if (!isAdmin(request, env)) return json({ ok: false, error: "Wrong admin key." }, 401);
  if ((route === "list" || route === "") && m === "GET") {
    const numbers = (await env.DB.prepare(`SELECT * FROM partner_phone_numbers ORDER BY created_at DESC LIMIT 500`).all()).results.map((n) => ({ ...n, hooks: hooksFor(env, n) }));
    const requests = (await env.DB.prepare(`SELECT r.*, p.firm, p.email, p.contact FROM partner_number_requests r LEFT JOIN partners p ON p.id = r.partner_id ORDER BY r.created_at DESC LIMIT 500`).all()).results;
    const firms = (await env.DB.prepare(`SELECT id, firm, contact, email, phone, status FROM partners ORDER BY firm LIMIT 500`).all()).results;
    return json({ ok: true, numbers, requests, firms });
  }
  if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const b = await readJson(request, 8000) || {};
  if (route === "save") return await saveNumber(env, b);
  if (route === "request-close") {
    await env.DB.prepare(`UPDATE partner_number_requests SET status = 'closed', updated_at = ?1 WHERE id = ?2`).bind(nowIso(), str(b.id, 60)).run();
    return json({ ok: true });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

async function saveNumber(env, b) {
  const provider = b.provider === "twilio" ? "twilio" : b.provider === "telnyx" ? "telnyx" : "";
  if (!provider) return json({ ok: false, error: "Choose Telnyx or Twilio." }, 400);
  const phone = e164(b.phone_number);
  if (!phone) return json({ ok: false, error: "Enter the Canadian number in international form, for example +14035551212." }, 400);
  const fwd = b.forward_to ? e164(b.forward_to) : "";
  if (b.forward_to && !fwd) return json({ ok: false, error: "The forwarding number doesn't look right." }, 400);
  const status = ["pending", "active", "disabled"].includes(b.status) ? b.status : "pending";
  const pid = pidOf(b.partner_id);
  if (pid) {
    const p = await env.DB.prepare(`SELECT id FROM partners WHERE id = ?1`).bind(pid).first();
    if (!p) return json({ ok: false, error: "That firm wasn't found. Leave the firm blank for the WorkerPool admin line." }, 404);
  }
  const now = nowIso(), greet = str(b.greeting_text, 500) || null, rec = b.record_calls ? 1 : 0;
  let secret = str(b.webhook_secret, 80) || "";
  const id = str(b.id, 60);
  if (id) {
    const cur = await env.DB.prepare(`SELECT * FROM partner_phone_numbers WHERE id = ?1`).bind(id).first();
    if (!cur) return json({ ok: false, error: "That number wasn't found." }, 404);
    if (!secret) secret = cur.webhook_secret || randomToken().slice(0, 24);
    const clash = await env.DB.prepare(`SELECT id FROM partner_phone_numbers WHERE phone_number = ?1 AND id != ?2`).bind(phone, id).first();
    if (clash) return json({ ok: false, error: "That number is already assigned." }, 409);
    await env.DB.prepare(`UPDATE partner_phone_numbers SET partner_id = ?1, provider = ?2, phone_number = ?3, phone_key = ?4, forward_to = ?5, greeting_text = ?6, record_calls = ?7, webhook_secret = ?8, status = ?9, updated_at = ?10 WHERE id = ?11`)
      .bind(pid, provider, phone, phoneKey(phone), fwd || null, greet, rec, secret, status, now, id).run();
    if (b.request_id) await env.DB.prepare(`UPDATE partner_number_requests SET status = 'assigned', number_id = ?1, updated_at = ?2 WHERE id = ?3`).bind(id, now, str(b.request_id, 60)).run();
    const row = await env.DB.prepare(`SELECT * FROM partner_phone_numbers WHERE id = ?1`).bind(id).first();
    return json({ ok: true, number: { ...row, hooks: hooksFor(env, row) } });
  }
  secret = secret || randomToken().slice(0, 24);
  const clash = await env.DB.prepare(`SELECT id FROM partner_phone_numbers WHERE phone_number = ?1`).bind(phone).first();
  if (clash) return json({ ok: false, error: "That number is already assigned." }, 409);
  const nid = uid();
  await env.DB.prepare(`INSERT INTO partner_phone_numbers (id, partner_id, provider, phone_number, phone_key, forward_to, greeting_text, record_calls, webhook_secret, status, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11)`)
    .bind(nid, pid, provider, phone, phoneKey(phone), fwd || null, greet, rec, secret, status, now).run();
  if (b.request_id) await env.DB.prepare(`UPDATE partner_number_requests SET status = 'assigned', number_id = ?1, updated_at = ?2 WHERE id = ?3`).bind(nid, now, str(b.request_id, 60)).run();
  const row = await env.DB.prepare(`SELECT * FROM partner_phone_numbers WHERE id = ?1`).bind(nid).first();
  return json({ ok: true, number: { ...row, hooks: hooksFor(env, row) } });
}
