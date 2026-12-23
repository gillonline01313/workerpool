// Partner File Manager, phase 1: what each tool costs a partner firm, how it pays (credits or a monthly plan), and how
// the firm's clients are emailed and can write back.
//
// PRICES. Every tool has a standard price (admin → Partners) and can have a firm's own price; both can be $0.
//   Credits (per use): tr / pr = intake form (Temporary / Permanent residence), qf = temporary intake form,
//   fr = final review, cc = card details capture, fs = file status updates, jb = job ad, es = eSign envelope sent,
//   py = payroll pay run saved. One credit = one use.
//   Monthly plans (unlimited use of a tool): intake (tr + pr), qf, fr, cc, fs.
//   Empty = not offered. $0 = complimentary: the firm uses that tool free, with nothing to buy.
//   A firm is "complimentary" when every tool is $0 for it (per use or monthly); any other firm is a paying firm.
// ACCESS. useTool(): $0 → free; an active monthly plan → covered; otherwise one credit (complimentary credits first).
//   Plans come from Stripe subscriptions (renew monthly; checked with Stripe when a period ends) or from the admin
//   (paid another way, or complimentary) with an end date.
// FIRM EMAIL. Every email to a firm's clients goes out as "RCIC name | Firm · powered by WorkerPool Canada" with the
//   RCIC's sign-off. Replies go to c-TOKEN@workerpool.ca (one address per client of the firm): the reply is saved in
//   that client's message thread and emailed to the firm's email (notify_email, else its sign-in email), whose replies
//   go to f-TOKEN@workerpool.ca and are sent on to the client from the RCIC. These messages are never stored in admin
//   Mail and never forwarded to the admin's Gmail (mail-worker/worker.js skips them when the site says "routed").
import { randomToken, isEmail, str } from "./_lib.js";
import { parseEmail, htmlToText } from "./_webmail.js";
import { rcicGet, rcicFromName } from "./_rcic.js";

export const TOOLS = {
  tr: { label: "Intake form: Temporary residence", unit: "client link", plan: "intake" },
  pr: { label: "Intake form: Permanent residence & citizenship", unit: "client link", plan: "intake" },
  qf: { label: "Temporary intake form", unit: "form link", plan: "qf" },
  fr: { label: "Final review", unit: "client file", plan: "fr" },
  cc: { label: "Card details capture", unit: "request", plan: "cc" },
  fs: { label: "File status updates", unit: "client file", plan: "fs" },
  jb: { label: "Job ad on all 4 job boards", unit: "job ad", plan: "jb" },
  es: { label: "eSign documents", unit: "document sent", plan: "es" },
  py: { label: "Payroll", unit: "pay run", plan: "py" },
};
export const PLANS = {
  intake: { label: "Intake forms (Temporary + Permanent)" }, qf: { label: "Temporary intake forms" }, fr: { label: "Final review" },
  cc: { label: "Card details capture" }, fs: { label: "File status updates" }, jb: { label: "Job ads on the 4 job boards" },
  es: { label: "eSign documents" }, py: { label: "Payroll" },
};
// Tools partners can use in their portal (all of them since phase 2).
export const LIVE = { tr: true, pr: true, qf: true, fr: true, cc: true, fs: true, jb: true, es: true, py: true };
export const LIVE_PLANS = { intake: true, qf: true, fr: true, cc: true, fs: true, jb: true, es: true, py: true };
const DEF = { tr: 1000, pr: 2000, jb: 1999 };   // intake prices that already existed, and the job network's public price for one ad on all 4 boards; every other tool starts not offered
const MAX = 500000;                    // $5,000

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const nowIso = () => new Date().toISOString();
export const money = (c) => (c === null || c === undefined ? "–" : c === 0 ? "Free" : "$" + (c / 100).toFixed(2));
export const MAIL_DOMAIN = "workerpool.ca";

let ready = false;
export async function ptoolsTables(env) {
  if (ready) return;
  const alter = async (t, cols) => { for (const c of cols) { try { await env.DB.prepare(`ALTER TABLE ${t} ADD COLUMN ${c}`).run(); } catch {} } };
  await alter("partners", ["credits_qf INTEGER DEFAULT 0", "credits_fr INTEGER DEFAULT 0", "credits_cc INTEGER DEFAULT 0", "credits_fs INTEGER DEFAULT 0",
    "free_qf INTEGER DEFAULT 0", "free_fr INTEGER DEFAULT 0", "free_cc INTEGER DEFAULT 0", "free_fs INTEGER DEFAULT 0", "credits_jb INTEGER DEFAULT 0", "free_jb INTEGER DEFAULT 0",
    "credits_es INTEGER DEFAULT 0", "free_es INTEGER DEFAULT 0", "credits_py INTEGER DEFAULT 0", "free_py INTEGER DEFAULT 0",
    "tool_prices TEXT",   // {"credit":{"qf":1500,…},"monthly":{"intake":9900,…}}; tr/pr per-use stay in price_tr / price_pr
    "rcic_name TEXT", "rcic_licence TEXT", "notify_email TEXT", "msg_email INTEGER DEFAULT 1"]);
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS partner_plans (id TEXT PRIMARY KEY, partner_id TEXT NOT NULL, plan TEXT NOT NULL, status TEXT NOT NULL,
      source TEXT, stripe_sub TEXT, price INTEGER, period_end TEXT, created TEXT, canceled_at TEXT, cancel_at_end INTEGER DEFAULT 0, note TEXT, checked TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS partner_plans_p ON partner_plans (partner_id, plan)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS partner_plans_sub ON partner_plans (stripe_sub) WHERE stripe_sub IS NOT NULL`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS pmsg_threads (id TEXT PRIMARY KEY, partner_id TEXT NOT NULL, ctoken TEXT NOT NULL, ftoken TEXT NOT NULL,
      client_email TEXT NOT NULL, client_name TEXT, ref_type TEXT, ref_id TEXT, subject TEXT, created TEXT, last_at TEXT, unread INTEGER DEFAULT 0)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS pmsg_threads_c ON pmsg_threads (ctoken)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS pmsg_threads_f ON pmsg_threads (ftoken)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS pmsg_threads_pc ON pmsg_threads (partner_id, client_email)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS pmsg (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, at TEXT NOT NULL, dir TEXT NOT NULL, body TEXT,
      subject TEXT, via TEXT, emailed INTEGER DEFAULT 0, msg_id TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS pmsg_thread ON pmsg (thread_id, at)`),
  ]);
  ready = true;
}

/* ======================= prices ======================= */
const parseJ = (s) => { try { return JSON.parse(s || "{}") || {}; } catch { return {}; } };
const okPrice = (n) => n === null || (Number.isInteger(n) && (n === 0 || (n >= 50 && n <= MAX)));
// "" → null (standard / not offered), "0" → 0, "12.50" → 1250, anything else → NaN
export const toCents = (v) => { const t = String(v ?? "").trim().replace(/^\$/, ""); if (!t) return null; const n = Math.round(parseFloat(t) * 100); return Number.isFinite(n) && n >= 0 ? n : NaN; };

export async function standardPrices(env) {
  const r = await env.DB.prepare(`SELECT k, v FROM partner_settings WHERE k LIKE 'price_%' OR k LIKE 'mprice_%'`).all();
  const credit = { tr: DEF.tr, pr: DEF.pr, qf: null, fr: null, cc: null, fs: null, jb: DEF.jb, es: null, py: null }, monthly = { intake: null, qf: null, fr: null, cc: null, fs: null, jb: null, es: null, py: null };
  for (const x of r.results) {
    const n = x.v === "" || x.v === null ? null : parseInt(x.v);
    if (x.k.startsWith("price_") && x.k.slice(6) in credit) credit[x.k.slice(6)] = Number.isFinite(n) ? n : null;
    if (x.k.startsWith("mprice_") && x.k.slice(7) in monthly) monthly[x.k.slice(7)] = Number.isFinite(n) ? n : null;
  }
  return { credit, monthly };
}
export async function saveStandardPrices(env, b) {
  const st = [];
  for (const k of Object.keys(TOOLS)) if (b.credit && k in b.credit) {
    const n = toCents(b.credit[k]);
    if ((k === "tr" || k === "pr") && n === null) return `${TOOLS[k].label}: enter a price ($0 or more).`;
    if (!okPrice(n)) return `${TOOLS[k].label}: enter $0 (free), a price from $0.50 to $5,000, or leave it empty (not offered).`;
    st.push(env.DB.prepare(`INSERT OR REPLACE INTO partner_settings (k, v) VALUES (?1, ?2)`).bind("price_" + k, n === null ? "" : String(n)));
  }
  for (const k of Object.keys(PLANS)) if (b.monthly && k in b.monthly) {
    const n = toCents(b.monthly[k]);
    if (!okPrice(n)) return `${PLANS[k].label} monthly: enter $0, a price from $0.50 to $5,000, or leave it empty (not offered).`;
    st.push(env.DB.prepare(`INSERT OR REPLACE INTO partner_settings (k, v) VALUES (?1, ?2)`).bind("mprice_" + k, n === null ? "" : String(n)));
  }
  if (st.length) await env.DB.batch(st);
  return null;
}
// One firm's prices: its own where set, else the standard. own = only the firm's own values (null = standard).
export async function firmPrices(env, p, std) {
  std = std || await standardPrices(env);
  const tp = parseJ(p && p.tool_prices), oc = tp.credit || {}, om = tp.monthly || {};
  const own = { credit: {}, monthly: {} }, credit = {}, monthly = {};
  for (const k of Object.keys(TOOLS)) {
    const v = k === "tr" || k === "pr" ? (p && (p["price_" + k] === 0 || p["price_" + k] >= 50) ? p["price_" + k] : null) : (Number.isInteger(oc[k]) ? oc[k] : null);
    own.credit[k] = v; credit[k] = v !== null ? v : std.credit[k];
  }
  for (const k of Object.keys(PLANS)) { const v = Number.isInteger(om[k]) ? om[k] : null; own.monthly[k] = v; monthly[k] = v !== null ? v : std.monthly[k]; }
  return { credit, monthly, own, std };
}
export async function saveFirmPrices(env, p, b) {
  const tp = parseJ(p.tool_prices); tp.credit = tp.credit || {}; tp.monthly = tp.monthly || {};
  const cols = {};
  for (const k of Object.keys(TOOLS)) if (b.credit && k in b.credit) {
    const n = toCents(b.credit[k]);
    if (!okPrice(n)) return `${TOOLS[k].label}: enter $0 (complimentary), a price from $0.50 to $5,000, or leave it empty for the standard price.`;
    if (k === "tr" || k === "pr") cols["price_" + k] = n; else if (n === null) delete tp.credit[k]; else tp.credit[k] = n;
  }
  for (const k of Object.keys(PLANS)) if (b.monthly && k in b.monthly) {
    const n = toCents(b.monthly[k]);
    if (!okPrice(n)) return `${PLANS[k].label} monthly: enter $0 (complimentary), a price from $0.50 to $5,000, or leave it empty for the standard price.`;
    if (n === null) delete tp.monthly[k]; else tp.monthly[k] = n;
  }
  await env.DB.prepare(`UPDATE partners SET tool_prices = ?1, price_tr = ?2, price_pr = ?3 WHERE id = ?4`)
    .bind(JSON.stringify(tp), "price_tr" in cols ? cols.price_tr : p.price_tr, "price_pr" in cols ? cols.price_pr : p.price_pr, p.id).run();
  return null;
}
// Complimentary firm: every tool is $0 for it, per use or monthly. (Phase 3 uses this for who can see what.)
export async function isComplimentary(env, p, fp) {
  fp = fp || await firmPrices(env, p);
  // Job ads are public postings, not client files, so their price doesn't decide who can see a firm's client data.
  // eSign and Payroll (added later) count only when the firm has them: $0 keeps it complimentary, a price makes it a
  // paying (private) firm, not offered changes nothing, so firms that were complimentary before stay complimentary.
  const free = (k) => fp.credit[k] === 0 || fp.monthly[TOOLS[k].plan] === 0;
  const LATER = ["es", "py"];
  return Object.keys(TOOLS).filter((k) => k !== "jb" && !LATER.includes(k)).every(free)
    && LATER.every((k) => free(k) || (fp.credit[k] === null && fp.monthly[TOOLS[k].plan] === null));
}

/* ======================= credits ======================= */
export const CREDIT_KINDS = Object.keys(TOOLS);
export async function addToolCredits(env, partnerId, kind, delta, reason, ref = null, amount = null, comp = false) {
  if (!TOOLS[kind] || !delta) return false;
  const col = (comp ? "free_" : "credits_") + kind;
  const r = await env.DB.prepare(`UPDATE partners SET ${col} = COALESCE(${col}, 0) + ?1 WHERE id = ?2${delta < 0 ? ` AND COALESCE(${col}, 0) >= ?3` : ""}`)
    .bind(delta, partnerId, ...(delta < 0 ? [-delta] : [])).run();
  if (!r.meta || !r.meta.changes) return false;
  await env.DB.prepare(`INSERT INTO partner_ledger (partner_id, kind, delta, reason, ref, amount, created, comp) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
    .bind(partnerId, kind, delta, reason, ref, amount, nowIso(), comp ? 1 : null).run();
  return true;
}
export function balances(p) {
  const o = {};
  for (const k of CREDIT_KINDS) o[k] = { paid: (p && p["credits_" + k]) || 0, free: (p && p["free_" + k]) || 0, total: ((p && p["credits_" + k]) || 0) + ((p && p["free_" + k]) || 0) };
  return o;
}

/* ======================= monthly plans ======================= */
async function stripeCall(env, method, path, params) { const { stripe } = await import("./_scanpass.js"); return stripe(env, method, path, params); }
export async function plansOf(env, partnerId) {
  return (await env.DB.prepare(`SELECT * FROM partner_plans WHERE partner_id = ?1 ORDER BY created DESC`).bind(partnerId).all()).results;
}
// Is this firm's monthly plan for a tool running? $0 monthly = complimentary, always on. A Stripe plan whose period
// ended is checked with Stripe once (it may have renewed).
export async function planActive(env, p, plan, fp) {
  fp = fp || await firmPrices(env, p);
  if (fp.monthly[plan] === 0) return { on: true, comp: true };
  const rows = (await env.DB.prepare(`SELECT * FROM partner_plans WHERE partner_id = ?1 AND plan = ?2 AND status IN ('active', 'past_due') ORDER BY period_end DESC`).bind(p.id, plan).all()).results;
  const now = nowIso();
  for (const r of rows) {
    if (r.period_end && r.period_end > now) return { on: true, row: r };
    if (r.source === "stripe" && r.stripe_sub && env.STRIPE_SECRET_KEY && (!r.checked || Date.now() - Date.parse(r.checked) > 36e5)) {
      const u = await syncSub(env, r).catch(() => null);
      if (u && u.period_end > now && ["active", "past_due"].includes(u.status)) return { on: true, row: u };
    } else if (r.period_end && r.period_end <= now && r.source !== "stripe") {
      await env.DB.prepare(`UPDATE partner_plans SET status = 'ended' WHERE id = ?1`).bind(r.id).run();
    }
  }
  return { on: false };
}
export async function syncSub(env, r) {
  const s = await stripeCall(env, "GET", "subscriptions/" + encodeURIComponent(r.stripe_sub));
  const end = s.current_period_end || (s.items && s.items.data && s.items.data[0] && s.items.data[0].current_period_end);
  const status = s.status === "active" || s.status === "trialing" ? "active" : s.status === "past_due" ? "past_due" : s.status === "canceled" ? "canceled" : "ended";
  const pe = end ? new Date(end * 1000).toISOString() : r.period_end;
  await env.DB.prepare(`UPDATE partner_plans SET status = ?1, period_end = ?2, cancel_at_end = ?3, checked = ?4 WHERE id = ?5`)
    .bind(status, pe, s.cancel_at_period_end ? 1 : 0, nowIso(), r.id).run();
  return { ...r, status, period_end: pe, cancel_at_end: s.cancel_at_period_end ? 1 : 0 };
}
export async function planCheckout(env, p, plan, fp) {
  const price = fp.monthly[plan];
  if (!PLANS[plan] || price === null) throw new Error("This monthly plan isn't offered.");
  if (price === 0) throw new Error("This plan is complimentary for your firm: nothing to buy.");
  if ((await planActive(env, p, plan, fp)).on) throw new Error("You already have this plan.");
  const s = await stripeCall(env, "POST", "checkout/sessions", {
    mode: "subscription", customer_email: p.email,
    line_items: { 0: { quantity: 1, price_data: { currency: "cad", unit_amount: price, recurring: { interval: "month" },
      product_data: { name: `WorkerPool partner plan: ${PLANS[plan].label}`, description: `Unlimited use, billed monthly (${money(price)}/month). Cancel any time.` } } } },
    success_url: `${site(env)}/partners/?paid={CHECKOUT_SESSION_ID}`, cancel_url: `${site(env)}/partners/?cancelled=1`,
    metadata: { product: "partner-plan", partner_id: p.id, plan, price: String(price) },
    subscription_data: { metadata: { product: "partner-plan", partner_id: p.id, plan }, description: `WorkerPool ${PLANS[plan].label} – ${p.firm}` },
    ...(env.STRIPE_TAX === "on" ? { automatic_tax: { enabled: "true" } } : {}),
  });
  return s.url;
}
// After Stripe Checkout (subscription): records the plan once. Returns the plan row, or null if it isn't a plan session.
export async function planPaid(env, s) {
  const md = s.metadata || {};
  if (md.product !== "partner-plan" || !md.partner_id || !s.subscription) return null;
  if (s.status !== "complete") throw new Error("The payment isn't complete yet.");
  const subId = typeof s.subscription === "string" ? s.subscription : s.subscription.id;
  const have = await env.DB.prepare(`SELECT * FROM partner_plans WHERE stripe_sub = ?1`).bind(subId).first();
  if (have) return { ...have, first: false };
  const row = { id: crypto.randomUUID(), partner_id: md.partner_id, plan: md.plan, status: "active", source: "stripe", stripe_sub: subId, price: parseInt(md.price) || 0, period_end: null };
  await env.DB.prepare(`INSERT OR IGNORE INTO partner_plans (id, partner_id, plan, status, source, stripe_sub, price, period_end, created) VALUES (?1, ?2, ?3, 'active', 'stripe', ?4, ?5, ?6, ?7)`)
    .bind(row.id, row.partner_id, row.plan, subId, row.price, new Date(Date.now() + 31 * 864e5).toISOString(), nowIso()).run();
  const synced = await syncSub(env, row).catch(() => row);
  return { ...synced, first: true };
}
export async function planCancel(env, p, id) {
  const r = await env.DB.prepare(`SELECT * FROM partner_plans WHERE id = ?1 AND partner_id = ?2`).bind(str(id, 60), p.id).first();
  if (!r) throw new Error("Plan not found.");
  if (r.source === "stripe" && r.stripe_sub) {
    await stripeCall(env, "POST", "subscriptions/" + encodeURIComponent(r.stripe_sub), { cancel_at_period_end: "true" });
    await env.DB.prepare(`UPDATE partner_plans SET cancel_at_end = 1, canceled_at = ?1 WHERE id = ?2`).bind(nowIso(), r.id).run();
  } else await env.DB.prepare(`UPDATE partner_plans SET status = 'canceled', canceled_at = ?1, period_end = ?1 WHERE id = ?2`).bind(nowIso(), r.id).run();
  return true;
}
// Admin gives a firm a plan (paid another way, or complimentary) for some months, or ends one.
export async function planGrant(env, p, plan, months, note) {
  if (!PLANS[plan]) throw new Error("Unknown plan.");
  const m = Math.max(1, Math.min(36, parseInt(months) || 1)), cur = await planActive(env, p, plan);
  const from = cur.on && cur.row && cur.row.source !== "stripe" && cur.row.period_end > nowIso() ? new Date(cur.row.period_end) : new Date();
  const end = new Date(from); end.setUTCMonth(end.getUTCMonth() + m);
  if (cur.on && cur.row && cur.row.source !== "stripe") {
    await env.DB.prepare(`UPDATE partner_plans SET period_end = ?1, note = ?2 WHERE id = ?3`).bind(end.toISOString(), str(note, 300) || cur.row.note, cur.row.id).run();
  } else await env.DB.prepare(`INSERT INTO partner_plans (id, partner_id, plan, status, source, price, period_end, created, note) VALUES (?1, ?2, ?3, 'active', 'admin', NULL, ?4, ?5, ?6)`)
    .bind(crypto.randomUUID(), p.id, plan, end.toISOString(), nowIso(), str(note, 300) || null).run();
  return end.toISOString();
}

/* ======================= using a tool ======================= */
// Covers one use of a tool by a firm: $0 → free; monthly plan → covered; else one credit (complimentary first).
// Returns { how: "free" | "plan" | "comp" | "credit", price } or null when the firm has to buy credits or a plan.
export async function useTool(env, p, kind, reason, ref) {
  const fp = await firmPrices(env, p);
  if (fp.credit[kind] === 0) return { how: "free", price: 0 };
  if ((await planActive(env, p, TOOLS[kind].plan, fp)).on) return { how: "plan", price: 0 };
  if (await addToolCredits(env, p.id, kind, -1, reason, ref, null, true)) return { how: "comp", price: 0 };
  if (await addToolCredits(env, p.id, kind, -1, reason, ref)) return { how: "credit", price: fp.credit[kind] || 0 };
  return null;
}

/* ======================= the firm's sender ======================= */
// RCIC details come from the firm's profile: rcic_name / rcic_licence, else the contact person and the firm's licence.
export const rcicOfFirm = (p) => ({ name: (p.rcic_name || p.contact || p.firm || "").trim(), licence: (p.rcic_licence || p.licence || "").trim(), firm: (p.firm || "").trim() });
export const firmFromName = (p) => { const r = rcicOfFirm(p); return [r.name && r.name !== r.firm ? `${r.name} | ${r.firm}` : r.firm, "powered by WorkerPool Canada"].join(" · "); };
// Notices that come BACK about a file (client submitted, certified, asked, paid...): they carry the same sender name as
// the emails the client got, i.e. the file's firm or RCIC. rc = an RCIC already loaded (Final review keeps a copy).
// { opts: for sendEmail (empty without an RCIC: goes out as WorkerPool; rcAlert: the RCIC gets the notice too), line: names the RCIC in the text }
export async function noticeFrom(env, { partnerId, rcicId, rc } = {}) {
  try {
    if (partnerId) {
      const p = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(partnerId).first();
      return p ? { opts: { fromName: firmFromName(p) }, line: "" } : { opts: {}, line: "" };
    }
    const x = (rcicId && await rcicGet(env, rcicId)) || rc, n = rcicFromName(x);
    if (n) return { opts: { fromName: n, rcAlert: x }, line: `\n\nRCIC on this file: ${x.name}${x.firm ? ` | ${x.firm}` : ""}` };
  } catch (e) {}   // a notice must never be lost over its sender name
  return { opts: {}, line: "" };
}
export const firmInbox = (p) => (isEmail(p.notify_email) ? p.notify_email : p.email);
const KIND_TITLE = { rcic: "Regulated Canadian Immigration Consultant", lawyer: "Lawyer", notary: "Notary", paralegal: "Paralegal" };
export function firmSignoff(p) {
  const r = rcicOfFirm(p), t = KIND_TITLE[p.kind];
  return `\n\n${r.name}${t ? `\n${t}` : ""}${r.licence ? `${p.kind === "rcic" ? "\nCICC licence " : "\nLicence "}${r.licence}` : ""}${r.firm && r.firm !== r.name ? `\n${r.firm}` : ""}`;
}
const addr = (env) => { const f = env.MAIL_FROM || "WorkerPool <noreply@workerpool.ca>"; return (f.match(/<([^>]+)>/) || [, f])[1]; };
const quoted = (name, a) => `"${String(name).replace(/["\\\r\n<>]/g, "").trim().slice(0, 150)}" <${a}>`;
async function resend(env, msg) {
  if (!env.RESEND_API_KEY) return { ok: false };
  try {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(msg) });
    const j = await r.json().catch(() => ({})); return { ok: r.ok, id: j.id || null };
  } catch { return { ok: false }; }
}
const toHtml = (t) => `<!doctype html><html><body style="margin:0;padding:16px;font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1a2629">${
  String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`).replace(/\n/g, "<br>")}</body></html>`;

/* ======================= message threads (firm ↔ client) ======================= */
export async function threadFor(env, p, { email, name, ref_type, ref_id, subject }) {
  email = String(email || "").trim().toLowerCase();
  if (!isEmail(email)) return null;
  const have = await env.DB.prepare(`SELECT * FROM pmsg_threads WHERE partner_id = ?1 AND client_email = ?2`).bind(p.id, email).first();
  if (have) {
    if ((name && !have.client_name) || (ref_type && !have.ref_type)) await env.DB.prepare(`UPDATE pmsg_threads SET client_name = COALESCE(client_name, ?1), ref_type = COALESCE(ref_type, ?2), ref_id = COALESCE(ref_id, ?3) WHERE id = ?4`)
      .bind(name || null, ref_type || null, ref_id || null, have.id).run();
    return have;
  }
  const t = { id: crypto.randomUUID(), partner_id: p.id, ctoken: randomToken().slice(0, 26).toLowerCase(), ftoken: randomToken().slice(0, 26).toLowerCase(), client_email: email,
    client_name: str(name, 120) || null, ref_type: ref_type || null, ref_id: ref_id || null, subject: str(subject, 200) || null };
  await env.DB.prepare(`INSERT OR IGNORE INTO pmsg_threads (id, partner_id, ctoken, ftoken, client_email, client_name, ref_type, ref_id, subject, created, last_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`)
    .bind(t.id, t.partner_id, t.ctoken, t.ftoken, t.client_email, t.client_name, t.ref_type, t.ref_id, t.subject, nowIso()).run();
  return await env.DB.prepare(`SELECT * FROM pmsg_threads WHERE partner_id = ?1 AND client_email = ?2`).bind(p.id, email).first();
}
const cAddr = (t) => `c-${t.ctoken}@${MAIL_DOMAIN}`, fAddr = (t) => `f-${t.ftoken}@${MAIL_DOMAIN}`;
async function logMsg(env, t, dir, body, subject, via, emailed, msgId) {
  const at = nowIso();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO pmsg (id, thread_id, at, dir, body, subject, via, emailed, msg_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`)
      .bind(crypto.randomUUID(), t.id, at, dir, String(body || "").slice(0, 20000), str(subject, 200) || null, via, emailed ? 1 : 0, msgId || null),
    env.DB.prepare(`UPDATE pmsg_threads SET last_at = ?1, unread = CASE WHEN ?2 = 'client' THEN unread + 1 ELSE 0 END WHERE id = ?3`).bind(at, dir, t.id),
  ]);
}
// Any email from a firm to its client: from the RCIC, signed, replies come back into the thread.
// opts.log = false for notices you don't want in the conversation (default: logged as a "notice").
export async function firmMail(env, p, { to, name, subject, text, ref_type, ref_id, log = true, html }) {
  if (!p || !isEmail(to)) return false;
  const t = await threadFor(env, p, { email: to, name, ref_type, ref_id, subject });
  const body = String(text).replace(/\n+(WorkerPool|The WorkerPool team)\s*$/i, "") + firmSignoff(p);
  const r = await resend(env, { from: quoted(firmFromName(p), addr(env)), to: [to], subject, text: body, html: html || toHtml(body), ...(t ? { reply_to: cAddr(t) } : {}) });
  if (t && log) await logMsg(env, t, "firm", text, subject, "notice", r.ok, r.id);
  return r.ok;
}
// For shared code (intake send-backs, reminders): a form owned by a firm goes out as the firm; otherwise fallback().
export async function mailAsFirmOr(env, partnerId, m, fallback) {
  if (partnerId) {
    await ptoolsTables(env);
    const p = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(partnerId).first();
    if (p) return firmMail(env, p, m);
  }
  return fallback();
}
// Like firmMail, with an extra HTML tail (a tracking image), an optional Resend schedule time, and Resend's id back.
export async function firmDeliver(env, p, { to, name, subject, text, ref_type, ref_id, htmlTail = "", sendAt, log = true }) {
  if (!p || !isEmail(to)) return { ok: false };
  const t = await threadFor(env, p, { email: to, name, ref_type, ref_id, subject });
  const body = String(text).replace(/\n+(WorkerPool|The WorkerPool team)\s*$/i, "") + firmSignoff(p);
  const r = await resend(env, { from: quoted(firmFromName(p), addr(env)), to: [to], subject, text: body, html: toHtml(body).replace("</body>", htmlTail + "</body>"),
    ...(t ? { reply_to: cAddr(t) } : {}), ...(sendAt ? { scheduled_at: sendAt } : {}) });
  if (t && log && r.ok) await logMsg(env, t, "firm", text, subject, "notice", true, r.id);
  return r;
}
// A ready-made Resend message (e.g. Final review's designed HTML) sent as the firm: From the RCIC | Firm, replies
// into the client's thread. Mutates msg. No firm: msg is left as it is.
export async function firmizeMsg(env, partnerId, msg, { name, ref_type, ref_id } = {}) {
  if (!partnerId) return msg;
  await ptoolsTables(env);
  const p = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(partnerId).first();
  if (!p) return msg;
  const to = Array.isArray(msg.to) ? msg.to[0] : msg.to;
  const t = await threadFor(env, p, { email: to, name, ref_type, ref_id, subject: msg.subject });
  msg.from = quoted(firmFromName(p), addr(env));
  if (t) { msg.reply_to = cAddr(t); await logMsg(env, t, "firm", msg.text || msg.subject, msg.subject, "notice", true, null); }
  return msg;
}
// The firm writes to a client (portal, or by replying to a client's message email).
export async function firmSend(env, p, t, text, via = "portal") {
  const subject = `Message from ${rcicOfFirm(p).name || p.firm}`;
  const body = String(text).trim() + firmSignoff(p) + `\n\nReply to this email to answer.`;
  const r = await resend(env, { from: quoted(firmFromName(p), addr(env)), to: [t.client_email], subject: t.subject ? `Re: ${t.subject.replace(/^re:\s*/i, "")}` : subject, text: body, html: toHtml(body), reply_to: cAddr(t) });
  await logMsg(env, t, "firm", text, subject, via, r.ok, r.id);
  return r.ok;
}
// A client's message (email reply, or a web form later): saved, and emailed to the firm with a reply-to back here.
export async function clientMessage(env, t, text, subject, via = "email") {
  const p = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(t.partner_id).first();
  if (!p) return false;
  await logMsg(env, t, "client", text, subject, via, 0, null);
  if (p.msg_email === 0) return true;   // the firm turned message emails off: it reads them in the portal
  const who = t.client_name ? `${t.client_name} (${t.client_email})` : t.client_email;
  const out = `${who} sent you a message${subject ? ` (subject: ${subject})` : ""}:\n\n${String(text).trim()}\n\n— — —\nReply to this email to answer ${t.client_name ? t.client_name.split(" ")[0] : "them"}: your reply goes to them from ${rcicOfFirm(p).name || p.firm} and is saved with their file.\nAll your client messages: ${site(env)}/partners/#messages`;
  const r = await resend(env, { from: quoted(`${t.client_name || t.client_email} via WorkerPool`, addr(env)), to: [firmInbox(p)], subject: `Client message: ${t.client_name || t.client_email}${subject ? " – " + subject.replace(/^re:\s*/i, "").slice(0, 80) : ""}`, text: out, html: toHtml(out), reply_to: fAddr(t) });
  return r.ok;
}

/* ======================= inbound: c-TOKEN@ / f-TOKEN@ ======================= */
export const isRoutedAddress = (to) => /^(c|f)-[a-z0-9_-]{20,40}@workerpool\.ca$/i.test(String(to || "").trim());
// Keeps the new part of a reply: drops quoted lines and everything from "On … wrote:" / "From:" / "-----Original".
export function replyText(s) {
  const lines = String(s || "").replace(/\r\n/g, "\n").split("\n"), out = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) continue;
    if (/^\s*On .{3,200}wrote:\s*$/i.test(l) || /^\s*-{2,}\s*Original Message/i.test(l) || /^\s*From:\s.+/i.test(l) && out.length || /^_{5,}/.test(l) || /^— — —/.test(l)) break;
    out.push(l);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
export async function routedInbound(env, rawBytes, envelopeTo, envelopeFrom) {
  await ptoolsTables(env);
  const m = String(envelopeTo).trim().toLowerCase().match(/^(c|f)-([a-z0-9_-]{20,40})@/);
  if (!m) return { routed: false };
  const e = parseEmail(rawBytes);
  if (/auto-replied|auto-generated/.test(e.autoSubmitted || "")) return { routed: true, dropped: "auto-reply" };
  const text = replyText(e.text || htmlToText(e.html || "")).slice(0, 20000);
  if (!text) return { routed: true, dropped: "empty" };
  const from = String((e.from && e.from.email) || envelopeFrom || "").toLowerCase();
  if (m[1] === "c") {
    const t = await env.DB.prepare(`SELECT * FROM pmsg_threads WHERE ctoken = ?1`).bind(m[2]).first();
    if (!t) return { routed: true, dropped: "unknown thread" };
    await clientMessage(env, t, text, e.subject, from === t.client_email ? "email" : `email (${from})`);
    return { routed: true, thread: t.id };
  }
  const t = await env.DB.prepare(`SELECT * FROM pmsg_threads WHERE ftoken = ?1`).bind(m[2]).first();
  if (!t) return { routed: true, dropped: "unknown thread" };
  const p = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(t.partner_id).first();
  // only the firm's own addresses can answer as the firm
  if (!p || p.status !== "active" || ![String(p.email).toLowerCase(), String(p.notify_email || "").toLowerCase()].includes(from)) return { routed: true, dropped: "sender not the firm" };
  await firmSend(env, p, t, text, "email");
  return { routed: true, thread: t.id };
}

/* ======================= job ads (the 4-board job network) ======================= */
// How a firm's job ads are paid right now: for the job desk and the portal. ready = it can publish one now.
export async function jobBilling(env, p) {
  await ptoolsTables(env);
  const fp = await firmPrices(env, p), plan = await planActive(env, p, "jb", fp), b = balances(p).jb;
  const price = fp.credit.jb, monthly = fp.monthly.jb;
  const how = price === 0 || plan.comp ? "free" : plan.on ? "plan" : b.total > 0 ? "credit" : "none";
  return { firm: p.firm, price, monthly, plan: plan.on ? { comp: !!plan.comp, until: plan.row ? plan.row.period_end : null } : null,
    credits: b.total, how, ready: how !== "none", offered: price !== null || monthly !== null };
}
