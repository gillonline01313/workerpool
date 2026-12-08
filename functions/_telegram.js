/* Phone alerts through a Telegram bot (admin → Phone alerts).
   The admin makes a bot with @BotFather, pastes its token, then opens the bot from the link the tab shows
   (t.me/<bot>?start=<code>) so the bot learns which chat to write to. Alerts are short: who, which form or envelope,
   and a link to admin. No answers, documents or contact details are ever sent to Telegram.
   Token: the TELEGRAM_BOT_TOKEN variable if set, otherwise the one saved from the tab (in D1, admin-only).
   Tables (created automatically): tg_settings (k, v) and tg_log (k, at, n) for grouping uploads. */

export const EVENTS = {
  start: "Client starts an intake form",
  upload: "Client uploads documents (grouped: one alert per form every 15 minutes)",
  submit: "Client submits an intake form (full, partial, updated or returned sections)",
  reopen: "Client reopens a submitted form to make changes",
  esign_signed: "Someone signs an eSign envelope",
  esign_done: "eSign envelope completed (everyone signed)",
  esign_declined: "Someone declines to sign",
  esign_all: "Include eSign envelopes sent by subscribers (not only admin's)",
};
const DEFAULT_OFF = new Set(["esign_all"]);
const UPLOAD_GAP = 15 * 60 * 1000;

let ready = false;
export async function ensureTg(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_settings (k TEXT PRIMARY KEY, v TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_log (k TEXT PRIMARY KEY, at TEXT, n INTEGER DEFAULT 0)`),
  ]);
  ready = true;
}
export async function tgSettings(env) {
  await ensureTg(env);
  const r = await env.DB.prepare(`SELECT k, v FROM tg_settings`).all();
  const s = Object.fromEntries(r.results.map((x) => [x.k, x.v]));
  let ev = {}; try { ev = JSON.parse(s.events || "{}"); } catch { /* default */ }
  const events = Object.fromEntries(Object.keys(EVENTS).map((k) => [k, k in ev ? !!ev[k] : !DEFAULT_OFF.has(k)]));
  return { token: env.TELEGRAM_BOT_TOKEN || s.token || "", tokenFromEnv: !!env.TELEGRAM_BOT_TOKEN, chat: s.chat_id || "", chatName: s.chat_name || "",
    bot: s.bot_username || "", code: s.link_code || "", events, raw: s };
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
export async function tgSend(env, text, s) {
  try {
    s = s || await tgSettings(env);
    if (!s.token || !s.chat) return false;
    const r = await tgApi(s.token, "sendMessage", { chat_id: s.chat, text: String(text).slice(0, 3500), disable_web_page_preview: true });
    return !!r.ok;
  } catch { return false; }
}
const site = (env) => env.SITE_URL || "https://workerpool.ca";
const admin = (env, tab) => `${site(env)}/admin/${tab ? `  (${tab} tab)` : ""}`;

// Fire an alert for one of EVENTS if it's switched on. Returns quickly when alerts aren't set up.
export async function alert(env, event, text, opts = {}) {
  try {
    if (!env.DB) return false;
    const s = await tgSettings(env);
    if (!s.token || !s.chat || !s.events[event]) return false;
    if (opts.esignOwner && opts.esignOwner !== "admin" && !s.events.esign_all) return false;
    return await tgSend(env, text, s);
  } catch { return false; }
}

/* ---- intake forms ---- */
export const intakeStarted = (env, { who, form, firm }) =>
  alert(env, "start", `📝 Intake form started\n${who} – ${form}${firm ? `\nPartner: ${firm}` : ""}\n${admin(env, "Intake forms")}`);
export const intakeSubmitted = (env, { who, form, firm, pct, files, partial, resub, returned }) =>
  alert(env, "submit", `${partial ? "🟡" : "✅"} Intake form ${returned ? "returned (sections you sent back)" : resub ? "resubmitted" : "submitted"}${partial ? ` – partial, ${pct}%` : ""}\n${who} – ${form}${firm ? `\nPartner: ${firm}` : ""}\nFiles: ${files}\n${admin(env, "Intake forms")}`);
export const intakeReopened = (env, { who, form }) =>
  alert(env, "reopen", `✏️ Client reopened a submitted form to make changes\n${who} – ${form}\n${admin(env, "Intake forms")}`);
// Uploads are grouped: the first file alerts at once; files in the next 15 minutes are counted and reported with the
// next upload after that (and the submit alert shows the total).
export async function intakeUploaded(env, { intakeId, who, form, doc, total, requested }) {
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
    return await tgSend(env, `📎 ${requested ? "Requested document uploaded" : "Document uploaded"}\n${who} – ${form}\n${doc}${more}\nFiles on this form: ${total}\n${admin(env, "Intake forms")}`, s);
  } catch { return false; }
}

/* ---- eSign ---- */
export const esignSigned = (env, e, name) =>
  alert(env, "esign_signed", `✍️ ${name} signed\n"${e.title}"${e.owner !== "admin" ? `\nSender: ${e.owner_name}` : ""}\n${admin(env, "eSign")}`, { esignOwner: e.owner });
export const esignDone = (env, e) =>
  alert(env, "esign_done", `🎉 Envelope completed – everyone signed\n"${e.title}"${e.owner !== "admin" ? `\nSender: ${e.owner_name}` : ""}\n${admin(env, "eSign")}`, { esignOwner: e.owner });
export const esignDeclined = (env, e, name, reason) =>
  alert(env, "esign_declined", `❌ ${name} declined to sign\n"${e.title}"\nReason: ${String(reason || "").slice(0, 300)}\n${admin(env, "eSign")}`, { esignOwner: e.owner });
