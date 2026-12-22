// My services: everything a signed-in client uses on WorkerPool, in one place (/account/, and the questionnaire's finish screen).
//   GET  /api/account/services   the signed-in account's services
//   POST /api/account/code       email a 6-digit code to the account's email
//   POST /api/account/verify     {code}  confirm the email
// What belongs to the account itself (intake forms, payroll businesses, candidate profile, applications, eSign, saved assessments)
// shows at once. Things only matched by email (file status, temporary forms, final reviews, chats, invoices, pay stubs, student
// pool, job poster account, NOC scans) show only after the client confirms the email with a code, because signing up doesn't
// prove the email. The confirmation is the same one the payroll employee portal uses (payroll_verify), so confirming in either
// place counts for both. Nothing is listed or counted before then, so an unconfirmed account can't learn what exists.
import { json, readJson, str, getUser, sendEmail } from "../../_lib.js";
import { ensurePayroll, codeHash, newCode, parse } from "../../_payroll.js";
import { FORMS } from "../../../assets/intake-config.js";
import { fill } from "../../_notice_mail.js";
import { STATUSES as FS_STATUS } from "../fstatus/[[path]].js";

const now = () => new Date().toISOString();
const bad = (error, status = 400) => json({ ok: false, error }, status);
const INTAKE_STATUS = { draft: "In progress", editing: "Reopened for changes", submitted: "Submitted" };
const formName = (k) => (FORMS[k] && FORMS[k].name) || k;

async function verified(env, u) {
  const email = String(u.email || "").toLowerCase();
  const v = await env.DB.prepare(`SELECT verified FROM payroll_verify WHERE user_id = ?1 AND email = ?2`).bind(u.id, email).first().catch(() => null);
  return !!(v && v.verified);
}
// One service's query: a missing table (service never used on this site) just means nothing to show.
async function rows(env, sql, ...args) {
  try { return (await env.DB.prepare(sql).bind(...args).all()).results || []; } catch { return []; }
}

export async function onRequest({ request, env, params }) {
  if (!env.DB) return bad("Database not connected.", 503);
  const route = (params.path || []).join("/"), m = request.method;
  const u = await getUser(request, env);
  if (!u) return bad("Sign in to see your services.", 401);
  await ensurePayroll(env);
  const email = String(u.email || "").toLowerCase();
  try {
    if (route === "services" && m === "GET") return json(await services(env, u, email));
    if (route === "code" && m === "POST") {
      const row = await env.DB.prepare(`SELECT * FROM payroll_verify WHERE user_id = ?1 AND email = ?2`).bind(u.id, email).first();
      if (row && row.verified) return json({ ok: true, verified: true });
      if (row && row.sent && Date.now() - Date.parse(row.sent) < 60000) return bad("A code was just sent. Wait a minute before asking for another.", 429);
      const code = newCode(), t = now(), exp = new Date(Date.now() + 15 * 60000).toISOString();
      await env.DB.prepare(`INSERT INTO payroll_verify (user_id, email, code_hash, expires, tries, sent) VALUES (?1,?2,?3,?4,0,?5)
        ON CONFLICT (user_id, email) DO UPDATE SET code_hash = ?3, expires = ?4, tries = 0, sent = ?5`).bind(u.id, email, await codeHash(u.id, email, code), exp, t).run();
      const ok = await sendEmail(env, email, `${code} is your WorkerPool code`,
        `Your code to see all your WorkerPool services is: ${code}\n\nIt works for 15 minutes. If you didn't ask for it, ignore this email.\n\nWorkerPool`);
      if (!ok) return bad("We couldn't send the code. Try again in a few minutes.", 502);
      return json({ ok: true, sent: true });
    }
    if (route === "verify" && m === "POST") {
      const b = (await readJson(request, 2000)) || {};
      const row = await env.DB.prepare(`SELECT * FROM payroll_verify WHERE user_id = ?1 AND email = ?2`).bind(u.id, email).first();
      if (!row || (!row.code_hash && !row.verified)) return bad("Ask for a code first.");
      if (row.verified) return json({ ok: true, verified: true });
      if ((row.tries || 0) >= 5) return bad("Too many wrong codes. Ask for a new code.", 429);
      if (row.expires < now()) return bad("That code has expired. Ask for a new one.");
      const code = str(b.code, 10).replace(/\D/g, "");
      if ((await codeHash(u.id, email, code)) !== row.code_hash) {
        await env.DB.prepare(`UPDATE payroll_verify SET tries = tries + 1 WHERE user_id = ?1 AND email = ?2`).bind(u.id, email).run();
        return bad("That code doesn't match. Check the email and try again.");
      }
      await env.DB.prepare(`UPDATE payroll_verify SET verified = ?1, code_hash = NULL WHERE user_id = ?2 AND email = ?3`).bind(now(), u.id, email).run();
      return json({ ok: true, verified: true });
    }
    return bad("Not found.", 404);
  } catch (e) {
    console.error("account", route, e && e.message);
    return bad("Something went wrong. Try again.", 500);
  }
}

async function services(env, u, email) {
  const out = [];
  const add = (key, title, about, home, items) => { if (items.length) out.push({ key, title, about, home, items }); };

  /* ---------- belongs to the account ---------- */
  const prof = parse(u.profile, {}) || {};
  if (prof.submittedAt || (u.step && u.step !== "basics")) {
    const it = [];
    const sub = !!prof.submittedAt;
    it.push({ name: "Candidate profile", status: sub ? "Submitted" : "In progress", when: prof.submittedAt || u.created, href: "/apply/", action: sub ? "View or edit" : "Continue" });
    if (prof.wantsImm === "yes") it.push({ name: "Consultant call", status: "Requested", when: prof.submittedAt, href: "/apply/" });
    if (prof.wantsMatch === "yes" && prof.matchStart) {
      const end = new Date(prof.matchStart); end.setMonth(end.getMonth() + 2);
      it.push({ name: "Employer Match", status: end > new Date() ? "Active until " + end.toISOString().slice(0, 10) : "Ended " + end.toISOString().slice(0, 10), when: prof.matchStart, href: "/apply/" });
    }
    add("profile", "Profile, consultant call and Employer Match", "Your candidate questionnaire", "/apply/", it);
  }

  add("intake", "Intake forms", "Immigration forms you fill in for your consultant", "/intake/",
    (await rows(env, `SELECT i.id, i.form_key, i.status, i.progress, i.updated, i.submitted, p.firm FROM intakes i LEFT JOIN partners p ON p.id = i.partner_id WHERE i.user_id = ?1 ORDER BY i.updated DESC LIMIT 50`, u.id))
      .map((r) => ({ name: formName(r.form_key), status: (INTAKE_STATUS[r.status] || r.status || "") + (r.status !== "submitted" && r.progress ? ` · ${r.progress}% done` : ""),
        sub: r.firm ? "With " + r.firm : "", when: r.updated || r.submitted, href: "/intake/?o=" + encodeURIComponent(r.id), action: r.status === "submitted" ? "Open" : "Continue" })));

  add("payroll-employer", "Payroll: my businesses", "Pay runs, pay stubs, remittance and PD7A", "/tools/payroll/employer/",
    (await rows(env, `SELECT b.id, b.name, b.province, b.updated, (SELECT COUNT(*) FROM payroll_runs r WHERE r.biz_id = b.id AND r.deleted IS NULL) AS runs FROM payroll_biz b WHERE b.owner_id = ?1 AND b.deleted IS NULL ORDER BY b.created`, u.id))
      .map((r) => ({ name: r.name || "My business", status: `${r.runs || 0} pay run${r.runs === 1 ? "" : "s"}`, sub: r.province || "", when: r.updated, href: "/tools/payroll/employer/", action: "Open" })));

  add("b2b", "Business applications", "Applications started on WorkerPool for Business", "/b2b/",
    (await rows(env, `SELECT id, app_name, app_type, status, updated, submitted FROM applications WHERE user_id = ?1 ORDER BY updated DESC LIMIT 30`, u.id))
      .map((r) => ({ name: r.app_name || r.app_type || "Application", status: r.status || "", when: r.updated, href: "/b2b/", action: "Open" })));

  add("esign", "eSign", "Documents you sent for signature", "/esign/",
    (await rows(env, `SELECT id, title, status, updated FROM esign_envelopes WHERE owner = ?1 ORDER BY updated DESC LIMIT 20`, u.id))
      .map((r) => ({ name: r.title || "Untitled envelope", status: r.status || "", when: r.updated, href: "/esign/", action: "Open" })));

  const PROV = { AB: "/tools/ab/", BC: "/tools/bc/", MB: "/tools/mb/" };
  add("assessments", "Pathway assessments", "Assessments you shared with a licensed consultant", "/tools/",
    (await rows(env, `SELECT province, name, updated FROM assessments WHERE user_id = ?1 ORDER BY updated DESC LIMIT 10`, u.id))
      .map((r) => ({ name: `${r.province || ""} Pathway Check`.trim(), status: "Shared", sub: r.name || "", when: r.updated, href: PROV[String(r.province || "").toUpperCase()] || "/tools/", action: "Open" })));

  const isVerified = await verified(env, u);
  if (!isVerified) return { ok: true, user: { name: u.name, email: u.email }, verified: false, services: out };

  /* ---------- matched by the (confirmed) email ---------- */
  add("fstatus", "File status", "Your applications after they're submitted to IRCC", "",
    (await rows(env, `SELECT token, title, app_no, status, last_update, updated, closed_at, req_open FROM fs_files WHERE lower(email) = ?1 ORDER BY COALESCE(last_update, updated) DESC LIMIT 30`, email))
      .map((r) => ({ name: r.title || "My application", status: FS_STATUS[r.status] || r.status || "", sub: r.app_no ? "Application " + r.app_no : "", when: r.last_update || r.updated, href: "/fs/" + r.token, action: "View status" })));

  add("notices", "Messages from your consultant", "Important information about your services", "",
    (await rows(env, `SELECT s.token, s.name, s.service, s.at, s.viewed_at, s.acked_at, n.subject, n.ack FROM cn_sends s JOIN cn_notices n ON n.id = s.notice_id WHERE s.email = ?1 AND s.emailed = 1 AND s.withdrawn_at IS NULL ORDER BY s.at DESC LIMIT 30`, email))
      .map((r) => ({ name: fill(r.subject, r), status: r.acked_at ? "Read" : r.ack ? "Please confirm you've read it" : r.viewed_at ? "Read" : "New", sub: r.service || "", when: r.at, href: "/cn/" + r.token, action: "Open" })));

  add("quick", "Temporary forms", "Short forms the team sent you", "",
    (await rows(env, `SELECT token, name, state, progress, expires, updated, submitted FROM quick_forms WHERE lower(email) = ?1 AND state != 'closed' ORDER BY updated DESC LIMIT 30`, email))
      .filter((r) => r.submitted || !r.expires || r.expires > now())
      .map((r) => ({ name: "Form for " + (r.name || "you"), status: r.state === "submitted" ? "Submitted" : `In progress${r.progress ? ` · ${r.progress}% done` : ""}`, when: r.submitted || r.updated, href: "/q/" + r.token, action: r.state === "submitted" ? "Open" : "Continue" })));

  add("review", "Final review", "Your application files to check and approve", "",
    (await rows(env, `SELECT token, title, rcic, status, expires, updated, responded_at FROM fr_reviews WHERE lower(client_email) = ?1 AND status != 'draft' AND link_on = 1 ORDER BY updated DESC LIMIT 20`, email))
      .filter((r) => !r.expires || r.expires > now() || r.responded_at)
      .map((r) => ({ name: r.title || "Final review", status: r.responded_at ? "Responded" : "Waiting for you", sub: r.rcic ? "Consultant: " + r.rcic : "", when: r.updated, href: "/r/" + r.token, action: "Open" })));

  add("chat", "Chat with the team", "Your private chat for messages, documents and calls", "",
    (await rows(env, `SELECT token, about, updated, client_read FROM cc_links WHERE lower(email) = ?1 AND state = 'active' ORDER BY updated DESC LIMIT 10`, email))
      .map((r) => ({ name: r.about || "My chat", status: "Open", when: r.updated, href: "/c/" + r.token, action: "Open chat" })));

  add("invoices", "Invoices and receipts", "What you've been billed and paid", "",
    (await rows(env, `SELECT token, number, status, total_cents, paid_cents, due_date, issue_date, currency FROM invoices WHERE lower(client_email) = ?1 AND status NOT IN ('draft','void') ORDER BY issue_date DESC LIMIT 30`, email))
      .map((r) => {
        const total = (r.total_cents || 0) / 100, paid = (r.paid_cents || 0) / 100, cur = r.currency || "CAD";
        const st = paid >= total && total > 0 ? "Paid" : paid > 0 ? `Part paid · $${(total - paid).toFixed(2)} left` : `Due${r.due_date ? " " + r.due_date : ""}`;
        return { name: `Invoice ${r.number || ""}`.trim(), status: st, sub: `$${total.toFixed(2)} ${cur}`, when: r.issue_date, href: "/invoice/?t=" + r.token, action: paid >= total && total > 0 ? "Receipt" : "View and pay" };
      }));

  add("payroll-employee", "Pay stubs", "Pay stubs from employers who use WorkerPool Payroll", "/tools/payroll/employee/",
    (await rows(env, `SELECT b.name FROM payroll_people p JOIN payroll_biz b ON b.id = p.biz_id WHERE p.email = ?1 AND b.deleted IS NULL`, email))
      .map((r) => ({ name: r.name || "Employer", status: "Employee", href: "/tools/payroll/employee/", action: "My pay stubs" })));

  add("student", "Student Pool", "Study in Canada: your student profile", "/student-pool/",
    (await rows(env, `SELECT status, updated FROM student_profiles WHERE lower(email) = ?1 ORDER BY updated DESC LIMIT 3`, email))
      .map((r) => ({ name: "Student profile", status: r.status === "new" ? "Received" : (r.status || "").replace(/_/g, " "), when: r.updated, href: "/student-pool/", action: "Open" })));

  add("jobs", "Job posting", "Your employer account on the WorkerPool job network", "/job-network/",
    (await rows(env, `SELECT e.name, e.created, (SELECT COUNT(*) FROM jn_orders o WHERE o.employer_id = e.id) AS orders FROM jn_employers e WHERE lower(e.email) = ?1`, email))
      .map((r) => ({ name: r.name || "Employer account", status: `${r.orders || 0} order${r.orders === 1 ? "" : "s"}`, when: r.created, href: "/job-network/", action: "Post or manage jobs" })));

  const scans = await rows(env, `SELECT noc, created FROM noc_scans WHERE lower(email) = ?1 ORDER BY created DESC LIMIT 10`, email);
  add("noc", "NOC Scanner", "Jobs you scanned for PR programs", "/tools/noc-scanner/",
    scans.map((r) => ({ name: "NOC " + r.noc, status: "Scanned", when: r.created, href: "/tools/noc-scanner/", action: "Scan again" })));

  return { ok: true, user: { name: u.name, email: u.email }, verified: true, services: out };
}
