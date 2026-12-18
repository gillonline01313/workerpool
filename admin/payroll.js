/* Admin → Payroll. Two parts:
   • Change log: every pay run and pay stub created, edited or deleted in the employer payroll portal (/tools/payroll/employer/),
     with who, when, IP, the reason given, and the amounts before and after.
   • Admin actions on a log row: edit or delete the pay stub, undo an employer's edit, restore a deleted pay stub or pay run,
     delete a pay run. Edits recalculate with /tools/payroll/engine.js (loaded on first use). Every admin action is logged too.
   • Businesses: every business running payroll, its owner and counts.
   Loaded by admin/index.html. API: /api/payroll/admin/* (x-admin-key). */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TZ = "America/Edmonton";
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { timeZone: TZ, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const day = (s) => s ? new Date(String(s).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "–";
  const money = (x) => x == null ? "–" : "$" + (+x).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ACT = { business_created: ["Business added", "info"], run_created: ["Pay run saved", "ok"], stub_created: ["Pay stub created", "ok"], stub_edited: ["Pay stub edited", "warn"],
    stub_deleted: ["Pay stub deleted", "bad"], run_deleted: ["Pay run deleted", "bad"], run_replaced: ["Pay run replaced", "warn"], run_edited: ["Pay run edited", "warn"],
    stub_reverted: ["Change undone", "info"], stub_restored: ["Pay stub restored", "ok"], run_restored: ["Pay run restored", "ok"] };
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
.pr-ch{color:#b42318;font-weight:700}.pr-note{color:var(--muted);font-size:.82rem}
.pr-act{border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px}.pr-act h4{margin:0}
.pr-btns{display:flex;gap:8px;flex-wrap:wrap}.pr-btns button,.pr-m .pr-b{font:inherit;font-weight:650;padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}
.pr-btns button.danger{border-color:#e6a39b;color:#b42318}.pr-btns button.main,.pr-m .pr-b.main{background:var(--accent);border-color:var(--accent);color:#fff}
.pr-m input[type=text],.pr-m input[type=number]{font:inherit;padding:7px 9px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--fg);width:100%;box-sizing:border-box}
.pr-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.pr-g label{display:flex;flex-direction:column;gap:3px;font-size:.78rem;color:var(--muted)}
.pr-err{color:#b42318;font-weight:650;min-height:1em}.pr-ok{color:#24613d;font-weight:650}`;
  let KEY = "", host = null, part = "log", days = 90, biz = "", action = "", q = "", LOG = [], BIZ = [];

  async function call(path, body) {
    const r = await fetch("/api/payroll/admin/" + path, body ? { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify(body) } : { headers: { "x-admin-key": KEY } });
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error(j.error || "Request failed"); return j;
  }
  async function load(key, el) {
    KEY = key; host = el;
    if (!document.getElementById("prCss")) { const s = document.createElement("style"); s.id = "prCss"; s.textContent = css; document.head.appendChild(s); }
    el.innerHTML = `<div class="wpa-card wide" style="gap:10px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
      <h3 style="margin:0">Payroll</h3><div class="pr-seg"><button data-p="log" aria-pressed="${part === "log"}">Change log</button><button data-p="biz" aria-pressed="${part === "biz"}">Businesses</button></div></div>
      <p class="sub" style="margin:0">Every pay run and pay stub saved, edited or deleted in the <a href="/tools/payroll/employer/" target="_blank" rel="noopener">employer payroll portal</a>, with the employer's account, IP, reason and the amounts before and after. Employers can't change or remove these records. Open a row to edit or delete that pay stub, undo the employer's change, or restore what was deleted; your changes are logged as <b>WorkerPool admin</b>.</p></div>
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
        <button id="prCsv" class="pr-b" title="Download the rows shown as a spreadsheet (CSV)">⬇ Download log (CSV)</button>
      </div>
      <div class="pr-box"><table class="pr-t"><thead><tr><th>When</th><th>Change</th><th>Business</th><th>Employee</th><th>Pay date</th><th>By</th><th>Reason</th><th>Amounts</th></tr></thead><tbody>
      ${rows.map((r) => { const a = ACT[r.action] || [r.action, "info"]; return `<tr class="r" data-id="${esc(r.id)}"><td>${esc(when(r.t))}</td><td><span class="pr-pill ${a[1]}">${esc(a[0])}</span></td><td>${esc(r.biz_name || "")}</td><td>${esc(r.emp_name || "")}</td><td>${esc(day(r.pay_date))}</td><td>${esc(r.actor_email || "")}</td><td>${esc(r.reason || "")}</td><td>${esc(r.summary || "")}</td></tr>`; }).join("") || `<tr><td colspan="8" class="pr-note">Nothing in this period.</td></tr>`}
      </tbody></table></div><p class="pr-note">Times are Alberta time. Click a row to see the pay stub before and after, and to edit, delete, undo or restore it.</p>`;
    b.querySelector("#prDays").onchange = (e) => { days = +e.target.value; load(KEY, host); };
    b.querySelector("#prBiz").onchange = (e) => { biz = e.target.value; load(KEY, host); };
    b.querySelector("#prAct").onchange = (e) => { action = e.target.value; load(KEY, host); };
    b.querySelector("#prQ").oninput = (e) => { q = e.target.value; const pos = e.target.selectionStart; drawLog(); const i = host.querySelector("#prQ"); i.focus(); i.setSelectionRange(pos, pos); };
    b.querySelectorAll("tr.r").forEach((tr) => tr.onclick = () => detail(tr.dataset.id));
    b.querySelector("#prCsv").onclick = () => csv(rows);
  }
  function csv(rows) {
    const cell = (v) => { const t = String(v ?? ""); return /[",\n\r]/.test(t) || /^[=+\-@]/.test(t) ? '"' + (/^[=+\-@]/.test(t) ? "'" : "") + t.replace(/"/g, '""') + '"' : t; };
    const head = ["When (Alberta time)", "Change", "Business", "Employee", "Pay date", "By", "Role", "Reason", "Amounts", "IP"];
    const lines = [head.join(",")].concat(rows.map((r) => [when(r.t), (ACT[r.action] || [r.action])[0], r.biz_name, r.emp_name, r.pay_date ? String(r.pay_date).slice(0, 10) : "", r.actor_email, r.actor_role, r.reason, r.summary, r.ip].map(cell).join(",")));
    const bizName = biz ? (BIZ.find((x) => x.id === biz) || {}).name || "" : "";
    const name = `Payroll change log${bizName ? " - " + bizName.replace(/[^\p{L}\p{N} ._-]/gu, "") : ""} - ${new Date().toISOString().slice(0, 10)}.csv`;
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast(`Downloaded ${rows.length} row${rows.length === 1 ? "" : "s"}.`);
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
        <div class="pr-note">Browser: ${esc(r.ua || "")}</div>
        ${downloads(r)}
        ${actions(r)}`;
      wire(m, r); wireDl(m, r);
    } catch (e) { m.firstElementChild.innerHTML = `<div>${esc(e.message)}</div><button class="dl" data-x>Close</button>`; }
  }
  /* ---------- downloads: the pay stub sheet (print or save as PDF), as it is now or as this log entry recorded it ---------- */
  function downloads(r) {
    const b = [];
    if (r.stub_id) {
      if (r.stubNow) b.push(`<button data-dl="now">${r.stubNow.deleted ? "Pay stub (as when deleted)" : "Pay stub as it is now"}</button>`);
      if (r.before && !(r.stubNow && r.stubNow.deleted && r.action === "stub_deleted")) b.push(`<button data-dl="before">Pay stub before this change</button>`);
      if (r.after && !(r.stubNow && r.stubNow.same)) b.push(`<button data-dl="after">Pay stub after this change</button>`);
    }
    if (r.run_id && r.runNow) b.push(`<button data-dl="run">Whole pay run${r.runNow.deleted ? " (as when deleted)" : ""}</button>`);
    if (!b.length) return "";
    return `<div class="pr-act"><h4>Download</h4><div class="pr-note">Opens the pay stub sheet: choose <b>Save as PDF</b> or print.</div><div class="pr-btns">${b.join("")}</div><div class="pr-err" data-dlerr></div></div>`;
  }
  function wireDl(m, r) {
    m.querySelectorAll("[data-dl]").forEach((btn) => btn.onclick = async () => {
      const err = m.querySelector("[data-dlerr]"); err.textContent = "";
      const w = window.open("", "_blank"); // opened on the tap so it isn't blocked as a pop-up
      if (w) w.document.write("<p style='font-family:sans-serif;padding:20px'>Preparing the pay stub…</p>");
      try {
        const kind = btn.dataset.dl;
        const [j] = await Promise.all([call(kind === "run" ? "sheets?run=" + encodeURIComponent(r.run_id) : "sheets?stub=" + encodeURIComponent(r.stub_id)), loadEngine()]);
        let stubs = j.stubs;
        if (kind === "before" || kind === "after") { const v = kind === "before" ? r.before : r.after; stubs = stubs.map((x) => Object.assign({}, x, { emp: v.emp || x.emp, input: v.input || {}, res: v.res || {}, revised: kind === "after" && r.action !== "stub_created" ? r.t : null })); }
        if (!stubs.length) throw new Error("There's no pay stub in this pay run to download.");
        const label = kind === "before" ? "Before the change of " + when(r.t) : kind === "after" ? "After the change of " + when(r.t) : stubs[0].deleted ? "Deleted " + when(stubs[0].deleted) : "";
        sheetWindow(w, j, stubs, label, `${(j.biz && j.biz.name) || "Payroll"} - ${kind === "run" ? "pay run" : stubs[0].emp.first || "pay stub"} - ${j.run.payDate}`);
      } catch (x) { if (w) w.close(); err.textContent = x.message; }
    });
  }
  function sheetWindow(w, j, stubs, label, title) {
    const U = window.WP_PAY_UI;
    const html = stubs.map((it) => { const e = j.employees[it.empId] || {};
      const ytd = U.ytdBefore(j.all.filter((x) => x.empId === it.empId), j.run.payDate, e.opening || (it.emp || {}).ytd, e.opening ? e.openingYear : (it.emp || {}).ytdYear, it.id);
      return U.stubHTML(j.run, Object.assign({}, it, { ytdBefore: ytd })); }).join("");
    const doc = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
      <link rel="stylesheet" href="${location.origin}/tools/payroll/payroll.css?v=4">
      <style>body{background:#fff;margin:0;padding:16px}.sheet{max-width:820px;margin:0 auto 18px;break-after:page}.bar{max-width:820px;margin:0 auto 14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-family:sans-serif}
      .bar button{font:inherit;font-weight:650;padding:9px 16px;border-radius:10px;border:0;background:#3f7a72;color:#fff;cursor:pointer}.tag{color:#8a5a00;font-weight:700}@media print{.bar{display:none}body{padding:0}}</style></head>
      <body><div class="bar"><button onclick="print()">Save as PDF or print</button>${label ? `<span class="tag">${esc(label)}</span>` : ""}<span style="color:#666">From Admin → Payroll</span></div>
      ${label ? html.replace(/<article class="sheet">/g, `<article class="sheet"><div class="tag" style="margin-bottom:8px">${esc(label)}</div>`) : html}
      <script>window.addEventListener("load",function(){setTimeout(function(){print()},300)})<\/script></body></html>`;
    if (!w) { // pop-ups blocked: download the sheet as a file instead
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([doc], { type: "text/html" })); a.download = title.replace(/[^\p{L}\p{N} ._-]/gu, "") + ".html"; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1000); return;
    }
    w.document.open(); w.document.write(doc); w.document.close();
  }

  /* ---------- admin actions ---------- */
  function actions(r) {
    const sn = r.stubNow, rn = r.runNow, btn = [];
    if (sn) {
      if (sn.deleted) btn.push(`<button class="main" data-a="stub-restore">Restore this pay stub</button>`);
      else {
        btn.push(`<button class="main" data-a="edit">Edit pay stub</button>`);
        if (r.before && (r.action === "stub_edited" || r.action === "stub_reverted")) btn.push(`<button data-a="stub-revert">Undo this change</button>`);
        btn.push(`<button class="danger" data-a="stub-delete">Delete pay stub</button>`);
      }
    }
    if (rn && !r.stub_id) {
      if (rn.deleted) btn.push(`<button class="main" data-a="run-restore">Restore this pay run</button>`);
      else btn.push(`<button class="danger" data-a="run-delete">Delete whole pay run</button>`);
    }
    if (!btn.length) return "";
    const state = sn ? (sn.deleted ? `This pay stub is deleted now (${esc(when(sn.deleted))}).` : `This pay stub now: gross ${money(sn.gross)}, net ${money(sn.net)}${sn.same ? " (as shown under After)" : r.after ? " (changed again since this entry)" : ""}.`)
      : rn ? (rn.deleted ? `This pay run is deleted now.` : `This pay run is live.`) : "";
    return `<div class="pr-act"><h4>Admin actions</h4><div class="pr-note">${state} The employer and employee portals show the change at once, and it's added to this log as WorkerPool admin.</div>
      <div class="pr-btns">${btn.join("")}</div>
      <div data-confirm hidden><label class="pr-note" style="display:flex;flex-direction:column;gap:4px">Reason <small>(required, kept in the change log)</small><input type="text" data-reason maxlength="500" placeholder="e.g. Employer entered the wrong hours"></label>
        <div class="pr-btns" style="margin-top:8px"><button class="main" data-go></button><button data-cancel>Cancel</button></div></div>
      <div class="pr-err" data-err></div></div>`;
  }
  const LBL = { "stub-delete": "Delete pay stub", "stub-restore": "Restore pay stub", "stub-revert": "Undo this change", "run-delete": "Delete pay run", "run-restore": "Restore pay run" };
  function wire(m, r) {
    const box = m.querySelector(".pr-act"); if (!box) return;
    const cf = box.querySelector("[data-confirm]"), err = box.querySelector("[data-err]");
    let pending = null;
    box.addEventListener("click", async (e) => {
      const a = e.target.closest("[data-a]");
      if (a) {
        err.textContent = "";
        if (a.dataset.a === "edit") return editStub(r.stub_id, m);
        pending = a.dataset.a; cf.hidden = false; cf.querySelector("[data-go]").textContent = LBL[pending];
        cf.querySelector("[data-go]").className = /delete/.test(pending) ? "danger" : "main"; cf.querySelector("[data-reason]").focus(); return;
      }
      if (e.target.closest("[data-cancel]")) { cf.hidden = true; pending = null; return; }
      if (e.target.closest("[data-go]") && pending) {
        const reason = cf.querySelector("[data-reason]").value.trim();
        if (reason.length < 3) { err.textContent = "Enter the reason."; return; }
        const body = { reason }; if (pending === "stub-revert") body.logId = r.id; else body.id = pending.startsWith("run") ? r.run_id : r.stub_id;
        e.target.disabled = true;
        try { await call(pending, body); m.remove(); await load(KEY, host); toast(LBL[pending] + ": done."); }
        catch (x) { err.textContent = x.message; e.target.disabled = false; }
      }
    });
  }
  function toast(t) { const d = document.createElement("div"); d.textContent = t; d.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#24613d;color:#fff;padding:10px 16px;border-radius:12px;z-index:90;font-weight:650"; document.body.appendChild(d); setTimeout(() => d.remove(), 3000); }
  let engine = null;
  function loadEngine() {
    if (window.WP_PAYROLL && window.WP_PAY_UI) return Promise.resolve();
    if (engine) return engine;
    const add = (src) => new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("The payroll calculator didn't load. Refresh and try again.")); document.head.appendChild(s); });
    return (engine = add("/tools/payroll/engine.js?v=2").then(() => add("/tools/payroll/stub.js?v=1")));
  }
  const OVR = [["cpp", "CPP"], ["cpp2", "CPP2"], ["ei", "EI"], ["fedTax", "Federal income tax"], ["provTax", "Alberta income tax"], ["afterTax", "Other deduction (after tax)"]];
  const INP = [["regHours", "Regular hours"], ["otHours", "Overtime hours"], ["statHours", "Holiday pay hours"], ["vacTakenPay", "Vacation pay taken ($)"], ["bonus", "Bonus ($)"], ["otherTaxable", "Other taxable ($)"], ["afterTax", "One-time deduction ($)"]];
  async function editStub(stubId, parent) {
    const m = document.createElement("div"); m.className = "pr-m"; m.style.zIndex = 85; m.innerHTML = `<div>Loading…</div>`; document.body.appendChild(m);
    const close = () => m.remove();
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-x]")) close(); });
    let j;
    try { [j] = await Promise.all([call("stub?id=" + encodeURIComponent(stubId)), loadEngine()]); }
    catch (e) { m.firstElementChild.innerHTML = `<div>${esc(e.message)}</div><button class="pr-b" data-x>Close</button>`; return; }
    const E = window.WP_PAYROLL, U = window.WP_PAY_UI, num = U.num;
    const st = j.stub, run = j.run || {}, biz = j.biz || {};
    const d = st.data || {}, emp = JSON.parse(JSON.stringify(d.emp || {}));
    const inp = Object.assign({ regHours: "", otHours: "", statHours: "", vacTakenPay: "", bonus: "", otherTaxable: "", afterTax: "" }, d.input || {});
    const orig = d.res || {}, ov = {}, eiF = num(biz.eiFactor) || 1.4;
    const opts = { province: biz.province || "AB", freq: run.freq || "biweekly", employerEiFactor: eiF };
    const ytd = U.ytdBefore(j.others || [], st.pay_date, biz.opening || emp.ytd, biz.opening ? biz.openingYear : emp.ytdYear, st.id);
    let res = JSON.parse(JSON.stringify(orig));
    const cur = () => {
      const r = JSON.parse(JSON.stringify(res));
      OVR.forEach(([k]) => { if (ov[k] !== "" && ov[k] != null && isFinite(+ov[k])) r[k] = E.R2(+ov[k]); });
      r.tax = E.R2(num(r.fedTax) + num(r.provTax) + num(r.extraTax));
      r.totalDed = E.R2(num(r.cpp) + num(r.cpp2) + num(r.ei) + r.tax + num(r.rrsp) + num(r.union) + num(r.afterTax));
      r.net = E.R2(num(r.gross) - r.totalDed);
      r.employer = { cpp: num(r.cpp), cpp2: num(r.cpp2), ei: E.R2(num(r.ei) * eiF) }; r.employer.total = E.R2(r.employer.cpp + r.employer.cpp2 + r.employer.ei);
      r.remit = E.R2(num(r.cpp) + num(r.cpp2) + num(r.ei) + r.tax + r.employer.total);
      return r;
    };
    const isSal = emp.payType === "salary";
    const f = (attr, k, l, v, ph) => `<label>${l}<input type="number" step="0.01" data-${attr}="${k}" value="${esc(v ?? "")}" placeholder="${esc(ph || "")}"></label>`;
    m.firstElementChild.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><h3 style="margin:0">Edit pay stub: ${esc(U.empName(emp))}</h3><button class="pr-b" data-x>Close</button></div>
      <div class="pr-note">${esc(biz.name || "")} · pay date ${esc(day(st.pay_date))} · ${esc(run.freq || "")}. Change the hours or pay and press <b>Recalculate</b> (CRA formulas, with this employee's year-to-date), or correct an amount by hand.</div>
      <div class="pr-g">${isSal ? f("p", "salary", "Annual salary ($)", emp.salary) : f("p", "rate", "Hourly rate ($)", emp.rate)}
        ${INP.map(([k, l]) => f("i", k, l, inp[k])).join("")}
        ${f("p", "vacPct", "Vacation pay %", emp.vacPct)}${f("p", "tdFed", "TD1 federal claim ($)", emp.tdFed, "Basic")}${f("p", "tdProv", "TD1AB claim ($)", emp.tdProv, "Basic")}</div>
      <div class="pr-btns"><button data-recalc>Recalculate</button></div>
      <div class="pr-note"><b>Correct an amount by hand</b> (leave empty to keep the calculated amount)</div>
      <div class="pr-g">${OVR.map(([k, l]) => f("o", k, l, "")).join("")}</div>
      <div data-prev></div>
      <label class="pr-note" style="display:flex;flex-direction:column;gap:4px">Reason <small>(required, kept in the change log)</small><input type="text" data-reason maxlength="500" placeholder="e.g. Hours corrected from timesheet"></label>
      <div class="pr-err" data-err></div>
      <div class="pr-btns"><button class="main" data-save>Save changes</button><button data-x>Cancel</button></div>`;
    const fill = () => OVR.forEach(([k]) => { m.querySelector(`[data-o="${k}"]`).placeholder = (+res[k] || 0).toFixed(2); });
    const prev = () => { const r = cur(); const row = (l, k) => `<tr><td>${l}</td><td>${money(orig[k])}</td><td class="${Math.abs(num(orig[k]) - num(r[k])) >= 0.005 ? "pr-ch" : ""}">${money(r[k])}</td></tr>`;
      m.querySelector("[data-prev]").innerHTML = `<table class="pr-t"><thead><tr><th>Amount</th><th>Now</th><th>After saving</th></tr></thead><tbody>${row("Gross", "gross")}${row("CPP", "cpp")}${row("CPP2", "cpp2")}${row("EI", "ei")}${row("Income tax", "tax")}${row("Deductions", "totalDed")}${row("Net pay", "net")}${row("Remittance", "remit")}</tbody></table>`; };
    fill(); prev();
    m.addEventListener("input", (e) => { const t = e.target; if (t.dataset.i) inp[t.dataset.i] = t.value; if (t.dataset.p) emp[t.dataset.p] = t.value; if (t.dataset.o != null && t.dataset.o !== "") { ov[t.dataset.o] = t.value; prev(); } });
    m.addEventListener("click", async (e) => {
      const err = m.querySelector("[data-err]");
      if (e.target.closest("[data-recalc]")) {
        try { res = E.calcPay(emp, inp, ytd, opts); } catch (x) { err.textContent = x.message; return; }
        OVR.forEach(([k]) => { ov[k] = ""; m.querySelector(`[data-o="${k}"]`).value = ""; }); fill(); prev(); return;
      }
      if (e.target.closest("[data-save]")) {
        const reason = m.querySelector("[data-reason]").value.trim();
        if (reason.length < 3) { err.textContent = "Enter the reason for the change."; return; }
        const changed = OVR.filter(([k]) => ov[k] !== "" && ov[k] != null).map(([k]) => k), fin = cur();
        const prevOv = d.overrides && !changed.length && JSON.stringify(res) === JSON.stringify(orig) ? d.overrides : null;
        e.target.disabled = true;
        try {
          await call("stub-edit", { id: st.id, version: st.version, reason, data: { emp, input: inp, res: fin, overrides: changed.length ? Object.fromEntries(changed.map((k) => [k, fin[k]])) : prevOv } });
          close(); if (parent) parent.remove(); await load(KEY, host); toast("Pay stub saved.");
        } catch (x) { err.textContent = x.message; e.target.disabled = false; }
      }
    });
  }
  window.WPPayrollAdmin = { load };
})();
