/* WorkerPool Payroll: shared helpers for the employer and employee portals (pay stub sheet, year-to-date, printing). */
(function (root) {
  "use strict";
  const E = root.WP_PAYROLL;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (x) => (x < 0 ? "−" : "") + "$" + Math.abs(+x || 0).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (v) => (v === "" || v == null || !isFinite(+v) ? 0 : +v);
  const fmtDate = (s) => { if (!s) return ""; const d = new Date(String(s).slice(0, 10) + "T12:00:00Z"); return isNaN(d) ? "" : d.toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }); };
  const fmtTime = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const empName = (e) => [e && e.first, e && e.last].filter(Boolean).join(" ") || "Employee";
  const year = (s) => +(s || "").slice(0, 4);

  /* Year-to-date before a pay date. stubs: [{payDate, res, input}] for ONE employee; opening: amounts entered by the employer for that year */
  function ytdBefore(stubs, payDate, opening, openingYear, excludeId) {
    const y = year(payDate);
    const o = openingYear === y || openingYear == null ? opening || {} : {};
    const t = { gross: num(o.gross), pensionable: num(o.pensionable || o.gross), cpp: num(o.cpp), cpp2: num(o.cpp2), insurable: num(o.insurable || o.gross), ei: num(o.ei), tax: num(o.tax), net: num(o.net), vacAccrued: num(o.vacAccrued) };
    (stubs || []).filter((s) => year(s.payDate) === y && s.payDate < payDate && s.id !== excludeId).forEach((s) => {
      const x = s.res || {};
      t.gross += num(x.gross); t.pensionable += num(x.pensionable); t.cpp += num(x.cpp); t.cpp2 += num(x.cpp2); t.insurable += num(x.insurable);
      t.ei += num(x.ei); t.tax += num(x.tax); t.net += num(x.net); t.vacAccrued += num(x.vacAccrued) - num((s.input || {}).vacTakenPay);
    });
    return t;
  }

  /* Pay stub sheet. run: {payDate, start, end, freq, employer}; it: {emp, input, res, ytdBefore, revised} */
  function stubHTML(run, it, opts = {}) {
    const e = it.emp || {}, r = it.res || {}, er = run.employer || {}, yb = it.ytdBefore || {};
    const y = (k, v) => money(num(yb[k]) + v);
    const lines = r.lines || [];
    const earn = lines.map((l) => `<tr><td>${esc(l.label)}</td><td>${l.hours != null ? esc(l.hours) : ""}</td><td>${l.rate != null ? money(l.rate) : ""}</td><td>${money(l.amount)}</td></tr>`).join("");
    const ded = [["CPP", r.cpp, y("cpp", num(r.cpp))], num(r.cpp2) || num(yb.cpp2) ? ["CPP2", r.cpp2, y("cpp2", num(r.cpp2))] : null, ["EI", r.ei, y("ei", num(r.ei))],
      ["Federal income tax", num(r.fedTax) + num(r.extraTax), null], ["Alberta income tax", r.provTax, null],
      num(r.rrsp) ? ["RRSP / pension", r.rrsp, null] : null, num(r.union) ? ["Union dues", r.union, null] : null,
      num(r.afterTax) ? [e.afterTaxLabel || "Other deduction", r.afterTax, null] : null].filter(Boolean);
    const sin = e.sinLast3 ? `SIN ***-***-${esc(String(e.sinLast3).slice(-3))}` : "";
    const vacOwed = E.R2(num(yb.vacAccrued) + num(r.vacAccrued) - num((it.input || {}).vacTakenPay));
    const revised = it.revised ? `<div class="muted" style="color:#8a5a00"><b>Revised ${esc(fmtTime(it.revised))}</b></div>` : "";
    return `<article class="sheet">
      <div class="hd"><div><h3>${esc(er.opName || er.name || "Employer name")}</h3><div class="muted">${esc([er.address, er.city, "AB", er.postal].filter(Boolean).join(", "))}${er.phone ? " · " + esc(er.phone) : ""}</div></div>
        <div style="text-align:right"><b>Pay statement</b><div class="muted">Pay date ${esc(fmtDate(run.payDate))}</div><div class="muted">Period ${esc(fmtDate(run.start))} to ${esc(fmtDate(run.end))}</div>${revised}</div></div>
      <div class="two">
        <div class="box"><b>${esc(empName(e))}</b><div class="muted">${esc(e.title || "")}${e.empNo ? " · No. " + esc(e.empNo) : ""}</div><div class="muted">${esc(e.address || "")}</div><div class="muted">${sin}</div></div>
        <div class="box"><div class="muted">Pay frequency: ${esc(E.FREQ_LABEL[run.freq] || "")}</div><div class="muted">Province of employment: Alberta</div><div class="muted">TD1 federal: ${e.tdFed ? money(num(e.tdFed)) : "basic"} · TD1AB: ${e.tdProv ? money(num(e.tdProv)) : "basic"}</div></div>
      </div>
      <div class="two" style="margin-top:12px">
        <div><table><thead><tr><th>Earnings</th><th>Hours</th><th>Rate</th><th>Current</th></tr></thead><tbody>${earn}</tbody><tfoot><tr><td>Gross pay</td><td></td><td></td><td>${money(r.gross)}</td></tr><tr><td>Year to date</td><td></td><td></td><td>${y("gross", num(r.gross))}</td></tr></tfoot></table></div>
        <div><table><thead><tr><th>Deductions</th><th>Current</th><th>Year to date</th></tr></thead><tbody>${ded.map(([l, c, yt]) => `<tr><td>${esc(l)}</td><td>${money(c)}</td><td>${yt || ""}</td></tr>`).join("")}<tr><td>Income tax, total</td><td>${money(r.tax)}</td><td>${y("tax", num(r.tax))}</td></tr></tbody><tfoot><tr><td>Total deductions</td><td>${money(r.totalDed)}</td><td></td></tr></tfoot></table></div>
      </div>
      <div class="net"><span>Net pay</span><b>${money(r.net)}</b></div>
      <div class="two" style="margin-top:10px">
        <div class="muted">Net pay year to date: ${y("net", num(r.net))}${vacOwed > 0 ? ` · Vacation pay owed: ${money(vacOwed)}` : ""}</div>
        ${opts.hideEmployer ? "<div></div>" : `<div class="muted" style="text-align:right">Employer contributions this pay: CPP ${money((r.employer || {}).cpp)}${num((r.employer || {}).cpp2) ? `, CPP2 ${money(r.employer.cpp2)}` : ""}, EI ${money((r.employer || {}).ei)}</div>`}
      </div>
    </article>`;
  }

  /* Print only the given sheets */
  function printSheets(html) {
    let a = document.getElementById("printArea");
    if (!a) { a = document.createElement("div"); a.id = "printArea"; document.body.appendChild(a); }
    a.innerHTML = html; document.body.classList.add("printmode");
    const done = () => { document.body.classList.remove("printmode"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print(); setTimeout(done, 1500);
  }

  /* fetch JSON; throws Error(message) with .status and .data */
  async function api(path, body) {
    const r = await fetch(path, { method: body ? "POST" : "GET", credentials: "same-origin", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) { const e = new Error(j.error || "Something went wrong. Try again."); e.status = r.status; e.data = j; throw e; }
    return j;
  }

  /* Sign in / create account card (WorkerPool account, same as the rest of the site) */
  function authCard(el, onDone, intro) {
    let mode = "login";
    const draw = () => {
      el.innerHTML = `<div class="panel auth">${intro || ""}
        <div class="seg" role="tablist"><button type="button" data-m="login" aria-selected="${mode === "login"}">Sign in</button><button type="button" data-m="signup" aria-selected="${mode === "signup"}">Create account</button></div>
        <form class="stubs" style="gap:10px" id="authF">
          ${mode === "signup" ? `<div class="f"><label for="aN">Full name</label><input id="aN" required maxlength="120" autocomplete="name"></div>
          <div class="f"><label for="aP">Phone</label><input id="aP" required maxlength="40" autocomplete="tel" inputmode="tel"></div>` : ""}
          <div class="f"><label for="aE">Email</label><input id="aE" type="email" required maxlength="120" autocomplete="email"></div>
          <div class="f"><label for="aW">Password</label><input id="aW" type="password" required minlength="8" autocomplete="${mode === "signup" ? "new-password" : "current-password"}">${mode === "signup" ? '<span class="sub">At least 8 characters. This is your WorkerPool account; it works across workerpool.ca.</span>' : ""}</div>
          <div class="err" id="aErr"></div>
          <div class="row"><button class="btn" type="submit">${mode === "signup" ? "Create account" : "Sign in"}</button>${mode === "login" ? '<button class="linkbtn" type="button" id="aForgot">Forgot password?</button>' : ""}</div>
          ${mode === "signup" ? '<p class="sub">By creating an account you agree to the <a href="/terms/">terms</a> and <a href="/privacy/">privacy policy</a>.</p>' : ""}
        </form></div>`;
      el.querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => { mode = b.dataset.m; draw(); }));
      el.querySelector("#authF").onsubmit = async (ev) => {
        ev.preventDefault(); const err = el.querySelector("#aErr"); err.textContent = "";
        const v = (id) => el.querySelector("#" + id).value;
        try {
          if (mode === "signup") await api("/api/auth/signup", { name: v("aN"), phone: v("aP"), email: v("aE"), password: v("aW") });
          else await api("/api/auth/login", { email: v("aE"), password: v("aW") });
          onDone();
        } catch (x) { err.textContent = x.message; }
      };
      const f = el.querySelector("#aForgot");
      if (f) f.onclick = async () => { const err = el.querySelector("#aErr"); const em = el.querySelector("#aE").value.trim(); if (!em) { err.textContent = "Enter your email first."; return; }
        try { await api("/api/auth/forgot", { email: em }); err.textContent = "If that email has an account, a reset link is on its way."; } catch (x) { err.textContent = x.message; } };
    };
    draw();
  }
  async function signOut() { try { await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }); } catch (e) {} location.reload(); }

  root.WP_PAY_UI = { esc, money, num, fmtDate, fmtTime, empName, year, ytdBefore, stubHTML, printSheets, api, authCard, signOut };
})(window);
