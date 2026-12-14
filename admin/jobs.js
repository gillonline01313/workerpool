/* Admin → Job Network. Posters, ads, applications, live prices, promo codes, exports, and the four boards' traffic.
   Company-name counts are for this console only. They are not shown to the poster.
   Portal analytics read jn_visits only. They do not use WorkerPool's own visits. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const money = (c) => "$" + ((Number(c) || 0) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const NAMES = { newcomer: "Newcomers", youth: "Youth", aboriginal: "Indigenous / Aboriginal", jobsforall: "Jobs For All" };
  const BOARDS = { newcomer: "Newcomer Jobs Pool", youth: "Youth Jobs Pool", aboriginal: "Aboriginal Jobs Pool", jobsforall: "Jobs For All Pool" };
  const MAIL = { newcomer: "info@newcomerjobspool.ca", youth: "info@youthjobspool.ca", aboriginal: "info@aboriginaljobspool.ca", jobsforall: "info@jobsforallpool.ca" };
  const HOSTS = { newcomer: "newcomerjobspool.ca", youth: "youthjobspool.ca", aboriginal: "aboriginaljobspool.ca", jobsforall: "jobsforallpool.ca" };
  const PROVS = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];
  const board = document.body?.dataset.board || "";
  let KEY = "", body = null, view = "overview", D = null, q = "", iq = "", editing = null, appEdit = null;
  let jobs = [], apps = [], plans = null, promos = [], analytics = null;
  let jobF = { q: "", portal: "", status: "", company: "", province: "", noc: "", from: "", to: "" };
  let logF = { q: "", portal: "", action: "", actor: "", from: "", to: "" }, logRows = [];
  let appF = { q: "", portal: "", status: "", job: "", from: "", to: "" };
  let anPortal = board || "all", anDays = 7, anBots = false, promoEdit = null;

  async function call(path, opts = {}) {
    const r = await fetch("/api/jobs/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }

  function qs(obj) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(obj)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? "?" + s : "";
  }

  async function download(kind, query) {
    const r = await fetch("/api/jobs/admin/export/" + kind + (query || ""), { headers: { "x-admin-key": KEY } });
    if (!r.ok) {
      let j = {};
      try { j = await r.json(); } catch { /* csv or empty */ }
      throw new Error(j.error || "Download failed");
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = kind + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function getFile(path, name) {
    const r = await fetch("/api/jobs/admin/" + path, { headers: { "x-admin-key": KEY } });
    if (!r.ok) { let j = {}; try { j = await r.json(); } catch { /* not json */ } throw new Error(j.error || "Download failed"); }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const ACTIONS = { created: "Created", edited: "Edited", published: "Published", ended: "Ended by poster", status: "Status changed", expired: "Expired", deleted: "Deleted" };
  function changeList(changes) {
    if (!changes || !changes.length) return `<span class="sub">—</span>`;
    return changes.map((c) => `<div style="margin:2px 0"><b>${esc(c.label)}</b>: <span style="text-decoration:line-through;opacity:.7">${esc(String(c.from).slice(0, 160)) || "(empty)"}</span> → ${esc(String(c.to).slice(0, 160)) || "(empty)"}</div>`).join("");
  }
  // Full ad + its change history, in a dialog. Used from Overview → Ads and Jobs.
  async function viewAd(id) {
    const j = await call("ad?id=" + encodeURIComponent(id));
    const a = j.ad;
    const rows = [["Board", NAMES[a.portal_slug] || a.portal_slug], ["Status", a.status], ["Company", a.company_name], ["Business address", a.business_address], ["Job title", a.title],
      ["Location", [a.city, a.province].filter(Boolean).join(", ")], ["Other locations", a.locations], ["NOC / TEER", [a.noc, a.teer].filter(Boolean).join(" / ")], ["Stream", a.stream],
      ["Wage", [a.wage_amount, a.wage_unit].filter(Boolean).join(" per ")], ["Hours per week", a.hours_week], ["Terms", [a.employment_type, a.permanence].filter(Boolean).join(", ")],
      ["Language", a.language], ["Education", a.education], ["Experience", a.experience], ["Benefits", a.benefits], ["Duties", a.duties],
      ["Contact", [a.contact_name, a.contact_email, a.contact_phone].filter(Boolean).join(" · ")], ["How to apply", a.apply_method],
      ["Published", a.published_at], ["Expires", a.expires_at], ["Ended", a.ended_at], ["Poster account", [a.employer_name, a.employer_email].filter(Boolean).join(" · ")], ["Ad ID", a.id]];
    let d = document.getElementById("jnAdDlg");
    if (!d) { d = document.createElement("dialog"); d.id = "jnAdDlg"; d.style.cssText = "max-width:820px;width:92vw;border:1px solid var(--line);border-radius:16px;background:var(--surface);color:var(--fg);padding:18px"; document.body.appendChild(d); }
    d.innerHTML = `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h3 style="margin:0">${esc(a.title || "Ad")}</h3>
        <div><button type="button" class="dl" id="jnAdPdf">Download PDF</button> <button type="button" class="dl" id="jnAdClose">Close</button></div></div>
      <div class="wpa-tbl" style="margin-top:10px"><table><tbody>${rows.filter(([, v]) => v).map(([k, v]) => `<tr><th style="text-align:left;width:170px;vertical-align:top">${esc(k)}</th><td style="white-space:pre-wrap">${esc(v)}</td></tr>`).join("")}</tbody></table></div>
      <h3 style="margin:16px 0 6px">Change history</h3>
      ${j.log.length ? `<div class="wpa-tbl"><table><thead><tr><th>When</th><th>What happened</th><th>Who</th><th>What changed</th></tr></thead><tbody>
        ${j.log.map((e) => `<tr><td style="white-space:nowrap">${when(e.at)}</td><td>${esc(ACTIONS[e.action] || e.action)}</td><td>${esc(e.actor || e.actor_kind)}</td><td>${changeList(e.changes)}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="wpa-empty">No changes recorded yet. Recording started on December 12, 2026.</div>`}`;
    d.querySelector("#jnAdClose").onclick = () => d.close();
    d.querySelector("#jnAdPdf").onclick = () => getFile("ads-pdf?id=" + encodeURIComponent(a.id), `job-ad-${a.id.slice(0, 8)}.pdf`).catch(showErr);
    d.showModal();
  }

  function drawLog(main) {
    const acts = [["", "Any change"], ...Object.entries(ACTIONS)];
    main.innerHTML = `<div class="wpa-card wide"><h3>Ad change log</h3>
      <p class="sub" style="margin:0 0 8px">Every change to every ad: what changed (before → after), when, and who made it (the poster's email, Admin, or the system for payments and expiry). Entries can't be edited and stay after an ad is deleted.</p>
      ${filters("jnLogFilter", [
        { key: "q", label: "Search", placeholder: "Title, company, email, text", width: 200 },
        { key: "portal", label: "Board", options: [["", "Any board"], ...Object.entries(NAMES)] },
        { key: "action", label: "Change", options: acts },
        { key: "actor", label: "Who", options: [["", "Anyone"], ["poster", "Poster"], ["admin", "Admin"], ["system", "System"]] },
        { key: "from", label: "From", placeholder: "YYYY-MM-DD", width: 130 },
        { key: "to", label: "To", placeholder: "YYYY-MM-DD", width: 130 },
      ], logF)}
      <p style="margin:10px 0"><button type="button" class="dl" id="jnLogCsv">Download this log (CSV)</button></p>
      ${logRows.length ? `<div class="wpa-tbl"><table><thead><tr><th>When</th><th>Ad</th><th>What happened</th><th>Who</th><th>What changed</th><th></th></tr></thead><tbody>
        ${logRows.map((e) => `<tr><td style="white-space:nowrap">${when(e.at)}</td><td><b>${esc(e.title || "")}</b><br><span class="sub">${esc(e.company || "")} · ${esc(NAMES[e.portal_slug] || e.portal_slug || "")}</span></td>
          <td>${esc(ACTIONS[e.action] || e.action)}</td><td>${esc(e.actor || e.actor_kind)}</td><td>${changeList(e.changes)}</td>
          <td>${e.action === "deleted" ? "" : `<button type="button" class="dl" data-view="${esc(e.job_id)}">View ad</button>`}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="wpa-empty">No changes recorded${logF.q || logF.portal || logF.action || logF.actor || logF.from || logF.to ? " for these filters" : " yet. Recording started on December 12, 2026"}.</div>`}
    </div>`;
    main.querySelector("#jnLogFilter").onclick = () => { readFilters(main, logF); refresh().catch(showErr); };
    main.querySelector("#jnLogCsv").onclick = () => download("log", qs(logF)).catch(showErr);
    main.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => viewAd(b.dataset.view).catch(showErr));
  }

  async function load(key, el) {
    KEY = key; body = el;
    if (editing || appEdit || promoEdit) return;
    if (body.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    try { await refresh(); }
    catch (e) { body.innerHTML = `<div class="wpa-empty">Couldn't load the job network: ${esc(e.message)}</div>`; }
  }

  async function refresh() {
    if (view === "overview") {
      const [overview, inquiries] = await Promise.all([call("overview"), call("inquiries" + (iq ? "?portal=" + encodeURIComponent(iq) : ""))]);
      D = overview;
      D.inquiries = inquiries.rows || [];
    }
    else if (view === "jobs") jobs = (await call("jobs" + qs(jobF))).jobs || [];
    else if (view === "log") logRows = (await call("log" + qs(logF))).log || [];
    else if (view === "applications") apps = (await call("applications" + qs(appF))).applications || [];
    else if (view === "pricing") { plans = await call("plans"); promos = board ? (plans.promos || []) : (await call("promos")).promos || []; }
    else if (view === "analytics") analytics = await call("analytics?portal=" + encodeURIComponent(anPortal) + "&days=" + anDays + (anBots ? "&bots=1" : ""));
    draw();
  }

  function nav() {
    const items = [["overview", "Overview"], ["jobs", "Jobs"], ["applications", "Applications"], ["pricing", "Pricing & offers"], ["log", "Change log"], ["exports", "Exports"], ["analytics", board ? "Analytics" : "4-portal analytics"]];
    return `<div class="wpa-seg" style="margin-bottom:12px">${items.map(([id, label]) => `<button type="button" data-jn="${id}" aria-pressed="${view === id}">${label}</button>`).join("")}</div>`;
  }

  function draw() {
    body.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">${nav()}<div id="jnMain"></div></div>`;
    body.querySelectorAll("[data-jn]").forEach((b) => b.onclick = () => { view = b.dataset.jn; editing = null; appEdit = null; promoEdit = null; body.querySelector("#jnMain").innerHTML = `<div class="wpa-empty">Loading…</div>`; refresh().catch((e) => { body.innerHTML = `<div class="wpa-empty">${esc(e.message)}</div>`; }); });
    const main = document.getElementById("jnMain");
    if (view === "overview") drawOverview(main);
    else if (view === "jobs") drawJobs(main);
    else if (view === "applications") drawApps(main);
    else if (view === "pricing") drawPricing(main);
    else if (view === "exports") drawExports(main);
    else if (view === "log") drawLog(main);
    else drawAnalytics(main);
  }

  function drawOverview(main) {
    if (!D) { main.innerHTML = `<div class="wpa-empty">Loading…</div>`; return; }
    const f = q.trim().toLowerCase();
    const posters = D.posters.filter((p) => !f || [p.email, p.name, p.plan, ...(p.companies || [])].join(" ").toLowerCase().includes(f));
    const portals = Object.entries(D.byPortal || {}).map(([slug, n]) => `<span><b>${esc(NAMES[slug] || slug)}</b> ${n.active || 0} live · ${n.paused || 0} paused · ${n.draft || 0} draft · ${n.pending || 0} unpaid · ${n.expired || 0} ended · ${n.removed || 0} removed</span>`).join("");
    main.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
      <div class="wpa-card wide"><h3>Job Network</h3>
        <p class="sub" style="margin:0">${board ? "Payments include only direct purchases for this board. Network packages are counted in WorkerPool." : "Posters and payments across all four boards."}</p>
        <div style="display:flex;gap:18px;flex-wrap:wrap;font-size:.92rem"><span><b>${money(D.revenue_cents)}</b> paid</span><span><b>${D.paid_orders}</b> payments</span><span><b>${D.posters.length}</b> poster accounts</span><span>${D.stripe ? "Stripe: on" : "Stripe: off"}</span></div>
        <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:.85rem">${portals || ""}</div>
      </div>
      <div class="wpa-card wide"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h3>Poster accounts</h3>
        <input id="jnQ" type="search" placeholder="Email, name or company" value="${esc(q)}" style="font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:240px"></div>
        ${posters.length ? `<div class="wpa-tbl"><table><thead><tr><th>Poster</th><th>Plan</th><th>Ads</th><th>Paid</th><th>Distinct companies</th><th>Company names</th></tr></thead><tbody>
          ${posters.map((p) => `<tr><td><b>${esc(p.name)}</b><br><span class="sub">${esc(p.email)}</span></td><td>${esc(p.plan)}</td><td>${p.ads}</td><td>${money(p.paid_cents)}</td><td><b>${p.distinct_companies}</b></td><td>${(p.companies || []).map(esc).join("<br>") || "–"}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="wpa-empty">No poster accounts yet.</div>`}
      </div>
      <div class="wpa-card wide"><h3>Inquiries</h3>
        <p class="sub" style="margin:0 0 8px">Contact messages. Each one keeps the board it came from, and a reply goes out from that board's info@ address.</p>
        <div class="chat-filters" id="iqFilters" ${board?"hidden":""}>${[["","All"],["newcomer","Newcomer Jobs Pool"],["youth","Youth Jobs Pool"],["aboriginal","Aboriginal Jobs Pool"],["jobsforall","Jobs For All Pool"]].map(([k,l])=>`<button type="button" data-iq="${k}" aria-pressed="${iq===k}">${esc(l)}</button>`).join("")}</div>
        ${ (D.inquiries || []).length ? (D.inquiries).map((r) => `<article style="border:1px solid var(--line);border-radius:12px;padding:12px;margin-top:10px">
          <div><span class="chat-src" style="background:rgb(216, 6, 33)">${esc(r.portal_name || BOARDS[r.portal] || r.portal)}</span> <b>${esc(r.subject)}</b></div>
          <p class="sub" style="margin:6px 0">${esc(r.name)} · ${esc(r.email)}${r.phone ? " · " + esc(r.phone) : ""} · ${when(r.created)}${r.mailbox ? " · " + esc(r.mailbox) : (MAIL[r.portal] ? " · " + esc(MAIL[r.portal]) : "")}</p>
          <p style="white-space:pre-wrap;margin:0 0 8px">${esc(r.message)}</p>
          ${r.reply ? `<p class="sub" style="margin:0 0 8px">Reply ${esc(r.reply_status || "")}${r.reply_from ? " from " + esc(r.reply_from) : ""}: ${esc(r.reply)}${r.reply_notice ? " — " + esc(r.reply_notice) : ""}</p>` : `<div class="row"><textarea data-reply-text="${esc(r.id)}" rows="3" maxlength="8000" placeholder="Reply from ${esc(r.mailbox || MAIL[r.portal] || "info@")}" style="flex:1;min-width:220px;font:inherit;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--fg)"></textarea><button type="button" class="dl" data-reply="${esc(r.id)}" style="background:var(--accent);color:var(--surface);border-color:var(--accent)">Send reply</button></div><p class="sub" data-reply-note="${esc(r.id)}"></p>`}
        </article>`).join("") : `<div class="wpa-empty">No contact messages${iq ? " for this board" : ""} yet.</div>`}
      </div>
      <div class="wpa-card wide"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><h3>Ads</h3>
        <div><button type="button" class="dl" id="jnAllPdf">Download all ads (PDF)</button> <button type="button" class="dl" id="jnAllCsv">All ads (CSV)</button> <button type="button" class="dl" data-jn="log">Change log</button></div></div>
        ${D.jobs.length ? `<div class="wpa-tbl"><table><thead><tr><th>When</th><th>Board</th><th>Company</th><th>Title</th><th>Where</th><th>Stream</th><th>Status</th><th></th></tr></thead><tbody>
          ${D.jobs.map((j) => `<tr><td>${when(j.created)}</td><td>${esc(NAMES[j.portal_slug] || j.portal_slug)}</td><td>${esc(j.company_name)}</td><td>${esc(j.title)}</td><td>${esc([j.city, j.province].filter(Boolean).join(", "))}</td><td>${esc(j.stream)}</td><td>${esc(j.status)}</td>
            <td style="white-space:nowrap"><button type="button" class="dl" data-view="${esc(j.id)}">View</button> ${j.status === "active" ? `<button type="button" class="dl" data-mod="${esc(j.id)}" data-to="removed">Remove</button>` : (j.status === "removed" ? `<button type="button" class="dl" data-mod="${esc(j.id)}" data-to="active">Restore</button>` : "")}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="wpa-empty">No ads yet.</div>`}
      </div></div>`;
    if (!board) {
      main.insertAdjacentHTML("beforeend",`<form class="wpa-card wide" id="boardPassword">
        <h3>Board admin passwords</h3><p>Set a different password for each board. Resetting one signs out its admins.</p>
        <label>Board <select name="portal">${Object.entries(HOSTS).map(([slug,host])=>`<option value="${slug}">${host}</option>`).join("")}</select></label>
        <label>New password <input type="password" name="password" autocomplete="new-password" minlength="14" maxlength="128" required placeholder="14–128 characters"></label>
        <button type="submit" class="dl">Set password</button><p role="status"></p></form>`);
      const form = main.querySelector("#boardPassword");
      form.onsubmit = async e => {
        e.preventDefault();
        const slug = form.elements.portal.value;
        const status = form.querySelector("[role=status]");
        status.textContent="Saving…";
        try {
          await call("board-password",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(form)))});
          status.innerHTML=`Saved. <a target="_blank" rel="noopener" href="https://${HOSTS[slug]}/admin/">Open ${HOSTS[slug]} admin</a>`;
        } catch(err) { status.textContent=err.message; }
        finally { form.elements.password.value=""; }
      };
    }
    const allPdf = main.querySelector("#jnAllPdf");
    if (allPdf) allPdf.onclick = () => { allPdf.disabled = true; getFile("ads-pdf", `job-ads-${new Date().toISOString().slice(0, 10)}.pdf`).catch(showErr).finally(() => { allPdf.disabled = false; }); };
    const allCsv = main.querySelector("#jnAllCsv");
    if (allCsv) allCsv.onclick = () => download("jobs", "").catch(showErr);
    main.querySelectorAll("button[data-jn]").forEach((b) => { if (!b.closest(".wpa-seg")) b.onclick = () => { view = b.dataset.jn; refresh().catch(showErr); }; });
    const box = document.getElementById("jnQ");
    if (box) box.oninput = (e) => { q = e.target.value; drawOverview(main); };
    main.querySelectorAll("[data-iq]").forEach((b) => b.onclick = async () => { iq = b.dataset.iq; try { await refresh(); } catch (e) { b.textContent = e.message; } });
    main.querySelectorAll("[data-reply]").forEach((b) => b.onclick = async () => {
      const text = main.querySelector(`[data-reply-text="${b.dataset.reply}"]`);
      const note = main.querySelector(`[data-reply-note="${b.dataset.reply}"]`);
      b.disabled = true;
      try {
        const j = await call("inquiry-reply", { method: "POST", body: JSON.stringify({ id: b.dataset.reply, reply: text ? text.value : "" }) });
        if (note) note.textContent = j.notice || (j.sent ? "Sent." : "Saved.");
        await refresh();
      } catch (e) { if (note) note.textContent = e.message; b.disabled = false; }
    });
    main.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => viewAd(b.dataset.view).catch(showErr));
    main.querySelectorAll("[data-mod]").forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try { await call("moderate", { method: "POST", body: JSON.stringify({ id: b.dataset.mod, status: b.dataset.to }) }); await refresh(); }
      catch (e) { b.textContent = e.message; b.disabled = false; }
    });
  }

  function filters(id, fields, state) {
    return `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">${fields.filter(f=>!board || f.key!=="portal").map((f) => {
      if (f.options) return `<label style="font-size:.8rem">${esc(f.label)}<select data-f="${f.key}" style="display:block;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${f.options.map(([v, l]) => `<option value="${esc(v)}"${state[f.key] === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
      return `<label style="font-size:.8rem">${esc(f.label)}<input data-f="${f.key}" value="${esc(state[f.key] || "")}" placeholder="${esc(f.placeholder || "")}" style="display:block;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:${f.width || 140}px"></label>`;
    }).join("")}<button type="button" class="dl" id="${id}">Filter</button></div>`;
  }

  function drawJobs(main) {
    const opts = [["", "Any board"], ...Object.entries(NAMES)];
    const statuses = [["", "Any status"], ["active", "Active"], ["paused", "Paused"], ["draft", "Draft"], ["pending", "Unpaid"], ["expired", "Expired"], ["archived", "Archived"], ["removed", "Removed"], ["rejected", "Rejected"]];
    main.innerHTML = `<div class="wpa-card wide"><h3>All job postings</h3>
      ${filters("jnJobFilter", [
        { key: "q", label: "Search", placeholder: "Title, company, poster", width: 200 },
        { key: "portal", label: "Board", options: opts },
        { key: "status", label: "Status", options: statuses },
        { key: "company", label: "Company", placeholder: "Company" },
        { key: "province", label: "Province", options: [["", "Any"], ...PROVS.map((p) => [p, p])] },
        { key: "noc", label: "NOC", placeholder: "NOC", width: 90 },
        { key: "from", label: "From", placeholder: "YYYY-MM-DD", width: 130 },
        { key: "to", label: "To", placeholder: "YYYY-MM-DD", width: 130 },
      ], jobF)}
      <p style="margin:10px 0"><button type="button" class="dl" id="jnJobCsv">Export these jobs (CSV, every field)</button> <button type="button" class="dl" id="jnJobPdf">Download these ads (PDF, with change history)</button></p>
      ${editing ? jobForm(editing) : ""}
      ${jobs.length ? `<div class="wpa-tbl"><table><thead><tr><th>When</th><th>Board</th><th>Company</th><th>Title</th><th>Where</th><th>NOC</th><th>Wage</th><th>Status</th><th></th></tr></thead><tbody>
        ${jobs.map((j) => `<tr><td>${when(j.created)}</td><td>${esc(NAMES[j.portal_slug] || j.portal_slug)}</td><td>${esc(j.company_name)}<br><span class="sub">${esc(j.employer_email || "")}</span></td><td>${esc(j.title)}</td><td>${esc([j.city, j.province].filter(Boolean).join(", "))}</td><td>${esc(j.noc || "")}</td><td>${esc(j.wage_amount || "")} ${esc(j.wage_unit || "")}</td><td>${esc(j.status)}</td>
          <td style="white-space:nowrap"><button type="button" class="dl" data-view="${esc(j.id)}">View</button>
            <button type="button" class="dl" data-pdf="${esc(j.id)}">PDF</button>
            <button type="button" class="dl" data-edit="${esc(j.id)}">Edit</button>
            <select aria-label="Placement" data-placement="${esc(j.id)}">${["","Featured","Sponsored"].map(p => `<option value="${p}" ${p===(j.promotion||"")?"selected":""}>${p||"Standard"}</option>`).join("")}</select>
            <button type="button" class="dl" data-act="pause" data-id="${esc(j.id)}">Pause</button>
            <button type="button" class="dl" data-act="reactivate" data-id="${esc(j.id)}">Reactivate</button>
            <button type="button" class="dl" data-act="approve" data-id="${esc(j.id)}">Approve</button>
            <button type="button" class="dl" data-act="reject" data-id="${esc(j.id)}">Reject</button>
            <button type="button" class="dl" data-del="${esc(j.id)}">Delete</button></td></tr>`).join("")}
      </tbody></table></div>` : `<div class="wpa-empty">No ads match.</div>`}
    </div>`;
    main.querySelectorAll("[data-placement]").forEach(select => select.onchange = async () => {
      select.disabled = true;
      try { await call("placement",{method:"POST",body:JSON.stringify({id:select.dataset.placement,promotion:select.value})}); await refresh(); }
      catch(e) { select.disabled=false; select.value=jobs.find(j=>j.id===select.dataset.placement)?.promotion||""; showErr(e); }
    });
    main.querySelector("#jnJobFilter").onclick = () => { readFilters(main, jobF); refresh().catch(showErr); };
    main.querySelector("#jnJobCsv").onclick = () => download("jobs", qs(jobF)).catch(showErr);
    main.querySelector("#jnJobPdf").onclick = () => getFile("ads-pdf" + qs(jobF), `job-ads-${new Date().toISOString().slice(0, 10)}.pdf`).catch(showErr);
    main.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => viewAd(b.dataset.view).catch(showErr));
    main.querySelectorAll("[data-pdf]").forEach((b) => b.onclick = () => getFile("ads-pdf?id=" + encodeURIComponent(b.dataset.pdf), `job-ad-${b.dataset.pdf.slice(0, 8)}.pdf`).catch(showErr));
    main.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => { editing = jobs.find((j) => j.id === b.dataset.edit); draw(); });
    main.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => act(b.dataset.id, b.dataset.act));
    main.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("Delete this job posting?")) return;
      await call("job/delete", { method: "POST", body: JSON.stringify({ id: b.dataset.del }) });
      editing = null;
      await refresh();
    });
    const form = main.querySelector("#jnJobForm");
    if (form) form.onsubmit = saveJob;
  }

  function jobForm(j) {
    const field = (id, label, val, extra = "") => `<label style="font-size:.8rem">${label}<input name="${id}" value="${esc(val ?? "")}" ${extra} style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>`;
    return `<form id="jnJobForm" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0;padding:12px;border:1px solid var(--line);border-radius:12px">
      <input type="hidden" name="id" value="${esc(j.id)}">
      ${field("title", "Title", j.title)} ${field("company_name", "Company", j.company_name)}
      ${field("city", "City", j.city)} ${field("province", "Province", j.province)}
      ${field("wage_amount", "Wage", j.wage_amount)} ${field("wage_unit", "Wage unit", j.wage_unit)}
      ${field("noc", "NOC", j.noc)} ${field("duration_days", "Duration (days)", j.duration_days)}
      <label style="font-size:.8rem">Status<select name="status" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${["draft", "pending", "active", "paused", "expired", "archived", "removed", "rejected"].map((s) => `<option${j.status === s ? " selected" : ""}>${s}</option>`).join("")}</select></label>
      ${field("expires_at", "Expiry", j.expires_at ? String(j.expires_at).slice(0, 16) : "")}
      <label ${board?"hidden":""} style="font-size:.8rem;grid-column:1/-1">Target boards (copies this ad onto any board that is missing)<input name="portals" value="${esc(j.portal_slug)}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem;grid-column:1/-1">Job description<textarea name="duties" rows="4" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${esc(j.duties || "")}</textarea></label>
      <div style="grid-column:1/-1;display:flex;gap:8px"><button class="dl" type="submit">Save job</button><button class="dl" type="button" id="jnJobCancel">Cancel</button></div>
    </form>`;
  }

  async function saveJob(ev) {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const portals = String(fd.get("portals") || "").split(/[\s,]+/).filter((s) => NAMES[s]);
    const body = {
      id: fd.get("id"), title: fd.get("title"), company_name: fd.get("company_name"), city: fd.get("city"), province: fd.get("province"),
      wage_amount: fd.get("wage_amount"), wage_unit: fd.get("wage_unit"), noc: fd.get("noc"), duties: fd.get("duties"),
      duration_days: fd.get("duration_days"), status: fd.get("status"), expires_at: fd.get("expires_at"), portals,
    };
    await call("job", { method: "POST", body: JSON.stringify(body) });
    editing = null;
    await refresh();
  }

  async function act(id, action) {
    await call("moderate", { method: "POST", body: JSON.stringify({ id, action }) });
    await refresh();
  }

  function readFilters(root, state) {
    root.querySelectorAll("[data-f]").forEach((el) => { state[el.dataset.f] = el.value.trim(); });
  }

  function showErr(e) { alert(e.message || "Request failed"); }

  function drawApps(main) {
    main.innerHTML = `<div class="wpa-card wide"><h3>Applications and CVs</h3>
      ${filters("jnAppFilter", [
        { key: "q", label: "Search", placeholder: "Name, email, job", width: 200 },
        { key: "portal", label: "Board", options: [["", "Any board"], ...Object.entries(NAMES)] },
        { key: "status", label: "Status", options: [["", "Any"], ["received", "Received"], ["reviewed", "Reviewed"], ["shortlisted", "Shortlisted"], ["rejected", "Rejected"], ["hired", "Hired"], ["archived", "Archived"]] },
        { key: "job", label: "Job id", placeholder: "Job id", width: 180 },
        { key: "from", label: "From", placeholder: "YYYY-MM-DD", width: 130 },
        { key: "to", label: "To", placeholder: "YYYY-MM-DD", width: 130 },
      ], appF)}
      <p style="margin:10px 0"><button type="button" class="dl" id="jnAppCsv">Export these applications (CSV)</button></p>
      ${appEdit ? appForm(appEdit) : ""}
      ${apps.length ? `<div class="wpa-tbl"><table><thead><tr><th>When</th><th>Board</th><th>Applicant</th><th>Job</th><th>Status</th><th>CV</th><th></th></tr></thead><tbody>
        ${apps.map((a) => `<tr><td>${when(a.created)}</td><td>${esc(NAMES[a.portal_slug] || a.portal_slug)}</td><td><b>${esc(a.name)}</b><br><span class="sub">${esc(a.email)}</span></td><td>${esc(a.job_title || "")}<br><span class="sub">${esc(a.company_name || "")}</span></td><td>${esc(a.status)}</td><td>${a.resume_name ? `<button type="button" class="dl" data-cv="${esc(a.id)}" data-name="${esc(a.resume_name)}">${esc(a.resume_name)}</button>` : "–"}</td>
          <td><button type="button" class="dl" data-app="${esc(a.id)}">Edit</button> <button type="button" class="dl" data-appdel="${esc(a.id)}">Delete</button></td></tr>`).join("")}
      </tbody></table></div>` : `<div class="wpa-empty">No applications match.</div>`}
    </div>`;
    main.querySelector("#jnAppFilter").onclick = () => { readFilters(main, appF); refresh().catch(showErr); };
    main.querySelector("#jnAppCsv").onclick = () => download("applications", qs(appF)).catch(showErr);
    main.querySelectorAll("[data-cv]").forEach((b) => b.onclick = () => fetchCv(b.dataset.cv, b.dataset.name));
    main.querySelectorAll("[data-app]").forEach((b) => b.onclick = () => { appEdit = apps.find((a) => a.id === b.dataset.app); draw(); });
    main.querySelectorAll("[data-appdel]").forEach((b) => b.onclick = async () => {
      if (!confirm("Delete this application and its stored CV?")) return;
      await call("application/delete", { method: "POST", body: JSON.stringify({ id: b.dataset.appdel }) });
      appEdit = null;
      await refresh();
    });
    const form = main.querySelector("#jnAppForm");
    if (form) form.onsubmit = saveApp;
  }

  function appForm(a) {
    return `<form id="jnAppForm" style="display:grid;gap:8px;margin:12px 0;padding:12px;border:1px solid var(--line);border-radius:12px">
      <input type="hidden" name="id" value="${esc(a.id)}">
      <label style="font-size:.8rem">Name<input name="name" value="${esc(a.name || "")}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Email<input name="email" value="${esc(a.email || "")}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Phone<input name="phone" value="${esc(a.phone || "")}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Status<select name="status" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${["received", "reviewed", "shortlisted", "rejected", "hired", "archived"].map((s) => `<option${a.status === s ? " selected" : ""}>${s}</option>`).join("")}</select></label>
      <label style="font-size:.8rem">Applicant note<textarea name="note" rows="2" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${esc(a.note || "")}</textarea></label>
      <label style="font-size:.8rem">Admin notes<textarea name="admin_notes" rows="3" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${esc(a.admin_notes || "")}</textarea></label>
      <div style="display:flex;gap:8px"><button class="dl" type="submit">Save application</button><button class="dl" type="button" id="jnAppCancel">Cancel</button></div>
    </form>`;
  }

  async function saveApp(ev) {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    await call("application", { method: "POST", body: JSON.stringify(Object.fromEntries(fd.entries())) });
    appEdit = null;
    await refresh();
  }

  async function fetchCv(id, name) {
    const r = await fetch("/api/jobs/admin/resume?id=" + encodeURIComponent(id), { headers: { "x-admin-key": KEY } });
    if (!r.ok) {
      let j = {};
      try { j = await r.json(); } catch { /* binary */ }
      throw new Error(j.error || "Download failed");
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = name || "resume";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function drawPricing(main) {
    if (board) {
      main.innerHTML = `<div class="wpa-card"><h3>Pricing</h3><p>Shared prices and offers are managed in WorkerPool.</p>${plans.plans.map(p=>`<p>${esc(p.label)} · ${money(p.amount_cents)}</p>`).join("")}
        <h3>Current automatic offers</h3>${promos.map(p=>`<p>${esc(p.label)} · ${p.kind==="percent"?esc(p.amount)+"%":money(p.amount)}</p>`).join("") || "No automatic offers."}</div>`;
      return;
    }
    const list = (plans && plans.plans) || [];
    main.innerHTML = `<div class="wpa-card wide"><h3>Plan prices</h3><p class="sub">Prices in CAD. Checkout on the job network and the four boards reads these live.</p>
      ${list.map((p) => `<form data-plan="${esc(p.id)}" style="display:grid;grid-template-columns:1.2fr 1.4fr 110px 90px 80px auto;gap:8px;align-items:end;margin:8px 0">
        <label style="font-size:.8rem">Label<input name="label" value="${esc(p.label)}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
        <label style="font-size:.8rem">Description<input name="description" value="${esc(p.description || "")}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
        <label style="font-size:.8rem">Price (CAD)<input name="dollars" value="${((p.amount_cents || 0) / 100).toFixed(2)}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
        <label style="font-size:.8rem">Days<input name="duration_days" value="${esc(p.duration_days ?? "")}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
        <label style="font-size:.8rem">Active<select name="active" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"><option value="1"${p.active ? " selected" : ""}>On</option><option value="0"${p.active ? "" : " selected"}>Off</option></select></label>
        <button class="dl" type="submit">Save</button>
      </form>`).join("") || `<div class="wpa-empty">Plans haven't been seeded yet.</div>`}
    </div>
    <div class="wpa-card wide"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h3>Promotional offers</h3><button type="button" class="dl" id="jnPromoNew">New offer</button></div>
      ${promoEdit ? promoForm(promoEdit) : ""}
      ${promos.length ? `<div class="wpa-tbl"><table><thead><tr><th>Code</th><th>Label</th><th>Discount</th><th>Applies</th><th>Window</th><th>Used</th><th>Active</th><th></th></tr></thead><tbody>
        ${promos.map((p) => `<tr><td>${esc(p.code || (p.auto ? "site-wide" : ""))}</td><td>${esc(p.label)}</td><td>${p.kind === "percent" ? esc(p.amount) + "%" : money(p.amount)}</td><td>${(p.plans || []).join(", ") || "All plans"}${p.auto ? " · banner" : ""}</td><td>${esc((p.starts_at || "now").slice(0, 10))} – ${esc((p.ends_at || "open").slice(0, 10))}</td><td>${p.redemptions}${p.max_redemptions != null ? " / " + p.max_redemptions : ""}</td><td>${p.active ? "On" : "Off"}</td>
          <td><button type="button" class="dl" data-promo="${esc(p.id)}">Edit</button> <button type="button" class="dl" data-ptoggle="${esc(p.id)}" data-on="${p.active ? 0 : 1}">${p.active ? "Turn off" : "Turn on"}</button> <button type="button" class="dl" data-pdel="${esc(p.id)}">Delete</button></td></tr>`).join("")}
      </tbody></table></div>` : `<div class="wpa-empty">No offers yet.</div>`}
    </div>`;
    main.querySelectorAll("form[data-plan]").forEach((form) => form.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const dollars = Number(fd.get("dollars"));
      await call("plan", { method: "POST", body: JSON.stringify({ id: form.dataset.plan, label: fd.get("label"), description: fd.get("description"), amount_cents: Math.round(dollars * 100), duration_days: fd.get("duration_days"), active: fd.get("active") === "1" }) });
      await refresh();
    });
    const neu = main.querySelector("#jnPromoNew");
    if (neu) neu.onclick = () => { promoEdit = { id: "", code: "", label: "", description: "", kind: "percent", amount: 10, auto: 0, plans: [], starts_at: "", ends_at: "", max_redemptions: "", active: 1 }; draw(); };
    main.querySelectorAll("[data-promo]").forEach((b) => b.onclick = () => { promoEdit = promos.find((p) => p.id === b.dataset.promo); draw(); });
    main.querySelectorAll("[data-ptoggle]").forEach((b) => b.onclick = async () => { await call("promo", { method: "POST", body: JSON.stringify({ id: b.dataset.ptoggle, active: b.dataset.on === "1" }) }); await refresh(); });
    main.querySelectorAll("[data-pdel]").forEach((b) => b.onclick = async () => { if (!confirm("Delete this offer?")) return; await call("promo/delete", { method: "POST", body: JSON.stringify({ id: b.dataset.pdel }) }); await refresh(); });
    const pf = main.querySelector("#jnPromoForm");
    if (pf) pf.onsubmit = savePromo;
  }

  function promoForm(p) {
    const plans = ["ad_one", "ad_all", "sub_one", "sub_all"];
    const selected = new Set(p.plans || []);
    return `<form id="jnPromoForm" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0;padding:12px;border:1px solid var(--line);border-radius:12px">
      <input type="hidden" name="id" value="${esc(p.id || "")}">
      <label style="font-size:.8rem">Code <span class="sub">what buyers type, e.g. LAUNCH50 (not needed for a site-wide banner)</span><input name="code" value="${esc(p.code || "")}" placeholder="Type a code, e.g. LAUNCH50" autocapitalize="characters" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Label <span class="sub">optional, shown to buyers · blank uses the description</span><input name="label" value="${esc(p.label || "")}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem;grid-column:1/-1">Description<input name="description" value="${esc(p.description || "")}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Type<select name="kind" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"><option value="percent"${p.kind === "percent" ? " selected" : ""}>% off</option><option value="fixed"${p.kind === "fixed" ? " selected" : ""}>Fixed CAD off</option></select></label>
      <label style="font-size:.8rem">Amount (% or CAD)<input name="amount" value="${p.kind === "fixed" ? ((p.amount || 0) / 100) : (p.amount || "")}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Starts <span class="sub">optional · blank = starts now</span><input type="datetime-local" name="starts_at" value="${esc(localInput(p.starts_at))}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Ends <span class="sub">optional · blank = no end date</span><input type="datetime-local" name="ends_at" value="${esc(localInput(p.ends_at))}" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Max redemptions<input name="max_redemptions" value="${esc(p.max_redemptions ?? "")}" placeholder="blank = no limit" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>
      <label style="font-size:.8rem">Site-wide banner<select name="auto" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"><option value="0"${p.auto ? "" : " selected"}>Code only</option><option value="1"${p.auto ? " selected" : ""}>Show on the site</option></select></label>
      <label style="font-size:.8rem;grid-column:1/-1">Plans <span class="sub">leave all unticked for every plan</span><br>${plans.map((id) => `<label style="margin-right:10px"><input type="checkbox" name="plans" value="${id}"${selected.has(id) ? " checked" : ""}> ${id}</label>`).join("")}</label>
      <label style="font-size:.8rem">Active<select name="active" style="display:block;width:100%;font:inherit;padding:7px 8px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"><option value="1"${p.active !== 0 ? " selected" : ""}>On</option><option value="0"${p.active === 0 ? " selected" : ""}>Off</option></select></label>
      <div style="display:flex;gap:8px;align-items:end"><button class="dl" type="submit">Save offer</button><button class="dl" type="button" id="jnPromoCancel">Cancel</button></div>
      <p id="jnPromoMsg" role="alert" style="grid-column:1/-1;margin:0;font-size:.85rem;color:#b3261e"></p>
    </form>`;
  }

  // Saved dates are ISO (UTC); the date pickers show and take your computer's local time.
  function localInput(iso) {
    if (!iso) return "";
    const d = new Date(iso); if (isNaN(d)) return "";
    const z = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
  }
  const toIso = (v) => { v = String(v || "").trim(); if (!v) return ""; const d = new Date(v); return isNaN(d) ? v : d.toISOString(); };
  async function savePromo(ev) {
    ev.preventDefault();
    const form = ev.target, msg = form.querySelector("#jnPromoMsg"), btn = form.querySelector('button[type="submit"]');
    const fd = new FormData(form);
    const say = (t) => { if (msg) msg.textContent = t; };
    if (fd.get("auto") !== "1" && !String(fd.get("code") || "").trim()) return say("Type a code (e.g. LAUNCH50), or set Site-wide banner to Show on the site.");
    if (fd.get("starts_at") && fd.get("ends_at") && new Date(fd.get("ends_at")) <= new Date(fd.get("starts_at"))) return say("The end has to be after the start.");
    const kind = fd.get("kind");
    const raw = Number(fd.get("amount"));
    const amount = kind === "fixed" ? Math.round(raw * 100) : Math.round(raw);
    if (btn) btn.disabled = true; say("");
    const saved = await call("promo", { method: "POST", body: JSON.stringify({
      id: fd.get("id") || undefined, code: fd.get("code"), label: fd.get("label"), description: fd.get("description"), kind, amount,
      auto: fd.get("auto") === "1", plans: fd.getAll("plans"), starts_at: toIso(fd.get("starts_at")), ends_at: toIso(fd.get("ends_at")),
      max_redemptions: fd.get("max_redemptions"), active: fd.get("active") === "1",
    }) }).then(() => true, (e) => { say(e.message); return false; });
    if (btn) btn.disabled = false;
    if (!saved) return;
    promoEdit = null;
    await refresh();
  }

  function drawExports(main) {
    const buttons = [["jobs", "Job postings"], ["applications", "Applications and CVs"], ["employers", "Employers / posters"], ["seekers", "Portal job seekers"], ["orders", "Orders, revenue and promos"]];
    main.innerHTML = `<div class="wpa-card wide"><h3>Data export</h3><p class="sub">CSV downloads for the current Job Network records. Employer export keeps the distinct company count used on the overview. Nothing here is made up.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${buttons.map(([k, l]) => `<button type="button" class="dl" data-ex="${k}">${esc(l)}</button>`).join("")}</div>
    </div>`;
    main.querySelectorAll("[data-ex]").forEach((b) => b.onclick = () => download(b.dataset.ex).catch(showErr));
  }

  const drilldowns = [];
  function drill(label, count, match = () => true, unique = false) {
    const index = drilldowns.push({label,match,unique}) - 1;
    return `<button type="button" data-visits="${index}" aria-label="${esc(label)} · ${esc(count)}" style="font:inherit;color:var(--accent);background:transparent;border:0;padding:0;text-decoration:underline;cursor:pointer">${esc(count)}</button>`;
  }
  function pageLink(row) {
    const host = HOSTS[row.portal];
    if (!host || !Object.hasOwn(HOSTS,row.portal)) return esc(row.path);
    const path = String(row.path || "/").replace(/^\/portals\/[^/]+/, "").split(/[?#]/)[0];
    const href = "https://" + host + "/" + path.replace(/^\/+/, "");
    return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(host+path)}</a>`;
  }
  function showVisits(index) {
    let {label,match,unique} = drilldowns[index];
    const visits = analytics.rows.filter(match);
    const byVisitor = new Map();
    for (const row of visits) {
      if (!row.vid) continue;
      if (!byVisitor.has(row.vid)) byVisitor.set(row.vid,[]);
      byVisitor.get(row.vid).push(row);
    }
    let rows = unique ? [...byVisitor.values()].map(group=>group[0]) : visits;
    const dialog = document.createElement("dialog");
    dialog.style.cssText = "width:min(96vw,1100px);max-height:85vh;background:var(--surface);color:var(--fg);border:1px solid var(--line);border-radius:16px";
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
    const list = (json,format) => {
      try { return JSON.parse(json).map(format).join(", "); } catch { return ""; }
    };
    function render(start) {
      dialog.innerHTML = `<form method="dialog"><button class="dl" style="float:right">Close</button></form>
        <h3>${esc(label)}</h3><p>${visits.length} visits · ${byVisitor.size} unique visitors</p>
        <button class="dl" id="visitorMode">${unique?"Show every visit":"Group by visitor"}</button>
        <button class="dl" id="prev" ${start ? "" : "disabled"}>Previous</button>
        ${rows.length ? start+1 : 0}–${Math.min(start+50,rows.length)}
        <button class="dl" id="next" ${start+50>=rows.length ? "disabled" : ""}>Next</button>
        <div class="wpa-tbl"><table><thead><tr><th>${unique?"Latest visit":"Time"}</th><th>Page</th><th>Location</th><th>Source</th><th>Device</th><th>Time spent</th><th>Sections and clicks</th></tr></thead>
        <tbody>${rows.slice(start,start+50).map(r=>`<tr><td>${when(r.t)}${unique?" · "+byVisitor.get(r.vid).length+" visits":""}</td><td>${pageLink(r)}</td><td>${esc([r.city,r.region,r.country].filter(Boolean).join(", "))}</td>
        <td>${esc(r.src || "Direct")}</td><td>${esc([r.dev,r.browser].join(" "))}</td><td>${Number(r.dur)||0}s</td>
        <td>${esc(list(r.sec,String))}<br>${esc(list(r.clk,c=>c.l+" × "+c.n))}</td></tr>`).join("")}</tbody></table></div>`;
      dialog.querySelector("#visitorMode").onclick=()=>{
        unique=!unique;
        rows=unique ? [...byVisitor.values()].map(group=>group[0]) : visits;
        render(0);
      };
      dialog.querySelector("#prev").onclick=()=>render(start-50);
      dialog.querySelector("#next").onclick=()=>render(start+50);
      dialog.scrollTop=0;
    }
    render(0);
    dialog.showModal();
  }

  function bars(rows, key) {
    if (!rows || !rows.length) return `<p class="wpa-note">Nothing recorded in this period.</p>`;
    const max = Math.max(...rows.map((r) => r.n || r.hits || r.visits || 0), 1);
    return `<div class="wpa-bars">${rows.slice(0, 12).map((r) => {
      const n = r.n || r.hits || r.visits || 0;
      const label = r.name || r.path || r.day || "";
      return `<div class="wpa-row"><span class="l" title="${esc(label)}">${esc(label)}</span><span class="t"><i style="width:${(n / max * 100).toFixed(1)}%"></i></span><span class="v">${drill(label,n,v=>typeof key==="function" ? key(v,label) : key==="day" ? v.t.slice(0,10)===label : key==="portal" ? v.portal===r.slug : (v[key] || (key==="src"?"Direct":"Unknown"))===label)}</span></div>`;
    }).join("")}</div>`;
  }

  function drawAnalytics(main) {
    const s = (analytics && analytics.summary) || { visits: 0, visitors: 0, pages: [], countries: [], regions: [], cities: [], referrers: [], devices: [], browsers: [], trend: [], byPortal: {} };
    drilldowns.length = 0;
    const rows = analytics.rows || [];
    const frequency = new Map(), paths = new Map(), clicks = new Map(), sections = new Map();
    let seconds = 0;
    function entries(value) {
      try { const data=JSON.parse(value); return Array.isArray(data)?data:[]; } catch { return []; }
    }
    for (const row of rows) {
      if (row.vid) frequency.set(row.vid,(frequency.get(row.vid)||0)+1);
      if (!paths.has(row.path)) paths.set(row.path,new Set());
      paths.get(row.path).add(row.portal);
      seconds+=Number(row.dur)||0;
      for (const c of entries(row.clk)) if (c?.l) clicks.set(c.l,(clicks.get(c.l)||0)+Number(c.n));
      for (const name of new Set(entries(row.sec))) sections.set(name,(sections.get(name)||0)+1);
    }
    const returning=[...frequency.values()].filter(n=>n>1).length;
    const rank=map=>[...map].map(([name,n])=>({name,n})).sort((a,b)=>b.n-a.n);
    const links=p=>[...(paths.get(p.path)||[])].map(portal=>pageLink({...p,portal})).join("<br>");

    const portals = board ? [[board,HOSTS[board]]] : [["all", "All 4 Portals"], ...Object.entries(HOSTS)];
    main.innerHTML = `<div class="wpa-card wide"><h3>Portal traffic</h3>
      <p class="sub">Select an underlined number to inspect the visits behind it. Reports include up to 20,000 recent hits. Country, region and city come from Cloudflare. IP addresses are not stored. WorkerPool's own analytics are not included.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <div class="wpa-seg">${portals.map(([id, label]) => `<button type="button" data-ap="${id}" aria-pressed="${anPortal === id}">${esc(label)}</button>`).join("")}</div>
        <div class="wpa-seg">${[[1, "Today"], [7, "7 days"], [30, "30 days"], [90, "90 days"], [3650, "All"]].map(([n, l]) => `<button type="button" data-ad="${n}" aria-pressed="${anDays === n}">${l}</button>`).join("")}</div>
        <div class="wpa-seg" title="Bots: cloud servers, search crawlers and link previews">${[["0", "People only"], ["1", "Include bots"]].map(([v, l]) => `<button type="button" data-abots="${v}" aria-pressed="${(anBots ? "1" : "0") === v}">${l}</button>`).join("")}</div>
        <button type="button" class="dl" id="jnTg" ${board?"hidden":""} style="background:var(--accent);color:var(--surface);border-color:var(--accent)">Send to Telegram</button>
      </div>
      <p class="sub" id="jnTgNote" ${board?"hidden":""}>Sends WorkerPool plus all 4 boards for this period: hits, unique visitors, top pages and geography. Uses the same bot as Phone alerts.</p>
      <div class="wpa-kpis" style="margin-top:12px">
        <div class="wpa-kpi"><small>Visits</small><b>${drill("Visits",s.visits || 0)}</b><span>page loads</span></div>
        <div class="wpa-kpi"><small>Unique visitors</small><b>${drill("Unique visitors",s.visitors || 0,undefined,true)}</b><span>browsers${!anBots && analytics.botsHidden ? ` · ${analytics.botsHidden} bot visit${analytics.botsHidden === 1 ? "" : "s"} hidden` : ""}</span></div>
        <div class="wpa-kpi"><small>Pages</small><b>${drill("Pages",(s.pages || []).length)}</b><span>paths with a hit</span></div>
        <div class="wpa-kpi"><small>Avg. time on page</small><b>${drill("Time on page", Math.round(seconds/(rows.length||1))+"s")}</b></div>
        <div class="wpa-kpi"><small>Returning visitors</small><b>${drill("Returning visitors",returning,r=>frequency.get(r.vid)>1,true)}</b></div>
        <div class="wpa-kpi"><small>Places</small><b>${drill("Places",(s.cities || []).length)}</b><span>cities</span></div>
      </div>
    </div>
    <div class="wpa-grid">
      <div class="wpa-card wide"><h3>Traffic</h3>${bars((s.trend || []).map((t) => ({ name: t.day, n: t.visits })), "day")}</div>
      <div class="wpa-card"><h3>By board</h3>${bars(Object.entries(s.byPortal || {}).map(([k, v]) => ({ slug:k, name: HOSTS[k] || k, n: v.visits })), "portal")}</div>
      <div class="wpa-card wide"><h3>Pages</h3><div class="wpa-tbl"><table><thead><tr><th>Path</th><th>Page</th><th>Hits</th><th>Visitors</th></tr></thead><tbody>
        ${(s.pages || []).map((p) => `<tr><td>${links(p)}</td><td>${esc(p.page)}</td><td>${drill(p.path,p.hits,r=>r.path===p.path)}</td><td>${drill(p.path,p.visitors,r=>r.path===p.path,true)}</td></tr>`).join("") || `<tr><td colspan="4">No page hits in this period.</td></tr>`}
      </tbody></table></div></div>
      <div class="wpa-card"><h3>Sections reached</h3>${bars(rank(sections),(r,name)=>entries(r.sec).includes(name))}</div>
      <div class="wpa-card"><h3>Clicks</h3>${bars(rank(clicks),(r,name)=>entries(r.clk).some(c=>c?.l===name))}</div>
      <div class="wpa-card"><h3>Countries</h3>${bars(s.countries,"country")}</div>
      <div class="wpa-card"><h3>Regions</h3>${bars(s.regions,"region")}</div>
      <div class="wpa-card"><h3>Cities</h3>${bars(s.cities,"city")}</div>
      <div class="wpa-card"><h3>AI referrals</h3><p class="sub">Visits with a recognized source or WorkerPool GPT campaign tag</p>${bars((s.referrers||[]).filter(r=>/^(workerpool_gpt|chatgpt(\.com)?|chat\.openai\.com|perplexity(\.ai)?|gemini(\.google\.com)?|claude(\.ai)?|copilot(\.microsoft\.com)?)$/i.test(r.name)),"src")}</div>
      <div class="wpa-card"><h3>Referrers</h3>${bars(s.referrers,"src")}</div>
      <div class="wpa-card"><h3>Device</h3>${bars(s.devices,"dev")}</div>
      <div class="wpa-card"><h3>Browser</h3>${bars(s.browsers,"browser")}</div>
    </div>`;
    main.querySelectorAll("[data-visits]").forEach(b=>b.onclick=()=>showVisits(+b.dataset.visits));
    main.querySelectorAll("[data-ap]").forEach((b) => b.onclick = () => { anPortal = b.dataset.ap; refresh().catch(showErr); });
    main.querySelectorAll("[data-ad]").forEach((b) => b.onclick = () => { anDays = +b.dataset.ad; refresh().catch(showErr); });
    main.querySelectorAll("[data-abots]").forEach((b) => b.onclick = () => { anBots = b.dataset.abots === "1"; refresh().catch(showErr); });
    const tg = main.querySelector("#jnTg");
    if (tg) tg.onclick = async () => {
      tg.disabled = true;
      const note = main.querySelector("#jnTgNote");
      try {
        await call("analytics-telegram", { method: "POST", body: JSON.stringify({ days: anDays }) });
        if (note) note.textContent = "Sent to Telegram. It includes WorkerPool and all 4 boards.";
      } catch (e) { if (note) note.textContent = e.message; }
      tg.disabled = false;
    };
  }

  document.addEventListener("click", (e) => {
    if (e.target && e.target.id === "jnJobCancel") { editing = null; draw(); }
    if (e.target && e.target.id === "jnAppCancel") { appEdit = null; draw(); }
    if (e.target && e.target.id === "jnPromoCancel") { promoEdit = null; draw(); }
  });

  window.WPJobs = { load };
})();
