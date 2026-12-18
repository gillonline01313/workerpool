/* Admin → File status. Keeps the status of each client's file after it has been submitted to IRCC, until the final
   approval or refusal:
   - a search bar like the console's (Ctrl/⌘+K) one, for this tool: name, email, phone, application number or file;
   - send a status update: status, message and documents (each with a name you type), emailed to the client from the
     chosen RCIC with a link to their file status page, where the documents are downloaded;
   - each update shows whether its email was delivered and opened, when the client viewed it on their page and
     downloaded its documents; one they haven't viewed can be recalled (cancelled at Resend inside the recall window,
     or taken off their page after it went out), with the result shown as the confirmation;
   - the client can ask for a status update from that page (link in every email): it's emailed to the admin, alerts
     the phone, and shows here until it's answered;
   - Approved / Refused / Withdrawn closes the file.
   Loaded by admin/index.html; the API is functions/api/fstatus/[[path]].js. Opens at /admin/#fstatus=<id>. */
(function () {
  // Integrated File Management System (partner portal): when a client is chosen first (window.WP_CLIENT), this
  // screen shows only that client's items and new ones start with their details.
  const WPC = () => window.WP_CLIENT || null;
  const forClient = (name, email) => { const c = WPC(); if (!c) return true; const e = String(email || "").trim().toLowerCase();
    return c.email ? e === c.email : String(name || "").trim().toLowerCase() === c.name.trim().toLowerCase(); };

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const dayOf = (t) => t ? new Date(t.length === 10 ? t + "T12:00:00" : t).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }) : "–";
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
  const OK_EXT = /\.(pdf|jpe?g|png|docx?)$/i, MAX = 10 * 1024 * 1024;
  let KEY = "", body = null, bIv = null, focusId = null;
  const S = { filter: "active", q: "", list: null, statuses: {}, final: [], rcics: [], open: null, file: null, events: [], view: "cases", made: null };

  const css = `
.fs-wrap{display:flex;flex-direction:column;gap:14px}
.fs-find{position:relative;max-width:720px}
.fs-find label{display:flex;align-items:center;gap:10px;width:100%;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--bg);color:var(--muted);cursor:text}
.fs-find label:focus-within{border-color:var(--accent);color:var(--fg);box-shadow:0 0 0 3px var(--accent-soft)}
.fs-find input{flex:1;border:0;background:transparent;font:inherit;font-size:.95rem;color:var(--fg);outline:none;min-width:0}
.fs-find kbd{font:inherit;font-size:.7rem;border:1px solid var(--line);border-radius:5px;padding:1px 6px;background:var(--surface)}
.fs-res{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:30;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.18);max-height:min(420px,60vh);overflow:auto;padding:6px}
.fs-hit{display:flex;justify-content:space-between;gap:10px;width:100%;text-align:left;font:inherit;border:0;background:transparent;color:var(--fg);padding:9px 10px;border-radius:8px;cursor:pointer}
.fs-hit.on,.fs-hit:hover{background:var(--accent-soft)}
.fs-hit small{display:block;color:var(--muted);font-size:.78rem}
.fs-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.fs-seg{display:flex;gap:6px;flex-wrap:wrap}
.fs-seg button{font:inherit;font-size:.82rem;font-weight:600;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:999px;padding:6px 12px;cursor:pointer}
.fs-seg button[aria-pressed="true"]{background:var(--accent);color:var(--surface);border-color:var(--accent)}
.fs-seg .n{font-size:.72rem;opacity:.8;margin-left:3px}
.fs-seg .req{background:#b3412e;color:#fff;border-radius:999px;padding:0 6px;margin-left:4px;font-size:.72rem}
.fs-card{border:1px solid var(--line);border-radius:14px;background:var(--surface);padding:16px;display:flex;flex-direction:column;gap:12px}
.fs-card h3{margin:0;font-size:1.05rem}
.fs-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
@media (max-width:800px){.fs-grid{grid-template-columns:1fr 1fr}}
@media (max-width:520px){.fs-grid{grid-template-columns:1fr}}
.fs-l{display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)}
.fs-l.full{grid-column:1/-1}
.fs-in{font:inherit;font-size:.9rem;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%}
textarea.fs-in{min-height:90px;resize:vertical}
.fs-btn{font:inherit;font-weight:600;font-size:.86rem;padding:9px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none}
.fs-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.fs-btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.fs-btn:disabled{opacity:.5;cursor:not-allowed}
.fs-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.fs-err{color:#b3412e;font-size:.86rem;min-height:1.2em}
.fs-mut{color:var(--muted);font-size:.86rem}
.fs-list{display:flex;flex-direction:column;gap:8px}
.fs-row{display:grid;grid-template-columns:1.3fr 1.4fr 1fr .9fr;gap:10px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:11px 14px;background:var(--surface);cursor:pointer;text-align:left;font:inherit;color:var(--fg)}
.fs-row.req{border:2px solid #b3412e}
@media (max-width:720px){.fs-row{grid-template-columns:1fr 1fr}}
.fs-row small{display:block;color:var(--muted);font-size:.78rem;overflow-wrap:anywhere}
.fs-chip{display:inline-block;font-size:.72rem;font-weight:700;letter-spacing:.03em;border-radius:999px;padding:3px 9px;background:var(--accent-soft);color:var(--fg)}
.fs-chip.ok{background:#dcefe3;color:#1f5d39}.fs-chip.bad{background:#f6e0da;color:#8a2d1d}.fs-chip.off{background:var(--line);color:var(--muted)}
.fs-chip.rq{background:#b3412e;color:#fff}
.fs-ask{border:2px solid #b3412e;border-radius:14px;padding:14px 16px;background:var(--surface);display:flex;flex-direction:column;gap:8px}
.fs-ask p{margin:0;white-space:pre-wrap}
.fs-kv{display:grid;grid-template-columns:170px 1fr;gap:4px 12px;font-size:.9rem;margin:0}
.fs-kv dt{color:var(--muted)}.fs-kv dd{margin:0;overflow-wrap:anywhere}
.fs-docrow{display:grid;grid-template-columns:1.2fr 1.4fr auto;gap:8px;align-items:center}
@media (max-width:620px){.fs-docrow{grid-template-columns:1fr}}
.fs-tl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.fs-tl li{position:relative;padding:0 0 16px 24px;border-left:2px solid var(--line);margin-left:7px}
.fs-tl li:last-child{border-left-color:transparent;padding-bottom:0}
.fs-tl li::before{content:"";position:absolute;left:-8px;top:2px;width:14px;height:14px;border-radius:50%;background:var(--surface);border:3px solid var(--accent)}
.fs-tl li.cl::before{border-color:#b3412e}.fs-tl li.nt::before{border-color:var(--muted)}
.fs-tl .w{font-size:.78rem;color:var(--muted)}
.fs-tl .m{white-space:pre-wrap;margin-top:3px;font-size:.9rem}
.fs-dl{font:inherit;font-size:.82rem;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer;margin:6px 6px 0 0}
.fs-link{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.fs-link input{flex:1;min-width:220px}
.fs-seen{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.fs-pill{font-size:.74rem;font-weight:600;border-radius:999px;padding:2px 9px;background:var(--line);color:var(--fg)}
.fs-pill.ok{background:#dcefe3;color:#1f5d39}.fs-pill.wait{background:#f6ebdc;color:#7a4a17}.fs-pill.bad{background:#f6e0da;color:#8a2d1d}
.fs-tl li.rc{opacity:.6}.fs-tl li.rc .m{text-decoration:line-through}
.fs-rcl{margin-top:8px;border:1px dashed #b3412e;border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;font-size:.88rem}
.fs-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#1a2629;color:#fff;padding:10px 16px;border-radius:999px;font-size:.88rem;font-weight:600;z-index:99;box-shadow:0 6px 20px rgba(0,0,0,.25)}`;
  const addCss = () => { if (document.getElementById("fsCss")) return; const s = document.createElement("style"); s.id = "fsCss"; s.textContent = css; document.head.appendChild(s); };
  const $ = (s) => body && body.querySelector(s);

  async function call(path, data) {
    const r = await fetch("/api/fstatus/admin/" + path, data === undefined ? { headers: { "x-admin-key": KEY }, cache: "no-store" }
      : { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify(data) });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (r.status === 401) throw new Error("Admin key expired. Lock and unlock again.");
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed.");
    return j;
  }
  function toast(t) { let el = document.getElementById("fsToast"); if (!el) { el = document.createElement("div"); el.id = "fsToast"; el.className = "fs-toast"; document.body.appendChild(el); }
    el.textContent = t; el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 3500); }
  const chip = (f) => { const c = f.status === "approved" ? "ok" : f.status === "refused" ? "bad" : f.final ? "off" : ""; return `<span class="fs-chip ${c}">${esc(f.label || S.statuses[f.status] || f.status)}</span>`; };
  // cur: an RCIC id, "none" (send as WorkerPool) or "" (not chosen yet: the admin must pick one).
  const rcicOpts = (cur) => window.WP_PORTAL ? `<option value="none" selected>Your firm (${esc(window.WP_PORTAL.from || "your RCIC")})</option>` : rcicOpts0(cur);
  const rcicOpts0 = (cur) => { const has = S.rcics.some((r) => r.id === cur); return `<option value=""${!has && cur !== "none" ? " selected" : ""} disabled>Choose the RCIC…</option>${S.rcics.map((r) => `<option value="${esc(r.id)}"${r.id === cur ? " selected" : ""}>${esc(r.name)}${r.firm ? " · " + esc(r.firm) : ""}</option>`).join("")}<option value="none"${cur === "none" ? " selected" : ""}>No RCIC: send as WorkerPool</option>`; };
  const lastRcic = () => { try { const v = localStorage.getItem("wp_last_rcic") || ""; return S.rcics.some((r) => r.id === v) ? v : ""; } catch (e) { return ""; } };
  const rcicVal = (sel) => (!sel || sel.value === "__new" ? "" : sel.value);
  const fileRcic = (f) => (f.rcic_id && S.rcics.some((r) => r.id === f.rcic_id) ? f.rcic_id : lastRcic());
  const keepRcic = (sel) => sel && sel.addEventListener("change", () => { if (sel.value && sel.value !== "__new") { try { localStorage.setItem("wp_last_rcic", sel.value); } catch (e) {} } });
  addEventListener("wp-rcics", (e) => { S.rcics = e.detail || S.rcics; });

  /* ---------- badge: open client requests ---------- */
  async function badge(key) {
    if (key) KEY = key;
    const t = document.getElementById("fsTab"); if (!t || !KEY) return;
    const run = async () => { try { const j = await call("badge"); const n = j.requests || 0; t.textContent = n ? `File status (${n})` : "File status"; } catch (e) {} };
    await run(); clearInterval(bIv); bIv = setInterval(run, 60000);
  }

  /* ---------- load ---------- */
  async function load(key, el) {
    KEY = key; body = el; addCss();
    try { const j = await call("list"); S.list = j.rows; S.statuses = j.statuses; S.final = j.final; S.rcics = j.rcics || []; }
    catch (e) { body.innerHTML = `<div class="wpa-empty">${esc(e.message)}</div>`; return; }
    if (focusId) { S.open = focusId; focusId = null; S.view = "cases"; }
    if (S.open) return openFile(S.open, true);
    if (S.view === "make" && $("#fsNew")) return;   // don't wipe a half-typed form on the minute refresh
    if ($("#fsRows") && document.activeElement && document.activeElement.id === "fsQ") { drawRows(); return; }   // searching: keep the box as it is
    drawList();
  }
  const isFinal = (f) => S.final.includes(f.status);
  const groups = () => {
    const L = S.list || [];
    return { requests: L.filter((f) => f.req_open), active: L.filter((f) => !isFinal(f)), approved: L.filter((f) => f.status === "approved"),
      refused: L.filter((f) => f.status === "refused"), closed: L.filter((f) => isFinal(f)), all: L };
  };
  const hay = (f) => [f.name, f.email, f.phone, f.title, f.app_no, f.rcic_name, f.label].join(" ").toLowerCase();
  const digits = (s) => String(s || "").replace(/\D/g, "");
  function matches(f, q) {
    q = q.trim().toLowerCase(); if (!q) return true;
    if (q.split(/\s+/).every((w) => hay(f).includes(w))) return true;
    const d = digits(q); return d.length >= 4 && (digits(f.phone).includes(d) || digits(f.app_no).includes(d));
  }

  /* ---------- the search bar (a copy of the console's Ctrl/⌘+K box, for this tool) ---------- */
  function finder(host) {
    host.innerHTML = `<div class="fs-find"><label><span aria-hidden="true">🔍</span><input id="fsQ" type="search" autocomplete="off" placeholder="Find a client: name, email, phone or application number…" value="${esc(S.q)}"><kbd>/</kbd></label><div class="fs-res" id="fsRes" hidden></div></div>`;
    const q = host.querySelector("#fsQ"), res = host.querySelector("#fsRes"); let sel = 0, hits = [];
    const draw = () => {
      const s = q.value.trim();
      if (!s) { res.hidden = true; return; }
      hits = (S.list || []).filter((f) => matches(f, s)).slice(0, 12); sel = Math.min(sel, Math.max(0, hits.length - 1));
      res.hidden = false;
      res.innerHTML = hits.length ? hits.map((f, i) => `<button type="button" class="fs-hit${i === sel ? " on" : ""}" data-i="${i}"><span>👤 ${esc(f.name)}<small>${esc(f.email || "")}${f.phone ? " · " + esc(f.phone) : ""}</small></span><span style="text-align:right">${chip(f)}<small>${esc(f.title || "")}${f.app_no ? " · " + esc(f.app_no) : ""}${f.req_open ? " · update requested" : ""}</small></span></button>`).join("")
        : `<p class="fs-mut" style="padding:8px 10px;margin:0">No file matches. <a href="#" id="fsMk">Start a file for “${esc(s)}” →</a></p>`;
      res.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => pick(hits[+b.dataset.i])));
      const mk = res.querySelector("#fsMk"); if (mk) mk.onclick = (e) => { e.preventDefault(); res.hidden = true; S.view = "make"; drawNew({ q: s }); };
      const on = res.querySelector(".fs-hit.on"); if (on) on.scrollIntoView({ block: "nearest" });
    };
    const pick = (f) => { if (!f) return; res.hidden = true; openFile(f.id); };
    q.oninput = () => { S.q = q.value; sel = 0; draw(); if (S.view === "cases" && !S.open) drawRows(); };
    q.onfocus = draw;
    q.onkeydown = (e) => {
      if (e.key === "ArrowDown") { sel = Math.min(hits.length - 1, sel + 1); draw(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
      else if (e.key === "Enter") { pick(hits[sel]); e.preventDefault(); }
      else if (e.key === "Escape") { res.hidden = true; q.blur(); }
    };
    return q;
  }
  // a click outside a search box closes its results
  document.addEventListener("pointerdown", (e) => { document.querySelectorAll(".fs-find").forEach((h) => { if (!h.contains(e.target)) { const r = h.querySelector(".fs-res"); if (r) r.hidden = true; } }); });
  // "/" jumps to this tool's search box while File status is on screen.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const q = document.getElementById("fsQ"); if (!q || !q.isConnected || q.offsetParent === null) return;
    const t = e.target; if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    e.preventDefault(); q.focus(); q.select();
  });

  /* ---------- list ---------- */
  function drawList() {
    S.open = null; S.file = null;
    const G = groups();
    if (S.filter === "requests" && !G.requests.length) S.filter = "active";
    const seg = [["requests", "Update requested"], ["active", "Active"], ["approved", "Approved"], ["refused", "Refused"], ["closed", "All closed"], ["all", "All"]];
    body.innerHTML = `<div class="fs-wrap"><div id="fsFindHost"></div>
      <div class="fs-bar"><div class="fs-seg">${seg.map(([v, l]) => `<button type="button" data-f="${v}" aria-pressed="${S.filter === v}">${l}${v === "requests" ? (G.requests.length ? `<span class="req">${G.requests.length}</span>` : "") : `<span class="n">${G[v].length}</span>`}</button>`).join("")}</div>
        <button class="fs-btn" type="button" id="fsAdd" style="margin-left:auto">＋ New file</button></div>
      <div class="fs-list" id="fsRows"></div></div>`;
    finder($("#fsFindHost"));
    body.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; drawList(); }));
    $("#fsAdd").onclick = () => { S.view = "make"; drawNew(WPC() ? { client: WPC() } : {}); };
    drawRows();
  }
  function drawRows() {
    const box = $("#fsRows"); if (!box) return;
    const R = (groups()[S.filter] || []).filter((f) => forClient(f.name, f.email) && matches(f, S.q));
    box.innerHTML = R.length ? R.map((f) => `<button type="button" class="fs-row${f.req_open ? " req" : ""}" data-id="${esc(f.id)}">
        <span><b>${esc(f.name)}</b><small>${esc(f.email || "")}${f.phone ? " · " + esc(f.phone) : ""}</small></span>
        <span>${esc(f.title || "–")}<small>${f.app_no ? "App # " + esc(f.app_no) : "No application number"}${f.rcic_name ? " · RCIC " + esc(f.rcic_name) : ""}</small></span>
        <span>${f.req_open ? `<span class="fs-chip rq">Update requested</span><small>${when(f.req_at)}</small>` : chip(f)}</span>
        <span><small>Last update</small>${dayOf(f.last_update || f.created)}<small>${f.seen === "viewed" ? "✅ viewed by client" : f.seen === "opened" ? "📬 email opened, page not viewed" : "⏳ not viewed yet"}</small></span></button>`).join("")
      : `<div class="wpa-empty">${(S.list || []).length ? "Nothing here" + (S.q ? " matching your search" : "") + "." : "No files yet. Press ＋ New file to add a client whose file has been submitted."}</div>`;
    box.querySelectorAll("[data-id]").forEach((b) => (b.onclick = () => openFile(b.dataset.id)));
  }

  /* ---------- new file ---------- */
  function drawNew(pre) {
    S.open = null;
    const st = Object.entries(S.statuses).filter(([k]) => k !== "update");
    body.innerHTML = `<div class="fs-wrap" id="fsNew"><div class="fs-acts"><button class="fs-btn g" type="button" id="fsBack">← All files</button></div>
      <div class="fs-card"><h3>Start status updates for a submitted file</h3>
        <p class="fs-mut" style="margin:0">Pick the client from Intake forms, Final review, Temporary forms or the CRM to fill this in, or type it.</p>
        <div class="fs-find"><label><span aria-hidden="true">🔍</span><input id="fsPick" autocomplete="off" placeholder="Find the client in every tab: name or email…" value="${esc(pre.q || "")}"></label><div class="fs-res" id="fsPickRes" hidden></div></div>
        <div class="fs-grid">
          <label class="fs-l">Client name *<input class="fs-in" id="n_name" value="${esc(pre.client ? pre.client.name : pre.q && !/@/.test(pre.q) ? pre.q : "")}"></label>
          <label class="fs-l">Email * (updates go here)<input class="fs-in" id="n_email" type="email" value="${esc(pre.client ? pre.client.email : pre.q && /@/.test(pre.q) ? pre.q : "")}"></label>
          <label class="fs-l">Phone<input class="fs-in" id="n_phone" value="${esc(pre.client ? pre.client.phone || "" : "")}"></label>
          <label class="fs-l">File (what was applied for)<input class="fs-in" id="n_title" placeholder="e.g. Work permit extension (inside Canada)"></label>
          <label class="fs-l">IRCC application number<input class="fs-in" id="n_app" placeholder="e.g. W307123456"></label>
          <label class="fs-l">Date submitted<input class="fs-in" id="n_sub" type="date" value="${new Date().toLocaleDateString("en-CA")}"></label>
          <label class="fs-l">Current status<select class="fs-in" id="n_status">${st.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
          <label class="fs-l">Emails come from (RCIC) *<select class="fs-in" id="fsRcic">${rcicOpts(lastRcic())}</select></label>
          <label class="fs-l">Private note (admin only)<input class="fs-in" id="n_note"></label>
          <label class="fs-l full">Message in the first email (optional)<textarea class="fs-in" id="n_msg" placeholder="e.g. Processing times for this application are currently about 120 days."></textarea></label>
        </div>
        <label style="display:flex;gap:8px;align-items:center;font-size:.9rem"><input type="checkbox" id="n_mail" checked> Email the client now (their file status link, from the RCIC)</label>
        <div class="fs-err" id="n_err"></div>
        <div class="fs-acts"><button class="fs-btn" type="button" id="n_go">Create file</button></div>
        <input type="hidden" id="n_src_type"><input type="hidden" id="n_src_id"></div></div>`;
    $("#fsBack").onclick = () => { S.view = "cases"; drawList(); };
    keepRcic($("#fsRcic"));
    const q = $("#fsPick"), res = $("#fsPickRes"); let t = 0;
    const find = async () => {
      const s = q.value.trim(); if (s.length < 2) { res.hidden = true; return; }
      res.hidden = false; res.innerHTML = `<p class="fs-mut" style="padding:8px 10px;margin:0">Searching every tab…</p>`;
      try { const j = await call("find?q=" + encodeURIComponent(s)); if (q.value.trim() !== s) return;
        res.innerHTML = j.rows.length ? j.rows.map((r, i) => `<button type="button" class="fs-hit" data-i="${i}"><span>👤 ${esc(r.name || r.email)}<small>${esc(r.email || "no email")}${r.phone ? " · " + esc(r.phone) : ""}</small></span><span style="text-align:right"><small>${esc(r.sub)}</small><small>${esc(r.at)}</small></span></button>`).join("")
          : `<p class="fs-mut" style="padding:8px 10px;margin:0">No one found. Type the details below.</p>`;
        res.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { const r = j.rows[+b.dataset.i]; res.hidden = true;
          $("#n_name").value = r.name || ""; $("#n_email").value = r.email || ""; $("#n_phone").value = r.phone || "";
          if (r.title && !$("#n_title").value) $("#n_title").value = r.title;
          if (r.rcic && S.rcics.some((x) => x.id === r.rcic)) $("#fsRcic").value = r.rcic;
          $("#n_src_type").value = r.src_type; $("#n_src_id").value = r.src_id; q.value = r.name || r.email; }));
      } catch (e) { res.innerHTML = `<p class="fs-err" style="padding:8px 10px;margin:0">${esc(e.message)}</p>`; }
    };
    q.oninput = () => { clearTimeout(t); t = setTimeout(find, 250); };
    q.onkeydown = (e) => { if (e.key === "Escape") res.hidden = true; };
    if (pre.q) find();
    $("#n_go").onclick = async () => {
      const b = $("#n_go"); $("#n_err").textContent = "";
      if (!rcicVal($("#fsRcic"))) { $("#n_err").textContent = "Choose the RCIC the client's emails come from (or No RCIC)."; $("#fsRcic").focus(); return; }
      b.disabled = true;
      try {
        const j = await call("create", { name: $("#n_name").value, email: $("#n_email").value, phone: $("#n_phone").value, title: $("#n_title").value, app_no: $("#n_app").value,
          submitted_on: $("#n_sub").value, status: $("#n_status").value, rcic: rcicVal($("#fsRcic")), note: $("#n_note").value, message: $("#n_msg").value,
          email_client: $("#n_mail").checked, src_type: $("#n_src_type").value, src_id: $("#n_src_id").value });
        toast(j.emailed ? "File created and the client was emailed" : $("#n_mail").checked ? "File created, but the email couldn't be sent" : "File created");
        S.view = "cases"; const l = await call("list"); S.list = l.rows; openFile(j.id);
      } catch (e) { $("#n_err").textContent = e.message; b.disabled = false; }
    };
    (pre.q && /@/.test(pre.q) ? $("#n_name") : q).focus();
  }

  /* ---------- one file ---------- */
  async function openFile(id, quiet) {
    S.open = id;
    if (!quiet || !S.file) body.innerHTML = `<div class="wpa-empty">Opening…</div>`;
    try { const j = await call("file?id=" + encodeURIComponent(id)); S.file = j.file; S.events = j.events; S.statuses = j.statuses; S.rcics = j.rcics || S.rcics; }
    catch (e) { body.innerHTML = `<div class="wpa-empty">${esc(e.message)} <a href="#" id="fsBk">Back to all files</a></div>`; const b = $("#fsBk"); if (b) b.onclick = (x) => { x.preventDefault(); drawList(); }; return; }
    // a minute refresh while you're typing an update leaves the page alone
    if (quiet && $("#fsUpd") && ($("#u_msg").value.trim() || $("#nt_msg").value.trim() || body.querySelector(".fs-docrow") || body.querySelector("details[open]") || body.querySelector(".fs-rcl [data-go]") || (document.activeElement && body.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)))) return;
    if (window.WPRecent) window.WPRecent.client("fstatus", S.file.id, S.file.name, ["File status", S.file.title].filter(Boolean).join(" · "));
    drawFile();
  }
  function drawFile() {
    const f = S.file, fin = f.final;
    const reqs = S.events.filter((e) => e.kind === "request" && !e.answered);
    const stOpts = `<option value="update">Keep status (${esc(f.label)}): general update</option>` + Object.entries(S.statuses).filter(([k]) => k !== "update").map(([k, l]) => `<option value="${k}">${esc(l)}${S.final.includes(k) ? " (final: closes the file)" : ""}</option>`).join("");
    const ev = S.events.map((e) => {
      const head = e.kind === "request" ? `🙋 Client asked for a status update${e.answered ? ` <span class="fs-mut">(answered ${dayOf(e.answered)})</span>` : ` <span class="fs-chip rq">open</span>`}`
        : e.kind === "note" ? `📝 Private note${e.status ? ` · ${esc(S.statuses[e.status] || e.status)}` : ""}`
        : e.kind === "created" ? `📂 File started · ${esc(S.statuses[e.status] || e.status)}`
        : e.status === "update" ? "✉️ Update" : `✉️ ${esc(S.statuses[e.status] || e.status)}`;
      const mail = e.by === "admin" && e.kind !== "note" && !e.emailed ? " · not emailed" : "";
      return `<li class="${e.kind === "request" ? "cl" : e.kind === "note" ? "nt" : ""}${e.recalled_at ? " rc" : ""}"><div class="w">${when(e.at)}${mail}</div><div><b>${head}</b>${e.recalled_at ? ` <span class="fs-pill bad">Recalled</span>` : ""}</div>${e.body ? `<div class="m">${esc(e.body)}</div>` : ""}
        ${e.docs && e.docs.length ? `<div>${e.docs.map((d) => `<button type="button" class="fs-dl" data-doc="${esc(d.id)}" data-n="${esc(d.name)}">📄 ${esc(d.name)} · ${kb(d.size)}${d.downloaded_at ? ` · ⬇ client downloaded ${when(d.downloaded_at)}${d.downloads > 1 ? ` (${d.downloads}×)` : ""}` : e.recalled_at ? "" : " · not downloaded"}</button>`).join("")}</div>` : ""}
        ${e.kind === "update" || e.kind === "created" ? seenLine(e) : ""}</li>`;
    }).join("");
    body.innerHTML = `<div class="fs-wrap"><div id="fsFindHost"></div>
      <div class="fs-acts"><button class="fs-btn g" type="button" id="fsBack">← All files</button></div>
      <div class="fs-card"><div class="fs-acts" style="justify-content:space-between"><h3>${esc(f.name)}</h3><span>${chip(f)}</span></div>
        <dl class="fs-kv"><dt>Email</dt><dd>${esc(f.email)}</dd>${f.phone ? `<dt>Phone</dt><dd>${esc(f.phone)}</dd>` : ""}<dt>File</dt><dd>${esc(f.title || "–")}</dd>
          <dt>Application number</dt><dd>${esc(f.app_no || "–")}</dd><dt>Submitted</dt><dd>${dayOf(f.submitted_on)}</dd><dt>${window.WP_PORTAL ? "Emails from" : "RCIC"}</dt><dd>${window.WP_PORTAL ? esc(window.WP_PORTAL.from) : f.rcic_name ? esc(f.rcic_name + (f.rcic_firm ? " · " + f.rcic_firm : "")) : "None (as WorkerPool)"}</dd>
          <dt>Client page</dt><dd>${f.opens ? `opened ${f.opens}× · last ${when(f.last_open)}` : "not opened yet"}</dd>${f.note ? `<dt>Note</dt><dd>${esc(f.note)}</dd>` : ""}${f.closed_at ? `<dt>Closed</dt><dd>${dayOf(f.closed_at)}</dd>` : ""}</dl>
        <div class="fs-link"><input class="fs-in" readonly value="${esc(f.link)}" id="fsLink"><button class="fs-btn g" type="button" id="fsCopy">Copy client link</button><button class="fs-btn g" type="button" id="fsResend">Email the link again</button></div></div>
      ${reqs.length ? `<div class="fs-ask"><b>🙋 ${esc(f.name)} asked for a status update · ${when(reqs[0].at)}${reqs.length > 1 ? ` (${reqs.length} requests)` : ""}</b>${reqs.filter((e) => e.body).map((e) => `<p>“${esc(e.body)}”</p>`).join("")}
        <p class="fs-mut">Answer with a status update below: it's emailed to them and closes the request.</p><div class="fs-acts"><button class="fs-btn g" type="button" id="fsDismiss">Mark handled without emailing</button></div></div>` : ""}
      ${fin ? `<div class="fs-card"><h3>This file is closed (${esc(f.label)})</h3><p class="fs-mut" style="margin:0">The client can still open their page and documents, but can't ask for updates. You can still send them a message below.</p>
        <div class="fs-acts"><button class="fs-btn g" type="button" id="fsReopen">Reopen the file</button></div></div>` : ""}
      <div class="fs-card" id="fsUpd"><h3>Send a status update</h3>
        <div class="fs-grid"><label class="fs-l">Status<select class="fs-in" id="u_status">${stOpts}</select></label>
          <label class="fs-l">Email comes from (RCIC) *<select class="fs-in" id="fsURcic">${rcicOpts(fileRcic(f))}</select></label>
          <label class="fs-l">Send<select class="fs-in" id="u_delay"><option value="10">In 10 minutes (recall cancels it)</option><option value="30">In 30 minutes (recall cancels it)</option><option value="60">In 1 hour (recall cancels it)</option><option value="0">Now</option></select></label>
          ${f.rcic_id || window.WP_PORTAL ? "" : `<span class="fs-mut fs-l full">This file had no RCIC: the one you pick is saved on it.</span>`}
          <label class="fs-l full">Message to the client<textarea class="fs-in" id="u_msg" placeholder="e.g. IRCC has requested your biometrics. Please book an appointment within 30 days; the letter is attached."></textarea></label></div>
        <div><div class="fs-l" style="margin-bottom:6px">Documents (the email lists them by the name you type; the client downloads them from their secure status page, and a recall blocks them)</div><div id="u_docs" style="display:flex;flex-direction:column;gap:8px"></div>
          <button class="fs-btn g" type="button" id="u_add" style="margin-top:8px">＋ Add a document</button></div>
        <label style="display:flex;gap:8px;align-items:center;font-size:.9rem"><input type="checkbox" id="u_mail" checked> Email this to ${esc(f.email)}</label>
        <div class="fs-err" id="u_err"></div>
        <div class="fs-acts"><button class="fs-btn" type="button" id="u_go">Send update</button></div></div>
      <div class="fs-card"><h3>File history</h3>${ev ? `<ul class="fs-tl">${ev}</ul>` : `<p class="fs-mut">Nothing yet.</p>`}
        <div class="fs-acts"><input class="fs-in" id="nt_msg" placeholder="Add a private note (the client never sees it)" style="flex:1;min-width:220px"><button class="fs-btn g" type="button" id="nt_go">Add note</button></div></div>
      <details class="fs-card"><summary style="cursor:pointer;font-weight:700">Edit details</summary>
        <div class="fs-grid" style="margin-top:12px">
          <label class="fs-l">Client name<input class="fs-in" id="e_name" value="${esc(f.name)}"></label>
          <label class="fs-l">Email<input class="fs-in" id="e_email" type="email" value="${esc(f.email)}"></label>
          <label class="fs-l">Phone<input class="fs-in" id="e_phone" value="${esc(f.phone || "")}"></label>
          <label class="fs-l">File<input class="fs-in" id="e_title" value="${esc(f.title || "")}"></label>
          <label class="fs-l">IRCC application number<input class="fs-in" id="e_app" value="${esc(f.app_no || "")}"></label>
          <label class="fs-l">Date submitted<input class="fs-in" id="e_sub" type="date" value="${esc(f.submitted_on || "")}"></label>
          <label class="fs-l">RCIC<select class="fs-in" id="fsERcic">${rcicOpts(f.rcic_id || "none")}</select></label>
          <label class="fs-l" style="grid-column:span 2">Private note<input class="fs-in" id="e_note" value="${esc(f.note || "")}"></label></div>
        <div class="fs-err" id="e_err"></div>
        <div class="fs-acts"><button class="fs-btn" type="button" id="e_go">Save details</button><button class="fs-btn red" type="button" id="e_del" style="margin-left:auto">Delete file</button></div></details></div>`;
    finder($("#fsFindHost"));
    $("#fsBack").onclick = async () => { S.open = null; try { const l = await call("list"); S.list = l.rows; } catch (e) {} drawList(); };
    $("#fsCopy").onclick = async () => { try { await navigator.clipboard.writeText(f.link); toast("Link copied"); } catch (e) { $("#fsLink").select(); } };
    $("#fsResend").onclick = () => act($("#fsResend"), () => call("resend-link", { id: f.id }), "Link emailed to " + f.email, false);
    if ($("#fsDismiss")) $("#fsDismiss").onclick = () => act($("#fsDismiss"), () => call("dismiss", { id: f.id }), "Request marked as handled");
    if ($("#fsReopen")) $("#fsReopen").onclick = () => act($("#fsReopen"), () => call("reopen", { id: f.id }), "File reopened");
    keepRcic($("#fsURcic"));
    const docs = $("#u_docs");
    const addRow = () => { const d = document.createElement("div"); d.className = "fs-docrow";
      d.innerHTML = `<input class="fs-in" placeholder="Document name, e.g. Biometrics instruction letter" maxlength="120"><input class="fs-in" type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"><button class="fs-btn g" type="button" title="Remove">✕</button>`;
      const [nm, fi, x] = d.children;
      fi.onchange = () => { const file = fi.files[0]; if (file && !nm.value.trim()) nm.value = file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " "); };
      x.onclick = () => d.remove(); docs.appendChild(d); nm.focus(); };
    $("#u_add").onclick = addRow;
    $("#u_status").onchange = () => { const v = $("#u_status").value; $("#u_go").textContent = S.final.includes(v) ? `Send update and close the file (${S.statuses[v]})` : "Send update"; };
    $("#u_go").onclick = sendUpdate;
    $("#nt_go").onclick = () => { const m = $("#nt_msg").value.trim(); if (!m) return; act($("#nt_go"), () => call("note", { id: f.id, message: m }), "Note added"); };
    body.querySelectorAll("[data-doc]").forEach((b) => (b.onclick = () => download(b.dataset.doc, b.dataset.n, b)));
    body.querySelectorAll("[data-recall]").forEach((b) => (b.onclick = () => recallBox(b.dataset.recall)));
    $("#e_go").onclick = () => act($("#e_go"), () => call("edit", { id: f.id, name: $("#e_name").value, email: $("#e_email").value, phone: $("#e_phone").value, title: $("#e_title").value,
      app_no: $("#e_app").value, submitted_on: $("#e_sub").value, rcic: rcicVal($("#fsERcic")) || undefined, note: $("#e_note").value }), "Details saved", true, "#e_err");
    $("#e_del").onclick = async () => {
      if (!confirm(`Delete the file status for ${f.name}? Every update, request and document in it is deleted for good, and their link stops working.`)) return;
      try { await call("delete", { id: f.id, confirm: "DELETE" }); toast("File deleted"); S.list = (S.list || []).filter((x) => x.id !== f.id); S.open = null; drawList(); }
      catch (e) { $("#e_err").textContent = e.message; }
    };
  }
  // Delivered / opened / viewed for one update, and its Recall button.
  const STATE = { scheduled: ["wait", "⏳ Email scheduled"], queued: ["wait", "Email queued"], sent: ["", "✉️ Email sent"], delivered: ["ok", "✉️ Email delivered"],
    opened: ["ok", "📬 Email opened"], clicked: ["ok", "📬 Link clicked"], delivery_delayed: ["wait", "Email delayed"], bounced: ["bad", "Email bounced"], complained: ["bad", "Marked as spam"], canceled: ["bad", "Email cancelled"] };
  function seenLine(e) {
    if (e.recalled_at) return `<div class="fs-seen"><span class="fs-pill bad">↩ Recalled ${when(e.recalled_at)}</span><span class="fs-pill">${esc(e.recall_note || "")}</span></div>`;
    const now = Date.now(), waiting = e.send_at && Date.parse(e.send_at) > now, P = [];
    if (e.emailed) {
      if (waiting) P.push(`<span class="fs-pill wait">⏳ Goes out ${when(e.send_at)} · recall cancels it</span>`);
      else if (e.email_state && STATE[e.email_state] && !(e.opened_at && ["sent", "delivered"].includes(e.email_state))) P.push(`<span class="fs-pill ${STATE[e.email_state][0]}">${STATE[e.email_state][1]}</span>`);
      if (e.opened_at) P.push(`<span class="fs-pill ok">📬 Email opened ${when(e.opened_at)}${e.opens > 1 ? ` (${e.opens}×)` : ""}</span>`);
      else if (!waiting) P.push(`<span class="fs-pill">Email not opened yet</span>`);
    }
    P.push(e.viewed_at ? `<span class="fs-pill ok">👁 Viewed on status page ${when(e.viewed_at)}</span>` : waiting ? "" : `<span class="fs-pill wait">👁 Not viewed on status page yet</span>`);
    const can = e.kind === "update" && !e.viewed_at;
    return `<div class="fs-seen">${P.join("")}${can ? `<button type="button" class="fs-dl" data-recall="${esc(e.id)}" style="margin:0;border-color:#b3412e;color:#b3412e">↩ Recall</button>` : ""}</div><div data-rbox="${esc(e.id)}"></div>`;
  }
  function recallBox(id) {
    const e = S.events.find((x) => x.id === id), box = body.querySelector(`[data-rbox="${id}"]`); if (!e || !box) return;
    const waiting = e.send_at && Date.parse(e.send_at) > Date.now() && e.resend_id, sent = e.emailed && !waiting;
    box.innerHTML = `<div class="fs-rcl"><b>Recall this update?</b>
      <span>${waiting ? `The email hasn't gone out yet (it goes at ${when(e.send_at)}). Recall cancels it at the email service, so ${esc(S.file.name)} never gets it. You'll see the service's confirmation.`
        : sent ? `The email already went out${e.opened_at ? ` and was <b>opened ${when(e.opened_at)}</b>` : ""}. It can't be taken back out of their inbox. Recall takes the update off their status page, blocks its documents${e.status !== "update" ? " and puts the status back" : ""}.`
        : `This update wasn't emailed. Recall takes it off their status page and blocks its documents.`}</span>
      ${sent ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-notify checked> Also email them “please disregard” (from the same RCIC)</label>` : ""}
      <div class="fs-acts"><button class="fs-btn red" type="button" data-go>↩ Recall now</button><button class="fs-btn g" type="button" data-no>Keep it</button></div><div class="fs-err" data-err></div></div>`;
    box.querySelector("[data-no]").onclick = () => (box.innerHTML = "");
    box.querySelector("[data-go]").onclick = async (ev) => {
      const b = ev.target; b.disabled = true; b.textContent = "Recalling…";
      try {
        const n = box.querySelector("[data-notify]");
        const j = await call("recall", { id: S.file.id, event: id, notify: n ? n.checked : false });
        S.lastRecall = { id, j };
        const l = await call("list"); S.list = l.rows; await openFile(S.file.id); badge();
        const msg = j.result === "cancelled" ? `✅ Recall confirmed: the email service reports the email as cancelled. ${S.file.name} won't receive it.`
          : j.result === "sent" ? `↩ Taken off the status page and documents blocked. The email had already gone out (email service: ${j.state || "sent"}), so it stays in their inbox${j.notified ? "; a “please disregard” email was sent" : ""}.`
          : "↩ Taken off the status page and documents blocked.";
        const nb = body.querySelector(`[data-rbox="${id}"]`); if (nb) nb.innerHTML = `<div class="fs-rcl" style="border-style:solid;border-color:${j.result === "cancelled" ? "#2f7a4f" : "#9a5b1e"}">${esc(msg)}</div>`;
        toast(j.result === "cancelled" ? "Recall confirmed" : "Update recalled from the status page");
      } catch (x) { box.querySelector("[data-err]").textContent = x.message; b.disabled = false; b.textContent = "↩ Recall now"; }
    };
  }
  async function act(btn, fn, done, reload = true, errSel) {
    btn.disabled = true;
    try { await fn(); toast(done); if (reload) { const l = await call("list"); S.list = l.rows; await openFile(S.open); badge(); } else btn.disabled = false; }
    catch (e) { btn.disabled = false; if (errSel && $(errSel)) $(errSel).textContent = e.message; else toast(e.message); }
  }
  async function download(id, name, b) {
    const old = b.textContent; b.disabled = true; b.textContent = "Downloading…";
    try { const r = await fetch("/api/fstatus/admin/doc?id=" + encodeURIComponent(id), { headers: { "x-admin-key": KEY } });
      if (!r.ok) { let j = {}; try { j = await r.json(); } catch (x) {} throw new Error(j.error || "Download failed."); }
      const cd = r.headers.get("content-disposition") || "", fn = (cd.match(/filename="([^"]+)"/) || [])[1] || name;
      const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = fn; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); b.textContent = old; }
    catch (e) { b.textContent = e.message; setTimeout(() => (b.textContent = old), 3000); }
    b.disabled = false;
  }
  async function sendUpdate() {
    const f = S.file, btn = $("#u_go"), err = $("#u_err"); err.textContent = "";
    const status = $("#u_status").value, msg = $("#u_msg").value.trim();
    const rows = [...body.querySelectorAll("#u_docs .fs-docrow")].map((d) => ({ name: d.children[0].value.trim(), file: d.children[1].files[0], row: d })).filter((x) => x.file || x.name);
    for (const x of rows) {
      if (!x.file) { err.textContent = `Choose the file for “${x.name}”, or remove that row.`; return; }
      if (!x.name) { err.textContent = `Type a name for ${x.file.name}: the client sees that name.`; x.row.children[0].focus(); return; }
      if (!OK_EXT.test(x.file.name)) { err.textContent = `${x.file.name}: send a PDF, JPG, PNG, DOC or DOCX file.`; return; }
      if (x.file.size > MAX) { err.textContent = `${x.file.name} is over 10 MB.`; return; }
    }
    if (status === "update" && !msg && !rows.length) { err.textContent = "Pick a status, write a message or add a document."; return; }
    if (!rcicVal($("#fsURcic"))) { err.textContent = "Choose the RCIC this email comes from (or No RCIC)."; $("#fsURcic").focus(); return; }
    if (S.final.includes(status) && !confirm(`Mark this file ${S.statuses[status]}? That closes the file: ${f.name} can no longer ask for updates (you can reopen it).`)) return;
    btn.disabled = true; const ids = [];
    try {
      for (let i = 0; i < rows.length; i++) {
        btn.textContent = `Uploading ${i + 1} of ${rows.length}…`;
        const x = rows[i];
        const r = await fetch("/api/fstatus/admin/upload?id=" + encodeURIComponent(f.id), { method: "POST", headers: { "x-admin-key": KEY, "x-file-name": encodeURIComponent(x.file.name), "x-doc-name": encodeURIComponent(x.name) }, body: x.file });
        const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error(`${x.file.name}: ${j.error || "upload failed."}`);
        ids.push(j.doc.id);
      }
      btn.textContent = "Sending…";
      const rc = rcicVal($("#fsURcic"));
      const j = await call("update", { id: f.id, status, message: msg, docs: ids, rcic: rc, email_client: $("#u_mail").checked, delay: +$("#u_delay").value });
      toast(j.scheduled ? `Update goes to ${f.email} at ${when(j.scheduled)}: you can recall it until then` : j.emailed ? `Update emailed to ${f.email}` : $("#u_mail").checked ? "Saved, but the email couldn't be sent" : "Update saved (not emailed)");
      const l = await call("list"); S.list = l.rows; await openFile(f.id); badge();
    } catch (e) {
      err.textContent = e.message; btn.disabled = false; btn.textContent = "Send update";
      for (const id of ids) call("discard", { doc: id }).catch(() => {});   // nothing half-sent stays behind
    }
  }

  function focus(id) { focusId = id; S.open = id; S.view = "cases"; }
  function leave() { KEY = ""; clearInterval(bIv); bIv = null; S.list = null; S.file = null; S.open = null; }
  window.WPFileStatus = { load, badge, focus, leave };
})();
