/* Admin → Final review. Send a client the complete, final application file through a private link
   (/r/TOKEN). Documents are picked from Google Drive (Google Picker, drive.file scope) or uploaded from this
   computer, and prepared HERE in the browser before they go up:
     - IMM / XFA forms (dynamic XFA) are laid out with pdf.js and saved as a flat PDF the client can open anywhere;
       hybrid XFA and ordinary fillable PDFs are flattened (fields can't be edited);
     - Google Docs / Sheets / Slides are exported as PDF, Word and Excel files in Drive are converted to PDF;
     - PDF details (title, author, creator) are replaced, so nothing points back to Google Drive;
     - each document gets the display name you choose and a SHA-256 fingerprint for the certification record.
   The client views or downloads every document and either certifies the file is good to go or says what to change.
   The RCIC on the file is named in the email and on the client's page.
   API: functions/api/review/[[path]].js. Uses WPPdfTools.core (admin/pdf-tools.js) and the vendored pdf-lib. */
(function () {
  // Integrated File Management System (partner portal): when a client is chosen first (window.WP_CLIENT), this
  // screen shows only that client's items and new ones start with their details.
  const WPC = () => window.WP_CLIENT || null;
  const forClient = (name, email) => { const c = WPC(); if (!c) return true; const e = String(email || "").trim().toLowerCase();
    return c.email ? e === c.email : String(name || "").trim().toLowerCase() === c.name.trim().toLowerCase(); };

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB");
  const fw = (t) => (t ? new Date(t).toLocaleString("en-CA", { timeZone: "America/Edmonton", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–");
  const fd = (t) => (t ? new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Edmonton", month: "short", day: "numeric", year: "numeric" }) : "–");
  let KEY = "", body = null, bIv = null;
  const S = { list: null, open: null, item: null, busy: false, prog: [], rcics: null, filter: "all", q: "", newForm: false };
  const pdflib = () => window.wpPdfLib();
  const tick = () => new Promise((r) => setTimeout(r, 0));

  const css = `
.fr{display:flex;flex-direction:column;gap:14px}
.fr-top{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.fr-top input{flex:1;min-width:200px}
.fr-in{font:inherit;font-size:.9rem;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%;min-width:0}
textarea.fr-in{min-height:70px;resize:vertical}
.fr-l{display:flex;flex-direction:column;gap:5px;font-size:.8rem;font-weight:600;color:var(--muted)}
.fr-l small{font-weight:400}
.fr-g{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media (max-width:760px){.fr-g{grid-template-columns:1fr}}
.fr-g .full{grid-column:1/-1}
.fr-btn{font:inherit;font-weight:600;font-size:.84rem;padding:8px 14px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none;white-space:nowrap}
.fr-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.fr-btn.s{padding:5px 11px;font-size:.78rem}
.fr-btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.fr-btn:disabled{opacity:.5;cursor:not-allowed}
.fr-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px;min-width:0}
.fr-card h3{margin:0;font-family:var(--display);font-size:1.02rem}
.fr-card .sub{margin:-6px 0 0;color:var(--muted);font-size:.84rem}
.fr-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.fr-tbl{width:100%;border-collapse:collapse;font-size:.86rem}
.fr-tbl th{text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);padding:8px;border-bottom:1px solid var(--line)}
.fr-tbl td{padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.fr-tbl tr[data-o]{cursor:pointer}.fr-tbl tr[data-o]:hover td{background:var(--accent-soft)}
.fr-tbl tr.new td:first-child{box-shadow:inset 3px 0 0 #d08a2c}
.fr-pill{display:inline-block;font-size:.72rem;font-weight:700;padding:2px 9px;border-radius:999px;background:var(--accent-soft);color:var(--fg);white-space:nowrap}
.fr-pill.ok{background:#d7efe0;color:#1e6b3e}.fr-pill.warn{background:#fbe9d3;color:#8a5212}.fr-pill.mute{background:transparent;border:1px solid var(--line);color:var(--muted)}.fr-pill.red{background:#f6dcd8;color:#9c2f22}
@media (prefers-color-scheme:dark){.fr-pill.ok{background:#1f3b2b;color:#8fd3a8}.fr-pill.warn{background:#3d2f17;color:#f0c987}.fr-pill.red{background:#41231f;color:#f0a497}}
.fr-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}
.fr-head h2{margin:0;font-family:var(--display);font-size:1.4rem}
.fr-meta{display:flex;gap:6px 16px;flex-wrap:wrap;font-size:.84rem;color:var(--muted)}
.fr-meta b{color:var(--fg);font-weight:600}
.fr-docs{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.fr-doc{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:10px;align-items:center;padding:9px 12px;border-top:1px solid var(--line)}
.fr-doc:first-child{border-top:0}
.fr-doc .n{color:var(--muted);font-variant-numeric:tabular-nums;font-size:.8rem;text-align:right}
.fr-doc input{font:inherit;font-size:.88rem;font-weight:600;border:1px solid transparent;background:transparent;color:var(--fg);padding:4px 6px;border-radius:7px;width:100%}
.fr-doc input:hover,.fr-doc input:focus{border-color:var(--line);background:var(--bg)}
.fr-doc small{display:block;color:var(--muted);font-size:.76rem;padding-left:7px}
.fr-doc .acts{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end}
.fr-ic{font:inherit;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:7px;padding:3px 8px;cursor:pointer;font-size:.8rem}
.fr-ic:disabled{opacity:.35;cursor:default}
.fr-prog{background:var(--bg);border:1px dashed var(--line);border-radius:10px;padding:10px 12px;font-size:.82rem;display:flex;flex-direction:column;gap:3px;max-height:220px;overflow:auto}
.fr-prog .e{color:#b3412e}.fr-prog .o{color:#2f7a4f}
.fr-link{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:var(--accent-soft);border-radius:10px;padding:10px 12px}
.fr-link code{font-size:.84rem;word-break:break-all;flex:1;min-width:200px}
.fr-ans{border:1px solid var(--line);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px}
.fr-ans.ok{border-left:5px solid #2f7a4f}.fr-ans.ch{border-left:5px solid #d08a2c}
.fr-ans ul{margin:0;padding-left:18px;font-size:.88rem}
.fr-ans blockquote{margin:0;padding:8px 12px;background:var(--bg);border-radius:8px;white-space:pre-wrap;font-size:.88rem}
.fr-ev{font-size:.82rem;display:flex;flex-direction:column;gap:4px;max-height:260px;overflow:auto}
.fr-ev div{display:grid;grid-template-columns:150px 1fr;gap:10px}.fr-ev span{color:var(--muted)}
.fr-err{color:#b3412e;font-size:.85rem;min-height:1em}
.fr-note{background:var(--accent-soft);border-radius:10px;padding:10px 12px;font-size:.84rem}
.fr-note.warn{background:#fbe9d3;color:#5a3a12}
@media (prefers-color-scheme:dark){.fr-note.warn{background:#33281b;color:#f0d8b8}}
.fr-drop{border:2px dashed var(--line);border-radius:12px;padding:14px;text-align:center;color:var(--muted);font-size:.86rem}
.fr-drop.on{border-color:var(--accent);background:var(--accent-soft)}
.fr-find{position:relative;display:block}
.fr-hits{position:absolute;left:0;right:0;top:calc(100% + 4px);z-index:30;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.18);max-height:min(340px,45vh);overflow:auto;padding:6px;font-weight:400}
.fr-hits p{margin:0;padding:8px 10px}
.fr-hit{display:flex;justify-content:space-between;gap:10px;width:100%;text-align:left;font:inherit;font-size:.88rem;border:0;background:transparent;color:var(--fg);padding:9px 10px;border-radius:8px;cursor:pointer}
.fr-hit:hover,.fr-hit.on{background:var(--accent-soft)}
.fr-hit span{min-width:0;overflow-wrap:anywhere}.fr-hit small{display:block;color:var(--muted);font-size:.78rem}.fr-hit>small{text-align:right;flex:none;max-width:45%}
#frHost{position:fixed;left:-100000px;top:0;width:2000px}
`;
  function addCss() { if (document.getElementById("frCss")) return; const s = document.createElement("style"); s.id = "frCss"; s.textContent = css; document.head.appendChild(s); }
  async function call(path, opts = {}) {
    const r = await fetch("/api/review/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, "Content-Type": "application/json", ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }
  const post = (path, b) => call(path, { method: "POST", body: JSON.stringify(b) });
  const $ = (s) => body.querySelector(s);
  function copy(text, btn) {
    const ok = () => { if (btn) { const t = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(() => (btn.textContent = t), 1500); } };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, fb); else fb();
    function fb() { const i = document.createElement("textarea"); i.value = text; document.body.appendChild(i); i.select(); try { document.execCommand("copy"); ok(); } catch (e) {} i.remove(); }
  }
  const waNum = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length === 10 ? "1" + d : d.length >= 11 ? d : ""; };
  const waText = (r) => `Hi ${String(r.client_name || "").split(/\s+/)[0]}, ${r.rcic ? r.rcic.name + " (RCIC)" : "your consultant"} has sent your ${r.title} for final review. Please open each document and confirm it's good to go, or tell us what needs to change: ${r.link}${r.code ? `\nAccess code: ${r.code}` : ""}`;
  const status = (r) => {
    if (r.status === "draft") return ["Draft", "mute"];
    if (r.status === "void") return ["Voided", "red"];
    if (r.link_state === "off") return ["Link off", "mute"];
    if (r.status === "approved") return ["Good to go ✓", "ok"];
    if (r.status === "changes") return ["Changes requested", "warn"];
    if (r.link_state === "expired") return ["Link expired", "red"];
    if (r.status === "opened") return ["Opened, reviewing", ""];
    return ["Sent, not opened", ""];
  };
  const KIND = { xfa: "IMM form · flattened", form: "Fillable form · flattened", pdf: "PDF", image: "Image", word: "Word file", sheet: "Excel file" };

  /* ---------- tab badge ---------- */
  async function badge(key) {
    if (key) KEY = key;
    const t = document.getElementById("frTab"); if (!t || !KEY) return;
    try { const j = await call("count"); t.textContent = j.unseen ? `Final review (${j.unseen} new)` : "Final review"; t.style.fontWeight = j.unseen ? "700" : ""; } catch (e) {}
    if (!bIv) bIv = setInterval(() => { if (!document.hidden && KEY) badge(); }, 120000);
  }

  /* ---------- main ---------- */
  async function load(key, el) {
    KEY = key; body = el; addCss();
    if (S.busy) return;
    const typing = body.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (S.open) { if (!S.item || !$("#frBack")) await openItem(S.open); else if (!typing && !S.fwd) await openItem(S.open, true); return; }
    if (S.newForm && $("#frNew")) return;
    try { S.list = (await call("list")).rows; } catch (e) { if (!S.newForm && !S.open) body.innerHTML = `<div class="wpa-empty">Couldn't load final reviews: ${esc(e.message)}</div>`; return; }
    if (S.newForm || S.open) return;   // a new form or a review was opened while the list loaded
    if (!typing || !$("#frList")) drawList();
    badge();
  }

  function drawList() {
    S.newForm = false;
    const q = S.q.toLowerCase(), F = S.filter;
    const rows = (S.list || []).filter((r) => forClient(r.client_name, r.client_email)).filter((r) => (F === "all" || (F === "wait" ? ["sent", "opened"].includes(r.status) : F === r.status))
      && (WPFind(q, [r.client_name, r.title, r.client_email, r.client_phone, r.rcic && r.rcic.name])));
    const n = (f) => (S.list || []).filter((r) => (f === "wait" ? ["sent", "opened"].includes(r.status) : r.status === f)).length;
    body.innerHTML = `<div class="fr">
      <div class="fr-card"><h3>Final review</h3>
        ${window.WP_PORTAL ? `<p class="sub">Send a client their complete, final file before it goes to IRCC. Pick the documents from your firm's Google Drive or upload them (IMM forms are flattened so the client can open them on any phone), and the client either certifies the file is good to go or tells you what to change. The email and page come from your firm.</p>` : `<p class="sub">Send a client their complete, final file before it goes to IRCC. Pick the documents from Google Drive (or upload them), IMM forms are flattened so the client can open them on any phone, and the client either certifies the file is good to go or tells you what to change. The email and page name the RCIC who sent it; Google Drive names and links are never shown.</p>`}
        <div class="fr-top"><button class="fr-btn" id="frAdd">+ New final review</button>
          <input class="fr-in" id="frQ" placeholder="Search client, application, RCIC…" value="${esc(S.q)}">
          <select class="fr-in" id="frF" style="max-width:230px">${[["all", "All"], ["wait", `Waiting for client (${n("wait")})`], ["approved", `Good to go (${n("approved")})`], ["changes", `Changes requested (${n("changes")})`], ["draft", `Drafts (${n("draft")})`], ["void", `Voided (${n("void")})`]].map(([v, l]) => `<option value="${v}"${F === v ? " selected" : ""}>${l}</option>`).join("")}</select></div></div>
      <div class="fr-card" id="frList">${rows.length ? `<table class="fr-tbl"><thead><tr><th>Client</th><th>Application</th><th>RCIC</th><th>Status</th><th>Viewed</th><th>Updated</th></tr></thead><tbody>
        ${rows.map((r) => { const [l, c] = status(r); return `<tr data-o="${r.id}" class="${["approved", "changes"].includes(r.status) && !r.admin_seen ? "new" : ""}"><td><b>${esc(r.client_name)}</b>${r.client_email ? `<br><small style="color:var(--muted)">${esc(r.client_email)}</small>` : ""}</td>
          <td>${esc(r.title)}${r.round > 1 ? ` <span class="fr-pill mute">v${r.round}</span>` : ""}</td><td>${esc(r.rcic ? r.rcic.name : "–")}</td><td><span class="fr-pill ${c}">${l}</span></td>
          <td>${r.status === "draft" ? "–" : `${r.viewed}/${r.docs}`}</td><td>${fd(r.responded_at || r.updated)}</td></tr>`; }).join("")}</tbody></table>`
        : `<div class="wpa-empty" style="padding:20px">${S.list && S.list.length ? "Nothing matches." : "No final reviews yet. Press “+ New final review” to send your first one."}</div>`}</div></div>`;
    $("#frAdd").onclick = () => newForm();
    $("#frQ").oninput = (e) => { S.q = e.target.value; const p = e.target.selectionStart; drawList(); const i = $("#frQ"); i.focus(); i.setSelectionRange(p, p); };
    $("#frF").onchange = (e) => { S.filter = e.target.value; drawList(); };
    body.querySelectorAll("[data-o]").forEach((tr) => (tr.onclick = () => { S.open = tr.dataset.o; S.item = null; body.innerHTML = `<div class="wpa-empty">Opening…</div>`; openItem(S.open); }));
  }

  async function rcics(force) { if (!S.rcics || force) S.rcics = (await call("rcics")).rows; return S.rcics; }
  function detailsHtml(r) {
    const R = S.rcics || [], ac = window.WP_PORTAL ? "" : ` autocomplete="wp-client"`;   // our own client search shows here, not the browser's saved addresses
    return `<div class="fr-g">
      <label class="fr-l">Client's full name${window.WP_PORTAL ? "" : ` <small>(type a name, email or phone to find a saved client)</small>`}<input class="fr-in" name="client_name"${ac} value="${esc(r.client_name || "")}" maxlength="120"></label>
      <label class="fr-l">Application<input class="fr-in" name="title" value="${esc(r.title || "")}" placeholder="e.g. Work permit (C16) application" maxlength="160"></label>
      <label class="fr-l">Client's email <small>(the review link is emailed here)</small><input class="fr-in" name="client_email" type="email"${ac} value="${esc(r.client_email || "")}"></label>
      <label class="fr-l">Phone / WhatsApp<input class="fr-in" name="client_phone" value="${esc(r.client_phone || "")}" placeholder="+1 780 … or +91 …"></label>
      <label class="fr-l full">RCIC sending this file <small>(named in the email and on the client's page)</small>
        <div class="fr-row"><select class="fr-in" name="rcic_id" style="flex:1"><option value="">Pick the RCIC…</option>${R.map((x) => `<option value="${x.id}"${x.id === r.rcic_id ? " selected" : ""}>${esc(x.name)}${x.licence ? " · " + esc(x.licence) : ""}${x.firm ? " · " + esc(x.firm) : ""}</option>`).join("")}</select>
        ${window.WP_PORTAL ? "" : `<button type="button" class="fr-btn g s" id="frRcAdd">+ Add RCIC</button>`}</div></label>
      <div class="full" id="frRcNew" hidden><div class="fr-g" style="background:var(--bg);padding:12px;border-radius:10px">
        <label class="fr-l">RCIC name *<input class="fr-in" data-rc="name"></label><label class="fr-l">CICC licence<input class="fr-in" data-rc="licence" placeholder="R123456"></label>
        <label class="fr-l">Organization *<input class="fr-in" data-rc="firm"></label><label class="fr-l">Email<input class="fr-in" data-rc="email"></label>
        <div class="full fr-row"><button type="button" class="fr-btn s" id="frRcSave">Save RCIC</button><span class="fr-err" id="frRcErr"></span></div></div></div>
      <label class="fr-l full">Message to the client <small>(optional, shown in the email and on the page)</small><textarea class="fr-in" name="message" maxlength="3000" placeholder="e.g. Please check your name, date of birth, addresses and travel history carefully.">${esc(r.message || "")}</textarea></label>
      <label class="fr-l">Link works for (days)<input class="fr-in" name="days" type="number" min="1" max="90" value="${esc(r.days || 30)}"></label>
      <label class="fr-l">Access code <small>(a 6-digit code you send separately, e.g. on WhatsApp)</small>
        <select class="fr-in" name="code"><option value="0"${r.code ? "" : " selected"}>Not needed</option><option value="1"${r.code ? " selected" : ""}>Ask for a code${r.code ? ": " + esc(r.code) : ""}</option>${r.code ? `<option value="new">Make a new code</option>` : ""}</select></label>
      <label class="fr-l full">Internal note <small>(admin only)</small><input class="fr-in" name="note" value="${esc(r.note || "")}" maxlength="2000"></label></div>`;
  }
  /* Client search in the name and email boxes: the console's global search as people (functions/api/notices → people).
     Picking one fills the name, email and phone together, so details of two clients never mix. Admin only: a partner
     firm's portal must never search WorkerPool's clients. */
  const nkey = (n) => String(n || "").trim().toLowerCase().replace(/\s+/g, " ");
  const firstEmail = (e) => (String(e || "").match(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/) || [""])[0];
  function choices(rows) { // one line per name: a family can share one email address
    return rows.flatMap((p) => { const N = [...new Map((p.names || []).map((n) => [nkey(n), n])).values()];
      return (N.length ? N : [""]).map((n) => ({ name: n, email: firstEmail(p.email), phone: (N.length > 1 ? (p.tel || {})[nkey(n)] : p.phone) || "", in: p.in || [], at: p.at || "" })); });
  }
  function clientFind(root, name) {
    const i = root.querySelector(`[name="${name}"]`), box = document.createElement("span"), res = document.createElement("div");
    box.className = "fr-find"; res.className = "fr-hits"; res.hidden = true; i.replaceWith(box); box.append(i, res);
    i.setAttribute("aria-label", name === "client_name" ? "Client's full name" : "Client's email");
    let t = 0, P = [], sel = -1;
    const hide = () => { clearTimeout(t); res.hidden = true; P = []; sel = -1; };
    const draw = (msg) => {
      res.innerHTML = msg ? `<p>${msg}</p>` : P.map((p, n) => `<button type="button" tabindex="-1" class="fr-hit${n === sel ? " on" : ""}" data-i="${n}"><span>👤 ${esc(p.name || p.email)}<small>${esc(p.email || "no email saved")}${p.phone ? " · " + esc(p.phone) : ""}</small></span><small>${esc(p.in.join(" · "))}<br>${esc(p.at)}</small></button>`).join("");
      res.querySelectorAll("[data-i]").forEach((b) => (b.onclick = (e) => { e.preventDefault(); pick(P[+b.dataset.i]); }));
      const on = res.querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest" });
      res.hidden = false;
    };
    const pick = (p) => { hide(); const set = (k, v) => (root.querySelector(`[name="${k}"]`).value = v);
      set("client_name", p.name); set("client_email", p.email); set("client_phone", p.phone);
      if (!p.email) root.querySelector('[name="client_email"]').focus(); };
    res.onmousedown = (e) => e.preventDefault();   // keep the typing box focused while a client is clicked
    i.oninput = () => { hide(); const s = i.value.trim(); if (s.length < 2) return;
      t = setTimeout(async () => {
        const now = () => i.isConnected && document.activeElement === i && i.value.trim() === s;
        draw("Searching every tab…");
        try { const r = await fetch("/api/notices/admin/people?q=" + encodeURIComponent(s), { headers: { "x-admin-key": KEY }, cache: "no-store" }), j = await r.json().catch(() => ({}));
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
  function wireDetails(root) {
    if (!window.WP_PORTAL) ["client_name", "client_email"].forEach((n) => clientFind(root, n));
    if (root.querySelector("#frRcAdd")) root.querySelector("#frRcAdd").onclick = () => { const b = root.querySelector("#frRcNew"); b.hidden = !b.hidden; };
    root.querySelector("#frRcSave").onclick = async () => {
      const v = {}; root.querySelectorAll("[data-rc]").forEach((i) => (v[i.dataset.rc] = i.value.trim()));
      if (!v.name || !v.firm) { root.querySelector("#frRcErr").textContent = "Enter the RCIC's name and organization."; return; }
      try { const j = await post("rcic-save", v); await rcics(true); const sel = root.querySelector('[name="rcic_id"]');
        sel.innerHTML = `<option value="">Pick the RCIC…</option>` + S.rcics.map((x) => `<option value="${x.id}">${esc(x.name)}${x.licence ? " · " + esc(x.licence) : ""}${x.firm ? " · " + esc(x.firm) : ""}</option>`).join("");
        sel.value = j.id; root.querySelector("#frRcNew").hidden = true; } catch (e) { root.querySelector("#frRcErr").textContent = e.message; }
    };
  }
  const readDetails = (root) => { const v = {}; root.querySelectorAll("[name]").forEach((i) => (v[i.name] = i.value.trim())); v.code = v.code === "new" ? "new" : v.code === "1"; return v; };

  async function newForm() {
    S.newForm = true;
    try { await rcics(); } catch (e) {}
    body.innerHTML = `<div class="fr" id="frNew"><div><button class="fr-btn g s" id="frBack">← All final reviews</button></div>
      <div class="fr-card"><h3>New final review</h3><p class="sub">Start with who it's for and which RCIC is sending it. You'll add the documents next.</p>
      <div id="frDet">${detailsHtml({ days: 30, ...(WPC() ? { client_name: WPC().name, client_email: WPC().email, client_phone: WPC().phone } : {}) })}</div><div class="fr-row"><button class="fr-btn" id="frCreate">Continue → add documents</button><span class="fr-err" id="frErr"></span></div></div></div>`;
    $("#frBack").onclick = () => { S.newForm = false; load(KEY, body); };
    wireDetails($("#frDet"));
    $("#frCreate").onclick = async () => {
      try { const j = await post("save", readDetails($("#frDet"))); S.newForm = false; S.open = j.id; S.item = null; await openItem(j.id); }
      catch (e) { $("#frErr").textContent = e.message; }
    };
  }

  async function openItem(id, quiet) {
    try { const [j] = await Promise.all([call("get?id=" + encodeURIComponent(id)), rcics().catch(() => [])]); S.item = j; }
    catch (e) { if (!quiet) body.innerHTML = `<div class="wpa-empty">Couldn't open it: ${esc(e.message)} <button class="fr-btn g s" id="frBack">Back</button></div>`; const b = $("#frBack"); if (b) b.onclick = back; return; }
    const r = S.item.review;
    if (["approved", "changes"].includes(r.status) && !r.admin_seen) { post("seen", { id: r.id }).then(() => badge()).catch(() => {}); }
    drawItem();
  }
  function back() { S.open = null; S.item = null; S.prog = []; S.fwd = null; S.fwdMade = null; load(KEY, body); }

  function drawItem() {
    const { review: r, docs, views, responses, uploads, events, files_on, mail_on } = S.item, [sl, sc] = status(r);
    if (window.WPRecent) window.WPRecent.client("review", r.id, r.client_name, "Final review · " + r.title);
    const seen = new Map(views.filter((v) => v.round === r.round).map((v) => [v.doc_id, v]));
    const sent = r.status !== "draft", answered = responses.find((x) => x.round === r.round);
    const resendLabel = answered ? `Send the updated file (version ${r.round + 1})` : sent ? "Send again" : "Send for final review";
    body.innerHTML = `<div class="fr">
      <div class="fr-row"><button class="fr-btn g s" id="frBack">← All final reviews</button></div>
      <div class="fr-head"><div><h2>${esc(r.client_name)}</h2><div class="fr-meta"><span><b>${esc(r.title)}</b></span><span>RCIC: <b>${esc(r.rcic ? r.rcic.name : "–")}</b></span>
        ${r.round > 1 ? `<span>Version <b>${r.round}</b></span>` : ""}${sent ? `<span>Sent ${fw(r.sent_at)}</span>` : ""}${r.opened_at ? `<span>First opened ${fw(r.opened_at)}</span>` : ""}</div></div>
        <span class="fr-pill ${sc}" style="font-size:.85rem;padding:5px 12px">${sl}</span></div>
      ${!files_on ? `<div class="fr-note warn">File storage (the RESUMES R2 bucket) isn't connected, so documents can't be added.</div>` : ""}

      ${r.status === "void" ? `<div class="fr-note warn"><b>This review is voided.</b> The client's link doesn't work and nothing can be sent. The documents, answers and activity are kept. <button class="fr-btn g s" id="frUnvoid">Restore it</button></div>` : ""}
      ${responses.length ? `<div class="fr-card"><h3>Client's answer</h3>${responses.map((x) => answerHtml(x, docs, uploads)).join("")}</div>` : ""}

      <div class="fr-card"><h3>Documents (${docs.length})</h3>
        <p class="sub">In the order the client will see them. Click a name to rename it: the client sees only these names. IMM forms are flattened so they open on any phone; keep the original XFA form in Drive for IRCC.</p>
        ${docs.length ? `<div class="fr-docs">${docs.map((d, i) => { const v = seen.get(d.id); return `<div class="fr-doc" data-d="${d.id}"><span class="n">${i + 1}</span>
          <div><input value="${esc(d.name)}" data-name="${d.id}" maxlength="140" aria-label="Document name"><small>${esc(KIND[d.kind] || d.kind)} · ${kb(d.size)}${d.pages ? ` · ${d.pages} page${d.pages === 1 ? "" : "s"}` : ""}${d.source === "drive" ? " · from Google Drive" : ""}${["xfa", "form"].includes(d.kind) ? (d.orig_key ? ` · <span style="color:#2f7a4f" title="The RCIC gets this original for IRCC; the client sees the flattened copy">original kept for the RCIC ✓</span>` : ` · <button class="fr-ic" data-orig="${d.id}" title="The RCIC should get the original fillable form for IRCC">Add original for the RCIC</button>`) : ""}${sent ? ` · ${v ? `<span style="color:#2f7a4f">viewed ${fw(v.first_at)}${v.n > 1 ? ` (${v.n}×)` : ""}</span>` : "not opened yet"}` : ""}</small></div>
          <div class="acts"><button class="fr-ic" data-up="${i}" ${i ? "" : "disabled"} title="Move up">↑</button><button class="fr-ic" data-dn="${i}" ${i < docs.length - 1 ? "" : "disabled"} title="Move down">↓</button>
          <button class="fr-ic" data-view="${d.id}">View</button><button class="fr-ic" data-del="${d.id}" title="Remove">✕</button></div></div>`; }).join("")}</div>` : `<div class="fr-note">No documents yet. Add the final file's documents from Google Drive or from this computer.</div>`}
        <div class="fr-row"><button class="fr-btn" id="frDrive" ${files_on ? "" : "disabled"}>Add from Google Drive</button>
          <label class="fr-btn g" style="position:relative">Upload from this computer<input type="file" id="frFiles" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,application/pdf,image/*" style="position:absolute;inset:0;opacity:0;cursor:pointer" ${files_on ? "" : "disabled"}></label></div>
        <div class="fr-drop" id="frDrop">…or drop files here. In Google Drive you can pick several files (Ctrl/⌘-click or Shift-click) or a whole folder.</div>
        ${S.prog.length ? `<div class="fr-prog" id="frProg">${S.prog.map((p) => `<div class="${p.c || ""}">${esc(p.t)}</div>`).join("")}</div>` : ""}</div>

      ${r.status === "void" ? "" : `<div class="fr-card"><h3>${sent ? "Link and sending" : "Send to the client"}</h3>
        <div class="fr-row" style="font-size:.88rem"><span>Client's email: <b>${r.client_email ? esc(r.client_email) : "none"}</b></span>
          <button class="fr-btn g s" id="frEmFix">${r.client_email ? "Correct email" : "Add email"}</button></div>
        <div id="frEmBox" hidden style="background:var(--bg);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px">
          <label class="fr-l">Correct email address<input class="fr-in" id="frEmNew" type="email" value="${esc(r.client_email || "")}" placeholder="client@example.com"></label>
          ${sent ? `<label style="font-size:.85rem;display:flex;gap:8px;align-items:center"><input type="checkbox" id="frEmSend" checked> Email the review to the corrected address now</label>
          <label style="font-size:.85rem;display:flex;gap:8px;align-items:center"><input type="checkbox" id="frEmRep" ${r.emailed_at ? "checked" : ""}> Replace the link, so the link sent to the old address stops working${r.emailed_at ? " (recommended: it was emailed to the old address)" : ""}</label>` : ""}
          <div class="fr-row"><button class="fr-btn s" id="frEmSave">Save email</button><button class="fr-btn g s" id="frEmCancel">Cancel</button><span class="fr-err" id="frEmErr"></span></div></div>
        ${sent ? `<div class="fr-link"><code>${esc(r.link)}</code><button class="fr-btn s" id="frCopy">Copy link</button>
          <a class="fr-btn g s" target="_blank" rel="noopener" href="https://wa.me/${waNum(r.client_phone)}?text=${encodeURIComponent(waText(r))}">WhatsApp</a></div>
          <div class="fr-meta"><span>Link: <b>${r.link_state === "on" ? "on until " + fd(r.expires) : r.link_state === "off" ? "turned off" : "expired " + fd(r.expires)}</b></span>${r.code ? `<span>Access code: <b>${esc(r.code)}</b> (send it separately)</span>` : ""}${r.emailed_at ? `<span>Last emailed ${fw(r.emailed_at)}</span>` : ""}<span>Opened ${r.opens || 0}×</span></div>` :
          `<p class="sub" style="margin:0">The client gets an email from <b>${esc(r.rcic ? r.rcic.name : "the RCIC")} via WorkerPool</b> &lt;info@workerpool.ca&gt; saying the RCIC has sent the file for final review, with a button to open it.${mail_on ? "" : " (Email isn't set up: you can still copy the link.)"}</p>`}
        ${answered && r.status !== "sent" ? `<div class="fr-note">The client has answered for version ${r.round}. Change the documents above, then send the updated file: they'll review it again as version ${r.round + 1}.</div>` : ""}
        <div class="fr-row">
          <button class="fr-btn" id="frSend" ${docs.length ? "" : "disabled"}>${resendLabel}${r.client_email ? " by email" : ""}</button>
          <button class="fr-btn g" id="frSendNo" ${docs.length ? "" : "disabled"}>${sent ? (answered ? "New version without email" : "Re-share without email") : "Make the link without email"}</button>
          ${sent ? `${r.link_state === "on" ? `<button class="fr-btn g s" id="frOff">Turn off link</button><button class="fr-btn g s" id="frExt">Extend link</button>` : `<button class="fr-btn g s" id="frOn">Turn link back on</button>`}
          <button class="fr-btn g s" id="frRep">Replace link</button>${answered ? `<button class="fr-btn g s" id="frReopen">Let the client answer again</button>` : ""}` : ""}</div>
        <span class="fr-err" id="frSendErr"></span></div>`}

      <details class="fr-card"><summary style="cursor:pointer;font-weight:600">Client and RCIC details</summary>
        <div id="frDet" style="margin-top:12px">${detailsHtml(r)}</div><div class="fr-row"><button class="fr-btn" id="frSave">Save details</button><span class="fr-err" id="frErr"></span></div></details>

      <details class="fr-card"><summary style="cursor:pointer;font-weight:600">Activity (${events.length})</summary>
        <div class="fr-ev">${events.map((e) => `<div><span>${fw(e.at)}</span><b style="font-weight:500">${esc(e.text)}</b></div>`).join("")}</div></details>
      <div class="fr-card"><h3>Void or delete</h3>
        ${sent && r.status !== "void" ? `<div class="fr-row"><button class="fr-btn red s" id="frVoid">Void this review</button><small style="color:var(--muted)">Cancels it: the client's link stops working right away, but the documents, answers and activity stay here as a record. You can restore it later.</small></div>` : ""}
        <div class="fr-row"><button class="fr-btn red s" id="frDelete">Delete this final review</button><small style="color:var(--muted)">Removes it for good: the link, the copies of the documents and the client's answers. Your Google Drive files are not touched.</small></div></div></div>`;

    $("#frBack").onclick = back;
    wireDetails($("#frDet"));
    $("#frSave").onclick = async () => { try { await post("save", { ...readDetails($("#frDet")), id: r.id }); await openItem(r.id); } catch (e) { $("#frErr").textContent = e.message; } };
    body.querySelectorAll("[data-name]").forEach((i) => {
      i.onkeydown = (e) => { if (e.key === "Enter") i.blur(); };
      i.onchange = async () => { try { const j = await post("doc-update", { doc_id: i.dataset.name, name: i.value }); i.value = j.name; } catch (e) { alert(e.message); } };
    });
    const order = async (from, to) => { const ids = docs.map((d) => d.id); const [x] = ids.splice(from, 1); ids.splice(to, 0, x); await post("doc-order", { id: r.id, ids }); openItem(r.id); };
    body.querySelectorAll("[data-up]").forEach((b) => (b.onclick = () => order(+b.dataset.up, +b.dataset.up - 1)));
    body.querySelectorAll("[data-dn]").forEach((b) => (b.onclick = () => order(+b.dataset.dn, +b.dataset.dn + 1)));
    body.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => adminFile("file", b.dataset.view, true)));
    body.querySelectorAll("[data-cfile]").forEach((b) => (b.onclick = () => adminFile("cfile", b.dataset.cfile, false, b.dataset.fname)));
    body.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => { if (!confirm("Remove this document from the file?")) return; await post("doc-delete", { doc_id: b.dataset.del }); openItem(r.id); }));
    wireForward(r); wireOriginals(r);
    body.querySelectorAll("[data-cert]").forEach((b) => (b.onclick = () => certPdf(r, responses.find((x) => x.id === b.dataset.cert), uploads).catch((e) => alert("Couldn't make the record: " + e.message))));
    if ($("#frDrive")) $("#frDrive").onclick = () => fromDrive(r).catch((e) => { log(e.message, "e"); S.busy = false; drawItem(); });
    $("#frFiles").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) fromComputer(r, f); };
    const drop = $("#frDrop");
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("on"); }; drop.ondragleave = () => drop.classList.remove("on");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("on"); const f = [...e.dataTransfer.files]; if (f.length) fromComputer(r, f); };
    const send = async (email) => {
      if (S.busy) return;
      if (answered && !confirm(`The client already answered for version ${r.round}. Send the documents as version ${r.round + 1} for a new review?`)) return;
      try { const j = await post("send", { id: r.id, email });
        if (email && j.emailed && !j.emailed.ok) alert(j.emailed.error); else if (email) alert(`Sent to ${r.client_email}.${j.code ? `\n\nAccess code ${j.code}: send it to the client separately (WhatsApp / text).` : ""}`);
        await openItem(r.id); } catch (e) { $("#frSendErr").textContent = e.message; }
    };
    if ($("#frSend")) $("#frSend").onclick = () => send(!!r.client_email);
    if ($("#frSendNo")) $("#frSendNo").onclick = () => send(false);
    if ($("#frEmFix")) {
      $("#frEmFix").onclick = () => { $("#frEmBox").hidden = false; $("#frEmNew").focus(); $("#frEmNew").select(); };
      $("#frEmCancel").onclick = () => { $("#frEmBox").hidden = true; $("#frEmErr").textContent = ""; };
      $("#frEmNew").onkeydown = (e) => { if (e.key === "Enter") $("#frEmSave").click(); };
      $("#frEmSave").onclick = async () => {
        const email = $("#frEmNew").value.trim(), resend = !!($("#frEmSend") && $("#frEmSend").checked), replace = !!($("#frEmRep") && $("#frEmRep").checked);
        if (email.toLowerCase() === String(r.client_email || "").toLowerCase() && !resend && !replace) { $("#frEmBox").hidden = true; return; }
        $("#frEmSave").disabled = true;
        try { const j = await post("email", { id: r.id, email, resend, replace });
          if (resend && j.emailed && !j.emailed.ok) alert("Email saved, but " + j.emailed.error.charAt(0).toLowerCase() + j.emailed.error.slice(1));
          else if (resend) alert(`Sent to ${email}.${replace ? "\n\nThe old link no longer works." : ""}${r.code ? `\n\nAccess code ${r.code}: send it to the client separately.` : ""}`);
          await openItem(r.id); }
        catch (e) { $("#frEmErr").textContent = e.message; $("#frEmSave").disabled = false; }
      };
    }
    if ($("#frVoid")) $("#frVoid").onclick = async () => {
      if (!confirm(`Void the final review for ${r.client_name}?\n\nThe client's link stops working right away. Everything stays here as a record and you can restore it later.`)) return;
      const reason = prompt("Reason (optional, admin only):", ""); if (reason === null) return;
      try { await post("void", { id: r.id, reason }); await openItem(r.id); } catch (e) { alert(e.message); }
    };
    if ($("#frUnvoid")) $("#frUnvoid").onclick = async () => { try { await post("unvoid", { id: r.id }); await openItem(r.id); } catch (e) { alert(e.message); } };
    const link = async (action, extra) => { try { await post("link", { id: r.id, action, ...extra }); await openItem(r.id); } catch (e) { $("#frSendErr").textContent = e.message; } };
    if ($("#frCopy")) $("#frCopy").onclick = (e) => copy(r.link + (r.code ? `\nAccess code: ${r.code}` : ""), e.target);
    if ($("#frOff")) $("#frOff").onclick = () => confirm("Turn off this link? The client won't be able to open the file until you turn it back on.") && link("off");
    if ($("#frOn")) $("#frOn").onclick = () => link("on");
    if ($("#frExt")) $("#frExt").onclick = () => { const d = prompt("Keep the link on for how many more days (1–90)?", String(r.days || 30)); if (d) link("extend", { days: d }); };
    if ($("#frRep")) $("#frRep").onclick = () => confirm("Make a new link? The old link stops working. Send the new one to the client.") && link("replace");
    if ($("#frReopen")) $("#frReopen").onclick = () => confirm("Let the client answer again on the same documents? Their earlier answer stays in the history.") && link("reopen");
    $("#frDelete").onclick = async () => { if (!confirm(`Delete the final review for ${r.client_name} for good?\n\nThis removes the link, the document copies, the client's answers and the activity, and can't be undone. Your Google Drive files are not touched.${sent && r.status !== "void" ? "\n\nTo keep a record instead, press Cancel and use “Void this review”." : ""}`)) return; try { await post("delete", { id: r.id }); back(); } catch (e) { alert(e.message); } };
  }

  function answerHtml(x, docs, uploads) {
    const ok = x.decision === "approve", name = (id) => (x.docs.find((d) => d.id === id) || docs.find((d) => d.id === id) || {}).name || "Document";
    const files = uploads.filter((u) => u.response_id === x.id);
    const notes = Object.entries(x.doc_comments || {});
    return `<div class="fr-ans ${ok ? "ok" : "ch"}"><div class="fr-row" style="justify-content:space-between"><b style="font-size:1rem">${ok ? "✅ Good to go: certified by the client" : "✏️ Changes requested"}</b><span class="fr-pill mute">Version ${x.round}</span></div>
      <div class="fr-meta"><span>Signed: <b>${esc(x.name)}</b></span><span>${fw(x.at)}</span>${x.place ? `<span>${esc(x.place)}</span>` : ""}</div>
      ${notes.length ? `<div><b style="font-size:.84rem">Notes on documents</b><ul>${notes.map(([id, c]) => `<li><b>${esc(name(id))}:</b> ${esc(c)}</li>`).join("")}</ul></div>` : ""}
      ${x.comments ? `<div><b style="font-size:.84rem">Comments</b><blockquote>${esc(x.comments)}</blockquote></div>` : ""}
      ${files.length ? `<div><b style="font-size:.84rem">Files the client attached</b><div class="fr-row" style="margin-top:4px">${files.map((u) => `<button class="fr-ic" data-cfile="${u.id}" data-fname="${esc(u.name)}">📎 ${esc(u.name)} (${kb(u.size)})</button>`).join("")}</div></div>` : ""}
      <div class="fr-row"><button class="fr-btn g s" data-cert="${x.id}">Download ${ok ? "certification" : "review"} record (PDF)</button>${ok ? `<button class="fr-btn s" data-fwd="${x.id}">Forward to RCIC ➜</button>` : ""}</div>
      ${ok ? fwdHtml(x) : ""}</div>`;
  }

  /* ---------- forward a certified file to the RCIC: email, link, WhatsApp, share ---------- */
  const rcicNow = (r) => (S.rcics || []).find((x) => x.id === r.rcic_id) || r.rcic || {};
  const fwdWa = (r, f, x) => `Hi ${String(f.name || "").split(/\s+/)[0] || "there"}, ${r.client_name} has certified their ${r.title} as good to go (signed ${fw(x.at)}). Here is the certified file with the client's certification record: ${f.link}`;
  function fwdHtml(x) {
    const r = S.item.review, F = (S.item.forwards || []).filter((f) => f.response_id === x.id), rc = rcicNow(r), open = S.fwd === x.id;
    const list = F.length ? `<div style="display:flex;flex-direction:column;gap:6px">${F.map((f) => `<div class="fr-note" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between">
      <span>${f.audience === "client" ? `📧 <b>Client's own copy</b> (30 days)` : `➜ <b>${esc(f.name || "RCIC")}</b>`} · ${f.emailed_at ? `emailed to ${esc(f.emailed_to)} ${fw(f.emailed_at)}` : `link made ${fw(f.created)}`} · ${f.opens ? `<b style="color:#2f7a4f">opened ${f.opens}×</b> (last ${fw(f.last_open)})` : "not opened yet"} · ${f.state === "on" ? "on until " + fd(f.expires) : f.state === "off" ? "turned off" : "expired"}</span>
      ${f.state === "on" ? `<span class="fr-row"><button class="fr-ic" data-fcopy="${f.id}">Copy link</button><a class="fr-ic" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/${waNum(f.phone)}?text=${encodeURIComponent(fwdWa(r, f, x))}">WhatsApp</a><button class="fr-ic" data-foff="${f.id}">Turn off</button></span>` : ""}</div>`).join("")}</div>` : "";
    return `${list}${open ? `<div class="fr-card" style="background:var(--bg)" id="fwBox" data-resp="${x.id}"><h3>Forward the certified file to the RCIC</h3>
      <p class="sub">The RCIC gets a private link to the certified documents (the exact copies the client approved) and the client's signed certification, with the certification record PDF. Pick any way to send it: each uses the same link.</p>
      <div class="fr-g"><label class="fr-l">RCIC name<input class="fr-in" id="fwName" value="${esc(rc.name || "")}"></label>
        <label class="fr-l">RCIC email<input class="fr-in" id="fwEmail" type="email" value="${esc(rc.email || "")}" placeholder="rcic@firm.ca"></label>
        <label class="fr-l">RCIC WhatsApp / phone<input class="fr-in" id="fwPhone" value="${esc(rc.phone || "")}" placeholder="+1 306 …"></label>
        <label class="fr-l">Link works for (days)<input class="fr-in" id="fwDays" type="number" min="1" max="90" value="30"></label>
        <label class="fr-l full">Message (optional, in the email)<textarea class="fr-in" id="fwMsg" maxlength="3000" placeholder="e.g. Ready for submission. Fees paid on the client's card."></textarea></label>
        <label class="full" style="font-size:.85rem;display:flex;gap:8px;align-items:center"><input type="checkbox" id="fwAtt" checked> Also attach the documents to the email (when they're under 20 MB in all; the link always has them)</label></div>
      <div class="fr-row"><button class="fr-btn" id="fwEmailB">✉️ Send by email</button><button class="fr-btn g" id="fwWaB">WhatsApp</button><button class="fr-btn g" id="fwCopyB">Copy link</button>
        ${navigator.share ? `<button class="fr-btn g" id="fwShareB">Share…</button>` : ""}<button class="fr-btn g" id="fwMailto">Open in my email app</button><button class="fr-btn g s" id="fwCancel">Close</button></div>
      <span class="fr-err" id="fwErr"></span></div>` : ""}`;
  }
  const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  function wireForward(r) {
    body.querySelectorAll("[data-fwd]").forEach((b) => (b.onclick = () => { S.fwd = S.fwd === b.dataset.fwd ? null : b.dataset.fwd; S.fwdMade = null; drawItem(); const x = $("#fwBox"); if (x) x.scrollIntoView({ behavior: "smooth", block: "nearest" }); }));
    body.querySelectorAll("[data-fcopy]").forEach((b) => (b.onclick = () => { const f = S.item.forwards.find((y) => y.id === b.dataset.fcopy); if (f) copy(f.link, b); }));
    body.querySelectorAll("[data-foff]").forEach((b) => (b.onclick = async () => { if (!confirm("Turn off this link? The RCIC won't be able to open the certified file with it.")) return; try { await post("forward-off", { id: r.id, fid: b.dataset.foff }); await openItem(r.id); } catch (e) { alert(e.message); } }));
    const box = $("#fwBox"); if (!box) return;
    const x = S.item.responses.find((y) => y.id === box.dataset.resp), err = $("#fwErr"), v = (id) => $("#" + id).value.trim();
    // One link per forward: made on the first action, then reused by the others while this panel is open.
    const ensure = async () => {
      if (S.fwdMade) return S.fwdMade;
      err.textContent = "Preparing the certified file…";
      const left = await ensureOriginals(r);   // IMM forms go to the RCIC in their original format
      if (left.length && !confirm(`The original form isn't kept for:\n\n${left.join("\n")}\n\nThe RCIC will get the flattened copy of ${left.length === 1 ? "it" : "them"}. Use “Add original for the RCIC” in the document list first, or press OK to forward anyway.`)) { err.textContent = ""; throw new Error("Add the original forms first."); }
      const rec = await certBytes(r, x, S.item.uploads);
      const j = await post("forward", { id: r.id, response_id: x.id, name: v("fwName"), email: v("fwEmail"), phone: v("fwPhone"), days: v("fwDays"), record: b64(rec.bytes) });
      err.textContent = ""; S.fwdMade = { fid: j.fid, link: j.link, name: v("fwName"), phone: v("fwPhone") }; return S.fwdMade;
    };
    const run = (fn) => async (e) => { const b = e.currentTarget; b.disabled = true; try { await fn(b); } catch (er) { err.textContent = er.message; } b.disabled = false; };
    $("#fwEmailB").onclick = run(async () => {
      if (!v("fwEmail")) { err.textContent = "Type the RCIC's email."; $("#fwEmail").focus(); return; }
      const f = await ensure(); err.textContent = "Sending…";
      const j = await post("forward-email", { id: r.id, fid: f.fid, email: v("fwEmail"), message: v("fwMsg"), attach_docs: $("#fwAtt").checked });
      alert(`Sent to ${v("fwEmail")}${j.attached ? ` with ${j.attached} document(s) and the certification record attached` : " with the certification record attached"}.${j.note ? "\n\nNote: " + j.note + "." : ""}`);
      S.fwd = null; S.fwdMade = null; await openItem(r.id);
    });
    $("#fwWaB").onclick = run(async () => { const f = await ensure(); const w = window.open(`https://wa.me/${waNum(v("fwPhone"))}?text=${encodeURIComponent(fwdWa(r, { name: v("fwName"), link: f.link }, x))}`, "_blank"); if (!w) err.textContent = "Allow pop-ups to open WhatsApp."; await refreshFwd(r); });
    $("#fwCopyB").onclick = run(async (b) => { const f = await ensure(); copy(f.link, b); await refreshFwd(r); });
    if ($("#fwShareB")) $("#fwShareB").onclick = run(async () => { const f = await ensure(); try { await navigator.share({ title: `Certified file: ${r.client_name}`, text: fwdWa(r, { name: v("fwName"), link: f.link }, x) }); } catch (e) {} await refreshFwd(r); });
    $("#fwMailto").onclick = run(async () => { const f = await ensure();
      location.href = `mailto:${encodeURIComponent(v("fwEmail"))}?subject=${encodeURIComponent(`Certified by the client: ${r.client_name} – ${r.title}`)}&body=${encodeURIComponent(fwdWa(r, { name: v("fwName"), link: f.link }, x) + (v("fwMsg") ? "\n\n" + v("fwMsg") : ""))}`; await refreshFwd(r); });
    $("#fwCancel").onclick = () => { S.fwd = null; S.fwdMade = null; drawItem(); };
  }
  // Show the new link in the list without closing the panel (keeps what was typed).
  async function refreshFwd(r) { try { const j = await call("get?id=" + encodeURIComponent(r.id)); S.item.forwards = j.forwards; S.item.events = j.events; } catch (e) {} }

  async function adminFile(kind, id, view, name) {
    try {
      const r = await fetch(`/api/review/admin/${kind}?id=${encodeURIComponent(id)}`, { headers: { "x-admin-key": KEY } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Couldn't open it.");
      const cd = r.headers.get("content-disposition") || "", fn = name || decodeURIComponent((cd.match(/filename="([^"]+)"/) || [])[1] || "document");
      const blob = new Blob([await r.arrayBuffer()], { type: r.headers.get("content-type") || "application/octet-stream" }), url = URL.createObjectURL(blob);
      if (view && /pdf|image/.test(blob.type)) window.open(url, "_blank", "noopener");
      else { const a = document.createElement("a"); a.href = url; a.download = fn; document.body.appendChild(a); a.click(); a.remove(); }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { alert(e.message); }
  }

  /* ---------- adding documents ---------- */
  function log(t, c) {
    S.prog.push({ t, c }); const p = document.getElementById("frProg");
    if (p) { const d = document.createElement("div"); d.className = c || ""; d.textContent = t; p.appendChild(d); p.scrollTop = p.scrollHeight; }
    else if (S.item && body) drawItem();
  }
  const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  // Default name the client sees: no folder, client codes or Drive wording; IMM forms named by number.
  function displayName(orig, ext) {
    let base = String(orig || "Document").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
    const imm = base.match(/\bIMM[\s_-]*(\d{4})\b/i);
    if (imm && !/flatten/i.test(base)) base = base.replace(/\bIMM[\s_-]*\d{4}\b/i, "IMM " + imm[1]);
    base = base.replace(/\s*-\s*(copy|final|flattened)$/i, "").replace(/\s*\(\d+\)$/, "").trim() || "Document";
    return base.slice(0, 120) + "." + ext;
  }
  function sniff(u) {
    if (u[0] === 0x25 && u[1] === 0x50 && u[2] === 0x44 && u[3] === 0x46) return "pdf";
    if (u[0] === 0xff && u[1] === 0xd8) return "jpg";
    if (u[0] === 0x89 && u[1] === 0x50) return "png";
    if (u[0] === 0x52 && u[8] === 0x57) return "webp";
    if (u[0] === 0x50 && u[1] === 0x4b) return "zip";
    return "";
  }
  const sha256 = async (u) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", u))].map((x) => x.toString(16).padStart(2, "0")).join("");

  // Fresh PDF details so nothing in the file points to Google Drive or a folder name.
  async function cleanPdf(bytes, title, r) {
    const L = await pdflib();
    const doc = await L.PDFDocument.load(bytes, { updateMetadata: false });
    const who = r.rcic ? [r.rcic.name, r.rcic.firm].filter(Boolean).join(", ") : "WorkerPool";
    doc.setTitle(title.replace(/\.pdf$/i, "")); doc.setAuthor(who); doc.setSubject(""); doc.setKeywords([]);
    doc.setCreator("WorkerPool"); doc.setProducer("WorkerPool"); doc.setModificationDate(new Date());
    try { doc.catalog.delete(L.PDFName.of("Metadata")); } catch (e) {}
    return { bytes: await doc.save({ useObjectStreams: true }), pages: doc.getPageCount() };
  }
  async function pageCount(bytes) { try { const L = await pdflib(); return (await L.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).getPageCount(); } catch (e) { return null; } }

  // → { bytes, ext, kind, pages, note }
  async function prepare(u, orig, r) {
    const T = window.WPPdfTools && window.WPPdfTools.core;
    const ext = sniff(u);
    if (["jpg", "png", "webp"].includes(ext)) return { bytes: u, ext, kind: "image", pages: null };
    if (ext === "zip") {
      const o = String(orig).toLowerCase();
      if (o.endsWith(".docx")) return { bytes: u, ext: "docx", kind: "word", note: "Word file: the client will download it. Add it as PDF so they can view it on the page." };
      if (o.endsWith(".xlsx")) return { bytes: u, ext: "xlsx", kind: "sheet", note: "Excel file: the client will download it. Add it as PDF so they can view it on the page." };
      throw new Error("this file type can't be shown to the client. Save it as PDF");
    }
    if (ext !== "pdf") throw new Error("this file type can't be shown to the client. Add PDF, JPG or PNG files");
    if (!T) throw new Error("the PDF tools didn't load. Refresh the page");
    const title = displayName(orig, "pdf");
    // pdf.js decides first: it opens IRCC's encrypted forms, which pdf-lib can't read.
    const pr = await probe(u);
    if (pr.pure) {
      log(`   IMM / XFA form (${pr.pages} page${pr.pages === 1 ? "" : "s"}): laying it out with its answers…`);
      if (!document.getElementById("ptXfaCss")) { const st = document.createElement("style"); st.id = "ptXfaCss"; st.textContent = T.XFA_CSS; document.head.appendChild(st); }
      let host = document.getElementById("frHost"); if (!host) { host = document.createElement("div"); host.id = "frHost"; document.body.appendChild(host); }
      host.innerHTML = "";
      try {
        let rr;
        try { rr = await T.xfaRender(u.slice(), host); }
        catch (e) { throw new Error("this IMM form couldn't be laid out for viewing (" + (e.message || e) + "). Open it in Adobe, Print → Microsoft Print to PDF, and add that PDF instead"); }
        if (!rr.pages.length) throw new Error("the form has no pages to show");
        const flat = await T.xfaImagePdf(rr, 170, () => {});
        const c = await cleanPdf(flat, title, r);
        return { bytes: c.bytes, ext: "pdf", kind: "xfa", pages: c.pages, note: `IMM form flattened: ${c.pages} page${c.pages === 1 ? "" : "s"}` };
      } finally { host.innerHTML = ""; }
    }
    if (pr.placeholder) throw new Error("this IMM form couldn't be laid out for viewing (only Adobe's “Please wait” page shows). Open it in Adobe, Print → Microsoft Print to PDF, and add that PDF instead");
    let info = null;
    try { info = await T.inspectForm(u.slice()); } catch (e) { info = null; }
    const image = async (why) => {
      log(`   ${why}: making an exact copy with the answers…`);
      const img = await T.rasterPdf(u.slice(), { dpi: 170, q: 0.88, forms: true }); const c = await cleanPdf(img, title, r);
      return { bytes: c.bytes, ext: "pdf", kind: "form", pages: c.pages };
    };
    if (!info || info.encrypted) {
      if (pr.fields) return image("Protected form");
      return { bytes: u, ext: "pdf", kind: "pdf", pages: pr.pages, note: "Protected PDF: kept exactly as it is" };
    }
    if (info.kind === "hybrid" || info.kind === "acro") {
      log(`   Fillable form (${info.fields} fields): flattening so it can't be edited…`);
      try { const f = await T.flattenAcro(u.slice()); const c = await cleanPdf(f.bytes, title, r); return { bytes: c.bytes, ext: "pdf", kind: "form", pages: c.pages }; }
      catch (e) { return image("Couldn't flatten the fields directly"); }
    }
    try { const c = await cleanPdf(u, title, r); return { bytes: c.bytes, ext: "pdf", kind: "pdf", pages: c.pages }; }
    catch (e) { return { bytes: u, ext: "pdf", kind: "pdf", pages: pr.pages }; }
  }
  const pjs = () => window.wpPdfjs();
  // { pure, pages, fields, placeholder }: placeholder = page 1 is Adobe's "Please wait…" text (an XFA form pdf.js can't lay out).
  async function probe(u, xfa = true) {
    const P = await pjs(), task = P.getDocument({ data: u.slice(), isEvalSupported: false, enableXfa: xfa });
    let d;
    try { d = await task.promise; }
    catch (e) { try { await task.destroy(); } catch (x) {} if (xfa) return probe(u, false); throw new Error("this PDF can't be opened (" + (e.message || e) + ")"); }
    try {
      let pure = false; try { pure = xfa && !!d.isPureXfa && (await d.getPage(1)) && true; } catch (e) { pure = false; }
      const out = { pure, pages: d.numPages, fields: 0, placeholder: false };
      try { const f = await d.getFieldObjects(); out.fields = f ? Object.keys(f).length : 0; } catch (e) {}
      if (!out.pure) {
        try { const t = (await (await d.getPage(1)).getTextContent()).items.map((i) => i.str).join(" ");
          let hasXfa = false; try { hasXfa = !!(await d.getMetadata()).info.IsXFAPresent; } catch (e) {}
          out.placeholder = /please wait/i.test(t) && (hasXfa || /(eventually replaced|adobe reader|pdf viewer may not)/i.test(t)); } catch (e) {}
      }
      return out;
    } finally { try { await task.destroy(); } catch (e) {} }
  }
  async function addOne(r, u, orig, extra = {}) {
    const p = await prepare(u, orig, r);
    const name = displayName(orig, p.ext);
    const res = await fetch(`/api/review/admin/doc?id=${encodeURIComponent(r.id)}`, { method: "POST", body: p.bytes,
      headers: { "x-admin-key": KEY, "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(name), "x-kind": p.kind,
        "x-sha256": await sha256(p.bytes), "x-pages": String(p.pages || ""), "x-orig-name": encodeURIComponent(String(orig).slice(0, 190)),
        "x-source": extra.drive ? "drive" : "upload", "x-drive-id": extra.drive || "" } });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.ok) throw new Error(j.error || "upload failed");
    log(`✓ ${name}${p.note ? ` – ${p.note}` : ""} (${kb(p.bytes.byteLength || p.bytes.length)})`, "o");
    // IMM (XFA) and fillable forms: the original goes to the RCIC for IRCC; the client only ever sees the flattened copy.
    if (["xfa", "form"].includes(p.kind)) {
      try { await putOriginal(r.id, j.doc.id, u); log(`   original ${p.kind === "xfa" ? "IMM (XFA)" : "fillable"} form kept for the RCIC`, "o"); }
      catch (e) { log(`   ⚠ original form not kept (${e.message}): add it from the document list`, "e"); }
    }
  }
  async function putOriginal(rid, docId, u) {
    if (String.fromCharCode(...u.slice(0, 4)) !== "%PDF") throw new Error("not a PDF");
    const res = await fetch(`/api/review/admin/doc-orig?id=${encodeURIComponent(rid)}&doc=${encodeURIComponent(docId)}`, { method: "POST", body: u,
      headers: { "x-admin-key": KEY, "content-type": "application/pdf", "x-sha256": await sha256(u) } });
    const j = await res.json().catch(() => ({})); if (!res.ok || !j.ok) throw new Error(j.error || "upload failed");
  }
  // IMM / fillable forms added before originals were kept: fetch them again from Google Drive (by their Drive id). Returns the names still missing.
  async function ensureOriginals(r) {
    const need = (S.item.docs || []).filter((d) => ["xfa", "form"].includes(d.kind) && !d.orig_key);
    if (!need.length) return [];
    let cfg = null; const left = [];
    for (const d of need) {
      if (!d.drive_id) { left.push(d.name); continue; }
      try { cfg = cfg || await pickerCfg(); const u = new Uint8Array(await (await gfetch(cfg, `files/${d.drive_id}?alt=media&supportsAllDrives=true`)).arrayBuffer());
        await putOriginal(r.id, d.id, u); d.orig_key = "1"; }
      catch (e) { left.push(d.name); }
    }
    return left;
  }
  // "Add original for the RCIC" on a form: from Google Drive (when it came from there), else pick the PDF on this computer.
  function wireOriginals(r) {
    body.querySelectorAll("[data-orig]").forEach((b) => (b.onclick = async () => {
      const d = S.item.docs.find((x) => x.id === b.dataset.orig); if (!d) return;
      b.disabled = true; b.textContent = "Adding…";
      if (d.drive_id) { try { const cfg = await pickerCfg(); await putOriginal(r.id, d.id, new Uint8Array(await (await gfetch(cfg, `files/${d.drive_id}?alt=media&supportsAllDrives=true`)).arrayBuffer())); await openItem(r.id); return; } catch (e) {} }
      const inp = document.createElement("input"); inp.type = "file"; inp.accept = "application/pdf,.pdf";
      inp.onchange = async () => { const f = inp.files[0]; if (!f) { b.disabled = false; b.textContent = "Add original for the RCIC"; return; }
        try { await putOriginal(r.id, d.id, new Uint8Array(await f.arrayBuffer())); await openItem(r.id); } catch (e) { alert(e.message); b.disabled = false; b.textContent = "Add original for the RCIC"; } };
      inp.click(); setTimeout(() => { if (b.textContent === "Adding…" && !inp.files.length) { b.disabled = false; b.textContent = "Add original for the RCIC"; } }, 60000);
    }));
  }
  async function fromComputer(r, files) {
    if (S.busy) return; S.busy = true; S.prog = []; drawItem();
    files.sort((a, b) => natural(a.name, b.name));
    for (const f of files) {
      log(`${f.name}…`);
      try { if (f.size > 60 * 1048576) throw new Error("over 60 MB"); await addOne(r, new Uint8Array(await f.arrayBuffer()), f.name); }
      catch (e) { log(`✕ ${f.name}: ${e.message}`, "e"); }
      await tick();
    }
    S.busy = false; await openItem(r.id);
  }

  /* ---------- Google Drive (Picker) ---------- */
  let gapiP = null;
  const loadGapi = () => (gapiP ||= new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = "https://apis.google.com/js/api.js"; s.async = true;
    s.onload = () => window.gapi.load("picker", { callback: res, onerror: () => rej(new Error("Google Picker didn't load")) });
    s.onerror = () => { gapiP = null; rej(new Error("Couldn't reach Google. Check the connection and try again.")); };
    document.head.appendChild(s);
  }));
  const GDOC = { "application/vnd.google-apps.document": 1, "application/vnd.google-apps.spreadsheet": 1, "application/vnd.google-apps.presentation": 1, "application/vnd.google-apps.drawing": 1 };
  const OFFICE = {
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.google-apps.document", "application/msword": "application/vnd.google-apps.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "application/vnd.google-apps.spreadsheet", "application/vnd.ms-excel": "application/vnd.google-apps.spreadsheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "application/vnd.google-apps.presentation", "application/rtf": "application/vnd.google-apps.document", "text/plain": "application/vnd.google-apps.document",
  };
  async function gfetch(cfg, url, opts = {}) {
    const r = await fetch("https://www.googleapis.com/drive/v3/" + url, { ...opts, headers: { Authorization: "Bearer " + cfg.token, ...(opts.headers || {}) } });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error("Google Drive: " + ((j.error && j.error.message) || r.status)); }
    return r;
  }
  async function driveBytes(cfg, f) {
    if (GDOC[f.mimeType]) return { u: new Uint8Array(await (await gfetch(cfg, `files/${f.id}/export?mimeType=application/pdf`)).arrayBuffer()), name: f.name + ".pdf" };
    if (OFFICE[f.mimeType]) {   // Word / Excel / PowerPoint: Drive converts a temporary copy to PDF, then the copy is deleted
      log("   Converting to PDF in Google Drive…");
      const copy = await (await gfetch(cfg, `files/${f.id}/copy?supportsAllDrives=true&fields=id`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "WorkerPool temporary PDF conversion", mimeType: OFFICE[f.mimeType], ...(cfg.root ? { parents: [cfg.root] } : {}) }) })).json();
      try { return { u: new Uint8Array(await (await gfetch(cfg, `files/${copy.id}/export?mimeType=application/pdf`)).arrayBuffer()), name: f.name.replace(/\.[a-z]{3,4}$/i, "") + ".pdf" }; }
      finally { gfetch(cfg, `files/${copy.id}?supportsAllDrives=true`, { method: "DELETE" }).catch(() => {}); }
    }
    return { u: new Uint8Array(await (await gfetch(cfg, `files/${f.id}?alt=media&supportsAllDrives=true`)).arrayBuffer()), name: f.name };
  }
  const FOLDER_MIME = "application/vnd.google-apps.folder";
  const SUPPORTED = (f) => GDOC[f.mimeType] || OFFICE[f.mimeType] || /^(application\/pdf|image\/(jpeg|png|webp))$/.test(f.mimeType);
  async function pickerCfg() {
    const x = await fetch("/api/gdrive/picker", { method: "POST", headers: { "x-admin-key": KEY } }); const cfg = await x.json().catch(() => ({}));
    if (!cfg.ok) throw new Error(cfg.error || "Google Drive isn't available.");
    return cfg;
  }
  // Whole folders need read-only Drive access (drive.file only covers the folder itself, not the files in it).
  // Asked once: Google shows its consent screen; when this tab gets focus back, the config is checked again.
  async function askFolderAccess() {
    if (!confirm("To add a whole folder, WorkerPool needs permission to read the files inside folders you pick (read-only).\n\nGoogle will ask once. Because WorkerPool isn't a Google-verified app, Google may show “Google hasn't verified this app”: press Advanced → Go to WorkerPool, then Continue.\n\nOpen Google now?")) return null;
    const x = await fetch("/api/gdrive/start?folders=1", { method: "POST", headers: { "x-admin-key": KEY } }); const j = await x.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.error || "Couldn't start the Google sign-in.");
    window.open(j.url, "_blank", "noopener");
    return new Promise((resolve) => {
      let done = false;
      const check = async () => {
        if (done || document.hidden) return;
        try { const c = await pickerCfg(); if (c.folders) { done = true; cleanup(); resolve(c); } } catch (e) {}
      };
      const onMsg = (e) => { if (e.origin === location.origin && e.data === "gdrive-connected") check(); };
      const iv = setInterval(check, 4000), stop = setTimeout(() => { if (!done) { done = true; cleanup(); resolve(null); } }, 10 * 60000);
      function cleanup() { clearInterval(iv); clearTimeout(stop); document.removeEventListener("visibilitychange", check); window.removeEventListener("message", onMsg); }
      document.addEventListener("visibilitychange", check); window.addEventListener("message", onMsg);
    });
  }
  // Every file inside the picked folders (and their subfolders, up to 4 levels), with its path for the checklist.
  async function folderFiles(cfg, folder) {
    const out = [];
    async function walk(id, path, depth) {
      let page = "";
      do {
        const q = encodeURIComponent(`'${id}' in parents and trashed = false`);
        const j = await (await gfetch(cfg, `files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&orderBy=name${page ? "&pageToken=" + page : ""}`)).json();
        for (const f of j.files || []) {
          if (f.mimeType === FOLDER_MIME) { if (depth < 4) await walk(f.id, path + f.name + " / ", depth + 1); }
          else if (f.mimeType !== "application/vnd.google-apps.shortcut") out.push({ ...f, path });
        }
        page = j.nextPageToken || "";
      } while (page);
    }
    await walk(folder.id, folder.name + " / ", 0);
    return out;
  }
  // Checklist before anything is added: every file ticked (unsupported ones unticked), path shown, Add N files.
  function chooseFiles(files) {
    return new Promise((resolve) => {
      const ov = document.createElement("div");
      ov.style.cssText = "position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.45);display:grid;place-items:center;padding:16px";
      const ok = files.map((f) => !!SUPPORTED(f));
      ov.innerHTML = `<div class="fr-card" style="width:min(720px,100%);max-height:86vh;overflow:hidden">
        <h3>Add these ${files.length} file${files.length === 1 ? "" : "s"}?</h3>
        <p class="sub">Untick anything that isn't part of the final file. They're added in this order; you can rename and reorder them after.</p>
        <div class="fr-row"><button class="fr-btn g s" data-all="1">Tick all</button><button class="fr-btn g s" data-all="0">Untick all</button></div>
        <div style="overflow:auto;max-height:52vh;border:1px solid var(--line);border-radius:10px">${files.map((f, i) => `<label style="display:flex;gap:10px;align-items:flex-start;padding:8px 12px;border-top:1px solid var(--line);font-size:.86rem;cursor:pointer">
          <input type="checkbox" data-i="${i}"${ok[i] ? " checked" : ""}${ok[i] ? "" : " disabled"} style="margin-top:3px">
          <span style="min-width:0"><b style="font-weight:600;overflow-wrap:anywhere">${esc(f.name)}</b><br><small style="color:var(--muted)">${esc(f.path || "")}${f.size ? kb(+f.size) : ""}${ok[i] ? "" : " · this file type can't be shown to the client"}</small></span></label>`).join("")}</div>
        <div class="fr-row"><button class="fr-btn" id="frChAdd">Add</button><button class="fr-btn g" id="frChNo">Cancel</button></div></div>`;
      document.body.appendChild(ov);
      const boxes = [...ov.querySelectorAll("[data-i]")], btn = ov.querySelector("#frChAdd");
      const count = () => { const n = boxes.filter((b) => b.checked).length; btn.textContent = `Add ${n} file${n === 1 ? "" : "s"}`; btn.disabled = !n; };
      boxes.forEach((b) => (b.onchange = count)); count();
      ov.querySelectorAll("[data-all]").forEach((b) => (b.onclick = () => { boxes.forEach((x) => { if (!x.disabled) x.checked = b.dataset.all === "1"; }); count(); }));
      const close = (v) => { ov.remove(); resolve(v); };
      ov.querySelector("#frChNo").onclick = () => close([]);
      btn.onclick = () => close(boxes.filter((b) => b.checked).map((b) => files[+b.dataset.i]));
    });
  }
  async function fromDrive(r) {
    if (S.busy) return;
    let cfg;
    try { cfg = await pickerCfg(); }
    catch (e) { alert(/isn't connected|expired/i.test(e.message) ? e.message + "\n\nConnect Google Drive at the top of Intake forms → open any form → Connect Google Drive." : e.message); return; }
    await loadGapi();
    const G = window.google.picker;
    const view = (v) => v.setIncludeFolders(true).setSelectFolderEnabled(true).setMode(G.DocsViewMode.LIST);
    const mine = view(new G.DocsView(G.ViewId.DOCS).setParent("root"));
    const all = new G.DocsView(G.ViewId.DOCS).setIncludeFolders(false).setMode(G.DocsViewMode.LIST);
    const shared = view(new G.DocsView(G.ViewId.DOCS).setEnableDrives(true));
    const picked = await new Promise((resolve) => {
      let b = new G.PickerBuilder().addView(mine).addView(all).addView(shared).enableFeature(G.Feature.MULTISELECT_ENABLED).enableFeature(G.Feature.SUPPORT_DRIVES)
        .setOAuthToken(cfg.token).setOrigin(location.origin).setTitle("Pick files or a whole folder – Ctrl/⌘-click or Shift-click to pick several").setMaxItems(200)
        .setCallback((d) => { if (d[G.Response.ACTION] === G.Action.PICKED) resolve(d[G.Response.DOCUMENTS]); else if (d[G.Response.ACTION] === G.Action.CANCEL) resolve([]); });
      if (cfg.apiKey) b = b.setDeveloperKey(cfg.apiKey);
      if (cfg.appId) b = b.setAppId(cfg.appId);
      b.build().setVisible(true);
    });
    if (!picked.length) return;
    const items = picked.map((d) => ({ id: d[G.Document.ID], name: d[G.Document.NAME] || "Document", mimeType: d[G.Document.MIME_TYPE] || "", size: d[G.Document.SIZE_BYTES] || 0 }));
    const folders = items.filter((f) => f.mimeType === FOLDER_MIME);
    let files = items.filter((f) => f.mimeType !== FOLDER_MIME).map((f) => ({ ...f, path: "" }));
    if (folders.length) {
      if (!cfg.folders) {
        try { const c = await askFolderAccess(); if (!c) { if (!files.length) return; alert("Folder access wasn't given, so only the files you picked one by one will be added."); } else cfg = c; }
        catch (e) { alert(e.message); if (!files.length) return; }
      }
      if (cfg.folders) {
        S.busy = true; S.prog = []; drawItem(); log(`Reading ${folders.length === 1 ? `the folder “${folders[0].name}”` : folders.length + " folders"}…`);
        try { for (const f of folders) files = files.concat(await folderFiles(cfg, f)); }
        catch (e) { log("✕ " + e.message, "e"); }
        S.busy = false;
      }
    }
    const seenId = new Set(); files = files.filter((f) => !seenId.has(f.id) && seenId.add(f.id));
    files.sort((a, b) => natural(a.path + a.name, b.path + b.name));
    if (!files.length) { log("Nothing to add: the folder is empty or has only subfolders deeper than 4 levels.", "e"); return; }
    const chosen = (files.length > 1 || folders.length) ? await chooseFiles(files) : files;
    if (!chosen.length) { S.prog = []; drawItem(); return; }
    S.busy = true; S.prog = []; drawItem();
    log(`${chosen.length} file${chosen.length === 1 ? "" : "s"} from Google Drive (reorder below if needed).`);
    for (const f of chosen) {
      log(`${f.path || ""}${f.name}…`);
      try { const { u, name } = await driveBytes(cfg, f); await addOne(r, u, name, { drive: f.id }); }
      catch (e) { log(`✕ ${f.name}: ${e.message}`, "e"); }
      await tick();
    }
    S.busy = false; await openItem(r.id);
  }

  /* ---------- certification / review record (PDF, made here with pdf-lib) ---------- */
  async function certPdf(r, x, uploads) {
    const { bytes, name } = await certBytes(r, x, uploads), a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function certBytes(r, x, uploads) {
    const L = await pdflib(), doc = await L.PDFDocument.create();
    const F = await doc.embedFont(L.StandardFonts.Helvetica), B = await doc.embedFont(L.StandardFonts.HelveticaBold), M = await doc.embedFont(L.StandardFonts.Courier);
    const clean = (s) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7e\xa0-\xff\n]/g, "?");
    const W = 612, H = 792, ML = 54, MR = 54, CW = W - ML - MR;
    let page = doc.addPage([W, H]), y = H - 56;
    const need = (h) => { if (y - h < 60) { page = doc.addPage([W, H]); y = H - 56; } };
    const wrap = (t, f, s, w) => { const out = []; for (const para of clean(t).split("\n")) { let line = ""; for (const word of para.split(/\s+/)) { const tryL = line ? line + " " + word : word; if (f.widthOfTextAtSize(tryL, s) > w && line) { out.push(line); line = word; } else line = tryL; } out.push(line); } return out; };
    const text = (t, { f = F, s = 10, c = L.rgb(0.1, 0.15, 0.16), x0 = ML, w = CW, gap = 3 } = {}) => { for (const l of wrap(t, f, s, w)) { need(s + gap); page.drawText(l, { x: x0, y: y - s, size: s, font: f, color: c }); y -= s + gap; } };
    const kv = (k, v) => { const lines = wrap(v || "-", F, 10, CW - 150); need(lines.length * 13 + 2); page.drawText(clean(k), { x: ML, y: y - 10, size: 9, font: B, color: L.rgb(0.35, 0.41, 0.42) }); lines.forEach((l, i) => page.drawText(l, { x: ML + 150, y: y - 10 - i * 13, size: 10, font: F })); y -= lines.length * 13 + 4; };
    const rule = () => { need(14); page.drawLine({ start: { x: ML, y: y - 6 }, end: { x: W - MR, y: y - 6 }, thickness: 0.6, color: L.rgb(0.8, 0.85, 0.85) }); y -= 14; };
    const ok = x.decision === "approve";
    text("WorkerPool · Final review record", { f: B, s: 9, c: L.rgb(0.25, 0.48, 0.45) });
    text(ok ? "Client certification: application good to go" : "Client review: changes requested", { f: B, s: 17, gap: 8 });
    rule();
    kv("Client", r.client_name); kv("Application", r.title); kv("Version reviewed", String(x.round));
    kv("Sent by (RCIC)", r.rcic ? [r.rcic.name, r.rcic.licence && "CICC licence " + r.rcic.licence, r.rcic.firm].filter(Boolean).join(", ") : "-");
    kv("Decision", ok ? "Good to go - the client certified the file for submission" : "Changes needed - the file is not ready");
    kv("Signed (typed name)", x.name); kv("Date and time", fw(x.at) + " (Edmonton time)"); kv("IP address", x.ip); kv("Location (approx.)", x.place); kv("Device / browser", x.ua);
    rule();
    text("Declaration the client agreed to", { f: B, s: 11, gap: 5 }); text(x.declaration, { s: 10 }); y -= 6;
    if (Object.keys(x.doc_comments || {}).length || x.comments) {
      rule(); text("Changes the client asked for", { f: B, s: 11, gap: 5 });
      for (const [id, c] of Object.entries(x.doc_comments || {})) text(`- ${(x.docs.find((d) => d.id === id) || {}).name || "Document"}: ${c}`);
      if (x.comments) { y -= 3; text("Comments: " + x.comments); }
      const fl = uploads.filter((u) => u.response_id === x.id); if (fl.length) { y -= 3; text("Files attached by the client: " + fl.map((u) => u.name).join(", ")); }
    }
    rule(); text(`Documents in the file (${x.docs.length})`, { f: B, s: 11, gap: 5 });
    x.docs.forEach((d, i) => {
      need(40);
      text(`${i + 1}. ${d.name}`, { f: B, s: 10, gap: 2 });
      text(`${KIND[d.kind] || d.kind || ""}${d.pages ? ` · ${d.pages} page(s)` : ""}${d.size ? ` · ${kb(d.size)}` : ""} · ${d.viewed ? "opened by the client " + fw(d.viewed) : "not opened by the client"}`, { s: 9, c: L.rgb(0.35, 0.41, 0.42), x0: ML + 12, w: CW - 12, gap: 2 });
      if (d.sha256) text("SHA-256 " + d.sha256, { f: M, s: 7.5, c: L.rgb(0.35, 0.41, 0.42), x0: ML + 12, w: CW - 12, gap: 6 });
    });
    y -= 4; rule();
    text("The SHA-256 fingerprint identifies the exact copy of each document the client was shown; any change to a document gives a different fingerprint. WorkerPool is a data processing company working on behalf of the RCIC named above; it is not an immigration representative.", { s: 8, c: L.rgb(0.35, 0.41, 0.42) });
    const pages = doc.getPages(); pages.forEach((p, i) => p.drawText(clean(`${r.client_name} - ${r.title} - page ${i + 1} of ${pages.length}`), { x: ML, y: 30, size: 7.5, font: F, color: L.rgb(0.5, 0.55, 0.56) }));
    doc.setTitle(`Final review record - ${clean(r.client_name)}`); doc.setProducer("WorkerPool"); doc.setCreator("WorkerPool");
    return { bytes: await doc.save(), name: `Final review record - ${String(r.client_name).replace(/[^\p{L}\d .-]/gu, "")} - v${x.round}.pdf` };
  }

  window.WPReview = {
    load, badge,
    focus(id) { S.open = id; S.item = null; },
    leave() { S.list = null; S.open = null; S.item = null; S.prog = []; S.rcics = null; clearInterval(bIv); bIv = null; const h = document.getElementById("frHost"); if (h) h.remove(); },
  };
})();
