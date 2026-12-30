/* Client search inside a form's name and email boxes (Final review, Card requests): the console's global search as
   people (functions/api/notices → people). Picking one fills the name, email and phone together, so details of two
   clients never mix. Admin only: not loaded in the partner portal, where a firm must never search WorkerPool's clients.
     WPClientFind({ name, email, phone }, () => adminKey)   // the three inputs */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const css = `
.cf-find{position:relative;display:block}
.cf-hits{position:absolute;left:0;right:0;top:calc(100% + 4px);z-index:30;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.18);max-height:min(340px,45vh);overflow:auto;padding:6px;font-weight:400}
.cf-hits p{margin:0;padding:8px 10px}
.cf-hit{display:flex;justify-content:space-between;gap:10px;width:100%;text-align:left;font:inherit;font-size:.88rem;border:0;background:transparent;color:var(--fg);padding:9px 10px;border-radius:8px;cursor:pointer}
.cf-hit:hover,.cf-hit.on{background:var(--accent-soft)}
.cf-hit span{min-width:0;overflow-wrap:anywhere}.cf-hit small{display:block;color:var(--muted);font-size:.78rem}.cf-hit>small{text-align:right;flex:none;max-width:45%}
`;
  const nkey = (n) => String(n || "").trim().toLowerCase().replace(/\s+/g, " ");
  const firstEmail = (e) => (String(e || "").match(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/) || [""])[0];
  function choices(rows) { // one line per name: a family can share one email address
    return rows.flatMap((p) => { const N = [...new Map((p.names || []).map((n) => [nkey(n), n])).values()];
      return (N.length ? N : [""]).map((n) => ({ name: n, email: firstEmail(p.email), phone: (N.length > 1 ? (p.tel || {})[nkey(n)] : p.phone) || "", in: p.in || [], at: p.at || "" })); });
  }
  function attach(i, F, key) {
    const box = document.createElement("span"), res = document.createElement("div");
    box.className = "cf-find"; res.className = "cf-hits"; res.hidden = true; i.replaceWith(box); box.append(i, res);
    i.setAttribute("aria-label", i === F.name ? "Client's full name" : "Client's email");
    let t = 0, P = [], sel = -1;
    const hide = () => { clearTimeout(t); res.hidden = true; P = []; sel = -1; };
    const draw = (msg) => {
      res.innerHTML = msg ? `<p>${msg}</p>` : P.map((p, n) => `<button type="button" tabindex="-1" class="cf-hit${n === sel ? " on" : ""}" data-i="${n}"><span>👤 ${esc(p.name || p.email)}<small>${esc(p.email || "no email saved")}${p.phone ? " · " + esc(p.phone) : ""}</small></span><small>${esc(p.in.join(" · "))}<br>${esc(p.at)}</small></button>`).join("");
      res.querySelectorAll("[data-i]").forEach((b) => (b.onclick = (e) => { e.preventDefault(); pick(P[+b.dataset.i]); }));
      const on = res.querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest" });
      res.hidden = false;
    };
    const pick = (p) => { hide(); F.name.value = p.name; F.email.value = p.email; F.phone.value = p.phone;
      if (!p.email) F.email.focus(); };
    res.onmousedown = (e) => e.preventDefault();   // keep the typing box focused while a client is clicked
    i.oninput = () => { hide(); const s = i.value.trim(); if (s.length < 2) return;
      t = setTimeout(async () => {
        const now = () => i.isConnected && document.activeElement === i && i.value.trim() === s;
        draw("Searching every tab…");
        try { const r = await fetch("/api/notices/admin/people?q=" + encodeURIComponent(s), { headers: { "x-admin-key": key() }, cache: "no-store" }), j = await r.json().catch(() => ({}));
          if (!now()) return; if (!r.ok || !j.ok) throw new Error(j.error || "Search failed.");
          P = choices(j.rows); sel = -1; draw(P.length ? "" : "No saved client found. Keep typing to add a new one."); }
        catch (e) { if (now()) draw(esc(e.message)); }
      }, 250); };
    i.onblur = hide;
    i.onkeydown = (e) => {
      if (res.hidden) return;
      if (e.key === "Escape") { hide(); e.stopPropagation(); }
      else if (P.length && /^Arrow(Down|Up)$/.test(e.key)) { e.preventDefault(); sel = e.key === "ArrowDown" ? Math.min(P.length - 1, sel + 1) : Math.max(0, sel - 1); draw(); }
      else if (e.key === "Enter" && P[sel]) { e.preventDefault(); pick(P[sel]); }
    };
  }
  window.WPClientFind = (F, key) => {
    if (window.WP_PORTAL || !F.name || !F.email || !F.phone) return;
    if (!document.getElementById("cfCss")) { const s = document.createElement("style"); s.id = "cfCss"; s.textContent = css; document.head.appendChild(s); }
    [F.name, F.email, F.phone].forEach((i) => i.setAttribute("autocomplete", "wp-client"));   // our list shows here, not the browser's saved addresses
    [F.name, F.email].forEach((i) => attach(i, F, key));
  };
})();
