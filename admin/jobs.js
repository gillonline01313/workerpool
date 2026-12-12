/* Admin → Job Network. Poster accounts, the companies they have advertised, live ads, and payments.
   Company-name counts are for this console only. They are not shown to the poster. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const money = (c) => "$" + ((c || 0) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const NAMES = { newcomer: "Newcomers", youth: "Youth", aboriginal: "Indigenous / Aboriginal", jobsforall: "Jobs For All" };
  const BOARDS = { newcomer: "Newcomer Jobs Pool", youth: "Youth Jobs Pool", aboriginal: "Aboriginal Jobs Pool", jobsforall: "Jobs For All Pool" };
  const MAIL = { newcomer: "info@newcomerjobspool.ca", youth: "info@youthjobspool.ca", aboriginal: "info@aboriginaljobspool.ca", jobsforall: "info@jobsforallpool.ca" };
  let KEY = "", body = null, D = null, q = "", iq = "";

  async function call(path, opts = {}) {
    const r = await fetch("/api/jobs/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, "content-type": "application/json", ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }

  async function load(key, el) {
    KEY = key; body = el;
    if (D && body.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    try {
      const [overview, inquiries] = await Promise.all([call("overview"), call("inquiries" + (iq ? "?portal=" + encodeURIComponent(iq) : ""))]);
      D = overview;
      D.inquiries = inquiries.rows || [];
    }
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
      <div class="wpa-card wide"><h3>Inquiries</h3>
        <p class="sub" style="margin:0 0 8px">Contact Us messages from the four job boards. Each one keeps the board it came from, and a reply goes out from that board's info@ address.</p>
        <div class="chat-filters" id="iqFilters">${[["","All"],["newcomer","Newcomer Jobs Pool"],["youth","Youth Jobs Pool"],["aboriginal","Aboriginal Jobs Pool"],["jobsforall","Jobs For All Pool"]].map(([k,l])=>`<button type="button" data-iq="${k}" aria-pressed="${iq===k}">${esc(l)}</button>`).join("")}</div>
        ${ (D.inquiries || []).length ? (D.inquiries).map((r) => `<article style="border:1px solid var(--line);border-radius:12px;padding:12px;margin-top:10px">
          <div><span class="chat-src" style="background:#D80621">${esc(r.portal_name || BOARDS[r.portal] || r.portal)}</span> <b>${esc(r.subject)}</b></div>
          <p class="sub" style="margin:6px 0">${esc(r.name)} · ${esc(r.email)}${r.phone ? " · " + esc(r.phone) : ""} · ${when(r.created)}${r.mailbox ? " · " + esc(r.mailbox) : (MAIL[r.portal] ? " · " + esc(MAIL[r.portal]) : "")}</p>
          <p style="white-space:pre-wrap;margin:0 0 8px">${esc(r.message)}</p>
          ${r.reply ? `<p class="sub" style="margin:0 0 8px">Reply ${esc(r.reply_status || "")}${r.reply_from ? " from " + esc(r.reply_from) : ""}: ${esc(r.reply)}${r.reply_notice ? " — " + esc(r.reply_notice) : ""}</p>` : `<div class="row"><textarea data-reply-text="${esc(r.id)}" rows="3" maxlength="8000" placeholder="Reply from ${esc(r.mailbox || MAIL[r.portal] || "info@")}" style="flex:1;min-width:220px;font:inherit;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--fg)"></textarea><button type="button" class="dl" data-reply="${esc(r.id)}" style="background:var(--accent);color:var(--surface);border-color:var(--accent)">Send reply</button></div><p class="sub" data-reply-note="${esc(r.id)}"></p>`}
        </article>`).join("") : `<div class="wpa-empty">No contact messages${iq ? " for this board" : ""} yet.</div>`}
      </div>
      <div class="wpa-card wide"><h3>Ads</h3>
        ${D.jobs.length ? `<div class="wpa-tbl"><table><thead><tr><th>When</th><th>Board</th><th>Company</th><th>Title</th><th>Where</th><th>Stream</th><th>Status</th><th></th></tr></thead><tbody>
          ${D.jobs.map((j) => `<tr><td>${when(j.created)}</td><td>${esc(NAMES[j.portal_slug] || j.portal_slug)}</td><td>${esc(j.company_name)}</td><td>${esc(j.title)}</td><td>${esc([j.city, j.province].filter(Boolean).join(", "))}</td><td>${esc(j.stream)}</td><td>${esc(j.status)}</td>
            <td>${j.status === "active" ? `<button type="button" class="dl" data-mod="${esc(j.id)}" data-to="removed">Remove</button>` : (j.status === "removed" ? `<button type="button" class="dl" data-mod="${esc(j.id)}" data-to="active">Restore</button>` : "")}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="wpa-empty">No ads yet.</div>`}
      </div></div>`;
    const box = document.getElementById("jnQ");
    if (box) box.oninput = (e) => { q = e.target.value; draw(); };
    body.querySelectorAll("[data-iq]").forEach((b) => b.onclick = async () => { iq = b.dataset.iq; await load(KEY, body); });
    body.querySelectorAll("[data-reply]").forEach((b) => b.onclick = async () => {
      const text = body.querySelector(`[data-reply-text="${b.dataset.reply}"]`);
      const note = body.querySelector(`[data-reply-note="${b.dataset.reply}"]`);
      b.disabled = true;
      try {
        const j = await call("inquiry-reply", { method: "POST", body: JSON.stringify({ id: b.dataset.reply, reply: text ? text.value : "" }) });
        if (note) note.textContent = j.notice || (j.sent ? "Sent." : "Saved.");
        D = null;
        await load(KEY, body);
      } catch (e) { if (note) note.textContent = e.message; b.disabled = false; }
    });
    body.querySelectorAll("[data-mod]").forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try { await call("moderate", { method: "POST", body: JSON.stringify({ id: b.dataset.mod, status: b.dataset.to }) }); D = await call("overview"); draw(); }
      catch (e) { b.textContent = e.message; b.disabled = false; }
    });
  }

  window.WPJobs = { load };
})();
