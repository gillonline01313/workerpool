/* Admin → Job Network. Poster accounts, the companies they have advertised, live ads, and payments.
   Company-name counts are for this console only. They are not shown to the poster. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const money = (c) => "$" + ((c || 0) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const NAMES = { newcomer: "Newcomers", youth: "Youth", aboriginal: "Indigenous / Aboriginal", jobsforall: "Jobs For All" };
  let KEY = "", body = null, D = null, q = "";

  async function call(path, opts = {}) {
    const r = await fetch("/api/jobs/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, "content-type": "application/json", ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }

  async function load(key, el) {
    KEY = key; body = el;
    if (D && body.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    try { D = await call("overview"); }
    catch (e) { body.innerHTML = `<div class="wpa-empty">Couldn't load the job network: ${esc(e.message)}</div>`; return; }
    draw();
  }

  function draw() {
    const f = q.trim().toLowerCase();
    const posters = D.posters.filter((p) => !f || [p.email, p.name, p.plan, ...(p.companies || [])].join(" ").toLowerCase().includes(f));
    const portals = Object.entries(D.byPortal || {}).map(([slug, n]) => `<span><b>${esc(NAMES[slug] || slug)}</b> ${n.active || 0} live · ${n.draft || 0} draft · ${n.pending || 0} unpaid · ${n.expired || 0} ended · ${n.removed || 0} removed</span>`).join("");
    body.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
      <div class="wpa-card wide"><h3>Job Network</h3>
        <p class="sub" style="margin:0">Ads on the four boards, who posted them, and which company names each account has used. This count is only shown here.</p>
        <div style="display:flex;gap:18px;flex-wrap:wrap;font-size:.92rem"><span><b>${money(D.revenue_cents)}</b> paid</span><span><b>${D.paid_orders}</b> payments</span><span><b>${D.posters.length}</b> poster accounts</span><span>${D.stripe ? "Stripe: on" : "Stripe: off"}</span></div>
        <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:.85rem">${portals || ""}</div>
      </div>
      <div class="wpa-card wide"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h3>Poster accounts</h3>
        <input id="jnQ" type="search" placeholder="Email, name or company" value="${esc(q)}" style="font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:240px"></div>
        ${posters.length ? `<div class="wpa-tbl"><table><thead><tr><th>Poster</th><th>Plan</th><th>Ads</th><th>Paid</th><th>Distinct companies</th><th>Company names</th></tr></thead><tbody>
          ${posters.map((p) => `<tr><td><b>${esc(p.name)}</b><br><span class="sub">${esc(p.email)}</span></td><td>${esc(p.plan)}</td><td>${p.ads}</td><td>${money(p.paid_cents)}</td><td><b>${p.distinct_companies}</b></td><td>${(p.companies || []).map(esc).join("<br>") || "–"}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="wpa-empty">No poster accounts yet.</div>`}
      </div>
      <div class="wpa-card wide"><h3>Ads</h3>
        ${D.jobs.length ? `<div class="wpa-tbl"><table><thead><tr><th>When</th><th>Board</th><th>Company</th><th>Title</th><th>Where</th><th>Stream</th><th>Status</th><th></th></tr></thead><tbody>
          ${D.jobs.map((j) => `<tr><td>${when(j.created)}</td><td>${esc(NAMES[j.portal_slug] || j.portal_slug)}</td><td>${esc(j.company_name)}</td><td>${esc(j.title)}</td><td>${esc([j.city, j.province].filter(Boolean).join(", "))}</td><td>${esc(j.stream)}</td><td>${esc(j.status)}</td>
            <td>${j.status === "active" ? `<button type="button" class="dl" data-mod="${esc(j.id)}" data-to="removed">Remove</button>` : (j.status === "removed" ? `<button type="button" class="dl" data-mod="${esc(j.id)}" data-to="active">Restore</button>` : "")}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="wpa-empty">No ads yet.</div>`}
      </div></div>`;
    const box = document.getElementById("jnQ");
    if (box) box.oninput = (e) => { q = e.target.value; draw(); };
    body.querySelectorAll("[data-mod]").forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try { await call("moderate", { method: "POST", body: JSON.stringify({ id: b.dataset.mod, status: b.dataset.to }) }); D = await call("overview"); draw(); }
      catch (e) { b.textContent = e.message; b.disabled = false; }
    });
  }

  window.WPJobs = { load };
})();
