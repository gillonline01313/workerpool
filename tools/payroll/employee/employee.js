/* WorkerPool Payroll: employee portal. Signed in with a WorkerPool account whose email is confirmed with a one-time code;
   shows the pay stubs that employers saved for that email (/api/payroll/emp/*). Read only. */
(function () {
  "use strict";
  const U = window.WP_PAY_UI;
  const { esc, money, num, fmtDate, fmtTime, api } = U;
  const $ = (id) => document.getElementById(id);
  let D = null;

  document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    document.querySelectorAll(".tabpanel").forEach((p) => (p.hidden = p.id !== "tab-" + b.dataset.tab));
  }));
  $("signOut").addEventListener("click", () => U.signOut());

  function verifyCard(email, sent) {
    $("gate").innerHTML = `<div class="panel auth"><h2>Confirm your email</h2>
      <p class="sub">Pay stubs are private, so the first time we check that <b>${esc(email)}</b> is yours. ${sent ? "We sent a 6-digit code to it." : "Press the button to get a 6-digit code by email."}</p>
      ${sent ? `<div class="f"><label for="vCode">Code from the email</label><input id="vCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*"></div>` : ""}
      <div class="err" id="vErr"></div>
      <div class="row">${sent ? `<button class="btn" id="vGo">Confirm</button><button class="linkbtn" id="vSend">Send a new code</button>` : `<button class="btn" id="vSend">Email me a code</button>`}<button class="linkbtn" id="vOut">Use another account</button></div>
      <p class="sub">Is this the email your employer has? If your employer used another address, sign in with that one, or ask them to update it.</p></div>`;
    $("vOut").onclick = () => U.signOut();
    $("vSend").onclick = async () => { try { await api("/api/payroll/emp/code", {}); verifyCard(email, true); } catch (e) { $("vErr").textContent = e.message; } };
    if ($("vGo")) {
      const go = async () => { try { await api("/api/payroll/emp/verify", { code: $("vCode").value }); boot(); } catch (e) { $("vErr").textContent = e.message; } };
      $("vGo").onclick = go; $("vCode").onkeydown = (e) => { if (e.key === "Enter") go(); }; $("vCode").focus();
    }
  }

  const key = (s) => s.bizId + "|" + s.empId;
  function emp() { return D.employers.find((x) => key(x) === $("eEmp").value) || D.employers[0]; }
  function stubsOf(e) { return D.stubs.filter((s) => s.bizId === e.bizId && s.empId === e.empId); }
  function withYtd(s, e) { return Object.assign({}, s, { ytdBefore: U.ytdBefore(stubsOf(e), s.payDate, e.opening, e.openingYear, s.id) }); }
  const runOf = (s) => ({ payDate: s.payDate, start: s.start, end: s.end, freq: s.freq, employer: s.employer });
  function shown() { const e = emp(); const y = $("eYear").value; return stubsOf(e).filter((s) => !y || String(U.year(s.payDate)) === y); }

  function draw() {
    const e = emp(); if (!e) return;
    const years = [...new Set(stubsOf(e).map((s) => U.year(s.payDate)))].sort().reverse();
    const yv = $("eYear").value;
    $("eYear").innerHTML = `<option value="">All years</option>` + years.map((y) => `<option value="${y}">${y}</option>`).join("");
    if (yv && years.includes(+yv)) $("eYear").value = yv; else if (years.length) $("eYear").value = String(years[0]);
    const list = shown();
    $("eTable").innerHTML = list.length ? `<thead><tr><th>Pay date</th><th>Period</th><th>Gross</th><th>Deductions</th><th>Net pay</th><th></th></tr></thead><tbody>${list.map((s) => `<tr><td>${esc(fmtDate(s.payDate))}${s.revised ? `<span class="badge" title="Changed by your employer on ${esc(fmtTime(s.revised))}">Revised</span>` : ""}</td><td>${esc(fmtDate(s.start))} – ${esc(fmtDate(s.end))}</td><td>${money(s.res.gross)}</td><td>${money(s.res.totalDed)}</td><td><b>${money(s.res.net)}</b></td><td><button class="btn ghost sm" data-view="${esc(s.id)}">View</button> <button class="btn ghost sm" data-print="${esc(s.id)}">Print</button></td></tr>`).join("")}</tbody>`
      : `<tbody><tr><td>No pay stubs yet from ${esc(e.name)}.</td></tr></tbody>`;
    $("eShow").innerHTML = "";
    // year to date
    const y = $("eYear").value || String(new Date().getFullYear());
    const ys = stubsOf(e).filter((s) => String(U.year(s.payDate)) === y);
    const o = String(e.openingYear || "") === y ? e.opening || {} : {};
    const sum = (k) => ys.reduce((a, s) => a + num(s.res[k]), 0) + num(o[k]);
    const fed = ys.reduce((a, s) => a + num(s.res.fedTax) + num(s.res.extraTax), 0), prov = ys.reduce((a, s) => a + num(s.res.provTax), 0);
    $("eKpis").innerHTML = `<div class="kpi"><span>Gross pay ${esc(y)}</span><b>${money(sum("gross"))}</b></div><div class="kpi"><span>Income tax</span><b>${money(sum("tax"))}</b></div><div class="kpi"><span>CPP + CPP2 + EI</span><b>${money(sum("cpp") + sum("cpp2") + sum("ei"))}</b></div><div class="kpi main"><span>Net pay</span><b>${money(sum("net"))}</b></div>`;
    $("eYtd").innerHTML = `<thead><tr><th>${esc(e.name)}, ${esc(y)}</th><th>Year to date</th></tr></thead><tbody>
      <tr><td>Pay stubs</td><td>${ys.length}</td></tr><tr><td>Gross pay</td><td>${money(sum("gross"))}</td></tr>
      <tr><td>CPP</td><td>${money(sum("cpp"))}</td></tr><tr><td>CPP2</td><td>${money(sum("cpp2"))}</td></tr><tr><td>EI</td><td>${money(sum("ei"))}</td></tr>
      <tr><td>Federal income tax</td><td>${money(fed)}</td></tr><tr><td>Alberta income tax</td><td>${money(prov)}</td></tr>
      ${num(o.tax) ? `<tr><td>Income tax before WorkerPool</td><td>${money(o.tax)}</td></tr>` : ""}
      <tr><td>Net pay</td><td>${money(sum("net"))}</td></tr></tbody>`;
  }
  $("eEmp").addEventListener("change", draw);
  $("eYear").addEventListener("change", draw);
  $("tab-stubs").addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return; const e = emp();
    if (b.dataset.view) { const s = D.stubs.find((x) => x.id === b.dataset.view); $("eShow").innerHTML = `<div class="row"><span style="flex:1"></span><button class="btn ghost sm" data-print="${esc(s.id)}">Print or save as PDF</button><button class="btn ghost sm" data-close>Close</button></div>` + U.stubHTML(runOf(s), withYtd(s, e)); $("eShow").scrollIntoView({ behavior: "smooth", block: "nearest" }); }
    else if (b.dataset.print) { const s = D.stubs.find((x) => x.id === b.dataset.print); U.printSheets(U.stubHTML(runOf(s), withYtd(s, e))); }
    else if (b.hasAttribute("data-close")) $("eShow").innerHTML = "";
    else if (b.id === "printAll") { const l = shown(); if (l.length) U.printSheets(l.map((s) => U.stubHTML(runOf(s), withYtd(s, e))).join("")); }
  });

  async function boot() {
    let me;
    try { me = await api("/api/payroll/emp/me"); }
    catch (e) {
      if (e.status === 401) { $("app").hidden = true; U.authCard($("gate"), boot, `<h2>Sign in to see your pay stubs</h2><p class="sub">Use the email address your employer has on file. No account yet? Create one free with that email.</p>`); return; }
      $("gate").innerHTML = `<p class="warn">${esc(e.message)}</p>`; return;
    }
    if (!me.verified) { $("app").hidden = true; verifyCard(me.user.email, false); return; }
    try { D = await api("/api/payroll/emp/stubs"); } catch (e) { $("gate").innerHTML = `<p class="warn">${esc(e.message)}</p>`; return; }
    $("gate").innerHTML = ""; $("acctName").textContent = D.user.email;
    if (!D.employers.length) {
      $("gate").innerHTML = `<div class="panel"><h2>No pay stubs for ${esc(D.user.email)} yet</h2><p class="sub">Your employer needs to add this email to your employee details in their WorkerPool payroll. If they used another address, sign in with that one.</p><div class="row"><button class="btn ghost" id="out2">Sign out</button></div></div>`;
      $("out2").onclick = () => U.signOut(); return;
    }
    $("app").hidden = false;
    $("eEmp").innerHTML = D.employers.map((x) => `<option value="${esc(key(x))}">${esc(x.name)}</option>`).join("");
    draw();
  }
  boot();
})();
