// What a partner firm did in its portal, for troubleshooting (admin → Partners → firm → Activity).
// A paying firm's clients are private (functions/_scope.js), so nothing here can identify one: no client names, emails,
// messages, file names or answers. Only the action, when, whether it worked, the error the firm saw, and the device.
//   logPortal(request, env, response)   every portal request (functions/_middleware.js): changes, downloads and errors
//   firmLog(env, pid, …)                one line (sign-in, wrong password, password reset, an error on the firm's screen)
//   firmActivity(env, p)                those lines + the history already in the other tables, newest first, and checks
// The same thing again within 10 minutes is counted on one line. Lines are deleted after 90 days.
import { sha256hex } from "./_lib.js";
import { partnerToken } from "./_partners.js";
import { FORMS } from "../assets/intake-config.js";
import { TOOLS, PLANS } from "./_ptools.js";

const KEEP_DAYS = 90, SAME_MIN = 10;
let ready = false;
export async function firmLogTable(env) {
  if (ready) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS partner_activity (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id TEXT NOT NULL, at TEXT NOT NULL, last TEXT NOT NULL,
    n INTEGER DEFAULT 1, what TEXT NOT NULL, status INTEGER, detail TEXT, dev TEXT)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS partner_activity_p ON partner_activity (partner_id, last)`).run();
  ready = true;
}
// Errors are our own sentences, but a few carry a file or client name: anything quoted, any file name, email, link or long number goes.
export const scrub = (s) => String(s || "").replace(/(Not opened yet: ).*$/s, "$1[documents]").replace(/^.{1,200}? was removed from storage\.$/s, "[file] was removed from storage.")
  .replace(/https?:\/\/\S+/g, "[link]").replace(/\S+@\S+\.\w+/g, "[email]").replace(/[“"][^”"]{0,200}[”"]/g, "[name]")
  .replace(/[^\s,;:]+\.(pdf|docx?|xlsx?|jpe?g|png|heic|webp|zip)\b/gi, "[file]").replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]").replace(/\s+/g, " ").trim().slice(0, 240);
export function deviceOf(request) {
  const u = request.headers.get("user-agent") || "";
  const os = /iPhone|iPad/.test(u) ? "iPhone/iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS/.test(u) ? "Mac" : /CrOS/.test(u) ? "Chromebook" : /Linux/.test(u) ? "Linux" : "";
  const br = /Edg/.test(u) ? "Edge" : /SamsungBrowser/.test(u) ? "Samsung Internet" : /Firefox|FxiOS/.test(u) ? "Firefox" : /Chrome|CriOS/.test(u) ? "Chrome" : /Safari/.test(u) ? "Safari" : "";
  return [os, br].filter(Boolean).join(" · ");
}
export async function firmLog(env, pid, what, { status = 200, detail = "", request = null, same = SAME_MIN } = {}) {
  try {
    await firmLogTable(env);
    const t = new Date(), now = t.toISOString(), d = scrub(detail), dev = request ? deviceOf(request) : "";
    const r = await env.DB.prepare(`UPDATE partner_activity SET n = n + 1, last = ?1 WHERE id = (SELECT id FROM partner_activity WHERE partner_id = ?2 AND what = ?3 AND status = ?4 AND detail = ?5 AND dev = ?6 AND last > ?7 ORDER BY id DESC LIMIT 1)`)
      .bind(now, pid, what, status, d, dev, new Date(t - same * 6e4).toISOString()).run();
    if (r.meta && r.meta.changes) return;
    await env.DB.prepare(`INSERT INTO partner_activity (partner_id, at, last, n, what, status, detail, dev) VALUES (?1, ?2, ?2, 1, ?3, ?4, ?5, ?6)`).bind(pid, now, what, status, d, dev).run();
    if (Math.random() < 0.02) await env.DB.prepare(`DELETE FROM partner_activity WHERE last < ?1`).bind(new Date(t - KEEP_DAYS * 864e5).toISOString()).run();
  } catch (e) { console.error("firm log", e && e.message); }
}

const AREA = /^\/api\/(partners|(?:quick|review|cards|fstatus)\/admin|esign\/partner|payroll\/firm|gdrive)\/([a-z0-9/_-]*)$/i;
const OWN = /^partners\/(admin\/|login|logout|forgot|reset|setup-info|signup|prices|oops)/;   // logged where they happen, or not the firm's
const HAS_ROW = new Set(["partners/link", "partners/paid", "quick/create", "cards/create", "fstatus/create"]);   // worked: already in the history from the tool's own table
const GETS = /(^|\/)(zip|doc|final|cert|drive-doc|sheets)$/;   // downloads and views
export const portalRoute = (path) => { const m = AREA.exec(path); if (!m) return null; const w = `${m[1].split("/")[0]}/${m[2]}`.replace(/\/$/, "");
  return OWN.test(w) ? null : w.split("/").map((x, i) => (i > 1 && (x.length > 20 || /\d/.test(x)) ? "…" : x)).join("/").slice(0, 80); };
export function wantsLog(request) { return !request.headers.get("x-admin-key") && !!partnerToken(request) && !!portalRoute(new URL(request.url).pathname); }
export async function logPortal(request, env, response) {
  const what = portalRoute(new URL(request.url).pathname), bad = response.status >= 400, read = request.method === "GET";
  const opened = what === "partners/me" && read;
  if (!bad && (HAS_ROW.has(what) || (read && !opened && !GETS.test(what)))) return;
  let detail = "";
  if (bad) { try { detail = (await response.json()).error || ""; } catch (e) {} }
  // the session's firm, also when it just ended (that's what a "Sign in again" error is about)
  const s = await env.DB.prepare(`SELECT partner_id FROM partner_sessions WHERE token_hash = ?1`).bind(await sha256hex(partnerToken(request))).first();
  if (s) await firmLog(env, s.partner_id, what, { status: response.status, detail, request, same: opened ? 30 : SAME_MIN });
}

/* ---------- what each line says ---------- */
const AREAS = { partners: "Portal", quick: "Temporary form", review: "Final review", cards: "Card request", fstatus: "File status", esign: "eSign", payroll: "Payroll", gdrive: "Google Drive" };
const SAY = {
  "partners/me": "Opened the portal", "partners/login": "Signed in", "partners/login-bad": "Sign-in failed", "partners/forgot": "Asked for a password reset link", "partners/reset": "Set a new password",
  "partners/screen": "Error on the firm's screen", "partners/link": "Create a client link", "partners/link-off": "Turned off a client link", "partners/checkout": "Started a card payment for credits",
  "partners/plan-checkout": "Started a card payment for a monthly plan", "partners/plan-cancel": "Cancelled a monthly plan", "partners/paid": "Payment check", "partners/profile": "Changed account details",
  "partners/message": "Sent a client message", "partners/zip": "Downloaded a client's complete file", "partners/doc": "Opened a client document", "partners/item": "Opened a client form", "partners/status": "Changed a form's status",
  "partners/unlock": "Reopened a client form", "partners/return": "Sent sections back to a client", "partners/return-remind": "Reminded a client about sections", "partners/return-cancel": "Withdrew sections sent back",
  "partners/destroy": "Deleted a form's uploaded documents", "partners/unseen": "Marked a form as new", "partners/access-answer": "Answered your access request", "partners/access-revoke": "Withdrew your access", "partners/jobs-open": "Opened Job ads",
  "partners/dash": "Loading client links and forms", "partners/clients": "Loading clients",
  "quick/create": "Create a Temporary form", "cards/create": "Create a Card request", "cards/vault": "Card vault", "fstatus/create": "Create a File status page", "fstatus/update": "Sent a File status update",
  "gdrive/start": "Connecting Google Drive", "gdrive/callback": "Connecting Google Drive", "gdrive/disconnect": "Disconnected Google Drive", "gdrive/picker": "Google Drive file picker",
  "esign/send": "Sent an eSign document", "esign/new": "Started an eSign document", "payroll/run-save": "Saved a pay run",
};
export const sayRoute = (w) => SAY[w] || `${AREAS[w.split("/")[0]] || w.split("/")[0]}: ${w.split("/").slice(1).join(" ").replace(/-/g, " ") || "open"}`;
const GROUP = (w) => (/^partners\/(me|login|login-bad|forgot|reset)$/.test(w) ? "sign" : /checkout|paid|plan-/.test(w) ? "money" : "work");

// names: true only when the admin may see this firm's files (complimentary, the firm's permission, or emergency access):
// client lines then carry who it was and a link to the file. The caller checks and logs that.
export async function firmActivity(env, p, { names = false } = {}) {
  await firmLogTable(env);
  const pid = p.id, now = new Date().toISOString(), out = [];
  const q = async (sql, ...a) => { try { return (await env.DB.prepare(sql).bind(...a).all()).results; } catch (e) { return []; } };   // a tool nobody has used yet has no table
  const add = (at, group, text, more = {}) => { if (at) out.push({ at, group, text, ...more }); };
  const file = (tab, id, who) => { const w = names ? { who: String(who || "").slice(0, 120), open: id ? `${tab}=${id}` : "" } : {};
    return (at, text, more = {}) => add(at, "client", text, { ...more, ...w }); };   // one client's lines
  const [log, inv, forms, qf, fr, cc, fs, led, acc, plans, sess, drive, vault, prob] = await Promise.all([
    q(`SELECT * FROM partner_activity WHERE partner_id = ?1 ORDER BY last DESC LIMIT 400`, pid),
    q(`SELECT label, email, form_key, created, opens, first_open, last_open, archived FROM intake_invites WHERE partner_id = ?1 ORDER BY created DESC LIMIT 100`, pid),
    q(`SELECT id, form_key, status, progress, created, updated, submitted, resubmitted, partial, missing_n, (SELECT COALESCE(NULLIF(v.label, ''), v.email) FROM intake_invites v WHERE v.code = intakes.invite_code) AS who FROM intakes WHERE partner_id = ?1 ORDER BY updated DESC LIMIT 100`, pid),
    q(`SELECT id, name, state, created, opens, first_open, submitted, resubmitted FROM quick_forms WHERE partner_id = ?1 ORDER BY created DESC LIMIT 100`, pid),
    q(`SELECT id, client_name, status, created, sent_at, opened_at, responded_at FROM fr_reviews WHERE partner_id = ?1 ORDER BY created DESC LIMIT 100`, pid),
    q(`SELECT id, name, state, created, opens, first_open, submitted, paid_at, wiped_at FROM card_requests WHERE partner_id = ?1 ORDER BY created DESC LIMIT 100`, pid),
    q(`SELECT id, name, created, opens, last_open, req_at FROM fs_files WHERE partner_id = ?1 ORDER BY created DESC LIMIT 100`, pid),
    q(`SELECT kind, delta, reason, amount, created, comp FROM partner_ledger WHERE partner_id = ?1 AND delta > 0 ORDER BY id DESC LIMIT 100`, pid),
    q(`SELECT status, created, answered FROM access_unlocks WHERE partner_id = ?1 AND kind = 'consent' ORDER BY created DESC LIMIT 20`, pid),
    q(`SELECT plan, status, source, created, period_end FROM partner_plans WHERE partner_id = ?1 ORDER BY created DESC LIMIT 20`, pid),
    q(`SELECT COUNT(*) AS n FROM partner_sessions WHERE partner_id = ?1 AND expires > ?2`, pid, now),
    q(`SELECT connected FROM gdrive_auth WHERE k = ?1 AND refresh IS NOT NULL`, "p:" + pid),
    q(`SELECT created FROM card_vault WHERE id = ?1`, "p:" + pid),
    q(`SELECT COALESCE(SUM(n), 0) AS n FROM partner_activity WHERE partner_id = ?1 AND status >= 400 AND status != 401 AND last > ?2`, pid, new Date(Date.now() - 7 * 864e5).toISOString()),
  ]);
  const fn = (k) => (FORMS[k] && FORMS[k].name) || k, times = (n) => `${n} time${n === 1 ? "" : "s"}`;
  for (const x of log) add(x.last, GROUP(x.what), sayRoute(x.what), { bad: x.status >= 400 && x.status !== 401, detail: x.detail || "", dev: x.dev || "", n: x.n, since: x.n > 1 ? x.at : null, code: x.status >= 400 ? x.status : null });
  for (const x of inv) { const c = file("", "", x.label || x.email); c(x.created, `Client link created: ${fn(x.form_key)}`, { detail: x.opens ? `Opened ${times(x.opens)}` : x.archived ? "Turned off" : "Not opened yet" }); c(x.first_open, `Client opened the link: ${fn(x.form_key)}`); }
  for (const x of forms) { const c = file("intake", x.id, x.who); c(x.created, `Client started: ${fn(x.form_key)}`, x.submitted ? {} : { detail: `Still filling: ${x.progress || 0}% done, last saved`, tail: x.updated });
    c(x.submitted, `Client submitted: ${fn(x.form_key)}`, x.partial ? { detail: `Partial${x.missing_n ? `: ${x.missing_n} items missing` : ""}` } : {}); c(x.resubmitted, `Client sent again: ${fn(x.form_key)}`); }
  for (const x of qf) { const c = file("quick", x.id, x.name); c(x.created, "Temporary form created", { detail: x.opens ? `Opened ${times(x.opens)}` : "Not opened yet" }); c(x.first_open, "Client opened a Temporary form"); c(x.submitted, "Client submitted a Temporary form"); c(x.resubmitted, "Client sent a Temporary form again"); }
  for (const x of fr) { const c = file("review", x.id, x.client_name); c(x.created, "Final review created", x.sent_at ? {} : { detail: "Not sent yet" }); c(x.sent_at, "Final review sent to the client"); c(x.opened_at, "Client opened a Final review"); c(x.responded_at, "Client answered a Final review"); }
  for (const x of cc) { const c = file("cards", x.id, x.name); c(x.created, "Card request created", { detail: x.opens ? `Opened ${times(x.opens)}` : "Not opened yet" }); c(x.first_open, "Client opened a Card request"); c(x.submitted, "Client submitted a Card request"); c(x.paid_at, "Card request marked paid"); c(x.wiped_at, "Card details deleted"); }
  for (const x of fs) { const c = file("fstatus", x.id, x.name); c(x.created, "File status page created"); c(x.last_open, "Client last opened a File status page", { detail: `Opened ${times(x.opens)}` }); c(x.req_at, "Client asked for a status update"); }
  for (const x of led) add(x.created, "money", `+${x.delta} ${x.comp ? "complimentary " : ""}${(TOOLS[x.kind] || { label: x.kind }).label}`, { detail: /^(Purchase|Added|Complimentary)/.test(x.reason || "") ? (x.reason.startsWith("Purchase") ? `Bought${x.amount ? " for $" + (x.amount / 100).toFixed(2) : ""}` : "Added by WorkerPool") : "Credit returned or added" });
  for (const x of plans) add(x.created, "money", `Monthly plan: ${(PLANS[x.plan] || { label: x.plan }).label}`, { detail: `${x.source === "stripe" ? "Paid by card" : "Given by WorkerPool"} · ${x.status}` });
  for (const x of acc) { add(x.created, "sign", "You asked for permission to see their files"); add(x.answered, "sign", x.status === "declined" ? "The firm said no to your access request" : "The firm answered your access request"); }
  add(p.created, "sign", p.added_by === "admin" ? "Signed up by WorkerPool" : "Signed up"); add(p.agreed_at, "sign", "Accepted the partner terms");
  // sign-ins before this log began: only the last one is known
  if (p.last_login && !log.some((x) => x.what === "partners/login" && x.last >= p.last_login.slice(0, 16))) add(p.last_login, "sign", "Signed in");
  out.sort((a, b) => (a.at < b.at ? 1 : -1));
  const locked = p.locked_until && p.locked_until > now, dev = (log.find((x) => x.dev) || {}).dev || "";
  const checks = [
    p.status !== "active" ? { ok: false, text: `Account is ${p.status === "pending" ? "waiting for your approval" : p.status === "suspended" ? "paused" : p.status}` } : p.added_by === "admin" && !p.agreed_at ? { ok: false, text: "Hasn't set a password yet: send a new set-up link" } : locked ? { ok: false, text: "Locked for up to 15 minutes after 5 wrong passwords", until: p.locked_until } : { ok: true, text: "Can sign in" },
    { ok: !!(sess[0] && sess[0].n), text: `Signed in on ${sess[0] ? sess[0].n : 0} device${sess[0] && sess[0].n === 1 ? "" : "s"}${dev ? ` (last seen: ${dev})` : ""}`, soft: true },
    { ok: !!drive.length, text: drive.length ? "Google Drive connected" : "Google Drive not connected", soft: true },
    { ok: !!vault.length, text: vault.length ? "Card vault set up" : "Card vault not set up: can't take card details yet", soft: true },
  ];
  return { rows: out.slice(0, 500), checks, problems: prob[0] ? prob[0].n : 0, since: log.length ? log[log.length - 1].at : null };
}
// 401 = the session ended: normal, shown but not counted as a problem.
// Firms with errors in the last 7 days, for the list: Map(firm id → how many)
export async function firmProblems(env) {
  try { await firmLogTable(env); return new Map((await env.DB.prepare(`SELECT partner_id, SUM(n) AS n FROM partner_activity WHERE status >= 400 AND status != 401 AND last > ?1 GROUP BY partner_id`)
    .bind(new Date(Date.now() - 7 * 864e5).toISOString()).all()).results.map((x) => [x.partner_id, x.n])); } catch (e) { return new Map(); }
}
