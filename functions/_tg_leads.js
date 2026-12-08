/* Lead Desk from Telegram (admin → Phone alerts must be connected).
   Alerts: a lead manager punches a lead, edits it, comments, returns a lead you sent back, or adds a file (the CV);
   a manager signs up. Each lead alert is a lead card.
   /leads [ref, name, phone, manager] → find leads; tap one for its card.
   A lead card has status buttons. Replying to it:
     plain text            → internal note (only admin sees it)
     comment: …            → comment the manager sees (and is emailed)
     sendback: …           → send the lead back to the manager with what to do
     status: in process | optional note for the manager
     fee: 1500             → service fee agreed with the client
     paid: 500 e-transfer 2026-12-08 | note → payment received from the client
     rcic: Name, R712345   · rcic: none
   Every change goes through the Lead Desk API (functions/api/leads), so rules, timeline and manager emails are the same. */
import { LEAD_STATUS, PAY_METHODS, leadRef } from "./_leads.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const money = (c) => c == null ? "–" : "$" + (c / 100).toLocaleString("en-CA", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmt = (t) => t ? new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Edmonton", month: "short", day: "numeric" }) : "–";

async function leads(env, route, body) {
  const { onRequest } = await import("./api/leads/[[path]].js");
  const req = new Request(`${site(env)}/api/leads/admin/${route}`, { method: body ? "POST" : "GET", headers: { "x-admin-key": env.ADMIN_KEY || "", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const r = await onRequest({ request: req, env, params: { path: ["admin", ...route.split("?")[0].split("/")] } });
  return r.json();
}
export function leadStatusKey(v) {
  const n = norm(v); if (!n) return "";
  for (const [k, l] of Object.entries(LEAD_STATUS)) if (n === norm(k) || n === norm(l)) return k;
  for (const [k, l] of Object.entries(LEAD_STATUS)) if (norm(l).includes(n) || norm(k).includes(n)) return k;
  return "";
}

export async function leadCard(env, id) {
  // Read-only (the admin "item" route would mark the lead as seen, clearing its New badge in admin).
  const l0 = await env.DB.prepare(`SELECT l.*, m.name AS manager_name, m.company AS manager_company FROM leads l LEFT JOIN lead_managers m ON m.id = l.manager_id WHERE l.id = ?1`).bind(String(id)).first();
  if (!l0) return null;
  const l = { ...l0, ref: leadRef(l0.num), status_label: LEAD_STATUS[l0.status] || l0.status };
  const j = { events: (await env.DB.prepare(`SELECT who, kind, text, priv, created FROM lead_events WHERE lead_id = ?1 ORDER BY id`).bind(l.id).all()).results,
    files: (await env.DB.prepare(`SELECT kind FROM lead_files WHERE lead_id = ?1`).bind(l.id).all()).results };
  const ev = j.events.filter((e) => e.kind !== "status");
  const last = ev[ev.length - 1];
  const files = j.files || [];
  const lines = [
    `📇 ${l.ref} · ${l.client_name} — ${l.status_label}`,
    `🧾 ${l.service}${l.location ? ` · 📍 ${l.location}` : ""}`,
    [l.phone && `📞 ${l.phone}`, l.whatsapp && `WhatsApp ${l.whatsapp}`, l.email && `✉️ ${l.email}`].filter(Boolean).join(" · "),
    `From: ${l.manager_name || "–"}${l.manager_company ? ` (${l.manager_company})` : ""}`,
    `Fee ${money(l.fee_cents)} · paid ${money(l.paid_cents || 0)} · RCIC ${l.rcic_attached ? (l.rcic_name || "attached") : "not attached"}`,
    l.action_needed ? `⏳ Sent back to the manager ${fmt(l.action_at)}: ${String(l.action_msg || "").slice(0, 200)}` : "",
    files.length ? `📎 ${files.length} file${files.length === 1 ? "" : "s"} (${files.map((f) => f.kind === "cv" ? "CV" : "file").join(", ")})` : "",
    last ? `Last: ${fmt(last.created)} ${last.who === "manager" ? "manager" : "you"}${last.priv ? " (internal)" : ""}: “${String(last.text || "").slice(0, 220)}”` : "",
    "",
    `🔗 ${site(env)}/admin/#leads=${l.id}`,
    "↩️ Reply: note (internal) · comment: · sendback: · status: · fee: · paid: · rcic:",
  ].filter((x, i) => x !== "" || i === 8);
  const keys = Object.keys(LEAD_STATUS), rows = [];
  for (let i = 0; i < keys.length; i += 3) rows.push(keys.slice(i, i + 3).map((k) => ({ text: (k === l.status ? "● " : "") + LEAD_STATUS[k], callback_data: `ls:${l.id}:${k}` })));
  return { text: lines.join("\n"), reply_markup: { inline_keyboard: rows }, lead: l, files };
}
export async function showLead(env, id, io, head) {
  const c = await leadCard(env, id);
  if (!c) { await io.say("That lead wasn't found."); return false; }
  const mid = await io.say((head ? head + "\n\n" : "") + c.text, { reply_markup: c.reply_markup });
  await io.map(mid, "lead", id);
  return c;
}
export async function onLeadFind(env, q, io) {
  q = String(q || "").trim();
  const j = await leads(env, "list");
  if (!j.ok) { await io.say("Couldn't read the Lead Desk: " + j.error); return; }
  const n = norm(q), digits = q.replace(/\D/g, "");
  let hits = !q ? j.rows.filter((l) => !l.admin_seen || l.action_needed || (l.admin_seen && l.mgr_at > l.admin_seen) || !["completed", "closed"].includes(l.status))
    : j.rows.filter((l) => norm([l.ref, l.client_name, l.email, l.whatsapp, l.service, l.location, l.manager_name, l.manager_company].join(" ")).includes(n)
      || (digits.length >= 4 && [l.phone, l.whatsapp].some((p) => String(p || "").replace(/\D/g, "").includes(digits))) || String(l.num) === digits);
  hits = hits.slice(0, 10);
  if (!hits.length) { await io.say(q ? `No lead matches "${q}".` : "No open leads."); return; }
  if (hits.length === 1) return showLead(env, hits[0].id, io);
  await io.say(`${q ? `Leads matching "${q}"` : "Open leads"}${hits.length === 10 ? " (first 10)" : ""}. Tap one:`, { reply_markup: { inline_keyboard: hits.map((l) => [{ text: `${l.ref} ${l.client_name} · ${l.status_label}${l.manager_name ? " · " + l.manager_name : ""}`.slice(0, 60), callback_data: `lc:${l.id}` }]) } });
}
export async function onLeadReply(env, id, text, io, replyTo) {
  const m = text.match(/^\s*([a-z]+)\s*:\s*([\s\S]*)$/i), k = m ? m[1].toLowerCase() : "", v = m ? m[2].trim() : text.trim();
  let r, done;
  if (k === "status") {
    const [st, note] = v.split("|").map((x) => x.trim()), s = leadStatusKey(st);
    if (!s) { await io.say(`Status "${st}" not recognised. Use the buttons on the card.`, replyTo); return; }
    r = await leads(env, "status", { id, status: s, note: note || "" }); done = `Status → ${LEAD_STATUS[s]} (manager emailed)`;
  } else if (k === "comment") { r = await leads(env, "comment", { id, text: v, notify: true }); done = "Comment added; the manager sees it and was emailed"; }
  else if (k === "sendback" || k === "send") { r = await leads(env, "sendback", { id, message: v }); done = `Sent back to the manager${r && r.emailed ? " (emailed)" : ""}`; }
  else if (k === "fee") { r = await leads(env, "fee", { id, fee: v.replace(/[^\d.,]/g, "") }); done = `Fee → ${v}`; }
  else if (k === "paid" || k === "payment") {
    const [main, note] = v.split("|").map((x) => x.trim());
    const amount = (main.match(/\d[\d,]*(\.\d+)?/) || [""])[0], date = (main.match(/\d{4}-\d{2}-\d{2}/) || [""])[0];
    const nm = norm(main.replace(amount, "").replace(date, ""));
    const method = PAY_METHODS.find((p) => nm && (norm(p).includes(nm) || nm.split(" ").some((w) => w.length > 2 && norm(p).includes(w)))) || "Other";
    r = await leads(env, "payment", { id, amount, date, method, note: note || "" }); done = `Payment ${amount ? "$" + amount : ""} by ${method} recorded`;
  } else if (k === "rcic") {
    if (/^(none|no|remove|detach)$/i.test(v)) { r = await leads(env, "rcic", { id, attached: false }); done = "RCIC detached"; }
    else { const [name, lic] = v.split(",").map((x) => x.trim()); r = await leads(env, "rcic", { id, attached: true, name, licence: lic || "" }); done = `RCIC attached: ${name}`; }
  } else { r = await leads(env, "comment", { id, text: k === "note" ? v : text.trim(), internal: true }); done = "Internal note added (manager doesn't see it)"; }
  if (!r || !r.ok) { await io.say(`⚠️ Not saved: ${(r && r.error) || "error"}`, replyTo); return; }
  await io.say(`✓ ${done}`, replyTo);
  await showLead(env, id, io);
}
export async function onLeadButton(env, data, cb, io) {
  const [t, id, s] = String(data || "").split(":");
  if (t === "lc") { await io.answer(cb.id, ""); return showLead(env, id, io); }
  if (t === "ls" && LEAD_STATUS[s]) {
    const r = await leads(env, "status", { id, status: s });
    if (!r.ok) { await io.answer(cb.id, r.error || "Couldn't change the status."); return; }
    await io.answer(cb.id, `Status → ${LEAD_STATUS[s]} (manager emailed)`);
    const c = await leadCard(env, id);
    if (c && cb.message) await io.edit(cb.message.message_id, c.text, { reply_markup: c.reply_markup });
    return;
  }
  await io.answer(cb.id, "");
}
