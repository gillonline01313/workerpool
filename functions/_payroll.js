// WorkerPool Payroll: storage, access rules and the change log. Used by functions/api/payroll/[[path]].js.
//
// Tables (D1, created on first use):
//   payroll_biz      one row per business: owner (WorkerPool user), JSON data (employer, settings, employees, draft run)
//   payroll_people   employee index for each business (employee id, email, name): who can see which pay stubs
//   payroll_runs     a pay run: pay date, period, frequency, employer snapshot
//   payroll_stubs    one pay stub per employee per run: JSON (employee snapshot, inputs, results), revised/deleted flags
//   payroll_log      every create, edit and delete of a pay run or pay stub, with who, when, IP, reason, before and after
//   payroll_verify   employee portal: one-time email codes and verified emails (an account alone doesn't prove the email)
import { sha256hex } from "./_lib.js";

let ready = false;
export async function ensurePayroll(env) {
  if (ready) return;
  const q = [
    `CREATE TABLE IF NOT EXISTS payroll_biz (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, owner_email TEXT, name TEXT, province TEXT, data TEXT, created TEXT, updated TEXT, deleted TEXT)`,
    `CREATE INDEX IF NOT EXISTS payroll_biz_owner ON payroll_biz (owner_id)`,
    `CREATE TABLE IF NOT EXISTS payroll_people (biz_id TEXT NOT NULL, emp_id TEXT NOT NULL, email TEXT, name TEXT, active INTEGER, PRIMARY KEY (biz_id, emp_id))`,
    `CREATE INDEX IF NOT EXISTS payroll_people_email ON payroll_people (email)`,
    `CREATE TABLE IF NOT EXISTS payroll_runs (id TEXT PRIMARY KEY, biz_id TEXT NOT NULL, pay_date TEXT, start TEXT, end TEXT, freq TEXT, data TEXT, created TEXT, created_by TEXT, updated TEXT, deleted TEXT, deleted_by TEXT)`,
    `CREATE INDEX IF NOT EXISTS payroll_runs_biz ON payroll_runs (biz_id, pay_date)`,
    `CREATE TABLE IF NOT EXISTS payroll_stubs (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, biz_id TEXT NOT NULL, emp_id TEXT NOT NULL, emp_name TEXT, pay_date TEXT, gross REAL, net REAL, data TEXT, version INTEGER DEFAULT 1, created TEXT, updated TEXT, revised TEXT, deleted TEXT, deleted_by TEXT, delete_reason TEXT)`,
    `CREATE INDEX IF NOT EXISTS payroll_stubs_run ON payroll_stubs (run_id)`,
    `CREATE INDEX IF NOT EXISTS payroll_stubs_emp ON payroll_stubs (biz_id, emp_id, pay_date)`,
    `CREATE TABLE IF NOT EXISTS payroll_log (id TEXT PRIMARY KEY, t TEXT, biz_id TEXT, biz_name TEXT, run_id TEXT, stub_id TEXT, emp_id TEXT, emp_name TEXT, pay_date TEXT, action TEXT, reason TEXT, actor_id TEXT, actor_email TEXT, actor_role TEXT, ip TEXT, ua TEXT, before TEXT, after TEXT, summary TEXT)`,
    `CREATE INDEX IF NOT EXISTS payroll_log_t ON payroll_log (t)`,
    `CREATE INDEX IF NOT EXISTS payroll_log_stub ON payroll_log (stub_id)`,
    `CREATE TABLE IF NOT EXISTS payroll_verify (user_id TEXT NOT NULL, email TEXT NOT NULL, code_hash TEXT, expires TEXT, tries INTEGER DEFAULT 0, sent TEXT, verified TEXT, PRIMARY KEY (user_id, email))`,
  ];
  for (const s of q) await env.DB.prepare(s).run();
  ready = true;
}

export const now = () => new Date().toISOString();
export const rid = (p) => p + "_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
export const parse = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
export const ip = (request) => request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "";
export const ua = (request) => (request.headers.get("user-agent") || "").slice(0, 300);
const R2 = (x) => Math.round((+x || 0) * 100) / 100;

/* Money summary of a stub, for the log list (so admin sees what changed without opening the JSON) */
export function stubFigures(d) {
  const r = (d && d.res) || {};
  return { gross: R2(r.gross), cpp: R2(r.cpp), cpp2: R2(r.cpp2), ei: R2(r.ei), fedTax: R2((r.fedTax || 0) + (r.extraTax || 0)), provTax: R2(r.provTax), other: R2((r.rrsp || 0) + (r.union || 0) + (r.afterTax || 0)), net: R2(r.net), remit: R2(r.remit) };
}
const LABEL = { gross: "Gross", cpp: "CPP", cpp2: "CPP2", ei: "EI", fedTax: "Federal tax", provTax: "Alberta tax", other: "Other deductions", net: "Net", remit: "Remittance" };
export function changeSummary(before, after) {
  if (!before && after) { const a = stubFigures(after); return `Gross $${a.gross.toFixed(2)}, net $${a.net.toFixed(2)}`; }
  if (before && !after) { const b = stubFigures(before); return `Removed: gross $${b.gross.toFixed(2)}, net $${b.net.toFixed(2)}`; }
  const b = stubFigures(before), a = stubFigures(after), out = [];
  for (const k of Object.keys(LABEL)) if (Math.abs(a[k] - b[k]) >= 0.005) out.push(`${LABEL[k]} $${b[k].toFixed(2)} → $${a[k].toFixed(2)}`);
  const bi = (before && before.input) || {}, ai = (after && after.input) || {};
  const IN = { regHours: "Regular hours", otHours: "Overtime hours", statHours: "Holiday hours", vacTakenPay: "Vacation taken", bonus: "Bonus", otherTaxable: "Other taxable", afterTax: "One-time deduction" };
  for (const k of Object.keys(IN)) if (String(bi[k] ?? "") !== String(ai[k] ?? "")) out.push(`${IN[k]} ${bi[k] || 0} → ${ai[k] || 0}`);
  return out.join("; ") || "No amounts changed";
}

export async function log(env, request, e) {
  await env.DB.prepare(`INSERT INTO payroll_log (id, t, biz_id, biz_name, run_id, stub_id, emp_id, emp_name, pay_date, action, reason, actor_id, actor_email, actor_role, ip, ua, before, after, summary)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)`).bind(
    rid("plog"), now(), e.biz_id || null, e.biz_name || null, e.run_id || null, e.stub_id || null, e.emp_id || null, e.emp_name || null, e.pay_date || null,
    e.action, e.reason || null, e.actor_id || null, e.actor_email || null, e.actor_role || "employer", request ? ip(request) : null, request ? ua(request) : null,
    e.before ? JSON.stringify(e.before) : null, e.after ? JSON.stringify(e.after) : null, e.summary || null).run();
}

/* Rebuild the employee index from the business data (emails decide who sees which pay stubs) */
export async function syncPeople(env, bizId, employees) {
  const list = Array.isArray(employees) ? employees : [];
  const stmts = [env.DB.prepare(`DELETE FROM payroll_people WHERE biz_id = ?1`).bind(bizId)];
  for (const e of list.slice(0, 500)) {
    if (!e || !e.id) continue;
    const email = String(e.email || "").trim().toLowerCase().slice(0, 120);
    stmts.push(env.DB.prepare(`INSERT OR REPLACE INTO payroll_people (biz_id, emp_id, email, name, active) VALUES (?1,?2,?3,?4,?5)`)
      .bind(bizId, String(e.id).slice(0, 40), email || null, [e.first, e.last].filter(Boolean).join(" ").slice(0, 120), e.active === false ? 0 : 1));
  }
  await env.DB.batch(stmts);
}

/* One-time code for the employee portal */
export async function codeHash(userId, email, code) { return sha256hex(`payroll|${userId}|${email}|${code}`); }
export const newCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
