/* WorkerPool Payroll: employer portal. Signed in with a WorkerPool account; the business, employees and pay runs are
   kept on the server (/api/payroll/app/*, or /api/payroll/firm/* for a partner firm opened with ?firm=1). Calculations: /tools/payroll/engine.js. Pay stub sheet: /tools/payroll/stub.js.
   Every saved pay stub can be changed or deleted with a reason; the server records each change for the admin's Payroll log. */
(function () {
  "use strict";
  const E = window.WP_PAYROLL, U = window.WP_PAY_UI;
  const { esc, money, num, fmtDate, fmtTime, api } = U;
  const $ = (id) => document.getElementById(id);
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const addDays = (s, k) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
  const year = U.year;
  const LOCAL_KEY = "wp_payroll_v1"; // the earlier browser-only version of the payroll page
  // ?firm=1: opened from the partner portal; the firm's own businesses, signed in with the partner account
  const FIRM = new URLSearchParams(location.search).has("firm");
  const BASE = FIRM ? "/api/payroll/firm/" : "/api/payroll/app/";
  const LAST_BIZ = FIRM ? "wp_payroll_biz_firm" : "wp_payroll_biz";

  const blank = () => ({ v: 2, province: "AB", employer: {}, settings: { freq: "biweekly", remitter: "regular", eiFactor: "" }, employees: [], current: { start: "", end: "", payDate: "", inputs: {} } });
  let S = blank(), RUNS = [], BIZ = null, BIZES = [], USER = null, updated = null;

  /* ---------- saving to the account ---------- */
  let saveT = null, saving = false, again = false, conflict = false;
  function setState(t, bad) { const el = $("saveState"); el.textContent = t; el.style.color = bad ? "var(--bad)" : ""; }
  function save() { if (conflict) return; setState("Saving…"); clearTimeout(saveT); saveT = setTimeout(flush, 700); }
  async function flush() {
    if (!BIZ || conflict) return;
    if (saving) { again = true; return; }
    saving = true;
    try {
      const j = await api(BASE + "biz-save", { id: BIZ, data: S, base: updated });
      updated = j.updated; setState("Saved");
      const b = BIZES.find((x) => x.id === BIZ); const nm = S.employer.opName || S.employer.name; if (b && nm && b.name !== nm) { b.name = nm; drawBizSel(); }
    } catch (e) {
      if (e.data && e.data.conflict) { conflict = true; setState("Changed elsewhere", true); if (confirm(e.message + "\n\nReload now?")) location.reload(); }
      else setState("Not saved: " + e.message, true);
    } finally { saving = false; if (again) { again = false; flush(); } }
  }
  window.addEventListener("beforeunload", (e) => { if (saveT && $("saveState").textContent === "Saving…") { flush(); e.preventDefault(); e.returnValue = ""; } });
  function getPath(p) { return p.split(".").reduce((o, k) => (o ? o[k] : undefined), S); }
  function setPath(p, v) { const ks = p.split("."); let o = S; ks.slice(0, -1).forEach((k) => { o[k] = o[k] || {}; o = o[k]; }); o[ks[ks.length - 1]] = v; }

  /* ---------- tabs ---------- */
  let tab = "biz";
  function show(t) {
    tab = t;
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
    document.querySelectorAll(".tabpanel").forEach((p) => (p.hidden = p.id !== "tab-" + t));
    if (t === "run") renderRun();
    if (t === "runs") renderRuns();
    if (t === "pd7a") renderPd7a();
    if (t === "emp") renderEmps();
    history.replaceState(null, "", "#" + t);
  }
  document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));
  document.addEventListener("click", (e) => { const g = e.target.closest("[data-go]"); if (g) { show(g.dataset.go); window.scrollTo({ top: 0, behavior: "smooth" }); } });

  /* ---------- 1. business ---------- */
  $("prov").innerHTML = E.PROVINCES.map(([c, n]) => `<option value="${c}"${E.PROV[c] && E.PROV[c].enabled ? "" : " disabled"}>${n}${E.PROV[c] && E.PROV[c].enabled ? "" : " (coming soon)"}</option>`).join("");
  $("prov").addEventListener("change", () => { S.province = $("prov").value; save(); });
  $("freq").innerHTML = Object.keys(E.FREQ).map((k) => `<option value="${k}">${E.FREQ_LABEL[k]}</option>`).join("");
  document.querySelectorAll("[data-k]").forEach((el) => {
    const on = () => { setPath(el.dataset.k, el.value); save(); };
    el.addEventListener("input", on); el.addEventListener("change", on);
  });
  $("bizBN").addEventListener("blur", () => { const m = $("bizBN").value.toUpperCase().replace(/[^0-9A-Z]/g, ""); const x = m.match(/^(\d{9})(RP)(\d{4})$/); if (x) { $("bizBN").value = `${x[1]} ${x[2]} ${x[3]}`; setPath("employer.bn", $("bizBN").value); save(); } });
  $("freq").addEventListener("change", () => { S.current.end = S.current.start ? endFor(S.current.start) : ""; save(); });
  function fillBiz() {
    $("prov").value = S.province || "AB";
    document.querySelectorAll("[data-k]").forEach((el) => { const v = getPath(el.dataset.k); el.value = v == null ? "" : v; });
    $("freq").value = S.settings.freq || "biweekly"; $("remitter").value = S.settings.remitter || "regular";
  }

  /* ---------- 2. employees ---------- */
  const EMP_DEFAULT = () => ({ id: uid(), first: "", last: "", email: "", title: "", address: "", sinLast3: "", empNo: "", hireDate: "",
    payType: "hourly", rate: "", salary: "", stdHours: "", otMult: 1.5, vacPct: 4, vacMode: "paid", tdFed: "", tdProv: "",
    cppExempt: false, eiExempt: false, rrsp: "", union: "", extraTax: "", afterTax: "", afterTaxLabel: "", ytdYear: 2026, ytd: {}, active: true });
  const empName = (e) => [e.first, e.last].filter(Boolean).join(" ") || "New employee";
  function fld(e, k, label, attrs = "", sub = "") { const v = e[k] == null ? "" : e[k]; return `<div class="f"><label>${label}</label><input data-e="${k}" value="${esc(v)}" ${attrs}>${sub ? `<span class="sub">${sub}</span>` : ""}</div>`; }
  function ytdFld(e, k, label) { const v = (e.ytd || {})[k]; return `<div class="f"><label>${label}</label><input data-y="${k}" type="number" step="0.01" min="0" value="${v == null ? "" : esc(v)}"></div>`; }
  function empCard(e, open) {
    const isSal = e.payType === "salary";
    return `<details class="emp" data-id="${e.id}"${open ? " open" : ""}>
      <summary><span class="pill">${isSal ? "Salary" : "Hourly"}</span><b>${esc(empName(e))}</b><span class="sub">${esc(e.email || "No email: can't use the employee portal")}</span>${e.active ? "" : '<span class="pill">Inactive</span>'}</summary>
      <div class="body">
        <h3>Employee</h3>
        <div class="grid">
          ${fld(e, "first", "First name")}${fld(e, "last", "Last name")}${fld(e, "email", "Email <small>(to see pay stubs in the employee portal)</small>", 'type="email" autocomplete="off"')}
          ${fld(e, "title", "Job title")}${fld(e, "empNo", "Employee number <small>(optional)</small>")}${fld(e, "sinLast3", "SIN, last 3 digits <small>(shown masked)</small>", 'inputmode="numeric" maxlength="3" pattern="[0-9]*"')}
          ${fld(e, "hireDate", "Start date", 'type="date"')}
          <div class="f" style="grid-column:span 2"><label>Home address <small>(optional)</small></label><input data-e="address" value="${esc(e.address)}"></div>
        </div>
        <h3>Pay</h3>
        <div class="grid four">
          <div class="f"><label>Pay type</label><select data-e="payType"><option value="hourly"${isSal ? "" : " selected"}>Hourly</option><option value="salary"${isSal ? " selected" : ""}>Salary</option></select></div>
          ${isSal ? fld(e, "salary", "Annual salary ($)", 'type="number" step="0.01" min="0"') + fld(e, "stdHours", "Normal hours per pay period", 'type="number" step="0.25" min="0"', "For the overtime rate") : fld(e, "rate", "Hourly rate ($)", 'type="number" step="0.01" min="0"', "Alberta minimum: $15.00")}
          ${fld(e, "otMult", "Overtime rate (× regular)", 'type="number" step="0.05" min="1"')}
        </div>
        <div class="grid four">
          <div class="f"><label>Vacation pay</label><select data-e="vacMode">
            <option value="paid"${e.vacMode === "paid" ? " selected" : ""}>Paid on every pay</option>
            <option value="accrue"${e.vacMode === "accrue" ? " selected" : ""}>Accrue (pay when vacation is taken)</option>
            <option value="none"${e.vacMode === "none" ? " selected" : ""}>None (salary continues on vacation)</option></select></div>
          ${fld(e, "vacPct", "Vacation pay %", 'type="number" step="0.01" min="0"', "Alberta: 4%, or 6% after 5 years")}
          ${fld(e, "tdFed", "TD1 federal claim ($)", 'type="number" step="1" min="0" placeholder="Basic: 16,452"')}
          ${fld(e, "tdProv", "TD1AB Alberta claim ($)", 'type="number" step="1" min="0" placeholder="Basic: 22,769"')}
        </div>
        <h3>Deductions</h3>
        <div class="grid four">
          ${fld(e, "rrsp", "RRSP or pension, per pay <small>(before tax)</small>", 'type="number" step="0.01" min="0"')}
          ${fld(e, "union", "Union dues, per pay", 'type="number" step="0.01" min="0"')}
          ${fld(e, "extraTax", "Extra tax asked for on TD1, per pay", 'type="number" step="0.01" min="0"')}
          ${fld(e, "afterTax", "Other deduction, per pay <small>(after tax)</small>", 'type="number" step="0.01" min="0"')}
          ${fld(e, "afterTaxLabel", "Name of other deduction", 'placeholder="e.g. Uniform, advance"')}
        </div>
        <div class="row">
          <label class="check"><input type="checkbox" data-e="cppExempt"${e.cppExempt ? " checked" : ""}> No CPP <span class="sub">(under 18, 70 or older, or CPT30 on file)</span></label>
          <label class="check"><input type="checkbox" data-e="eiExempt"${e.eiExempt ? " checked" : ""}> No EI <span class="sub">(e.g. owns over 40% of the voting shares)</span></label>
          <label class="check"><input type="checkbox" data-e="active"${e.active ? " checked" : ""}> Active (included in pay runs)</label>
        </div>
        <details><summary class="sub" style="cursor:pointer">Already paid in 2026 before using WorkerPool? Enter year-to-date amounts</summary>
          <div class="grid four" style="margin-top:10px">
            ${ytdFld(e, "gross", "Gross pay")}${ytdFld(e, "pensionable", "CPP pensionable earnings")}${ytdFld(e, "cpp", "CPP deducted")}${ytdFld(e, "cpp2", "CPP2 deducted")}
            ${ytdFld(e, "insurable", "EI insurable earnings")}${ytdFld(e, "ei", "EI deducted")}${ytdFld(e, "tax", "Income tax deducted")}${ytdFld(e, "net", "Net pay")}
            ${ytdFld(e, "vacAccrued", "Vacation pay owed (accrued)")}
          </div></details>
        <div class="row end"><button class="btn danger sm" data-del="${e.id}">Remove employee</button></div>
      </div></details>`;
  }
  function renderEmps(openId) {
    const L = $("empList");
    if (!S.employees.length) { L.innerHTML = '<p class="note">No employees yet. Press <b>+ Add employee</b>.</p>'; return; }
    const open = new Set([...L.querySelectorAll("details.emp[open]")].map((d) => d.dataset.id)); if (openId) open.add(openId);
    L.innerHTML = S.employees.map((e) => empCard(e, open.has(e.id))).join("");
  }
  $("addEmp").addEventListener("click", () => { const e = EMP_DEFAULT(); S.employees.push(e); save(); renderEmps(e.id); const c = document.querySelector(`details[data-id="${e.id}"] input`); if (c) c.focus(); });
  $("empList").addEventListener("input", onEmpEdit);
  $("empList").addEventListener("change", onEmpEdit);
  function onEmpEdit(ev) {
    const card = ev.target.closest("details.emp"); if (!card) return;
    const e = S.employees.find((x) => x.id === card.dataset.id); if (!e) return;
    const t = ev.target;
    if (t.dataset.e) {
      e[t.dataset.e] = t.type === "checkbox" ? t.checked : t.dataset.e === "email" ? t.value.trim() : t.value;
      if (t.dataset.e === "payType" && ev.type === "change") { if (t.value === "salary" && e.vacMode === "paid") e.vacMode = "none"; save(); renderEmps(); return; }
      if (["first", "last"].includes(t.dataset.e)) { const s = card.querySelector("summary b"); if (s) s.textContent = empName(e); }
      if (t.dataset.e === "email") { const s = card.querySelector("summary .sub"); if (s) s.textContent = e.email || "No email: can't use the employee portal"; }
    } else if (t.dataset.y) { e.ytd = e.ytd || {}; e.ytd[t.dataset.y] = t.value; e.ytdYear = 2026; }
    save();
  }
  $("empList").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-del]"); if (!b) return;
    const e = S.employees.find((x) => x.id === b.dataset.del);
    if (!confirm(`Remove ${empName(e)}? Their saved pay stubs stay in Payroll history, but they'll no longer see them in the employee portal.`)) return;
    S.employees = S.employees.filter((x) => x.id !== b.dataset.del); delete S.current.inputs[b.dataset.del]; save(); renderEmps();
  });

  /* ---------- 3. run ---------- */
  function stubsOf(empId) { const out = []; RUNS.forEach((r) => r.items.forEach((it) => { if (it.empId === empId) out.push({ id: it.stubId, payDate: r.payDate, res: it.res, input: it.input }); })); return out; }
  function ytdBefore(emp, payDate, excludeStubId) {
    // the run being edited may share the pay date: only earlier pay dates count, as on the pay stub itself
    return U.ytdBefore(stubsOf(emp.id), payDate, emp.ytd, emp.ytdYear, excludeStubId);
  }
  function inputsFor(id) { return (S.current.inputs[id] = S.current.inputs[id] || { regHours: "", otHours: "", statHours: "", vacTakenPay: "", bonus: "", otherTaxable: "", afterTax: "", include: true }); }
  function opts(freq) { return { province: S.province || "AB", freq: freq || S.settings.freq || "biweekly", employerEiFactor: num(S.settings.eiFactor) || 1.4 }; }
  function compute() {
    const pd = S.current.payDate || todayISO();
    const items = [];
    S.employees.filter((e) => e.active).forEach((e) => {
      const inp = inputsFor(e.id); if (!inp.include) return;
      const ytd = ytdBefore(e, pd);
      items.push({ empId: e.id, emp: e, input: Object.assign({}, inp), res: E.calcPay(e, inp, ytd, opts()), ytdBefore: ytd });
    });
    return items;
  }
  function totals(items) {
    const t = { gross: 0, net: 0, cpp: 0, cpp2: 0, ei: 0, tax: 0, erCpp: 0, erCpp2: 0, erEi: 0, remit: 0, other: 0, n: items.length };
    items.forEach(({ res: r }) => { const er = r.employer || {}; t.gross += num(r.gross); t.net += num(r.net); t.cpp += num(r.cpp); t.cpp2 += num(r.cpp2); t.ei += num(r.ei); t.tax += num(r.tax); t.erCpp += num(er.cpp); t.erCpp2 += num(er.cpp2); t.erEi += num(er.ei); t.remit += num(r.remit); t.other += num(r.rrsp) + num(r.union) + num(r.afterTax); });
    Object.keys(t).forEach((k) => (t[k] = E.R2(t[k])));
    return t;
  }
  function periodLen() { return { weekly: 7, biweekly: 14 }[S.settings.freq] || 0; }
  function defaultPeriod() {
    if (S.current.start && S.current.end && S.current.payDate) return;
    const last = RUNS.slice().sort((a, b) => (a.end < b.end ? 1 : -1))[0];
    const start = S.current.start || (last ? addDays(last.end, 1) : todayISO());
    S.current.start = start;
    if (!S.current.end) S.current.end = endFor(start);
    if (!S.current.payDate) S.current.payDate = S.current.end;
  }
  function endFor(start) {
    const n = periodLen(); if (n) return addDays(start, n - 1);
    const d = new Date(start + "T00:00:00Z"); const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
    if (S.settings.freq === "semimonthly") return day <= 15 ? new Date(Date.UTC(y, m, 15)).toISOString().slice(0, 10) : new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
    return addDays(new Date(Date.UTC(y, m + 1, day)).toISOString().slice(0, 10), -1);
  }
  ["pStart", "pEnd", "pDate"].forEach((id) => $(id).addEventListener("change", () => {
    const k = { pStart: "start", pEnd: "end", pDate: "payDate" }[id]; S.current[k] = $(id).value;
    if (id === "pStart" && $(id).value) { S.current.end = endFor($(id).value); $("pEnd").value = S.current.end; }
    save(); renderResults(); periodNote();
  }));
  function periodNote() {
    const pd = S.current.payDate;
    $("periodNote").textContent = pd ? `Pay frequency: ${E.FREQ_LABEL[S.settings.freq || "biweekly"]}. Deductions belong to the year of the pay date (${year(pd)}).` : "";
    $("yearWarn").innerHTML = pd && year(pd) !== 2026 ? `<p class="warn">This page uses 2026 rates. For pay dates in ${year(pd)}, CRA's ${year(pd)} rates apply (CPP, EI and tax brackets change every January), so these figures are estimates until the ${year(pd)} rates are added.</p>` : "";
  }
  function renderRun() {
    defaultPeriod(); $("pStart").value = S.current.start; $("pEnd").value = S.current.end; $("pDate").value = S.current.payDate; periodNote();
    const act = S.employees.filter((e) => e.active);
    if (!act.length) { $("runTable").innerHTML = '<tbody><tr><td>Add an employee first (step 2).</td></tr></tbody>'; renderResults(); return; }
    const cell = (id, k, v) => `<td><input data-r="${k}" data-id="${id}" type="number" step="0.01" min="0" value="${esc(v)}" aria-label="${k}"></td>`;
    $("runTable").innerHTML = `<thead><tr><th>Employee</th><th>Pay</th><th>Regular hours</th><th>Overtime hours</th><th>Holiday pay hours</th><th>Vacation pay taken ($)</th><th>Bonus ($)</th><th>Other taxable ($)</th><th>One-time deduction ($)</th></tr></thead><tbody>${act.map((e) => {
      const i = inputsFor(e.id);
      return `<tr><td><label class="check"><input type="checkbox" data-r="include" data-id="${e.id}"${i.include ? " checked" : ""}> ${esc(empName(e))}</label></td><td>${e.payType === "salary" ? money(num(e.salary) / E.FREQ[S.settings.freq || "biweekly"]) : money(num(e.rate)) + "/h"}</td>${cell(e.id, "regHours", i.regHours)}${cell(e.id, "otHours", i.otHours)}${cell(e.id, "statHours", i.statHours)}${cell(e.id, "vacTakenPay", i.vacTakenPay)}${cell(e.id, "bonus", i.bonus)}${cell(e.id, "otherTaxable", i.otherTaxable)}${cell(e.id, "afterTax", i.afterTax)}</tr>`;
    }).join("")}</tbody>`;
    renderResults();
  }
  $("runTable").addEventListener("input", (ev) => { const t = ev.target; if (!t.dataset.r) return; const i = inputsFor(t.dataset.id); i[t.dataset.r] = t.type === "checkbox" ? t.checked : t.value; save(); renderResults(); });
  function renderResults() {
    const items = compute(); const t = totals(items);
    $("runKpis").innerHTML = `<div class="kpi"><span>Gross pay</span><b>${money(t.gross)}</b></div><div class="kpi"><span>Net pay to employees</span><b>${money(t.net)}</b></div><div class="kpi"><span>Employer's share</span><b>${money(t.erCpp + t.erCpp2 + t.erEi)}</b></div><div class="kpi main"><span>Remit to CRA</span><b>${money(t.remit)}</b></div>`;
    $("resTable").innerHTML = items.length ? `<thead><tr><th>Employee</th><th>Gross</th><th>CPP</th><th>CPP2</th><th>EI</th><th>Income tax</th><th>Other</th><th>Net pay</th><th>Employer CPP+CPP2</th><th>Employer EI</th><th>Remit</th></tr></thead><tbody>${items.map(({ emp, res: r }) => `<tr><td>${esc(empName(emp))}</td><td>${money(r.gross)}</td><td>${money(r.cpp)}</td><td>${money(r.cpp2)}</td><td>${money(r.ei)}</td><td>${money(r.tax)}</td><td>${money(r.rrsp + r.union + r.afterTax)}</td><td><b>${money(r.net)}</b></td><td>${money(r.employer.cpp + r.employer.cpp2)}</td><td>${money(r.employer.ei)}</td><td>${money(r.remit)}</td></tr>`).join("")}</tbody><tfoot><tr><td>Total</td><td>${money(t.gross)}</td><td>${money(t.cpp)}</td><td>${money(t.cpp2)}</td><td>${money(t.ei)}</td><td>${money(t.tax)}</td><td>${money(t.other)}</td><td>${money(t.net)}</td><td>${money(t.erCpp + t.erCpp2)}</td><td>${money(t.erEi)}</td><td>${money(t.remit)}</td></tr></tfoot>` : '<tbody><tr><td>No employees in this pay run.</td></tr></tbody>';
    const w = []; items.forEach(({ emp, res }) => res.warnings.forEach((x) => w.push(`${esc(empName(emp))}: ${esc(x)}`)));
    if (!S.employer.name) w.push("Add the business name in step 1, so it shows on pay stubs and the PD7A.");
    const noEmail = items.filter((i) => !i.emp.email).map((i) => esc(empName(i.emp)));
    if (noEmail.length) w.push(`No email for ${noEmail.join(", ")}: they can't see their pay stubs in the employee portal until you add one in step 2.`);
    $("runWarn").innerHTML = w.map((x) => `<p class="warn">${x}</p>`).join("");
    if ($("preview").innerHTML) drawPreview(items);
    return items;
  }
  const runView = () => ({ payDate: S.current.payDate || todayISO(), start: S.current.start, end: S.current.end, freq: S.settings.freq || "biweekly", employer: S.employer });
  function drawPreview(items) {
    $("preview").innerHTML = items.length ? `<div class="row"><h3 style="flex:1">Preview (not saved yet)</h3><button class="btn ghost sm" id="hidePrev">Hide preview</button></div>` + items.map((it) => U.stubHTML(runView(), it)).join("") : "";
    const h = $("hidePrev"); if (h) h.onclick = () => ($("preview").innerHTML = "");
  }
  $("previewBtn").addEventListener("click", () => { drawPreview(compute()); $("preview").scrollIntoView({ behavior: "smooth" }); });
  $("saveRun").addEventListener("click", () => saveRun());
  async function saveRun(replaceRunId) {
    const items = compute(); if (!items.length) { alert("There's no one in this pay run."); return; }
    if (!S.current.payDate || !S.current.start || !S.current.end) { alert("Enter the period start, end and pay date."); return; }
    const run = { payDate: S.current.payDate, start: S.current.start, end: S.current.end, freq: S.settings.freq || "biweekly", province: S.province || "AB", employer: Object.assign({}, S.employer) };
    const btn = $("saveRun"); btn.disabled = true; btn.textContent = "Saving…";
    try {
      const j = await api(BASE + "run-save", { bizId: BIZ, run, notify: $("notify").checked, replaceRunId: replaceRunId || null,
        items: items.map((it) => ({ empId: it.empId, emp: Object.assign({}, it.emp), input: it.input, res: it.res })) });
      RUNS = j.runs;
      const end = run.end;
      S.current = { start: addDays(end, 1), end: "", payDate: "", inputs: {} };
      S.current.end = endFor(S.current.start);
      S.current.payDate = addDays(run.payDate, Math.round((new Date(S.current.end) - new Date(end)) / 86400000));
      save(); await flush();
      $("preview").innerHTML = "";
      alert(`Saved the pay run for ${fmtDate(run.payDate)}.${$("notify").checked ? ` ${j.notified} employee${j.notified === 1 ? " was" : "s were"} emailed that their pay stub is ready.` : ""} The next period is ready to fill in.`);
      openRun = j.runId; show("runs");
    } catch (e) {
      if (e.data && e.data.duplicate) { if (confirm(e.message + "\n\nReplace the saved pay run? The old one is kept in the change log.")) return saveRun(e.data.duplicate); }
      else alert(e.message);
    } finally { btn.disabled = false; btn.textContent = "Save this pay run"; }
  }

  /* ---------- 4. pay runs & stubs ---------- */
  let openRun = null;
  function findStub(id) { for (const r of RUNS) for (const it of r.items) if (it.stubId === id) return { run: r, it }; return null; }
  function withYtd(run, it) {
    const emp = S.employees.find((e) => e.id === it.empId) || it.emp;
    return Object.assign({}, it, { ytdBefore: U.ytdBefore(stubsOf(it.empId), run.payDate, emp.ytd, emp.ytdYear, it.stubId) });
  }
  function renderRuns() {
    const years = [...new Set(RUNS.map((r) => year(r.payDate)))].sort().reverse();
    const ys = $("runsYear"), es = $("runsEmp"); const yv = ys.value, ev = es.value;
    ys.innerHTML = `<option value="">All years</option>` + years.map((y) => `<option value="${y}">${y}</option>`).join("");
    if (yv && years.includes(+yv)) ys.value = yv; else if (years.length) ys.value = String(years[0]);
    const people = new Map(); RUNS.forEach((r) => r.items.forEach((it) => people.set(it.empId, U.empName(it.emp))));
    es.innerHTML = `<option value="">All employees</option>` + [...people].sort((a, b) => a[1].localeCompare(b[1])).map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join("");
    if (people.has(ev)) es.value = ev;
    const fy = ys.value, fe = es.value;
    const runs = RUNS.filter((r) => !fy || String(year(r.payDate)) === fy).filter((r) => !fe || r.items.some((i) => i.empId === fe)).slice().reverse();
    if (!runs.length) { $("runsList").innerHTML = '<p class="note">No saved pay runs yet. Run payroll in step 3 and press <b>Save this pay run</b>.</p>'; return; }
    $("runsList").innerHTML = runs.map((r) => {
      const t = totals(r.items); const items = fe ? r.items.filter((i) => i.empId === fe) : r.items;
      const edited = r.items.filter((i) => i.revised).length;
      return `<details class="run" data-run="${r.id}"${openRun === r.id ? " open" : ""}>
        <summary><b>Pay date ${esc(fmtDate(r.payDate))}</b><span class="sub">${esc(fmtDate(r.start))} – ${esc(fmtDate(r.end))}</span><span class="pill">${t.n} pay stub${t.n === 1 ? "" : "s"}</span>${edited ? `<span class="badge">${edited} revised</span>` : ""}<span>Gross ${money(t.gross)}</span><span>Net ${money(t.net)}</span><b style="flex:none">Remit ${money(t.remit)}</b></summary>
        <div class="body">
          <div class="tw"><table><thead><tr><th>Employee</th><th>Gross</th><th>CPP+CPP2</th><th>EI</th><th>Income tax</th><th>Other</th><th>Net pay</th><th></th></tr></thead><tbody>
          ${items.map((it) => { const x = it.res; return `<tr class="stubrow"><td>${esc(U.empName(it.emp))}${it.revised ? `<span class="badge">Revised</span>` : ""}</td><td>${money(x.gross)}</td><td>${money(num(x.cpp) + num(x.cpp2))}</td><td>${money(x.ei)}</td><td>${money(x.tax)}</td><td>${money(num(x.rrsp) + num(x.union) + num(x.afterTax))}</td><td><b>${money(x.net)}</b></td>
            <td><button class="btn ghost sm" data-view="${it.stubId}">View</button> <button class="btn ghost sm" data-edit="${it.stubId}">Edit</button> <button class="btn ghost sm" data-hist="${it.stubId}">History</button> <button class="btn danger sm" data-rmstub="${it.stubId}">Delete</button></td></tr>`; }).join("")}
          </tbody></table></div>
          <div class="row end"><button class="btn sm" data-editrun="${r.id}">Edit pay run</button><button class="btn ghost sm" data-print="${r.id}">Print or save all pay stubs</button><button class="btn danger sm" data-rmrun="${r.id}">Delete this pay run</button></div>
          <div class="stubs" data-show="${r.id}"></div>
        </div></details>`;
    }).join("");
  }
  $("runsYear").addEventListener("change", renderRuns);
  $("runsEmp").addEventListener("change", renderRuns);
  $("runsList").addEventListener("toggle", (ev) => { const d = ev.target; if (d.matches && d.matches("details.run") && d.open) openRun = d.dataset.run; }, true);
  $("runsList").addEventListener("click", async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.dataset.view) { const f = findStub(b.dataset.view); const box = b.closest(".body").querySelector("[data-show]");
      box.innerHTML = `<div class="row noprint"><span style="flex:1"></span><button class="btn ghost sm" data-printone="${f.it.stubId}">Print or save this pay stub</button><button class="btn ghost sm" data-close>Close</button></div>` + U.stubHTML(f.run, withYtd(f.run, f.it)); box.scrollIntoView({ behavior: "smooth", block: "nearest" }); return; }
    if (b.hasAttribute("data-close")) { b.closest("[data-show]").innerHTML = ""; return; }
    if (b.dataset.printone) { const f = findStub(b.dataset.printone); U.printSheets(U.stubHTML(f.run, withYtd(f.run, f.it))); return; }
    if (b.dataset.print) { const r = RUNS.find((x) => x.id === b.dataset.print); U.printSheets(r.items.map((it) => U.stubHTML(r, withYtd(r, it))).join("")); return; }
    if (b.dataset.editrun) return editRun(b.dataset.editrun);
    if (b.dataset.edit) return editStub(b.dataset.edit);
    if (b.dataset.hist) return stubHistory(b.dataset.hist);
    if (b.dataset.rmstub) {
      const f = findStub(b.dataset.rmstub);
      const reason = prompt(`Delete the pay stub of ${U.empName(f.it.emp)} for ${fmtDate(f.run.payDate)}?\n\nIt disappears from the employee portal, the remittance and the PD7A. The deletion and the pay stub as it was are kept in the change log.\n\nReason for deleting:`);
      if (reason == null) return; if (reason.trim().length < 3) { alert("Enter a reason (at least 3 characters)."); return; }
      try { RUNS = (await api(BASE + "stub-delete", { id: f.it.stubId, reason })).runs; renderRuns(); } catch (e) { alert(e.message); }
      return;
    }
    if (b.dataset.rmrun) {
      const r = RUNS.find((x) => x.id === b.dataset.rmrun);
      const reason = prompt(`Delete the whole pay run of ${fmtDate(r.payDate)} (${r.items.length} pay stub${r.items.length === 1 ? "" : "s"})?\n\nThe pay stubs disappear from the employee portal, the remittance and the PD7A. Everything is kept in the change log.\n\nReason for deleting:`);
      if (reason == null) return; if (reason.trim().length < 3) { alert("Enter a reason (at least 3 characters)."); return; }
      try { RUNS = (await api(BASE + "run-delete", { id: r.id, reason })).runs; renderRuns(); } catch (e) { alert(e.message); }
    }
  });

  /* Edit a saved pay stub: change the inputs and recalculate, or correct an amount by hand. A reason is required. */
  const OVR = [["cpp", "CPP"], ["cpp2", "CPP2"], ["ei", "EI"], ["fedTax", "Federal income tax"], ["provTax", "Alberta income tax"], ["afterTax", "Other deduction (after tax)"]];
  function applyOverrides(res, ov, eiFactor) {
    const r = JSON.parse(JSON.stringify(res));
    OVR.forEach(([k]) => { if (ov[k] !== "" && ov[k] != null && isFinite(+ov[k])) r[k] = E.R2(+ov[k]); });
    r.tax = E.R2(num(r.fedTax) + num(r.provTax) + num(r.extraTax));
    r.totalDed = E.R2(num(r.cpp) + num(r.cpp2) + num(r.ei) + r.tax + num(r.rrsp) + num(r.union) + num(r.afterTax));
    r.net = E.R2(num(r.gross) - r.totalDed);
    r.employer = { cpp: num(r.cpp), cpp2: num(r.cpp2), ei: E.R2(num(r.ei) * eiFactor) }; r.employer.total = E.R2(r.employer.cpp + r.employer.cpp2 + r.employer.ei);
    r.remit = E.R2(num(r.cpp) + num(r.cpp2) + num(r.ei) + r.tax + r.employer.total);
    return r;
  }
  function editStub(id) {
    const f = findStub(id); if (!f) return;
    const run = f.run, it = f.it;
    const emp = JSON.parse(JSON.stringify(it.emp)); const inp = Object.assign({ regHours: "", otHours: "", statHours: "", vacTakenPay: "", bonus: "", otherTaxable: "", afterTax: "" }, it.input);
    const ov = {}; const eiF = num(S.settings.eiFactor) || 1.4;
    const m = document.createElement("div"); m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true");
    const isSal = emp.payType === "salary";
    m.innerHTML = `<div class="panel">
      <div class="row"><h2 style="flex:1">Edit pay stub: ${esc(U.empName(emp))}, pay date ${esc(fmtDate(run.payDate))}</h2><button class="btn ghost sm" data-x>Close</button></div>
      <p class="sub">Change the hours or pay and press <b>Recalculate</b>, or correct a single amount by hand. The original and the new amounts are kept in the change log with your reason.</p>
      <h3>Pay on this stub</h3>
      <div class="grid four">
        ${isSal ? `<div class="f"><label>Annual salary ($)</label><input data-p="salary" type="number" step="0.01" value="${esc(emp.salary)}"></div>` : `<div class="f"><label>Hourly rate ($)</label><input data-p="rate" type="number" step="0.01" value="${esc(emp.rate)}"></div>`}
        <div class="f"><label>Regular hours</label><input data-i="regHours" type="number" step="0.01" value="${esc(inp.regHours)}"></div>
        <div class="f"><label>Overtime hours</label><input data-i="otHours" type="number" step="0.01" value="${esc(inp.otHours)}"></div>
        <div class="f"><label>Holiday pay hours</label><input data-i="statHours" type="number" step="0.01" value="${esc(inp.statHours)}"></div>
        <div class="f"><label>Vacation pay taken ($)</label><input data-i="vacTakenPay" type="number" step="0.01" value="${esc(inp.vacTakenPay)}"></div>
        <div class="f"><label>Bonus ($)</label><input data-i="bonus" type="number" step="0.01" value="${esc(inp.bonus)}"></div>
        <div class="f"><label>Other taxable ($)</label><input data-i="otherTaxable" type="number" step="0.01" value="${esc(inp.otherTaxable)}"></div>
        <div class="f"><label>One-time deduction ($)</label><input data-i="afterTax" type="number" step="0.01" value="${esc(inp.afterTax)}"></div>
        <div class="f"><label>Vacation pay %</label><input data-p="vacPct" type="number" step="0.01" value="${esc(emp.vacPct)}"></div>
        <div class="f"><label>TD1 federal claim ($)</label><input data-p="tdFed" type="number" step="1" value="${esc(emp.tdFed)}" placeholder="Basic"></div>
        <div class="f"><label>TD1AB claim ($)</label><input data-p="tdProv" type="number" step="1" value="${esc(emp.tdProv)}" placeholder="Basic"></div>
      </div>
      <div class="row"><button class="btn ghost sm" data-recalc>Recalculate</button><span class="sub">Recalculating replaces any amounts corrected by hand below.</span></div>
      <h3>Correct an amount by hand <small class="sub">(optional; leave empty to keep the calculated amount)</small></h3>
      <div class="grid four">${OVR.map(([k, l]) => `<div class="f"><label>${l}</label><input data-o="${k}" type="number" step="0.01" placeholder=""></div>`).join("")}</div>
      <div id="edPrev"></div>
      <div class="f"><label for="edReason">Reason for the change <small>(required, kept in the change log)</small></label><input id="edReason" maxlength="500" placeholder="e.g. Hours corrected from timesheet"></div>
      <div class="err" id="edErr"></div>
      <div class="row end"><button class="btn ghost" data-x>Cancel</button><button class="btn" data-save>Save changes</button></div>
    </div>`;
    document.body.appendChild(m);
    let res = JSON.parse(JSON.stringify(it.res));
    const ytd = U.ytdBefore(stubsOf(it.empId), run.payDate, (S.employees.find((e) => e.id === it.empId) || emp).ytd, (S.employees.find((e) => e.id === it.empId) || emp).ytdYear, it.stubId);
    const fill = () => { OVR.forEach(([k]) => { m.querySelector(`[data-o="${k}"]`).placeholder = money(res[k]).replace("$", ""); }); };
    const cur = () => applyOverrides(res, ov, eiF);
    const prev = () => { const r = cur(); m.querySelector("#edPrev").innerHTML = `<div class="kpis"><div class="kpi"><span>Gross</span><b>${money(r.gross)}</b><small class="sub">was ${money(it.res.gross)}</small></div><div class="kpi"><span>Deductions</span><b>${money(r.totalDed)}</b><small class="sub">was ${money(it.res.totalDed)}</small></div><div class="kpi main"><span>Net pay</span><b>${money(r.net)}</b><small class="sub">was ${money(it.res.net)}</small></div><div class="kpi"><span>Remittance</span><b>${money(r.remit)}</b><small class="sub">was ${money(it.res.remit)}</small></div></div>`; };
    fill(); prev();
    m.addEventListener("input", (ev) => {
      const t = ev.target;
      if (t.dataset.i) inp[t.dataset.i] = t.value;
      if (t.dataset.p) emp[t.dataset.p] = t.value;
      if (t.dataset.o) { ov[t.dataset.o] = t.value; prev(); }
    });
    const close = () => m.remove();
    m.addEventListener("click", async (ev) => {
      if (ev.target === m || ev.target.closest("[data-x]")) return close();
      if (ev.target.closest("[data-recalc]")) {
        res = E.calcPay(emp, inp, ytd, opts(run.freq));
        OVR.forEach(([k]) => { ov[k] = ""; m.querySelector(`[data-o="${k}"]`).value = ""; }); fill(); prev(); return;
      }
      if (ev.target.closest("[data-save]")) {
        const reason = m.querySelector("#edReason").value.trim(); const err = m.querySelector("#edErr");
        if (reason.length < 3) { err.textContent = "Enter the reason for the change."; m.querySelector("#edReason").focus(); return; }
        const changed = OVR.filter(([k]) => ov[k] !== "" && ov[k] != null).map(([k]) => k);
        const final = cur();
        try {
          const j = await api(BASE + "stub-edit", { id: it.stubId, version: it.version, reason, data: { emp, input: inp, res: final, overrides: changed.length ? Object.fromEntries(changed.map((k) => [k, final[k]])) : null } });
          RUNS = j.runs; close(); openRun = run.id; renderRuns();
        } catch (e) { err.textContent = e.message; }
      }
    });
    document.addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", k); } });
    const first = m.querySelector("[data-i]"); if (first) first.focus();
  }
  /* Edit a whole saved pay run: dates, every employee's hours and pay, add employees left out. Recalculates each line. */
  function editRun(runId) {
    const run = RUNS.find((r) => r.id === runId); if (!run) return;
    const dates = { payDate: run.payDate, start: run.start, end: run.end };
    // one line per pay stub, using the employee's pay details as they were on that stub
    const lines = run.items.map((it) => ({ stubId: it.stubId, empId: it.empId, emp: JSON.parse(JSON.stringify(it.emp)), input: Object.assign({ regHours: "", otHours: "", statHours: "", vacTakenPay: "", bonus: "", otherTaxable: "", afterTax: "" }, it.input), orig: it, touched: false }));
    const cols = [["regHours", "Regular hours"], ["otHours", "Overtime hours"], ["statHours", "Holiday hours"], ["vacTakenPay", "Vacation taken ($)"], ["bonus", "Bonus ($)"], ["otherTaxable", "Other taxable ($)"], ["afterTax", "One-time deduction ($)"]];
    const m = document.createElement("div"); m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true");
    const calcLine = (l) => {
      const base = S.employees.find((e) => e.id === l.empId) || l.emp;
      const ytd = U.ytdBefore(stubsOf(l.empId), dates.payDate, base.ytd, base.ytdYear, l.stubId);
      return E.calcPay(l.emp, l.input, ytd, opts(run.freq));
    };
    const draw = () => {
      const res = lines.map((l) => (l.touched || !l.stubId || dates.payDate !== run.payDate ? calcLine(l) : l.orig.res));
      const notIn = S.employees.filter((e) => e.active && !lines.some((l) => l.empId === e.id));
      const tot = (k) => res.reduce((a, r) => a + num(r[k]), 0);
      m.innerHTML = `<div class="panel" style="width:min(1100px,100%)">
        <div class="row"><h2 style="flex:1">Edit pay run of ${esc(fmtDate(run.payDate))}</h2><button class="btn ghost sm" data-x>Close</button></div>
        <p class="sub">Change the dates or anyone's hours and pay; each changed line is recalculated with CRA's formulas. Lines you don't touch keep their amounts. Employees see changed pay stubs marked "Revised", and every change goes in the change log with your reason. To correct a single amount by hand, use <b>Edit</b> on that line instead.</p>
        <div class="grid">
          <div class="f"><label>Period start</label><input type="date" data-d="start" value="${esc(dates.start)}"></div>
          <div class="f"><label>Period end</label><input type="date" data-d="end" value="${esc(dates.end)}"></div>
          <div class="f"><label>Pay date</label><input type="date" data-d="payDate" value="${esc(dates.payDate)}"></div>
        </div>
        <div class="tw"><table><thead><tr><th>Employee</th><th>Pay</th><th>Gross</th><th>Net pay</th>${cols.map(([, l]) => `<th>${l}</th>`).join("")}</tr></thead><tbody>
        ${lines.map((l, i) => { const r = res[i], was = l.orig ? l.orig.res : null, ch = was && Math.abs(num(was.net) - num(r.net)) >= 0.005;
          return `<tr><td>${esc(U.empName(l.emp))}${l.stubId ? "" : ' <span class="badge">New</span>'}</td><td>${l.emp.payType === "salary" ? money(num(l.emp.salary) / (E.FREQ[run.freq] || 26)) : money(num(l.emp.rate)) + "/h"}</td>
            <td data-g="${i}">${money(r.gross)}</td><td data-n="${i}"><b>${money(r.net)}</b>${ch ? `<div class="sub">was ${money(was.net)}</div>` : ""}</td>
            ${cols.map(([k]) => `<td><input data-l="${i}" data-k="${k}" type="number" step="0.01" min="0" value="${esc(l.input[k])}" aria-label="${k}"></td>`).join("")}</tr>`; }).join("")}
        </tbody><tfoot><tr><td>Total</td><td></td><td data-tg>${money(tot("gross"))}</td><td data-tn>${money(tot("net"))}</td>${cols.map(() => "<td></td>").join("")}</tr></tfoot></table></div>
        ${notIn.length ? `<div class="row"><div class="f" style="min-width:240px"><label>Add an employee left out of this pay run</label><select data-add><option value="">Choose…</option>${notIn.map((e) => `<option value="${esc(e.id)}">${esc(U.empName(e))}</option>`).join("")}</select></div></div>` : ""}
        <div class="kpis" data-k2><div class="kpi"><span>Gross</span><b>${money(tot("gross"))}</b></div><div class="kpi"><span>Net pay</span><b>${money(tot("net"))}</b></div><div class="kpi"><span>Employer's share</span><b>${money(res.reduce((a, r) => a + num((r.employer || {}).total), 0))}</b></div><div class="kpi main"><span>Remit to CRA</span><b>${money(tot("remit"))}</b></div></div>
        <div class="f"><label for="erReason">Reason for the change <small>(required, kept in the change log)</small></label><input id="erReason" maxlength="500" placeholder="e.g. Overtime missed for two employees" value="${esc(m._reason || "")}"></div>
        <div class="err" id="erErr"></div>
        <div class="row end"><button class="btn ghost" data-x>Cancel</button><button class="btn" data-save>Save changes</button></div>
      </div>`;
      m._res = res;
    };
    const refresh = () => {
      const res = lines.map((l) => (l.touched || !l.stubId || dates.payDate !== run.payDate ? calcLine(l) : l.orig.res)); m._res = res;
      const tot = (k) => res.reduce((a, r) => a + num(r[k]), 0);
      res.forEach((r, i) => { const was = lines[i].orig ? lines[i].orig.res : null, ch = was && Math.abs(num(was.net) - num(r.net)) >= 0.005;
        m.querySelector(`[data-g="${i}"]`).textContent = money(r.gross);
        m.querySelector(`[data-n="${i}"]`).innerHTML = `<b>${money(r.net)}</b>${ch ? `<div class="sub">was ${money(was.net)}</div>` : ""}`; });
      m.querySelector("[data-tg]").textContent = money(tot("gross")); m.querySelector("[data-tn]").textContent = money(tot("net"));
      m.querySelector("[data-k2]").innerHTML = `<div class="kpi"><span>Gross</span><b>${money(tot("gross"))}</b></div><div class="kpi"><span>Net pay</span><b>${money(tot("net"))}</b></div><div class="kpi"><span>Employer's share</span><b>${money(res.reduce((a, r) => a + num((r.employer || {}).total), 0))}</b></div><div class="kpi main"><span>Remit to CRA</span><b>${money(tot("remit"))}</b></div>`;
    };
    m.addEventListener("input", (ev) => { const t = ev.target; if (t.dataset.l != null && t.dataset.k) { const l = lines[+t.dataset.l]; l.input[t.dataset.k] = t.value; l.touched = true; refresh(); } });
    m.addEventListener("change", (ev) => {
      const t = ev.target;
      if (t.dataset.d) { dates[t.dataset.d] = t.value; if (t.dataset.d === "payDate") lines.forEach((l) => (l.touched = true)); keep(); draw(); }
      if (t.hasAttribute("data-add") && t.value) { const e = S.employees.find((x) => x.id === t.value); lines.push({ stubId: null, empId: e.id, emp: JSON.parse(JSON.stringify(e)), input: { regHours: "", otHours: "", statHours: "", vacTakenPay: "", bonus: "", otherTaxable: "", afterTax: "" }, orig: null, touched: true }); keep(); draw(); }
    });
    const keep = () => { const r = m.querySelector("#erReason"); if (r) m._reason = r.value; };
    const close = () => m.remove();
    m.addEventListener("click", async (ev) => {
      if (ev.target === m || ev.target.closest("[data-x]")) return close();
      if (!ev.target.closest("[data-save]")) return;
      keep(); const err = m.querySelector("#erErr"); const reason = (m._reason || "").trim();
      if (reason.length < 3) { err.textContent = "Enter the reason for the change."; m.querySelector("#erReason").focus(); return; }
      if (!dates.payDate || !dates.start || !dates.end) { err.textContent = "Enter the period start, end and pay date."; return; }
      const dateChanged = dates.payDate !== run.payDate || dates.start !== run.start || dates.end !== run.end;
      const items = lines.map((l, i) => ({ l, r: m._res[i] })).filter(({ l }) => l.touched || !l.stubId)
        .map(({ l, r }) => ({ stubId: l.stubId, empId: l.empId, emp: l.emp, input: l.input, res: r }));
      if (!items.length && !dateChanged) { err.textContent = "Nothing was changed."; return; }
      const btn = ev.target.closest("[data-save]"); btn.disabled = true; btn.textContent = "Saving…";
      try {
        const j = await api(BASE + "run-edit", { id: run.id, reason, run: Object.assign({}, dates, { employer: run.employer }), items });
        RUNS = j.runs; close(); openRun = run.id; renderRuns();
      } catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = "Save changes"; }
    });
    document.addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", k); } });
    draw(); document.body.appendChild(m);
  }
  async function stubHistory(id) {
    const f = findStub(id);
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="panel"><div class="row"><h2 style="flex:1">Change history: ${esc(U.empName(f.it.emp))}, ${esc(fmtDate(f.run.payDate))}</h2><button class="btn ghost sm" data-x>Close</button></div><div id="hBody">Loading…</div></div>`;
    document.body.appendChild(m);
    m.addEventListener("click", (ev) => { if (ev.target === m || ev.target.closest("[data-x]")) m.remove(); });
    const A = { stub_created: "Created", stub_edited: "Changed", stub_deleted: "Deleted", run_edited: "Pay run changed" };
    try {
      const j = await api(BASE + "stub-log?id=" + encodeURIComponent(id));
      m.querySelector("#hBody").innerHTML = `<div class="tw"><table><thead><tr><th>When</th><th>What</th><th>By</th><th style="text-align:left">Reason</th><th style="text-align:left">Changes</th></tr></thead><tbody>${j.rows.map((r) => `<tr><td>${esc(fmtTime(r.t))}</td><td>${esc(A[r.action] || r.action)}</td><td>${esc(r.actor_email || "")}</td><td style="white-space:normal;text-align:left">${esc(r.reason || "")}</td><td style="text-align:left;white-space:normal">${esc(r.summary || "")}</td></tr>`).join("")}</tbody></table></div>`;
    } catch (e) { m.querySelector("#hBody").textContent = e.message; }
  }

  /* ---------- 5. remittance + PD7A ---------- */
  function remitTable(t) {
    const rows = [["Income tax deducted (federal + Alberta)", t.tax, 0], ["CPP contributions", t.cpp, t.erCpp], ["CPP2 contributions", t.cpp2, t.erCpp2], ["EI premiums", t.ei, t.erEi]];
    return `<thead><tr><th>Item</th><th>Employees' share (deducted)</th><th>Employer's share</th><th>Total</th></tr></thead><tbody>${rows.map(([l, a, b]) => `<tr><td>${l}</td><td>${money(a)}</td><td>${b ? money(b) : "—"}</td><td>${money(a + b)}</td></tr>`).join("")}</tbody><tfoot><tr><td>Total to remit</td><td>${money(t.cpp + t.cpp2 + t.ei + t.tax)}</td><td>${money(t.erCpp + t.erCpp2 + t.erEi)}</td><td>${money(t.remit)}</td></tr></tfoot>`;
  }
  function renderPd7a() {
    const cur = compute(); const tc = totals(cur);
    $("remitH").textContent = `Current pay run${S.current.payDate ? ` (pay date ${fmtDate(S.current.payDate)}, not saved)` : ""}: what the employer owes CRA`;
    $("remitTable").innerHTML = cur.length ? remitTable(tc) : '<tbody><tr><td>No current pay run yet.</td></tr></tbody>';
    const type = S.settings.remitter || "regular";
    const groups = new Map();
    const add = (payDate, run, unsaved) => { const p = E.remitPeriod(type, payDate); if (!groups.has(p.key)) groups.set(p.key, { p, runs: [] }); groups.get(p.key).runs.push(Object.assign({ unsaved }, run)); };
    RUNS.forEach((r) => add(r.payDate, r, false));
    const curPd = S.current.payDate;
    if (cur.length && curPd && !RUNS.some((r) => r.payDate === curPd)) add(curPd, { payDate: curPd, items: cur }, true);
    const keys = [...groups.keys()].sort().reverse();
    const sel = $("pdPeriod"); const prev = sel.value;
    sel.innerHTML = keys.map((k) => `<option value="${k}">${esc(groups.get(k).p.label)}</option>`).join("") || "<option>No pay runs yet</option>";
    if (keys.includes(prev)) sel.value = prev; else { const firstSaved = keys.find((k) => groups.get(k).runs.some((r) => !r.unsaved)); if (firstSaved) sel.value = firstSaved; }
    const g = groups.get(sel.value);
    if (!g) { $("pd7a").innerHTML = '<p class="note">Run payroll in step 3 to see the PD7A summary.</p>'; return; }
    const items = g.runs.flatMap((r) => r.items); const t = totals(items);
    const lastRun = g.runs.slice().sort((a, b) => (a.payDate < b.payDate ? 1 : -1))[0];
    const nLast = new Set(lastRun.items.map((i) => i.empId)).size;
    const er = S.employer || {};
    const typeLabel = { regular: "Regular remitter", quarterly: "Quarterly remitter", t1: "Accelerated remitter, threshold 1", t2: "Accelerated remitter, threshold 2" }[type];
    $("pd7a").innerHTML = `<article class="sheet pd7a">
      <div class="hd"><div><h3>PD7A remittance summary</h3><div class="muted">Statement of Account for Current Source Deductions: the figures to report and pay</div></div>
        <div style="text-align:right"><b>${esc(er.name || "Employer name")}</b><div class="muted">Payroll account ${esc(er.bn || "—")}</div><div class="muted">${esc(typeLabel)}</div></div></div>
      <div class="two">
        <div class="lines">
          <div><span>Remitting period</span><b>${esc(g.p.label)}</b></div>
          <div><span>End of remitting period</span><b>${esc(fmtDate(g.p.end))}</b></div>
          <div><span>Gross payroll in remitting period</span><b>${money(t.gross)}</b></div>
          <div><span>Number of employees in last pay period</span><b>${nLast}</b></div>
          <div><span>Pay dates included</span><b>${g.runs.map((r) => esc(fmtDate(r.payDate)) + (r.unsaved ? " (not saved)" : "")).join(", ")}</b></div>
          <div class="big"><span>Amount of payment</span><b>${money(t.remit)}</b></div>
          <div class="big"><span>Due date</span><b>${esc(fmtDate(g.p.due))}</b></div>
        </div>
        <div><table><thead><tr><th>Breakdown</th><th>Amount</th></tr></thead><tbody>
          <tr><td>Income tax deducted</td><td>${money(t.tax)}</td></tr>
          <tr><td>CPP: employees</td><td>${money(t.cpp)}</td></tr><tr><td>CPP: employer</td><td>${money(t.erCpp)}</td></tr>
          <tr><td>CPP2: employees</td><td>${money(t.cpp2)}</td></tr><tr><td>CPP2: employer</td><td>${money(t.erCpp2)}</td></tr>
          <tr><td>EI: employees</td><td>${money(t.ei)}</td></tr><tr><td>EI: employer</td><td>${money(t.erEi)}</td></tr>
          </tbody><tfoot><tr><td>Total remittance</td><td>${money(t.remit)}</td></tr></tfoot></table>
          <p class="muted" style="margin-top:8px">Net pay to employees in this period: ${money(t.net)}</p></div>
      </div>
      ${g.runs.some((r) => r.unsaved) ? '<p class="muted noprint" style="margin-top:10px">Includes the current pay run, not saved yet.</p>' : ""}
      <p class="muted" style="margin-top:10px">If you had no employees to pay in a remitting period, tell CRA by the due date (a nil remittance) so you aren't sent a notice.</p>
    </article>`;
  }
  $("pdPeriod").addEventListener("change", renderPd7a);
  $("printPd7a").addEventListener("click", () => U.printSheets($("pd7a").innerHTML));

  /* ---------- backup / import ---------- */
  $("exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ v: 2, business: S, runs: RUNS }, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `workerpool-payroll-${(S.employer.name || "business").replace(/[^\w ]+/g, "").trim().replace(/\s+/g, "-")}-${todayISO()}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  // Old browser-only data (v1: {employer, employees, runs, ...}) or a v2 backup ({business, runs})
  async function importData(d) {
    const biz = d.business || d; const runs = d.business ? d.runs || [] : d.runs || [];
    if (!biz || !Array.isArray(biz.employees)) throw new Error("That file isn't a WorkerPool payroll backup.");
    if (!confirm(`Import ${biz.employees.length} employee${biz.employees.length === 1 ? "" : "s"} and ${runs.length} pay run${runs.length === 1 ? "" : "s"} as a new business in your account?`)) return false;
    const data = { v: 2, province: biz.province || "AB", employer: biz.employer || {}, settings: biz.settings || blank().settings, employees: biz.employees, current: biz.current || blank().current };
    const j = await api(BASE + "biz-new", { name: data.employer.opName || data.employer.name || "Imported business", data });
    let n = 0;
    for (const r of runs.slice().sort((a, b) => (a.payDate < b.payDate ? -1 : 1))) {
      try { await api(BASE + "run-save", { bizId: j.id, notify: false, run: { payDate: r.payDate, start: r.start, end: r.end, freq: r.freq, province: r.province || "AB", employer: r.employer || data.employer },
        items: (r.items || []).map((it) => ({ empId: it.empId, emp: it.emp, input: it.input, res: it.res })) }); n++; } catch (e) { /* duplicate pay date: skipped */ }
    }
    alert(`Imported. ${n} pay run${n === 1 ? "" : "s"} added.`);
    localStorage.setItem(LAST_BIZ, j.id); location.reload(); return true;
  }
  $("importFile").addEventListener("change", async () => {
    const f = $("importFile").files[0]; if (!f) return;
    try { await importData(JSON.parse(await f.text())); } catch (e) { alert(e.message || "That file isn't a WorkerPool payroll backup."); }
    $("importFile").value = "";
  });
  function localData() { try { const d = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null"); return d && Array.isArray(d.employees) && (d.employees.length || (d.runs || []).length) ? d : null; } catch (e) { return null; } }
  $("importLocal").addEventListener("click", async () => { const d = localData(); if (!d) return; try { if (await importData(d)) localStorage.removeItem(LOCAL_KEY); } catch (e) { alert(e.message); } });

  /* ---------- businesses + boot ---------- */
  function drawBizSel() { $("bizSel").innerHTML = BIZES.map((b) => `<option value="${esc(b.id)}">${esc(b.name || "Business")}</option>`).join(""); $("bizSel").value = BIZ; }
  $("bizSel").addEventListener("change", async () => { await flush(); localStorage.setItem(LAST_BIZ, $("bizSel").value); location.hash = ""; location.reload(); });
  $("bizNew").addEventListener("click", async () => {
    const name = prompt("Name of the business:"); if (!name || !name.trim()) return;
    try { await flush(); const j = await api(BASE + "biz-new", { name: name.trim(), data: Object.assign(blank(), { employer: { name: name.trim() } }) }); localStorage.setItem(LAST_BIZ, j.id); location.hash = ""; location.reload(); } catch (e) { alert(e.message); }
  });
  $("signOut").addEventListener("click", async () => { await flush(); U.signOut(); });

  async function boot() {
    let me;
    try { me = await api(BASE + "me"); }
    catch (e) {
      if (e.status === 401 && FIRM) { $("app").hidden = true; $("gate").innerHTML = `<div class="panel auth"><h2>Sign in to your partner portal</h2><p class="sub">Payroll for your firm opens from the WorkerPool partner portal.</p><p><a class="btn" href="/partners/">Go to the partner portal</a></p></div>`; return; }
      if (e.status === 401) { $("app").hidden = true; U.authCard($("gate"), boot, `<h2>Sign in to run payroll</h2><p class="sub">Use your WorkerPool account, or create one free. Your business, employees and pay runs are kept in your account.</p>`); return; }
      $("gate").innerHTML = `<p class="warn">${esc(e.message)}</p>`; return;
    }
    USER = me.user; BIZES = me.businesses;
    if (!BIZES.length) {
      const local = localData();
      if (local && confirm("This browser has payroll saved from the earlier version of this page. Import it into your account?")) { try { if (await importData(local)) { localStorage.removeItem(LOCAL_KEY); return; } } catch (e) { alert(e.message); } }
      const j = await api(BASE + "biz-new", { name: "My business", data: blank() });
      BIZES = [{ id: j.id, name: "My business" }];
    }
    const last = localStorage.getItem(LAST_BIZ);
    BIZ = (BIZES.find((b) => b.id === last) || BIZES[0]).id;
    const j = await api(BASE + "biz?id=" + encodeURIComponent(BIZ));
    S = Object.assign(blank(), j.biz.data || {}); S.settings = Object.assign(blank().settings, S.settings || {}); S.current = Object.assign(blank().current, S.current || {}); S.employer = S.employer || {}; S.employees = S.employees || [];
    RUNS = j.runs || []; updated = j.biz.updated;
    $("gate").innerHTML = ""; $("app").hidden = false;
    $("acctName").textContent = USER.email; setState("Saved");
    if (FIRM) { const so = $("signOut"); if (so) { const n = so.cloneNode(true); so.replaceWith(n); n.textContent = "← Partner portal"; n.onclick = async () => { await flush(); location.href = "/partners/#payroll"; }; } }
    $("importLocal").hidden = !localData();
    drawBizSel(); fillBiz(); defaultPeriod();
    const h = (location.hash || "").slice(1);
    if (["biz", "emp", "run", "runs", "pd7a"].includes(h)) show(h); else show(S.employees.length ? "run" : "biz");
  }
  boot();
})();
