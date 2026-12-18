/* WorkerPool Payroll: UI. Everything is kept in localStorage ("wp_payroll_v1"); nothing is sent to the server.
   Calculations are in engine.js (WP_PAYROLL). */
(function () {
  "use strict";
  const E = window.WP_PAYROLL;
  const KEY = "wp_payroll_v1";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (x) => (x < 0 ? "−" : "") + "$" + Math.abs(+x || 0).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (v) => (v === "" || v == null || !isFinite(+v) ? 0 : +v);
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const fmtDate = (s) => { if (!s) return ""; const d = new Date(s + "T12:00:00Z"); return d.toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }); };
  const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const addDays = (s, k) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };

  /* ---------- state ---------- */
  const blank = () => ({ v: 1, province: "AB", employer: {}, settings: { freq: "biweekly", remitter: "regular", eiFactor: "" }, employees: [], runs: [], current: { start: "", end: "", payDate: "", inputs: {} } });
  let S;
  try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || "null") || {}); } catch (e) { S = blank(); }
  S.current = Object.assign({ start: "", end: "", payDate: "", inputs: {} }, S.current || {});
  let saveT = null;
  function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage full or blocked */ } }, 150); }
  function getPath(p) { return p.split(".").reduce((o, k) => (o ? o[k] : undefined), S); }
  function setPath(p, v) { const ks = p.split("."); let o = S; ks.slice(0, -1).forEach((k) => { o[k] = o[k] || {}; o = o[k]; }); o[ks[ks.length - 1]] = v; }

  /* ---------- tabs ---------- */
  let tab = "biz";
  function show(t) {
    tab = t;
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
    document.querySelectorAll(".tabpanel").forEach((p) => (p.hidden = p.id !== "tab-" + t));
    if (t === "run") renderRun();
    if (t === "stubs") renderStubs();
    if (t === "pd7a") renderPd7a();
    if (t === "hist") renderHist();
    if (t === "emp") renderEmps();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));
  document.addEventListener("click", (e) => { const g = e.target.closest("[data-go]"); if (g) show(g.dataset.go); });

  /* ---------- 1. business ---------- */
  $("prov").innerHTML = E.PROVINCES.map(([c, n]) => `<option value="${c}"${E.PROV[c] && E.PROV[c].enabled ? "" : " disabled"}>${n}${E.PROV[c] && E.PROV[c].enabled ? "" : " (coming soon)"}</option>`).join("");
  $("prov").value = S.province || "AB";
  $("prov").addEventListener("change", () => { S.province = $("prov").value; save(); });
  $("freq").innerHTML = Object.keys(E.FREQ).map((k) => `<option value="${k}">${E.FREQ_LABEL[k]}</option>`).join("");
  document.querySelectorAll("[data-k]").forEach((el) => {
    const v = getPath(el.dataset.k); if (v != null) el.value = v;
    el.addEventListener("input", () => { setPath(el.dataset.k, el.value); save(); });
    el.addEventListener("change", () => { setPath(el.dataset.k, el.value); save(); });
  });
  $("bizBN").addEventListener("blur", () => { const m = $("bizBN").value.toUpperCase().replace(/[^0-9A-Z]/g, ""); const x = m.match(/^(\d{9})(RP)(\d{4})$/); if (x) { $("bizBN").value = `${x[1]} ${x[2]} ${x[3]}`; setPath("employer.bn", $("bizBN").value); save(); } });

  /* ---------- 2. employees ---------- */
  const EMP_DEFAULT = () => ({ id: uid(), first: "", last: "", title: "", address: "", city: "", postal: "", sinLast3: "", empNo: "", hireDate: "",
    payType: "hourly", rate: "", salary: "", stdHours: "", otMult: 1.5, vacPct: 4, vacMode: "paid", tdFed: "", tdProv: "",
    cppExempt: false, eiExempt: false, rrsp: "", union: "", extraTax: "", afterTax: "", afterTaxLabel: "",
    ytdYear: 2026, ytd: {}, active: true });
  const empName = (e) => [e.first, e.last].filter(Boolean).join(" ") || "New employee";
  function fld(e, k, label, attrs = "", sub = "") {
    const v = e[k] == null ? "" : e[k];
    return `<div class="f"><label>${label}</label><input data-e="${k}" value="${esc(v)}" ${attrs}>${sub ? `<span class="sub">${sub}</span>` : ""}</div>`;
  }
  function ytdFld(e, k, label) { const v = (e.ytd || {})[k]; return `<div class="f"><label>${label}</label><input data-y="${k}" type="number" step="0.01" min="0" value="${v == null ? "" : esc(v)}"></div>`; }
  function empCard(e, open) {
    const isSal = e.payType === "salary";
    return `<details class="emp" data-id="${e.id}"${open ? " open" : ""}>
      <summary><span class="pill">${isSal ? "Salary" : "Hourly"}</span><b>${esc(empName(e))}</b><span class="sub">${esc(e.title || "")}</span>${e.active ? "" : '<span class="pill">Inactive</span>'}</summary>
      <div class="body">
        <h3>Employee</h3>
        <div class="grid">
          ${fld(e, "first", "First name")}${fld(e, "last", "Last name")}${fld(e, "title", "Job title")}
          ${fld(e, "empNo", "Employee number <small>(optional)</small>")}${fld(e, "sinLast3", "SIN, last 3 digits <small>(shown masked)</small>", 'inputmode="numeric" maxlength="3" pattern="[0-9]*"')}${fld(e, "hireDate", "Start date", 'type="date"')}
          <div class="f full"><label>Home address <small>(optional)</small></label><input data-e="address" value="${esc(e.address)}"></div>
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
        <details><summary class="sub" style="cursor:pointer">Already paid in 2026 before using this page? Enter year-to-date amounts</summary>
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
      e[t.dataset.e] = t.type === "checkbox" ? t.checked : t.value;
      if (t.dataset.e === "payType" && ev.type === "change") { if (t.value === "salary" && e.vacMode === "paid") e.vacMode = "none"; save(); renderEmps(); return; }
      if (["first", "last", "title"].includes(t.dataset.e)) { const s = card.querySelector("summary b"); if (s) s.textContent = empName(e); const ti = card.querySelector("summary .sub"); if (ti) ti.textContent = e.title || ""; }
    } else if (t.dataset.y) { e.ytd = e.ytd || {}; e.ytd[t.dataset.y] = t.value; e.ytdYear = 2026; }
    save();
  }
  $("empList").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-del]"); if (!b) return;
    const e = S.employees.find((x) => x.id === b.dataset.del);
    if (!confirm(`Remove ${empName(e)}? Saved pay runs keep their pay stubs.`)) return;
    S.employees = S.employees.filter((x) => x.id !== b.dataset.del); delete S.current.inputs[b.dataset.del]; save(); renderEmps();
  });

  /* ---------- 3. run ---------- */
  const year = (s) => +(s || "").slice(0, 4);
  function ytdBefore(emp, payDate, excludeRunId) {
    const y = year(payDate);
    const o = emp.ytdYear === y ? emp.ytd || {} : {};
    const t = { gross: num(o.gross), pensionable: num(o.pensionable || o.gross), cpp: num(o.cpp), cpp2: num(o.cpp2), insurable: num(o.insurable || o.gross), ei: num(o.ei), tax: num(o.tax), net: num(o.net), vacAccrued: num(o.vacAccrued), fed: 0, prov: 0, vacPaid: 0 };
    S.runs.filter((r) => year(r.payDate) === y && r.payDate < payDate && r.id !== excludeRunId).forEach((r) => r.items.filter((it) => it.empId === emp.id).forEach((it) => {
      const x = it.res; t.gross += x.gross; t.pensionable += x.pensionable; t.cpp += x.cpp; t.cpp2 += x.cpp2; t.insurable += x.insurable; t.ei += x.ei; t.tax += x.tax; t.net += x.net;
      t.vacAccrued += x.vacAccrued - num(it.input.vacTakenPay);
    }));
    return t;
  }
  function inputsFor(id) { return (S.current.inputs[id] = S.current.inputs[id] || { regHours: "", otHours: "", statHours: "", vacTakenPay: "", bonus: "", otherTaxable: "", afterTax: "", include: true }); }
  function opts() { return { province: S.province || "AB", freq: S.settings.freq || "biweekly", employerEiFactor: num(S.settings.eiFactor) || 1.4 }; }
  function compute() {
    const pd = S.current.payDate || todayISO();
    const items = [];
    S.employees.filter((e) => e.active).forEach((e) => {
      const inp = inputsFor(e.id); if (!inp.include) return;
      const ytd = ytdBefore(e, pd);
      const res = E.calcPay(e, inp, ytd, opts());
      items.push({ empId: e.id, emp: e, input: Object.assign({}, inp), res, ytdBefore: ytd });
    });
    return items;
  }
  function totals(items) {
    const t = { gross: 0, net: 0, cpp: 0, cpp2: 0, ei: 0, tax: 0, fed: 0, prov: 0, erCpp: 0, erCpp2: 0, erEi: 0, remit: 0, other: 0, n: items.length };
    items.forEach(({ res: r }) => { t.gross += r.gross; t.net += r.net; t.cpp += r.cpp; t.cpp2 += r.cpp2; t.ei += r.ei; t.tax += r.tax; t.fed += r.fedTax + r.extraTax; t.prov += r.provTax; t.erCpp += r.employer.cpp; t.erCpp2 += r.employer.cpp2; t.erEi += r.employer.ei; t.remit += r.remit; t.other += r.rrsp + r.union + r.afterTax; });
    Object.keys(t).forEach((k) => (t[k] = E.R2(t[k])));
    return t;
  }
  function periodLen() { return { weekly: 7, biweekly: 14 }[S.settings.freq] || 0; }
  function defaultPeriod() {
    if (S.current.start && S.current.end && S.current.payDate) return;
    const last = S.runs.slice().sort((a, b) => (a.end < b.end ? 1 : -1))[0];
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
  $("runTable").addEventListener("input", (ev) => {
    const t = ev.target; if (!t.dataset.r) return; const i = inputsFor(t.dataset.id);
    i[t.dataset.r] = t.type === "checkbox" ? t.checked : t.value; save(); renderResults();
  });
  function renderResults() {
    const items = compute(); const t = totals(items);
    $("runKpis").innerHTML = `<div class="kpi"><span>Gross pay</span><b>${money(t.gross)}</b></div><div class="kpi"><span>Net pay to employees</span><b>${money(t.net)}</b></div><div class="kpi"><span>Employer's share</span><b>${money(t.erCpp + t.erCpp2 + t.erEi)}</b></div><div class="kpi main"><span>Remit to CRA</span><b>${money(t.remit)}</b></div>`;
    $("resTable").innerHTML = items.length ? `<thead><tr><th>Employee</th><th>Gross</th><th>CPP</th><th>CPP2</th><th>EI</th><th>Income tax</th><th>Other</th><th>Net pay</th><th>Employer CPP+CPP2</th><th>Employer EI</th><th>Remit</th></tr></thead><tbody>${items.map(({ emp, res: r }) => `<tr><td>${esc(empName(emp))}</td><td>${money(r.gross)}</td><td>${money(r.cpp)}</td><td>${money(r.cpp2)}</td><td>${money(r.ei)}</td><td>${money(r.tax)}</td><td>${money(r.rrsp + r.union + r.afterTax)}</td><td><b>${money(r.net)}</b></td><td>${money(r.employer.cpp + r.employer.cpp2)}</td><td>${money(r.employer.ei)}</td><td>${money(r.remit)}</td></tr>`).join("")}</tbody><tfoot><tr><td>Total</td><td>${money(t.gross)}</td><td>${money(t.cpp)}</td><td>${money(t.cpp2)}</td><td>${money(t.ei)}</td><td>${money(t.tax)}</td><td>${money(t.other)}</td><td>${money(t.net)}</td><td>${money(t.erCpp + t.erCpp2)}</td><td>${money(t.erEi)}</td><td>${money(t.remit)}</td></tr></tfoot>` : '<tbody><tr><td>No employees in this pay run.</td></tr></tbody>';
    const w = []; items.forEach(({ emp, res }) => res.warnings.forEach((x) => w.push(`${esc(empName(emp))}: ${esc(x)}`)));
    if (!S.employer.name) w.push("Add the business name in step 1, so it shows on pay stubs and the PD7A.");
    $("runWarn").innerHTML = w.map((x) => `<p class="warn">${x}</p>`).join("");
    return items;
  }
  $("saveRun").addEventListener("click", () => {
    const items = compute(); if (!items.length) { alert("There's no one in this pay run."); return; }
    if (!S.current.payDate || !S.current.start || !S.current.end) { alert("Enter the period start, end and pay date."); return; }
    const same = S.runs.find((r) => r.payDate === S.current.payDate);
    if (same && !confirm(`A pay run for ${fmtDate(S.current.payDate)} is already saved. Replace it?`)) return;
    const run = { id: same ? same.id : uid(), savedAt: new Date().toISOString(), payDate: S.current.payDate, start: S.current.start, end: S.current.end,
      freq: S.settings.freq || "biweekly", province: S.province || "AB", employer: Object.assign({}, S.employer),
      items: items.map((it) => ({ empId: it.empId, emp: Object.assign({}, it.emp), input: it.input, res: it.res, ytdBefore: it.ytdBefore })) };
    S.runs = S.runs.filter((r) => r.id !== run.id).concat(run).sort((a, b) => (a.payDate < b.payDate ? -1 : 1));
    // next period, hours cleared (salaried employees keep their regular pay)
    S.current = { start: addDays(run.end, 1), end: "", payDate: "", inputs: {} };
    S.current.end = endFor(S.current.start); S.current.payDate = addDays(run.payDate, S.current.end > run.end ? daysBetween(run.end, S.current.end) : 0);
    viewRunId = run.id; save();
    alert(`Saved the pay run for ${fmtDate(run.payDate)}. The next period is ready to fill in.`);
    show("stubs");
  });
  const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

  /* ---------- 4. stubs ---------- */
  let viewRunId = null;
  function currentRunView() {
    if (viewRunId) { const r = S.runs.find((x) => x.id === viewRunId); if (r) return r; viewRunId = null; }
    return { id: null, payDate: S.current.payDate || todayISO(), start: S.current.start, end: S.current.end, freq: S.settings.freq || "biweekly", employer: S.employer, items: compute() };
  }
  function stubHTML(run, it) {
    const e = it.emp, r = it.res, er = run.employer || {}, yb = it.ytdBefore || {};
    const y = (k, v) => money(num(yb[k]) + v);
    const earn = r.lines.map((l) => `<tr><td>${esc(l.label)}</td><td>${l.hours != null ? l.hours : ""}</td><td>${l.rate != null ? money(l.rate) : ""}</td><td>${money(l.amount)}</td></tr>`).join("");
    const ded = [["CPP", r.cpp, y("cpp", r.cpp)], r.cpp2 || num(yb.cpp2) ? ["CPP2", r.cpp2, y("cpp2", r.cpp2)] : null, ["EI", r.ei, y("ei", r.ei)],
      ["Federal income tax", E.R2(r.fedTax + r.extraTax), null], ["Alberta income tax", r.provTax, null],
      r.rrsp ? ["RRSP / pension", r.rrsp, null] : null, r.union ? ["Union dues", r.union, null] : null,
      r.afterTax ? [e.afterTaxLabel || "Other deduction", r.afterTax, null] : null].filter(Boolean);
    const sin = e.sinLast3 ? `SIN ***-***-${esc(String(e.sinLast3).slice(-3))}` : "";
    const vacOwed = E.R2(num(yb.vacAccrued) + r.vacAccrued - num(it.input.vacTakenPay));
    return `<article class="sheet">
      <div class="hd"><div><h3>${esc(er.opName || er.name || "Employer name")}</h3><div class="muted">${esc([er.address, er.city, "AB", er.postal].filter(Boolean).join(", "))}${er.phone ? " · " + esc(er.phone) : ""}</div></div>
        <div style="text-align:right"><b>Pay statement</b><div class="muted">Pay date ${esc(fmtDate(run.payDate))}</div><div class="muted">Period ${esc(fmtDate(run.start))} to ${esc(fmtDate(run.end))}</div></div></div>
      <div class="two">
        <div class="box"><b>${esc(empName(e))}</b><div class="muted">${esc(e.title || "")}${e.empNo ? " · No. " + esc(e.empNo) : ""}</div><div class="muted">${esc(e.address || "")}</div><div class="muted">${sin}</div></div>
        <div class="box"><div class="muted">Pay frequency: ${esc(E.FREQ_LABEL[run.freq] || "")}</div><div class="muted">Province of employment: Alberta</div><div class="muted">TD1 federal: ${e.tdFed ? money(num(e.tdFed)) : "basic"} · TD1AB: ${e.tdProv ? money(num(e.tdProv)) : "basic"}</div></div>
      </div>
      <div class="two" style="margin-top:12px">
        <div><table><thead><tr><th>Earnings</th><th>Hours</th><th>Rate</th><th>Current</th></tr></thead><tbody>${earn}</tbody><tfoot><tr><td>Gross pay</td><td></td><td></td><td>${money(r.gross)}</td></tr><tr><td>Year to date</td><td></td><td></td><td>${y("gross", r.gross)}</td></tr></tfoot></table></div>
        <div><table><thead><tr><th>Deductions</th><th>Current</th><th>Year to date</th></tr></thead><tbody>${ded.map(([l, c, yt]) => `<tr><td>${esc(l)}</td><td>${money(c)}</td><td>${yt || ""}</td></tr>`).join("")}<tr><td>Income tax, total</td><td>${money(r.tax)}</td><td>${y("tax", r.tax)}</td></tr></tbody><tfoot><tr><td>Total deductions</td><td>${money(r.totalDed)}</td><td></td></tr></tfoot></table></div>
      </div>
      <div class="net"><span>Net pay</span><b>${money(r.net)}</b></div>
      <div class="two" style="margin-top:10px">
        <div class="muted">Net pay year to date: ${y("net", r.net)}${vacOwed > 0 ? ` · Vacation pay owed: ${money(vacOwed)}` : ""}</div>
        <div class="muted" style="text-align:right">Employer contributions this pay: CPP ${money(r.employer.cpp)}${r.employer.cpp2 ? `, CPP2 ${money(r.employer.cpp2)}` : ""}, EI ${money(r.employer.ei)}</div>
      </div>
    </article>`;
  }
  function renderStubs() {
    const run = currentRunView();
    const banner = viewRunId ? `<p class="note noprint">Showing the saved pay run of ${esc(fmtDate(run.payDate))}. <button class="btn ghost sm" id="backCur">Back to the current pay run</button></p>` : (run.items.length ? `<p class="note noprint">Current pay run, not saved yet. Save it in step 3 to keep it and carry year-to-date amounts forward.</p>` : "");
    $("stubs").innerHTML = banner + (run.items.length ? run.items.map((it) => stubHTML(run, it)).join("") : '<p class="note">No pay stubs yet: add employees and hours in steps 2 and 3.</p>');
    const b = $("backCur"); if (b) b.addEventListener("click", () => { viewRunId = null; renderStubs(); });
  }
  function printTab(id) { const p = $("tab-" + id); p.classList.add("printing"); window.print(); setTimeout(() => p.classList.remove("printing"), 500); }
  $("printStubs").addEventListener("click", () => printTab("stubs"));

  /* ---------- 5. remittance + PD7A ---------- */
  function remitRows(t) {
    return [["Income tax deducted (federal + Alberta)", t.tax, 0], ["CPP contributions", t.cpp, t.erCpp], ["CPP2 contributions", t.cpp2, t.erCpp2], ["EI premiums", t.ei, t.erEi]];
  }
  function remitTable(t) {
    const rows = remitRows(t);
    return `<thead><tr><th>Item</th><th>Employees' share (deducted)</th><th>Employer's share</th><th>Total</th></tr></thead><tbody>${rows.map(([l, a, b]) => `<tr><td>${l}</td><td>${money(a)}</td><td>${b ? money(b) : "—"}</td><td>${money(a + b)}</td></tr>`).join("")}</tbody><tfoot><tr><td>Total to remit</td><td>${money(t.cpp + t.cpp2 + t.ei + t.tax)}</td><td>${money(t.erCpp + t.erCpp2 + t.erEi)}</td><td>${money(t.remit)}</td></tr></tfoot>`;
  }
  function renderPd7a() {
    const cur = compute(); const tc = totals(cur);
    $("remitH").textContent = `Current pay run${S.current.payDate ? ` (pay date ${fmtDate(S.current.payDate)})` : ""}: what the employer owes CRA`;
    $("remitTable").innerHTML = cur.length ? remitTable(tc) : '<tbody><tr><td>No current pay run yet.</td></tr></tbody>';
    const type = S.settings.remitter || "regular";
    const groups = new Map();
    const add = (payDate, run, unsaved) => { const p = E.remitPeriod(type, payDate); if (!groups.has(p.key)) groups.set(p.key, { p, runs: [] }); groups.get(p.key).runs.push(Object.assign({ unsaved }, run)); };
    S.runs.forEach((r) => add(r.payDate, r, false));
    const curPd = S.current.payDate;
    if (cur.length && curPd && !S.runs.some((r) => r.payDate === curPd)) add(curPd, { payDate: curPd, items: cur }, true);
    const keys = [...groups.keys()].sort().reverse();
    const sel = $("pdPeriod"); const prev = sel.value;
    sel.innerHTML = keys.map((k) => `<option value="${k}">${esc(groups.get(k).p.label)}</option>`).join("") || "<option>No pay runs yet</option>";
    if (keys.includes(prev)) sel.value = prev;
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
  $("printPd7a").addEventListener("click", () => printTab("pd7a"));

  /* ---------- 6. history + backup ---------- */
  function renderHist() {
    if (!S.runs.length) { $("histTable").innerHTML = '<tbody><tr><td>No saved pay runs yet.</td></tr></tbody>'; return; }
    $("histTable").innerHTML = `<thead><tr><th>Pay date</th><th>Period</th><th>Employees</th><th>Gross</th><th>Net</th><th>Remit</th><th></th></tr></thead><tbody>${S.runs.slice().reverse().map((r) => { const t = totals(r.items); return `<tr><td>${esc(fmtDate(r.payDate))}</td><td>${esc(fmtDate(r.start))} – ${esc(fmtDate(r.end))}</td><td>${t.n}</td><td>${money(t.gross)}</td><td>${money(t.net)}</td><td>${money(t.remit)}</td><td><button class="btn ghost sm" data-view="${r.id}">Pay stubs</button> <button class="btn danger sm" data-rm="${r.id}">Delete</button></td></tr>`; }).join("")}</tbody>`;
  }
  $("histTable").addEventListener("click", (ev) => {
    const v = ev.target.closest("[data-view]"); if (v) { viewRunId = v.dataset.view; show("stubs"); return; }
    const d = ev.target.closest("[data-rm]"); if (!d) return;
    const r = S.runs.find((x) => x.id === d.dataset.rm);
    if (!confirm(`Delete the pay run of ${fmtDate(r.payDate)}? Year-to-date amounts and the PD7A will no longer include it. This can't be undone unless you have a backup.`)) return;
    S.runs = S.runs.filter((x) => x.id !== r.id); save(); renderHist();
  });
  $("exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `workerpool-payroll-backup-${todayISO()}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $("importFile").addEventListener("change", async () => {
    const f = $("importFile").files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!d || !Array.isArray(d.employees) || !Array.isArray(d.runs)) throw new Error("bad");
      if (!confirm("Replace everything on this page with the backup?")) return;
      S = Object.assign(blank(), d); save(); location.reload();
    } catch (e) { alert("That file isn't a WorkerPool payroll backup."); }
    $("importFile").value = "";
  });
  $("resetBtn").addEventListener("click", () => {
    if (!confirm("Erase the business, every employee and every saved pay run from this browser? Download a backup first if you may need them.")) return;
    S = blank(); try { localStorage.removeItem(KEY); } catch (e) {} location.reload();
  });

  /* ---------- start ---------- */
  $("freq").value = S.settings.freq || "biweekly";
  $("freq").addEventListener("change", () => { S.current.end = S.current.start ? endFor(S.current.start) : ""; save(); });
  $("remitter").value = S.settings.remitter || "regular";
  defaultPeriod(); save();
  const h = (location.hash || "").slice(1); if (["biz", "emp", "run", "stubs", "pd7a", "hist"].includes(h)) show(h); else if (S.employees.length) show("run");
})();
