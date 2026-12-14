import { snapshot, logChanges, queryLog, logCsvRows, adsPdf, ensureAudit } from "./_jn_audit.js";
import { pdfContext } from "./_ad_pdf.js";
// Job Network admin, live prices, promo codes, CSV exports and the four portal analytics tables.
// Created on first use from ensureJobs(). Nothing here writes to the WorkerPool `visits` table.
import { json as libJson, isEmail, fileResponse, parseUA } from "./_lib.js";
import { isBotRequest, botSql, humanSql } from "./_bots.js";
import {
  PORTALS, PORTAL_ORDER, PRICES, PROVINCES, cleanJobFields, hourlyCents, durationFor, portalFromHost,
} from "../assets/job-check.js";

export const EXTRA_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS jn_plans (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, scope TEXT NOT NULL, label TEXT NOT NULL, description TEXT,
    amount_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'cad', duration_days INTEGER,
    active INTEGER NOT NULL DEFAULT 1, updated TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS jn_promos (
    id TEXT PRIMARY KEY, code TEXT UNIQUE, label TEXT NOT NULL, description TEXT, kind TEXT NOT NULL, amount INTEGER NOT NULL,
    auto INTEGER NOT NULL DEFAULT 0, plans TEXT, starts_at TEXT, ends_at TEXT, max_redemptions INTEGER,
    redemptions INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created TEXT NOT NULL, updated TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS jn_promo_redemptions (
    id TEXT PRIMARY KEY, promo_id TEXT NOT NULL, order_id TEXT, employer_id TEXT, code TEXT, plan_id TEXT,
    discount_cents INTEGER NOT NULL, amount_cents INTEGER NOT NULL, created TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS jn_redeem_order ON jn_promo_redemptions (order_id)`,
  `CREATE TABLE IF NOT EXISTS jn_visits (
    id TEXT PRIMARY KEY, vid TEXT NOT NULL, portal TEXT NOT NULL, host TEXT, page TEXT, path TEXT, t TEXT NOT NULL,
    tz TEXT, lang TEXT, src TEXT, dev TEXT, browser TEXT, country TEXT, region TEXT, city TEXT, sec TEXT, clk TEXT, dur INTEGER DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS jn_visits_t ON jn_visits (t)`,
  `CREATE INDEX IF NOT EXISTS jn_visits_portal ON jn_visits (portal, t)`,
];

const ALTERS = [
  `ALTER TABLE jn_jobs ADD COLUMN promotion TEXT`,
  `ALTER TABLE jn_jobs ADD COLUMN extras_json TEXT`,
  `ALTER TABLE jn_orders ADD COLUMN list_cents INTEGER`,
  `ALTER TABLE jn_orders ADD COLUMN discount_cents INTEGER`,
  `ALTER TABLE jn_orders ADD COLUMN promo_id TEXT`,
  `ALTER TABLE jn_orders ADD COLUMN promo_code TEXT`,
  // What Stripe actually charged (tax included, when Stripe Tax is on), for the poster's receipt.
  `ALTER TABLE jn_orders ADD COLUMN total_cents INTEGER`,
  // Board visits: bot (1/0) and network ASN, set when the visit is saved (functions/_bots.js)
  `ALTER TABLE jn_visits ADD COLUMN bot INTEGER`,
  `ALTER TABLE jn_visits ADD COLUMN asn INTEGER`,
  `ALTER TABLE jn_orders ADD COLUMN tax_cents INTEGER`,
  `ALTER TABLE jn_applications ADD COLUMN status TEXT NOT NULL DEFAULT 'received'`,
  `ALTER TABLE jn_applications ADD COLUMN admin_notes TEXT`,
];

const PLAN_SEED = [
  ["ad_one", "ad", "one", "One board", "One job ad on a single board, for 1 year (or 6 or 3 months).", 999, null],
  ["ad_all", "ad", "all", "All 4 boards", "The same ad on all 4 boards.", 1999, null],
  ["sub_one", "sub", "one", "Yearly, one board", "Unlimited ads on one board for a year.", 15000, 365],
  ["sub_all", "sub", "all", "Yearly, all 4 boards", "Unlimited ads on all 4 boards for a year.", 45000, 365],
];

const PLAN_IDS = ["ad_one", "ad_all", "sub_one", "sub_all"];
const JOB_STATUSES = ["draft", "pending", "active", "paused", "expired", "archived", "removed", "rejected"];
const APP_STATUSES = ["received", "reviewed", "shortlisted", "rejected", "hired", "archived"];
const JOB_FIELDS = ["company_name", "business_address", "title", "duties", "employment_type", "permanence", "hours_week", "language", "wage_amount", "wage_unit", "benefits", "city", "province", "locations", "contact_name", "contact_email", "contact_phone", "apply_method", "education", "experience", "noc", "teer", "stream"];

const nowIso = () => new Date().toISOString();
const ok = (obj, status = 200) => libJson({ ok: true, ...obj }, status);
const fail = (error, status = 400, extra) => libJson({ ok: false, error, ...extra }, status);
const changed = (r) => !!(r && r.meta && r.meta.changes);
const rowsOf = (r) => (r && r.results) || [];

export async function migrateJobs(env) {
  for (const sql of ALTERS) {
    try { await env.DB.prepare(sql).run(); } catch { /* column already exists */ }
  }
}

export async function seedPlans(env) {
  const t = nowIso();
  for (const [id, kind, scope, label, description, amount, days] of PLAN_SEED) {
    await env.DB.prepare(`INSERT OR IGNORE INTO jn_plans (id, kind, scope, label, description, amount_cents, currency, duration_days, active, updated)
      VALUES (?1,?2,?3,?4,?5,?6,'cad',?7,1,?8)`).bind(id, kind, scope, label, description, amount, days, t).run();
  }
}

export async function loadPlanPrices(env) {
  const plans = rowsOf(await env.DB.prepare(`SELECT * FROM jn_plans`).all());
  const byId = Object.fromEntries(plans.map((r) => [r.id, r]));
  const pick = (id, fallback) => {
    const row = byId[id];
    if (!row) return fallback;
    return row.active ? Number(row.amount_cents) : null;
  };
  return {
    adOne: pick("ad_one", PRICES.adOne),
    adAll: pick("ad_all", PRICES.adAll),
    subOne: pick("sub_one", PRICES.subOne),
    subAll: pick("sub_all", PRICES.subAll),
    plans,
  };
}

export function discountCents(listCents, promo) {
  const list = Math.max(0, Math.round(Number(listCents) || 0));
  if (!promo) return { list_cents: list, discount_cents: 0, final_cents: list };
  let off = 0;
  if (promo.kind === "percent") off = Math.round(list * Math.min(100, Math.max(0, Number(promo.amount) || 0)) / 100);
  else off = Math.min(list, Math.max(0, Math.round(Number(promo.amount) || 0)));
  off = Math.min(list, Math.max(0, off));
  return { list_cents: list, discount_cents: off, final_cents: list - off };
}

function planList(promo) {
  try {
    const parsed = JSON.parse(promo.plans || "[]");
    return Array.isArray(parsed) ? parsed.filter((id) => PLAN_IDS.includes(id)) : [];
  } catch { return []; }
}

export function promoProblem(promo, now, planId) {
  if (!promo || !promo.active) return "That offer is turned off.";
  if (promo.starts_at && promo.starts_at > now) return "That offer hasn't started yet.";
  if (promo.ends_at && promo.ends_at <= now) return "That offer has expired.";
  if (promo.max_redemptions != null && Number(promo.redemptions) >= Number(promo.max_redemptions)) return "That offer has reached its redemption limit.";
  const plans = planList(promo);
  if (plans.length && planId && !plans.includes(planId)) return "That offer doesn't apply to this plan.";
  return "";
}

export async function quotePromo(env, { code, planId, listCents }) {
  const now = nowIso();
  const promos = rowsOf(await env.DB.prepare(`SELECT * FROM jn_promos`).all());
  const typed = String(code || "").trim().toUpperCase();
  let promo = null;
  if (typed) {
    promo = promos.find((p) => String(p.code || "").toUpperCase() === typed) || null;
    if (!promo) return { error: "That promo code isn't valid." };
    const problem = promoProblem(promo, now, planId);
    if (problem) return { error: problem };
  } else {
    let best = null;
    let bestOff = -1;
    for (const p of promos) {
      if (!p.auto || promoProblem(p, now, planId)) continue;
      const d = discountCents(listCents, p);
      if (d.discount_cents > bestOff) { best = p; bestOff = d.discount_cents; }
    }
    promo = bestOff > 0 ? best : null;
  }
  return { promo, ...discountCents(listCents, promo) };
}

export async function redeemPromo(env, order, { strict = true } = {}) {
  if (!order || !order.promo_id) return { ok: true };
  const existing = await env.DB.prepare(`SELECT id FROM jn_promo_redemptions WHERE order_id = ?1`).bind(order.id).first();
  if (existing) return { ok: true, already: true };
  const now = nowIso();
  const upd = await env.DB.prepare(`UPDATE jn_promos SET redemptions = redemptions + 1, updated = ?1 WHERE id = ?2 AND (max_redemptions IS NULL OR redemptions < max_redemptions)`).bind(now, order.promo_id).run();
  if (!changed(upd)) {
    if (strict) return { error: "This offer has reached its redemption limit." };
  } else {
    /* counter moved */
  }
  if (!changed(upd) && strict) return { error: "This offer has reached its redemption limit." };
  await env.DB.prepare(`INSERT INTO jn_promo_redemptions (id, promo_id, order_id, employer_id, code, plan_id, discount_cents, amount_cents, created)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)`).bind(
    crypto.randomUUID(), order.promo_id, order.id, order.employer_id, order.promo_code || null, null,
    order.discount_cents || 0, order.amount_cents || 0, now,
  ).run();
  return { ok: true };
}

function publicPlan(row) {
  return {
    id: row.id, kind: row.kind, scope: row.scope, label: row.label, description: row.description || "",
    amount_cents: row.amount_cents, duration_days: row.duration_days, active: row.active ? 1 : 0,
  };
}

function publicPromo(row) {
  return {
    id: row.id, code: row.code || "", label: row.label, description: row.description || "", kind: row.kind, amount: row.amount,
    auto: row.auto ? 1 : 0, plans: planList(row), starts_at: row.starts_at, ends_at: row.ends_at,
    max_redemptions: row.max_redemptions, redemptions: row.redemptions, active: row.active ? 1 : 0,
  };
}

export async function publicPricing(env) {
  const prices = await loadPlanPrices(env);
  const now = nowIso();
  const promos = rowsOf(await env.DB.prepare(`SELECT * FROM jn_promos WHERE active = 1 AND auto = 1`).all())
    .filter((p) => !promoProblem(p, now, ""))
    .map(publicPromo);
  return ok({
    prices: { adOne: prices.adOne, adAll: prices.adAll, subOne: prices.subOne, subAll: prices.subAll },
    plans: prices.plans.map(publicPlan),
    promos,
  });
}

export async function promoPreviewResponse(env, body) {
  const planId = PLAN_IDS.includes(body.plan_id) ? body.plan_id : "";
  if (!planId) return fail("Choose a plan.");
  const prices = await loadPlanPrices(env);
  const list = { ad_one: prices.adOne, ad_all: prices.adAll, sub_one: prices.subOne, sub_all: prices.subAll }[planId];
  if (list == null) return fail("That plan is turned off.");
  const q = await quotePromo(env, { code: body.code, planId, listCents: list });
  if (q.error) return fail(q.error);
  return ok({
    plan_id: planId, list_cents: q.list_cents, discount_cents: q.discount_cents, final_cents: q.final_cents,
    free: q.final_cents === 0,
    promo: q.promo ? { id: q.promo.id, code: q.promo.code || "", label: q.promo.label, kind: q.promo.kind, amount: q.promo.amount, auto: q.promo.auto ? 1 : 0 } : null,
  });
}

function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function csvResponse(filename, headers, records) {
  const lines = [headers.join(",")].concat(records.map((row) => headers.map((h) => csvCell(row[h])).join(",")));
  return new Response(lines.join("\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}

// Attribute single-board payments only. Bundles are accounted for once in WorkerPool.
function scopedRows(env, sql, scope, condition="portal_slug=?", suffix="") {
  const query = env.DB.prepare(sql + (scope ? " WHERE "+condition : "") + " "+suffix);
  return (scope ? query.bind(scope) : query).all().then(rowsOf);
}
const singleOrder = "portals = json_array(?)";

async function posterRows(env, scope) {
  const jobs = await scopedRows(env, `SELECT employer_id, company_name FROM jn_jobs`, scope, undefined, "");
  const employers = await scopedRows(env, `SELECT id, email, name, phone, created, last_login FROM jn_employers`, scope, "id IN (SELECT employer_id FROM jn_jobs WHERE portal_slug=?)", "ORDER BY created DESC");
  const subs = rowsOf(await env.DB.prepare(`SELECT employer_id, scope, portal_slug, status, period_end FROM jn_subs WHERE status IN ('active','trialing','past_due')`).all());
  const orders = await scopedRows(env, `SELECT employer_id, amount_cents, status FROM jn_orders`, scope, singleOrder, "");
  const byEmployer = new Map();
  for (const e of employers) byEmployer.set(e.id, { ...e, companies: new Map(), ads: 0, paid: 0 });
  for (const j of jobs) {
    const e = byEmployer.get(j.employer_id);
    if (!e) continue;
    e.ads++;
    const key = String(j.company_name || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (key) e.companies.set(key, j.company_name.trim());
  }
  for (const o of orders) if (o.status === "paid" && byEmployer.has(o.employer_id)) byEmployer.get(o.employer_id).paid += o.amount_cents || 0;
  return [...byEmployer.values()].map((e) => {
    const mine = subs.filter((s) => (!scope || s.scope === "network" || s.portal_slug === scope) && s.employer_id === e.id && (s.status === "active" || s.status === "trialing"));
    const plan = mine.map((s) => s.scope === "network" ? "All 4 boards" : (PORTALS[s.portal_slug] ? PORTALS[s.portal_slug].name : s.portal_slug)).join(", ") || "Pay per ad";
    const companies = [...e.companies.values()].sort((a, b) => a.localeCompare(b));
    return {
      email: e.email, name: e.name, phone: e.phone || "", created: e.created, last_login: e.last_login || "",
      plan, ads: e.ads, paid_cents: e.paid, distinct_companies: companies.length, companies,
    };
  });
}

export async function adminOverview(env, scope) {
  const jobs = await scopedRows(env, `SELECT id, group_id, portal_slug, employer_id, company_name, title, city, province, stream, status, published_at, expires_at, pay_via, created FROM jn_jobs`, scope, undefined, "ORDER BY created DESC LIMIT 500");
  const orders = await scopedRows(env, `SELECT employer_id, kind, amount_cents, status, created FROM jn_orders`, scope, singleOrder, "");
  const appCounts = await scopedRows(env, `SELECT portal_slug, COUNT(*) AS n FROM jn_applications`, scope, undefined, "GROUP BY portal_slug");
  const posters = await posterRows(env, scope);
  const revenue = orders.filter((o) => o.status === "paid").reduce((sum, o) => sum + (o.amount_cents || 0), 0);
  const byPortal = {};
  for (const slug of (scope ? [scope] : PORTAL_ORDER)) byPortal[slug] = { active: 0, draft: 0, expired: 0, removed: 0, pending: 0, paused: 0, archived: 0, rejected: 0 };
  for (const j of jobs) if (byPortal[j.portal_slug]) byPortal[j.portal_slug][j.status] = (byPortal[j.portal_slug][j.status] || 0) + 1;
  return ok({
    revenue_cents: revenue,
    paid_orders: orders.filter((o) => o.status === "paid").length,
    posters,
    byPortal,
    applications: appCounts,
    jobs: jobs.slice(0, 200),
    stripe: !!env.STRIPE_SECRET_KEY,
  });
}

function addWhere(where, binds, sql, val) {
  binds.push(val);
  where.push(sql.replace("#", "?" + binds.length));
}

async function queryJobs(env, url) {
  const p = url.searchParams;
  const where = [];
  const binds = [];
  const portal = p.get("portal") || "";
  if (PORTALS[portal]) addWhere(where, binds, "j.portal_slug = #", portal);
  const status = p.get("status") || "";
  if (JOB_STATUSES.includes(status)) addWhere(where, binds, "j.status = #", status);
  const province = (p.get("province") || "").toUpperCase();
  if (PROVINCES[province]) addWhere(where, binds, "j.province = #", province);
  const noc = (p.get("noc") || "").replace(/\D/g, "").slice(0, 5);
  if (noc) addWhere(where, binds, "j.noc LIKE #", noc + "%");
  const company = (p.get("company") || "").trim().toLowerCase().replace(/[%_]/g, "").slice(0, 80);
  if (company) addWhere(where, binds, "LOWER(j.company_name) LIKE #", "%" + company + "%");
  const from = (p.get("from") || "").slice(0, 40);
  if (/^\d{4}-\d{2}-\d{2}/.test(from)) addWhere(where, binds, "j.created >= #", from.slice(0, 10));
  const to = (p.get("to") || "").slice(0, 40);
  if (/^\d{4}-\d{2}-\d{2}/.test(to)) addWhere(where, binds, "j.created <= #", to.slice(0, 10) + "T23:59:59.999Z");
  const q = (p.get("q") || "").trim().toLowerCase().replace(/[%_]/g, "").slice(0, 80);
  if (q) {
    binds.push("%" + q + "%");
    const ph = "?" + binds.length;
    where.push(`(LOWER(j.title) LIKE ${ph} OR LOWER(j.company_name) LIKE ${ph} OR LOWER(COALESCE(e.email,'')) LIKE ${ph} OR LOWER(COALESCE(e.name,'')) LIKE ${ph} OR LOWER(j.city) LIKE ${ph} OR j.noc LIKE ${ph})`);
  }
  const sql = `SELECT j.*, e.email AS employer_email, e.name AS employer_name
    FROM jn_jobs j LEFT JOIN jn_employers e ON e.id = j.employer_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY j.created DESC LIMIT 2000`;
  const jobs = rowsOf(await env.DB.prepare(sql).bind(...binds).all());
  return jobs;
}

async function queryApps(env, url) {
  const p = url.searchParams;
  const where = [];
  const binds = [];
  const portal = p.get("portal") || "";
  if (PORTALS[portal]) addWhere(where, binds, "a.portal_slug = #", portal);
  const status = p.get("status") || "";
  if (APP_STATUSES.includes(status)) addWhere(where, binds, "COALESCE(a.status,'received') = #", status);
  const job = (p.get("job") || "").slice(0, 80);
  if (job) addWhere(where, binds, "a.job_id = #", job);
  const from = (p.get("from") || "").slice(0, 40);
  if (/^\d{4}-\d{2}-\d{2}/.test(from)) addWhere(where, binds, "a.created >= #", from.slice(0, 10));
  const to = (p.get("to") || "").slice(0, 40);
  if (/^\d{4}-\d{2}-\d{2}/.test(to)) addWhere(where, binds, "a.created <= #", to.slice(0, 10) + "T23:59:59.999Z");
  const q = (p.get("q") || "").trim().toLowerCase().replace(/[%_]/g, "").slice(0, 80);
  if (q) {
    binds.push("%" + q + "%");
    const ph = "?" + binds.length;
    where.push(`(LOWER(COALESCE(a.name,'')) LIKE ${ph} OR LOWER(COALESCE(a.email,'')) LIKE ${ph} OR LOWER(COALESCE(j.title,'')) LIKE ${ph} OR LOWER(COALESCE(j.company_name,'')) LIKE ${ph})`);
  }
  const sql = `SELECT a.id, a.job_id, a.portal_slug, a.seeker_id, a.name, a.email, a.phone, a.note, a.resume_key, a.resume_name, a.resume_type,
      COALESCE(a.status,'received') AS status, a.admin_notes, a.created, a.consent_at, j.title AS job_title, j.company_name
    FROM jn_applications a LEFT JOIN jn_jobs j ON j.id = a.job_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.created DESC LIMIT 2000`;
  return rowsOf(await env.DB.prepare(sql).bind(...binds).all());
}

function mergedFields(job, body) {
  const src = { ...job };
  const overlay = body.fields && typeof body.fields === "object" ? { ...body, ...body.fields } : body;
  for (const k of JOB_FIELDS) if (overlay[k] !== undefined) src[k] = overlay[k];
  return cleanJobFields(src);
}

async function writeJobContent(env, id, fields, extra) {
  const t = nowIso();
  await env.DB.prepare(`UPDATE jn_jobs SET company_name=?1, business_address=?2, title=?3, duties=?4, employment_type=?5, permanence=?6, hours_week=?7, language=?8,
    wage_amount=?9, wage_unit=?10, hourly_cents=?11, benefits=?12, city=?13, province=?14, locations=?15, contact_name=?16, contact_email=?17, contact_phone=?18, apply_method=?19,
    education=?20, experience=?21, noc=?22, teer=?23, stream=?24, duration_days=?25, status=?26, published_at=?27, expires_at=?28, ended_at=?29, updated=?30 WHERE id=?31`).bind(
    fields.company_name, fields.business_address, fields.title, fields.duties, fields.employment_type, fields.permanence, fields.hours_week, fields.language,
    fields.wage_amount, fields.wage_unit, hourlyCents(fields), fields.benefits, fields.city, fields.province, fields.locations, fields.contact_name, fields.contact_email,
    fields.contact_phone, fields.apply_method, fields.education, fields.experience, fields.noc, fields.teer, fields.stream,
    extra.duration_days, extra.status, extra.published_at, extra.expires_at, extra.ended_at, t, id,
  ).run();
}

async function adminSaveJob(env, body) {
  const id = String(body.id || "");
  const job0 = await env.DB.prepare(`SELECT group_id FROM jn_jobs WHERE id = ?1`).bind(id).first();
  if (!job0) return fail("Job not found.", 404);
  const before = await snapshot(env, `group_id = ?1`, [job0.group_id]);
  const res = await adminSaveJobNow(env, body);
  await logChanges(env, before, await snapshot(env, `group_id = ?1`, [job0.group_id]), { kind: "admin", who: "Admin (WorkerPool admin console)" }, "edited");
  return res;
}
async function adminSaveJobNow(env, body) {
  const id = String(body.id || "");
  const job = await env.DB.prepare(`SELECT * FROM jn_jobs WHERE id = ?1`).bind(id).first();
  if (!job) return fail("Job not found.", 404);
  const fields = mergedFields(job, body);
  let days = job.duration_days;
  if (body.duration_days != null && body.duration_days !== "") {
    days = parseInt(body.duration_days, 10);
    if (!days || days < 1 || days > 366) return fail("Duration has to be between 1 and 366 days.");
  }
  let status = job.status;
  if (body.status != null && body.status !== "") {
    if (!JOB_STATUSES.includes(body.status)) return fail("Unknown status.");
    status = body.status;
  }
  let published = body.published_at !== undefined ? (body.published_at || null) : job.published_at;
  let expires = body.expires_at !== undefined ? (body.expires_at || null) : job.expires_at;
  let ended = job.ended_at;
  if (status === "active") {
    if (!published) published = nowIso();
    if (!expires || expires <= nowIso()) expires = new Date(Date.parse(published) + days * 864e5).toISOString();
    ended = null;
  } else if (["removed", "rejected", "archived", "expired"].includes(status)) {
    ended = ended || nowIso();
  } else if (status === "paused" || status === "draft" || status === "pending") {
    ended = status === "paused" ? ended : null;
  }
  await writeJobContent(env, job.id, fields, { duration_days: days, status, published_at: published, expires_at: expires, ended_at: ended });
  if (Array.isArray(body.portals)) {
    const want = [];
    for (const slug of body.portals) if (PORTALS[slug] && !want.includes(slug)) want.push(slug);
    const group = rowsOf(await env.DB.prepare(`SELECT * FROM jn_jobs WHERE group_id = ?1`).bind(job.group_id).all());
    const have = new Map(group.map((r) => [r.portal_slug, r]));
    for (const slug of want) {
      if (slug === job.portal_slug) continue;
      const prev = have.get(slug);
      if (prev) await writeJobContent(env, prev.id, fields, { duration_days: days, status, published_at: published, expires_at: expires, ended_at: ended });
      else {
        const nid = crypto.randomUUID();
        const t = nowIso();
        await env.DB.prepare(`INSERT INTO jn_jobs (id, group_id, portal_slug, employer_id, company_name, business_address, title, duties, employment_type, permanence, hours_week, language,
          wage_amount, wage_unit, hourly_cents, benefits, city, province, locations, contact_name, contact_email, contact_phone, apply_method, education, experience, noc, teer,
          stream, duration_days, status, published_at, expires_at, ended_at, pay_via, created, updated, extras_json)
          VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,?30,?31,?32,?33,?34,?35,?35,?36)`).bind(
          nid, job.group_id, slug, job.employer_id, fields.company_name, fields.business_address, fields.title, fields.duties, fields.employment_type, fields.permanence, fields.hours_week, fields.language,
          fields.wage_amount, fields.wage_unit, hourlyCents(fields), fields.benefits, fields.city, fields.province, fields.locations, fields.contact_name, fields.contact_email, fields.contact_phone,
          fields.apply_method, fields.education, fields.experience, fields.noc, fields.teer, fields.stream, days, status, published, expires, ended, job.pay_via, t, job.extras_json || null,
        ).run();
      }
    }
  }
  const saved = await env.DB.prepare(`SELECT * FROM jn_jobs WHERE id = ?1`).bind(id).first();
  return ok({ job: saved });
}

async function adminModerate(env, body) {
  if (body.action === "delete") return adminDeleteJob(env, body);
  const id0 = String(body.id || "");
  const before = await snapshot(env, `id = ?1`, [id0]);
  const res = await adminModerateNow(env, body);
  await logChanges(env, before, await snapshot(env, `id = ?1`, [id0]), { kind: "admin", who: "Admin (WorkerPool admin console)" }, "status");
  return res;
}
async function adminModerateNow(env, body) {
  const id = String(body.id || "");
  const job = await env.DB.prepare(`SELECT * FROM jn_jobs WHERE id = ?1`).bind(id).first();
  if (!job) return fail("Job not found.", 404);
  const actionMap = { pause: "paused", reactivate: "active", approve: "active", reject: "rejected", archive: "archived", remove: "removed" };
  let status = actionMap[body.action] || body.status || "";
  if (status === "removed" || status === "active" || JOB_STATUSES.includes(status)) {
    /* accepted */
  } else return fail("Say whether the ad should be active or removed.");
  if (!JOB_STATUSES.includes(status)) return fail("Unknown status.");
  const now = nowIso();
  if (status === "active") {
    const approve = body.approve === true || body.action === "approve";
    const future = job.expires_at && job.expires_at > now;
    if (job.published_at && future) {
      await env.DB.prepare(`UPDATE jn_jobs SET status = 'active', ended_at = NULL, updated = ?1 WHERE id = ?2`).bind(now, id).run();
    } else if (approve || (body.expires_at && body.expires_at > now)) {
      const days = parseInt(body.duration_days || job.duration_days, 10) || durationFor(job.stream);
      const published = job.published_at || now;
      let exp = body.expires_at || "";
      if (!exp || exp <= now) exp = new Date(Date.now() + days * 864e5).toISOString();
      await env.DB.prepare(`UPDATE jn_jobs SET status = 'active', published_at = ?1, expires_at = ?2, ended_at = NULL, updated = ?3 WHERE id = ?4`).bind(published, exp, now, id).run();
    } else return fail("This ad has passed its end date, so it can't be put back up.");
  } else if (["removed", "rejected", "archived", "expired"].includes(status)) {
    await env.DB.prepare(`UPDATE jn_jobs SET status = ?1, ended_at = COALESCE(ended_at, ?2), updated = ?2 WHERE id = ?3`).bind(status, now, id).run();
  } else {
    await env.DB.prepare(`UPDATE jn_jobs SET status = ?1, updated = ?2 WHERE id = ?3`).bind(status, now, id).run();
  }
  return ok({ id, status });
}

async function adminDeleteJob(env, body) {
  const id = String(body.id || "");
  const before = await snapshot(env, `id = ?1`, [id]);
  const r = await env.DB.prepare(`DELETE FROM jn_jobs WHERE id = ?1`).bind(id).run();
  if (!changed(r)) return fail("Job not found.", 404);
  await logChanges(env, before, new Map(), { kind: "admin", who: "Admin (WorkerPool admin console)" }, "deleted");
  return ok({ deleted: id });
}

async function adminSaveApp(env, body) {
  const id = String(body.id || "");
  const app = await env.DB.prepare(`SELECT * FROM jn_applications WHERE id = ?1`).bind(id).first();
  if (!app) return fail("Application not found.", 404);
  const status = body.status != null && body.status !== "" ? body.status : (app.status || "received");
  if (!APP_STATUSES.includes(status)) return fail("Unknown status.");
  const name = body.name != null ? String(body.name).trim().slice(0, 120) : app.name;
  const email = body.email != null ? String(body.email).trim().toLowerCase().slice(0, 160) : app.email;
  if (email && !isEmail(email)) return fail("Enter a valid email.");
  const phone = body.phone != null ? String(body.phone).trim().slice(0, 40) : app.phone;
  const note = body.note != null ? String(body.note).slice(0, 2000) : app.note;
  const adminNotes = body.admin_notes != null ? String(body.admin_notes).slice(0, 4000) : (app.admin_notes || "");
  await env.DB.prepare(`UPDATE jn_applications SET status=?1, name=?2, email=?3, phone=?4, note=?5, admin_notes=?6 WHERE id=?7`)
    .bind(status, name, email, phone, note, adminNotes, id).run();
  const saved = await env.DB.prepare(`SELECT id, job_id, portal_slug, name, email, phone, note, resume_name, status, admin_notes, created FROM jn_applications WHERE id = ?1`).bind(id).first();
  return ok({ application: saved });
}

async function adminDeleteApp(env, body) {
  const id = String(body.id || "");
  const app = await env.DB.prepare(`SELECT * FROM jn_applications WHERE id = ?1`).bind(id).first();
  if (!app) return fail("Application not found.", 404);
  if (app.resume_key && env.RESUMES) await env.RESUMES.delete(app.resume_key).catch(() => {});
  await env.DB.prepare(`DELETE FROM jn_applications WHERE id = ?1`).bind(id).run();
  return ok({ deleted: id });
}

async function adminResume(env, url) {
  const id = url.searchParams.get("id") || "";
  const app = await env.DB.prepare(`SELECT * FROM jn_applications WHERE id = ?1`).bind(id).first();
  if (!app || !app.resume_key) return fail("No resume on that application.", 404);
  if (!env.RESUMES) return fail("File storage isn't switched on.", 503);
  const obj = await env.RESUMES.get(app.resume_key);
  if (!obj) return fail("That file is gone.", 404);
  return fileResponse(obj, app.resume_name || "resume", app.resume_type || "application/octet-stream");
}

function isoField(v) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return false;
  return d.toISOString();
}

async function adminSavePlan(env, body) {
  const id = String(body.id || "");
  if (!PLAN_IDS.includes(id)) return fail("Unknown plan.");
  const row = await env.DB.prepare(`SELECT * FROM jn_plans WHERE id = ?1`).bind(id).first();
  if (!row) return fail("Plan not found.", 404);
  const label = String(body.label ?? row.label).trim().slice(0, 120);
  if (!label) return fail("Enter a label.");
  const description = String(body.description ?? row.description ?? "").slice(0, 500);
  const amount = body.amount_cents != null ? Math.round(Number(body.amount_cents)) : row.amount_cents;
  if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) return fail("Enter a price in cents, from 0 up.");
  let days = row.duration_days;
  if (body.duration_days === "" || body.duration_days === null) days = null;
  else if (body.duration_days != null) {
    days = parseInt(body.duration_days, 10);
    if (!days || days < 1 || days > 3660) return fail("Duration has to be between 1 and 3660 days, or blank.");
  }
  const active = body.active != null ? (body.active ? 1 : 0) : (row.active ? 1 : 0);
  await env.DB.prepare(`UPDATE jn_plans SET label=?1, description=?2, amount_cents=?3, duration_days=?4, active=?5, updated=?6 WHERE id=?7`)
    .bind(label, description, amount, days, active, nowIso(), id).run();
  const saved = await env.DB.prepare(`SELECT * FROM jn_plans WHERE id = ?1`).bind(id).first();
  return ok({ plan: publicPlan(saved), prices: await loadPlanPrices(env).then((p) => ({ adOne: p.adOne, adAll: p.adAll, subOne: p.subOne, subAll: p.subAll })) });
}

async function adminSavePromo(env, body) {
  const id = String(body.id || "") || crypto.randomUUID();
  const existing = await env.DB.prepare(`SELECT * FROM jn_promos WHERE id = ?1`).bind(id).first();
  const kind = body.kind === "fixed" || body.kind === "percent" ? body.kind : (existing && existing.kind);
  if (kind !== "fixed" && kind !== "percent") return fail("Choose percent or a fixed dollar amount.");
  const rawAmount = body.amount != null ? Number(body.amount) : (existing ? existing.amount : NaN);
  const amount = Math.round(rawAmount);
  if (kind === "percent" && (amount < 1 || amount > 100)) return fail("Percent off has to be between 1 and 100.");
  if (kind === "fixed" && (amount < 1 || amount > 100000000)) return fail("Enter the fixed discount in cents.");
  const description = String(body.description ?? (existing && existing.description) ?? "").slice(0, 500);
  // Label is optional: blank uses the description, otherwise "10% off" / "$25 off".
  const label = (String(body.label ?? (existing && existing.label) ?? "").trim()
    || description.trim() || (kind === "percent" ? `${amount}% off` : `$${(amount / 100).toFixed(amount % 100 ? 2 : 0)} off`)).slice(0, 120);
  const auto = body.auto != null ? (body.auto ? 1 : 0) : (existing && existing.auto ? 1 : 0);
  let code = body.code != null ? String(body.code).trim().toUpperCase() : (existing && existing.code ? String(existing.code) : "");
  if (code && !/^[A-Z0-9-]{2,32}$/.test(code)) return fail("Use 2 to 32 letters, numbers or hyphens for the code.");
  if (!auto && !code) return fail("A code is required unless the offer is site-wide.");
  if (code) {
    const clash = await env.DB.prepare(`SELECT id FROM jn_promos WHERE code = ?1 AND id != ?2`).bind(code, id).first();
    if (clash) return fail("That code is already in use.");
  }
  let plans = existing ? planList(existing) : [];
  if (Array.isArray(body.plans)) plans = body.plans.filter((p) => PLAN_IDS.includes(p));
  const starts = body.starts_at !== undefined ? isoField(body.starts_at) : (existing ? existing.starts_at : null);
  const ends = body.ends_at !== undefined ? isoField(body.ends_at) : (existing ? existing.ends_at : null);
  if (starts === false || ends === false) return fail("That date isn't valid.");
  let max = existing ? existing.max_redemptions : null;
  if (body.max_redemptions === "" || body.max_redemptions === null) max = null;
  else if (body.max_redemptions != null) {
    max = parseInt(body.max_redemptions, 10);
    if (!Number.isFinite(max) || max < 0) return fail("Redemption limit has to be a number, or blank for no limit.");
  }
  const active = body.active != null ? (body.active ? 1 : 0) : (existing ? (existing.active ? 1 : 0) : 1);
  const t = nowIso();
  if (existing) {
    await env.DB.prepare(`UPDATE jn_promos SET code=?1, label=?2, description=?3, kind=?4, amount=?5, auto=?6, plans=?7, starts_at=?8, ends_at=?9, max_redemptions=?10, active=?11, updated=?12 WHERE id=?13`)
      .bind(code || null, label, description, kind, amount, auto, JSON.stringify(plans), starts, ends, max, active, t, id).run();
  } else {
    await env.DB.prepare(`INSERT INTO jn_promos (id, code, label, description, kind, amount, auto, plans, starts_at, ends_at, max_redemptions, redemptions, active, created, updated)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,0,?12,?13,?13)`)
      .bind(id, code || null, label, description, kind, amount, auto, JSON.stringify(plans), starts, ends, max, active, t).run();
  }
  const saved = await env.DB.prepare(`SELECT * FROM jn_promos WHERE id = ?1`).bind(id).first();
  return ok({ promo: publicPromo(saved) });
}

async function adminDeletePromo(env, body) {
  const id = String(body.id || "");
  const r = await env.DB.prepare(`DELETE FROM jn_promos WHERE id = ?1`).bind(id).run();
  if (!changed(r)) return fail("Offer not found.", 404);
  return ok({ deleted: id });
}

const PORTAL_SLUGS = ["newcomer", "youth", "aboriginal", "jobsforall"];

export function portalForVisit(request, body) {
  let host = "";
  try { host = new URL(request.url).hostname; } catch { host = ""; }
  const fromHost = portalFromHost(host);
  if (fromHost) return fromHost.slug;
  const path = String((body && body.path) || "");
  const fromPath = (path.match(/^\/portals\/(newcomer|youth|aboriginal|jobsforall)(\/|$)/) || [])[1] || "";
  const claimed = body && PORTALS[body.portal] ? body.portal : "";
  if (fromPath && claimed && fromPath !== claimed) return fromPath;
  const header = request.headers.get("x-portal") || "";
  return claimed || fromPath || (PORTALS[header] ? header : "");
}

const VISIT_ID = /^[a-z0-9]{6,24}$/;

export async function recordPortalVisit(env, request, body, waitUntil) {
  const v = body || {};
  if (!VISIT_ID.test(v.id || "") || !VISIT_ID.test(v.vid || "")) return fail("Missing visit.", 400);
  const portal = portalForVisit(request, v);
  if (!PORTAL_SLUGS.includes(portal)) return fail("Choose a job board.", 400);
  const cf = request.cf || {};
  const ua = request.headers.get("user-agent") || "";
  const parsed = parseUA(ua);
  const dev = ["Mobile", "Tablet", "Desktop"].includes(v.dev) ? v.dev : (parsed.dev || "Desktop");
  const path = String(v.path || "/").slice(0, 120);
  const page = String(v.page || "page").slice(0, 30);
  const dur = Math.min(86400, Math.max(0, parseInt(v.dur, 10) || 0));
  const sec = JSON.stringify((Array.isArray(v.sec) ? v.sec : []).slice(0, 40).map((s) => String(s).slice(0, 60)));
  const clk = JSON.stringify((Array.isArray(v.clk) ? v.clk : []).slice(0, 60)
    .map((c) => ({ l: String((c && c.l) || "").slice(0, 120), n: Math.min(999, Math.max(1, parseInt(c && c.n, 10) || 1)) }))
    .filter((c) => c.l));
  let hostname = "";
  try { hostname = new URL(request.url).hostname.slice(0, 80); } catch { hostname = ""; }
  const bot = isBotRequest(request) ? 1 : 0;
  await ensureVisitBotColumns(env);
  await env.DB.prepare(`INSERT INTO jn_visits (id, vid, portal, host, page, path, t, tz, lang, src, dev, browser, country, region, city, sec, clk, dur, bot, asn)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)
    ON CONFLICT(id) DO UPDATE SET sec = excluded.sec, clk = excluded.clk, dur = excluded.dur, path = excluded.path, page = excluded.page
    WHERE jn_visits.vid = excluded.vid`).bind(
    v.id, v.vid, portal, hostname, page, path, nowIso(),
    String(v.tz || "").slice(0, 60), String(v.lang || "").slice(0, 16), String(v.src || "Direct").slice(0, 60),
    dev, String(parsed.browser || "").slice(0, 40),
    String(cf.country || "").slice(0, 4), String(cf.region || "").slice(0, 60), String(cf.city || "").slice(0, 60),
    sec, clk, dur, bot, Number(cf.asn) || null,
  ).run();
  if (dur >= 60 && !bot) {
    const job = import("./_tg_analytics.js").then((m) => m.portalDwellAlert(env, {
      portal, page, path, dur, vid: v.vid, visitId: v.id, cf, dev, src: String(v.src || "Direct").slice(0, 60),
    })).catch(() => {});
    if (typeof waitUntil === "function") waitUntil(job);
    else await job;
  }
  return ok({ portal });
}

export function aggregateVisits(rows) {
  const list = rows || [];
  const vids = new Set(list.map((r) => r.vid).filter(Boolean));
  const bucket = (fn) => {
    const m = new Map();
    for (const r of list) {
      const k = fn(r) || "Unknown";
      m.set(k, (m.get(k) || 0) + 1);
    }
    return [...m.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || String(a.name).localeCompare(String(b.name)));
  };
  const pageMap = new Map();
  for (const r of list) {
    const path = r.path || "/";
    if (!pageMap.has(path)) pageMap.set(path, { path, page: r.page || "", hits: 0, vids: new Set() });
    const e = pageMap.get(path);
    e.hits++;
    if (r.vid) e.vids.add(r.vid);
  }
  const pages = [...pageMap.values()].map((e) => ({ path: e.path, page: e.page, hits: e.hits, visitors: e.vids.size })).sort((a, b) => b.hits - a.hits || a.path.localeCompare(b.path));
  const byPortal = {};
  for (const slug of PORTAL_SLUGS) byPortal[slug] = { visits: 0, visitors: new Set() };
  for (const r of list) {
    if (!byPortal[r.portal]) byPortal[r.portal] = { visits: 0, visitors: new Set() };
    byPortal[r.portal].visits++;
    if (r.vid) byPortal[r.portal].visitors.add(r.vid);
  }
  const portals = {};
  for (const [k, v] of Object.entries(byPortal)) portals[k] = { visits: v.visits, visitors: v.visitors.size };
  const trendMap = new Map();
  for (const r of list) {
    const day = String(r.t || "").slice(0, 10) || "Unknown";
    trendMap.set(day, (trendMap.get(day) || 0) + 1);
  }
  return {
    visits: list.length,
    visitors: vids.size,
    pages,
    countries: bucket((r) => r.country),
    regions: bucket((r) => r.region),
    cities: bucket((r) => r.city),
    referrers: bucket((r) => r.src || "Direct"),
    devices: bucket((r) => r.dev),
    browsers: bucket((r) => r.browser),
    trend: [...trendMap.entries()].sort().map(([day, visits]) => ({ day, visits })),
    byPortal: portals,
  };
}

// Columns botSql() reads on jn_visits (bot, asn), added once per database. Older visits keep bot NULL and are judged by place and time.
const visitColsReady = new WeakSet();
async function ensureVisitBotColumns(env) {
  if (visitColsReady.has(env.DB)) return;
  for (const c of ["bot INTEGER", "asn INTEGER"]) { try { await env.DB.prepare(`ALTER TABLE jn_visits ADD COLUMN ${c}`).run(); } catch { /* already there */ } }
  visitColsReady.add(env.DB);
}
export { ensureVisitBotColumns };

async function adminAnalytics(env, url, scope) {
  const days = Math.min(3650, Math.max(1, parseInt(url.searchParams.get("days"), 10) || 30));
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const asked = url.searchParams.get("portal") || "all";
  const portal = asked === "all" || PORTALS[asked] ? asked : "all";
  // People only unless ?bots=1: cloud servers, crawlers and link previews are left out (functions/_bots.js), as on WorkerPool's own analytics.
  const includeBots = url.searchParams.get("bots") === "1";
  await ensureVisitBotColumns(env);
  const raw = rowsOf(await env.DB.prepare(`SELECT *, CASE WHEN ${botSql()} THEN 1 ELSE 0 END AS is_bot FROM jn_visits WHERE t >= ?1 AND (?2='' OR portal=?2) ORDER BY t DESC LIMIT 20000`).bind(since,scope || "").all());
  const all = includeBots ? raw : raw.filter((r) => !r.is_bot);
  const filtered = portal === "all" ? all : all.filter((r) => r.portal === portal);
  const botsHidden = includeBots ? 0 : raw.filter((r) => r.is_bot && (portal === "all" || r.portal === portal)).length;
  const summary = aggregateVisits(filtered);
  summary.byPortal = scope ? { [scope]: summary.byPortal[scope] } : aggregateVisits(all).byPortal;
  return ok({ portal, days, since, includeBots, botsHidden, summary, rows: filtered });
}

// The full ad, every field, for "Export these jobs (CSV)" and the all-ads PDF (same filters as the Jobs list).
const JOB_CSV_FULL = ["id", "group_id", "portal_slug", "status", "title", "company_name", "business_address", "city", "province", "locations", "noc", "teer", "stream",
  "wage_amount", "wage_unit", "hours_week", "employment_type", "permanence", "language", "education", "experience", "benefits", "duties", "contact_name", "contact_email",
  "contact_phone", "apply_method", "duration_days", "published_at", "expires_at", "ended_at", "pay_via", "created", "updated", "employer_email", "employer_name"];
async function fullJobs(env, url) {
  const list = await queryJobs(env, url);
  if (!list.length) return [];
  const out = [];
  for (let i = 0; i < list.length; i += 90) {
    const ids = list.slice(i, i + 90).map((j) => j.id);
    const r = rowsOf(await env.DB.prepare(`SELECT j.*, e.email AS employer_email, e.name AS employer_name FROM jn_jobs j LEFT JOIN jn_employers e ON e.id = j.employer_id
      WHERE j.id IN (${ids.map((_, k) => "?" + (k + 1)).join(",")})`).bind(...ids).all());
    const m = new Map(r.map((x) => [x.id, x]));
    for (const id of ids) if (m.has(id)) out.push(m.get(id));
  }
  return out;
}
const JOB_CSV = ["id", "portal_slug", "status", "title", "company_name", "city", "province", "noc", "wage_amount", "wage_unit", "stream", "duration_days", "published_at", "expires_at", "created", "employer_email", "employer_name"];
const APP_CSV = ["id", "portal_slug", "status", "name", "email", "phone", "job_title", "company_name", "job_id", "resume_name", "admin_notes", "note", "created"];

export async function adminRoute(env, request, route, method, body, scope = "", url = new URL(request.url)) {
  if (route === "placement" && method === "POST") {
    if (!["","Featured","Sponsored"].includes(body.promotion)) return fail("Unknown placement.");
    const updated = await env.DB.prepare("UPDATE jn_jobs SET promotion=?1 WHERE id=?2 RETURNING id")
      .bind(body.promotion || null,body.id).first();
    return updated ? ok({}) : fail("Unknown listing.",404);
  }
  if (route === "overview" && method === "GET") return adminOverview(env, scope);
  if (route === "jobs" && method === "GET") return ok({ jobs: await queryJobs(env, url) });
  if (route === "log" && method === "GET") return ok({ log: await queryLog(env, url) });
  if (route === "ad" && method === "GET") {
    const ad = await env.DB.prepare(`SELECT j.*, e.email AS employer_email, e.name AS employer_name FROM jn_jobs j LEFT JOIN jn_employers e ON e.id = j.employer_id WHERE j.id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!ad) return fail("Ad not found.", 404);
    const u = new URL(url); u.search = "?job=" + encodeURIComponent(ad.id);
    if (scope) u.searchParams.set("portal",scope);
    return ok({ ad, log: await queryLog(env, u) });
  }
  if (route === "ads-pdf" && method === "GET") {
    const id = url.searchParams.get("id");
    const ads = id
      ? rowsOf(await env.DB.prepare(`SELECT j.*, e.email AS employer_email FROM jn_jobs j LEFT JOIN jn_employers e ON e.id = j.employer_id WHERE j.id = ?1`).bind(id).all())
      : await fullJobs(env, url);
    await ensureAudit(env);
    const logs = await scopedRows(env, `SELECT * FROM jn_job_log`, scope, undefined, "ORDER BY at DESC, id DESC LIMIT 20000");
    const byJob = new Map();
    for (const e of logs) { let c = []; try { c = JSON.parse(e.changes || "[]"); } catch { /* bad row */ } (byJob.get(e.job_id) || byJob.set(e.job_id, []).get(e.job_id)).push({ ...e, changes: c }); }
    const bytes = await adsPdf(ads, byJob, pdfContext(env, request));
    const name = id ? `job-ad-${id.replace(/[^a-zA-Z0-9_-]/g,"").slice(0, 8)}.pdf` : `job-ads-${new Date().toISOString().slice(0, 10)}.pdf`;
    return new Response(bytes, { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
  }
  if (route === "job" && method === "POST") return adminSaveJob(env, body || {});
  if (route === "job/delete" && method === "POST") return adminDeleteJob(env, body || {});
  if (route === "moderate" && method === "POST") return adminModerate(env, body || {});
  if (route === "applications" && method === "GET") return ok({ applications: await queryApps(env, url) });
  if (route === "application" && method === "POST") return adminSaveApp(env, body || {});
  if (route === "application/delete" && method === "POST") return adminDeleteApp(env, body || {});
  if (route === "resume" && method === "GET") return adminResume(env, url);
  if (route === "plans" && method === "GET") {
    if (scope) return publicPricing(env);
    const prices = await loadPlanPrices(env);
    return ok({ plans: prices.plans.map(publicPlan), prices: { adOne: prices.adOne, adAll: prices.adAll, subOne: prices.subOne, subAll: prices.subAll } });
  }
  if (route === "plan" && method === "POST") return adminSavePlan(env, body || {});
  if (route === "promos" && method === "GET") return ok({ promos: rowsOf(await env.DB.prepare(`SELECT * FROM jn_promos ORDER BY created DESC`).all()).map(publicPromo) });
  if (route === "promo" && method === "POST") return adminSavePromo(env, body || {});
  if (route === "promo/delete" && method === "POST") return adminDeletePromo(env, body || {});
  if (route === "redemptions" && method === "GET") {
    const redemptions = rowsOf(await env.DB.prepare(`SELECT r.*, p.label, p.code AS promo_code FROM jn_promo_redemptions r LEFT JOIN jn_promos p ON p.id = r.promo_id ORDER BY r.created DESC LIMIT 2000`).all());
    return ok({ redemptions });
  }
  if (route === "seekers" && method === "GET") {
    const seekers = rowsOf(await env.DB.prepare(`SELECT id, portal_slug, email, name, phone, created, last_login FROM jn_seekers ORDER BY created DESC LIMIT 5000`).all());
    return ok({ seekers });
  }
  if (route === "orders" && method === "GET") {
    const orders = rowsOf(await env.DB.prepare(`SELECT o.id, o.employer_id, o.kind, o.amount_cents, o.list_cents, o.discount_cents, o.promo_code, o.currency, o.portals, o.status, o.created, o.paid_at, e.email AS employer_email, e.name AS employer_name
      FROM jn_orders o LEFT JOIN jn_employers e ON e.id = o.employer_id ORDER BY o.created DESC LIMIT 5000`).all());
    return ok({ orders });
  }
  if (route === "analytics" && method === "GET") return adminAnalytics(env, url, scope);
  if (route === "analytics-telegram" && method === "POST") {
    const { pushAnalyticsReport } = await import("./_tg_analytics.js");
    const days = Math.min(3650, Math.max(1, parseInt((body || {}).days, 10) || 7));
    const r = await pushAnalyticsReport(env, { days, force: true });
    if (!r.ok) return fail(r.error || "Telegram didn't send the report.");
    return ok({ sent: true });
  }
  if (method === "GET" && route.startsWith("export/")) {
    const kind = route.slice(7);
    if (kind === "jobs") return csvResponse("job-postings.csv", JOB_CSV_FULL, await fullJobs(env, url));
    if (kind === "log") return csvResponse("job-ad-audit-log.csv", ["at", "board", "job_id", "title", "company", "action", "who", "actor_kind", "field", "before", "after"], logCsvRows(await queryLog(env, url)));
    if (kind === "applications") return csvResponse("applications.csv", APP_CSV, await queryApps(env, url));
    if (kind === "employers") {
      const posters = await posterRows(env, scope);
      return csvResponse("employers.csv", ["name", "email", "phone", "plan", "ads", "paid_cents", "distinct_companies", "companies", "created", "last_login"], posters.map((p) => ({ ...p, companies: (p.companies || []).join("; ") })));
    }
    if (kind === "seekers") {
      const seekers = await scopedRows(env, `SELECT id, portal_slug, name, email, phone, created, last_login FROM jn_seekers`, scope, undefined, "ORDER BY created DESC");
      return csvResponse("job-seekers.csv", ["id", "portal_slug", "name", "email", "phone", "created", "last_login"], seekers);
    }
    if (kind === "orders") {
      const orders = rowsOf(await env.DB.prepare(`SELECT o.id, e.email AS employer_email, e.name AS employer_name, o.kind, o.amount_cents, o.list_cents, o.discount_cents, o.promo_code, o.status, o.portals, o.created, o.paid_at
        FROM jn_orders o LEFT JOIN jn_employers e ON e.id = o.employer_id WHERE (?1 = '' OR o.portals=json_array(?1)) ORDER BY o.created DESC`).bind(scope).all());
      return csvResponse("orders.csv", ["id", "employer_email", "employer_name", "kind", "amount_cents", "list_cents", "discount_cents", "promo_code", "status", "portals", "created", "paid_at"], orders);
    }
  }
  return fail("Not found.", 404);
}
