// WorkerPool Payroll API. Storage and the change log are in functions/_payroll.js; calculations run in the browser (tools/payroll/engine.js).
//
// Employer portal  /api/payroll/app/*   signed in with a WorkerPool account (wp_s cookie); sees only businesses it owns
//   GET  me                       account + businesses
//   POST biz-new {name}           new business
//   GET  biz?id=                  business data + every pay run and pay stub (deleted ones left out)
//   POST biz-save {id, data, base} save business details, employees and the draft run (base = last "updated" seen)
//   POST run-save {bizId, run, items, replaceRunId, notify}   save a pay run, one pay stub per employee
//   GET sheets?stub= | sheets?run=   what the pay stub sheet needs (run, employer, stubs, year-to-date sources), deleted ones included
//   POST stub-edit {id, data, reason, version}                change a pay stub (reason required)
//   POST run-edit {id, run, items, reason}                    change a saved pay run: dates, its pay stubs, employees added
//   POST stub-delete {id, reason} / run-delete {id, reason}   delete a pay stub / a whole pay run (kept for the log)
//   GET  stub-log?id=             change history of one pay stub
// Partner firms   /api/payroll/firm/*  the same routes as the employer portal, signed in to the partner portal (wp_p cookie);
//                  the firm owns its businesses ("p:<firm id>") and each new pay run saved uses one Payroll credit
// Employee portal  /api/payroll/emp/*   signed in, and the account email confirmed with a one-time code
//   GET me · POST code · POST verify {code} · GET stubs
// Admin            /api/payroll/admin/* (x-admin-key)
//   GET log?days=&biz=&action= · GET log-item?id= (with the stub's and run's state now) · GET businesses
//   GET stub?id=                  a pay stub, its run, the business's payroll settings and the employee's other stubs (for year-to-date)
//   POST stub-edit {id, data, reason, version} · stub-delete {id, reason} · stub-restore {id, reason}
//   POST stub-revert {logId, reason}   put a pay stub back to its amounts before an edit in the log
//   POST run-delete {id, reason} · run-restore {id, reason}
//   Admin changes are logged like the employer's, with actor_role "admin".
import { json, readJson, str, isEmail, getUser, sendEmail } from "../../_lib.js";
import { ensurePayroll, now, rid, parse, log, syncPeople, changeSummary, stubFigures, codeHash, newCode } from "../../_payroll.js";
import { getPartner } from "../../_partners.js";
import { ptoolsTables, useTool } from "../../_ptools.js";
import { adminPrivacy } from "../../_scope.js";

const bad = (error, status = 400) => json({ ok: false, error }, status);
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
const SITE = "https://workerpool.ca";
const fmtDate = (s) => { try { return new Date(s + "T12:00:00Z").toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }); } catch { return s; } };
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const empName = (e) => [e && e.first, e && e.last].filter(Boolean).join(" ").slice(0, 120) || "Employee";

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  const parts = params.path || [];
  const area = parts[0], route = parts.slice(1).join("/");
  try {
    await ensurePayroll(env);
    if (area === "app") return await app(request, env, route);
    if (area === "firm") {
      const p = await getPartner(request, env).catch(() => null);
      if (!p || p.status !== "active") return bad("Sign in to your partner portal to use payroll.", 401);
      await ptoolsTables(env);
      return await app(request, env, route, { id: "p:" + p.id, email: p.notify_email || p.email, name: p.firm, partner: p });
    }
    if (area === "emp") return await emp(request, env, route);
    if (area === "admin") { if (!isAdmin(request, env)) return bad("Wrong admin key.", 401); return await admin(request, env, route); }
    return bad("Not found.", 404);
  } catch (e) {
    return bad("Something went wrong. Try again." + (env.DEBUG ? " " + e.message : ""), 500);
  }
}

/* ---------------- employer ---------------- */
async function ownBiz(env, user, id) {
  if (!id) return null;
  return env.DB.prepare(`SELECT * FROM payroll_biz WHERE id = ?1 AND owner_id = ?2 AND deleted IS NULL`).bind(String(id), user.id).first();
}
function runOut(r, stubs) {
  const d = parse(r.data, {});
  return { id: r.id, payDate: r.pay_date, start: r.start, end: r.end, freq: r.freq, employer: d.employer || {}, province: d.province || "AB", created: r.created,
    items: stubs.map((s) => { const x = parse(s.data, {}); return { stubId: s.id, empId: s.emp_id, emp: x.emp || {}, input: x.input || {}, res: x.res || {}, revised: s.revised, version: s.version, updated: s.updated }; }) };
}
async function runsFor(env, bizId) {
  const runs = (await env.DB.prepare(`SELECT * FROM payroll_runs WHERE biz_id = ?1 AND deleted IS NULL ORDER BY pay_date`).bind(bizId).all()).results;
  const stubs = (await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE biz_id = ?1 AND deleted IS NULL ORDER BY emp_name`).bind(bizId).all()).results;
  const by = {}; stubs.forEach((s) => (by[s.run_id] = by[s.run_id] || []).push(s));
  return runs.map((r) => runOut(r, by[r.id] || []));
}
// Keep only what a pay stub needs, so the stored record stays small and predictable
function cleanItem(it) {
  if (!it || typeof it !== "object") return null;
  const emp = it.emp && typeof it.emp === "object" ? it.emp : {}, res = it.res && typeof it.res === "object" ? it.res : {};
  if (!isFinite(+res.gross) || !isFinite(+res.net)) return null;
  const data = { emp, input: it.input && typeof it.input === "object" ? it.input : {}, res, overrides: it.overrides || null };
  const s = JSON.stringify(data); if (s.length > 60000) return null;
  return { empId: str(String(it.empId || emp.id || ""), 40), data, json: s };
}

async function app(request, env, route, firmUser = null) {
  const user = firmUser || await getUser(request, env);
  if (!user) return bad("Sign in to use the employer portal.", 401);
  const actor = { actor_id: user.id, actor_email: user.email, actor_role: "employer" };
  const url = new URL(request.url);
  const body = request.method === "POST" ? await readJson(request, 3_000_000) : null;
  if (request.method === "POST" && !body) return bad("Invalid request.");

  if (route === "me") {
    const r = await env.DB.prepare(`SELECT id, name, province, updated FROM payroll_biz WHERE owner_id = ?1 AND deleted IS NULL ORDER BY created`).bind(user.id).all();
    return json({ ok: true, user: { name: user.name, email: user.email }, businesses: r.results });
  }
  if (route === "biz-new") {
    const name = str(body.name, 160) || "My business";
    const data = body.data && typeof body.data === "object" ? body.data : {};
    data.employer = Object.assign({}, data.employer || {}, { name: (data.employer && data.employer.name) || name });
    const id = rid("pbiz"), t = now(), s = JSON.stringify(data);
    if (s.length > 1_500_000) return bad("That's too much data for one business.");
    await env.DB.prepare(`INSERT INTO payroll_biz (id, owner_id, owner_email, name, province, data, created, updated) VALUES (?1,?2,?3,?4,?5,?6,?7,?7)`)
      .bind(id, user.id, user.email, name, str(data.province, 4) || "AB", s, t).run();
    await syncPeople(env, id, data.employees);
    await log(env, request, { ...actor, biz_id: id, biz_name: name, action: "business_created", summary: `Business "${name}" added` });
    return json({ ok: true, id, updated: t });
  }
  if (route === "biz") {
    const b = await ownBiz(env, user, url.searchParams.get("id")); if (!b) return bad("Business not found.", 404);
    return json({ ok: true, biz: { id: b.id, name: b.name, data: parse(b.data, {}), updated: b.updated }, runs: await runsFor(env, b.id) });
  }
  if (route === "biz-save") {
    const b = await ownBiz(env, user, body.id); if (!b) return bad("Business not found.", 404);
    if (body.base && body.base !== b.updated) return json({ ok: false, conflict: true, error: "This business was changed in another window or device. Reload to see the latest." }, 409);
    const data = body.data && typeof body.data === "object" ? body.data : null; if (!data) return bad("Nothing to save.");
    const s = JSON.stringify(data); if (s.length > 1_500_000) return bad("That's too much data for one business.");
    const name = str((data.employer && (data.employer.opName || data.employer.name)) || b.name, 160) || b.name;
    const t = now();
    await env.DB.prepare(`UPDATE payroll_biz SET data = ?1, name = ?2, province = ?3, updated = ?4 WHERE id = ?5`).bind(s, name, str(data.province, 4) || "AB", t, b.id).run();
    await syncPeople(env, b.id, data.employees);
    return json({ ok: true, updated: t });
  }
  if (route === "run-save") {
    const b = await ownBiz(env, user, body.bizId); if (!b) return bad("Business not found.", 404);
    const run = body.run || {};
    if (!isDate(run.payDate) || !isDate(run.start) || !isDate(run.end)) return bad("Enter the period start, end and pay date.");
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 500).map(cleanItem).filter(Boolean);
    if (!items.length) return bad("There's no one in this pay run.");
    const exists = await env.DB.prepare(`SELECT id FROM payroll_runs WHERE biz_id = ?1 AND pay_date = ?2 AND deleted IS NULL`).bind(b.id, run.payDate).all();
    const others = exists.results.filter((r) => r.id !== body.replaceRunId);
    if (others.length) return json({ ok: false, duplicate: others[0].id, error: `A pay run for ${fmtDate(run.payDate)} is already saved. Replace it, or change the pay date.` }, 409);
    // a partner firm: one Payroll use per new pay run (replacing a saved run doesn't use another)
    if (user.partner && !body.replaceRunId && !(await useTool(env, user.partner, "py", `Payroll: ${b.name} pay run ${run.payDate}`, b.id)))
      return json({ ok: false, need: true, error: "You have no Payroll credits left. Buy credits or a monthly plan under Credits & billing in your partner portal." }, 402);
    const t = now(), runId = rid("prun");
    const bizName = b.name;
    if (body.replaceRunId) await deleteRun(env, request, b, String(body.replaceRunId), `Replaced by a new pay run for ${fmtDate(run.payDate)}`, actor, "run_replaced");
    const stmts = [env.DB.prepare(`INSERT INTO payroll_runs (id, biz_id, pay_date, start, end, freq, data, created, created_by, updated) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?8)`)
      .bind(runId, b.id, run.payDate, run.start, run.end, str(run.freq, 20) || "biweekly", JSON.stringify({ employer: run.employer || {}, province: str(run.province, 4) || "AB" }), t, user.id)];
    const made = [];
    for (const it of items) {
      const sid = rid("pstub"); made.push({ sid, it });
      stmts.push(env.DB.prepare(`INSERT INTO payroll_stubs (id, run_id, biz_id, emp_id, emp_name, pay_date, gross, net, data, version, created, updated) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,1,?10,?10)`)
        .bind(sid, runId, b.id, it.empId, empName(it.data.emp), run.payDate, +it.data.res.gross || 0, +it.data.res.net || 0, it.json, t));
    }
    await env.DB.batch(stmts);
    const gross = items.reduce((a, i) => a + (+i.data.res.gross || 0), 0), remit = items.reduce((a, i) => a + (+i.data.res.remit || 0), 0);
    await log(env, request, { ...actor, biz_id: b.id, biz_name: bizName, run_id: runId, pay_date: run.payDate, action: "run_created",
      summary: `${items.length} pay stub${items.length === 1 ? "" : "s"}, gross $${gross.toFixed(2)}, remittance $${remit.toFixed(2)}` });
    for (const { sid, it } of made) await log(env, request, { ...actor, biz_id: b.id, biz_name: bizName, run_id: runId, stub_id: sid, emp_id: it.empId, emp_name: empName(it.data.emp), pay_date: run.payDate, action: "stub_created", after: it.data, summary: changeSummary(null, it.data) });
    let notified = 0;
    if (body.notify) {
      const people = (await env.DB.prepare(`SELECT emp_id, email, name FROM payroll_people WHERE biz_id = ?1 AND email IS NOT NULL`).bind(b.id).all()).results;
      const er = (run.employer || {}); const reply = isEmail(er.email || "") ? er.email : null;
      for (const { it } of made) {
        const p = people.find((x) => x.emp_id === it.empId); if (!p || !isEmail(p.email)) continue;
        const ok = await sendEmail(env, p.email, `Your pay stub from ${bizName} for ${fmtDate(run.payDate)}`,
          `Hi ${p.name || ""},\n\nYour pay stub from ${bizName} for the pay date ${fmtDate(run.payDate)} is ready.\n\nSee it in the WorkerPool employee portal:\n${SITE}/tools/payroll/employee/\n\nSign in, or create a free account, with this email address (${p.email}). The first time, we'll email you a code to confirm it's you.\n\nQuestions about your pay? Reply to this email to reach ${bizName}.\n\nWorkerPool`,
          reply, { fromName: `${bizName} via WorkerPool` });
        if (ok) notified++;
      }
    }
    return json({ ok: true, runId, notified, runs: await runsFor(env, b.id) });
  }
  if (route === "stub-edit") {
    const s = await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE id = ?1 AND deleted IS NULL`).bind(str(body.id, 60)).first();
    if (!s) return bad("Pay stub not found.", 404);
    const b = await ownBiz(env, user, s.biz_id); if (!b) return bad("Pay stub not found.", 404);
    const reason = str(body.reason, 500); if (reason.length < 3) return bad("Say why the pay stub is being changed. It's kept in the change log.");
    if (body.version && +body.version !== +s.version) return json({ ok: false, conflict: true, error: "This pay stub was changed in another window. Reload to see the latest." }, 409);
    const it = cleanItem({ empId: s.emp_id, ...body.data }); if (!it) return bad("The changed pay stub isn't complete.");
    const before = parse(s.data, {}), t = now();
    await env.DB.prepare(`UPDATE payroll_stubs SET data = ?1, gross = ?2, net = ?3, version = version + 1, updated = ?4, revised = ?4, emp_name = ?5 WHERE id = ?6`)
      .bind(it.json, +it.data.res.gross || 0, +it.data.res.net || 0, t, empName(it.data.emp), s.id).run();
    await log(env, request, { ...actor, biz_id: b.id, biz_name: b.name, run_id: s.run_id, stub_id: s.id, emp_id: s.emp_id, emp_name: empName(it.data.emp), pay_date: s.pay_date, action: "stub_edited", reason, before, after: it.data, summary: changeSummary(before, it.data) });
    return json({ ok: true, runs: await runsFor(env, b.id) });
  }
  if (route === "run-edit") {
    // Change a saved pay run: its dates, any of its pay stubs, and employees added to it. Every changed stub is logged.
    const r = await env.DB.prepare(`SELECT * FROM payroll_runs WHERE id = ?1 AND deleted IS NULL`).bind(str(body.id, 60)).first();
    if (!r) return bad("Pay run not found.", 404);
    const b = await ownBiz(env, user, r.biz_id); if (!b) return bad("Pay run not found.", 404);
    const reason = str(body.reason, 500); if (reason.length < 3) return bad("Say why the pay run is being changed. It's kept in the change log.");
    const run = body.run || {};
    if (!isDate(run.payDate) || !isDate(run.start) || !isDate(run.end)) return bad("Enter the period start, end and pay date.");
    if (run.payDate !== r.pay_date) {
      const dup = await env.DB.prepare(`SELECT id FROM payroll_runs WHERE biz_id = ?1 AND pay_date = ?2 AND deleted IS NULL AND id <> ?3`).bind(b.id, run.payDate, r.id).first();
      if (dup) return bad(`Another pay run already has the pay date ${fmtDate(run.payDate)}.`, 409);
    }
    const stubs = (await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE run_id = ?1 AND deleted IS NULL`).bind(r.id).all()).results;
    const items = Array.isArray(body.items) ? body.items.slice(0, 500) : [];
    const t = now(), stmts = [], logs = [], dateChanged = run.payDate !== r.pay_date || run.start !== r.start || run.end !== r.end;
    for (const raw of items) {
      const it = cleanItem(raw); if (!it) return bad("One of the pay stubs isn't complete.");
      const old = raw.stubId ? stubs.find((s) => s.id === raw.stubId) : null;
      if (raw.stubId && !old) return bad("One of the pay stubs was deleted or changed in another window. Reload and try again.", 409);
      if (old) {
        const same = old.data === it.json;
        if (same && !dateChanged) continue;
        stmts.push(env.DB.prepare(`UPDATE payroll_stubs SET data = ?1, gross = ?2, net = ?3, emp_name = ?4, pay_date = ?5, version = version + 1, updated = ?6, revised = ?6 WHERE id = ?7`)
          .bind(it.json, +it.data.res.gross || 0, +it.data.res.net || 0, empName(it.data.emp), run.payDate, t, old.id));
        const before = parse(old.data, {});
        logs.push({ run_id: r.id, stub_id: old.id, emp_id: old.emp_id, emp_name: empName(it.data.emp), pay_date: run.payDate, action: "stub_edited", reason, before, after: it.data,
          summary: (same ? "" : changeSummary(before, it.data)) + (dateChanged ? (same ? "" : "; ") + `Pay date ${fmtDate(r.pay_date)} → ${fmtDate(run.payDate)}` : "") });
      } else {
        if (stubs.some((s) => s.emp_id === it.empId)) return bad("That employee already has a pay stub in this pay run.");
        const sid = rid("pstub");
        stmts.push(env.DB.prepare(`INSERT INTO payroll_stubs (id, run_id, biz_id, emp_id, emp_name, pay_date, gross, net, data, version, created, updated) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,1,?10,?10)`)
          .bind(sid, r.id, b.id, it.empId, empName(it.data.emp), run.payDate, +it.data.res.gross || 0, +it.data.res.net || 0, it.json, t));
        logs.push({ run_id: r.id, stub_id: sid, emp_id: it.empId, emp_name: empName(it.data.emp), pay_date: run.payDate, action: "stub_created", reason: "Added to a saved pay run: " + reason, after: it.data, summary: changeSummary(null, it.data) });
      }
    }
    // stubs not sent keep their amounts but follow the run's new dates
    if (dateChanged) for (const s of stubs.filter((s) => !items.some((i) => i.stubId === s.id))) {
      stmts.push(env.DB.prepare(`UPDATE payroll_stubs SET pay_date = ?1, version = version + 1, updated = ?2, revised = ?2 WHERE id = ?3`).bind(run.payDate, t, s.id));
      logs.push({ run_id: r.id, stub_id: s.id, emp_id: s.emp_id, emp_name: s.emp_name, pay_date: run.payDate, action: "stub_edited", reason, before: parse(s.data, {}), after: parse(s.data, {}), summary: `Pay date ${fmtDate(r.pay_date)} → ${fmtDate(run.payDate)}` });
    }
    if (!stmts.length && !dateChanged) return bad("Nothing was changed.");
    const d = parse(r.data, {}); if (run.employer && typeof run.employer === "object") d.employer = run.employer;
    stmts.push(env.DB.prepare(`UPDATE payroll_runs SET pay_date = ?1, start = ?2, end = ?3, data = ?4, updated = ?5 WHERE id = ?6`).bind(run.payDate, run.start, run.end, JSON.stringify(d), t, r.id));
    await env.DB.batch(stmts);
    const parts = [];
    if (dateChanged) parts.push(`Dates ${fmtDate(r.start)}–${fmtDate(r.end)}, paid ${fmtDate(r.pay_date)} → ${fmtDate(run.start)}–${fmtDate(run.end)}, paid ${fmtDate(run.payDate)}`);
    const nEd = logs.filter((l) => l.action === "stub_edited").length, nNew = logs.filter((l) => l.action === "stub_created").length;
    if (nEd) parts.push(`${nEd} pay stub${nEd === 1 ? "" : "s"} changed`); if (nNew) parts.push(`${nNew} added`);
    await log(env, request, { ...actor, biz_id: b.id, biz_name: b.name, run_id: r.id, pay_date: run.payDate, action: "run_edited", reason, summary: parts.join("; ") });
    for (const l of logs) await log(env, request, { ...actor, biz_id: b.id, biz_name: b.name, ...l });
    return json({ ok: true, runs: await runsFor(env, b.id) });
  }
  if (route === "stub-delete") {
    const s = await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE id = ?1 AND deleted IS NULL`).bind(str(body.id, 60)).first();
    if (!s) return bad("Pay stub not found.", 404);
    const b = await ownBiz(env, user, s.biz_id); if (!b) return bad("Pay stub not found.", 404);
    const reason = str(body.reason, 500); if (reason.length < 3) return bad("Say why the pay stub is being deleted. It's kept in the change log.");
    const t = now(), before = parse(s.data, {});
    await env.DB.prepare(`UPDATE payroll_stubs SET deleted = ?1, deleted_by = ?2, delete_reason = ?3 WHERE id = ?4`).bind(t, user.id, reason, s.id).run();
    await log(env, request, { ...actor, biz_id: b.id, biz_name: b.name, run_id: s.run_id, stub_id: s.id, emp_id: s.emp_id, emp_name: s.emp_name, pay_date: s.pay_date, action: "stub_deleted", reason, before, summary: changeSummary(before, null) });
    const left = await env.DB.prepare(`SELECT COUNT(*) AS n FROM payroll_stubs WHERE run_id = ?1 AND deleted IS NULL`).bind(s.run_id).first();
    if (!left.n) await env.DB.prepare(`UPDATE payroll_runs SET deleted = ?1, deleted_by = ?2 WHERE id = ?3`).bind(t, user.id, s.run_id).run();
    return json({ ok: true, runs: await runsFor(env, b.id) });
  }
  if (route === "run-delete") {
    const r = await env.DB.prepare(`SELECT * FROM payroll_runs WHERE id = ?1 AND deleted IS NULL`).bind(str(body.id, 60)).first();
    if (!r) return bad("Pay run not found.", 404);
    const b = await ownBiz(env, user, r.biz_id); if (!b) return bad("Pay run not found.", 404);
    const reason = str(body.reason, 500); if (reason.length < 3) return bad("Say why the pay run is being deleted. It's kept in the change log.");
    await deleteRun(env, request, b, r.id, reason, actor, "run_deleted");
    return json({ ok: true, runs: await runsFor(env, b.id) });
  }
  if (route === "stub-log") {
    const s = await env.DB.prepare(`SELECT biz_id FROM payroll_stubs WHERE id = ?1`).bind(str(url.searchParams.get("id"), 60)).first();
    if (!s || !(await ownBiz(env, user, s.biz_id))) return bad("Pay stub not found.", 404);
    const r = await env.DB.prepare(`SELECT t, action, reason, actor_email, summary FROM payroll_log WHERE stub_id = ?1 ORDER BY t`).bind(url.searchParams.get("id")).all();
    return json({ ok: true, rows: r.results });
  }
  return bad("Not found.", 404);
}

async function deleteRun(env, request, b, runId, reason, actor, action) {
  const r = await env.DB.prepare(`SELECT * FROM payroll_runs WHERE id = ?1 AND biz_id = ?2 AND deleted IS NULL`).bind(runId, b.id).first();
  if (!r) return;
  const stubs = (await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE run_id = ?1 AND deleted IS NULL`).bind(r.id).all()).results;
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE payroll_runs SET deleted = ?1, deleted_by = ?2 WHERE id = ?3`).bind(t, actor.actor_id, r.id),
    env.DB.prepare(`UPDATE payroll_stubs SET deleted = ?1, deleted_by = ?2, delete_reason = ?3 WHERE run_id = ?4 AND deleted IS NULL`).bind(t, actor.actor_id, reason, r.id),
  ]);
  await log(env, request, { ...actor, biz_id: b.id, biz_name: b.name, run_id: r.id, pay_date: r.pay_date, action, reason, summary: `${stubs.length} pay stub${stubs.length === 1 ? "" : "s"} removed` });
  for (const s of stubs) { const before = parse(s.data, {}); await log(env, request, { ...actor, biz_id: b.id, biz_name: b.name, run_id: r.id, stub_id: s.id, emp_id: s.emp_id, emp_name: s.emp_name, pay_date: s.pay_date, action: "stub_deleted", reason, before, summary: changeSummary(before, null) }); }
}

/* ---------------- employee ---------------- */
async function verifiedEmail(env, user) {
  const email = String(user.email || "").toLowerCase();
  const v = await env.DB.prepare(`SELECT verified FROM payroll_verify WHERE user_id = ?1 AND email = ?2`).bind(user.id, email).first();
  return v && v.verified ? email : null;
}
async function emp(request, env, route) {
  const user = await getUser(request, env);
  if (!user) return bad("Sign in to see your pay stubs.", 401);
  const email = String(user.email || "").toLowerCase();
  const body = request.method === "POST" ? (await readJson(request, 4000)) || {} : null;
  if (route === "me") return json({ ok: true, user: { name: user.name, email }, verified: !!(await verifiedEmail(env, user)) });
  if (route === "code") {
    const row = await env.DB.prepare(`SELECT * FROM payroll_verify WHERE user_id = ?1 AND email = ?2`).bind(user.id, email).first();
    if (row && row.verified) return json({ ok: true, verified: true });
    if (row && row.sent && Date.now() - Date.parse(row.sent) < 60000) return bad("A code was just sent. Wait a minute before asking for another.", 429);
    const code = newCode(), t = now(), exp = new Date(Date.now() + 15 * 60000).toISOString();
    await env.DB.prepare(`INSERT INTO payroll_verify (user_id, email, code_hash, expires, tries, sent) VALUES (?1,?2,?3,?4,0,?5)
      ON CONFLICT (user_id, email) DO UPDATE SET code_hash = ?3, expires = ?4, tries = 0, sent = ?5`).bind(user.id, email, await codeHash(user.id, email, code), exp, t).run();
    const ok = await sendEmail(env, email, `${code} is your WorkerPool pay stub code`,
      `Your code to open your pay stubs on WorkerPool is: ${code}\n\nIt works for 15 minutes. If you didn't ask for it, ignore this email.\n\nWorkerPool`);
    if (!ok) return bad("We couldn't send the code. Try again in a few minutes.", 502);
    return json({ ok: true, sent: true });
  }
  if (route === "verify") {
    const row = await env.DB.prepare(`SELECT * FROM payroll_verify WHERE user_id = ?1 AND email = ?2`).bind(user.id, email).first();
    if (!row || !row.code_hash) return bad("Ask for a code first.");
    if (row.verified) return json({ ok: true, verified: true });
    if ((row.tries || 0) >= 5) return bad("Too many wrong codes. Ask for a new code.", 429);
    if (row.expires < now()) return bad("That code has expired. Ask for a new one.");
    const code = str(body.code, 10).replace(/\D/g, "");
    if ((await codeHash(user.id, email, code)) !== row.code_hash) {
      await env.DB.prepare(`UPDATE payroll_verify SET tries = tries + 1 WHERE user_id = ?1 AND email = ?2`).bind(user.id, email).run();
      return bad("That code doesn't match. Check the email and try again.");
    }
    await env.DB.prepare(`UPDATE payroll_verify SET verified = ?1, code_hash = NULL WHERE user_id = ?2 AND email = ?3`).bind(now(), user.id, email).run();
    return json({ ok: true, verified: true });
  }
  if (route === "stubs") {
    if (!(await verifiedEmail(env, user))) return json({ ok: false, verify: true, error: "Confirm your email first." }, 403);
    const people = (await env.DB.prepare(`SELECT p.biz_id, p.emp_id, b.name, b.data FROM payroll_people p JOIN payroll_biz b ON b.id = p.biz_id WHERE p.email = ?1 AND b.deleted IS NULL`).bind(email).all()).results;
    const employers = [], stubs = [];
    for (const p of people) {
      const d = parse(p.data, {}); const e = (d.employees || []).find((x) => x.id === p.emp_id) || {};
      const rows = (await env.DB.prepare(`SELECT s.id, s.pay_date, s.data, s.revised, r.start, r.end, r.freq, r.data AS rdata FROM payroll_stubs s JOIN payroll_runs r ON r.id = s.run_id
        WHERE s.biz_id = ?1 AND s.emp_id = ?2 AND s.deleted IS NULL AND r.deleted IS NULL ORDER BY s.pay_date DESC`).bind(p.biz_id, p.emp_id).all()).results;
      employers.push({ bizId: p.biz_id, empId: p.emp_id, name: p.name, employee: empName(e), opening: e.ytd || {}, openingYear: e.ytdYear || null });
      for (const s of rows) { const x = parse(s.data, {}), rd = parse(s.rdata, {}); stubs.push({ id: s.id, bizId: p.biz_id, empId: p.emp_id, payDate: s.pay_date, start: s.start, end: s.end, freq: s.freq, employer: rd.employer || {}, emp: x.emp || {}, input: x.input || {}, res: x.res || {}, revised: s.revised }); }
    }
    return json({ ok: true, user: { name: user.name, email }, employers, stubs });
  }
  return bad("Not found.", 404);
}

/* ---------------- admin ---------------- */
const ADMIN_ACTOR = { actor_id: "admin", actor_email: "WorkerPool admin", actor_role: "admin" };
async function bizRow(env, id) { return env.DB.prepare(`SELECT * FROM payroll_biz WHERE id = ?1`).bind(id).first(); }
// A deleted pay run can come back only if no other live run of that business has its pay date
async function payDateTaken(env, bizId, payDate, runId) {
  return env.DB.prepare(`SELECT id FROM payroll_runs WHERE biz_id = ?1 AND pay_date = ?2 AND deleted IS NULL AND id <> ?3`).bind(bizId, payDate, runId).first();
}
async function adminPost(request, env, route, body) {
  const A = ADMIN_ACTOR;
  const reason = str(body.reason, 500);
  if (reason.length < 3) return bad("Enter a reason. It's kept in the change log.");
  const t = now();
  if (route === "stub-edit" || route === "stub-delete" || route === "stub-restore" || route === "stub-revert") {
    let s, logRow = null;
    if (route === "stub-revert") {
      logRow = await env.DB.prepare(`SELECT * FROM payroll_log WHERE id = ?1`).bind(str(body.logId, 60)).first();
      if (!logRow || !logRow.stub_id || !logRow.before) return bad("That change can't be undone.");
      s = await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE id = ?1`).bind(logRow.stub_id).first();
    } else s = await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE id = ?1`).bind(str(body.id, 60)).first();
    if (!s) return bad("Pay stub not found.", 404);
    const b = await bizRow(env, s.biz_id); const bizName = b ? b.name : "";
    const base = { ...A, biz_id: s.biz_id, biz_name: bizName, run_id: s.run_id, stub_id: s.id, emp_id: s.emp_id, pay_date: s.pay_date, reason };
    const before = parse(s.data, {});
    if (route === "stub-restore") {
      if (!s.deleted) return bad("This pay stub isn't deleted.");
      const r = await env.DB.prepare(`SELECT * FROM payroll_runs WHERE id = ?1`).bind(s.run_id).first();
      if (!r) return bad("Its pay run is gone.", 404);
      if (r.deleted && await payDateTaken(env, r.biz_id, r.pay_date, r.id)) return bad(`The business has another pay run for ${fmtDate(r.pay_date)} now. Delete that one first, or edit it instead.`, 409);
      const dup = await env.DB.prepare(`SELECT id FROM payroll_stubs WHERE run_id = ?1 AND emp_id = ?2 AND deleted IS NULL AND id <> ?3`).bind(s.run_id, s.emp_id, s.id).first();
      if (dup) return bad("This employee already has a pay stub in that pay run.", 409);
      const stmts = [env.DB.prepare(`UPDATE payroll_stubs SET deleted = NULL, deleted_by = NULL, delete_reason = NULL, version = version + 1, updated = ?1 WHERE id = ?2`).bind(t, s.id)];
      if (r.deleted) stmts.push(env.DB.prepare(`UPDATE payroll_runs SET deleted = NULL, deleted_by = NULL, updated = ?1 WHERE id = ?2`).bind(t, r.id));
      await env.DB.batch(stmts);
      await log(env, request, { ...base, emp_name: s.emp_name, action: "stub_restored", after: before, summary: "Restored: " + changeSummary(null, before) + (r.deleted ? "; its pay run was restored too" : "") });
      return json({ ok: true });
    }
    if (s.deleted) return bad("This pay stub is deleted. Restore it first.");
    if (route === "stub-delete") {
      await env.DB.prepare(`UPDATE payroll_stubs SET deleted = ?1, deleted_by = ?2, delete_reason = ?3 WHERE id = ?4`).bind(t, A.actor_id, reason, s.id).run();
      await log(env, request, { ...base, emp_name: s.emp_name, action: "stub_deleted", before, summary: changeSummary(before, null) });
      const left = await env.DB.prepare(`SELECT COUNT(*) AS n FROM payroll_stubs WHERE run_id = ?1 AND deleted IS NULL`).bind(s.run_id).first();
      if (!left.n) await env.DB.prepare(`UPDATE payroll_runs SET deleted = ?1, deleted_by = ?2 WHERE id = ?3`).bind(t, A.actor_id, s.run_id).run();
      return json({ ok: true });
    }
    let it;
    if (route === "stub-revert") {
      it = cleanItem({ empId: s.emp_id, ...parse(logRow.before, {}) });
      if (!it) return bad("The earlier pay stub isn't complete, so it can't be put back.");
      if (it.json === s.data) return bad("The pay stub already has those amounts.");
    } else {
      if (body.version && +body.version !== +s.version) return json({ ok: false, conflict: true, error: "This pay stub was changed since you opened it. Close and open it again." }, 409);
      it = cleanItem({ empId: s.emp_id, ...body.data }); if (!it) return bad("The changed pay stub isn't complete.");
    }
    await env.DB.prepare(`UPDATE payroll_stubs SET data = ?1, gross = ?2, net = ?3, version = version + 1, updated = ?4, revised = ?4, emp_name = ?5 WHERE id = ?6`)
      .bind(it.json, +it.data.res.gross || 0, +it.data.res.net || 0, t, empName(it.data.emp), s.id).run();
    await log(env, request, { ...base, emp_name: empName(it.data.emp), action: route === "stub-revert" ? "stub_reverted" : "stub_edited", before, after: it.data,
      summary: (route === "stub-revert" ? "Change undone: " : "") + changeSummary(before, it.data) });
    return json({ ok: true });
  }
  if (route === "run-delete" || route === "run-restore") {
    const r = await env.DB.prepare(`SELECT * FROM payroll_runs WHERE id = ?1`).bind(str(body.id, 60)).first();
    if (!r) return bad("Pay run not found.", 404);
    const b = await bizRow(env, r.biz_id); if (!b) return bad("Business not found.", 404);
    if (route === "run-delete") {
      if (r.deleted) return bad("This pay run is already deleted.");
      await deleteRun(env, request, b, r.id, reason, A, "run_deleted");
      return json({ ok: true });
    }
    if (!r.deleted) return bad("This pay run isn't deleted.");
    if (await payDateTaken(env, r.biz_id, r.pay_date, r.id)) return bad(`The business has another pay run for ${fmtDate(r.pay_date)} now. Delete that one first.`, 409);
    // bring back the stubs that went with the run (same deletion time); stubs deleted on their own earlier stay deleted
    const stubs = (await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE run_id = ?1 AND deleted = ?2`).bind(r.id, r.deleted).all()).results;
    await env.DB.batch([
      env.DB.prepare(`UPDATE payroll_runs SET deleted = NULL, deleted_by = NULL, updated = ?1 WHERE id = ?2`).bind(t, r.id),
      env.DB.prepare(`UPDATE payroll_stubs SET deleted = NULL, deleted_by = NULL, delete_reason = NULL, version = version + 1, updated = ?1 WHERE run_id = ?2 AND deleted = ?3`).bind(t, r.id, r.deleted),
    ]);
    await log(env, request, { ...A, biz_id: b.id, biz_name: b.name, run_id: r.id, pay_date: r.pay_date, action: "run_restored", reason, summary: `${stubs.length} pay stub${stubs.length === 1 ? "" : "s"} restored` });
    for (const s of stubs) { const d = parse(s.data, {}); await log(env, request, { ...A, biz_id: b.id, biz_name: b.name, run_id: r.id, stub_id: s.id, emp_id: s.emp_id, emp_name: s.emp_name, pay_date: s.pay_date, action: "stub_restored", reason, after: d, summary: "Restored: " + changeSummary(null, d) }); }
    return json({ ok: true });
  }
  return bad("Not found.", 404);
}
// Businesses of private partner firms (paying firms without the firm's consent): kept out of every admin view (_scope.js)
async function hiddenBiz(env) {
  const pv = await adminPrivacy(env).catch(() => ({ deny: new Set() }));
  const ids = [...pv.deny].filter((x) => /^[A-Za-z0-9-]{8,64}$/.test(x)).map((x) => `'p:${x}'`);
  if (!ids.length) return new Set();
  return new Set((await env.DB.prepare(`SELECT id FROM payroll_biz WHERE owner_id IN (${ids.join(",")})`).all()).results.map((r) => r.id));
}
async function adminTargetBiz(env, route, body) {
  if (route === "stub-revert") { const l = await env.DB.prepare(`SELECT biz_id FROM payroll_log WHERE id = ?1`).bind(String(body.logId || "")).first(); return l && l.biz_id; }
  if (route.startsWith("stub-")) { const x = await env.DB.prepare(`SELECT biz_id FROM payroll_stubs WHERE id = ?1`).bind(String(body.id || "")).first(); return x && x.biz_id; }
  if (route.startsWith("run-")) { const x = await env.DB.prepare(`SELECT biz_id FROM payroll_runs WHERE id = ?1`).bind(String(body.id || "")).first(); return x && x.biz_id; }
  return null;
}
async function admin(request, env, route) {
  const url = new URL(request.url), HB = await hiddenBiz(env);
  if (request.method === "POST") {
    const body = await readJson(request, 3_000_000);
    if (!body) return bad("Invalid request.");
    if (HB.size && HB.has(await adminTargetBiz(env, route, body))) return bad("Not found.", 404);
    return adminPost(request, env, route, body);
  }
  if (route === "log") {
    const days = Math.min(3650, Math.max(1, parseInt(url.searchParams.get("days")) || 90));
    const since = new Date(Date.now() - days * 864e5).toISOString();
    const biz = url.searchParams.get("biz"), action = url.searchParams.get("action");
    let sql = `SELECT id, t, biz_id, biz_name, run_id, stub_id, emp_name, pay_date, action, reason, actor_email, actor_role, ip, summary FROM payroll_log WHERE t >= ?1`;
    const args = [since];
    if (biz) { args.push(biz); sql += ` AND biz_id = ?${args.length}`; }
    if (action) { args.push(action); sql += ` AND action = ?${args.length}`; }
    sql += ` ORDER BY t DESC LIMIT 5000`;
    return json({ ok: true, rows: (await env.DB.prepare(sql).bind(...args).all()).results.filter((r) => !HB.has(r.biz_id)) });
  }
  if (route === "log-item") {
    const r = await env.DB.prepare(`SELECT * FROM payroll_log WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!r || HB.has(r.biz_id)) return bad("Not found.", 404);
    r.before = parse(r.before); r.after = parse(r.after);
    r.beforeFig = r.before ? stubFigures(r.before) : null; r.afterFig = r.after ? stubFigures(r.after) : null;
    // the pay stub and pay run as they are now, so admin can see what can still be changed, undone or restored
    if (r.stub_id) { const s = await env.DB.prepare(`SELECT id, deleted, version, gross, net, data FROM payroll_stubs WHERE id = ?1`).bind(r.stub_id).first(); r.stubNow = s ? { id: s.id, deleted: s.deleted, version: s.version, gross: s.gross, net: s.net, same: !!(r.after && s.data === JSON.stringify(r.after)) } : null; }
    if (r.run_id) { const x = await env.DB.prepare(`SELECT id, deleted, pay_date FROM payroll_runs WHERE id = ?1`).bind(r.run_id).first(); r.runNow = x || null; }
    return json({ ok: true, row: r });
  }
  if (route === "businesses") {
    const r = await env.DB.prepare(`SELECT b.id, b.name, b.owner_email, b.province, b.created, b.updated,
        (SELECT COUNT(*) FROM payroll_people p WHERE p.biz_id = b.id) AS employees,
        (SELECT COUNT(*) FROM payroll_runs r WHERE r.biz_id = b.id AND r.deleted IS NULL) AS runs,
        (SELECT COUNT(*) FROM payroll_stubs s WHERE s.biz_id = b.id AND s.deleted IS NULL) AS stubs,
        (SELECT COUNT(*) FROM payroll_stubs s WHERE s.biz_id = b.id AND s.revised IS NOT NULL) AS edited,
        (SELECT COUNT(*) FROM payroll_stubs s WHERE s.biz_id = b.id AND s.deleted IS NOT NULL) AS deleted_stubs,
        (SELECT MAX(r.pay_date) FROM payroll_runs r WHERE r.biz_id = b.id AND r.deleted IS NULL) AS last_pay
      FROM payroll_biz b WHERE b.deleted IS NULL ORDER BY b.updated DESC LIMIT 2000`).all();
    return json({ ok: true, rows: r.results.filter((x) => !HB.has(x.id)) });
  }
  if (route === "sheets") {
    // For admin downloads: one pay stub (any state) or every pay stub of a pay run (live ones; a deleted run gives those deleted with it)
    const sid = url.searchParams.get("stub"), rId = url.searchParams.get("run");
    let run, stubs;
    if (sid) {
      const s = await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE id = ?1`).bind(sid).first(); if (!s) return bad("Pay stub not found.", 404);
      run = await env.DB.prepare(`SELECT * FROM payroll_runs WHERE id = ?1`).bind(s.run_id).first(); stubs = [s];
    } else {
      run = await env.DB.prepare(`SELECT * FROM payroll_runs WHERE id = ?1`).bind(rId || "").first(); if (!run) return bad("Pay run not found.", 404);
      stubs = (await env.DB.prepare(run.deleted ? `SELECT * FROM payroll_stubs WHERE run_id = ?1 AND deleted = ?2 ORDER BY emp_name` : `SELECT * FROM payroll_stubs WHERE run_id = ?1 AND deleted IS NULL ORDER BY emp_name`)
        .bind(run.id, ...(run.deleted ? [run.deleted] : [])).all()).results;
    }
    if (!run || HB.has(run.biz_id)) return bad("Pay run not found.", 404);
    const b = await bizRow(env, run.biz_id), bd = b ? parse(b.data, {}) : {}, rd = parse(run.data, {});
    const emps = {}, ids = [...new Set(stubs.map((s) => s.emp_id))];
    for (const e of bd.employees || []) if (e && ids.includes(e.id)) emps[e.id] = { opening: e.ytd || null, openingYear: e.ytdYear || null };
    const all = [];
    for (const id of ids) (await env.DB.prepare(`SELECT s.id, s.emp_id, s.pay_date, s.data FROM payroll_stubs s JOIN payroll_runs r ON r.id = s.run_id
      WHERE s.biz_id = ?1 AND s.emp_id = ?2 AND s.deleted IS NULL AND r.deleted IS NULL`).bind(run.biz_id, id).all()).results
      .forEach((x) => { const d = parse(x.data, {}); all.push({ id: x.id, empId: x.emp_id, payDate: x.pay_date, res: d.res || {}, input: d.input || {} }); });
    return json({ ok: true, biz: b ? { id: b.id, name: b.name } : null,
      run: { id: run.id, payDate: run.pay_date, start: run.start, end: run.end, freq: run.freq, employer: rd.employer || bd.employer || {}, deleted: run.deleted },
      employees: emps, all,
      stubs: stubs.map((s) => { const d = parse(s.data, {}); return { id: s.id, empId: s.emp_id, payDate: s.pay_date, emp: d.emp || {}, input: d.input || {}, res: d.res || {}, revised: s.revised, deleted: s.deleted }; }) });
  }
  if (route === "stub") {
    const s = await env.DB.prepare(`SELECT * FROM payroll_stubs WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!s || HB.has(s.biz_id)) return bad("Not found.", 404);
    s.data = parse(s.data);
    const run = await env.DB.prepare(`SELECT id, pay_date, start, end, freq, data, deleted FROM payroll_runs WHERE id = ?1`).bind(s.run_id).first();
    if (run) run.data = parse(run.data, {});
    const b = await bizRow(env, s.biz_id), bd = b ? parse(b.data, {}) : {};
    const empNow = (bd.employees || []).find((e) => e && e.id === s.emp_id) || null;
    const others = (await env.DB.prepare(`SELECT s.id, s.pay_date, s.data FROM payroll_stubs s JOIN payroll_runs r ON r.id = s.run_id
      WHERE s.biz_id = ?1 AND s.emp_id = ?2 AND s.id <> ?3 AND s.deleted IS NULL AND r.deleted IS NULL`).bind(s.biz_id, s.emp_id, s.id).all()).results
      .map((x) => { const d = parse(x.data, {}); return { id: x.id, payDate: x.pay_date, res: d.res || {}, input: d.input || {} }; });
    const biz = b ? { id: b.id, name: b.name, province: bd.province || b.province || "AB", eiFactor: (bd.settings && bd.settings.eiFactor) || 1.4, opening: empNow ? empNow.ytd || null : null, openingYear: empNow ? empNow.ytdYear || null : null } : null;
    const history = (await env.DB.prepare(`SELECT id, t, action, reason, actor_email, ip, summary FROM payroll_log WHERE stub_id = ?1 ORDER BY t`).bind(s.id).all()).results;
    return json({ ok: true, stub: s, run, biz, others, history });
  }
  return bad("Not found.", 404);
}
