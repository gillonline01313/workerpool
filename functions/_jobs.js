import { adminSchema, boardAdminPage, boardAllowed, setPassword, boardLogin, boardSession } from "./_board-admin.js";
import { companyPage } from "./_board-tools.js";
import { matchBrowse, browsePage, browseSitemapUrls, slugify } from "./_browse.js";
import { resumesRoute, deleteProfile } from "./_resumes.js";
import { humanSql, isBotRequest } from "./_bots.js";
import { alertSchema, alertRequest, digest, deliveryCheck } from "./_board-alerts.js";
import { cleanExtras, storedExtras, extraDetails } from "../assets/ad-extras.js";
import { boardAdIssue } from "../assets/board-listings.js";
// Job network storage, accounts, Stripe fulfilment, sitemaps and the HTML Google reads.
// Tables are created on first use (schema-jobs.sql is the same statements, for the D1 console).
import { adsPdf, snapshot, logChanges, audited } from "./_jn_audit.js";
import { pdfContext } from "./_ad_pdf.js";
import { receiptPdf, sellerInfo, receiptNumber } from "./_receipt_pdf.js";
import { json, isEmail, sha256hex, randomToken, hashPassword, checkPassword, sendEmail, fileResponse, str, toBase64 } from "./_lib.js";
import { sendMail } from "./_webmail.js";
import { adminEvent } from "./_admin_push.js";
import { stripe } from "./_scanpass.js";
import {
  EXTRA_SCHEMA, migrateJobs, seedPlans, loadPlanPrices, quotePromo, redeemPromo, publicPricing, promoPreviewResponse, adminRoute, recordPortalVisit,
} from "./_jn_admin.js";
import {
  PORTALS, PORTAL_ORDER, PRICES, PROVINCES, CONSENT_TEXT, CONSENT_V, WAGE_THRESHOLDS,
  cleanJobFields, checkJob, normalizeAdPortals, subQuote, subscriptionCovers, durationFor,
  hourlyCents, jobPostingJsonLd, jsonLdScript, escapeHtml, classifyPortalRequest, portalFromHost, money, AD_LENGTHS, lengthLabel,
} from "../assets/job-check.js";

export { classifyPortalRequest, portalFromHost, PORTALS, checkJob, money };

const readyDbs = new WeakSet();
const EMP = "wp_jne";
const SEEKER = "wp_jns";
const SESSION_DAYS = 30;
const RESUME_MAX = 5 * 1024 * 1024;

const SCHEMA = [
  alertSchema,
  `CREATE TABLE IF NOT EXISTS jn_employers (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, phone TEXT, pass_hash TEXT NOT NULL,
    stripe_customer TEXT, ip_hash TEXT, created TEXT NOT NULL, last_login TEXT)`,
  `CREATE TABLE IF NOT EXISTS jn_employer_sessions (token_hash TEXT PRIMARY KEY, employer_id TEXT NOT NULL, expires TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS jn_seekers (
    id TEXT PRIMARY KEY, portal_slug TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL, phone TEXT, pass_hash TEXT NOT NULL,
    ip_hash TEXT, created TEXT NOT NULL, last_login TEXT, UNIQUE (portal_slug, email))`,
  `CREATE TABLE IF NOT EXISTS jn_seeker_sessions (token_hash TEXT PRIMARY KEY, seeker_id TEXT NOT NULL, portal_slug TEXT NOT NULL, expires TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS jn_orders (
    id TEXT PRIMARY KEY, employer_id TEXT NOT NULL, kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'cad',
    portals TEXT, group_id TEXT, sub_scope TEXT, stripe_session TEXT, status TEXT NOT NULL DEFAULT 'pending', created TEXT NOT NULL, paid_at TEXT,
    list_cents INTEGER, discount_cents INTEGER, promo_id TEXT, promo_code TEXT)`,
  `CREATE TABLE IF NOT EXISTS jn_subs (
    id TEXT PRIMARY KEY, employer_id TEXT NOT NULL, scope TEXT NOT NULL, portal_slug TEXT, status TEXT NOT NULL,
    stripe_sub TEXT, stripe_customer TEXT, period_end TEXT, created TEXT NOT NULL, updated TEXT)`,
  `CREATE TABLE IF NOT EXISTS jn_jobs (
    id TEXT PRIMARY KEY, group_id TEXT NOT NULL, portal_slug TEXT NOT NULL, employer_id TEXT NOT NULL,
    company_name TEXT, business_address TEXT, title TEXT, duties TEXT, employment_type TEXT, permanence TEXT, hours_week REAL,
    language TEXT, wage_amount REAL, wage_unit TEXT, hourly_cents INTEGER, benefits TEXT, city TEXT, province TEXT, locations TEXT,
    contact_name TEXT, contact_email TEXT, contact_phone TEXT, apply_method TEXT, education TEXT, experience TEXT, noc TEXT, teer TEXT,
    stream TEXT NOT NULL, duration_days INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft', published_at TEXT, expires_at TEXT, ended_at TEXT,
    pay_via TEXT, ack_warnings INTEGER DEFAULT 0, checker_json TEXT, source_text TEXT, created TEXT NOT NULL, updated TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS jn_jobs_portal ON jn_jobs (portal_slug, status)`,
  `CREATE INDEX IF NOT EXISTS jn_jobs_group ON jn_jobs (group_id)`,
  `CREATE INDEX IF NOT EXISTS jn_jobs_employer ON jn_jobs (employer_id)`,
  `CREATE TABLE IF NOT EXISTS jn_applications (
    id TEXT PRIMARY KEY, job_id TEXT NOT NULL, portal_slug TEXT NOT NULL, seeker_id TEXT, name TEXT, email TEXT, phone TEXT, note TEXT,
    resume_key TEXT, resume_name TEXT, resume_type TEXT, consent_at TEXT NOT NULL, consent_text TEXT NOT NULL, consent_v INTEGER, created TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'received', admin_notes TEXT)`,
  `CREATE INDEX IF NOT EXISTS jn_app_job ON jn_applications (job_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS jn_app_once ON jn_applications (job_id, seeker_id)`,
  `CREATE TABLE IF NOT EXISTS portal_inquiries (
    id TEXT PRIMARY KEY, portal TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT,
    subject TEXT, message TEXT NOT NULL, page_url TEXT, status TEXT DEFAULT 'open', created TEXT NOT NULL, updated TEXT,
    reply TEXT, replied_at TEXT, reply_from TEXT, reply_status TEXT, reply_notice TEXT)`,
  `CREATE INDEX IF NOT EXISTS portal_inquiries_created ON portal_inquiries (created)`,
  `CREATE INDEX IF NOT EXISTS portal_inquiries_portal ON portal_inquiries (portal, created)`,
  ...EXTRA_SCHEMA, ...adminSchema,
];

export async function ensureJobs(env) {
  if (!env.DB) {
    const err = new Error("Database not connected.");
    err.status = 503;
    throw err;
  }
  if (readyDbs.has(env.DB)) return;
  for (const sql of SCHEMA) await env.DB.prepare(sql).run();
  await migrateJobs(env);
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS jn_visit_path ON jn_visits(portal,path)").run();
  await seedPlans(env);
  try { await env.DB.prepare("ALTER TABLE jn_employers ADD COLUMN partner_id TEXT").run(); } catch { /* already there */ }
  readyDbs.add(env.DB);
}

export async function expireJobs(env) {
  const now = new Date().toISOString();
  const due = await snapshot(env, `status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?1`, [now]);
  if (!due.size) return;
  await env.DB.prepare(`UPDATE jn_jobs SET status = 'expired', updated = ?1 WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?1`).bind(now).run();
  const ids = [...due.keys()];
  const after = await snapshot(env, `id IN (${ids.map((_, i) => "?" + (i + 1)).join(",")})`, ids);
  await logChanges(env, due, after, { kind: "system", who: "System (advertising period ended)" }, "expired");
}

const nowIso = () => new Date().toISOString();
const readCookie = (request, name) => {
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([A-Za-z0-9_-]+)"));
  return m ? m[1] : "";
};
const setCookie = (name, token) => `${name}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
const clearCookie = (name) => `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
async function ipHash(request) {
  return sha256hex("jn:" + (request.headers.get("cf-connecting-ip") || "local"));
}
export function fail(error, status = 400, extra) {
  return json({ ok: false, error, ...extra }, status);
}
export function ok(obj, status = 200, cookie) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (cookie) headers["set-cookie"] = cookie;
  return new Response(JSON.stringify({ ok: true, ...obj }), { status, headers });
}

export async function getEmployer(request, env) {
  const token = readCookie(request, EMP);
  if (!token) return null;
  return env.DB.prepare(`SELECT e.* FROM jn_employer_sessions s JOIN jn_employers e ON e.id = s.employer_id WHERE s.token_hash = ?1 AND s.expires > ?2`)
    .bind(await sha256hex(token), nowIso()).first();
}
export async function getSeeker(request, env, portal) {
  const token = readCookie(request, SEEKER);
  if (!token || !portal) return null;
  return env.DB.prepare(`SELECT u.* FROM jn_seeker_sessions s JOIN jn_seekers u ON u.id = s.seeker_id WHERE s.token_hash = ?1 AND s.portal_slug = ?2 AND s.expires > ?3`)
    .bind(await sha256hex(token), portal, nowIso()).first();
}
function pubEmployer(e) {
  return { id: e.id, name: e.name, email: e.email, phone: e.phone || "" };
}
// A partner firm's job poster account (made from the partner portal): ads are paid by the firm's job-ad credits,
// its monthly plan, or free when its price is $0 (functions/_ptools.js jobBilling / useTool "jb"), never by card here.
async function firmOf(env, e) {
  if (!e || !e.partner_id) return null;
  return env.DB.prepare(`SELECT * FROM partners WHERE id = ?1 AND status = 'active'`).bind(e.partner_id).first();
}
async function firmBilling(env, e) {
  const p = await firmOf(env, e);
  if (!p) return null;
  const { jobBilling } = await import("./_ptools.js");
  return jobBilling(env, p);
}
function pubSeeker(u) {
  return { id: u.id, name: u.name, email: u.email, phone: u.phone || "", portal: u.portal_slug };
}

export async function openEmployerSession(env, id) {
  const token = randomToken();
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await env.DB.prepare(`INSERT INTO jn_employer_sessions (token_hash, employer_id, expires) VALUES (?1, ?2, ?3)`).bind(await sha256hex(token), id, exp).run();
  await env.DB.prepare(`UPDATE jn_employers SET last_login = ?1 WHERE id = ?2`).bind(nowIso(), id).run();
  return setCookie(EMP, token);
}
async function openSeekerSession(env, id, portal) {
  const token = randomToken();
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await env.DB.prepare(`INSERT INTO jn_seeker_sessions (token_hash, seeker_id, portal_slug, expires) VALUES (?1, ?2, ?3, ?4)`).bind(await sha256hex(token), id, portal, exp).run();
  await env.DB.prepare(`UPDATE jn_seekers SET last_login = ?1 WHERE id = ?2`).bind(nowIso(), id).run();
  return setCookie(SEEKER, token);
}

export async function activeSubs(env, employerId) {
  const rows = (await env.DB.prepare(`SELECT id, scope, portal_slug, status, period_end, stripe_sub FROM jn_subs WHERE employer_id = ?1 AND status IN ('active','trialing','past_due') ORDER BY created DESC`)
    .bind(employerId).all()).results || [];
  return rows;
}

export function hostSlug(request) {
  return (portalFromHost(new URL(request.url).hostname) || {}).slug || "";
}

export function portalsFor(request, requested) {
  const locked = hostSlug(request);
  if (locked) return { portals: [locked], locked: true };
  const list = [];
  for (const s of requested || []) if (PORTALS[s] && !list.includes(s)) list.push(s);
  return { portals: list, locked: false };
}

function adPayVia(order) {
  let portals = [];
  try { portals = JSON.parse(order.portals || "[]"); } catch { portals = []; }
  if (Array.isArray(portals) && portals.length) return portals.length > 1 ? "bundle" : "ad";
  return Number(order.amount_cents) === PRICES.adAll ? "bundle" : "ad";
}

async function adQuote(env, request, chosen) {
  const prices = await loadPlanPrices(env);
  if (chosen.locked) {
    if (prices.adOne == null) return { error: "Posting on this board is turned off.", status: 400 };
    const slug = chosen.portals[0];
    return { portals: chosen.portals, cents: prices.adOne, bundle: false, label: PORTALS[slug].name + " only", planId: "ad_one" };
  }
  const norm = normalizeAdPortals(chosen.portals);
  if (norm.error) return { error: norm.error, status: 400 };
  const planId = norm.bundle ? "ad_all" : "ad_one";
  const cents = planId === "ad_all" ? prices.adAll : prices.adOne;
  if (cents == null) return { error: "That price is turned off.", status: 400 };
  return { ...norm, cents, planId };
}

function jobBinds(f) {
  return [f.company_name, f.business_address, f.title, f.duties, f.employment_type, f.permanence, f.hours_week, f.language,
    f.wage_amount, f.wage_unit, hourlyCents(f), f.benefits, f.city, f.province, f.locations, f.contact_name, f.contact_email,
    f.contact_phone, f.apply_method, f.education, f.experience, f.noc, f.teer];
}

export async function saveAds(env, employer, body, request) {
  const fields = cleanJobFields(body.fields || body);
  const issue = hostSlug(request) && boardAdIssue(fields);
  if (issue) return { error: issue, status: 400 };
  // Editing an ad you already have: the changes go to every board it is on, from workerpool.ca or any board,
  // with no new charge. Status, posting dates and stream stay as they are.
  let editRows = [];
  if (body.edit && /^[A-Za-z0-9-]{8,80}$/.test(body.group_id || "")) {
    editRows = (await env.DB.prepare(`SELECT * FROM jn_jobs WHERE group_id = ?1 AND employer_id = ?2`).bind(body.group_id, employer.id).all()).results || [];
    if (!editRows.length) return { error: "That ad wasn't found on your account.", status: 404 };
  }
  const chosen = editRows.length ? { portals: [...new Set(editRows.map((r) => r.portal_slug))], locked: true } : portalsFor(request, body.portals || []);
  if (!chosen.portals.length) return { error: "Choose at least one job board.", status: 400 };
  const quote = editRows.length ? { portals: chosen.portals, cents: 0, bundle: false } : await adQuote(env, request, chosen);
  if (quote.error) return quote;
  const check = checkJob(fields, { portals: quote.portals, source_text: body.source_text || "" });
  const groupId = /^[A-Za-z0-9-]{8,80}$/.test(body.group_id || "") ? body.group_id : crypto.randomUUID();
  const existing = (await env.DB.prepare(`SELECT * FROM jn_jobs WHERE group_id = ?1 AND employer_id = ?2`).bind(groupId, employer.id).all()).results || [];
  let extraValues;
  try { extraValues = cleanExtras((body.fields || body).extras ?? storedExtras(existing[0])); }
  catch (err) { return { error: err.message, status: 400 }; }
  const extraJson = Object.keys(extraValues).length ? JSON.stringify(extraValues) : null;
  const auditBefore = new Map(existing.map((r) => [r.id, r]));
  if (body.group_id && !existing.length) return { error: "That ad wasn't found on your account.", status: 404 };
  const t = nowIso();
  const summary = JSON.stringify({ pass: check.pass, warning: check.warning, missing: check.missing, items: check.items });
  const source = String(body.source_text || "").slice(0, 20000);
  const ack = body.acknowledgeWarnings ? 1 : 0;
  const byPortal = new Map(existing.map((r) => [r.portal_slug, r]));
  const ids = {};
  const portals = quote.portals;
  for (const slug of portals) {
    const prev = byPortal.get(slug);
    const stream = prev && (prev.status === "active" || prev.status === "expired") ? prev.stream : fields.stream;
    // Length: kept once live; otherwise the poster's choice (1 year, 6 months or 3 months), 1 year by default.
    const days = prev && (prev.status === "active" || prev.status === "expired") ? prev.duration_days : durationFor(stream, (body.fields || body).duration_days ?? prev?.duration_days);
    const binds = jobBinds(fields);
    if (prev) {
      await env.DB.prepare(`UPDATE jn_jobs SET company_name=?1, business_address=?2, title=?3, duties=?4, employment_type=?5, permanence=?6, hours_week=?7, language=?8,
        wage_amount=?9, wage_unit=?10, hourly_cents=?11, benefits=?12, city=?13, province=?14, locations=?15, contact_name=?16, contact_email=?17, contact_phone=?18, apply_method=?19,
        education=?20, experience=?21, noc=?22, teer=?23, stream=?24, duration_days=?25, ack_warnings=?26, checker_json=?27, source_text=CASE WHEN ?28 = '' THEN source_text ELSE ?28 END, updated=?29, extras_json=?31 WHERE id=?30`)
        .bind(...binds, stream, days, ack, summary, source, t, prev.id, extraJson).run();
      ids[slug] = prev.id;
    } else {
      const id = crypto.randomUUID();
      await env.DB.prepare(`INSERT INTO jn_jobs (id, group_id, portal_slug, employer_id, company_name, business_address, title, duties, employment_type, permanence, hours_week, language,
        wage_amount, wage_unit, hourly_cents, benefits, city, province, locations, contact_name, contact_email, contact_phone, apply_method, education, experience, noc, teer,
        stream, duration_days, status, ack_warnings, checker_json, source_text, created, updated, extras_json)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,'draft',?30,?31,?32,?33,?33,?34)`)
        .bind(id, groupId, slug, employer.id, ...binds, stream, days, ack, summary, source, t, extraJson).run();
      ids[slug] = id;
    }
  }
  for (const prev of existing) {
    if (!quote.portals.includes(prev.portal_slug) && (prev.status === "draft" || prev.status === "pending")) {
      await env.DB.prepare(`DELETE FROM jn_jobs WHERE id = ?1`).bind(prev.id).run();
    }
  }
  await logChanges(env, auditBefore, await snapshot(env, `group_id = ?1 AND employer_id = ?2`, [groupId, employer.id]), { kind: "poster", who: employer.email }, "edited");
  const notice = !chosen.locked && quote.bundle && chosen.portals.length < PORTAL_ORDER.length
    ? `The ${money(quote.cents)} price includes all 4 boards, so this ad is set up on each of them.`
    : "";
  return { group_id: groupId, ids, quote, check, notice, fields };
}

// One ad (all boards it is on) with every field, for the Edit button in "Your ads".
async function adRoute(env, request, url) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in.", 401);
  const rows = await loadOwnedGroup(env, e.id, String(url.searchParams.get("group") || ""));
  if (!rows.length) return fail("That ad wasn't found on your account.", 404);
  const here = hostSlug(request);
  const row = rows.find((r) => r.portal_slug === here) || rows[0];
  return ok({ group_id: row.group_id, fields: { ...cleanJobFields(row), extras: storedExtras(row) }, stream: row.stream, duration_days: row.duration_days, portals: rows.map((r) => ({ slug: r.portal_slug, status: r.status, expires_at: r.expires_at })) });
}

export async function loadOwnedGroup(env, employerId, groupId) {
  const rows = (await env.DB.prepare(`SELECT * FROM jn_jobs WHERE group_id = ?1 AND employer_id = ?2 ORDER BY portal_slug`).bind(groupId, employerId).all()).results || [];
  return rows;
}

export function quoteForRows(rows) {
  const slugs = rows.filter((r) => r.status !== "removed").map((r) => r.portal_slug);
  return normalizeAdPortals(slugs);
}

export async function publishGroup(env, groupId, payVia) {
  const who = { promo: "System (published with a promotional offer)", sub: "System (published under a yearly plan)", partner: "System (published from a partner firm's portal: firm credits, plan or complimentary)" }[payVia] || "System (published at checkout: card payment or promotional offer)";
  return audited(env, `group_id = ?1`, [groupId], { kind: "system", who }, "published", () => publishGroupNow(env, groupId, payVia));
}
async function publishGroupNow(env, groupId, payVia) {
  const t = nowIso();
  const rows = (await env.DB.prepare(`SELECT id, stream, duration_days, status FROM jn_jobs WHERE group_id = ?1`).bind(groupId).all()).results || [];
  let n = 0;
  for (const row of rows) {
    if (row.status !== "draft" && row.status !== "pending") continue;
    const days = row.duration_days || durationFor(row.stream);
    const exp = new Date(Date.now() + days * 864e5).toISOString();
    await env.DB.prepare(`UPDATE jn_jobs SET status = 'active', published_at = ?1, expires_at = ?2, pay_via = ?3, updated = ?1 WHERE id = ?4 AND status IN ('draft','pending')`)
      .bind(t, exp, payVia || "ad", row.id).run();
    n++;
  }
  return n;
}

export async function applyCheckout(env, session) {
  await ensureJobs(env);
  const md = session.metadata || {};
  if (md.product !== "job-network" || !md.order_id) return { ok: false, error: "Payment not found.", status: 404 };
  const paid = session.payment_status === "paid" || session.payment_status === "no_payment_required" || (session.mode === "subscription" && session.status === "complete" && session.payment_status !== "unpaid");
  if (!paid) return { ok: false, error: "The payment isn't complete yet.", status: 402 };
  const order = await env.DB.prepare(`SELECT * FROM jn_orders WHERE id = ?1`).bind(md.order_id).first();
  if (!order) return { ok: false, error: "Order not found.", status: 404 };
  if (md.employer_id && md.employer_id !== order.employer_id) return { ok: false, error: "Payment not found.", status: 404 };
  if (session.amount_subtotal != null && Number(session.amount_subtotal) !== Number(order.amount_cents) && Number(session.amount_total) !== Number(order.amount_cents)) {
    return { ok: false, error: "The amount paid doesn't match this order.", status: 409 };
  }
  if (order.status === "paid") {
    if (order.kind === "ad" && order.group_id) await publishGroup(env, order.group_id, adPayVia(order));
    return { ok: true, already: true, kind: order.kind, group_id: order.group_id };
  }
  if (order.promo_id) {
    const red = await redeemPromo(env, order, { strict: Number(order.amount_cents) === 0 });
    if (red.error) return { ok: false, error: red.error, status: 409 };
  }
  const t = nowIso();
  if (typeof session.customer === "string" && session.customer) {
    await env.DB.prepare(`UPDATE jn_employers SET stripe_customer = ?1 WHERE id = ?2`).bind(session.customer, order.employer_id).run();
  }
  if (order.kind === "ad" && order.group_id) await publishGroup(env, order.group_id, adPayVia(order));
  if (order.kind === "sub") {
    const portals = JSON.parse(order.portals || "[]");
    const scope = order.sub_scope || (portals.length > 1 ? "network" : "portal");
    const portal = scope === "portal" ? (portals[0] || null) : null;
    const periodEnd = session.subscription_period_end ? new Date(Number(session.subscription_period_end) * 1000).toISOString() : new Date(Date.now() + 366 * 864e5).toISOString();
    await env.DB.prepare(`UPDATE jn_subs SET status = 'replaced', updated = ?1 WHERE employer_id = ?2 AND scope = ?3 AND COALESCE(portal_slug,'') = ?4 AND status IN ('active','trialing')`)
      .bind(t, order.employer_id, scope, portal || "").run();
    await env.DB.prepare(`INSERT INTO jn_subs (id, employer_id, scope, portal_slug, status, stripe_sub, stripe_customer, period_end, created, updated) VALUES (?1,?2,?3,?4,'active',?5,?6,?7,?8,?8)`)
      .bind(crypto.randomUUID(), order.employer_id, scope, portal, typeof session.subscription === "string" ? session.subscription : null, typeof session.customer === "string" ? session.customer : null, periodEnd, t).run();
  }
  const stripeId = typeof session.id === "string" && session.id.startsWith("cs_") ? session.id : null;
  await env.DB.prepare(`UPDATE jn_orders SET status = 'paid', paid_at = ?1, stripe_session = COALESCE(stripe_session, ?2) WHERE id = ?3`).bind(t, stripeId, order.id).run();
  // Kept for the receipt: the total charged and the tax in it, as Stripe reports them.
  const charged = Number.isFinite(Number(session.amount_total)) ? Number(session.amount_total) : null;
  const tax = Number.isFinite(Number(session.total_details?.amount_tax)) ? Number(session.total_details.amount_tax) : null;
  try { await env.DB.prepare(`UPDATE jn_orders SET total_cents = ?1, tax_cents = ?2 WHERE id = ?3`).bind(charged, tax, order.id).run(); } catch { /* older table: receipt uses amount_cents */ }
  const emp = await env.DB.prepare(`SELECT email, name FROM jn_employers WHERE id = ?1`).bind(order.employer_id).first();
  if (emp) await adminEvent(env, "jobs", { title: `💼 Job network payment ${money(order.amount_cents)}`, body: `${emp.name} · ${order.kind === "sub" ? "yearly plan" : "job ad"}${order.portals ? "\nBoards: " + order.portals : ""}` });
  if (emp) await sendEmail(env, env.ADMIN_EMAIL, `Job network payment ${money(order.amount_cents)}`,
    `${emp.name} (${emp.email}) paid ${money(order.amount_cents)} CAD for a ${order.kind === "sub" ? "yearly plan" : "job ad"}.\nOrder ${order.id}\nBoards: ${order.portals || ""}`);
  return { ok: true, kind: order.kind, group_id: order.group_id };
}

export async function confirmStripeSession(env, sessionId) {
  if (!env.STRIPE_SECRET_KEY) return { ok: false, error: "Card payment isn't switched on.", status: 503 };
  const session = await stripe(env, "GET", "checkout/sessions/" + encodeURIComponent(sessionId));
  if (session.mode === "subscription" && session.subscription && env.STRIPE_SECRET_KEY) {
    try {
      const sub = await stripe(env, "GET", "subscriptions/" + encodeURIComponent(typeof session.subscription === "string" ? session.subscription : session.subscription.id));
      session.subscription_period_end = sub.current_period_end;
      session.subscription = typeof session.subscription === "string" ? session.subscription : sub.id;
    } catch { /* the yearly end date falls back to one year from now */ }
  }
  return applyCheckout(env, session);
}

export async function startCheckout(env, request, employer, { kind, cents, orderId, name, returnPath }) {
  if (!env.STRIPE_SECRET_KEY) return { error: "Card payment isn't switched on yet. Email hello@workerpool.ca and we'll arrange payment.", status: 503 };
  const origin = new URL(request.url).origin;
  const back = safeReturn(request, returnPath);
  const params = {
    mode: kind === "sub" ? "subscription" : "payment",
    success_url: origin + back + (back.includes("?") ? "&" : "?") + "paid={CHECKOUT_SESSION_ID}",
    cancel_url: origin + back + (back.includes("?") ? "&" : "?") + "cancelled=1",
    client_reference_id: orderId,
    metadata: { product: "job-network", kind, order_id: orderId, employer_id: employer.id },
    line_items: [{ quantity: 1, price_data: { currency: "cad", unit_amount: String(cents), product_data: { name }, ...(kind === "sub" ? { recurring: { interval: "year" } } : {}) } }],
    ...(employer.stripe_customer ? { customer: employer.stripe_customer } : { customer_email: employer.email }),
    ...(env.STRIPE_TAX === "on" ? { automatic_tax: { enabled: "true" } } : {}),
  };
  if (kind !== "sub") params.payment_intent_data = { description: name, metadata: { product: "job-network", order_id: orderId } };
  const s = await stripe(env, "POST", "checkout/sessions", params);
  await env.DB.prepare(`UPDATE jn_orders SET stripe_session = ?1 WHERE id = ?2`).bind(s.id, orderId).run();
  await env.DB.prepare(`UPDATE jn_jobs SET status = 'pending', updated = ?1 WHERE group_id = (SELECT group_id FROM jn_orders WHERE id = ?2) AND status = 'draft'`)
    .bind(nowIso(), orderId).run();
  return { url: s.url };
}

const SAFE_RETURN = new Set(["/", "/job-network/", "/post-jobs/", "/portals/newcomer/", "/portals/youth/", "/portals/aboriginal/", "/portals/jobsforall/"]);
export function safeReturn(request, wanted) {
  if (hostSlug(request)) return "/";
  return SAFE_RETURN.has(wanted) ? wanted : "/job-network/";
}

export function liveUrls(slug, id) {
  return {
    primary: `https://${PORTALS[slug].host}/jobs/${id}`,
    preview: `https://workerpool.ca/portals/${slug}/jobs/${id}`,
  };
}

export function pageUrlFor(request, slug, id, custom) {
  const origin = new URL(request.url).origin;
  return custom ? `${origin}/jobs/${id}` : `${origin}/portals/${slug}/jobs/${id}`;
}
export function homeUrlFor(request, slug, custom) {
  const origin = new URL(request.url).origin;
  return custom ? `${origin}/` : `${origin}/portals/${slug}/`;
}

const PUBLIC_COLS = `id, promotion, extras_json, portal_slug, company_name, business_address, title, duties, employment_type, permanence, hours_week, language, wage_amount, wage_unit, hourly_cents, benefits, city, province, locations, contact_name, contact_email, contact_phone, apply_method, education, experience, noc, teer, status, published_at, expires_at, ended_at`; // no stream or duration_days: the LMIA wage stream is internal only

export async function publicJob(env, id, slug) {
  await expireJobs(env);
  const row = await env.DB.prepare(`SELECT ${PUBLIC_COLS} FROM jn_jobs WHERE id = ?1 AND portal_slug = ?2`).bind(id, slug).first();
  if (!row || row.status !== "active") return null;
  return row;
}

export async function searchJobs(env, url, request) {
  await ensureJobs(env);
  await expireJobs(env);
  const p = url.searchParams;
  const locked = hostSlug(request);
  const portal = locked || p.get("portal") || "";
  if (!PORTALS[portal]) return { error: "Choose a job board.", status: 400 };
  const q = (p.get("q") || "").trim().slice(0, 80).replace(/[%_]/g, "");
  const province = (p.get("province") || "").trim();
  const provinceOk = PROVINCES[province.toUpperCase()] ? province.toUpperCase() : "";
  const city = (p.get("city") || "").trim().slice(0, 60).replace(/[%_]/g, "");
  const noc = (p.get("noc") || "").replace(/\D/g, "").slice(0, 5);
  const teer = (p.get("teer") || "").replace(/\D/g, "").slice(0, 1);
  const stream = ""; // the wage stream is not a public filter
  const jobType = p.get("job_type") || "";
  const wageMin = Number(p.get("wage_min"));
  const where = ["portal_slug = ?1", "status = 'active'", "expires_at > ?2"];
  const binds = [portal, nowIso()];
  const add = (sql, val) => { binds.push(val); where.push(sql.replace("#", "?" + binds.length)); };
  if (provinceOk) add("province = #", provinceOk);
  if (city) add("LOWER(city) LIKE #", "%" + city.toLowerCase() + "%");
  if (noc) add("noc = #", noc);
  if (teer) add("teer = #", teer);
  if (stream) add("stream = #", stream);
  if (jobType === "full-time" || jobType === "part-time") add("employment_type = #", jobType);
  else if (["permanent", "seasonal", "temporary", "casual", "contract"].includes(jobType)) add("permanence = #", jobType);
  if (Number.isFinite(wageMin) && wageMin > 0) add("hourly_cents >= #", Math.round(wageMin * 100));
  if (q) {
    binds.push("%" + q.toLowerCase() + "%");
    const ph = "?" + binds.length;
    where.push(`(LOWER(title) LIKE ${ph} OR LOWER(company_name) LIKE ${ph} OR LOWER(city) LIKE ${ph} OR noc LIKE ${ph} OR LOWER(duties) LIKE ${ph})`);
  }
  const limit = Math.min(50, Math.max(1, parseInt(p.get("limit"), 10) || 20));
  const offset = Math.min(2000, Math.max(0, parseInt(p.get("offset"), 10) || 0));
  const whereSql = where.join(" AND ");
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jn_jobs WHERE ${whereSql}`).bind(...binds).first();
  binds.push(limit, offset);
  const rows = await env.DB.prepare(`SELECT id, promotion, title, company_name, city, province, noc, teer, employment_type, permanence, hours_week, wage_amount, wage_unit, hourly_cents, language, published_at, expires_at FROM jn_jobs WHERE ${whereSql} ORDER BY CASE WHEN promotion IN ('Featured','Sponsored') THEN 0 ELSE 1 END, published_at DESC,id LIMIT ?${binds.length - 1} OFFSET ?${binds.length}`).bind(...binds).all();
  return { portal, jobs: rows.results || [], total: total ? total.n : 0 };
}

function wageLabel(job) {
  if (!job.wage_amount) return "";
  const unit = { hour: "hour", week: "week", month: "month", year: "year" }[job.wage_unit] || "hour";
  return "$" + Number(job.wage_amount).toLocaleString("en-CA") + " / " + unit;
}

export function jobPageResponse(job, portal, pageUrl, homeUrl) {
  if (!job) {
    const html = layout(portal, homeUrl, "Job no longer posted", `<main class="wrap"><h1>This job is no longer posted</h1><p>The ad has ended or it was removed. <a href="${escapeHtml(homeUrl)}">Back to ${escapeHtml(portal.name)}</a></p></main>`, "", true);
    return new Response(html, { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  }
  const ld = jobPostingJsonLd(job, portal, pageUrl);
  const extra = storedExtras(job);
  if (extra.vacancies) ld.totalJobOpenings = Number(extra.vacancies);
  if (extra.start_date) ld.jobStartDate = extra.start_date;
  if (extra.schedule) ld.workHours = extra.schedule;
  if (extra.incentives) ld.incentiveCompensation = extra.incentives;
  if (extra.licences) ld.qualifications = extra.licences;
  if (extra.logo) ld.hiringOrganization.logo = extra.logo;
  if (extra.website) ld.hiringOrganization.sameAs = extra.website;
  if (extra.workplace === "Remote") {
    ld.jobLocationType = "TELECOMMUTE";
    ld.applicantLocationRequirements = { "@type": "Country", name: "Canada" };
  } else if (extra.workplace) {
    delete ld.jobLocationType;
    delete ld.applicantLocationRequirements;
  }
  const board = portalFromHost(new URL(pageUrl).hostname);
  if (board) {
    // A registered business address need not be the work site.
    delete ld.jobLocation.address.streetAddress;
    delete ld.directApply;
    if (ld.baseSalary) ld.baseSalary.value.value = Number(job.wage_amount);
  }
  const loc = [job.city, PROVINCES[job.province] || job.province].filter(Boolean).join(", ");
  const desc = escapeHtml(String(job.duties || "").replace(/\s+/g, " ").slice(0, 180));
  const body = `<main class="wrap job">
    <p class="crumb"><a href="${escapeHtml(homeUrl)}">${escapeHtml(portal.name)}</a>${board && PROVINCES[String(job.province || "").toUpperCase()] ? ` › <a href="/jobs-in/${slugify(PROVINCES[String(job.province).toUpperCase()])}/">${escapeHtml(PROVINCES[String(job.province).toUpperCase()])}</a>${job.city ? ` › <a href="/jobs-in/${slugify(PROVINCES[String(job.province).toUpperCase()])}/${slugify(job.city)}/">${escapeHtml(job.city)}</a>` : ""}` : ""}${board && /^\d{5}$/.test(job.noc || "") ? ` · <a href="/occupation/${job.noc}/">More ${escapeHtml(job.title)} jobs</a>` : ""}</p>
    <article>
      ${board && job.promotion ? `<p class="promo">${escapeHtml(job.promotion)}</p>` : ""}
      <h1>${escapeHtml(job.title)}</h1>
      ${board ? `<div class="toolActions"><button class="saveJob" data-job="${escapeHtml(job.id)}">Save job</button>
      <a href="/employers/${encodeURIComponent(job.id)}">Employer profile and openings</a><a href="/#resources">Career resources</a></div>` : ""}
      <p class="lead">${escapeHtml(job.company_name)} · ${escapeHtml(loc)}</p>
      <ul class="facts">
        <li>${escapeHtml(labelWork(job))}</li>
        <li>${escapeHtml(wageLabel(job))}</li>
        <li>NOC ${escapeHtml(job.noc || "—")} · TEER ${escapeHtml(job.teer || "—")}</li>
        <li>Language: ${escapeHtml(job.language || "—")}</li>
      </ul>
      ${board ? `<p><strong>Business address</strong> ${nl(job.business_address)}</p>
      <p><strong>Work location</strong> ${nl(job.locations || loc)}</p>` : ""}
      <h2>Duties</h2><div class="prose">${nl(job.duties)}</div>
      <h2>Requirements</h2><div class="prose"><p><strong>Education.</strong> ${nl(job.education)}</p><p><strong>Experience.</strong> ${nl(job.experience)}</p></div>
      <h2>Benefits</h2><div class="prose">${nl(job.benefits)}</div>
      ${extraDetails(extra, escapeHtml)}
      <h2>How to apply</h2>
      ${howToApply(job, portal, homeUrl, escapeHtml)}
      <p class="fine">Posted ${escapeHtml(whenMT(job.published_at))}. Scheduled to stay up until ${escapeHtml(whenMT(job.expires_at))}.</p>
    </article>
    <aside class="note">
      <p><strong>${escapeHtml(portal.name)}</strong> is for ${escapeHtml(portal.audience)}.</p>
      <p>${escapeHtml(AUDIENCE_COPY[portal.slug] || "")}</p>
      <p>A posting here is a recruitment record. It is not an LMIA decision. Who operates this board is on the <a href="${escapeHtml(homeUrl)}#about">About</a> page.</p>
    </aside>
  </main>`;
  const html = layout(portal, homeUrl, `${job.title}${loc ? " in " + loc : ""}`, body, jsonLdScript(ld), false, desc, pageUrl);
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=120" } });
}

function labelWork(job) {
  const type = job.employment_type === "part-time" ? "Part-time" : "Full-time";
  const perm = job.permanence ? job.permanence.charAt(0).toUpperCase() + job.permanence.slice(1) : "";
  const hours = job.hours_week ? job.hours_week + " h/week" : "";
  return [type, perm, hours].filter(Boolean).join(" · ");
}
function nl(s) { return escapeHtml(s || "—").replace(/\n/g, "<br>"); }
export function whenMT(iso) {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "long", timeStyle: "short" }) + " MT"; }
  catch { return iso; }
}

const boardColors = { youth: "#D80621", newcomer: "#D80621", aboriginal: "#D80621", jobsforall: "#D80621" };
const AUDIENCE_COPY = {
  newcomer: "Newcomer Jobs Pool lists Canadian jobs for newcomers and immigrants. Check the duties, pay and work location on each ad, and confirm any licence or credential the employer asks for before you apply.",
  youth: "Youth Jobs Pool lists Canadian jobs for people ages 15 to 30. Check hours, start date and how you will get to the work site, including evening or weekend shifts.",
  aboriginal: "Aboriginal Jobs Pool lists Canadian jobs for First Nations, Inuit and Métis job seekers. Check the work location, travel and accommodation details on each ad before you apply.",
  jobsforall: "Jobs For All Pool is a national Canadian job board. Compare pay, hours and location, and confirm the work site before you apply or plan a move.",
};
function clip(text, max) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  return s.slice(0, max - 1).replace(/\s+\S*$/, "") + "…";
}

function layout(portal, homeUrl, title, main, ld, noindex, description, canonical) {
  const desc = clip(description || portal.audience + ". " + portal.name + ".", 160);
  const pageTitle = clip(String(title || portal.name).includes(portal.name) ? title : `${title} · ${portal.name}`, 60);
  const url = canonical || homeUrl;
  const image = `https://${portal.host}/assets/boards/${portal.slug}.webp`;
  const tools = portalFromHost(new URL(homeUrl, "https://workerpool.ca").hostname) ? '<link rel="stylesheet" href="/assets/board-list.css?v=2"><link rel="stylesheet" href="/assets/board-tools.css?v=3"><script type="module" src="/assets/board-tools.js?v=4"></script>' : "";
  const og = `<meta property="og:type" content="website"><meta property="og:site_name" content="${escapeHtml(portal.name)}"><meta property="og:locale" content="en_CA"><meta property="og:title" content="${escapeHtml(pageTitle)}"><meta property="og:description" content="${escapeHtml(desc)}"><meta property="og:url" content="${escapeHtml(url)}"><meta property="og:image" content="${escapeHtml(image)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escapeHtml(pageTitle)}"><meta name="twitter:description" content="${escapeHtml(desc)}"><meta name="twitter:image" content="${escapeHtml(image)}"><link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/assets/favicon-ca.ico">`;
  return `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(pageTitle)}</title>
<meta name="description" content="${escapeHtml(desc)}">
${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ""}
<meta name="theme-color" content="${boardColors[portal.slug]}">
${noindex ? `<meta name="robots" content="noindex,follow">` : ""}
${og}
<link rel="stylesheet" href="/assets/job-portal.css?v=15">
${tools}${ld || ""}</head><body class="jp" data-mode="portal" data-portal="${escapeHtml(portal.slug)}" data-page="job">
<header class="bar"><a class="brand" href="${escapeHtml(homeUrl)}">${escapeHtml(portal.name)}</a><a class="ghost" href="${escapeHtml(homeUrl)}#about">About</a><a class="ghost" href="${escapeHtml(homeUrl)}#contact">Contact</a></header>
${main}
<footer class="foot"><div class="wrap"><p class="foot-brand"><a href="${escapeHtml(homeUrl)}#about"><img src="/assets/wp-mark.svg" width="22" height="22" alt=""> About</a></p><p>${escapeHtml(portal.name)} lists Canadian jobs. Resumes stay private. <a href="${escapeHtml(homeUrl)}#contact">Contact us</a> · <a href="mailto:${escapeHtml(portal.email)}">${escapeHtml(portal.email)}</a> · <a href="https://workerpool.ca/privacy/">Privacy</a> · <a href="https://workerpool.ca/terms/">Terms</a></p></div></footer>
<script src="/assets/chat.js?v=10" defer></script>
<script src="/assets/jn-analytics.js?v=1" defer></script>
</body></html>`;
}

export async function sitemapResponse(env, request, slug, custom) {
  await ensureJobs(env);
  await expireJobs(env);
  const origin = custom ? `https://${PORTALS[slug].host}` : new URL(request.url).origin;
  const home = custom ? origin + "/" : `${origin}/portals/${slug}/`;
  const rows = (await env.DB.prepare(`SELECT id, published_at, updated FROM jn_jobs WHERE portal_slug = ?1 AND status = 'active' AND expires_at > ?2 ORDER BY published_at DESC LIMIT 5000`).bind(slug, nowIso()).all()).results || [];
  const urls = [{ loc: home, lastmod: nowIso().slice(0, 10) }, ...rows.map((r) => ({
    loc: custom ? `${origin}/jobs/${r.id}` : `${origin}/portals/${slug}/jobs/${r.id}`,
    lastmod: String(r.updated || r.published_at || "").slice(0, 10),
  }))];
  // Browse pages with current ads (board domains only)
  if (custom) {
    for (const loc of await browseSitemapUrls(env, slug)) urls.push({ loc, lastmod: nowIso().slice(0, 10) });
    const employers = (await env.DB.prepare(`SELECT MIN(id) AS id, MAX(COALESCE(updated, published_at)) AS lastmod FROM jn_jobs WHERE portal_slug = ?1 AND status = 'active' AND expires_at > ?2 GROUP BY employer_id, company_name`).bind(slug, nowIso()).all()).results || [];
    for (const row of employers) urls.push({ loc: `${origin}/employers/${row.id}`, lastmod: String(row.lastmod || "").slice(0, 10) });
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map((u) => `  <url><loc>${escapeXml(u.loc)}</loc>${u.lastmod ? `<lastmod>${escapeXml(u.lastmod)}</lastmod>` : ""}</url>`).join("\n") + `\n</urlset>\n`;
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=300" } });
}
export function robotsResponse(request, slug, custom) {
  const origin = custom ? `https://${PORTALS[slug].host}` : new URL(request.url).origin;
  const map = custom ? `${origin}/sitemap.xml` : `${origin}/portals/${slug}/sitemap.xml`;
  return new Response(`User-agent: *\nAllow: /\n\nSitemap: ${map}\n`, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
function escapeXml(s) { return String(s).replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&apos;", '"': "&quot;" }[c])); }

export async function certificateHtml(env, employerId, { jobId, groupId }) {
  await expireJobs(env);
  let rows = [];
  if (groupId) rows = (await env.DB.prepare(`SELECT * FROM jn_jobs WHERE group_id = ?1 AND employer_id = ?2 ORDER BY portal_slug`).bind(groupId, employerId).all()).results || [];
  else if (jobId) {
    const one = await env.DB.prepare(`SELECT * FROM jn_jobs WHERE id = ?1 AND employer_id = ?2`).bind(jobId, employerId).first();
    rows = one ? [one] : [];
  }
  if (!rows.length) return null;
  const blocks = [];
  for (const job of rows) {
    const apps = (await env.DB.prepare(`SELECT name, email, phone, created FROM jn_applications WHERE job_id = ?1 ORDER BY created`).bind(job.id).all()).results || [];
    const urls = liveUrls(job.portal_slug, job.id);
    const portal = PORTALS[job.portal_slug];
    const ended = job.status === "removed" || job.status === "expired";
    blocks.push(`<section>
      <h2>${escapeHtml(portal.name)}</h2>
      <p>${escapeHtml(portal.audience)}. ${escapeHtml(portal.esdc)}.</p>
      <table>
        <tr><th>Company operating name</th><td>${escapeHtml(job.company_name)}</td></tr>
        <tr><th>Job title</th><td>${escapeHtml(job.title)}</td></tr>
        <tr><th>Live URL</th><td><a href="${escapeHtml(urls.primary)}">${escapeHtml(urls.primary)}</a></td></tr>
        <tr><th>Also on workerpool.ca</th><td><a href="${escapeHtml(urls.preview)}">${escapeHtml(urls.preview)}</a></td></tr>
        <tr><th>Status</th><td>${escapeHtml(job.status)}${job.ended_at ? " · ended " + escapeHtml(whenMT(job.ended_at)) : ""}</td></tr>
        <tr><th>Published</th><td>${escapeHtml(whenMT(job.published_at))} <span class="iso">${escapeHtml(job.published_at || "not published")}</span></td></tr>
        <tr><th>Scheduled expiry</th><td>${escapeHtml(whenMT(job.expires_at))} <span class="iso">${escapeHtml(job.expires_at || "—")}</span></td></tr>
        <tr><th>Active duration</th><td>${job.duration_days} consecutive days${AD_LENGTHS.some(([d]) => d === job.duration_days) ? " (" + lengthLabel(job.duration_days) + ")" : ""}, ${job.stream === "high" ? "high-wage" : "low-wage"} LMIA stream</td></tr>
        <tr><th>Applicants</th><td>${apps.length}</td></tr>
      </table>
      <h3>Applicant log</h3>
      ${apps.length ? `<ol>${apps.map((a) => `<li>${escapeHtml(whenMT(a.created))} — ${escapeHtml(a.name || "Applicant")} · ${escapeHtml(a.email || "")} ${escapeHtml(a.phone || "")}</li>`).join("")}</ol>` : "<p>No applications yet.</p>"}
      ${!job.published_at ? "<p><strong>This ad is not live yet.</strong> This sheet is not proof of recruitment until it is published.</p>" : ""}
      ${ended ? "<p>This record shows the ad did not stay up for the full scheduled window, or the window has ended.</p>" : ""}
    </section>`);
  }
  const first = rows[0];
  return `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><title>LMIA recruitment record · ${escapeHtml(first.title || "Job ad")}</title>
<style>
  body{font:16px/1.45 "Segoe UI",system-ui,sans-serif;color:#1b2628;margin:0;background:#f3f6f5}
  main{max-width:820px;margin:0 auto;padding:32px 20px 64px;background:#fff}
  h1{font-size:1.6rem;margin:0 0 8px} h2{font-size:1.2rem;margin:28px 0 8px;color:#2c5a54}
  table{width:100%;border-collapse:collapse} th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid #dcebe7}
  th{width:34%;color:#2c5a54;font-weight:650} .iso{display:block;color:#5a696b;font-size:.85rem}
  .banner{background:#efe7da;padding:12px 14px;border-radius:12px} button{font:inherit;background:#3f7a72;color:#fff;border:0;border-radius:999px;padding:8px 14px;cursor:pointer}
  @media print{body{background:#fff} button{display:none} main{padding:0}}
</style></head><body><main>
  <p><button type="button" onclick="print()">Print or save as PDF</button></p>
  <h1>LMIA recruitment record</h1>
  <p class="banner">This is a record of a job ad on a WorkerPool board: the live address, when it was published, when it is set to end, which audience the board is for, and who applied. It is not an LMIA, not a positive labour market opinion, and not a government certificate. WorkerPool is a job board and data processor. We are not a regulated Canadian immigration consultant and not a law firm.</p>
  <p>Poster account: ${escapeHtml(employerId)} is stored with WorkerPool and is not printed here. Company names below are the operating names typed on each ad.</p>
  ${blocks.join("\n")}
  <p>Generated ${escapeHtml(whenMT(nowIso()))}. Times are Mountain Time, plus the stored UTC timestamp.</p>
</main></body></html>`;
}

function resumeCheck(name, buf) {
  const ext = ((String(name).match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase();
  const tests = {
    pdf: [(b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46, "application/pdf"],
    docx: [(b) => b[0] === 0x50 && b[1] === 0x4b, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    doc: [(b) => b[0] === 0xd0 && b[1] === 0xcf, "application/msword"],
  };
  const t = tests[ext];
  if (!t) return { error: "Upload a PDF, DOC or DOCX resume." };
  if (buf.byteLength > RESUME_MAX) return { error: "That resume is over 5 MB." };
  if (buf.byteLength < 8 || !t[0](new Uint8Array(buf, 0, 8))) return { error: "That file doesn't look like a real PDF or Word document." };
  return { ext, mime: t[1] };
}

export async function handleJobs(request, env, ctx) {
  await ensureJobs(env);
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/jobs\/?/, "").replace(/\/$/, "");
  const method = request.method;
  if (route === "webhook" && method === "POST") return webhook(request, env);
  // Resume database (functions/_resumes.js): seeker profiles, and posters browsing them
  const resumeRes = await resumesRoute(route, method, env, request, url, { getSeeker, getEmployer, activeSubs, resumeCheck, ok, fail, hostSlug });
  if (resumeRes) return resumeRes;

  let body = {};
  const ctype = request.headers.get("content-type") || "";
  if (method === "POST" && ctype.includes("application/json")) {
    const raw = await request.text();
    if (raw.length > 80000) return fail("That request is too large.", 413);
    try { body = raw ? JSON.parse(raw) : {}; } catch { return fail("The form couldn't be read."); }
  }

  if (route === "alerts/check" && method === "GET" && hostSlug(request)) return ok({ready:Boolean(env.RESEND_API_KEY && env.JOB_ALERT_ADDRESS)});
  if (route === "alerts/check" && method === "POST" && hostSlug(request))
    return ok(await deliveryCheck(env, hostSlug(request)));
  if (route === "alerts" && method === "POST" && hostSlug(request)) {
    const slug = hostSlug(request);
    if (!ctype.includes("application/json") || !body || (request.headers.has("origin") && request.headers.get("origin") !== url.origin)) return fail("Invalid request.",403);
    return alertRequest(env,slug,await getSeeker(request,env,slug),body,ok,fail);
  }
  if (route === "alert-tick" && method === "POST" && env.JOB_ALERT_SECRET && request.headers.get("authorization") === "Bearer "+env.JOB_ALERT_SECRET)
    return ok({sent:await digest(env)});
  if (route === "portals" && method === "GET") {
    const live = await loadPlanPrices(env);
    return ok({
      portals: PORTAL_ORDER.map((s) => PORTALS[s]),
      prices: { adOne: live.adOne, adAll: live.adAll, subOne: live.subOne, subAll: live.subAll },
      duration: { low: 56, high: 28 },
      thresholds: WAGE_THRESHOLDS,
      consent: CONSENT_TEXT,
    });
  }
  if (route === "pricing" && method === "GET") return publicPricing(env);
  if (route === "promo" && method === "POST") return promoPreviewResponse(env, body);
  if (route === "collect" && method === "POST") return recordPortalVisit(env, request, body, ctx && ctx.waitUntil);
  if (route === "list" && method === "GET") {
    const r = await searchJobs(env, url, request);
    if (r.error) return fail(r.error, r.status || 400);
    return ok(r);
  }
  if (route.startsWith("job/") && method === "GET") {
    const id = route.slice(4);
    const slug = hostSlug(request) || url.searchParams.get("portal") || "";
    if (!PORTALS[slug]) return fail("Choose a job board.");
    const job = await publicJob(env, id, slug);
    if (!job) return fail("That job is not posted.", 404);
    const custom = !!hostSlug(request);
    return ok({ job, url: pageUrlFor(request, slug, id, custom) });
  }
  if (route === "check" && method === "POST") {
    const fields = cleanJobFields(body.fields || body);
    const chosen = portalsFor(request, body.portals || []);
    return ok({ check: checkJob(fields, { portals: chosen.portals, source_text: body.source_text || "" }) });
  }
  if (route === "parse" && method === "POST") {
    const { parseJobBankText } = await import("../assets/job-check.js");
    const text = String(body.text || "").slice(0, 40000);
    const parsed = parseJobBankText(text);
    const fields = cleanJobFields(parsed.fields);
    const chosen = portalsFor(request, body.portals || []);
    return ok({ fields, notes: parsed.notes, check: checkJob(fields, { portals: chosen.portals, source_text: text }) });
  }

  if (route === "seeker/signup" && method === "POST") return seekerSignup(env, request, body);
  if (route === "seeker/login" && method === "POST") return seekerLogin(env, request, body);
  if (route === "seeker/logout" && method === "POST") return seekerLogout(env, request);
  if (route === "seeker/me" && method === "GET") return seekerMe(env, request);
  if (route === "seeker/delete" && method === "POST") return seekerDelete(env, request, body);
  if (route === "apply" && method === "POST") return apply(env, request);
  if (route === "quick-apply" && method === "POST") return quickApply(env, request);

  if (route === "employer/signup" && method === "POST") return employerSignup(env, request, body);
  if (route === "employer/login" && method === "POST") return employerLogin(env, request, body);
  if (route === "employer/logout" && method === "POST") return employerLogout(env, request);
  if (route === "employer/me" && method === "GET") return employerMe(env, request);
  if (route === "employer/go" && method === "GET") return employerGo(env, request, url);
  if (route === "employer/claim" && method === "GET") return employerClaim(env, request, url);
  if (route === "employer/forgot" && method === "POST") return forgotPassword(env, request, body, "emp");
  if (route === "employer/reset" && method === "POST") return resetPassword(env, request, body, "emp");
  if (route === "seeker/forgot" && method === "POST") return forgotPassword(env, request, body, "seek");
  if (route === "seeker/reset" && method === "POST") return resetPassword(env, request, body, "seek");
  if (route === "save" && method === "POST") return saveRoute(env, request, body);
  if (route === "checkout" && method === "POST") return checkoutRoute(env, request, body);
  if (route === "subscribe" && method === "POST") return subscribeRoute(env, request, body);
  if ((route === "paid" && method === "GET") || (route === "paid" && method === "POST")) return paidRoute(env, request, url);
  if (route === "mine" && method === "GET") return mineRoute(env, request);
  if (route === "ad" && method === "GET") return adRoute(env, request, url);
  if (route === "applicants" && method === "GET") return applicantsRoute(env, request, url);
  if (route === "resume" && method === "GET") return resumeRoute(env, request, url);
  if (route === "certificate" && method === "GET") return certificateRoute(env, request, url);
  if (route === "end" && method === "POST") return endRoute(env, request, body);
  if (route === "contact" && method === "POST") return contactRoute(env, request, body);
  if (route === "receipt.pdf" && method === "GET") return receiptRoute(env, request, url);
  if (route === "postings.pdf" && method === "GET") {
    const employer = await getEmployer(request,env);
    if (!employer) return fail("Sign in.",401);
    const slug = hostSlug(request);
    const id = url.searchParams.get("id");
    const group = slug ? "" : url.searchParams.get("group");
    if ((slug || url.searchParams.has("id")) && !id) return fail("Select an ad.");
    await expireJobs(env);
    const args = [employer.id];
    if (slug) args.push(slug);
    if (id) args.push(id);
    if (group) args.push(group);
    const ads = (await env.DB.prepare(`SELECT * FROM jn_jobs WHERE employer_id=?
      ${slug ? "AND portal_slug=?" : ""} ${id ? "AND id=?" : ""} ${group ? "AND group_id=?" : ""}
      ORDER BY created DESC,group_id,portal_slug`).bind(...args).all()).results;
    if (!ads.length) return fail("No matching ads.",404);
    const bytes = await adsPdf(ads,null,pdfContext(env,request));
    return new Response(bytes,{headers:{"content-type":"application/pdf","cache-control":"private, no-store",
      "content-disposition":`attachment; filename="workerpool-${id ? "ad-"+id.replace(/[^a-zA-Z0-9_-]/g,"") : group ? "package" : "all-ads"}.pdf"`}});
  }
  if (route.startsWith("admin/")) {
    const sub = route.slice(6);
    const slug = hostSlug(request);
    if (slug) {
      if (sub === "login" && method === "POST") {
        const result = await boardLogin(env,slug,request,body?.password);
        if (result.limited) return fail("Try again in 15 minutes.",429);
        return result.token ? ok(result) : fail("Check your board password or ask WorkerPool to set it.",401);
      }
      const logout = sub === "logout" && method === "POST";
      if (!await boardSession(env,slug,request,logout)) return fail("Sign in to this board.",401);
      if (logout) return ok({});
      if (!await boardAllowed(env,slug,sub,method,url,body)) return fail("Unavailable on this board.",403);
    } else {
      if (!adminOk(request,env)) return fail("Wrong admin key.",401);
      if (sub === "board-password" && method === "POST") {
        if (!Object.hasOwn(PORTALS,body.portal)) return fail("Choose a job board.");
        const error = await setPassword(env,body.portal,body.password);
        return error ? fail(error) : ok({});
      }
    }
    await expireJobs(env);
    if (sub === "inquiries" && method === "GET") return adminInquiries(env, request, url);
    if (sub === "inquiry-reply" && method === "POST") return adminInquiryReply(env, request, body);
    return adminRoute(env, request, sub, method, body, slug, url);
  }
  return fail("Not found.", 404);
}

async function seekerSignup(env, request, b) {
  const portal = hostSlug(request) || (PORTALS[b.portal] ? b.portal : "");
  if (!portal) return fail("Choose a job board.");
  const email = String(b.email || "").trim().toLowerCase();
  const name = String(b.name || "").trim().slice(0, 120);
  const phone = String(b.phone || "").trim().slice(0, 40);
  const pass = String(b.password || "");
  if (!name) return fail("Enter your name.");
  if (!isEmail(email)) return fail("Enter a valid email.");
  if (pass.length < 8) return fail("Use at least 8 characters for the password.");
  const ip = await ipHash(request);
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jn_seekers WHERE ip_hash = ?1 AND created > ?2`).bind(ip, new Date(Date.now() - 36e5).toISOString()).first();
  if (recent && recent.n >= 10) return fail("Too many new accounts from this connection. Try again later.", 429);
  const exists = await env.DB.prepare(`SELECT id FROM jn_seekers WHERE portal_slug = ?1 AND email = ?2`).bind(portal, email).first();
  if (exists) return fail("That email already has a job seeker account on " + PORTALS[portal].name + ". Sign in. Accounts are separate on each board.");
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO jn_seekers (id, portal_slug, email, name, phone, pass_hash, ip_hash, created) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)`)
    .bind(id, portal, email, name, phone, await hashPassword(pass), ip, nowIso()).run();
  const cookie = await openSeekerSession(env, id, portal);
  return ok({ seeker: { id, name, email, phone, portal } }, 200, cookie);
}
async function seekerLogin(env, request, b) {
  const portal = hostSlug(request) || (PORTALS[b.portal] ? b.portal : "");
  if (!portal) return fail("Choose a job board.");
  const email = String(b.email || "").trim().toLowerCase();
  const row = await env.DB.prepare(`SELECT * FROM jn_seekers WHERE portal_slug = ?1 AND email = ?2`).bind(portal, email).first();
  if (!row || !(await checkPassword(String(b.password || ""), row.pass_hash))) return fail("Email or password isn't right.", 401);
  return ok({ seeker: pubSeeker(row) }, 200, await openSeekerSession(env, row.id, portal));
}
async function seekerLogout(env, request) {
  const token = readCookie(request, SEEKER);
  if (token) await env.DB.prepare(`DELETE FROM jn_seeker_sessions WHERE token_hash = ?1`).bind(await sha256hex(token)).run();
  return ok({}, 200, clearCookie(SEEKER));
}
async function seekerMe(env, request) {
  const portal = hostSlug(request) || new URL(request.url).searchParams.get("portal") || "";
  const u = await getSeeker(request, env, PORTALS[portal] ? portal : "");
  return ok({ seeker: u ? pubSeeker(u) : null });
}
async function seekerDelete(env, request, b) {
  const portal = hostSlug(request) || (PORTALS[b.portal] ? b.portal : "");
  const u = await getSeeker(request, env, portal);
  if (!u) return fail("Sign in again.", 401);
  if (!(await checkPassword(String(b.password || ""), u.pass_hash))) return fail("Password isn't right.", 401);
  const apps = (await env.DB.prepare(`SELECT id, resume_key FROM jn_applications WHERE seeker_id = ?1`).bind(u.id).all()).results || [];
  for (const a of apps) {
    if (a.resume_key && env.RESUMES) await env.RESUMES.delete(a.resume_key).catch(() => {});
    await env.DB.prepare(`UPDATE jn_applications SET seeker_id = NULL, name = 'Deleted account', email = '', phone = '', note = '', resume_key = NULL, resume_name = NULL WHERE id = ?1`).bind(a.id).run();
  }
  await env.DB.prepare(`DELETE FROM jn_seeker_sessions WHERE seeker_id = ?1`).bind(u.id).run();
  await env.DB.prepare("DELETE FROM jn_alerts WHERE seeker=?1").bind(u.id).run();
  await deleteProfile(env, u.id);
  await env.DB.prepare(`DELETE FROM jn_seekers WHERE id = ?1`).bind(u.id).run();
  return ok({ deleted: true }, 200, clearCookie(SEEKER));
}

async function apply(env, request) {
  let fd;
  try { fd = await request.formData(); } catch { return fail("Upload your resume with the application form."); }
  const portal = hostSlug(request) || (PORTALS[String(fd.get("portal") || "")] ? String(fd.get("portal")) : "");
  if (!portal) return fail("Choose a job board.");
  const seeker = await getSeeker(request, env, portal);
  if (!seeker) return fail("Create a job seeker account on this board, or sign in, then apply.", 401);
  if (String(fd.get("consent") || "") !== "yes") return fail("Tick the privacy consent box before you apply. It is not optional.");
  const jobId = String(fd.get("job_id") || "");
  const job = await env.DB.prepare(`SELECT * FROM jn_jobs WHERE id = ?1 AND portal_slug = ?2 AND status = 'active' AND expires_at > ?3`).bind(jobId, portal, nowIso()).first();
  if (!job) return fail("That job is not open for applications.", 404);
  const dup = await env.DB.prepare(`SELECT id FROM jn_applications WHERE job_id = ?1 AND seeker_id = ?2`).bind(job.id, seeker.id).first();
  if (dup) return fail("You already applied to this job.");
  const day = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jn_applications WHERE seeker_id = ?1 AND created > ?2`).bind(seeker.id, new Date(Date.now() - 864e5).toISOString()).first();
  if (day && day.n >= 30) return fail("You've sent a lot of applications today. Continue tomorrow, or email the employer directly if the ad lists an address.", 429);
  const file = fd.get("resume");
  if (!file || typeof file === "string") return fail("Attach your resume as a PDF, DOC or DOCX.");
  const buf = await file.arrayBuffer();
  const checked = resumeCheck(file.name || "resume", buf);
  if (checked.error) return fail(checked.error);
  if (!env.RESUMES) return fail("Resume upload isn't switched on yet.", 503);
  const id = crypto.randomUUID();
  const key = `jobs/resumes/${id}.${checked.ext}`;
  const safeName = String(file.name || "resume").replace(/[^\w .()\-]/g, "_").slice(0, 120);
  await env.RESUMES.put(key, buf, { httpMetadata: { contentType: checked.mime } });
  const note = String(fd.get("note") || "").slice(0, 2000);
  const phone = String(fd.get("phone") || seeker.phone || "").slice(0, 40);
  const t = nowIso();
  await env.DB.prepare(`INSERT INTO jn_applications (id, job_id, portal_slug, seeker_id, name, email, phone, note, resume_key, resume_name, resume_type, consent_at, consent_text, consent_v, created)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?12)`)
    .bind(id, job.id, portal, seeker.id, seeker.name, seeker.email, phone, note, key, safeName, checked.mime, t, CONSENT_TEXT, CONSENT_V).run();
  await notifyApplication(env, { portal, job, name: seeker.name, email: seeker.email, phone, note, safeName, buf, account: true });
  return ok({ application_id: id });
}

// Emails for a new application: a receipt to the applicant, and the application with the resume to the poster and the ad's contact email.
async function notifyApplication(env, a) {
  // Emails about a board come from that board: its name as sender, its info@ address for replies.
  const B = PORTALS[a.portal], job = a.job, phone = a.phone, note = a.note, safeName = a.safeName, buf = a.buf;
  await sendEmail(env, a.email, `Application sent: ${job.title}`,
    `You applied to ${job.title} at ${job.company_name} on ${B.name}.\n\nThe employer can see your name, email, phone and resume. ${B.name} does not decide who is hired.\n\n${a.account ? `If you want your account and resume deleted, sign in at https://${B.host} and delete the account, or email ${B.email}.` : `You applied without an account. To have your resume deleted, email ${B.email}.`}\n\n${B.name} · https://${B.host} · ${B.email}`, B.email, { fromName: B.name });
  // The poster's account email always gets the application with the resume attached; the ad's contact email too, if different.
  const poster = await env.DB.prepare(`SELECT email FROM jn_employers WHERE id = ?1`).bind(job.employer_id).first();
  const to = [...new Set([poster && poster.email, job.contact_email].filter((e) => e && isEmail(e)).map((e) => e.toLowerCase()))];
  const body = `${a.name} applied to ${job.title} (${job.company_name}) on ${B.name}.\n\n`
    + `Name: ${a.name}\nEmail: ${a.email}\nPhone: ${phone || "not given"}\nResume: ${safeName} (attached)${note ? `\n\nMessage from the applicant:\n${note}` : ""}\n\n`
    + `You can also see every applicant by signing in at https://${B.host} or https://workerpool.ca/job-network/ → Your ads → Applicants.\n\n`
    + `The applicant agreed to share this with the employer for this job only. This notice is about an ad you posted. It is not a marketing email. Questions: ${B.email}`;
  const attachments = buf.byteLength <= RESUME_MAX ? [{ filename: safeName, content: toBase64(buf) }] : [];
  for (const addr of to) await sendEmail(env, addr, `New application: ${job.title} · ${a.name}`, body, B.email, { fromName: B.name, attachments });
}

// Quick apply: no account. A resume, an email (name and phone optional) and the consent tick. Saved like any application (seeker_id NULL).
async function quickApply(env, request) {
  let fd;
  try { fd = await request.formData(); } catch { return fail("Upload your resume with the application form."); }
  if (String(fd.get("website") || "")) return ok({ application_id: "" }); // spam trap
  const portal = hostSlug(request) || (PORTALS[String(fd.get("portal") || "")] ? String(fd.get("portal")) : "");
  if (!portal) return fail("Choose a job board.");
  if (isBotRequest(request)) return fail("Open this page in a browser to apply.", 403);
  if (String(fd.get("consent") || "") !== "yes") return fail("Tick the privacy consent box before you apply. It is not optional.");
  const email = String(fd.get("email") || "").trim().toLowerCase().slice(0, 120);
  if (!isEmail(email)) return fail("Enter your email so the employer can reply.");
  const name = String(fd.get("name") || "").trim().slice(0, 120) || email.split("@")[0];
  const phone = String(fd.get("phone") || "").trim().slice(0, 40);
  const jobId = String(fd.get("job_id") || "");
  const job = await env.DB.prepare(`SELECT * FROM jn_jobs WHERE id = ?1 AND portal_slug = ?2 AND status = 'active' AND expires_at > ?3`).bind(jobId, portal, nowIso()).first();
  if (!job) return fail("That job is not open for applications.", 404);
  const dup = await env.DB.prepare(`SELECT id FROM jn_applications WHERE job_id = ?1 AND lower(email) = ?2`).bind(job.id, email).first();
  if (dup) return fail("This email already applied to this job.");
  const ip = await ipHash(request);
  await env.DB.prepare(`ALTER TABLE jn_applications ADD COLUMN ip_hash TEXT`).run().catch(() => {});
  const day = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jn_applications WHERE (lower(email) = ?1 OR ip_hash = ?2) AND created > ?3`).bind(email, ip, new Date(Date.now() - 864e5).toISOString()).first();
  if (day && day.n >= 30) return fail("You've sent a lot of applications today. Continue tomorrow, or email the employer directly if the ad lists an address.", 429);
  const file = fd.get("resume");
  if (!file || typeof file === "string") return fail("Attach your resume as a PDF, DOC or DOCX.");
  const buf = await file.arrayBuffer();
  const checked = resumeCheck(file.name || "resume", buf);
  if (checked.error) return fail(checked.error);
  if (!env.RESUMES) return fail("Resume upload isn't switched on yet.", 503);
  const id = crypto.randomUUID();
  const key = `jobs/resumes/${id}.${checked.ext}`;
  const safeName = String(file.name || "resume").replace(/[^\w .()\-]/g, "_").slice(0, 120);
  await env.RESUMES.put(key, buf, { httpMetadata: { contentType: checked.mime } });
  const note = String(fd.get("note") || "").slice(0, 2000);
  const t = nowIso();
  await env.DB.prepare(`INSERT INTO jn_applications (id, job_id, portal_slug, seeker_id, name, email, phone, note, resume_key, resume_name, resume_type, consent_at, consent_text, consent_v, created, ip_hash)
    VALUES (?1,?2,?3,NULL,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?11,?14)`)
    .bind(id, job.id, portal, name, email, phone, note, key, safeName, checked.mime, t, CONSENT_TEXT, CONSENT_V, ip).run();
  await notifyApplication(env, { portal, job, name, email, phone, note, safeName, buf, account: false });
  return ok({ application_id: id });
}

// "How to apply" on an ad: quick apply (no account), apply with an account, and the employer's email and phone as links.
function howToApply(job, portal, homeUrl, escapeHtml) {
  const subject = encodeURIComponent(`Application: ${job.title} (${portal.name})`);
  const mail = (e) => `<a href="mailto:${escapeHtml(e)}?subject=${subject}">${escapeHtml(e)}</a>`;
  // Emails typed into the "how to apply" text become links too
  const linked = (t) => escapeHtml(t).replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (m) => `<a href="mailto:${m}?subject=${subject}">${m}</a>`);
  const contact = [job.apply_method ? linked(job.apply_method) : "", job.contact_name ? escapeHtml(job.contact_name) : "",
    job.contact_email && isEmail(job.contact_email) && !String(job.apply_method || "").toLowerCase().includes(String(job.contact_email).toLowerCase()) ? mail(job.contact_email) : "",
    job.contact_phone ? `<a href="tel:${escapeHtml(String(job.contact_phone).replace(/[^\d+]/g, ""))}">${escapeHtml(job.contact_phone)}</a>` : ""].filter(Boolean).join(" · ");
  const id = escapeHtml(job.id), home = escapeHtml(homeUrl);
  return `<div class="prose"><p>Apply on this board with your resume${contact ? `, or contact the employer: ${contact}` : "."}</p></div>
      <p class="applyRow"><a class="btn" href="${home}#quick=${id}">Quick apply, no account</a> <a class="btn ghost" href="${home}#apply=${id}">Apply with my account</a>${job.contact_email && isEmail(job.contact_email) ? ` <a class="btn ghost" href="mailto:${escapeHtml(job.contact_email)}?subject=${subject}">Email my CV</a>` : ""}</p>
      <p class="fine">Quick apply: upload your CV and add your email. No account or password needed.</p>`;
}

async function employerSignup(env, request, b) {
  const email = String(b.email || "").trim().toLowerCase();
  const name = String(b.name || "").trim().slice(0, 120);
  const phone = String(b.phone || "").trim().slice(0, 40);
  const pass = String(b.password || "");
  if (!name) return fail("Enter your name.");
  if (!isEmail(email)) return fail("Enter a valid email.");
  if (pass.length < 8) return fail("Use at least 8 characters for the password.");
  const ip = await ipHash(request);
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jn_employers WHERE ip_hash = ?1 AND created > ?2`).bind(ip, new Date(Date.now() - 36e5).toISOString()).first();
  if (recent && recent.n >= 8) return fail("Too many new accounts from this connection. Try again later.", 429);
  const exists = await env.DB.prepare(`SELECT id FROM jn_employers WHERE email = ?1`).bind(email).first();
  if (exists) return fail("That email already has a poster account. Sign in. One account can post for more than one company.");
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO jn_employers (id, email, name, phone, pass_hash, ip_hash, created) VALUES (?1,?2,?3,?4,?5,?6,?7)`)
    .bind(id, email, name, phone, await hashPassword(pass), ip, nowIso()).run();
  return ok({ employer: { id, name, email, phone } }, 200, await openEmployerSession(env, id));
}
async function employerLogin(env, request, b) {
  const email = String(b.email || "").trim().toLowerCase();
  const row = await env.DB.prepare(`SELECT * FROM jn_employers WHERE email = ?1`).bind(email).first();
  if (!row || !(await checkPassword(String(b.password || ""), row.pass_hash))) return fail("Email or password isn't right.", 401);
  return ok({ employer: pubEmployer(row) }, 200, await openEmployerSession(env, row.id));
}
/* Forgot password, for posters (one account for workerpool.ca and all 4 boards) and for job seekers (one per board).
   The emailed link opens the page the person was on with #reset=TOKEN; tokens are one-use and last 1 hour.
   The answer is the same whether or not the email has an account. */
async function resetTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS jn_resets (token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, account_id TEXT NOT NULL,
    portal TEXT, expires TEXT NOT NULL, used TEXT, created TEXT NOT NULL)`).run();
}
async function forgotPassword(env, request, b, kind) {
  const email = String(b.email || "").trim().toLowerCase();
  if (!isEmail(email)) return fail("Enter the email you signed up with.");
  await resetTable(env);
  const portal = kind === "seek" ? (hostSlug(request) || (PORTALS[b.portal] ? b.portal : "")) : "";
  if (kind === "seek" && !portal) return fail("Choose a job board.");
  const row = kind === "emp"
    ? await env.DB.prepare(`SELECT id, name FROM jn_employers WHERE email = ?1`).bind(email).first()
    : await env.DB.prepare(`SELECT id, name FROM jn_seekers WHERE portal_slug = ?1 AND email = ?2`).bind(portal, email).first();
  const since = new Date(Date.now() - 3600e3).toISOString();
  if (row) {
    const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jn_resets WHERE account_id = ?1 AND created > ?2`).bind(row.id, since).first();
    if (!recent || recent.n < 5) {
      const token = randomToken();
      await env.DB.prepare(`INSERT INTO jn_resets (token_hash, kind, account_id, portal, expires, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
        .bind(await sha256hex(token), kind, row.id, portal || null, new Date(Date.now() + 3600e3).toISOString(), nowIso()).run();
      const u = new URL(request.url);
      let back = SAFE_RETURN.has(String(b.return_path || "")) ? b.return_path : (kind === "emp" && !hostSlug(request) ? "/job-network/" : "/");
      if (hostSlug(request) && back !== "/") back = "/";
      const link = `${u.origin}${back}#reset=${token}&k=${kind}`;
      const where = kind === "emp" ? "your WorkerPool poster account (the same login for workerpool.ca and all 4 job boards)" : `your job seeker account on ${PORTALS[portal].name}`;
      const B = PORTALS[portal || hostSlug(request)];
      await sendEmail(env, email, "Reset your password",
        `Hi ${row.name || ""},\n\nSomeone asked to reset the password for ${where}.\n\nSet a new password here (the link works once, for 1 hour):\n${link}\n\nIf this wasn't you, ignore this email. Your password stays the same.${B ? `\n\n${B.name} · ${B.email}` : ""}`,
        B ? B.email : undefined, B ? { fromName: B.name } : {});
    }
  }
  return ok({ sent: true });
}
async function resetPassword(env, request, b, kind) {
  const token = String(b.token || "");
  const pass = String(b.password || "");
  if (pass.length < 8) return fail("Use at least 8 characters for the password.");
  await resetTable(env);
  const r = await env.DB.prepare(`SELECT * FROM jn_resets WHERE token_hash = ?1 AND kind = ?2`).bind(await sha256hex(token), kind).first();
  if (!r || r.used || r.expires < nowIso()) return fail("This reset link has expired or was already used. Ask for a new one.", 400);
  await env.DB.prepare(`UPDATE jn_resets SET used = ?1 WHERE token_hash = ?2`).bind(nowIso(), r.token_hash).run();
  const hash = await hashPassword(pass);
  if (kind === "emp") {
    await env.DB.prepare(`UPDATE jn_employers SET pass_hash = ?1 WHERE id = ?2`).bind(hash, r.account_id).run();
    await env.DB.prepare(`DELETE FROM jn_employer_sessions WHERE employer_id = ?1`).bind(r.account_id).run();
    const row = await env.DB.prepare(`SELECT * FROM jn_employers WHERE id = ?1`).bind(r.account_id).first();
    return ok({ employer: pubEmployer(row) }, 200, await openEmployerSession(env, row.id));
  }
  await env.DB.prepare(`UPDATE jn_seekers SET pass_hash = ?1 WHERE id = ?2`).bind(hash, r.account_id).run();
  await env.DB.prepare(`DELETE FROM jn_seeker_sessions WHERE seeker_id = ?1`).bind(r.account_id).run();
  const row = await env.DB.prepare(`SELECT * FROM jn_seekers WHERE id = ?1`).bind(r.account_id).first();
  return ok({ seeker: pubSeeker(row) }, 200, await openSeekerSession(env, row.id, row.portal_slug));
}
/* One-click sign-in across the five sites. Each site keeps its own sign-in (browsers don't share them between domains),
   so a signed-in poster's "Open my account on …" link goes to employer/go here, which makes a one-use code that lasts 60 seconds
   and only works on the site it was made for, then sends the browser to employer/claim on that site, which signs them in there.
   The code is stored hashed (table jn_handoffs); the password never leaves the site it was typed on. */
const HANDOFF_SECONDS = 60;
const siteHost = (to) => (to === "network" ? "workerpool.ca" : PORTALS[to] ? PORTALS[to].host : "");
const landingFor = (host) => (host === "workerpool.ca" ? "/job-network/" : "/#post");
const bareHost = (request) => new URL(request.url).hostname.replace(/^www\./, "");
async function handoffTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS jn_handoffs (token_hash TEXT PRIMARY KEY, employer_id TEXT NOT NULL, host TEXT NOT NULL,
    expires TEXT NOT NULL, used TEXT, created TEXT NOT NULL)`).run();
}
const redirect = (to, cookie) => new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer", ...(cookie ? { "set-cookie": cookie } : {}) } });
async function employerGo(env, request, url) {
  const host = siteHost(url.searchParams.get("to") || "");
  if (!host) return fail("Choose a site.", 400);
  const e = await getEmployer(request, env);
  if (!e) return redirect(`https://${host}${landingFor(host)}`); // not signed in here: just open the site
  if (host === bareHost(request)) return redirect(landingFor(host));
  await handoffTable(env);
  const token = randomToken(), now = Date.now();
  await env.DB.prepare(`DELETE FROM jn_handoffs WHERE expires < ?1`).bind(new Date(now - 864e5).toISOString()).run();
  await env.DB.prepare(`INSERT INTO jn_handoffs (token_hash, employer_id, host, expires, created) VALUES (?1,?2,?3,?4,?5)`)
    .bind(await sha256hex(token), e.id, host, new Date(now + HANDOFF_SECONDS * 1000).toISOString(), new Date(now).toISOString()).run();
  return redirect(`https://${host}/api/jobs/employer/claim?t=${token}`);
}
async function employerClaim(env, request, url) {
  const host = bareHost(request);
  const landing = landingFor(host);
  const t = url.searchParams.get("t") || "";
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(t)) return redirect(landing);
  await handoffTable(env);
  const hash = await sha256hex(t), now = nowIso();
  // Used once, on the site it was made for, within 60 seconds.
  const res = await env.DB.prepare(`UPDATE jn_handoffs SET used = ?1 WHERE token_hash = ?2 AND host = ?3 AND used IS NULL AND expires > ?1`).bind(now, hash, host).run();
  if (!res?.meta?.changes) return redirect(landing);
  const row = await env.DB.prepare(`SELECT employer_id FROM jn_handoffs WHERE token_hash = ?1`).bind(hash).first();
  const exists = row && await env.DB.prepare(`SELECT id FROM jn_employers WHERE id = ?1`).bind(row.employer_id).first();
  if (!exists) return redirect(landing);
  return redirect(landing, await openEmployerSession(env, row.employer_id));
}

async function employerLogout(env, request) {
  const token = readCookie(request, EMP);
  if (token) await env.DB.prepare(`DELETE FROM jn_employer_sessions WHERE token_hash = ?1`).bind(await sha256hex(token)).run();
  return ok({}, 200, clearCookie(EMP));
}
async function employerMe(env, request) {
  const e = await getEmployer(request, env);
  if (!e) return ok({ employer: null, subs: [] });
  const subs = await activeSubs(env, e.id);
  return ok({ employer: pubEmployer(e), subs, coversNetwork: subscriptionCovers(subs, PORTAL_ORDER), partner: await firmBilling(env, e) });
}

async function saveRoute(env, request, body) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in to save an ad.", 401);
  const r = await saveAds(env, e, body, request);
  if (r.error) return fail(r.error, r.status || 400, r.check ? { check: r.check } : undefined);
  return ok(r);
}

async function checkoutRoute(env, request, body) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in to publish.", 401);
  const groupId = String(body.group_id || "");
  let rows = await loadOwnedGroup(env, e.id, groupId);
  if (!rows.length) return fail("Save the ad first.", 404);
  const draftish = rows.filter((r) => r.status === "draft" || r.status === "pending");
  if (!draftish.length) return fail("This ad is already published.");
  const fields = cleanJobFields(rows[0]);
  const slugs = [...new Set(draftish.map((r) => r.portal_slug))];
  const norm = hostSlug(request) ? { portals: slugs, cents: PRICES.adOne, bundle: false, label: PORTALS[slugs[0]].name } : normalizeAdPortals(slugs);
  if (norm.error) return fail(norm.error);
  if (!hostSlug(request) && norm.bundle) {
    const have = new Set(rows.map((r) => r.portal_slug));
    for (const slug of norm.portals) if (!have.has(slug)) {
      const copy = { ...body, group_id: groupId, portals: norm.portals, fields, source_text: rows[0].source_text || "", acknowledgeWarnings: !!body.acknowledgeWarnings };
      await saveAds(env, e, copy, request);
      break;
    }
    rows = await loadOwnedGroup(env, e.id, groupId);
  }
  const check = checkJob(fields, { portals: norm.bundle ? norm.portals : slugs, source_text: rows[0].source_text || "" });
  if (!check.canPublish) return fail("Fill in the missing items before you pay or publish.", 400, { check });
  if (check.warning && !body.acknowledgeWarnings) return fail("Read the warnings and confirm you still want to publish.", 400, { check });
  if (e.partner_id) {
    const p = await firmOf(env, e);
    if (!p) return fail("Your firm's partner account isn't active. Contact WorkerPool.", 403, { check });
    const { useTool } = await import("./_ptools.js");
    const used = await useTool(env, p, "jb", `Job ad: ${fields.title || "Untitled"}`, groupId);
    if (!used) return fail("Your firm has no job ad credits left. Buy job ad credits or the monthly plan in your partner portal (Credits & billing), then publish again. Your ad is saved.", 402, { check, partner: true });
    await publishGroup(env, groupId, "partner");
    return ok({ published: true, via: "partner", how: used.how, check });
  }
  const subs = await activeSubs(env, e.id);
  const coverPortals = norm.bundle ? norm.portals : slugs;
  if (subscriptionCovers(subs, coverPortals)) {
    await publishGroup(env, groupId, "sub");
    return ok({ published: true, via: "subscription", check });
  }
  const prices = await loadPlanPrices(env);
  const planId = norm.bundle ? "ad_all" : "ad_one";
  const list = planId === "ad_all" ? prices.adAll : prices.adOne;
  if (list == null) return fail("That price is turned off.", 400, { check });
  const priced = await quotePromo(env, { code: body.promo_code, planId, listCents: list });
  if (priced.error) return fail(priced.error, 400, { check });
  const placed = await placeOrder(env, request, e, {
    kind: "ad", finalCents: priced.final_cents, listCents: priced.list_cents, discountCents: priced.discount_cents, promo: priced.promo,
    portals: norm.bundle ? norm.portals : slugs, groupId, name: `Job ad: ${fields.title || "Untitled"} (${norm.label || "job board"})`, returnPath: body.return_path,
  });
  if (placed.error) return fail(placed.error, placed.status || 400, { check, price_cents: placed.price_cents, list_cents: placed.list_cents, discount_cents: placed.discount_cents });
  return ok({ ...placed, check });
}

async function subscribeRoute(env, request, body) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in first.", 401);
  if (e.partner_id) return fail("Your firm's job ads are paid through your partner portal (Credits & billing).", 400);
  const locked = hostSlug(request);
  const scope = locked ? "portal" : (body.scope === "network" ? "network" : "portal");
  const portal = locked || body.portal || "";
  const quote = subQuote(scope, scope === "portal" ? portal : null);
  if (quote.error) return fail(quote.error);
  const subs = await activeSubs(env, e.id);
  if (subscriptionCovers(subs, quote.portals)) return fail("You already have a plan that covers this.");
  const prices = await loadPlanPrices(env);
  const planId = quote.scope === "network" ? "sub_all" : "sub_one";
  const list = planId === "sub_all" ? prices.subAll : prices.subOne;
  if (list == null) return fail("That plan is turned off.");
  const priced = await quotePromo(env, { code: body.promo_code, planId, listCents: list });
  if (priced.error) return fail(priced.error);
  const placed = await placeOrder(env, request, e, {
    kind: "sub", finalCents: priced.final_cents, listCents: priced.list_cents, discountCents: priced.discount_cents, promo: priced.promo,
    portals: quote.portals, subScope: quote.scope, name: quote.label + " — WorkerPool job network", returnPath: body.return_path,
  });
  if (placed.error) return fail(placed.error, placed.status || 400, { price_cents: placed.price_cents, list_cents: placed.list_cents, discount_cents: placed.discount_cents });
  return ok(placed);
}

async function placeOrder(env, request, employer, spec) {
  if (spec.finalCents > 0 && spec.finalCents < 50) {
    return { error: "That discount leaves less than $0.50, which card checkout can't charge. Use an offer that takes the price to $0, or a smaller discount.", status: 400, price_cents: spec.finalCents, list_cents: spec.listCents, discount_cents: spec.discountCents };
  }
  const orderId = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO jn_orders (id, employer_id, kind, amount_cents, currency, portals, group_id, sub_scope, status, created, list_cents, discount_cents, promo_id, promo_code)
    VALUES (?1,?2,?3,?4,'cad',?5,?6,?7,'pending',?8,?9,?10,?11,?12)`).bind(
    orderId, employer.id, spec.kind, spec.finalCents, JSON.stringify(spec.portals || []), spec.groupId || null, spec.subScope || null, nowIso(),
    spec.listCents, spec.discountCents || 0, spec.promo ? spec.promo.id : null, spec.promo && spec.promo.code ? spec.promo.code : null,
  ).run();
  if (spec.finalCents === 0) {
    const r = await applyCheckout(env, {
      payment_status: "no_payment_required",
      amount_subtotal: 0,
      mode: spec.kind === "sub" ? "subscription" : "payment",
      metadata: { product: "job-network", kind: spec.kind, order_id: orderId, employer_id: employer.id },
    });
    if (!r.ok) {
      await env.DB.prepare(`DELETE FROM jn_orders WHERE id = ?1 AND status = 'pending'`).bind(orderId).run();
      return { error: r.error || "The offer couldn't be applied.", status: r.status || 400, price_cents: 0, list_cents: spec.listCents, discount_cents: spec.discountCents };
    }
    return { free: true, published: spec.kind === "ad", subscribed: spec.kind === "sub", via: "promo", price_cents: 0, list_cents: spec.listCents, discount_cents: spec.discountCents, ...r };
  }
  try {
    const started = await startCheckout(env, request, employer, { kind: spec.kind, cents: spec.finalCents, orderId, name: spec.name, returnPath: spec.returnPath });
    if (started.error) {
      await env.DB.prepare(`DELETE FROM jn_orders WHERE id = ?1 AND status = 'pending'`).bind(orderId).run();
      return { error: started.error, status: started.status || 400, price_cents: spec.finalCents, list_cents: spec.listCents, discount_cents: spec.discountCents };
    }
    return { url: started.url, price_cents: spec.finalCents, list_cents: spec.listCents, discount_cents: spec.discountCents };
  } catch (err) {
    await env.DB.prepare(`DELETE FROM jn_orders WHERE id = ?1 AND status = 'pending'`).bind(orderId).run();
    return { error: err.message || "Checkout couldn't be opened.", status: 502, price_cents: spec.finalCents, list_cents: spec.listCents, discount_cents: spec.discountCents };
  }
}

async function paidRoute(env, request, url) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in again to confirm the payment.", 401);
  const sid = url.searchParams.get("session_id") || "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(sid)) return fail("Missing payment.");
  const order = await env.DB.prepare(`SELECT employer_id FROM jn_orders WHERE stripe_session = ?1`).bind(sid).first();
  if (!order || order.employer_id !== e.id) return fail("That payment belongs to another account.", 403);
  try {
    const r = await confirmStripeSession(env, sid);
    if (!r.ok) return fail(r.error || "Payment not confirmed.", r.status || 400);
    return ok(r);
  } catch (err) {
    return fail(err.message || "Stripe couldn't be reached.", 502);
  }
}

async function mineRoute(env, request) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in.", 401);
  await expireJobs(env);
  const locked = hostSlug(request);
  const rows = (await env.DB.prepare(`SELECT id, group_id, portal_slug, company_name, title, city, province, stream, duration_days, status, published_at, expires_at, ended_at, pay_via, noc, wage_amount, wage_unit, created, updated,
    (SELECT COUNT(*) FROM jn_visits v WHERE v.portal=jn_jobs.portal_slug AND v.path='/jobs/'||jn_jobs.id AND ${humanSql("v.")}) AS views,
    (SELECT COUNT(DISTINCT v.vid) FROM jn_visits v WHERE v.portal=jn_jobs.portal_slug AND v.path='/jobs/'||jn_jobs.id AND ${humanSql("v.")}) AS visitors
    FROM jn_jobs WHERE employer_id = ?1 ${locked ? "AND portal_slug = ?2" : ""} ORDER BY created DESC LIMIT 300`).bind(...(locked ? [e.id, locked] : [e.id])).all()).results || [];
  const counts = {};
  if (rows.length) {
    const ids = rows.map((r) => r.id);
    const qs = ids.map((_, i) => "?" + (i + 1)).join(",");
    const apps = (await env.DB.prepare(`SELECT job_id, COUNT(*) AS n FROM jn_applications WHERE job_id IN (${qs}) GROUP BY job_id`).bind(...ids).all()).results || [];
    for (const a of apps) counts[a.job_id] = a.n;
  }
  const subs = await activeSubs(env, e.id);
  // Paid orders, newest first, each with a receipt the poster can download.
  const orders = ((await env.DB.prepare(`SELECT id, kind, group_id, portals, amount_cents, COALESCE(total_cents, amount_cents) AS total_cents, promo_code, paid_at
    FROM jn_orders WHERE employer_id = ?1 AND status = 'paid' ORDER BY paid_at DESC LIMIT 200`).bind(e.id).all()).results || [])
    .map((o) => ({ ...o, number: receiptNumber(o) }));
  return ok({
    orders,
    jobs: rows.map((r) => ({ ...r, applicants: counts[r.id] || 0, urls: r.status === "active" ? liveUrls(r.portal_slug, r.id) : null })),
    subs,
  });
}

// The receipt for one paid order, for the poster who paid it (to keep, or to pass to the employer for reimbursement).
async function receiptRoute(env, request, url) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in.", 401);
  const order = await env.DB.prepare(`SELECT * FROM jn_orders WHERE id = ?1 AND employer_id = ?2`).bind(url.searchParams.get("order") || "", e.id).first();
  if (!order) return fail("That payment wasn't found on your account.", 404);
  if (order.status !== "paid") return fail("That order hasn't been paid, so there's no receipt yet.", 409);
  const ads = order.group_id ? ((await env.DB.prepare(`SELECT * FROM jn_jobs WHERE group_id = ?1 AND employer_id = ?2 ORDER BY portal_slug`).bind(order.group_id, e.id).all()).results || []) : [];
  const sub = order.kind === "sub" ? await env.DB.prepare(`SELECT * FROM jn_subs WHERE employer_id = ?1 AND created >= ?2 ORDER BY created LIMIT 1`).bind(e.id, order.paid_at || order.created).first() : null;
  const bytes = await receiptPdf({ order, employer: e, ads, sub, seller: await sellerInfo(env) });
  return new Response(bytes, { headers: { "content-type": "application/pdf", "cache-control": "private, no-store",
    "content-disposition": `attachment; filename="receipt-${receiptNumber(order)}.pdf"` } });
}

async function applicantsRoute(env, request, url) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in.", 401);
  const jobId = url.searchParams.get("job") || "";
  const job = await env.DB.prepare(`SELECT id, title, portal_slug, company_name FROM jn_jobs WHERE id = ?1 AND employer_id = ?2`).bind(jobId, e.id).first();
  if (!job) return fail("That ad wasn't found.", 404);
  const rows = (await env.DB.prepare(`SELECT id, name, email, phone, note, resume_name, created FROM jn_applications WHERE job_id = ?1 ORDER BY created`).bind(job.id).all()).results || [];
  return ok({ job, applicants: rows });
}

async function resumeRoute(env, request, url) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in.", 401);
  const id = url.searchParams.get("id") || "";
  const app = await env.DB.prepare(`SELECT a.* FROM jn_applications a JOIN jn_jobs j ON j.id = a.job_id WHERE a.id = ?1 AND j.employer_id = ?2`).bind(id, e.id).first();
  if (!app || !app.resume_key) return fail("No resume on that application.", 404);
  if (!env.RESUMES) return fail("File storage isn't switched on.", 503);
  const obj = await env.RESUMES.get(app.resume_key);
  if (!obj) return fail("That file is gone.", 404);
  return fileResponse(obj, app.resume_name || "resume", app.resume_type || "application/octet-stream");
}

async function certificateRoute(env, request, url) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in.", 401);
  const html = await certificateHtml(env, e.id, { jobId: url.searchParams.get("job") || "", groupId: url.searchParams.get("group") || "" });
  if (!html) return fail("That ad wasn't found.", 404);
  const download = url.searchParams.get("download") === "1";
  return new Response(html, { headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "private, no-store",
    "content-disposition": `${download ? "attachment" : "inline"}; filename="lmia-recruitment-record.html"`,
  } });
}

async function endRoute(env, request, body) {
  const e = await getEmployer(request, env);
  if (!e) return fail("Sign in.", 401);
  const id = String(body.id || "");
  const job = await env.DB.prepare(`SELECT id, status FROM jn_jobs WHERE id = ?1 AND employer_id = ?2`).bind(id, e.id).first();
  if (!job) return fail("That ad wasn't found.", 404);
  const t = nowIso();
  await audited(env, `id = ?1`, [id], { kind: "poster", who: e.email }, "ended",
    () => env.DB.prepare(`UPDATE jn_jobs SET status = 'removed', ended_at = ?1, updated = ?1 WHERE id = ?2`).bind(t, id).run());
  return ok({ ended: true });
}

function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function adminOk(request, env) {
  return !!(env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY));
}

async function contactRoute(env, request, b) {
  if (b && b.website) return ok({ sent: true });
  const locked = hostSlug(request);
  const portal = locked || (PORTALS[b.portal] ? b.portal : "");
  if (!PORTALS[portal]) return fail("Choose a job board.");
  const name = str(b.name, 120);
  const email = str(b.email, 160).toLowerCase();
  const phone = str(b.phone, 40);
  const subject = str(b.subject, 160);
  const message = str(b.message, 4000);
  const page = str(b.page || b.page_url, 500);
  if (!name) return fail("Enter your name.");
  if (!isEmail(email)) return fail("Enter a valid email.");
  if (!subject) return fail("Add a subject.");
  if (!message) return fail("Write a message.");
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM portal_inquiries WHERE email = ?1 AND created > ?2`).bind(email, new Date(Date.now() - 36e5).toISOString()).first();
  if (recent && recent.n >= 5) return fail("You've sent several messages. Email " + PORTALS[portal].email + " and we'll reply.", 429);
  const id = crypto.randomUUID();
  const now = nowIso();
  await env.DB.prepare(`INSERT INTO portal_inquiries (id, portal, name, email, phone, subject, message, page_url, status, created, updated) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'open',?9,?9)`)
    .bind(id, portal, name, email, phone || null, subject, message, page || null, now).run();
  try {
    await sendEmail(env, env.ADMIN_EMAIL, `Contact · ${PORTALS[portal].name}: ${subject}`,
      `${name} <${email}>${phone ? " · " + phone : ""} wrote via ${PORTALS[portal].name} (${PORTALS[portal].host}):\n\n${message}\n\n${page ? "Page: " + page + "\n\n" : ""}Reply in admin → Job Network → Inquiries, or from ${PORTALS[portal].email}.`, email);
  } catch { /* the inquiry is already stored */ }
  try {
    const { tgInquiry } = await import("./_telegram.js");
    await tgInquiry(env, { portal, name, email, phone, subject, message });
  } catch { /* alerts never block the form */ }
  return ok({ id, portal, mailbox: PORTALS[portal].email });
}

async function adminInquiries(env, request, url) {
  const portal = url.searchParams.get("portal") || "";
  if (portal && !PORTALS[portal]) return fail("Unknown job board.");
  const rows = portal
    ? (await env.DB.prepare(`SELECT * FROM portal_inquiries WHERE portal = ?1 ORDER BY created DESC LIMIT 300`).bind(portal).all()).results || []
    : (await env.DB.prepare(`SELECT * FROM portal_inquiries ORDER BY created DESC LIMIT 300`).all()).results || [];
  return ok({ rows: rows.map(inquiryView) });
}

async function adminInquiryReply(env, request, b) {
  const id = str(b.id, 80);
  const text = str(b.reply || b.body, 8000);
  if (!text) return fail("Write a reply first.");
  const row = await env.DB.prepare(`SELECT * FROM portal_inquiries WHERE id = ?1`).bind(id).first();
  if (!row) return fail("That message wasn't found.", 404);
  const board = PORTALS[row.portal];
  const from = board ? board.email : "info@workerpool.ca";
  const fromName = board ? board.name : "WorkerPool";
  const subject = /^re:/i.test(row.subject || "") ? row.subject : "Re: " + (row.subject || "your message");
  let send = { ok: false, error: "Email sending isn't configured (RESEND_API_KEY).", from, requested_from: from, fallback: false, notice: "Reply saved. Email sending isn't configured yet." };
  if (env.RESEND_API_KEY) {
    const html = escapeHtml(text).replace(/\n/g, "<br>");
    send = await sendMail(env, { from, fromName, to: [row.email], subject, text, html });
    if (!send.ok) send.notice = send.error || "The email provider rejected the reply. The reply is saved here.";
  }
  const now = nowIso();
  const status = send.ok ? (send.fallback ? "replied_fallback" : "replied") : "saved";
  await env.DB.prepare(`UPDATE portal_inquiries SET reply = ?1, replied_at = ?2, reply_from = ?3, reply_status = ?4, reply_notice = ?5, status = ?6, updated = ?2 WHERE id = ?7`)
    .bind(text, now, send.from || from, status, send.notice || "", send.ok ? "replied" : "open", id).run();
  return ok({
    id, saved: true, sent: !!send.ok, fallback: !!send.fallback,
    from: send.from || from, requested_from: from, notice: send.notice || (send.ok ? "Sent." : ""),
  });
}

function inquiryView(row) {
  const board = PORTALS[row.portal];
  return { ...row, portal_name: board ? board.name : row.portal, mailbox: board ? board.email : "" };
}

async function webhook(request, env) {
  const { verifyStripeSig } = await import("./api/_invoice-lib.js");
  const payload = await request.text();
  const secret = env.STRIPE_JOBS_WEBHOOK_SECRET || "";
  if (!secret) return fail("Webhook secret is not set.", 503);
  const good = await verifyStripeSig(payload, request.headers.get("stripe-signature"), secret);
  if (!good) return fail("Bad signature.", 400);
  let evt;
  try { evt = JSON.parse(payload); } catch { return fail("Bad payload.", 400); }
  if (evt.type === "checkout.session.completed" || evt.type === "checkout.session.async_payment_succeeded") {
    const session = evt.data && evt.data.object;
    if (session && session.metadata && session.metadata.product === "job-network") {
      if (session.mode === "subscription" && session.subscription) session.subscription_period_end = null;
      const r = await applyCheckout(env, session);
      return ok({ received: true, applied: !!r.ok });
    }
  }
  return ok({ received: true, ignored: evt.type });
}

export async function dispatchPortal(context) {
  const slug = hostSlug(context.request);
  const path = new URL(context.request.url).pathname;
  if (slug && /^\/admin(?:\/|\/index.html)?$/.test(path)) {
    return boardAdminPage(PORTALS[slug]);
  }
  if (slug && path === "/admin/jobs.js") return null;
  const action = classifyPortalRequest(context.request.url);
  if (!action) return null;
  if (action.type === "asset" && action.slug) {
    const match = new URL(context.request.url).pathname.match(/^\/employers\/([a-zA-Z0-9_-]{8,80})\/?$/);
    if (match) {
      await ensureJobs(context.env);
      return companyPage(context.env,action.slug,match[1],layout);
    }
    // Browse pages (functions/_browse.js): /browse/, /jobs-in/<province>/<city>/, /job-type/<type>/, /occupation/<noc>/
    const browse = matchBrowse(new URL(context.request.url).pathname);
    if (browse) {
      await ensureJobs(context.env);
      await expireJobs(context.env);
      return browsePage(context.env, action.slug, browse, layout);
    }
  }
  if (action.type === "sitemap") return sitemapResponse(context.env, context.request, action.slug, action.custom);
  if (action.type === "robots") return robotsResponse(context.request, action.slug, action.custom);
  if (action.type === "job") {
    await ensureJobs(context.env);
    const job = await publicJob(context.env, action.id, action.slug);
    return jobPageResponse(job, PORTALS[action.slug], pageUrlFor(context.request, action.slug, action.id, action.custom), homeUrlFor(context.request, action.slug, action.custom));
  }
  if (action.type === "redirect") return new Response(null, { status: 301, headers: { location: action.location, "cache-control": "no-store" } });
  if (action.type === "asset") return { asset: action };
  return null;
}
