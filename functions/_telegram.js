/* Phone alerts through a Telegram bot (admin → Phone alerts).
   The admin makes a bot with @BotFather, pastes its token, then opens the bot from the link the tab shows
   (t.me/<bot>?start=<code>) so the bot learns which chat to write to. Alerts are short: who, which form or envelope,
   and a link to admin. No answers, documents or contact details are ever sent to Telegram.
   Token: the TELEGRAM_BOT_TOKEN variable if set, otherwise the one saved from the tab (in D1, admin-only).
   Tables (created automatically): tg_settings (k, v) and tg_log (k, at, n) for grouping uploads. */
import { boardBySlug, boardList, chatSourceName } from "./_portal_channels.js";
// Every alert below is also an admin push notification (functions/_admin_push.js), whether or not Telegram is set up.
import { adminEvent, adminEventText } from "./_admin_push.js";

export const EVENTS = {
  start: "Client starts an intake form",
  upload: "Client uploads documents (grouped: one alert per form every 15 minutes)",
  submit: "Client submits an intake form (full, partial, updated or returned sections)",
  reopen: "Client reopens a submitted form to make changes",
  intake_msg: "Client replies to a message you sent on their intake form (the pop-up chat)",
  esign_signed: "Someone signs an eSign envelope",
  esign_done: "eSign envelope completed (everyone signed)",
  esign_declined: "Someone declines to sign",
  esign_all: "Include eSign envelopes sent by subscribers (not only admin's)",
  chat_live: "Website live chat messages (full text in Telegram; reply to answer)",
  chat_client: "Client chat link messages, files, voice notes and missed calls (full text in Telegram; reply to answer)",
  quick: "Temporary forms: link first opened, documents uploaded (grouped), submitted, reopened to change, resubmitted",
  wabot: "WhatsApp & Telegram bot: a client asked something or needs a person (full text in Telegram; answer in admin)",
  leads: "Lead Desk: new lead, manager edits, comments, returned leads, files (CV), manager sign-ups (each with a lead card you can update)",
  invoice: "Invoices: email opened, invoice viewed, payment started, e-Transfer sent, payment received",
  mail: "New emails to the mailboxes listed below (sender, subject, short preview and a link to open the email)",
  inquiry: "Contact Us on the four job boards (which board and info@ mailbox, sender name, email and phone, subject, message preview)",
  dwell: "Website visitors who spend more than 60 seconds on one section of a page (page, section, location, device, source; at most 30 an hour; not your own browsing). Also a visit of 60 seconds or more on the four job boards, labelled with that board.",
  analytics: "Daily visitor report for WorkerPool and the four job boards (hits, unique visitors, top pages, geography). Admin → Job Network → 4-portal analytics can send the same report now.",
  scanner: "Profile Scanner: a pay link you sent from Telegram (/scan) is paid, or a free pass you sent is first used",
  review: "Final review: client opens the final file, certifies it as good to go, or asks for changes (with their notes)",
  student: "Student Pool: a new student profile (name, contact, education, English, study plans), with the time we promised to get back to them (1 working hour)",
  cards: "Card requests: client opens the card link for the first time, or sends their card details (name and purpose only; card details are never sent)",
  fstatus: "File status: a client asks for a status update on their submitted file (name, file and their message)",
  timers: "Important Timelines: a client's deadline is getting close (client's name, kind of timeline and date), at the times you set on each timer",
  personal: "Personal Timelines: one of your own events is coming up (event, kind and date), at the times you set on each event",
};
export const DEFAULT_MAILBOXES = ["info@workerpool.ca", "hello@workerpool.ca", "admin@workerpool.ca", "noreply@workerpool.ca"];
// The four job-board inboxes are always monitored. A saved mailbox list can still add or drop WorkerPool addresses.
export function portalInfoAddresses() {
  return boardList().map((b) => b.email);
}
export function boardForMailbox(mailbox) {
  const a = String(mailbox || "").trim().toLowerCase();
  return boardList().find((b) => b.email === a) || null;
}
export function mailboxList(saved) {
  const base = (saved ? String(saved).split(/[\s,;]+/) : DEFAULT_MAILBOXES).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const seen = new Set(base);
  return base.concat(portalInfoAddresses().filter((a) => !seen.has(a)));
}
const DEFAULT_OFF = new Set(["esign_all"]);
const UPLOAD_GAP = 15 * 60 * 1000;
export const LINK_HOURS = 24;
const HOOK_V = "10";   // raise when the webhook settings change (2: buttons for the CRM, 4: /form in the menu, 5: /form wording, 6: /invoice, 7: /tform, 8: /scan, 9: /flight, 10: /search, /notice, /notices), so it's set again

/* Secure document links in alerts. The link names one document (k=d) or one form's documents (k=i), expires after
   LINK_HOURS, and is signed so it can't be changed to reach another file. Opening it still needs the admin key
   (the /admin/doc/ page asks for it once per browser session). A destroyed or deleted document can't be opened. */
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function linkSig(env, k, id, exp) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("wp-doc-link|" + (env.LINK_SECRET || env.ADMIN_KEY || "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${k}|${id}|${exp}`))).slice(0, 32);
}
export async function docLink(env, k, id, hours = LINK_HOURS) {
  const exp = Math.floor(Date.now() / 1000) + hours * 3600;
  return `${site(env)}/admin/doc/?k=${k}&id=${encodeURIComponent(id)}&exp=${exp}&sig=${await linkSig(env, k, id, exp)}`;
}
// "ok", "expired" or "bad"
export async function checkLink(env, k, id, exp, sig) {
  if (!["d", "i", "c", "m", "q", "f", "l"].includes(k) || !id || !/^\d{9,11}$/.test(String(exp || "")) || !sig || !(env.LINK_SECRET || env.ADMIN_KEY)) return "bad";
  const want = await linkSig(env, k, id, exp);
  if (want.length !== String(sig).length) return "bad";
  let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ String(sig).charCodeAt(i);
  if (d) return "bad";
  return Number(exp) * 1000 < Date.now() ? "expired" : "ok";
}

const readyDbs = new WeakSet();
export async function ensureTg(env) {
  if (!env.DB || readyDbs.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_settings (k TEXT PRIMARY KEY, v TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_log (k TEXT PRIMARY KEY, at TEXT, n INTEGER DEFAULT 0)`),
    // which chat a bot message belongs to, so replying to it in Telegram answers that client
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_map (tg_id INTEGER PRIMARY KEY, kind TEXT, ref TEXT, created TEXT)`),
  ]);
  readyDbs.add(env.DB);
}
export async function tgSettings(env) {
  await ensureTg(env);
  const r = await env.DB.prepare(`SELECT k, v FROM tg_settings`).all();
  const s = Object.fromEntries(r.results.map((x) => [x.k, x.v]));
  let ev = {}; try { ev = JSON.parse(s.events || "{}"); } catch { /* default */ }
  const events = Object.fromEntries(Object.keys(EVENTS).map((k) => [k, k in ev ? !!ev[k] : !DEFAULT_OFF.has(k)]));
  return { token: env.TELEGRAM_BOT_TOKEN || s.token || "", tokenFromEnv: !!env.TELEGRAM_BOT_TOKEN, chat: s.chat_id || "", chatName: s.chat_name || "",
    mailboxes: mailboxList(s.mail_boxes),
    bot: s.bot_username || "", code: s.link_code || "", hook: s.hook_secret || "", hookCurrent: !!s.hook_secret && s.hook_v === HOOK_V, events, raw: s };
}
export async function tgSet(env, k, v) {
  await ensureTg(env);
  if (v == null) await env.DB.prepare(`DELETE FROM tg_settings WHERE k = ?1`).bind(k).run();
  else await env.DB.prepare(`INSERT INTO tg_settings (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(k, String(v)).run();
}
export async function tgApi(token, method, body) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body || {}), signal: AbortSignal.timeout(6000) });
    return await r.json();
  } catch (e) { return { ok: false, description: String(e && e.message || e) }; }
}
// Send one message to the linked chat. Never throws: alerts must not break the page that triggered them.
// Returns the Telegram message id (truthy) or false.
export async function tgSend(env, text, s, extra) {
  try {
    s = s || await tgSettings(env);
    if (!s.token || !s.chat) return false;
    const r = await tgApi(s.token, "sendMessage", { chat_id: s.chat, text: String(text).slice(0, 4000), disable_web_page_preview: true, ...(extra || {}) });
    return r.ok ? r.result.message_id || true : false;
  } catch { return false; }
}
const site = (env) => env.SITE_URL || "https://workerpool.ca";
const admin = (env, tab) => `${site(env)}/admin/${tab ? `  (${tab} tab)` : ""}`;
// Opens that one intake form in admin (asks for the admin key if the browser isn't signed in).
const formLink = (env, id) => `📋 Open the intake form:\n${site(env)}/admin/#intake=${id}`;

// Fire an alert for one of EVENTS if it's switched on. Returns quickly when alerts aren't set up.
export async function alert(env, event, text, opts = {}) {
  try {
    if (!env.DB) return false;
    if (!opts.esignOwner || opts.esignOwner === "admin") await adminEventText(env, event, text, opts.push || {});
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events[event]) return false;
    if (opts.esignOwner && opts.esignOwner !== "admin" && !s.events.esign_all) return false;
    return await tgSend(env, text, s);
  } catch { return false; }
}

/* ---- intake forms ---- */
export const intakeStarted = (env, { intakeId, who, form, firm }) =>
  alert(env, "start", `📝 Intake form started\n${who} – ${form}${firm ? `\nPartner: ${firm}` : ""}\n\n${intakeId ? formLink(env, intakeId) : admin(env, "Intake forms")}`);
export const intakeSubmitted = async (env, { intakeId, who, form, firm, pct, files, partial, resub, returned }) =>
  alert(env, "submit", `${partial ? "🟡" : "✅"} Intake form ${returned ? "returned (sections you sent back)" : resub ? "resubmitted" : "submitted"}${partial ? ` – partial, ${pct}%` : ""}\n${who} – ${form}${firm ? `\nPartner: ${firm}` : ""}\nFiles: ${files}\n\n${intakeId ? formLink(env, intakeId) : admin(env, "Intake forms")}${files && intakeId ? `\n📂 All documents (link works ${LINK_HOURS} h, needs admin key):\n${await docLink(env, "i", intakeId)}` : ""}`);
export const intakeReopened = (env, { intakeId, who, form }) =>
  alert(env, "reopen", `✏️ Client reopened a submitted form to make changes\n${who} – ${form}\n\n${intakeId ? formLink(env, intakeId) : admin(env, "Intake forms")}`);
// Uploads are grouped: the first file alerts at once; files in the next 15 minutes are counted and reported with the
// next upload after that (and the submit alert shows the total).
export async function intakeUploaded(env, { intakeId, docId, who, form, doc, total, requested }) {
  await adminEvent(env, "intake", { title: `📎 ${requested ? "Requested document uploaded" : "Document uploaded"}`, body: `${who} – ${form}\n${doc}\nFiles on this form: ${total}`,
    url: intakeId ? `/admin/#intake=${intakeId}` : "", group: { key: "up:" + intakeId, minutes: 15 } });
  try {
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events.upload) return false;
    const k = "up:" + intakeId, now = Date.now();
    const row = await env.DB.prepare(`SELECT at, n FROM tg_log WHERE k = ?1`).bind(k).first();
    if (row && now - Date.parse(row.at) < UPLOAD_GAP) {
      await env.DB.prepare(`UPDATE tg_log SET n = n + 1 WHERE k = ?1`).bind(k).run();
      return false;
    }
    const held = row ? row.n || 0 : 0;
    await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 0) ON CONFLICT(k) DO UPDATE SET at = excluded.at, n = 0`).bind(k, new Date(now).toISOString()).run();
    const more = held ? `\n(+${held} more file${held === 1 ? "" : "s"} uploaded since the last alert)` : "";
    const links = `\n\n${formLink(env, intakeId)}\n\nDocument links work ${LINK_HOURS} h and need your admin key:${docId ? `\n📄 Open this document:\n${await docLink(env, "d", docId)}` : ""}\n📂 All documents on this form:\n${await docLink(env, "i", intakeId)}`;
    return await tgSend(env, `📎 ${requested ? "Requested document uploaded" : "Document uploaded"}\n${who} – ${form}\n${doc}${more}\nFiles on this form: ${total}${links}`, s);
  } catch { return false; }
}

/* ---- eSign ---- */
export const esignSigned = (env, e, name) =>
  alert(env, "esign_signed", `✍️ ${name} signed\n"${e.title}"${e.owner !== "admin" ? `\nSender: ${e.owner_name}` : ""}\n${admin(env, "eSign")}`, { esignOwner: e.owner });
export const esignDone = (env, e) =>
  alert(env, "esign_done", `🎉 Envelope completed – everyone signed\n"${e.title}"${e.owner !== "admin" ? `\nSender: ${e.owner_name}` : ""}\n${admin(env, "eSign")}`, { esignOwner: e.owner });
export const esignDeclined = (env, e, name, reason) =>
  alert(env, "esign_declined", `❌ ${name} declined to sign\n"${e.title}"\nReason: ${String(reason || "").slice(0, 300)}\n${admin(env, "eSign")}`, { esignOwner: e.owner });

/* ---- chats → Telegram, and Telegram replies → chats ----
   Each client message is sent with its full text (DG chose this). Files, screenshots and voice notes are never sent:
   they arrive as secure 24-hour links (k=c live chat file, k=m client chat message) that need the admin key.
   Replying to a bot message (swipe left, or long-press → Reply) posts the reply into that client's chat.
   The bot learns about replies through a webhook (/api/alerts/hook) with a secret header; it is set automatically. */
export async function ensureHook(env, s) {
  try {
    s = s || await tgSettings(env);
    if (!s.token || !s.chat || s.hookCurrent) return s.hookCurrent;
    // Keep the secret we already have: two setups running at once (a webhook upgrade and the admin tab, say) then agree,
    // instead of Telegram keeping one new secret while we saved the other (which made every update fail).
    const secret = s.hook || [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (!s.hook) await tgSet(env, "hook_secret", secret);   // saved before Telegram is told, never after
    const r = await tgApi(s.token, "setWebhook", { url: `${site(env)}/api/alerts/hook`, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: !s.hook });
    if (!r.ok) return false;
    await tgSet(env, "hook_v", HOOK_V);
    await tgApi(s.token, "setMyCommands", { commands: [
      { command: "search", description: "Search everything: /search name, email or phone" },
      { command: "notice", description: "Email a client notice: /notice client name" },
      { command: "notices", description: "Latest client notices and who opened them" },
      { command: "new", description: "Add a CRM query (sends the form to fill)" },
      { command: "find", description: "Find a CRM contact: /find name or phone" },
      { command: "leads", description: "Lead Desk: /leads (open leads) or /leads name, phone, L-1001" },
      { command: "form", description: "Send an intake form link (/form, or /form name or phone)" },
      { command: "tform", description: "Temporary form: /tform client name, then tick sections and documents" },
      { command: "scan", description: "Profile Scanner link: /scan name free, or /scan name 4.99" },
      { command: "invoice", description: "Make an invoice (sends the form to fill)" },
      { command: "invoices", description: "Unpaid invoices, or /invoices name or number" },
      { command: "flight", description: "Flight search: /flight YEG DEL 15 Jan (add a return date for a return)" },
      { command: "help", description: "How to reply to chats and use the CRM" } ] });
    return true;
  } catch { return false; }
}
// Telegram is sending a secret we don't have (it got out of step): tell it ours again, at most once a minute.
// Safe even for a forged request: it can only make Telegram use the secret WorkerPool already has.
export async function repairHook(env, s, force) {
  try {
    if (!s.token || !s.chat || !s.hook) return false;
    const last = await env.DB.prepare(`SELECT at FROM tg_log WHERE k = 'hook-repair'`).first();
    if (!force && last && Date.now() - Date.parse(last.at) < 60000) return false;
    await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES ('hook-repair', ?1, 1) ON CONFLICT(k) DO UPDATE SET at = excluded.at, n = tg_log.n + 1`).bind(new Date().toISOString()).run();
    const r = await tgApi(s.token, "setWebhook", { url: `${site(env)}/api/alerts/hook`, secret_token: s.hook, allowed_updates: ["message", "callback_query"] });
    if (r.ok) await tgSet(env, "hook_v", HOOK_V);
    return !!r.ok;
  } catch { return false; }
}
// What Telegram says about delivering to our webhook (for the admin tab).
export async function hookInfo(s) {
  if (!s.token) return null;
  const r = await tgApi(s.token, "getWebhookInfo", {});
  if (!r.ok) return { error: r.description || "Telegram didn't answer." };
  const w = r.result || {};
  return { url: w.url || "", pending: w.pending_update_count || 0, lastError: w.last_error_message || "", lastErrorAt: w.last_error_date ? new Date(w.last_error_date * 1000).toISOString() : "" };
}
async function mapMsg(env, tgId, kind, ref) {
  if (!tgId || tgId === true) return;
  await env.DB.prepare(`INSERT OR REPLACE INTO tg_map (tg_id, kind, ref, created) VALUES (?1, ?2, ?3, ?4)`).bind(tgId, kind, ref, new Date().toISOString()).run();
}
async function chatOut(env, event, kind, ref, text, push = true) {
  if (push) await adminEventText(env, event, text, { tag: `${kind}:${ref}` });
  try {
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events[event]) return false;
    await ensureHook(env, s);
    const id = await tgSend(env, text, s);
    await mapMsg(env, id, kind, ref);
    return !!id;
  } catch { return false; }
}
const REPLY_HINT = "↩️ Reply to this message to answer";
// WorkerPool chats keep the original first line. A job-board chat names the board, its info@ mailbox and the sender.
export function liveChatHead(t, { isNew, voice } = {}) {
  const portal = t && t.source && t.source !== "workerpool";
  if (!portal) return `💬 ${(t && t.name) || "Visitor"} · website chat${isNew ? " (new)" : ""}${/^Intake form/.test((t && t.page) || "") ? `\n${t.page}` : ""}`;
  const board = boardBySlug(t.source);
  const label = t.source_name || (board && board.name) || chatSourceName(t.source);
  const host = t.source_host || (board && board.host) || "";
  const mailbox = (board && board.email) || "";
  const from = [t.name || "Visitor", t.email || "", t.phone || ""].filter(Boolean).join(" · ");
  const kind = voice ? "voice note" : "website chat";
  return `💬 ${label}${host ? ` · ${host}` : ""}\n${mailbox ? mailbox + "\n" : ""}From: ${from}\n${kind}${isNew ? " (new)" : ""}`;
}
export async function liveChatText(env, t, { text, where, fileId, voice, isNew }) {
  const file = fileId ? `\n${voice ? "🎤 Listen" : "📎 Open file"} (24 h, admin key):\n${await docLink(env, "c", fileId)}` : "";
  return `${liveChatHead(t, { isNew, voice })}\n\n${String(text || "").slice(0, 3000)}${where ? `\n\n📍 ${where}` : ""}${file}\n\n${REPLY_HINT}`;
}
export async function tgLiveChat(env, t, opts) {
  return chatOut(env, "chat_live", "live", t.id, await liveChatText(env, t, opts || {}));
}
export async function tgClientChat(env, link, { text, fileMsg, fileName, voice, call }) {
  const head = `💬 ${link.name || "Client"} · client chat${link.about ? `\n${link.about}` : ""}`;
  let bodyText = call ? "📞 Missed voice call. Call back from admin → Chats." : String(text || "").slice(0, 3000);
  if (fileMsg) bodyText = `${voice ? "🎤 Voice note" : `📎 ${fileName || "File"}`}${bodyText ? `\n${bodyText}` : ""}\n${voice ? "Listen" : "Open"} (24 h, admin key):\n${await docLink(env, "m", String(fileMsg))}`;
  return chatOut(env, "chat_client", "cc", link.id, `${head}\n\n${bodyText}\n\n${REPLY_HINT}`, !call);   // a missed call has its own notification (functions/api/cchat)
}

const HELP = `WorkerPool bot

🔍 Search everything
/search name, email or phone – CRM, intake and temporary forms, final reviews, card requests, leads, chats, eSign, file status, notices and partners. Or just send the name on its own.

📣 Client notices
/notice client name – pick the client, service and RCIC, then reply with your message. You see a preview first; it's only emailed when you tap ✅ Yes, send. Replies to the notice: subject: · more: · link: https://… | label · add: another client
/notices – the latest notices and who opened or confirmed them

💬 Chats: reply to a client's message (swipe left on it, or long-press → Reply) and type your answer. It goes into their WorkerPool chat. Text only; send files from admin.

👤 CRM
/new – the bot sends a form; fill it in and send it back to punch a query (matched to an existing person by phone, WhatsApp, Telegram or email)
/find name or phone – look up a contact
On a contact card: tap a status button, or reply to the card with
• a plain note
• call: / whatsapp: / telegram: / email: / meeting: … (logs that contact)
• status: retained
• service: study permit
• task: Call back tomorrow | about passport (dates: 2026-12-15, today, tomorrow, in 3 days)
• retained: $500 visitor record

📝 Intake forms
/form – pick the form type and form, then share the link with anyone
/form name or phone – the same, tied to a person (CRM, or "not in CRM" for a new name); you get the client's link with a Share button (Telegram or WhatsApp) and a WhatsApp button for their number. A CRM card's 📝 Send intake form button does the same. Links made for CRM contacts are saved on their history.

🗂 Temporary forms (no sign-up for the client)
/tform Client Name (email and phone optional) – tick sections (their documents are added too), untick single documents under 📎 Documents, or use a ⚡ quick pick; then ✅ Create link for the Share / WhatsApp buttons. Reply to the picker with q: your own question · doc: your own document · email: · phone: · days: 30 · note:

🔍 Profile Scanner
/scan name – buttons: 🎁 Free pass · $2.99 · $4.99 · $7.99 · ✏️ Other amount (reply with it)
/scan name free · /scan name 4.99 – straight to the link
Free = 30-day pass, no payment. A price = a one-use pay link at that price (card through Stripe, valid 30 days); you get an alert when it's paid. Share / WhatsApp buttons included.

🧾 Invoices
/invoice – the bot sends a form; fill it in (client, items, location for GST/HST) and send it back to make a draft
/invoices – unpaid invoices and totals · /invoices name, email or GOE-1001 – find one
On an invoice card: Email to client · Share link (Telegram / WhatsApp) · Reminder email · Paid in full (e-Transfer) · Void · Delete draft · Resend receipt (each asks Yes / Cancel first when it emails the client or records money). Reply to a card or an invoice alert with
• paid: 300 etransfer 2026-12-08 | note (or paid: full; cash, cheque, bank, card)
• email: name@mail.com · due: 2026-12-20 · remind

✈️ Flights
/flight YEG DEL 15 Jan – one way · /flight YEG DEL 15 Jan 10 Feb – return · city names work too (/flight Edmonton to Delhi 15 Jan)
You get every option with its price and full booking link: tickets on the day, self-transfer routes, two one-ways, cheaper days and nearby airports. Every link carries your Travelpayouts partner code (sub ID tgadmin), so bookings through them are credited.

📇 Lead Desk
/leads – open leads · /leads name, phone or L-1001 – find one
On a lead card: tap a status button (the manager is emailed), or reply with
• a plain note (internal, the manager doesn't see it)
• comment: … (the manager sees it and is emailed)
• sendback: what the manager needs to do
• status: in process | optional note
• fee: 1500 · paid: 500 e-transfer 2026-12-08 | note
• rcic: Name, R712345 (or rcic: none)`;
// Webhook from Telegram (only the linked chat is listened to).
export async function tgHook(env, request) {
  const s = await tgSettings(env);
  const got = request.headers.get("x-telegram-bot-api-secret-token") || "";
  let d = !s.hook || got.length !== s.hook.length ? 1 : 0;
  if (!d) for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ s.hook.charCodeAt(i);
  if (d) { await repairHook(env, s); return false; }
  let u; try { u = await request.json(); } catch { return true; }
  if (!s.hookCurrent) { await ensureHook(env, s); Object.assign(s, await tgSettings(env)); }   // older webhook (no buttons): upgrade it
  const say = (text, extra) => tgSend(env, text, s, typeof extra === "number" ? { reply_parameters: { message_id: extra, allow_sending_without_reply: true } } : extra);
  const io = { say, map: (id, kind, ref) => mapMsg(env, id, kind, ref),
    edit: (mid, text, extra) => tgApi(s.token, "editMessageText", { chat_id: s.chat, message_id: mid, text: String(text).slice(0, 4000), disable_web_page_preview: true, ...(extra || {}) }),
    answer: (id, text) => tgApi(s.token, "answerCallbackQuery", { callback_query_id: id, text: text || "" }) };
  const cb = u && u.callback_query;
  if (cb) {   // a button on a CRM card, a lead card, or a /find or /leads list
    if (!cb.message || String(cb.message.chat.id) !== String(s.chat)) { await io.answer(cb.id, ""); return true; }
    if (/^l[sc]:/.test(cb.data || "")) { const ld = await import("./_tg_leads.js"); await ld.onLeadButton(env, cb.data, cb, io); return true; }
    if (/^sc:/.test(cb.data || "")) { const sc = await import("./_tg_scan.js"); await sc.onScanButton(env, cb.data, cb, io); return true; }
    if (/^q[mbpdtcx]:/.test(cb.data || "")) { const tq = await import("./_tg_quick.js"); await tq.onTformButton(env, cb.data, cb, io); return true; }
    if (/^gs:/.test(cb.data || "")) { const gs = await import("./_tg_search.js"); await gs.onSearchButton(env, cb.data, cb, io); return true; }
    if (/^n[a-z]:/.test(cb.data || "")) { const nt = await import("./_tg_notices.js"); await nt.onNoticeButton(env, cb.data, cb, io); return true; }
    if (/^i[va]:/.test(cb.data || "")) { const iv = await import("./_tg_invoices.js"); await iv.onInvoiceButton(env, cb.data, cb, io); return true; }
    if (/^f[pgf]:/.test(cb.data || "")) { const fm = await import("./_tg_forms.js"); await fm.onFormButton(env, cb.data, cb, io); return true; }
    const crm = await import("./_tg_crm.js");
    await crm.onButton(env, cb.data, cb, io);
    return true;
  }
  const msg = u && u.message;
  if (!msg || !msg.chat || String(msg.chat.id) !== String(s.chat)) return true;
  const text = String(msg.text || "").trim();
  if (/^\/(start|help)\b/.test(text)) { await say(HELP); return true; }
  if (/^\/(search|s)\b/i.test(text)) { const gs = await import("./_tg_search.js"); await gs.onSearch(env, text.replace(/^\/(search|s)(@\w+)?/i, ""), io); return true; }
  if (/^\/notices\b/i.test(text)) { const nt = await import("./_tg_notices.js"); await nt.onNotices(env, io); return true; }
  if (/^\/notice\b/i.test(text)) { const nt = await import("./_tg_notices.js"); await nt.onNotice(env, text.replace(/^\/notice(@\w+)?/i, ""), io); return true; }
  if (/^\/new\b/i.test(text)) { const crm = await import("./_tg_crm.js"); await crm.onNew(env, text, io); return true; }
  if (/^\/(scan|scanner)\b/i.test(text)) { const sc = await import("./_tg_scan.js"); await sc.onScan(env, text.replace(/^\/(scan|scanner)(@\w+)?/i, ""), io); return true; }
  if (/^\/(tform|temp|quick)\b/i.test(text)) { const tq = await import("./_tg_quick.js"); await tq.onTform(env, text.replace(/^\/(tform|temp|quick)(@\w+)?/i, ""), io); return true; }
  if (/^\/invoices\b/i.test(text)) { const iv = await import("./_tg_invoices.js"); await iv.onInvoices(env, text.replace(/^\/invoices(@\w+)?/i, ""), io); return true; }
  if (/^\/invoice\b/i.test(text)) { const iv = await import("./_tg_invoices.js"); await iv.onInvoice(env, text, io); return true; }
  if (/^\/forms?\b/i.test(text)) { const fm = await import("./_tg_forms.js"); await fm.onForm(env, text.replace(/^\/forms?(@\w+)?/i, ""), io); return true; }
  if (/^\/leads?\b/i.test(text)) { const ld = await import("./_tg_leads.js"); await ld.onLeadFind(env, text.replace(/^\/leads?(@\w+)?/i, ""), io); return true; }
  if (/^\/(find|crm)\b/i.test(text)) { const crm = await import("./_tg_crm.js"); await crm.onFind(env, text.replace(/^\/(find|crm)(@\w+)?/i, ""), io); return true; }
  if (/^\/(flights?|fly)\b/i.test(text)) {
    const fl = await import("./_tg_flights.js");
    await fl.runFlight(env, text.replace(/^\/(flights?|fly)(@\w+)?/i, ""), { send: (t) => say(t), edit: (id, t) => io.edit(id, t), sub: "tgadmin", admin: true });
    return true;
  }
  const to = msg.reply_to_message && await env.DB.prepare(`SELECT kind, ref FROM tg_map WHERE tg_id = ?1`).bind(msg.reply_to_message.message_id).first();
  // A name, email or phone sent on its own is a search; anything longer was probably meant as a reply.
  if (!to && !msg.reply_to_message && text && text.length <= 60 && !/^\/|\n/.test(text)) { const gs = await import("./_tg_search.js"); if (await gs.onSearch(env, text, io, true)) return true; }
  if (!to) { await say("Who is this for? Reply to a client's message or a CRM card (swipe left on it, or long-press → Reply). /new adds a CRM query, /search looks anyone up, /notice emails a client notice, /form sends an intake form.", msg.message_id); return true; }
  if (!text) { await say("Only text goes through Telegram. Send files and voice notes from admin.", msg.message_id); return true; }
  if (to.kind === "nt") { const nt = await import("./_tg_notices.js"); await nt.onNoticeReply(env, to.ref, text, io, msg.message_id); return true; }
  if (to.kind === "scan") { const sc = await import("./_tg_scan.js"); await sc.onScanReply(env, to.ref, text, io, msg.message_id); return true; }
  if (to.kind === "qd") { const tq = await import("./_tg_quick.js"); await tq.onTformReply(env, to.ref, text, io, msg.message_id); return true; }
  if (to.kind === "inv") { const iv = await import("./_tg_invoices.js"); await iv.onInvoiceReply(env, to.ref, text, io, msg.message_id); return true; }
  if (to.kind === "lead") { const ld = await import("./_tg_leads.js"); await ld.onLeadReply(env, to.ref, text, io, msg.message_id); return true; }
  if (to.kind === "crm") { const crm = await import("./_tg_crm.js"); await crm.onCardReply(env, to.ref, text, io, msg.message_id); return true; }
  const core = await import("./_chat_core.js");
  const r = to.kind === "live" ? await core.liveReply(env, to.ref, text.slice(0, 2000)) : await core.ccReply(env, to.ref, text.slice(0, 4000));
  if (r.error) { await say("⚠️ Not sent. " + r.error, msg.message_id); return true; }
  const ok = await say(`✓ Sent to ${r.name || "the client"}${r.emailed ? " (they're away, so they were emailed too)" : ""}`, msg.message_id);
  await mapMsg(env, ok, to.kind, to.ref);   // replying to the confirmation also reaches the same client
  return true;
}

/* ---- invoices and mail ---- */
const money = (c, cur) => `$${((c || 0) / 100).toFixed(2)}${cur && cur !== "CAD" ? " " + cur : ""}`;
// Repeats of the same kind of event on one invoice are grouped: at most one alert per 30 minutes (payments always alert).
export async function tgInvoice(env, inv, type, headline, where) {
  const bal0 = (inv.total_cents || 0) - (inv.paid_cents || 0);
  await adminEvent(env, "invoices", { title: `🧾 ${headline}`, body: `Invoice ${inv.number} · ${inv.client_name || "client"}\nTotal ${money(inv.total_cents, inv.currency)}${bal0 > 0 ? ` · balance ${money(bal0, inv.currency)}` : " · paid in full"}${where ? `\n📍 ${where}` : ""}`,
    url: `/admin/invoices/#${inv.id}`, tag: "inv:" + inv.id, group: type === "paid" || type === "etransfer_claimed" ? null : { key: `inv:${inv.id}:${type}`, minutes: 30 } });
  try {
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events.invoice) return false;
    if (type !== "paid" && type !== "etransfer_claimed") {
      const k = `inv:${inv.id}:${type}:${headline.slice(0, 12)}`, row = await env.DB.prepare(`SELECT at FROM tg_log WHERE k = ?1`).bind(k).first();
      if (row && Date.now() - Date.parse(row.at) < 30 * 60000) return false;
      await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 1) ON CONFLICT(k) DO UPDATE SET at = excluded.at, n = tg_log.n + 1`).bind(k, new Date().toISOString()).run();
    }
    const bal = (inv.total_cents || 0) - (inv.paid_cents || 0);
    const id = await tgSend(env, `🧾 ${headline}\nInvoice ${inv.number} · ${inv.client_name || "client"}\nTotal ${money(inv.total_cents, inv.currency)} · paid ${money(inv.paid_cents, inv.currency)}${bal > 0 ? ` · balance ${money(bal, inv.currency)}` : " · paid in full"}${where ? `\n📍 ${where}` : ""}\n\n🔗 Open the invoice (admin key):\n${site(env)}/admin/invoices/#${inv.id}\n↩️ Reply paid: 300 etransfer, or remind`, s,
      { reply_markup: { inline_keyboard: [[{ text: "🧾 Invoice card", callback_data: `iv:${inv.id}` }]] } });
    await mapMsg(env, id, "inv", inv.id);   // replying to the alert works like replying to the card
    return !!id;
  } catch { return false; }
}
// A new email in one of the chosen mailboxes (not spam or trash). Shows sender, subject and a short preview;
// the link opens the whole email (with attachments) in admin → Mail and needs the admin key.
// WorkerPool mailboxes keep this exact wording. A job-board inbox adds the board name above the mailbox.
export function formatMailAlert(env, m) {
  const prev = String(m.snippet || "").replace(/\s+/g, " ").trim();
  const from = m.fromName ? `${m.fromName} <${m.from}>` : m.from;
  const subject = m.subject || "(no subject)";
  const snippet = prev ? `\n\n${prev.slice(0, 280)}${prev.length > 280 ? "…" : ""}` : "";
  const atts = m.atts ? `\n📎 ${m.atts} attachment${m.atts === 1 ? "" : "s"}` : "";
  const link = `${site(env)}/admin/mail/#inbox/${m.mailbox}/${m.thread || ""}`;
  const board = boardForMailbox(m.mailbox);
  if (!board) return `📧 New email to ${m.mailbox}\nFrom: ${from}\nSubject: ${subject}${snippet}${atts}\n\n🔗 Open the full email (admin key):\n${link}`;
  return `📧 New email · ${board.name}\nMailbox: ${m.mailbox}\nFrom: ${from}\nSubject: ${subject}${snippet}${atts}\n\n🔗 Admin → Mail (admin key):\n${link}`;
}
export async function tgMail(env, m) {
  try {
    const s = await tgSettings(env);
    if (m.folder !== "spam" && m.folder !== "trash" && s.mailboxes.includes(String(m.mailbox || "").toLowerCase()))
      await adminEventText(env, "mail", formatMailAlert(env, m), { tag: "mail:" + (m.thread || m.mailbox) });
    if (!s.token || !s.chat || !s.events.mail) return false;
    if (m.folder === "spam" || m.folder === "trash") return false;
    if (!s.mailboxes.includes(String(m.mailbox || "").toLowerCase())) return false;
    return !!(await tgSend(env, formatMailAlert(env, m), s));
  } catch { return false; }
}
// Contact Us on a job board. The board name and its info@ address are in the first lines.
export function formatInquiryAlert(env, row) {
  const board = boardBySlug(row.portal) || { name: row.portal || "Job board", email: "", host: "" };
  const prev = String(row.message || "").replace(/\s+/g, " ").trim();
  const from = `${row.name || "Someone"}${row.email ? ` <${row.email}>` : ""}${row.phone ? ` · ${row.phone}` : ""}`;
  const snippet = prev ? `\n\n${prev.slice(0, 280)}${prev.length > 280 ? "…" : ""}` : "";
  return `✉️ Contact Us · ${board.name}\n${board.email || row.portal || ""}\nFrom: ${from}\nSubject: ${row.subject || "(no subject)"}${snippet}\n\n🔗 Admin → Job Network → Inquiries:\n${site(env)}/admin/  (Job Network tab)`;
}
export async function tgInquiry(env, row) {
  try { return await alert(env, "inquiry", formatInquiryAlert(env, row)); }
  catch { return false; }
}

/* ---- temporary forms (admin → Temporary forms) ---- */
function ioFor(env, s) {
  return { say: (text, extra) => tgSend(env, text, s, typeof extra === "number" ? { reply_parameters: { message_id: extra, allow_sending_without_reply: true } } : extra),
    map: (id, kind, ref) => mapMsg(env, id, kind, ref) };
}
// kind: opened · upload · submit · reopen.  q = the quick_forms row; extra = { doc, docId, total, partial, pct, resub, files, missing }
export async function tgQuick(env, q, kind, extra = {}) {
  try {
    const qt = (() => { try { return JSON.parse(q.spec || "{}").title || "Temporary form"; } catch { return "Temporary form"; } })();
    const qh = { opened: "👀 Temporary form link opened", reopen: "✏️ Temporary form reopened to make changes", upload: "📎 Document uploaded (temporary form)",
      submit: extra.resub ? "🔁 Temporary form resubmitted with changes" : extra.partial ? `🟡 Temporary form submitted – partial, ${extra.pct}%` : "✅ Temporary form submitted" }[kind];
    if (qh) await adminEvent(env, "quick", { title: qh, body: `${q.name || "Client"} – ${qt}${kind === "upload" && extra.doc ? "\n" + extra.doc : ""}`, url: `/admin/#quick=${q.id}`,
      group: kind === "upload" ? { key: "qup:" + q.id, minutes: 15 } : null });
  } catch { /* notifications never break the form */ }
  try {
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events.quick) return false;
    const title = (() => { try { return JSON.parse(q.spec || "{}").title || "Temporary form"; } catch { return "Temporary form"; } })();
    const who = `${q.name || "Client"} – ${title}`, open = `📋 Open the form:\n${site(env)}/admin/#quick=${q.id}`;
    const all = async () => `📂 All documents (24 h, admin key):\n${await docLink(env, "f", q.id)}`;
    if (kind === "upload") {   // grouped like intake uploads: one alert per form every 15 minutes
      const k = "qup:" + q.id, now = Date.now(), row = await env.DB.prepare(`SELECT at, n FROM tg_log WHERE k = ?1`).bind(k).first();
      if (row && now - Date.parse(row.at) < UPLOAD_GAP) { await env.DB.prepare(`UPDATE tg_log SET n = n + 1 WHERE k = ?1`).bind(k).run(); return false; }
      const held = row ? row.n || 0 : 0;
      await env.DB.prepare(`INSERT INTO tg_log (k, at, n) VALUES (?1, ?2, 0) ON CONFLICT(k) DO UPDATE SET at = excluded.at, n = 0`).bind(k, new Date(now).toISOString()).run();
      return !!(await tgSend(env, `📎 Document uploaded (temporary form)\n${who}\n${extra.doc || ""}${held ? `\n(+${held} more since the last alert)` : ""}\nFiles on this form: ${extra.total}\n\n${open}\n📄 This document (24 h, admin key):\n${await docLink(env, "q", extra.docId)}\n${await all()}`, s));
    }
    const head = { opened: "👀 Temporary form link opened for the first time", reopen: "✏️ Client reopened a submitted temporary form to make changes",
      submit: extra.resub ? "🔁 Temporary form resubmitted with changes" : extra.partial ? `🟡 Temporary form submitted – partial, ${extra.pct}%` : "✅ Temporary form submitted" }[kind];
    if (!head) return false;
    const tail = kind === "submit" ? `\nFiles: ${extra.files}${extra.missing ? ` · ${extra.missing} item(s) still missing` : ""}\n\n${open}${extra.files ? "\n" + await all() : ""}` : `\n\n${open}`;
    return !!(await tgSend(env, `${head}\n${who}${tail}`, s));
  } catch { return false; }
}

/* ---- Card requests ---- */
// kind: opened · submitted. Only the client's name, the purpose and an admin link: never any card or contact details.
export async function tgCard(env, r, kind) {
  const head = { opened: "👀 Card request link opened", submitted: "💳 Card details received (encrypted)" }[kind];
  if (!head) return false;
  return alert(env, "cards", `${head}\n${r.name || r.holder || "Client"} – ${r.purpose || "Payment"}${r.amount ? ` (${r.amount})` : ""}\n\n💳 Open the card request (vault passphrase needed to copy):\n${site(env)}/admin/#cards=${r.id}`);
}

/* ---- Final review ---- */
// kind: opened · approve · changes.  r = the fr_reviews row; resp = { name, comments, docComments, docs, files } for answers.
export async function tgReview(env, r, kind, resp) {
  const rh = { opened: "👀 Final review opened", approve: "✅ Final file certified: good to go", changes: "✏️ Changes requested on the final file" }[kind];
  if (rh) await adminEvent(env, "review", { title: rh, body: `${r.client_name || "Client"} – ${r.title || "Final file"}${resp && resp.comments ? "\n" + String(resp.comments).slice(0, 200) : ""}`, url: `/admin/#review=${r.id}` });
  try {
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events.review) return false;
    const who = `${r.client_name || "Client"} – ${r.title || "Final file"}${r.round > 1 ? ` (version ${r.round})` : ""}`;
    const open = `📋 Open in admin:\n${site(env)}/admin/#review=${r.id}`;
    if (kind === "opened") return !!(await tgSend(env, `👀 Final review opened\n${who}\n\n${open}`, s));
    if (kind === "approve") return !!(await tgSend(env, `✅ Final file certified: good to go\n${who}\nSigned: ${resp.name}\nDocuments viewed: ${resp.docs.length}\n\n${open}`, s));
    if (kind === "changes") {
      const notes = Object.entries(resp.docComments || {}).map(([id, c]) => `• ${(resp.docs.find((d) => d.id === id) || {}).name || "Document"}: ${c}`).join("\n");
      const body = [notes, resp.comments ? `Comments: ${resp.comments}` : ""].filter(Boolean).join("\n").slice(0, 2500);
      return !!(await tgSend(env, `✏️ Changes requested on the final file\n${who}\nSigned: ${resp.name}\n\n${body}${resp.files.length ? `\n📎 ${resp.files.length} file(s) attached (open in admin)` : ""}\n\n${open}`, s));
    }
    return false;
  } catch { return false; }
}

/* ---- Lead Desk ---- */
// Sends the lead card (with status buttons) under a headline; replying to it updates the lead.
export async function tgLead(env, leadId, headline, extra = {}) {
  await adminEvent(env, "leads", { title: headline.split("\n")[0].slice(0, 120), body: [headline.split("\n").slice(1).join("\n"), extra.text ? `“${String(extra.text).slice(0, 300)}”` : ""].filter(Boolean).join("\n"),
    url: `/admin/#leads=${leadId}`, tag: "lead:" + leadId });
  try {
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events.leads) return false;
    await ensureHook(env, s);
    const ld = await import("./_tg_leads.js");
    const head = headline + (extra.text ? `\n“${String(extra.text).slice(0, 1200)}”` : "") + (extra.fileId ? `\n📄 Open the file (24 h, admin key):\n${await docLink(env, "l", extra.fileId)}` : "");
    return !!(await ld.showLead(env, leadId, ioFor(env, s), head));
  } catch { return false; }
}
export async function tgLeadManager(env, text) {
  await adminEvent(env, "leads", { title: `📇 ${String(text).split("\n")[0].slice(0, 110)}`, body: String(text).split("\n").slice(1).join("\n") });
  try {
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events.leads) return false;
    return !!(await tgSend(env, `📇 ${text}\n\n${site(env)}/admin/  (Lead Desk tab)`, s));
  } catch { return false; }
}
