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
export const LINK_HOURS = 24;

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
  if (!(k === "d" || k === "i") || !id || !/^\d{9,11}$/.test(String(exp || "")) || !sig || !(env.LINK_SECRET || env.ADMIN_KEY)) return "bad";
  const want = await linkSig(env, k, id, exp);
  if (want.length !== String(sig).length) return "bad";
  let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ String(sig).charCodeAt(i);
  if (d) return "bad";
  return Number(exp) * 1000 < Date.now() ? "expired" : "ok";
}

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
// Opens that one intake form in admin (asks for the admin key if the browser isn't signed in).
const formLink = (env, id) => `📋 Open the intake form:\n${site(env)}/admin/#intake=${id}`;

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
export const intakeStarted = (env, { intakeId, who, form, firm }) =>
  alert(env, "start", `📝 Intake form started\n${who} – ${form}${firm ? `\nPartner: ${firm}` : ""}\n\n${intakeId ? formLink(env, intakeId) : admin(env, "Intake forms")}`);
export const intakeSubmitted = async (env, { intakeId, who, form, firm, pct, files, partial, resub, returned }) =>
  alert(env, "submit", `${partial ? "🟡" : "✅"} Intake form ${returned ? "returned (sections you sent back)" : resub ? "resubmitted" : "submitted"}${partial ? ` – partial, ${pct}%` : ""}\n${who} – ${form}${firm ? `\nPartner: ${firm}` : ""}\nFiles: ${files}\n\n${intakeId ? formLink(env, intakeId) : admin(env, "Intake forms")}${files && intakeId ? `\n📂 All documents (link works ${LINK_HOURS} h, needs admin key):\n${await docLink(env, "i", intakeId)}` : ""}`);
export const intakeReopened = (env, { intakeId, who, form }) =>
  alert(env, "reopen", `✏️ Client reopened a submitted form to make changes\n${who} – ${form}\n\n${intakeId ? formLink(env, intakeId) : admin(env, "Intake forms")}`);
// Uploads are grouped: the first file alerts at once; files in the next 15 minutes are counted and reported with the
// next upload after that (and the submit alert shows the total).
export async function intakeUploaded(env, { intakeId, docId, who, form, doc, total, requested }) {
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
