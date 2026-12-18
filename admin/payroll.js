/* Admin → Payroll. Two parts:
   • Change log: every pay run and pay stub created, edited or deleted in the employer payroll portal (/tools/payroll/employer/),
     with who, when, IP, the reason given, and the amounts before and after.
   • Businesses: every business running payroll, its owner and counts.
   Loaded by admin/index.html. API: /api/payroll/admin/* (x-admin-key). */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TZ = "America/Edmonton";
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { timeZone: TZ, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const day = (s) => s ? new Date(String(s).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "–";
  const money = (x) => x == null ? "–" : "$" + (+x).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ACT = { business_created: ["Business added", "info"], run_created: ["Pay run saved", "ok"], stub_created: ["Pay stub created", "ok"], stub_edited: ["Pay stub edited", "warn"],
    stub_deleted: ["Pay stub deleted", "bad"], run_deleted: ["Pay run deleted", "bad"], run_replaced: ["Pay run replaced", "warn"], run_edited: ["Pay run edited", "warn"] };
  const FIG = [["gross", "Gross"], ["cpp", "CPP"], ["cpp2", "CPP2"], ["ei", "EI"], ["fedTax", "Federal tax"], ["provTax", "Alberta tax"], ["other", "Other deductions"], ["net", "Net pay"], ["remit", "Remittance"]];
  const css = `.pr-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}.pr-bar select,.pr-bar input{font:inherit;padding:7px 10px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--fg)}
.pr-box{background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow-x:auto}
.pr-t{width:100%;border-collapse:collapse;font-size:.86rem}.pr-t th{text-align:left;padding:9px 10px;font-size:.74rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.pr-t td{padding:9px 10px;border-top:1px solid var(--line);vertical-align:top}.pr-t tr.r{cursor:pointer}.pr-t tr.r:hover td{background:var(--accent-soft)}
.pr-pill{display:inline-block;font-size:.72rem;font-weight:700;padding:3px 9px;border-radius:999px;white-space:nowrap}
.pr-pill.ok{background:#dcefe3;color:#24613d}.pr-pill.bad{background:#fde4e1;color:#b42318}.pr-pill.warn{background:#f6ebdc;color:#7a4a17}.pr-pill.info{background:var(--accent-soft);color:var(--fg)}
.pr-k{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:14px}.pr-k div{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:12px 14px}.pr-k b{display:block;font-size:1.5rem;font-weight:750}.pr-k span{color:var(--muted);font-size:.8rem}
.pr-seg{display:flex;gap:4px}.pr-seg button{font:inherit;font-weight:650;padding:7px 14px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}.pr-seg button[aria-pressed="true"]{background:var(--accent);color:#fff;border-color:var(--accent)}
.pr-m{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:80;display:flex;align-items:flex-start;justify-content:center;padding:30px 12px;overflow:auto}
.pr-m>div{background:var(--surface);color:var(--fg);border-radius:16px;padding:20px;width:min(900px,100%);display:flex;flex-direction:column;gap:12px}
.pr-m pre{white-space:pre-wrap;word-break:break-word;font-size:.75rem;background:var(--bg);padding:10px;border-radius:10px;max-height:340px;overflow:auto}
.pr-ch{color:#b42318;font-weight:700}.pr-note{color:var(--muted);font-size:.82rem}`;
  let KEY = "", host = null, part = "log", days = 90, biz = "", action = "", q = "", LOG = [], BIZ = [];

  async function call(path) {
    const r = await fetch("/api/payroll/admin/" + path, { headers: { "x-admin-key": KEY } });
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error(j.error || "Request failed"); return j;
  }
  async function load(key, el) {
    KEY = key; host = el;
    if (!document.getElementById("prCss")) { const s = document.createElement("style"); s.id = "prCss"; s.textContent = css; document.head.appendChild(s); }
    el.innerHTML = `<div class="wpa-card wide" style="gap:10px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
      <h3 style="margin:0">Payroll</h3><div class="pr-seg"><button data-p="log" aria-pressed="${part === "log"}">Change log</button><button data-p="biz" aria-pressed="${part === "biz"}">Businesses</button></div></div>
      <p class="sub" style="margin:0">Every pay run and pay stub saved, edited or deleted in the <a href="/tools/payroll/employer/" target="_blank" rel="noopener">employer payroll portal</a>, with the employer's account, IP, reason and the amounts before and after. Employers can't change or remove these records.</p></div>
      <div id="prBody" style="margin-top:14px"><div class="wpa-empty">Loading…</div></div>`;
    el.querySelectorAll("[data-p]").forEach((b) => b.onclick = () => { part = b.dataset.p; load(KEY, host); });
    try {
      const [l, b] = await Promise.all([call(`log?days=${days}${biz ? "&biz=" + encodeURIComponent(biz) : ""}${action ? "&action=" + action : ""}`), call("businesses")]);
      LOG = l.rows; BIZ = b.rows;
      part === "log" ? drawLog() : drawBiz();
    } catch (e) { el.querySelector("#prBody").innerHTML = `<div class="wpa-empty">${esc(e.message)}</div>`; }
  }
  function drawLog() {
    const b = host.querySelector("#prBody");
    const rows = LOG.filter((r) => !q || [r.biz_name, r.emp_name, r.actor_email, r.reason, r.summary].join(" ").toLowerCase().includes(q.toLowerCase()));
    const n = (a) => LOG.filter((r) => r.action === a).length;
    b.innerHTML = `<div class="pr-k"><div><b>${n("run_created")}</b><span>Pay runs saved</span></div><div><b>${n("stub_created")}</b><span>Pay stubs created</span></div><div><b>${n("stub_edited")}</b><span>Pay stubs edited</span></div><div><b>${n("stub_deleted")}</b><span>Pay stubs deleted</span></div><div><b>${BIZ.length}</b><span>Businesses</span></div></div>
      <div class="pr-bar">
        <select id="prDays">${[7, 30, 90, 365, 3650].map((d) => `<option value="${d}"${d === days ? " selected" : ""}>${d === 3650 ? "All time" : "Last " + d + " days"}</option>`).join("")}</select>
        <select id="prBiz"><option value="">All businesses</option>${BIZ.map((x) => `<option value="${esc(x.id)}"${x.id === biz ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <select id="prAct"><option value="">All changes</option>${Object.entries(ACT).map(([k, [l]]) => `<option value="${k}"${k === action ? " selected" : ""}>${l}</option>`).join("")}</select>
        <input id="prQ" placeholder="Search employee, email, reason" value="${esc(q)}" style="min-width:220px">
      </div>
      <div class="pr-box"><table class="pr-t"><thead><tr><th>When</th><th>Change</th><th>Business</th><th>Employee</th><th>Pay date</th><th>By</th><th>Reason</th><th>Amounts</th></tr></thead><tbody>
      ${rows.map((r) => { const a = ACT[r.action] || [r.action, "info"]; return `<tr class="r" data-id="${esc(r.id)}"><td>${esc(when(r.t))}</td><td><span class="pr-pill ${a[1]}">${esc(a[0])}</span></td><td>${esc(r.biz_name || "")}</td><td>${esc(r.emp_name || "")}</td><td>${esc(day(r.pay_date))}</td><td>${esc(r.actor_email || "")}</td><td>${esc(r.reason || "")}</td><td>${esc(r.summary || "")}</td></tr>`; }).join("") || `<tr><td colspan="8" class="pr-note">Nothing in this period.</td></tr>`}
      </tbody></table></div><p class="pr-note">Times are Alberta time. Click a row to see the pay stub before and after.</p>`;
    b.querySelector("#prDays").onchange = (e) => { days = +e.target.value; load(KEY, host); };
    b.querySelector("#prBiz").onchange = (e) => { biz = e.target.value; load(KEY, host); };
    b.querySelector("#prAct").onchange = (e) => { action = e.target.value; load(KEY, host); };
    b.querySelector("#prQ").oninput = (e) => { q = e.target.value; const pos = e.target.selectionStart; drawLog(); const i = host.querySelector("#prQ"); i.focus(); i.setSelectionRange(pos, pos); };
    b.querySelectorAll("tr.r").forEach((tr) => tr.onclick = () => detail(tr.dataset.id));
  }
  function drawBiz() {
    const b = host.querySelector("#prBody");
    b.innerHTML = `<div class="pr-box"><table class="pr-t"><thead><tr><th>Business</th><th>Owner account</th><th>Employees</th><th>Pay runs</th><th>Pay stubs</th><th>Edited</th><th>Deleted</th><th>Last pay date</th><th>Added</th></tr></thead><tbody>
      ${BIZ.map((x) => `<tr class="r" data-biz="${esc(x.id)}"><td>${esc(x.name)}</td><td>${esc(x.owner_email || "")}</td><td>${x.employees}</td><td>${x.runs}</td><td>${x.stubs}</td><td>${x.edited || ""}</td><td>${x.deleted_stubs || ""}</td><td>${esc(day(x.last_pay))}</td><td>${esc(when(x.created))}</td></tr>`).join("") || `<tr><td colspan="9" class="pr-note">No businesses yet.</td></tr>`}
      </tbody></table></div><p class="pr-note">Click a business to see its change log.</p>`;
    b.querySelectorAll("tr.r").forEach((tr) => tr.onclick = () => { biz = tr.dataset.biz; part = "log"; load(KEY, host); });
  }
  async function detail(id) {
    const m = document.createElement("div"); m.className = "pr-m"; m.innerHTML = `<div>Loading…</div>`; document.body.appendChild(m);
    m.onclick = (e) => { if (e.target === m || e.target.closest("[data-x]")) m.remove(); };
    try {
      const { row: r } = await call("log-item?id=" + encodeURIComponent(id));
      const a = ACT[r.action] || [r.action, "info"];
      const bf = r.beforeFig, af = r.afterFig;
      const figs = (bf || af) ? `<table class="pr-t"><thead><tr><th>Amount</th>${bf ? "<th>Before</th>" : ""}${af ? "<th>After</th>" : ""}</tr></thead><tbody>${FIG.map(([k, l]) => { const ch = bf && af && Math.abs(bf[k] - af[k]) >= 0.005; return `<tr><td>${l}</td>${bf ? `<td>${money(bf[k])}</td>` : ""}${af ? `<td class="${ch ? "pr-ch" : ""}">${money(af[k])}</td>` : ""}</tr>`; }).join("")}</tbody></table>` : "";
      const IN = { regHours: "Regular hours", otHours: "Overtime hours", statHours: "Holiday hours", vacTakenPay: "Vacation taken $", bonus: "Bonus $", otherTaxable: "Other taxable $", afterTax: "One-time deduction $" };
      const inputs = (d) => d && d.input ? Object.entries(d.input).filter(([k]) => IN[k]).map(([k, v]) => `${IN[k]} ${v === "" || v == null ? 0 : v}`).join(", ") : "";
      m.firstElementChild.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><h3 style="margin:0"><span class="pr-pill ${a[1]}">${esc(a[0])}</span> ${esc(r.emp_name || r.biz_name || "")}</h3><button class="dl" data-x>Close</button></div>
        <div class="pr-note">${esc(when(r.t))} · ${esc(r.biz_name || "")} · pay date ${esc(day(r.pay_date))} · by ${esc(r.actor_email || "")} (${esc(r.actor_role || "")}) · IP ${esc(r.ip || "–")}</div>
        ${r.reason ? `<div><b>Reason:</b> ${esc(r.reason)}</div>` : ""}
        <div><b>Summary:</b> ${esc(r.summary || "")}</div>
        ${figs}
        ${r.before ? `<div class="pr-note"><b>Inputs before:</b> ${esc(inputs(r.before))}</div>` : ""}${r.after ? `<div class="pr-note"><b>Inputs after:</b> ${esc(inputs(r.after))}</div>` : ""}
        ${r.after && r.after.overrides ? `<div class="pr-note"><b>Amounts corrected by hand:</b> ${esc(Object.entries(r.after.overrides).map(([k, v]) => ({ cpp: "CPP", cpp2: "CPP2", ei: "EI", fedTax: "Federal tax", provTax: "Alberta tax", afterTax: "Other deduction" }[k] || k) + " " + money(v)).join(", "))}</div>` : ""}
        <details><summary class="pr-note" style="cursor:pointer">Full record (JSON)</summary>${r.before ? `<p class="pr-note">Before</p><pre>${esc(JSON.stringify(r.before, null, 2))}</pre>` : ""}${r.after ? `<p class="pr-note">After</p><pre>${esc(JSON.stringify(r.after, null, 2))}</pre>` : ""}</details>
        <div class="pr-note">Browser: ${esc(r.ua || "")}</div>`;
    } catch (e) { m.firstElementChild.innerHTML = `<div>${esc(e.message)}</div><button class="dl" data-x>Close</button>`; }
  }
  window.WPPayrollAdmin = { load };
})();
