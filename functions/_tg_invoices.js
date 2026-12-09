/* Invoices from Telegram (admin → Phone alerts must be connected).
   /invoice   → the bot sends a form to copy; paste it back filled in and a DRAFT invoice is made (same numbering,
                totals and GST/HST as admin → Invoices). Its card has buttons to email it, share the pay link, etc.
   /invoices  → unpaid invoices (with outstanding / overdue totals); /invoices text searches number, client, email.
   Invoice card buttons: Email to client · Share link (marks sent, gives Share / WhatsApp buttons) · Reminder email ·
     Paid in full by e-Transfer · Void / Restore · Delete draft · Resend receipt. Anything that emails the client,
     records money or voids asks "Yes / Cancel" first.
   Replies to a card (or to an invoice alert): paid: 300 etransfer 2026-12-08 | note · email: x@y.com · due: 2026-12-20 · remind
   Every change goes through the admin invoice API itself (functions/api/admin/invoices.js), so rules, numbering,
   emails, receipts and the history log are identical to admin.
   Buttons (callback_data): iv:<id> show card · ia:<id>:<action> ask · ia:<id>:<action>! do it. */
import { money, profileOf, getSettings, methodLabel } from "./api/_invoice-lib.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9%.]+/g, " ").trim();
const edmToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const fmtD = (d) => (d ? new Date(d.length === 10 ? d + "T12:00:00Z" : d).toLocaleDateString("en-CA", { timeZone: "America/Edmonton", month: "short", day: "numeric", year: "numeric" }) : "");

async function api(env, query, body) {
  const mod = await import("./api/admin/invoices.js");
  const req = new Request(`${site(env)}/api/admin/invoices${query ? "?" + query : ""}`, { method: body ? "POST" : "GET",
    headers: { "x-admin-key": env.ADMIN_KEY || env.ADMIN_PASSWORD || env.ADMIN_TOKEN || "", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined });
  const r = await (body ? mod.onRequestPost : mod.onRequestGet)({ request: req, env });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && !j.error, ...j };
}

/* ---------- the paste-in form ---------- */
export const NEW_FORM = `/invoice
Business: Education
Client:
Email:
Phone:
Location:
Item:
Discount:
Deposit:
Tax:
Due:
Note:`;
const KEYS = { business: "business", profile: "business", company: "business", client: "client", name: "client", "client name": "client",
  email: "email", "e mail": "email", cc: "cc", phone: "phone", mobile: "phone", whatsapp: "phone", location: "location", province: "location",
  item: "item", items: "item", service: "item", services: "item", line: "item", discount: "discount", deposit: "deposit", tax: "tax", taxes: "tax",
  gst: "tax", due: "due", "due date": "due", note: "note", notes: "note", pay: "pay", payment: "pay", address: "address" };

export function parseInvoiceForm(text) {
  const out = { items: [] }; let last = null;
  for (const raw of String(text || "").replace(/^\/invoice(@\w+)?/i, "").split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Za-z][A-Za-z \-]{0,14}?)\s*:\s*(.*)$/);
    const key = m && KEYS[norm(m[1])];
    if (key) {
      last = key; const v = m[2].trim();
      if (!v || /^(-|n\/?a)$/i.test(v)) continue;
      if (key === "item") out.items.push(v); else out[key] = out[key] ? out[key] + "\n" + v : v;
    } else if (last && raw.trim()) {
      if (last === "item") out.items.push(raw.trim().replace(/^[-•*]\s*/, ""));
      else out[last] = (out[last] ? out[last] + "\n" : "") + raw.trim();
    }
  }
  return out;
}
const num = (s) => { const m = String(s || "").replace(/,/g, "").match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : NaN; };
// "Visitor visa file | 1 | 300", "SOP review | 150", "Form filling x 3 @ 40", "Consultation $100", or a preset name alone
export function parseItem(v, presets = []) {
  const s = String(v || "").trim();
  if (s.includes("|")) {
    const p = s.split("|").map((x) => x.trim());
    if (p.length >= 3) return { desc: p[0], qty: num(p[1]) || 1, rate: num(p[2]) };
    if (p.length === 2) return { desc: p[0], qty: 1, rate: num(p[1]) };
  }
  let m = s.match(/^(.*?)\s*(?:x|×)\s*(\d+(?:\.\d+)?)\s*(?:@|at)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*$/i);
  if (m) return { desc: m[1].trim(), qty: Number(m[2]), rate: num(m[3]) };
  m = s.match(/^(.*?)[\s\-–:]*\$?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:cad|\$)?\s*$/i);
  if (m && m[1].trim()) return { desc: m[1].trim(), qty: 1, rate: num(m[2]) };
  const pre = presets.find((x) => norm(x.desc) === norm(s)) || presets.find((x) => norm(x.desc).includes(norm(s)) && norm(s).length >= 4);
  return pre ? { desc: pre.desc, qty: 1, rate: pre.rate } : { desc: s, qty: 1, rate: NaN };
}
const PROVS = { AB: "alberta", BC: "british columbia", MB: "manitoba", NB: "new brunswick", NL: "newfoundland", NS: "nova scotia", NT: "northwest territories",
  NU: "nunavut", ON: "ontario", PE: "prince edward island", QC: "quebec", SK: "saskatchewan", YT: "yukon" };
const CITY = { edmonton: "AB", calgary: "AB", surrey: "BC", vancouver: "BC", abbotsford: "BC", kelowna: "BC", penticton: "BC", "prince george": "BC", delta: "BC",
  brampton: "ON", toronto: "ON", mississauga: "ON", winnipeg: "MB", regina: "SK", saskatoon: "SK", halifax: "NS", dartmouth: "NS", montreal: "QC" };
export function provinceOf(v) {
  const n = norm(v); if (!n) return "";
  if (/outside|india|punjab|abroad|overseas|usa|united states|uk\b|australia|philippines/.test(n)) return "XX";
  const up = String(v).trim().toUpperCase();
  if (PROVS[up] || up === "XX") return up;
  for (const [k, name] of Object.entries(PROVS)) if (n.includes(name) || n.split(" ").includes(k.toLowerCase())) return k;
  for (const [c, k] of Object.entries(CITY)) if (n.includes(c)) return k;
  return "";
}
// Same as admin → Invoices: HST in ON / NS / NB / NL / PE, zero-rated outside Canada, otherwise GST 5%.
export function taxFor(p) {
  if (p === "XX") return [{ name: "Zero-rated", rate: 0 }];
  if (p === "ON") return [{ name: "HST", rate: 13 }];
  if (p === "NS") return [{ name: "HST", rate: 14 }];
  if (["NB", "NL", "PE"].includes(p)) return [{ name: "HST", rate: 15 }];
  return [{ name: "GST", rate: 5 }];
}
function taxOverride(v) {
  const n = norm(v); if (!n) return null;
  if (/^(none|no|0|no tax|exempt)$/.test(n)) return [];
  if (/zero/.test(n)) return [{ name: "Zero-rated", rate: 0 }];
  const r = num(n);
  if (/hst/.test(n)) return [{ name: "HST", rate: isNaN(r) ? 13 : r }];
  if (/gst/.test(n)) return [{ name: "GST", rate: isNaN(r) ? 5 : r }];
  if (!isNaN(r)) return [{ name: "Tax", rate: r }];
  return null;
}
export function dueOf(v, issue) {
  const s = norm(v); let m;
  if (!s) return "";
  if ((m = String(v).match(/(\d{4}-\d{2}-\d{2})/))) return m[1];
  if (/receipt|today|now|immediately/.test(s)) return issue;
  if (/tomorrow/.test(s)) return addDays(issue, 1);
  if ((m = s.match(/(\d{1,3})\s*(day|d\b)/))) return addDays(issue, +m[1]);
  if ((m = s.match(/(\d{1,2})\s*(week|wk)/))) return addDays(issue, 7 * +m[1]);
  return "";
}
function profileKey(v, settings) {
  const n = norm(v), keys = Object.keys(settings.profiles || {});
  if (!n) return settings.default_profile;
  if (keys.includes(n)) return n;
  if (/data|process|workerpool|backend|entry|god/.test(n)) return keys.includes("data") ? "data" : settings.default_profile;
  if (/edu|consult|goe|study|student/.test(n)) return keys.includes("edu") ? "edu" : settings.default_profile;
  return keys.find((k) => norm(profileOf(settings, k).tagline).includes(n)) || settings.default_profile;
}

/* ---------- card ---------- */
const STATUS = { draft: "📝 Draft (not sent)", sent: "📨 Sent", opened: "👁 Email opened", viewed: "👁 Invoice viewed", "payment started": "💳 Payment started",
  "e-transfer sent": "📩 Client says e-Transfer sent", partial: "🟡 Partly paid", overdue: "🔴 Overdue", "partial-overdue": "🔴 Partly paid, overdue", paid: "✅ Paid", void: "⛔ Void" };
export async function card(env, id) {
  const j = await api(env, "id=" + encodeURIComponent(id));
  if (!j.ok || !j.invoice) return null;
  const i = j.invoice, st = i.display_status, cur = i.currency, settings = await getSettings(env), prof = profileOf(settings, i.profile);
  const items = JSON.parse(i.items_json || "[]"), taxes = JSON.parse(i.taxes_json || "[]"), bal = i.total_cents - i.paid_cents;
  const lines = [
    `🧾 ${i.number} · ${prof.tagline || prof.name || i.profile}`,
    `👤 ${i.client_name || "(no name)"}${i.client_email ? ` · ✉️ ${i.client_email}` : " · no email"}${i.client_phone ? ` · 📞 ${i.client_phone}` : ""}`,
    `${STATUS[st] || st} · issued ${fmtD(i.issue_date)} · due ${fmtD(i.due_date)}`,
    "",
    ...items.map((x) => `• ${x.desc}${x.qty !== 1 ? ` × ${x.qty} @ ${money(Math.round(x.rate * 100), cur)}` : ""} — ${money(x.amount_cents, cur)}`),
    i.discount_cents ? `Discount −${money(i.discount_cents, cur)}` : "",
    ...taxes.filter((t) => t.rate || t.name === "Zero-rated").map((t) => `${t.name}${t.rate ? ` ${t.rate}%` : ""} ${money(t.amount_cents, cur)}`),
    `Total ${money(i.total_cents, cur)}${i.deposit_cents && !i.paid_cents ? ` · deposit due now ${money(i.deposit_cents, cur)}` : ""}`,
    i.paid_cents ? `Paid ${money(i.paid_cents, cur)}${bal > 0 ? ` · balance ${money(bal, cur)}` : ""}` : "",
    (j.payments || []).length ? `💰 ${(j.payments || []).map((p) => `${money(p.amount_cents, cur)} ${methodLabel(p.method)} ${fmtD(p.received_at)}`).join("; ")}` : "",
    "",
    `🔗 ${site(env)}/admin/invoices/#${i.id}`,
    st === "void" || st === "paid" ? "" : `↩️ Reply: paid: 300 etransfer | note · email: name@mail.com · due: 2026-12-20 · remind`,
  ].filter((x, k, a) => x !== "" || (a[k - 1] !== "" && k > 0));
  const b = (text, act) => ({ text, callback_data: `ia:${i.id}:${act}` });
  let rows;
  if (st === "void") rows = [[b("↩️ Restore invoice", "unvoid")]];
  else if (st === "draft") rows = [[b("📧 Email to client", "send"), b("🔗 Share link", "link")], [b("🗑 Delete draft", "delete")]];
  else if (st === "paid") rows = [[b("🔗 Share link", "link"), b("🧾 Resend receipt", "receipt")]];
  else rows = [[b("🔔 Reminder email", "remind"), b("🔗 Share link", "link")], [b(`💰 Paid in full (e-Transfer ${money(bal, cur)})`, "paid")], [b("⛔ Void", "void")]];
  return { text: lines.join("\n").trim(), reply_markup: { inline_keyboard: rows }, inv: i, link: j.link, payments: j.payments || [] };
}
export async function showCard(env, id, io, editMid) {
  const c = await card(env, id);
  if (!c) { await io.say("That invoice wasn't found."); return; }
  if (editMid) { await io.edit(editMid, c.text, { reply_markup: c.reply_markup }); await io.map(editMid, "inv", id); return; }
  const mid = await io.say(c.text, { reply_markup: c.reply_markup });
  await io.map(mid, "inv", id);
}
function shareRows(c) {
  const i = c.inv, bal = i.total_cents - i.paid_cents, first = String(i.client_name || "").trim().split(/\s+/)[0];
  const msg = `Hi${first ? " " + first : ""}, here is your invoice ${i.number}${bal > 0 ? ` for ${money(bal, i.currency)}` : ""}. You can view${bal > 0 ? " and pay" : ""} it here:`;
  let wa = String(i.client_phone || "").replace(/\D/g, ""); if (wa.length === 10) wa = "1" + wa; if (wa.length < 11 || wa.length > 15) wa = "";
  return [[{ text: "📤 Share link", url: `https://t.me/share/url?url=${encodeURIComponent(c.link)}&text=${encodeURIComponent(msg)}` }],
    [{ text: wa ? "💬 WhatsApp to their number" : "💬 Send on WhatsApp", url: `https://wa.me/${wa}?text=${encodeURIComponent(msg + "\n" + c.link)}` }],
    [{ text: "🧾 Back to invoice", callback_data: `iv:${i.id}` }]];
}

/* ---------- commands (called from the Telegram webhook) ---------- */
// io: { say(text, extra) → message id, map(tgId, kind, ref), edit(messageId, text, extra), answer(callbackId, text) }
export async function onInvoice(env, text, io) {
  const f = parseInvoiceForm(text);
  if (!f.client && !f.items.length && !f.email) {
    const settings = await getSettings(env);
    const pre = Object.entries(settings.profiles || {}).map(([k, p]) => `${p.tagline || k}: ${(p.presets || []).map((x) => `${x.desc} ${x.rate}`).join(" · ")}`).join("\n");
    await io.say(`Copy the form below, fill it in and send it back. It's saved as a DRAFT; you then choose to email it or share the link.\n\nBusiness: Education or Data processing\nItem: one per line → description | price, or description | qty | price (e.g. Visitor visa file preparation | 300). A preset name alone uses its price.\nLocation: province or city (sets GST/HST like admin), or Outside Canada\nTax (optional): GST, HST 13, none · Discount: 10% or 50 · Deposit: 100 · Due: 2026-12-20, in 7 days, on receipt\n\nPresets:\n${pre}`);
    await io.say(NEW_FORM);
    return;
  }
  const settings = await getSettings(env), pk = profileKey(f.business, settings), presets = profileOf(settings, pk).presets || [];
  if (!f.client) { await io.say("⚠️ Not saved: add the client's name (Client: …) and send the form again."); return; }
  const items = f.items.map((x) => parseItem(x, presets));
  const noPrice = items.filter((x) => isNaN(x.rate));
  if (!items.length) { await io.say("⚠️ Not saved: add at least one Item: description | price."); return; }
  if (noPrice.length) { await io.say(`⚠️ Not saved: no price for "${noPrice[0].desc}". Write it as description | price, e.g. ${noPrice[0].desc} | 300`); return; }
  // reuse what we know about a past client with the same name (email, phone, address, province)
  let past = null;
  if (!f.email || !f.location) {
    const cl = await api(env, "clients=1");
    const same = (cl.clients || []).filter((c) => norm(c.client_name) === norm(f.client));
    if (same.length === 1) past = same[0];
  }
  const issue = edmToday();
  const prov = provinceOf(f.location) || (past && past.client_province) || "";
  const tax = taxOverride(f.tax) ?? taxFor(prov);
  const disc = String(f.discount || "").trim();
  const due = dueOf(f.due, issue);
  if (f.due && !due) { await io.say(`⚠️ Not saved: due date "${f.due}" not understood. Use 2026-12-20, in 7 days, or on receipt.`); return; }
  const pay = norm(f.pay);
  const d = { profile: pk, client_name: f.client.slice(0, 160), client_email: (f.email || (past && past.client_email) || "").trim(), client_cc: f.cc || (past && past.client_cc) || "",
    client_phone: f.phone || (past && past.client_phone) || "", client_address: f.address || (past && past.client_address) || "", client_province: prov,
    issue_date: issue, due_date: due, items, taxes: tax, discount_type: disc ? (/%/.test(disc) ? "pct" : "amt") : "", discount_value: disc ? num(disc) || 0 : 0,
    deposit: f.deposit ? num(f.deposit) || 0 : 0, notes: f.note || "", pay_stripe: !/^(e ?transfer|interac)( only)?$/.test(pay), pay_etransfer: !/^(card|stripe)( only)?$/.test(pay) };
  if (d.client_email && !/.+@.+\..+/.test(d.client_email)) { await io.say(`⚠️ Not saved: "${d.client_email}" doesn't look like an email.`); return; }
  const r = await api(env, "", { action: "save", invoice: d });
  if (!r.ok) { await io.say(`⚠️ Not saved: ${r.error || "the invoice API refused it"}`); return; }
  const notes = [past && (!f.email || !f.location) ? `Filled in from ${f.client}'s last invoice: ${[!f.email && past.client_email && "email", !f.location && past.client_province && "location"].filter(Boolean).join(", ") || "contact details"}.` : "",
    !d.client_email ? "No email yet: reply email: name@mail.com to the card, or use 🔗 Share link." : "",
    !prov && !f.tax ? "No location given, so GST 5% was used (reply to change in admin if needed)." : ""].filter(Boolean);
  await io.say(`✅ Draft invoice ${r.invoice.number} saved.${notes.length ? "\n" + notes.join("\n") : ""}`);
  await showCard(env, r.invoice.id, io);
}

export async function onInvoices(env, q, io) {
  q = String(q || "").trim();
  const j = await api(env, q ? "q=" + encodeURIComponent(q) : "status=unpaid");
  if (!j.ok) { await io.say("Couldn't read invoices: " + (j.error || "error")); return; }
  const s = j.stats || {};
  const head = `🧾 Outstanding ${money(s.outstanding)} · overdue ${money(s.overdue)} (${s.overdue_count || 0}) · received this month ${money(s.paid_month)}${s.drafts ? ` · ${s.drafts} draft${s.drafts === 1 ? "" : "s"}` : ""}`;
  const rows = (j.invoices || []).slice(0, 15);
  if (!rows.length) { await io.say(`${head}\n\n${q ? `No invoice matches "${q}".` : "No unpaid invoices. 🎉"}\n/invoice makes a new one.`); return; }
  await io.say(`${head}\n\n${q ? `${rows.length} match${rows.length === 1 ? "" : "es"} for "${q}"` : "Unpaid invoices"}${(j.invoices || []).length > 15 ? " (first 15)" : ""}. Tap one:`, { reply_markup: { inline_keyboard: rows.map((i) => {
    const bal = i.total_cents - i.paid_cents;
    return [{ text: `${/overdue/.test(i.display_status) ? "🔴" : i.display_status === "paid" ? "✅" : i.display_status === "draft" ? "📝" : "🧾"} ${i.number} · ${i.client_name || "?"} · ${money(bal > 0 ? bal : i.total_cents, i.currency)}`.slice(0, 60), callback_data: `iv:${i.id}` }];
  }) } });
}

const ASK = {
  send: (i) => `Email invoice ${i.number} to ${i.client_email}?`,
  remind: (i) => `Email a payment reminder for ${i.number} to ${i.client_email}?`,
  paid: (i) => `Record ${money(i.total_cents - i.paid_cents, i.currency)} received by e-Transfer today for ${i.number}?${i.client_email ? ` A receipt is emailed to ${i.client_email}.` : ""}`,
  void: (i) => `Void invoice ${i.number}? The client can no longer pay it (you can restore it later).`,
  delete: (i) => `Delete draft ${i.number}? This can't be undone.`,
  receipt: (i) => `Email the latest receipt for ${i.number} to ${i.client_email} again?`,
};
export async function onInvoiceButton(env, data, cb, io) {
  const [t, id, raw] = String(data || "").split(":");
  const mid = cb.message && cb.message.message_id;
  if (t === "iv") { await io.answer(cb.id, ""); return showCard(env, id, io, mid); }
  if (t !== "ia" || !id || !raw) { await io.answer(cb.id, ""); return; }
  const go = raw.endsWith("!"), act = raw.replace(/!$/, "");
  const c = await card(env, id);
  if (!c) { await io.answer(cb.id, "Invoice not found."); return; }
  const i = c.inv;
  if (act === "link") {
    if (i.status === "draft") { const r = await api(env, "", { action: "mark_sent", id }); if (!r.ok) { await io.answer(cb.id, r.error || "Couldn't make the link."); return; } }
    await io.answer(cb.id, i.status === "draft" ? "Marked as sent" : "");
    await io.edit(mid, `🔗 Pay link for ${i.number} · ${i.client_name || "client"}\n\n${c.link}\n\nTap 📤 Share link to send it on Telegram or WhatsApp (message filled in), or long-press the link to copy it.${i.status === "draft" ? "\nThe invoice is now marked as sent." : ""}`, { reply_markup: { inline_keyboard: shareRows(c) } });
    return;
  }
  if (["send", "remind", "receipt"].includes(act) && !i.client_email) { await io.answer(cb.id, "No email on this invoice. Reply email: name@mail.com to the card first."); return; }
  if (!ASK[act] && act !== "unvoid") { await io.answer(cb.id, ""); return; }
  if (!go && ASK[act]) {
    await io.answer(cb.id, "");
    await io.edit(mid, `${c.text}\n\n❓ ${ASK[act](i)}`, { reply_markup: { inline_keyboard: [[{ text: "✅ Yes", callback_data: `ia:${id}:${act}!` }, { text: "✖️ Cancel", callback_data: `iv:${id}` }]] } });
    return;
  }
  let r, done;
  if (act === "send") { r = await api(env, "", { action: "send", invoice: invoiceData(i) }); done = `Emailed to ${i.client_email}`; }
  else if (act === "remind") { r = await api(env, "", { action: "remind", id }); done = "Reminder emailed"; }
  else if (act === "paid") { r = await api(env, "", { action: "record_payment", id, amount: (i.total_cents - i.paid_cents) / 100, method: "etransfer", date: edmToday(), reference: `tg-${id}-${i.paid_cents}` }); done = r.receipt_sent ? "Payment recorded, receipt emailed" : "Payment recorded"; }
  else if (act === "void") { r = await api(env, "", { action: "void", id, reason: "Voided from Telegram" }); done = "Invoice voided"; }
  else if (act === "unvoid") { r = await api(env, "", { action: "unvoid", id }); done = "Invoice restored"; }
  else if (act === "delete") { r = await api(env, "", { action: "delete", id }); done = "Draft deleted"; }
  else if (act === "receipt") { const p = c.payments[c.payments.length - 1]; if (!p) { await io.answer(cb.id, "No payment on this invoice yet."); return; } r = await api(env, "", { action: "resend_receipt", id, payment_id: p.id }); done = "Receipt emailed again"; }
  if (!r || !r.ok) { await io.answer(cb.id, (r && r.error) || "That didn't work."); return showCard(env, id, io, mid); }
  await io.answer(cb.id, done);
  if (act === "delete") { await io.edit(mid, `🗑 Draft ${i.number} (${i.client_name || "client"}) deleted.`); return; }
  await showCard(env, id, io, mid);
}
// The admin API's save needs the whole invoice; rebuild it from the stored row (used to change email / due, and to send a draft).
function invoiceData(i, patch = {}) {
  return { id: i.id, profile: i.profile, client_name: i.client_name, client_email: i.client_email, client_cc: i.client_cc, client_phone: i.client_phone,
    client_address: i.client_address, client_province: i.client_province, issue_date: i.issue_date, due_date: i.due_date, currency: i.currency,
    items: JSON.parse(i.items_json || "[]"), taxes: JSON.parse(i.taxes_json || "[]"), discount_type: i.discount_type, discount_value: i.discount_value,
    deposit: i.deposit_cents ? i.deposit_cents / 100 : 0, notes: i.notes, terms: i.terms, pay_stripe: !!i.pay_stripe, pay_etransfer: !!i.pay_etransfer,
    stripe_link: i.stripe_link || "", ...patch };
}
const METHODS = { etransfer: "etransfer", "e transfer": "etransfer", interac: "etransfer", cash: "cash", cheque: "cheque", check: "cheque", bank: "bank", wire: "bank",
  card: "stripe", stripe: "stripe", credit: "stripe", other: "other" };
// A reply to an invoice card or invoice alert.
export async function onInvoiceReply(env, id, text, io, replyTo) {
  const m = text.match(/^\s*([a-z ]+?)\s*:\s*([\s\S]*)$/i), k = m ? norm(m[1]) : norm(text), v = m ? m[2].trim() : "";
  const c = await card(env, id);
  if (!c) { await io.say("That invoice wasn't found.", replyTo); return; }
  const i = c.inv, bal = i.total_cents - i.paid_cents;
  let r, done;
  if (k === "paid" || k === "payment" || k === "received") {
    let [main, note] = v.split("|").map((x) => x.trim());
    main = main || "";
    const amt = /^(all|full|balance|in full)\b/i.test(main) ? bal / 100 : num(main);
    if (!(amt > 0)) { await io.say("Write the amount: paid: 300 etransfer 2026-12-08 | note (or paid: full)", replyTo); return; }
    const method = Object.entries(METHODS).find(([w]) => norm(main).includes(w));
    const date = (main.match(/(\d{4}-\d{2}-\d{2})/) || [])[1] || edmToday();
    r = await api(env, "", { action: "record_payment", id, amount: amt, method: method ? method[1] : "etransfer", date, note: note || "Recorded from Telegram" });
    done = `Payment of ${money(Math.round(amt * 100), i.currency)} recorded${r.receipt_sent ? ", receipt emailed" : ""}`;
  } else if (k === "email") {
    if (!/.+@.+\..+/.test(v)) { await io.say("Write the email after the colon: email: name@mail.com", replyTo); return; }
    if (i.status === "void" || bal <= 0) { await io.say("This invoice is paid or void, so it can't be changed here.", replyTo); return; }
    r = await api(env, "", { action: "save", invoice: invoiceData(i, { client_email: v }) }); done = `Email set to ${v}`;
  } else if (k === "due") {
    const due = dueOf(v, edmToday());
    if (!due) { await io.say("Give a date: due: 2026-12-20, or due: in 7 days", replyTo); return; }
    if (i.status === "void" || bal <= 0) { await io.say("This invoice is paid or void, so it can't be changed here.", replyTo); return; }
    r = await api(env, "", { action: "save", invoice: invoiceData(i, { due_date: due }) }); done = `Due date → ${fmtD(due)}`;
  } else if (k === "remind" || k === "reminder") {
    if (!i.client_email) { await io.say("No email on this invoice. Reply email: name@mail.com first.", replyTo); return; }
    r = await api(env, "", { action: "remind", id }); done = `Reminder emailed to ${i.client_email}`;
  } else {
    await io.say("On an invoice, reply with\n• paid: 300 etransfer 2026-12-08 | note (or paid: full; cash, cheque, bank, card)\n• email: name@mail.com\n• due: 2026-12-20 or due: in 7 days\n• remind", replyTo);
    return;
  }
  if (!r.ok) { await io.say(`⚠️ Not done: ${r.error || "error"}`, replyTo); return; }
  await io.say(`✓ ${done}`, replyTo);
  await showCard(env, id, io);
}
