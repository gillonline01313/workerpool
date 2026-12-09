/* Intake form links from Telegram (admin → Phone alerts must be connected).
   /form name or phone → pick the CRM contact (or "not in CRM" to use the typed name) → pick a form type → pick a form.
   A CRM card's "📝 Send intake form" button jumps straight to the form picker for that contact.
   The link is made by the same API admin uses (CRM → intake for a contact, which logs it on their history; or
   Intake forms → invite for someone not in the CRM), then shown with a Share button (forward on Telegram or WhatsApp)
   and, when the contact has a phone or WhatsApp number, a direct WhatsApp button. Nothing about the client is sent
   to Telegram beyond the name the admin already typed or picked.
   Buttons (callback_data, max 64 bytes): fp:<ref> form types · fg:<ref>:<group> forms in a group · ff:<ref>:<form>
   make the link. <ref> is a CRM contact id, n<id> for a name kept in tg_form_names (not in the CRM), or x for no name
   (plain /form: pick the form straight away and share the link with anyone). */
import { CATALOG, FORMS } from "../assets/intake-config.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function api(env, mod, route, body) {
  const { onRequest } = mod === "crm" ? await import("./api/crm/[[path]].js") : await import("./api/intake/[[path]].js");
  const path = route.split("?")[0];
  const req = new Request(`${site(env)}/api/${mod}/${route}`, { method: body ? "POST" : "GET",
    headers: { "x-admin-key": env.ADMIN_KEY || "", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const r = await onRequest({ request: req, env, params: { path: path.split("/") } });
  return r.json();
}

/* ---------- the form catalog (only forms that are ready) ---------- */
export function groups() {
  const out = [];
  for (const c of CATALOG) for (const g of c.groups) {
    const forms = g.forms.filter((f) => f.ready && FORMS[f.key]);
    if (forms.length) out.push({ id: `${c.key}.${g.key}`, label: c.key === "temporary" ? `Temporary · ${g.label}` : c.label.replace(/ applications$/, "") + (c.groups.length > 1 ? ` · ${g.label}` : ""), forms });
  }
  return out;
}

/* ---------- names typed for people who aren't in the CRM ---------- */
let tableReady = false;
async function names(env) {
  if (!tableReady) { await env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_form_names (id TEXT PRIMARY KEY, name TEXT, created TEXT)`).run(); tableReady = true; }
}
async function keepName(env, name) {
  await names(env);
  const id = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare(`DELETE FROM tg_form_names WHERE created < ?1`).bind(new Date(Date.now() - 30 * 864e5).toISOString()).run();
  await env.DB.prepare(`INSERT INTO tg_form_names (id, name, created) VALUES (?1, ?2, ?3)`).bind(id, name.slice(0, 120), new Date().toISOString()).run();
  return "n" + id;
}
// { name, contact } for a ref, or null
async function who(env, ref) {
  if (ref === "x") return { name: "", contact: null };
  if (/^n[0-9a-f]{12}$/.test(ref)) {
    await names(env);
    const r = await env.DB.prepare(`SELECT name FROM tg_form_names WHERE id = ?1`).bind(ref.slice(1)).first();
    return r ? { name: r.name, contact: null } : null;
  }
  const j = await api(env, "crm", "item?id=" + encodeURIComponent(ref));
  return j.ok ? { name: j.contact.name || "(no name)", contact: j.contact } : null;
}

/* ---------- screens ---------- */
const forWho = (name) => name ? `📝 Intake form for ${name}` : "📝 Intake form (no name)";
function typeScreen(ref, name) {
  return { text: `${forWho(name)}\nPick the type of application:`,
    reply_markup: { inline_keyboard: groups().map((g) => [{ text: `${g.label} (${g.forms.length})`, callback_data: `fg:${ref}:${g.id}` }]) } };
}
function formScreen(ref, name, gid) {
  const g = groups().find((x) => x.id === gid);
  if (!g) return typeScreen(ref, name);
  return { text: `${forWho(name)}\n${g.label} – pick the form:`,
    reply_markup: { inline_keyboard: [...g.forms.map((f) => [{ text: f.name.slice(0, 60), callback_data: `ff:${ref}:${f.key}` }]),
      [{ text: "⬅️ Back to types", callback_data: `fp:${ref}` }]] } };
}
// A North American number without the country code gets a 1; anything shorter than 10 digits can't be used.
export function waNumber(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10) d = "1" + d;
  return d.length >= 11 && d.length <= 15 ? d : "";
}
export function shareButtons(link, formName, name, phone) {
  const first = /^\(/.test(String(name || "").trim()) ? "" : String(name || "").trim().split(/\s+/)[0];
  const msg = `Hi${first ? " " + first : ""}, please fill in your ${formName} form and upload your documents using this secure link. Your answers save as you go, so you can come back to it any time before you submit.`;
  const rows = [[{ text: "📤 Share link", url: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(msg)}` }]];
  const wa = waNumber(phone);
  rows.push([{ text: wa ? "💬 WhatsApp to their number" : "💬 Send on WhatsApp", url: `https://wa.me/${wa}?text=${encodeURIComponent(msg + "\n\n" + link)}` }]);
  return { msg, rows };
}

/* ---------- commands and buttons (called from the Telegram webhook) ---------- */
// io: { say(text, extra) → message id, map(tgId, kind, ref), edit(messageId, text, extra), answer(callbackId, text) }
export async function onForm(env, q, io) {
  q = String(q || "").trim();
  if (!q) {   // no name: straight to the forms; the link can be shared with anyone
    const s = typeScreen("x", "");
    await io.say(`${s.text}\n\nTip: /form name or phone ties the link to that person (saved on their CRM history).`, { reply_markup: s.reply_markup });
    return;
  }
  const j = await api(env, "crm", "list");
  if (!j.ok) { await io.say("Couldn't read the CRM: " + j.error); return; }
  const n = norm(q), digits = q.replace(/\D/g, "");
  const hits = j.rows.filter((c) => norm([c.name, c.email, c.telegram, c.whatsapp].join(" ")).includes(n)
    || (digits.length >= 4 && [c.phone, c.whatsapp].some((p) => String(p || "").replace(/\D/g, "").includes(digits)))).slice(0, 8);
  const outside = digits.length >= 4 && digits.length === q.replace(/[\s()+-]/g, "").length ? null : q;   // a phone number isn't a name
  if (hits.length === 1 && norm(hits[0].name) === n) { const s = typeScreen(hits[0].id, hits[0].name); await io.say(s.text, { reply_markup: s.reply_markup }); return; }
  const rows = hits.map((c) => [{ text: `👤 ${c.name || "(no name)"}${c.service ? " · " + c.service : ""}`.slice(0, 60), callback_data: `fp:${c.id}` }]);
  if (outside) rows.push([{ text: `➕ ${outside.slice(0, 40)} (not in CRM)`, callback_data: `fp:${await keepName(env, outside)}` }]);
  if (!rows.length) { await io.say(`No CRM contact matches "${q}". Send /form with their name to make a link without the CRM, or /new to add them first.`); return; }
  await io.say(hits.length ? `Who is the form for? Tap one:` : `"${q}" isn't in the CRM. Send the form anyway?`, { reply_markup: { inline_keyboard: rows } });
}

export async function onFormButton(env, data, cb, io) {
  const [t, ref, arg] = String(data || "").split(":");
  const mid = cb.message && cb.message.message_id;
  const p = await who(env, ref);
  if (!p) { await io.answer(cb.id, "That person wasn't found. Start again with /form."); return; }
  if (t === "fp" || t === "fg") {
    await io.answer(cb.id, "");
    const s = t === "fp" ? typeScreen(ref, p.name) : formScreen(ref, p.name, arg);
    if (mid) await io.edit(mid, s.text, { reply_markup: s.reply_markup }); else await io.say(s.text, { reply_markup: s.reply_markup });
    return;
  }
  if (t !== "ff" || !FORMS[arg]) { await io.answer(cb.id, ""); return; }
  const r = p.contact
    ? await api(env, "crm", "intake", { id: ref, form: arg, send: false })
    : await api(env, "intake", "admin/invite", { f: arg, label: p.name || "", note: p.name ? "Sent from Telegram" : "Sent from Telegram (no name)" });
  if (!r.ok) { await io.answer(cb.id, r.error || "Couldn't make the link."); return; }
  await io.answer(cb.id, "Link ready");
  const form = FORMS[arg].name, phone = p.contact ? p.contact.whatsapp || p.contact.phone : "";
  const { rows } = shareButtons(r.link, form, p.name, phone);
  if (p.contact) rows.push([{ text: "👤 Open CRM card", callback_data: `c:${ref}` }]);
  const text = `✅ Intake form link${p.name ? ` for ${p.name}` : ""}\n${form}\n\n${r.link}\n\nTap 📤 Share link to forward it on Telegram or WhatsApp (the message to the client is filled in for you), or long-press the link to copy it.${p.contact ? "\nSaved on their CRM history." : ""}\nYou'll get an alert when they start and submit.`;
  if (mid) await io.edit(mid, text, { reply_markup: { inline_keyboard: rows } }); else await io.say(text, { reply_markup: { inline_keyboard: rows } });
}
