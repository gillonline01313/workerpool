/* CRM from Telegram (admin → Phone alerts must be connected).
   /new  → the bot sends a form to copy; paste it back filled in ("Field: value" lines) and the query is punched into
           admin → CRM (same rules as admin: matched to an existing person by phone, WhatsApp, Telegram or email).
   /find → search contacts by name, phone, email, WhatsApp or Telegram; tap one to see its card.
   A contact card has status buttons. Replying to a card adds to that contact: a plain note, or a line starting with
   call:, whatsapp:, telegram:, email:, meeting:, query:, status:, service:, task:, retained:.
   Every change goes through the CRM API itself (functions/api/crm), so validation and history are identical. */
import { STATUSES, CHANNELS, SERVICES, TASK_KINDS } from "./api/crm/[[path]].js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function crm(env, route, body) {
  const { onRequest } = await import("./api/crm/[[path]].js");
  const path = route.split("?")[0];
  const req = new Request(`${site(env)}/api/crm/${route}`, { method: body ? "POST" : "GET", headers: { "x-admin-key": env.ADMIN_KEY || "", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const r = await onRequest({ request: req, env, params: { path: path.split("/") } });
  return r.json();
}

/* ---------- the paste-in form ---------- */
export const NEW_FORM = `/new
Name:
Phone:
WhatsApp:
Telegram:
Email:
Location:
Service:
Channel:
Referred by:
Query:
Status:
Task:
Note:`;
const FIELDS = { name: "name", phone: "phone", mobile: "phone", whatsapp: "whatsapp", wa: "whatsapp", telegram: "telegram", tg: "telegram", email: "email", "e mail": "email",
  location: "location", city: "location", service: "service", "service type": "service", channel: "channel", source: "channel", "referred by": "referred_by", referral: "referred_by", ref: "referred_by",
  query: "detail", details: "detail", detail: "detail", asked: "detail", question: "detail", status: "status", task: "task", note: "note", notes: "note", date: "at", when: "at" };

// "Field: value" lines; a line without a known field continues the previous field (for long queries).
export function parseForm(text) {
  const out = {}; let last = null;
  for (const raw of String(text || "").replace(/^\/new(@\w+)?/i, "").split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Za-z][A-Za-z \-]{0,20}?)\s*[:=\-–]\s*(.*)$/);
    const key = m && FIELDS[norm(m[1])];
    if (key) { last = key; const v = m[2].trim(); if (v && !/^(-|n\/?a|none|same as above)$/i.test(v)) out[key] = out[key] ? out[key] + "\n" + v : v; else if (/^same/i.test(v)) out[key] = "same"; }
    else if (last && raw.trim()) out[last] = (out[last] ? out[last] + "\n" : "") + raw.trim();
  }
  if (out.whatsapp && /^same/i.test(out.whatsapp)) out.whatsapp = out.phone || "";
  return out;
}
const pick = (v, list) => { const n = norm(v); if (!n) return ""; return list.find((x) => norm(x) === n) || list.find((x) => norm(x).startsWith(n)) || list.find((x) => norm(x).includes(n)) || list.find((x) => n.includes(norm(x).split(" ")[0])) || ""; };
export function statusKey(v) {
  const n = norm(v); if (!n) return "";
  for (const [k, l] of Object.entries(STATUSES)) if (n === norm(k) || n === norm(l)) return k;
  for (const [k, l] of Object.entries(STATUSES)) if (norm(l).includes(n) || norm(k).includes(n)) return k;
  return "";
}
// "Call back 2026-12-10 | note", "Follow up tomorrow", "File review in 3 days"
function parseTask(v, tzToday) {
  let s = String(v || "").trim(), note = "";
  if (s.includes("|")) { [s, note] = s.split("|").map((x) => x.trim()); }
  let due = "", m;
  const day = (n) => { const d = new Date(tzToday + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  if ((m = s.match(/(\d{4}-\d{2}-\d{2})/))) { due = m[1]; s = s.replace(m[1], ""); }
  else if (/\btoday\b/i.test(s)) { due = day(0); s = s.replace(/\btoday\b/i, ""); }
  else if (/\btomorrow\b/i.test(s)) { due = day(1); s = s.replace(/\btomorrow\b/i, ""); }
  else if ((m = s.match(/\bin (\d{1,3}) days?\b/i))) { due = day(+m[1]); s = s.replace(m[0], ""); }
  else if ((m = s.match(/\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})\b/))) { due = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; s = s.replace(m[0], ""); }   // 10/12/2026 = 10 Dec
  s = s.replace(/\s{2,}/g, " ").replace(/[\s,–-]+$/, "").trim();
  const kind = pick(s, TASK_KINDS) || "Other";
  return { kind, title: norm(s) === norm(kind) ? "" : s, due, note };
}
const edmToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/* ---------- contact card ---------- */
const fmt = (t) => t ? new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Edmonton", month: "short", day: "numeric", year: "numeric" }) : "–";
export async function card(env, id) {
  const j = await crm(env, "item?id=" + encodeURIComponent(id));
  if (!j.ok) return null;
  const c = j.contact, open = (j.tasks || []).filter((t) => t.status === "open");
  const lastTalk = (j.events || []).find((e) => ["query", "call", "email", "whatsapp", "telegram", "meeting"].includes(e.type));
  const reach = [c.phone && `📞 ${c.phone}`, c.whatsapp && `WhatsApp ${c.whatsapp}`, c.telegram && `Telegram ${c.telegram}`, c.email && `✉️ ${c.email}`].filter(Boolean).join(" · ");
  const lines = [
    `👤 ${c.name || "(no name)"} — ${STATUSES[c.status] || c.status}`,
    reach,
    [c.location && `📍 ${c.location}`, c.service && `🧾 ${c.service}`, c.referred_by && `Referred by ${c.referred_by}`].filter(Boolean).join(" · "),
    c.retained_at ? `✅ Retained ${fmt(c.retained_at)}${c.fee ? ` · fee ${c.fee}` : ""}` : "",
    c.rcic_name || c.rcic_firm ? `RCIC: ${[c.rcic_name, c.rcic_firm].filter(Boolean).join(" – ")}` : "",
    `Last contact: ${fmt(c.last_at)}${lastTalk && lastTalk.detail ? `\n“${String(lastTalk.detail).slice(0, 300)}${String(lastTalk.detail).length > 300 ? "…" : ""}”` : ""}`,
    open.length ? `📋 Open tasks: ${open.map((t) => `${t.kind}${t.title && t.title !== t.kind ? ` – ${t.title}` : ""} (due ${t.due})`).join("; ")}` : "",
    c.pinned ? `📌 ${String(c.pinned).slice(0, 300)}` : "",
    "",
    `🔗 ${site(env)}/admin/#crm=${c.id}`,
    `↩️ Reply to this card to add a note, or start with call: · whatsapp: · email: · status: · service: · task: · retained:`,
  ].filter((x, i) => x !== "" || i === 8);
  const keys = Object.keys(STATUSES), rows = [];
  for (let i = 0; i < keys.length; i += 3) rows.push(keys.slice(i, i + 3).map((k) => ({ text: (k === c.status ? "● " : "") + STATUSES[k], callback_data: `s:${c.id}:${k}` })));
  rows.push([{ text: "📝 Send intake form", callback_data: `fp:${c.id}` }]);
  return { text: lines.join("\n"), reply_markup: { inline_keyboard: rows }, contact: c };
}

/* ---------- commands (called from the Telegram webhook) ---------- */
// io: { say(text, extra) → message id, map(tgId, kind, ref), edit(messageId, text, extra), answer(callbackId, text) }
export async function onNew(env, text, io) {
  const f = parseForm(text);
  if (!Object.keys(f).length) {
    await io.say("Copy the form below, fill in what you have (leave the rest blank) and send it back. Query and one way to reach them (phone, WhatsApp, Telegram or email) are needed.\n\nStatus: New query, Following up, Retained, File in progress, Application submitted, Completed, Not proceeding, Cancelled, Refunded\nTask: e.g. Call back tomorrow · File review 2026-12-15 | bring passport");
    await io.say(NEW_FORM);
    return;
  }
  const service = f.service ? pick(f.service, SERVICES) || f.service.slice(0, 120) : "";
  const channel = f.channel ? pick(f.channel, CHANNELS) || "Other" : "";
  const at = f.at && !isNaN(Date.parse(f.at)) ? new Date(f.at).toISOString() : "";
  const r = await crm(env, "capture", { name: f.name, phone: f.phone, whatsapp: f.whatsapp, telegram: f.telegram, email: f.email, location: f.location, service, channel, referred_by: f.referred_by, detail: f.detail || f.note, at });
  if (!r.ok) { await io.say(`⚠️ Not saved: ${r.error}\n\nFix it and send the form again.`); return; }
  const extra = [];
  if (f.status) { const k = statusKey(f.status); if (k && k !== "new") { const u = await crm(env, "update", { id: r.id, status: k }); extra.push(u.ok ? `Status → ${STATUSES[k]}` : `Status not changed: ${u.error}`); } else if (!k) extra.push(`Status "${f.status}" not recognised (kept as is).`); }
  if (f.task) { const t = parseTask(f.task, edmToday()); if (!t.due) extra.push(`Task not added: give it a date (2026-12-15, today, tomorrow or "in 3 days").`); else { const u = await crm(env, "task", { id: r.id, ...t }); extra.push(u.ok ? `Task added: ${t.title || t.kind}, due ${t.due}` : `Task not added: ${u.error}`); } }
  if (f.note && f.detail) { const u = await crm(env, "event", { id: r.id, type: "note", detail: f.note }); if (!u.ok) extra.push(`Note not added: ${u.error}`); }
  await io.say(`✅ ${r.created ? "New contact added to CRM" : "Added to the existing contact (matched by phone, WhatsApp, Telegram or email)"}${extra.length ? "\n" + extra.join("\n") : ""}`);
  await showCard(env, r.id, io);
}
export async function showCard(env, id, io) {
  const c = await card(env, id);
  if (!c) { await io.say("That contact wasn't found."); return; }
  const mid = await io.say(c.text, { reply_markup: c.reply_markup });
  await io.map(mid, "crm", id);
}
export async function onFind(env, q, io) {
  q = String(q || "").trim();
  if (!q) { await io.say("Send /find followed by a name, phone number, email, WhatsApp or Telegram, e.g. /find Punna or /find 780 555"); return; }
  const j = await crm(env, "list");
  if (!j.ok) { await io.say("Couldn't read the CRM: " + j.error); return; }
  const n = norm(q), digits = q.replace(/\D/g, "");
  const hits = j.rows.filter((c) => norm([c.name, c.email, c.telegram, c.whatsapp, c.location, c.referred_by].join(" ")).includes(n)
    || (digits.length >= 4 && [c.phone, c.whatsapp].some((p) => String(p || "").replace(/\D/g, "").includes(digits)))).slice(0, 10);
  if (!hits.length) { await io.say(`No contact matches "${q}". Send /new to add one.`); return; }
  if (hits.length === 1) return showCard(env, hits[0].id, io);
  await io.say(`${hits.length === 10 ? "First 10 matches" : `${hits.length} matches`} for "${q}". Tap one:`, { reply_markup: { inline_keyboard: hits.map((c) => [{ text: `${c.name || "(no name)"} · ${STATUSES[c.status] || c.status}${c.service ? " · " + c.service : ""}`.slice(0, 60), callback_data: `c:${c.id}` }]) } });
}
// A reply to a contact card.
const PREFIX = { call: ["call", "Phone call"], phone: ["call", "Phone call"], whatsapp: ["whatsapp", "WhatsApp"], wa: ["whatsapp", "WhatsApp"], telegram: ["telegram", "Telegram"], email: ["email", "Email"],
  meeting: ["meeting", "In person"], query: ["query", ""], note: ["note", ""] };
export async function onCardReply(env, id, text, io, replyTo) {
  const m = text.match(/^\s*([a-z]+)\s*:\s*([\s\S]*)$/i), k = m ? m[1].toLowerCase() : "", v = m ? m[2].trim() : text.trim();
  let r, done;
  if (k === "status") { const s = statusKey(v); if (!s) { await io.say(`Status "${v}" not recognised. Use the buttons on the card.`, replyTo); return; } r = await crm(env, "update", { id, status: s }); done = `Status → ${STATUSES[s]}`; }
  else if (k === "service") { const s = pick(v, SERVICES) || v; r = await crm(env, "update", { id, service: s }); done = `Service → ${s}`; }
  else if (k === "task") { const t = parseTask(v, edmToday()); if (!t.due) { await io.say(`Give the task a date: 2026-12-15, today, tomorrow or "in 3 days". E.g. task: Call back tomorrow | about passport`, replyTo); return; } r = await crm(env, "task", { id, ...t }); done = `Task added: ${t.title || t.kind}, due ${t.due}`; }
  else if (k === "retained" || k === "retain") { const fee = (v.match(/\$?\s?\d[\d,.]*/) || [""])[0].trim(); r = await crm(env, "retain", { id, fee, detail: v }); done = `Marked retained${fee ? ` · fee ${fee}` : ""}`; }
  else if (PREFIX[k]) { const [type, channel] = PREFIX[k]; if (!v) { await io.say("Write something after the colon.", replyTo); return; } r = await crm(env, "event", { id, type, channel, detail: v }); done = type === "note" ? "Note added" : `${channel || "Query"} logged`; }
  else { r = await crm(env, "event", { id, type: "note", detail: text.trim() }); done = "Note added"; }
  if (!r.ok) { await io.say(`⚠️ Not saved: ${r.error}`, replyTo); return; }
  await io.say(`✓ ${done}`, replyTo);
  await showCard(env, id, io);
}
export async function onButton(env, data, cb, io) {
  const [t, id, s] = String(data || "").split(":");
  if (t === "c") { await io.answer(cb.id, ""); return showCard(env, id, io); }
  if (t === "s" && STATUSES[s]) {
    const r = await crm(env, "update", { id, status: s });
    if (!r.ok) { await io.answer(cb.id, r.error || "Couldn't change the status."); return; }
    await io.answer(cb.id, `Status → ${STATUSES[s]}`);
    const c = await card(env, id);
    if (c && cb.message) await io.edit(cb.message.message_id, c.text, { reply_markup: c.reply_markup });
    return;
  }
  await io.answer(cb.id, "");
}
