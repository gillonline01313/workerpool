/* Admin → Temporary forms. Type a client's name, tick only the parts you need (personal details, passport, family
   information, documents…), add your own questions or documents, and get a link to copy or WhatsApp. The client opens
   it without signing up, fills it and uploads documents. Submissions show here highlighted (and are emailed to
   info@workerpool.ca). Loaded by admin/index.html; the API is functions/api/quick/[[path]].js. */
(function () {
  // Integrated File Management System (partner portal): when a client is chosen first (window.WP_CLIENT), this
  // screen shows only that client's items and new ones start with their details.
  const WPC = () => window.WP_CLIENT || null;
  const forClient = (name, email) => { const c = WPC(); if (!c) return true; const e = String(email || "").trim().toLowerCase();
    return c.email ? e === c.email : String(name || "").trim().toLowerCase() === c.name.trim().toLowerCase(); };

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const dayOf = (t) => t ? new Date(t).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }) : "–";
  const STATUS = [["new", "New"], ["reviewing", "Reviewing"], ["need-info", "Waiting for client"], ["done", "Done"]];
  const stLabel = (k) => (STATUS.find((s) => s[0] === k) || [0, k || "New"])[1];
  const QTYPES = [["t", "Short answer"], ["ta", "Long answer"], ["yn", "Yes / No"], ["d", "Date"], ["n", "Number"]];
  const PRESETS = [
    ["Passport + personal", ["personal", "passport"], ["passport", "photo"]],
    ["Family information", ["personal", "marital", "family"], ["marriage", "common_law", "divorce"]],
    ["Education + work", ["education", "jobs", "language"], ["education", "eca", "edu_canada", "resume", "job_letter", "payslips", "language"]],
    ["Inside Canada status", ["personal", "passport", "entry", "status"], ["passport", "status_doc", "first_stamp", "prev_permits"]],
  ];
  let Q = null, KEY = "", body = null;
  const S = { view: "list", filter: "new", q: "", open: null, item: null, list: null, made: null, busy: false,
    f: { name: "", email: "", phone: "", note: "", message: "", days: "14", blocks: new Set(), docs: new Set(), questions: [], customDocs: [] } };

  const css = `
.qk-wrap{display:flex;flex-direction:column;gap:16px}
.qk-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
@media (max-width:900px){.qk-grid{grid-template-columns:1fr 1fr}}
@media (max-width:560px){.qk-grid{grid-template-columns:1fr}}
.qk-l{display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)}
.qk-in{font:inherit;font-size:.9rem;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%}
.qk-in.big{font-size:1.05rem;font-weight:600;border-color:var(--accent)}
.qk-groups{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}
.qk-g{border:1px solid var(--line);border-radius:12px;padding:12px;background:var(--surface);display:flex;flex-direction:column;gap:8px}
.qk-g>small{font-size:.7rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:700}
.qk-b{border:1px solid var(--line);border-radius:10px;padding:9px 10px;display:flex;flex-direction:column;gap:5px}
.qk-b.on{border-color:var(--accent);background:var(--accent-soft)}
.qk-b label{display:flex;gap:8px;align-items:flex-start;font-size:.86rem;cursor:pointer}
.qk-b label input{margin-top:3px;accent-color:var(--accent)}
.qk-b .t{font-weight:700}
.qk-b .h{font-size:.76rem;color:var(--muted);margin-left:24px;margin-top:-4px}
.qk-b .d{margin-left:12px;font-size:.8rem}
.qk-b .d span{color:var(--muted)}
.qk-pre{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.qk-chip{font:inherit;font-size:.8rem;font-weight:600;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:999px;padding:5px 11px;cursor:pointer}
.qk-chip.x{color:var(--muted)}
.qk-row{display:grid;grid-template-columns:1fr 160px auto;gap:8px;align-items:center}
.qk-row.d{grid-template-columns:1fr 1fr auto}
@media (max-width:620px){.qk-row,.qk-row.d{grid-template-columns:1fr}}
.qk-btn{font:inherit;font-weight:600;font-size:.86rem;padding:9px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.qk-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.qk-btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.qk-btn:disabled{opacity:.55;cursor:not-allowed}
.qk-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.qk-sum{font-size:.86rem;color:var(--muted)}
.qk-err{color:#b3412e;font-size:.86rem;min-height:1.2em}
.qk-link{border:2px solid var(--accent);background:var(--accent-soft);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px;animation:qkGlow 1.4s ease-out 1}
@keyframes qkGlow{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 55%,transparent)}100%{box-shadow:0 0 0 14px transparent}}
@media (prefers-reduced-motion:reduce){.qk-link{animation:none}}
.qk-link h3{margin:0}
.qk-url{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.qk-url input{flex:1;min-width:220px;font:inherit;font-size:.92rem;font-weight:600;padding:10px 12px;border:1px solid var(--accent);border-radius:10px;background:var(--surface);color:var(--fg)}
.qk-tr{cursor:pointer}
.qk-tr:hover td{background:var(--accent-soft)}
.qk-tr.new td{background:color-mix(in srgb,var(--accent) 12%,transparent);font-weight:600}
.qk-tr.new td:first-child{box-shadow:inset 4px 0 0 var(--accent)}
.qk-bd{display:inline-block;font-size:.68rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:2px 8px;border-radius:999px;border:1px solid var(--line);color:var(--muted);white-space:nowrap}
.qk-bd.new{background:var(--accent);color:var(--surface);border-color:var(--accent)}
.qk-bd.sub{background:var(--accent-soft);color:var(--fg);border-color:transparent}
.qk-bd.warn{background:#f6ebdc;color:#7a4a17;border-color:transparent}
.qk-meter{width:70px;height:7px;border-radius:4px;background:var(--line);overflow:hidden;display:inline-block;vertical-align:middle;margin-right:6px}
.qk-meter i{display:block;height:100%;background:var(--accent)}
.qk-top{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}
.qk-sec{border:1px solid var(--line);border-radius:12px;padding:14px 16px;background:var(--surface)}
.qk-sec h4{margin:0 0 10px;font-family:var(--display);font-size:.98rem}
.qk-dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:5px 16px;margin:0;font-size:.86rem}
.qk-dl dt{color:var(--muted)}.qk-dl dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
@media (max-width:620px){.qk-dl{grid-template-columns:1fr}.qk-dl dd{margin-bottom:6px}}
.qk-rep{border-top:1px dashed var(--line);padding-top:8px;margin-top:8px}
.qk-rep:first-of-type{border-top:0;margin-top:0;padding-top:0}
.qk-doc{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:7px 0;border-bottom:1px solid var(--line);font-size:.86rem;flex-wrap:wrap}
.qk-doc:last-child{border-bottom:0}
#qkForm{scroll-margin-top:80px}
.qk-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:6px 0 12px}
.qk-tabs button{font:inherit;font-size:.92rem;font-weight:600;background:none;border:0;border-bottom:3px solid transparent;color:var(--muted);padding:10px 12px;cursor:pointer;display:inline-flex;gap:6px;align-items:center;margin-bottom:-1px}
.qk-tabs button[aria-selected="true"]{color:var(--fg);border-bottom-color:var(--accent)}
.qk-tn{font-size:.74rem;font-weight:700;border-radius:999px;padding:1px 8px;background:var(--accent-soft);color:var(--fg)}.qk-tn.warn{background:#f6ebdc;color:#7a4a17}
@media (max-width:620px){.qk-tabs{gap:0}.qk-tabs button{flex:1 1 auto;justify-content:center;padding:10px 2px;font-size:.84rem;gap:4px;white-space:nowrap}.qk-tn{padding:1px 6px;font-size:.7rem}}
.qk-inf{display:flex;flex-direction:column;gap:10px}
.qk-mis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:16px 28px;font-size:.88rem}
.qk-mis h4{margin:0 0 6px;font-size:.96rem}.qk-mis ul{margin:4px 0 10px;padding-left:20px}.qk-mis li{margin:3px 0;overflow-wrap:anywhere}
@media (prefers-color-scheme:dark){.qk-bd.warn,.qk-tn.warn{background:#33281b;color:#e3b27c}}
`;
  function addCss() { if (document.getElementById("qkCss")) return; const s = document.createElement("style"); s.id = "qkCss"; s.textContent = css; document.head.appendChild(s); }
  async function cfg() { if (!Q) { const [qc, ic] = await Promise.all([import("/assets/quick-config.js?v=2"), import("/assets/intake-config.js?v=21")]); Q = { ...qc, ...ic, list: qc.blockList() }; } return Q; }
  async function call(path, opts = {}) {
    const r = await fetch("/api/quick/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, "Content-Type": "application/json", ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }
  const post = (path, b) => call(path, { method: "POST", body: JSON.stringify(b) });
  // Optional RCIC: the client's emails for this form come from "RCIC | organization · powered by WorkerPool Canada".
  // The last one picked is the default (shared with the other tabs).
  let RCL = null;
  addEventListener("wp-rcics", (e) => { RCL = e.detail; });
  const lastRcic = () => { try { return localStorage.getItem("wp_last_rcic") || ""; } catch (e) { return ""; } };
  const rcicOpts = () => `<option value="">No RCIC: send as WorkerPool</option>` + (RCL || []).map((x) => `<option value="${esc(x.id)}"${x.id === lastRcic() ? " selected" : ""}>${esc(x.name)}${x.firm ? " · " + esc(x.firm) : ""}</option>`).join("");
  async function fillRcic() {
    const sel = body.querySelector("#qkRcic"); if (!sel) return;
    if (!RCL) { try { RCL = (await post("rcics", {})).rows; } catch (e) { return; } sel.innerHTML = rcicOpts(); }
    sel.onchange = () => { try { localStorage.setItem("wp_last_rcic", sel.value); } catch (e) {} };
  }
  const $ = (s) => body.querySelector(s);
  function copy(text, btn) {
    const ok = () => { if (btn) { const t = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(() => (btn.textContent = t), 1500); } };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, () => fallback()); else fallback();
    function fallback() { const i = document.createElement("textarea"); i.value = text; document.body.appendChild(i); i.select(); try { document.execCommand("copy"); ok(); } catch (e) {} i.remove(); }
  }
  const waNum = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length === 10 ? "1" + d : d.length >= 11 ? d : ""; };
  const waText = (name, link, title) => `Hi ${String(name || "").split(/\s+/)[0] || ""}, please fill in your ${title ? title.toLowerCase() : "information"} and upload the documents using this secure link (no sign-up needed): ${link}`;
  const waUrl = (r, link, title) => `https://wa.me/${waNum(r.phone)}?text=${encodeURIComponent(waText(r.name, link, title))}`;

  /* ---------- badge on the tab ---------- */
  let bIv = null;
  async function badge(key) {
    if (key) KEY = key;
    const t = document.getElementById("qkTab"); if (!t || !KEY) return;
    try { const j = await call("count"); t.textContent = j.unseen ? `Temporary forms (${j.unseen} new)` : "Temporary forms"; t.style.fontWeight = j.unseen ? "700" : ""; } catch (e) {}
    if (!bIv) bIv = setInterval(() => { if (!document.hidden) badge(); }, 60000);
  }

  /* ---------- main ---------- */
  async function load(key, el) {
    { const c = WPC(); if (c && S.f && !S.f.name && !S.f.email) { S.f.name = c.name || ""; S.f.email = c.email || ""; S.f.phone = c.phone || ""; } }
    KEY = key; body = el; addCss(); await cfg();
    if (S.busy) return;
    if (S.open) { if (!S.item) await openItem(S.open); else if (!$("#qkBack")) drawItem(); return; }   // keep an open form steady during the minute refresh
    try { S.list = await call("list"); } catch (e) { body.innerHTML = `<div class="wpa-empty">Couldn't load temporary forms: ${esc(e.message)}</div>`; return; }
    if ($("#qkListWrap")) drawList(); else draw();   // the minute refresh only redraws the list, so a half-made form is kept
    badge();
  }

  function builderHtml() {
    const f = S.f, groups = Q.QUICK_GROUPS.map((g) => [g, Q.list.filter((b) => b.group === g)]).filter(([, l]) => l.length);
    const blockHtml = (b) => {
      const on = (b.secs.length && f.blocks.has(b.id)) || b.docList.some((d) => f.docs.has(d.k));
      return `<div class="qk-b${on ? " on" : ""}">
        ${b.secs.length ? `<label><input type="checkbox" data-blk="${b.id}"${f.blocks.has(b.id) ? " checked" : ""}><span class="t">${esc(b.label)}</span></label>${b.h ? `<div class="h">${esc(b.h)}</div>` : ""}`
          : `<span class="t" style="font-size:.86rem">${esc(b.label)}</span>`}
        ${b.docList.map((d) => `<label class="d"><input type="checkbox" data-doc="${d.k}"${f.docs.has(d.k) ? " checked" : ""}><span>📎 ${esc(d.l)}</span></label>`).join("")}</div>`;
    };
    const n = f.blocks.size + f.docs.size + f.questions.filter((q) => q.l.trim()).length + f.customDocs.filter((d) => d.l.trim()).length;
    return `<div class="wpa-card"><h3>New temporary form</h3>
      <p class="qk-sum" style="margin:2px 0 12px">Punch the client's name, tick only what you need from them, and send the link. They fill it without signing up; you'll see it here (highlighted) and ${window.WP_PORTAL ? "by email" : "in info@workerpool.ca"} as soon as they submit.</p>
      <div class="qk-grid">
        <label class="qk-l">Client name *<input class="qk-in big" id="qkName" value="${esc(f.name)}" placeholder="e.g. Jaspreet Kaur" autocomplete="off"></label>
        <label class="qk-l">Phone / WhatsApp<input class="qk-in" id="qkPhone" value="${esc(f.phone)}" placeholder="+1 780 … or +91 …"></label>
        <label class="qk-l">Email<input class="qk-in" id="qkEmail" type="email" value="${esc(f.email)}" placeholder="client@email.com"></label>
        <label class="qk-l">Private note (only you see it)<input class="qk-in" id="qkNote" value="${esc(f.note)}" placeholder="e.g. Gurdeep's file, TRV"></label>
        ${window.WP_PORTAL ? "" : `<label class="qk-l">Emails to the client come from (RCIC)<select class="qk-in" id="qkRcic">${rcicOpts()}</select></label>`}
      </div>
      <h4 style="margin:16px 0 6px;font-family:var(--display)">What do you need from them?</h4>
      <div class="qk-pre"><span class="qk-sum">Quick picks:</span>${PRESETS.map((p, i) => `<button type="button" class="qk-chip" data-pre="${i}">+ ${esc(p[0])}</button>`).join("")}<button type="button" class="qk-chip x" id="qkClear">Clear all</button></div>
      <p class="qk-sum" style="margin:6px 0 10px">Tick a section to ask its questions. 📎 items are document uploads; tick any on their own (e.g. just the passport scan, no questions).</p>
      <div class="qk-groups">${groups.map(([g, l]) => `<div class="qk-g"><small>${esc(g)}</small>${l.map(blockHtml).join("")}</div>`).join("")}</div>
      <div class="qk-groups" style="margin-top:10px;grid-template-columns:1fr 1fr">
        <div class="qk-g"><small>Your own questions</small><div id="qkQs">${f.questions.map((q, i) => `<div class="qk-row" style="margin-bottom:6px"><input class="qk-in" data-ql="${i}" value="${esc(q.l)}" placeholder="Question, e.g. When do you plan to travel?">
          <select class="qk-in" data-qt="${i}">${QTYPES.map(([v, l]) => `<option value="${v}"${q.t === v ? " selected" : ""}>${l}</option>`).join("")}</select><button class="dl" type="button" data-qx="${i}" aria-label="Remove question">✕</button></div>`).join("")}</div>
          <div><button class="qk-chip" type="button" id="qkAddQ">+ Add a question</button></div></div>
        <div class="qk-g"><small>Other documents to upload</small><div id="qkDs">${f.customDocs.map((d, i) => `<div class="qk-row d" style="margin-bottom:6px"><input class="qk-in" data-dl="${i}" value="${esc(d.l)}" placeholder="Document, e.g. Job offer letter">
          <input class="qk-in" data-dh="${i}" value="${esc(d.h)}" placeholder="Note for the client (optional)"><button class="dl" type="button" data-dx="${i}" aria-label="Remove document">✕</button></div>`).join("")}</div>
          <div><button class="qk-chip" type="button" id="qkAddD">+ Add a document</button></div></div>
      </div>
      <div class="qk-grid" style="margin-top:12px;grid-template-columns:3fr 1fr">
        <label class="qk-l">Message shown to the client (optional)<input class="qk-in" id="qkMsg" value="${esc(f.message)}" placeholder="e.g. Please send these by Friday so we can file your application."></label>
        <label class="qk-l">Link works for<select class="qk-in" id="qkDays">${[3, 7, 14, 30, 60, 90].map((d) => `<option value="${d}"${String(d) === f.days ? " selected" : ""}>${d} days</option>`).join("")}</select></label>
      </div>
      <div class="qk-acts" style="margin-top:12px"><button class="qk-btn" type="button" id="qkMake">Create link</button><button class="qk-btn g" type="button" id="qkMakeSend" title="Creates the link and emails it to the client">Create &amp; email client</button>
        <span class="qk-sum" id="qkCount">${n ? `${n} item${n === 1 ? "" : "s"} picked` : "Nothing picked yet"}</span></div>
      <div class="qk-err" id="qkErr"></div>
      ${S.made ? madeHtml(S.made) : ""}</div>`;
  }
  function madeHtml(m) {
    return `<div class="qk-link" id="qkMade" style="margin-top:12px"><div><small class="qk-sum">Link for ${esc(m.name)} · works until ${dayOf(m.expires)}${m.emailed ? " · emailed ✓" : ""}</small><h3>${esc(m.title)}</h3></div>
      <div class="qk-url"><input readonly id="qkMadeUrl" value="${esc(m.link)}" aria-label="Client link"><button class="qk-btn" type="button" data-cp="${esc(m.link)}">Copy link</button>
        <a class="qk-btn g" href="${esc(waUrl(m, m.link, m.title))}" target="_blank" rel="noopener">WhatsApp${waNum(m.phone) ? " " + esc(m.name.split(/\s+/)[0]) : ""}</a>
        <button class="qk-btn g" type="button" data-cp="${esc(waText(m.name, m.link, m.title))}">Copy message</button>
        <a class="qk-btn g" href="${esc(m.link)}" target="_blank" rel="noopener">Preview ↗</a></div>
      <p class="qk-sum" style="margin:0">Opening Preview counts as an open, and anything typed there saves to the client's form.</p></div>`;
  }
  function rows() {
    const R = (S.list && S.list.rows) || [], q = S.q.trim().toLowerCase();
    return R.filter((r) => {
      const isNew = r.state === "submitted" && !r.admin_seen;
      if (S.filter === "new" && !isNew) return false;
      if (S.filter === "submitted" && r.state !== "submitted") return false;
      if (S.filter === "waiting" && r.state === "submitted") return false;
      return forClient(r.name, r.email) && (WPFind(q, [r.name, r.email, r.phone, r.title, r.note]));
    });
  }
  function listHtml() {
    const R = (S.list && S.list.rows) || [], L = rows(), nNew = R.filter((r) => r.state === "submitted" && !r.admin_seen).length;
    const segs = [["new", `New${nNew ? " (" + nNew + ")" : ""}`], ["submitted", "Submitted"], ["waiting", "Waiting for client"], ["all", "All"]];
    const st = (r) => {
      const isNew = r.state === "submitted" && !r.admin_seen;
      if (isNew) return `<span class="qk-bd new">${r.resubmitted ? "Updated" : "New"}</span>`;
      if (r.state === "submitted") return `<span class="qk-bd sub">${esc(stLabel(r.admin_status))}</span>`;
      if (r.state === "expired") return `<span class="qk-bd warn">Expired</span>`;
      if (r.state === "closed") return `<span class="qk-bd">Turned off</span>`;
      return r.opens ? `<span class="qk-bd">${r.submitted ? "Client editing" : "Filling"}</span>` : `<span class="qk-bd">Not opened</span>`;
    };
    return `<div class="wpa-card" id="qkListWrap"><div class="qk-top"><h3>Sent forms</h3>
        <div class="qk-acts"><div class="wpa-seg">${segs.map(([v, l]) => `<button type="button" data-flt="${v}" aria-pressed="${S.filter === v}">${l}</button>`).join("")}</div>
        <input class="qk-in" id="qkQ" placeholder="Search name, phone, email…" value="${esc(S.q)}" style="width:220px"></div></div>
      ${L.length ? `<div class="wpa-tbl" style="margin-top:10px"><table><thead><tr><th>Status</th><th>Client</th><th>Asked for</th><th>Progress</th><th>Files</th><th>Opened</th><th>Submitted / expires</th></tr></thead><tbody>
        ${L.map((r) => `<tr class="qk-tr${r.state === "submitted" && !r.admin_seen ? " new" : ""}" data-open="${r.id}" tabindex="0"><td>${st(r)}${r.state === "submitted" && r.missing_n ? ` <span class="qk-bd warn" title="${r.missing_n} items missing">Partial</span>` : ""}</td>
          <td>${esc(r.name)}${r.phone || r.email ? `<br><span class="qk-sum">${esc([r.phone, r.email].filter(Boolean).join(" · "))}</span>` : ""}${r.note ? `<br><span class="qk-sum">${esc(r.note)}</span>` : ""}</td>
          <td>${esc(r.title || "")}</td><td><span class="qk-meter"><i style="width:${r.progress || 0}%"></i></span>${r.progress || 0}%</td><td>${r.files}</td>
          <td>${r.opens ? `<b>${r.opens}×</b><br><span class="qk-sum" style="white-space:nowrap">First: ${when(r.first_open)}<br>Last: ${when(r.last_open)}</span>` : "Not opened yet"}</td>
          <td>${r.submitted ? when(r.resubmitted || r.submitted) : `<span class="qk-sum">Until ${dayOf(r.expires)}</span>`}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="wpa-empty" style="margin-top:10px">${S.filter === "new" ? "No new submissions. " : ""}${R.length ? "Nothing matches." : "No temporary forms yet. Make one above."}</div>`}</div>`;
  }
  function draw() {
    body.innerHTML = `<div class="qk-wrap"><div id="qkBuild">${builderHtml()}</div><div id="qkList">${listHtml()}</div></div>`;
    wireBuilder(); wireList(); views();
  }
  function drawList() { const el = $("#qkList"); if (!el) return draw(); el.innerHTML = listHtml(); wireList(); views(); }
  // Forms already sent on top, the link builder one click away (admin/console.js).
  function views() { const R = (S.list && S.list.rows) || [];
    if (window.WPConsole && window.WPConsole.views) window.WPConsole.views(body.querySelector(".qk-wrap"), "quick", { cases: body.querySelector("#qkList"), make: body.querySelector("#qkBuild"),
      casesLabel: "Forms sent", makeLabel: "New form link", total: R.length, fresh: ((n) => n ? n + " new" : 0)(R.filter((r) => r.state === "submitted" && !r.admin_seen).length) }); }
  function drawBuilder(focus) { const el = $("#qkBuild"); el.innerHTML = builderHtml(); wireBuilder(); if (focus) { const x = $(focus); if (x) x.focus(); } }

  function wireBuilder() {
    const f = S.f, B = $("#qkBuild");
    const bind = (id, k) => { const el = $(id); if (el) el.oninput = () => { f[k] = el.value; }; };
    bind("#qkName", "name"); bind("#qkEmail", "email"); bind("#qkPhone", "phone"); bind("#qkNote", "note"); bind("#qkMsg", "message"); fillRcic();
    $("#qkDays").onchange = (e) => { f.days = e.target.value; };
    const count = () => { const n = f.blocks.size + f.docs.size + f.questions.filter((q) => q.l.trim()).length + f.customDocs.filter((d) => d.l.trim()).length; $("#qkCount").textContent = n ? `${n} item${n === 1 ? "" : "s"} picked` : "Nothing picked yet"; };
    B.querySelectorAll("[data-blk]").forEach((c) => c.onchange = () => {
      const b = Q.list.find((x) => x.id === c.dataset.blk);
      if (c.checked) { f.blocks.add(b.id); if (!b.docList.some((d) => f.docs.has(d.k))) b.docList.forEach((d) => f.docs.add(d.k)); }   // first tick: ask for its documents too
      else f.blocks.delete(b.id);
      drawBuilder();
    });
    B.querySelectorAll("[data-doc]").forEach((c) => c.onchange = () => { if (c.checked) f.docs.add(c.dataset.doc); else f.docs.delete(c.dataset.doc); c.closest(".qk-b").classList.toggle("on", !!c.closest(".qk-b").querySelector("input:checked")); count(); });
    B.querySelectorAll("[data-pre]").forEach((b) => b.onclick = () => { const p = PRESETS[+b.dataset.pre]; p[1].forEach((x) => f.blocks.add(x)); p[2].forEach((x) => f.docs.add(x)); drawBuilder(); });
    $("#qkClear").onclick = () => { f.blocks.clear(); f.docs.clear(); f.questions = []; f.customDocs = []; drawBuilder(); };
    $("#qkAddQ").onclick = () => { f.questions.push({ l: "", t: "ta" }); drawBuilder(`[data-ql="${f.questions.length - 1}"]`); };
    $("#qkAddD").onclick = () => { f.customDocs.push({ l: "", h: "" }); drawBuilder(`[data-dl="${f.customDocs.length - 1}"]`); };
    B.querySelectorAll("[data-ql]").forEach((i) => i.oninput = () => { f.questions[+i.dataset.ql].l = i.value; count(); });
    B.querySelectorAll("[data-qt]").forEach((i) => i.onchange = () => { f.questions[+i.dataset.qt].t = i.value; });
    B.querySelectorAll("[data-qx]").forEach((b) => b.onclick = () => { f.questions.splice(+b.dataset.qx, 1); drawBuilder(); });
    B.querySelectorAll("[data-dl]").forEach((i) => i.oninput = () => { f.customDocs[+i.dataset.dl].l = i.value; count(); });
    B.querySelectorAll("[data-dh]").forEach((i) => i.oninput = () => { f.customDocs[+i.dataset.dh].h = i.value; });
    B.querySelectorAll("[data-dx]").forEach((b) => b.onclick = () => { f.customDocs.splice(+b.dataset.dx, 1); drawBuilder(); });
    B.querySelectorAll("[data-cp]").forEach((b) => b.onclick = () => copy(b.dataset.cp, b));
    $("#qkMake").onclick = () => create(false);
    $("#qkMakeSend").onclick = () => create(true);
  }
  async function create(send) {
    const f = S.f, err = $("#qkErr"); err.textContent = "";
    if (!f.name.trim()) { err.textContent = "Type the client's name first."; $("#qkName").focus(); return; }
    if (send && !f.email.trim()) { err.textContent = "Add the client's email to send it, or press Create link and copy it instead."; $("#qkEmail").focus(); return; }
    const questions = f.questions.filter((q) => q.l.trim()), customDocs = f.customDocs.filter((d) => d.l.trim());
    if (!f.blocks.size && !f.docs.size && !questions.length && !customDocs.length) { err.textContent = "Tick at least one section or document."; return; }
    const btns = [$("#qkMake"), $("#qkMakeSend")]; btns.forEach((b) => (b.disabled = true));
    S.busy = true;
    try {
      const j = await post("create", { name: f.name, email: f.email, phone: f.phone, note: f.note, message: f.message, days: f.days, send, rcic: ($("#qkRcic") || {}).value || "",
        blocks: [...f.blocks], docs: [...f.docs], questions, customDocs });
      S.made = { ...j, name: f.name.trim(), phone: f.phone, email: f.email };
      S.f = { name: "", email: "", phone: "", note: "", message: "", days: f.days, blocks: new Set(), docs: new Set(), questions: [], customDocs: [] };
      try { S.list = await call("list"); } catch (e) {}
      S.filter = S.filter === "new" ? "waiting" : S.filter;
      draw(); const u = $("#qkMadeUrl"); if (u) { u.select(); copy(u.value); }
      $("#qkMade").scrollIntoView({ behavior: "smooth", block: "center" });
      if (send && !j.emailed) alert("Link created, but the email couldn't be sent. Copy the link or use WhatsApp instead.");
    } catch (e) { err.textContent = e.message; btns.forEach((b) => (b.disabled = false)); }
    S.busy = false;
  }
  function wireList() {
    const L = $("#qkList");
    L.querySelectorAll("[data-flt]").forEach((b) => b.onclick = () => { S.filter = b.dataset.flt; drawList(); });
    const q = $("#qkQ"); if (q) q.oninput = () => { S.q = q.value; const pos = q.selectionStart; drawList(); const n = $("#qkQ"); n.focus(); n.setSelectionRange(pos, pos); };
    L.querySelectorAll("[data-open]").forEach((tr) => { const go = () => openItem(tr.dataset.open); tr.onclick = go; tr.onkeydown = (e) => { if (e.key === "Enter") go(); }; });
  }

  /* ---------- one form ---------- */
  async function openItem(id) {
    if (S.last !== id) { topTab = "docs"; S.last = id; }
    S.open = id; S.item = null; body.innerHTML = `<div class="wpa-empty">Loading…</div>`;
    try { S.item = await call("item?id=" + encodeURIComponent(id)); } catch (e) { S.open = null; body.innerHTML = `<div class="wpa-empty">${esc(e.message)} <button class="dl" type="button" id="qkBack">Back</button></div>`; $("#qkBack").onclick = back; return; }
    drawItem(); badge();
  }
  const shown = (v) => (v === true ? "Yes" : String(v ?? "").trim());
  function answers(spec, d) {
    return spec.sections.filter((s) => Q.sectionOn(s, d)).map((s) => {
      const one = (row) => s.fields.filter((f) => f.t !== "h" && Q.fieldOn(f, d, row) && shown((row || {})[f.k])).map((f) => [f.l, shown(row[f.k])]);
      return s.rep ? { title: s.title, reps: (Array.isArray(d[s.id]) ? d[s.id] : []).map(one) } : { title: s.title, pairs: one(d[s.id] || {}) };
    });
  }
  // Top of an opened form, same as Intake forms (admin/intake.js topCard): Documents = files the client uploaded, by name;
  // Info filled = every answer given; Missing = required documents and answers still to come. Keep the two screens in step.
  let topTab = "docs";
  const missText = (r, miss) => `Hi ${String(r.name || "").split(/\s+/)[0] || ""}, we still need the following from you:\n${miss.map((x) => "• " + x.replace(/^Document: /, "")).join("\n")}\n\nPlease add it using your secure link (no sign-up needed): ${r.link}`;
  function topCard(r, spec, docs, A, miss, sec) {
    const known = new Set(spec.docs.map((x) => x.k));
    const groups = spec.docs.map((x) => [x.l, docs.filter((y) => y.doc_key === x.k)]).concat([["Other files", docs.filter((y) => !known.has(y.doc_key))]]).filter(([, f]) => f.length);
    const docsHtml = groups.length ? groups.map(([l, f]) => `<div class="qk-doc"><div style="min-width:0;overflow-wrap:anywhere"><b>${esc(l)}</b>${f.map((y) => `<div style="margin-top:4px">${esc(y.name)} <span class="qk-sum">· ${kb(y.size)} · ${when(y.uploaded)}</span> <button class="dl" type="button" data-view="${y.id}" data-name="${esc(y.name)}" aria-label="View ${esc(y.name)}">View</button> <button class="dl" type="button" data-get="${y.id}" data-name="${esc(y.name)}" aria-label="Download ${esc(y.name)}">Download</button></div>`).join("")}</div></div>`).join("")
      : `<span class="qk-sum">${/uploaded document\(s\) destroyed/.test(r.admin_note || "") ? "Uploaded documents were permanently deleted (see the private notes below)." : spec.docs.length ? "Nothing uploaded yet." : "This form doesn't ask for documents."}</span>`;
    const F = A.map((x) => (x.reps ? { ...x, reps: x.reps.filter((q) => q.length) } : x)).filter((x) => (x.reps || x.pairs).length);
    const filled = F.reduce((n, x) => n + (x.reps ? x.reps.reduce((m, q) => m + q.length, 0) : x.pairs.length), 0);
    const infoHtml = F.length ? `<div class="qk-inf">${F.map(sec).join("")}</div>` : `<span class="qk-sum">Nothing filled in yet.</span>`;
    // "Document: name", "Section: question" or "Section #2: question"
    const mDocs = miss.filter((x) => x.startsWith("Document: ")).map((x) => x.slice(10)), by = new Map();
    miss.filter((x) => !x.startsWith("Document: ")).forEach((x) => {
      const t = spec.sections.map((q) => q.title).filter((q) => x.startsWith(q)).sort((a, b) => b.length - a.length)[0] || "";
      const m = x.slice(t.length).match(/^( #\d+)?: ([\s\S]*)$/), k = t + ((m && m[1]) || "");
      by.set(k, (by.get(k) || []).concat(m ? m[2] : x));
    });
    const mInfo = miss.length - mDocs.length;
    const missHtml = `<div class="qk-mis"><section><h4>Missing documents (${mDocs.length})</h4>${mDocs.length ? `<ul>${mDocs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<span class="qk-sum">${spec.docs.length ? "Every required document is in." : "This form doesn't ask for documents."}</span>`}</section>
      <section><h4>Missing info (${mInfo})</h4>${mInfo ? [...by].map(([t, L]) => `${t ? `<b>${esc(t)}</b>` : ""}<ul>${L.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("") : `<span class="qk-sum">Every required answer is filled in.</span>`}</section></div>
      ${!miss.length ? "" : r.state === "open" ? `<div class="qk-acts" style="margin-top:12px"><a class="qk-btn" href="https://wa.me/${waNum(r.phone)}?text=${encodeURIComponent(missText(r, miss))}" target="_blank" rel="noopener">WhatsApp this list</a><button class="qk-btn g" type="button" data-cp="${esc(missText(r, miss))}">Copy as message</button></div>`
        : `<p class="qk-sum" style="margin:12px 0 0">The client can't add these until you press “Let client edit / add more” below.</p>`}`;
    const T = [["docs", "Documents", docs.length, docsHtml], ["info", "Info filled", filled, infoHtml], ["miss", "Missing", miss.length, missHtml]];
    return `<div class="wpa-card" id="qkTop"><div class="qk-top"><h3 style="margin:0">${esc(r.name)}</h3><button class="dl" type="button" id="qkToForm">Go to the form ↓</button></div>
      <div class="qk-tabs" role="tablist" aria-label="What the client sent">${T.map(([k, l, n]) => `<button type="button" role="tab" id="qkT_${k}" data-top="${k}" aria-controls="qkP_${k}" aria-selected="${topTab === k}"${topTab === k ? "" : ' tabindex="-1"'}>${l} <span class="qk-tn${k === "miss" && n ? " warn" : ""}">${n}</span></button>`).join("")}</div>
      ${T.map(([k, , , h]) => `<div role="tabpanel" id="qkP_${k}" aria-labelledby="qkT_${k}"${topTab === k ? "" : " hidden"}>${h}</div>`).join("")}</div>`;
  }
  function wireTop() {
    const B = [...body.querySelectorAll("[data-top]")], show = (k) => { topTab = k;
      B.forEach((b) => { const on = b.dataset.top === k; b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; $("#qkP_" + b.dataset.top).hidden = !on; }); };
    B.forEach((b, i) => { b.onclick = () => show(b.dataset.top);
      b.onkeydown = (e) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (d) { const n = B[(i + d + B.length) % B.length]; show(n.dataset.top); n.focus(); } }; });
    $("#qkToForm").onclick = () => $("#qkForm").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function drawItem() {
    const { row: r, spec, data: d, docs, missing: miss } = S.item, A = answers(spec, d);
    if (window.WPRecent) window.WPRecent.client("quick", r.id, r.name, r.title || "Temporary form");
    const dl = (p) => p.length ? `<dl class="qk-dl">${p.map(([l, v]) => `<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : `<p class="qk-sum" style="margin:0">Not answered yet</p>`;
    const sec = (s) => `<div class="qk-sec"><h4>${esc(s.title)}</h4>${s.reps ? (s.reps.length ? s.reps.map((p, i) => `<div class="qk-rep"><b>${i + 1}.</b>${dl(p)}</div>`).join("") : `<p class="qk-sum" style="margin:0">None added</p>`) : dl(s.pairs)}</div>`;
    const stTxt = r.state === "submitted" ? `Submitted ${when(r.resubmitted || r.submitted)}${r.resubmitted ? " (updated)" : ""}` : r.state === "expired" ? `Expired ${when(r.expires)}` : r.state === "closed" ? "Link turned off" : `${r.submitted ? "Client is making changes" : "Not submitted yet"} · link works until ${dayOf(r.expires)}`;
    body.innerHTML = `<div class="qk-wrap">
      <div><button class="dl" type="button" id="qkBack">← All temporary forms</button></div>
      ${topCard(r, spec, docs, A, miss, sec)}
      <div class="wpa-card" id="qkForm"><div class="qk-top"><div><h3 style="margin:0">${esc(r.name)}</h3>
          <div class="qk-sum">${esc(spec.title)}</div>
          <div class="qk-sum" style="margin-top:4px">${[r.phone && `📞 ${esc(r.phone)}`, r.email && `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>`].filter(Boolean).join(" · ")}${r.note ? `<br>Note: ${esc(r.note)}` : ""}</div>
          <div style="margin-top:6px"><span class="qk-bd ${r.state === "submitted" ? "sub" : r.state === "open" ? "" : "warn"}">${esc(stTxt)}</span> <span class="qk-sum">· ${r.progress || 0}% complete · ${docs.length} file${docs.length === 1 ? "" : "s"} · opened ${r.opens || 0}×${r.notified ? " · emailed to info@ ✓" : ""}</span></div></div>
        <div class="qk-acts">${docs.length || r.submitted ? `<button class="qk-btn" type="button" id="qkZip">Download all (ZIP)</button>` : ""}<button class="qk-btn g" type="button" id="qkPrint">Print answers</button></div></div>
        <div class="qk-url" style="margin-top:12px"><input readonly value="${esc(r.link)}" aria-label="Client link"><button class="qk-btn g" type="button" data-cp="${esc(r.link)}">Copy link</button>
          <a class="qk-btn g" href="${esc(waUrl(r, r.link, spec.title))}" target="_blank" rel="noopener">WhatsApp</a><button class="qk-btn g" type="button" id="qkMail">${r.emailed ? "Email again" : "Email link"}</button></div>
        ${r.message ? `<p class="qk-sum" style="margin:8px 0 0">Message to client: ${esc(r.message)}</p>` : ""}
      </div>
      <div class="wpa-card"><h3>Status and notes</h3>
        <div class="qk-grid" style="grid-template-columns:200px 1fr auto;align-items:end">
          <label class="qk-l">Status<select class="qk-in" id="qkSt">${STATUS.map(([v, l]) => `<option value="${v}"${(r.admin_status || "new") === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
          <label class="qk-l">Private notes<textarea class="qk-in" id="qkNt" rows="2">${esc(r.admin_note || "")}</textarea></label>
          <button class="qk-btn" type="button" id="qkSave">Save</button></div>
        <div class="qk-acts" style="margin-top:12px">
          ${r.state === "open" ? "" : `<button class="qk-btn g" type="button" id="qkUnlock" title="The client can change answers and add documents with the same link">Let client edit / add more</button>`}
          <button class="qk-btn g" type="button" id="qkExt">Extend link</button>
          ${r.state === "submitted" ? `<button class="qk-btn g" type="button" id="qkUnseen">Mark as new</button>` : ""}
          ${r.state !== "closed" ? `<button class="qk-btn g" type="button" id="qkClose">Turn off link</button>` : ""}
          ${docs.length ? `<button class="qk-btn red" type="button" id="qkDestroy" title="Deletes every uploaded file and keeps the answers">Destroy documents</button>` : ""}
          <button class="qk-btn red" type="button" id="qkDel">Delete form</button></div>
        <div class="qk-err" id="qkIErr"></div></div>
      <div class="wpa-card" id="qkDrive"><h3>Send to Google Drive</h3><span class="qk-sum">Checking Google Drive…</span></div>
      ${spec.docs.length ? `<div class="qk-sec"><h4>Documents</h4>${spec.docs.map((x) => { const f = docs.filter((y) => y.doc_key === x.k);
          return `<div class="qk-doc"><div style="min-width:0;overflow-wrap:anywhere"><b>${esc(x.l)}</b>${!f.length ? ` <span class="qk-bd${Q.when(x.if, d) ? " warn" : ""}">${Q.when(x.if, d) ? "Missing" : "Not needed (per answers)"}</span>` : ""}
            ${f.map((y) => `<div style="margin-top:4px">${esc(y.name)} <span class="qk-sum">· ${kb(y.size)} · ${when(y.uploaded)}</span> <button class="dl" type="button" data-view="${y.id}" data-name="${esc(y.name)}">View</button> <button class="dl" type="button" data-get="${y.id}" data-name="${esc(y.name)}">Download</button></div>`).join("")}</div></div>`; }).join("")}</div>` : ""}
      ${A.map(sec).join("")}
      ${r.consent_at ? `<p class="qk-sum">Consent given ${when(r.consent_at)}: ${esc(r.consent_text || "")}</p>` : ""}
    </div>`;
    const err = (m) => { $("#qkIErr").textContent = m; };
    const again = async () => { try { S.item = await call("item?id=" + encodeURIComponent(r.id)); drawItem(); } catch (e) { err(e.message); } };
    const act = (id, fn) => { const b = $(id); if (b) b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { err(e.message); } b.disabled = false; }; };
    $("#qkBack").onclick = back; wireTop();
    body.querySelectorAll("[data-cp]").forEach((b) => b.onclick = () => copy(b.dataset.cp, b));
    body.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => getFile(b.dataset.view, b.dataset.name, true).catch((e) => err(e.message)));
    body.querySelectorAll("[data-get]").forEach((b) => b.onclick = () => getFile(b.dataset.get, b.dataset.name, false).catch((e) => err(e.message)));
    act("#qkSave", async () => { await post("status", { id: r.id, status: $("#qkSt").value, note: $("#qkNt").value }); const b = $("#qkSave"); b.textContent = "Saved ✓"; setTimeout(() => { if ($("#qkSave")) $("#qkSave").textContent = "Save"; }, 1500); });
    act("#qkMail", async () => { const email = r.email || prompt("Client's email:", ""); if (!email) return; const j = await post("email", { id: r.id, email }); if (!j.ok) throw new Error(j.error || "Couldn't send."); alert("Emailed ✓"); await again(); });
    act("#qkUnlock", async () => {
      const msg = prompt("Optional message for the client (what to fix or add). Leave empty for none:", ""); if (msg === null) return;
      const send = r.email ? confirm(`Email the link to ${r.email} too?`) : false;
      const j = await post("unlock", { id: r.id, message: msg, send, days: 14 });
      alert(`The client can edit again with the same link until ${dayOf(j.expires)}.${send ? (j.emailed ? " Emailed ✓" : " The email couldn't be sent; copy the link instead.") : " Send them the link."}`); await again();
    });
    act("#qkExt", async () => { const d = prompt("Keep the link working for how many more days?", "14"); if (!d) return; await post("extend", { id: r.id, days: d }); await again(); });
    act("#qkUnseen", async () => { await post("unseen", { id: r.id }); badge(); back(); });
    act("#qkClose", async () => { if (!confirm("Turn off this link? The client can't open it any more. You can turn it back on with Extend link.")) return; await post("close", { id: r.id }); await again(); });
    act("#qkDestroy", async () => { if (!confirm(`Permanently delete all ${docs.length} uploaded file(s)? The answers are kept. This can't be undone.`)) return; const j = await post("destroy-docs", { id: r.id }); alert(`${j.files} file(s) destroyed.`); await again(); });
    act("#qkDel", async () => { if (!confirm(`Delete ${r.name}'s temporary form, all answers and ${docs.length} file(s)? The link stops working. This can't be undone.`)) return; await post("delete", { id: r.id }); back(); });
    act("#qkZip", async () => { const b = $("#qkZip"); b.textContent = "Building ZIP…"; try { await getZip(r.id); } finally { b.textContent = "Download all (ZIP)"; } });
    $("#qkPrint").onclick = () => printView(r, spec, A, docs);
    if ($("#qkDrive")) driveCard($("#qkDrive"), r, docs);
  }

  /* ---------- Send to Google Drive: into the client's existing folder (paste the link copied from their intake form) ---------- */
  let DRV = null;
  async function driveCard(el, r, docs) {
    const head = `<h3>Send to Google Drive</h3>`;
    try { if (!DRV) { const x = await fetch("/api/gdrive/status", { headers: { "x-admin-key": KEY } }); DRV = await x.json(); if (!DRV.ok) throw new Error(DRV.error || "Google Drive check failed"); } }
    catch (e) { DRV = null; el.innerHTML = head + `<span class="qk-sum">${esc(e.message)}</span>`; return; }
    if (!DRV.ready || !DRV.connected) { el.innerHTML = head + `<span class="qk-sum">${window.WP_PORTAL ? "Your firm's Google Drive isn't connected yet. Connect it under Account, then come back." : "Google Drive isn't connected yet. Connect it from any intake form (Intake forms → open a form → Send to Google Drive), then come back."}</span>`; return; }
    let sug = [];
    try { sug = (await call("drive-suggest?id=" + encodeURIComponent(r.id))).rows || []; } catch (e) {}
    const last = r.drive_link ? `<p class="qk-sum" style="margin:0 0 8px">Last sent ${when(r.drive_at)} · <a href="${esc(r.drive_link)}" target="_blank" rel="noopener">Open in Drive ↗</a>${r.drive_parent ? ` (inside <a href="${esc(r.drive_parent)}" target="_blank" rel="noopener">this folder</a>)` : ""}</p>` : "";
    el.innerHTML = head + `<p class="qk-sum" style="margin:0 0 8px">Copies the answers summary PDF and ${docs.length} document${docs.length === 1 ? "" : "s"} into a new “Temporary form” folder <b>inside the folder you paste</b>, e.g. the folder this client's intake form was sent to (copy its link on the intake form).</p>${last}
      ${sug.length ? `<div class="qk-sum" style="margin:0 0 6px">This client's intake folders:</div><div class="qk-acts" style="margin-bottom:8px">${sug.map((x) => `<button class="qk-btn g" type="button" data-sug="${esc(x.drive_link)}" title="${esc(x.drive_link)}">📁 ${esc(x.form_key || "Intake")} · ${when(x.drive_at)}</button>`).join("")}</div>` : ""}
      <div class="qk-url"><input class="qk-in" id="qkDrvIn" placeholder="Paste the Google Drive folder link" value="${esc(r.drive_parent || "")}" aria-label="Google Drive folder link"><button class="qk-btn" type="button" id="qkDrvGo"${r.docs_destroyed_at ? " disabled" : ""}>Send to this folder</button></div>
      <div id="qkDrvOut" class="qk-sum" style="margin-top:8px"></div>`;
    const inp = el.querySelector("#qkDrvIn"), out = el.querySelector("#qkDrvOut");
    el.querySelectorAll("[data-sug]").forEach((b) => b.onclick = () => { inp.value = b.dataset.sug; inp.focus(); });
    el.querySelector("#qkDrvGo").onclick = async (e) => {
      const b = e.target, link = inp.value.trim();
      if (!link) { out.innerHTML = `<span style="color:#b42318">Paste the folder link first.</span>`; return; }
      b.disabled = true; const fails = [];
      try {
        b.textContent = "Checking the folder…";
        const st = await post("drive-start", { id: r.id, folder: link });
        if (!st.ok) throw new Error(st.error || "Couldn't start.");
        for (let i = 0; i < st.docs.length; i++) {
          const d = st.docs[i]; b.textContent = `Copying ${i + 1} of ${st.docs.length}…`;
          let j = await post("drive-doc", { id: r.id, doc: d.doc, folder: st.folder, name: d.name }).catch((x) => ({ ok: false, error: x.message }));
          if (!j.ok) j = await post("drive-doc", { id: r.id, doc: d.doc, folder: st.folder, name: d.name }).catch((x) => ({ ok: false, error: x.message }));
          if (!j.ok) fails.push(d.name + ": " + (j.error || "failed"));
        }
        const done = await post("drive-done", { id: r.id, folder: st.folder, parent: st.parent });
        if (!done.ok) throw new Error(done.error || "Couldn't finish.");
        r.drive_link = done.link; r.drive_at = new Date().toISOString(); r.drive_parent = done.parentLink || link;
        out.innerHTML = `<div style="border:1px solid var(--accent);border-radius:12px;padding:10px 12px;color:var(--fg)"><b>${fails.length ? "Sent, with problems" : "Sent ✓"}</b> · summary + ${st.docs.length - fails.length} of ${st.docs.length} documents · <a href="${esc(done.link)}" target="_blank" rel="noopener">Open in Drive ↗</a>
          ${fails.length ? `<ul style="color:#b42318;margin:6px 0 0">${fails.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}</div>`;
      } catch (x) { out.innerHTML = `<span style="color:#b42318">${esc(x.message)}</span>`; if (/connect/i.test(x.message)) DRV = null; }
      b.textContent = "Send to this folder"; b.disabled = false;
    };
  }
  async function getFile(id, name, view) {
    const w = view ? window.open("", "_blank") : null;
    const r = await fetch(`/api/quick/admin/doc?id=${encodeURIComponent(id)}${view ? "&view=1" : ""}`, { headers: { "x-admin-key": KEY } });
    if (!r.ok) { if (w) w.close(); let j = {}; try { j = await r.json(); } catch (e) {} throw new Error(j.error || "Couldn't open the file."); }
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location.href = url; else { const a = document.createElement("a"); a.href = url; a.download = name || "document"; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
  async function getZip(id) {
    const r = await fetch(`/api/quick/admin/zip?id=${encodeURIComponent(id)}`, { headers: { "x-admin-key": KEY } });
    if (!r.ok) { let j = {}; try { j = await r.json(); } catch (e) {} throw new Error(j.error || "Couldn't build the ZIP."); }
    const name = ((r.headers.get("content-disposition") || "").match(/filename="([^"]+)"/) || [])[1] || "temporary-form.zip";
    const url = URL.createObjectURL(await r.blob()), a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
  function printView(r, spec, A, docs) {
    const w = window.open("", "_blank"); if (!w) return alert("Allow pop-ups to print.");
    const tbl = (p) => `<table>${p.map(([l, v]) => `<tr><th>${esc(l)}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.name)} – ${esc(spec.title)}</title><style>
      body{font:13px/1.45 system-ui,sans-serif;color:#111;margin:28px}h1{font-size:20px;margin:0}h2{font-size:14px;margin:18px 0 6px;padding-bottom:3px;border-bottom:2px solid #24514b;color:#24514b;text-transform:uppercase;letter-spacing:.04em}
      table{width:100%;border-collapse:collapse;margin-bottom:6px}th,td{text-align:left;vertical-align:top;padding:4px 6px;border-bottom:1px solid #ddd}th{width:45%;font-weight:500;color:#555}td{white-space:pre-wrap}
      .n{font-weight:700;margin-top:8px}.m{color:#555}@media print{body{margin:12mm}h2{break-after:avoid}tr{break-inside:avoid}}</style></head><body>
      <h1>${esc(r.name)}</h1><div class="m">${esc(spec.title)} · ${r.submitted ? "Submitted " + esc(when(r.resubmitted || r.submitted)) : "Not submitted yet"}${r.phone ? " · " + esc(r.phone) : ""}${r.email ? " · " + esc(r.email) : ""}</div>
      ${A.map((s) => `<h2>${esc(s.title)}</h2>${s.reps ? (s.reps.length ? s.reps.map((p, i) => `<div class="n">${i + 1}.</div>${tbl(p)}`).join("") : "<p>None</p>") : tbl(s.pairs)}`).join("")}
      ${spec.docs.length ? `<h2>Documents</h2>${tbl(spec.docs.map((d) => [d.l, docs.filter((x) => x.doc_key === d.k).map((x) => x.name).join("\n") || "Not uploaded"]))}` : ""}
      <p class="m">Confidential client information. WorkerPool.</p><script>onload=()=>print()<\/script></body></html>`);
    w.document.close();
  }
  async function back() { S.open = null; S.item = null; body.innerHTML = `<div class="wpa-empty">Loading…</div>`; try { S.list = await call("list"); } catch (e) {} draw(); badge(); }
  function leave() { S.open = null; S.item = null; }
  function focus(id) { S.open = id; S.item = null; }   // /admin/#quick=<id> (from Telegram) opens this form
  window.WPQuick = { load, badge, leave, focus };
})();
try { const k = sessionStorage.getItem("wp_admin"); if (k) window.WPQuick.badge(k); } catch (e) {}
