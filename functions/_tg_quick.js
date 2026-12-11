/* Temporary forms from Telegram (admin → Phone alerts must be connected). Same as admin → Temporary forms:
   /tform Client Name [email] [phone] → a picker message: tap sections to ask their questions (the first tick also asks
   for that section's documents, like admin), open 📎 Documents to tick single documents, use a quick pick, then
   ✅ Create link → the client's link (no sign-up) with Share and WhatsApp buttons.
   Replying to the picker adds: q: a question of your own · doc: a document of your own · email: · phone: · days: 30 · note:
   The selection lives in tg_quick_drafts (created automatically) until the link is made; the link itself is made by the
   Temporary forms API (functions/api/quick, admin/create), so the form is built and frozen exactly as in admin.
   Buttons: qm:<d> picker · qb:<d>:<block> toggle section · qp:<d>:<n> quick pick · qd:<d>[:all] documents ·
            qt:<d>:<doc>[:all] toggle document · qc:<d> create · qx:<d> cancel */
import { BLOCKS, blockList } from "../assets/quick-config.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const SHORT = { personal: "Personal details", passport: "Passport & ID", photo: "📎 Digital photo", contact: "Contact & address", marital: "Marital status",
  family: "Family (IMM 5707)", education: "Education", jobs: "Work history", language: "Language test", residence: "Residence (5 yrs)", travel: "Travel history",
  background: "Background Qs", entry: "Entry to Canada", status: "Status in Canada", money: "📎 Financial docs", notes: "Free text", otherdocs: "📎 Other docs" };
// Same quick picks as admin → Temporary forms
export const PRESETS = [
  ["Passport + personal", ["personal", "passport"], ["passport", "photo"]],
  ["Family information", ["personal", "marital", "family"], ["marriage", "common_law", "divorce"]],
  ["Education + work", ["education", "jobs", "language"], ["education", "eca", "edu_canada", "resume", "job_letter", "payslips", "language"]],
  ["Inside Canada status", ["personal", "passport", "entry", "status"], ["passport", "status_doc", "first_stamp", "prev_permits"]],
];

async function api(env, route, body) {
  const { onRequest } = await import("./api/quick/[[path]].js");
  const req = new Request(`${site(env)}/api/quick/${route}`, { method: "POST", headers: { "x-admin-key": env.ADMIN_KEY || "", "content-type": "application/json" }, body: JSON.stringify(body) });
  return (await onRequest({ request: req, env, params: { path: route.split("/") } })).json();
}

/* ---------- drafts ---------- */
let ready = false;
async function table(env) {
  if (ready) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_quick_drafts (id TEXT PRIMARY KEY, name TEXT, email TEXT, phone TEXT, note TEXT, days INTEGER DEFAULT 14,
    blocks TEXT DEFAULT '[]', docs TEXT DEFAULT '[]', questions TEXT DEFAULT '[]', custom_docs TEXT DEFAULT '[]', made_id TEXT, made_link TEXT, created TEXT)`).run();
  ready = true;
}
const J = (s) => { try { return JSON.parse(s || "[]"); } catch { return []; } };
async function load(env, id) {
  await table(env);
  const r = await env.DB.prepare(`SELECT * FROM tg_quick_drafts WHERE id = ?1`).bind(id).first();
  return r ? { ...r, blocks: new Set(J(r.blocks)), docs: new Set(J(r.docs)), questions: J(r.questions), customDocs: J(r.custom_docs) } : null;
}
async function save(env, d) {
  await env.DB.prepare(`UPDATE tg_quick_drafts SET name = ?1, email = ?2, phone = ?3, note = ?4, days = ?5, blocks = ?6, docs = ?7, questions = ?8, custom_docs = ?9 WHERE id = ?10`)
    .bind(d.name, d.email || null, d.phone || null, d.note || null, d.days || 14, JSON.stringify([...d.blocks]), JSON.stringify([...d.docs]),
      JSON.stringify(d.questions), JSON.stringify(d.customDocs), d.id).run();
}

/* ---------- screens ---------- */
let LIST = null;
const list = () => (LIST = LIST || blockList());
const blockOn = (d, b) => (b.secs.length ? d.blocks.has(b.id) : b.docList.length > 0 && b.docList.every((x) => d.docs.has(x.k)));
const docLabel = (k) => { for (const b of list()) { const x = b.docList.find((y) => y.k === k); if (x) return x.l; } return k; };
const short = (l) => String(l).split(/[:(]/)[0].trim();
function summary(d) {
  const secs = list().filter((b) => b.secs.length && d.blocks.has(b.id)).map((b) => b.label);
  const docs = [...d.docs].map((k) => short(docLabel(k)));
  return [
    `🗂 Temporary form for ${d.name}${[d.email, d.phone].filter(Boolean).length ? ` (${[d.email, d.phone].filter(Boolean).join(" · ")})` : ""}`,
    `Link works ${d.days || 14} days · no sign-up for the client`,
    "",
    `Questions: ${secs.length ? secs.join(", ") : "none yet"}${d.questions.length ? ` + ${d.questions.length} of your own` : ""}`,
    `📎 Documents (${docs.length + d.customDocs.length}): ${docs.length || d.customDocs.length ? [...docs, ...d.customDocs.map((x) => x.l)].join(", ") : "none yet"}`,
    "",
    "Tap a section to ask its questions (its documents are added too; untick single ones under 📎 Documents).",
    "↩️ Reply to this message to add: q: your own question · doc: your own document · email: · phone: · days: 30 · note:",
  ].join("\n");
}
function picker(d) {
  const rows = [], bl = list();
  for (let i = 0; i < bl.length; i += 2) rows.push(bl.slice(i, i + 2).map((b) => ({ text: `${blockOn(d, b) ? "✅" : "⬜"} ${SHORT[b.id] || b.label}`, callback_data: `qb:${d.id}:${b.id}` })));
  rows.push(PRESETS.slice(0, 2).map((p, i) => ({ text: `⚡ ${p[0]}`, callback_data: `qp:${d.id}:${i}` })));
  rows.push(PRESETS.slice(2).map((p, i) => ({ text: `⚡ ${p[0]}`, callback_data: `qp:${d.id}:${i + 2}` })));
  rows.push([{ text: `📎 Documents (${d.docs.size + d.customDocs.length})`, callback_data: `qd:${d.id}` }]);
  rows.push([{ text: "✅ Create link", callback_data: `qc:${d.id}` }, { text: "✖️ Cancel", callback_data: `qx:${d.id}` }]);
  return { text: summary(d), reply_markup: { inline_keyboard: rows } };
}
function docScreen(d, all) {
  const bl = list().filter((b) => all || blockOn(d, b) || b.docList.some((x) => d.docs.has(x.k)));
  const rows = [], seen = new Set();
  for (const b of bl) for (const x of b.docList) {
    if (seen.has(x.k)) continue; seen.add(x.k);
    rows.push([{ text: `${d.docs.has(x.k) ? "✅" : "⬜"} ${short(x.l)}`.slice(0, 60), callback_data: `qt:${d.id}:${x.k}${all ? ":all" : ""}` }]);
  }
  if (!all) rows.push([{ text: "➕ Show every document", callback_data: `qd:${d.id}:all` }]);
  rows.push([{ text: "⬅️ Back to sections", callback_data: `qm:${d.id}` }]);
  const own = d.customDocs.length ? `\nYour own: ${d.customDocs.map((x) => x.l).join(", ")}` : "";
  return { text: `📎 Documents for ${d.name}\n${all ? "Every document" : "Documents of the sections you picked"} – tap to tick or untick.${own}\n↩️ Reply doc: Name of document to add your own.`,
    reply_markup: { inline_keyboard: rows } };
}

/* ---------- commands, buttons and replies (called from the Telegram webhook) ---------- */
// io: { say(text, extra) → message id, map(tgId, kind, ref), edit(messageId, text, extra), answer(callbackId, text) }
export async function onTform(env, q, io) {
  q = String(q || "").trim();
  const email = (q.match(/[^\s@]+@[^\s@]+\.[^\s@]+/) || [""])[0];
  const phone = ((q.replace(email, "").match(/\+?[\d][\d\s().-]{7,}\d/) || [""])[0]).trim();
  const name = q.replace(email, "").replace(phone, "").replace(/\s{2,}/g, " ").trim().slice(0, 120);
  if (!name) { await io.say("Send /tform followed by the client's name (email and phone optional), e.g.\n/tform Ekam Singh\n/tform Rajan Mall rajan@mail.com 250 555 0101\n\nThen tick the sections and documents you need and tap ✅ Create link."); return; }
  await table(env);
  await env.DB.prepare(`DELETE FROM tg_quick_drafts WHERE created < ?1`).bind(new Date(Date.now() - 14 * 864e5).toISOString()).run();
  const id = [...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare(`INSERT INTO tg_quick_drafts (id, name, email, phone, created) VALUES (?1, ?2, ?3, ?4, ?5)`).bind(id, name, email || null, phone || null, new Date().toISOString()).run();
  const p = picker(await load(env, id));
  const mid = await io.say(p.text, { reply_markup: p.reply_markup });
  await io.map(mid, "qd", id);
}

export async function onTformButton(env, data, cb, io) {
  const [t, id, arg, flag] = String(data || "").split(":");
  const mid = cb.message && cb.message.message_id;
  const d = await load(env, id);
  if (!d) { await io.answer(cb.id, "This picker expired. Start again with /tform."); return; }
  if (d.made_id && t !== "qx") { await io.answer(cb.id, "The link was already made."); return made(env, d, io, mid); }
  const show = async (s) => { if (mid) { await io.edit(mid, s.text, { reply_markup: s.reply_markup }); await io.map(mid, "qd", id); } else await io.say(s.text, { reply_markup: s.reply_markup }); };
  if (t === "qm") { await io.answer(cb.id, ""); return show(picker(d)); }
  if (t === "qb") {
    const b = list().find((x) => x.id === arg);
    if (!b) { await io.answer(cb.id, ""); return; }
    if (b.secs.length) {
      if (d.blocks.has(b.id)) d.blocks.delete(b.id);
      else { d.blocks.add(b.id); if (!b.docList.some((x) => d.docs.has(x.k))) b.docList.forEach((x) => d.docs.add(x.k)); }   // first tick: its documents too
    } else if (blockOn(d, b)) b.docList.forEach((x) => d.docs.delete(x.k)); else b.docList.forEach((x) => d.docs.add(x.k));
    await save(env, d); await io.answer(cb.id, ""); return show(picker(d));
  }
  if (t === "qp") {
    const p = PRESETS[+arg];
    if (p) { p[1].forEach((x) => d.blocks.add(x)); p[2].forEach((x) => d.docs.add(x)); await save(env, d); }
    await io.answer(cb.id, p ? `Added: ${p[0]}` : ""); return show(picker(d));
  }
  if (t === "qd") { await io.answer(cb.id, ""); return show(docScreen(d, arg === "all")); }
  if (t === "qt") {
    if (d.docs.has(arg)) d.docs.delete(arg); else if (list().some((b) => b.docList.some((x) => x.k === arg))) d.docs.add(arg);
    await save(env, d); await io.answer(cb.id, ""); return show(docScreen(d, flag === "all"));
  }
  if (t === "qx") {
    await io.answer(cb.id, "Cancelled");
    if (!d.made_id) await env.DB.prepare(`DELETE FROM tg_quick_drafts WHERE id = ?1`).bind(id).run();
    if (mid) await io.edit(mid, d.made_id ? `🗂 Temporary form for ${d.name}: link already made.` : `✖️ Temporary form for ${d.name} cancelled.`);
    return;
  }
  if (t === "qc") {
    if (!d.blocks.size && !d.docs.size && !d.questions.length && !d.customDocs.length) { await io.answer(cb.id, "Tick at least one section or document first."); return; }
    const r = await api(env, "admin/create", { name: d.name, email: d.email || "", phone: d.phone || "", note: d.note || "", days: d.days || 14,
      blocks: [...d.blocks], docs: [...d.docs], questions: d.questions, customDocs: d.customDocs, send: false });
    if (!r.ok) { await io.answer(cb.id, r.error || "Couldn't make the link."); return; }
    await env.DB.prepare(`UPDATE tg_quick_drafts SET made_id = ?1, made_link = ?2 WHERE id = ?3`).bind(r.id, r.link, id).run();
    await io.answer(cb.id, "Link ready");
    return made(env, { ...d, made_id: r.id, made_link: r.link, title: r.title, expires: r.expires }, io, mid);
  }
  await io.answer(cb.id, "");
}

async function made(env, d, io, mid) {
  const first = String(d.name || "").trim().split(/\s+/)[0];
  const until = d.expires ? new Date(d.expires).toLocaleDateString("en-CA", { timeZone: "America/Edmonton", month: "long", day: "numeric" }) : "";
  const msg = `Hi${first ? " " + first : ""}, please use this secure link to send us your information and documents. No sign-up is needed and your answers save as you go${until ? `. The link works until ${until}` : ""}.`;
  let wa = String(d.phone || "").replace(/\D/g, ""); if (wa.length === 10) wa = "1" + wa; if (wa.length < 11 || wa.length > 15) wa = "";
  const rows = [[{ text: "📤 Share link", url: `https://t.me/share/url?url=${encodeURIComponent(d.made_link)}&text=${encodeURIComponent(msg)}` }],
    [{ text: wa ? "💬 WhatsApp to their number" : "💬 Send on WhatsApp", url: `https://wa.me/${wa}?text=${encodeURIComponent(msg + "\n" + d.made_link)}` }]];
  const text = `✅ Temporary form link for ${d.name}${d.title ? `\n${d.title}` : ""}\n\n${d.made_link}\n\nTap 📤 Share link to send it on Telegram or WhatsApp (message filled in), or long-press the link to copy it.\nYou'll get alerts when they open it, upload and submit (if Temporary forms alerts are on).\n📋 ${site(env)}/admin/#quick=${d.made_id}`;
  if (mid) await io.edit(mid, text, { reply_markup: { inline_keyboard: rows } }); else await io.say(text, { reply_markup: { inline_keyboard: rows } });
}

// A reply to the picker message.
export async function onTformReply(env, id, text, io, replyTo) {
  const d = await load(env, id);
  if (!d) { await io.say("This picker expired. Start again with /tform.", replyTo); return; }
  if (d.made_id) { await io.say("The link was already made, so this form can't change here. Change it in admin → Temporary forms.", replyTo); return; }
  const m = text.match(/^\s*([a-z ]+?)\s*:\s*([\s\S]+)$/i), k = m ? m[1].trim().toLowerCase() : "", v = m ? m[2].trim() : "";
  let done;
  if (["q", "question", "ask"].includes(k)) { if (d.questions.length >= 30) { await io.say("30 questions at most.", replyTo); return; } d.questions.push({ l: v.slice(0, 300), t: "ta" }); done = `Question added: ${v.slice(0, 80)}`; }
  else if (["doc", "document", "file"].includes(k)) { if (d.customDocs.length >= 30) { await io.say("30 documents at most.", replyTo); return; } d.customDocs.push({ l: v.slice(0, 200) }); done = `Document added: ${v.slice(0, 80)}`; }
  else if (k === "email") { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { await io.say("That email doesn't look right.", replyTo); return; } d.email = v.toLowerCase(); done = `Email: ${d.email}`; }
  else if (k === "phone" || k === "whatsapp") { d.phone = v.slice(0, 40); done = `Phone: ${d.phone}`; }
  else if (k === "days") { const n = parseInt(v); if (!(n >= 1 && n <= 90)) { await io.say("Days: 1 to 90.", replyTo); return; } d.days = n; done = `Link works ${n} days`; }
  else if (k === "note") { d.note = v.slice(0, 500); done = "Note saved (admin only)"; }
  else if (k === "name") { d.name = v.slice(0, 120); done = `Name: ${d.name}`; }
  else { await io.say("Reply with q: your question · doc: a document · email: · phone: · days: 30 · note: · name:", replyTo); return; }
  await save(env, d);
  const p = picker(d);
  const mid = await io.say(`✓ ${done}\n\n${p.text}`, { reply_markup: p.reply_markup });
  await io.map(mid, "qd", id);
}
