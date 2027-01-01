/* Admin → Intake forms. Pick an application type (Temporary / Permanent, then Outside / Inside Canada),
   copy its client link (or make a personal link for one client), and open every form clients fill:
   answers, missing items and uploaded documents. Loaded by admin/index.html. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const STATUS = [["new", "New"], ["reviewing", "Reviewing"], ["need-info", "Waiting for client"], ["in-progress", "Preparing application"], ["done", "Done"]];
  const stLabel = (k) => (STATUS.find((s) => s[0] === k) || [0, k])[1];
  let C = null, KEY = "", body = null, S = { pick: "trv-out", filter: "new", q: "", open: null, item: null, list: null, made: null, busy: false, retOpen: false, retMade: null };

  const css = `
.ik-wrap{display:flex;flex-direction:column;gap:16px}
.ik-cats{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media (max-width:820px){.ik-cats{grid-template-columns:1fr}}
.ik-cat h3{display:flex;align-items:center;gap:8px}
.ik-grp{display:flex;flex-direction:column;gap:6px}
.ik-grp>small{font-size:.7rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:600;margin-top:4px}
.ik-forms{display:flex;flex-wrap:wrap;gap:6px}
.ik-f{font:inherit;font-size:.84rem;font-weight:600;text-align:left;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:10px;padding:7px 11px;cursor:pointer;display:inline-flex;gap:6px;align-items:center}
.ik-f.soon{color:var(--muted);font-weight:500}
.ik-f.soon::after{content:"Soon";font-size:.62rem;letter-spacing:.06em;text-transform:uppercase;border:1px solid var(--line);border-radius:999px;padding:0 6px}
.ik-f.ready::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--accent)}
.ik-f[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent)}
.ik-link{border:2px solid var(--accent);background:var(--accent-soft);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px;animation:ikGlow 1.4s ease-out 1}
@keyframes ikGlow{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 55%,transparent)}100%{box-shadow:0 0 0 14px transparent}}
@media (prefers-reduced-motion:reduce){.ik-link{animation:none}}
.ik-link h3{margin:0}
.ik-url{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ik-url input{flex:1;min-width:220px;font:inherit;font-size:.92rem;font-weight:600;padding:10px 12px;border:1px solid var(--accent);border-radius:10px;background:var(--surface);color:var(--fg)}
.ik-btn{font:inherit;font-weight:600;font-size:.85rem;padding:9px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.ik-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.ik-btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.ik-btn:disabled{opacity:.55;cursor:not-allowed}
.ik-asmrow{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:16px;align-items:start}
@media (max-width:900px){.ik-asmrow{grid-template-columns:1fr}}
.ik-inv{display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:8px;align-items:end}
@media (max-width:760px){.ik-inv{grid-template-columns:1fr}}
.ik-inv label{display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)}
.ik-in{font:inherit;font-size:.88rem;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%}
.ik-note{font-size:.8rem;color:var(--muted)}
.ik-row{cursor:pointer}
.ik-row:hover td{background:var(--accent-soft)}
.ik-row.new td{background:color-mix(in srgb,var(--accent) 12%,transparent);font-weight:600}
.ik-row.new td:first-child{box-shadow:inset 4px 0 0 var(--accent)}
.ik-badge{display:inline-block;font-size:.68rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:2px 8px;border-radius:999px;border:1px solid var(--line);color:var(--muted);white-space:nowrap}
.ik-badge.new{background:var(--accent);color:var(--surface);border-color:var(--accent)}
.ik-badge.sub{background:var(--accent-soft);color:var(--fg);border-color:transparent}
.ik-badge.edit{background:#f6ebdc;color:#7a4a17;border-color:transparent}
.ik-meter{width:80px;height:7px;border-radius:4px;background:var(--line);overflow:hidden;display:inline-block;vertical-align:middle;margin-right:6px}
.ik-meter i{display:block;height:100%;background:var(--accent)}
.ik-top{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}
.ik-acts{display:flex;gap:8px;flex-wrap:wrap}
.ik-sec{border:1px solid var(--line);border-radius:12px;padding:14px 16px;background:var(--surface)}
.ik-sec h4{margin:0 0 10px;font-family:var(--display);font-size:.98rem}
.ik-dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:5px 16px;margin:0;font-size:.86rem}
.ik-dl dt{color:var(--muted)}.ik-dl dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
@media (max-width:620px){.ik-dl{grid-template-columns:1fr}.ik-dl dd{margin-bottom:6px}}
.ik-rep{border-top:1px dashed var(--line);padding-top:8px;margin-top:8px}
.ik-rep:first-of-type{border-top:0;margin-top:0;padding-top:0}
.ik-doc{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:7px 0;border-bottom:1px solid var(--line);font-size:.86rem;flex-wrap:wrap}
.ik-doc:last-child{border-bottom:0}
.ik-shared .ik-top{align-items:center}
.ik-shl{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(360px,100%),1fr));gap:0 24px;margin-top:6px}
.ik-shg{border-top:1px solid var(--line);padding:9px 0;min-width:0;font-size:.88rem}
.ik-shf{display:flex;gap:6px;align-items:center;margin-top:4px}
.ik-shn{font:inherit;flex:1;min-width:0;text-align:left;background:none;border:0;padding:2px 0;color:var(--accent);cursor:pointer;overflow-wrap:anywhere}
.ik-shn:hover{text-decoration:underline}.ik-shn small{display:block;color:var(--muted);font-size:.76rem}
.ik-shf .dl{flex:none;padding:6px 10px}
#ikForm,#ikLive{scroll-margin-top:80px}
.ik-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:6px 0 10px}
.ik-tabs button{font:inherit;font-size:.92rem;font-weight:600;background:none;border:0;border-bottom:3px solid transparent;color:var(--muted);padding:10px 12px;cursor:pointer;display:inline-flex;gap:6px;align-items:center;margin-bottom:-1px}
.ik-tabs button[aria-selected="true"]{color:var(--fg);border-bottom-color:var(--accent)}
.ik-tn{font-size:.74rem;font-weight:700;border-radius:999px;padding:1px 8px;background:var(--accent-soft);color:var(--fg)}.ik-tn.warn{background:#f6ebdc;color:#7a4a17}
@media (max-width:620px){.ik-tabs{gap:0}.ik-tabs button{flex:1 1 auto;justify-content:center;padding:10px 2px;font-size:.84rem;gap:4px;white-space:nowrap}.ik-tn{padding:1px 6px;font-size:.7rem}}
.ik-inf{display:flex;flex-direction:column;gap:10px}
.ik-mis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:16px 28px;font-size:.88rem}
.ik-mis h4{margin:0 0 6px;font-size:.96rem}.ik-mis ul{margin:4px 0 10px;padding-left:20px}.ik-mis li{margin:3px 0;overflow-wrap:anywhere}.ik-mis summary{cursor:pointer;color:var(--muted);margin-top:6px}
@media (prefers-color-scheme:dark){.ik-tn.warn{background:#33281b;color:#e3b27c}}
.ik-dlg{border:1px solid var(--line);border-radius:16px;padding:20px;width:min(420px,calc(100vw - 32px));box-sizing:border-box;background:var(--surface);color:var(--fg);font-size:.92rem}.ik-dlg::backdrop{background:rgba(0,0,0,.45)}
.ik-dlg form{display:flex;flex-direction:column;gap:12px}.ik-dlg h3,.ik-dlg p{margin:0;overflow-wrap:anywhere}.ik-dlg label{display:flex;flex-direction:column;gap:6px;font-weight:600}.ik-dlg input{font-size:16px}.ik-dlg button:disabled{opacity:.45;cursor:not-allowed}
.ik-rm{color:#b42318!important}@media (prefers-color-scheme:dark){.ik-rm{color:#ff8b7e!important}}
.ik-doc .n{min-width:0;overflow-wrap:anywhere}
.ik-miss{background:#f6ebdc;color:#5a3a12;border-radius:12px;padding:12px 14px;font-size:.86rem}
.ik-miss ul{margin:6px 0 0;padding-left:18px;max-height:200px;overflow:auto}
.ik-badge.live{background:#2f8a55;color:#fff;border-color:#2f8a55}
.ik-badge.away{background:#f6ebdc;color:#7a4a17;border-color:transparent}
.ik-badge.live::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:#fff;margin-right:5px;vertical-align:middle;animation:ikPulse 1.6s infinite}
@keyframes ikPulse{50%{opacity:.25}}
@media (prefers-reduced-motion:reduce){.ik-badge.live::before{animation:none}}
.ik-pres{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:.86rem}
.ik-thr{display:flex;flex-direction:column;gap:6px;max-height:320px;overflow-y:auto;padding:10px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
.ik-thr:empty{display:none}
.ik-m{max-width:80%;padding:7px 11px 5px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.88rem}
.ik-m.a{align-self:flex-end;background:var(--accent);color:var(--surface);border-bottom-right-radius:4px}
.ik-m.c{align-self:flex-start;background:var(--surface);border:1px solid var(--line);border-bottom-left-radius:4px}
.ik-m small{display:block;font-size:.7rem;opacity:.8;margin-top:3px}
.ik-m.a small{text-align:right}
.ik-m .rd{font-weight:700}
@media (prefers-color-scheme:dark){.ik-miss{background:#33281b;color:#f0d8b8}.ik-badge.edit{background:#33281b;color:#e3b27c}}
`;
  function addCss() { if (document.getElementById("ikCss")) return; const s = document.createElement("style"); s.id = "ikCss"; s.textContent = css; document.head.appendChild(s); }

  async function call(path, opts = {}) {
    const r = await fetch("/api/intake/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, "Content-Type": "application/json", ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }
  const post = (path, b) => call(path, { method: "POST", body: JSON.stringify(b) });
  let SB = null;
  async function cfg() { if (!C) C = await import("/assets/intake-config.js?v=21"); if (!SB) SB = await import("/assets/intake-sendback.js?v=10");
    if (window.WPIntakeCopy) window.WPIntakeCopy.init({ C, post, copy, openItem, rcics: async () => RC || (RC = (await call("rcics")).rows) }); return C; }
  const site = () => location.origin;
  // &r=<RCIC id>: forms started from the link send the client's emails in that RCIC's name (functions/_rcic.js)
  const genLink = (k) => { const r = lastRcic(); return `${site()}/intake/?f=${encodeURIComponent(k)}${r ? "&r=" + encodeURIComponent(r) : ""}`; };
  // Live status (functions/_intake_live.js): Editing = working on the form in the last 5 min, Away = 5–30 min, Filling = longer
  const presenceOf = (r) => { if (r.status === "submitted") return "submitted"; const t = Date.parse(r.active_at || ""); if (!t) return "filling"; const a = Date.now() - t; return a < 300000 ? "editing" : a < 1800000 ? "away" : "filling"; };
  const ago = (t) => { if (!t) return "hasn't opened it since this was added"; const s = Math.max(0, (Date.now() - Date.parse(t)) / 1000);
    return "last active " + (s < 60 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : when(t)); };
  const presBadge = (p, t) => p === "editing" ? `<span class="ik-badge live" title="${esc(ago(t))}">Editing</span>` : p === "away" ? `<span class="ik-badge away" title="${esc(ago(t))}">Away</span>` : p === "filling" ? `<span class="ik-badge" title="${esc(ago(t))}">Filling</span>` : "";
  // How many times the client opened the form or its link, the first time and the latest (functions/_intake_live.js countOpen)
  const opensTxt = (r) => r.opens ? `${r.opens_est ? "At least " : ""}${r.opens}×` : "Not opened yet";
  const EST = "This form was started before openings were counted, so earlier ones may be missing. Every opening from now on is counted.";
  const opensCell = (r) => r.opens ? `<b${r.opens_est ? ` title="${EST}"` : ""}>${opensTxt(r)}</b><br><span class="ik-note" style="white-space:nowrap">First: ${when(r.first_open)}<br>Last: ${when(r.last_open || r.first_open)}</span>` : `<span class="ik-note">Not opened yet</span>`;
  const opensLine = (r) => r.opens ? `Opened by the client: ${opensTxt(r)} · first ${when(r.first_open)} · last ${when(r.last_open || r.first_open)}` : "Not opened by the client yet";
  const formName = (k) => (C.FORMS[k] && C.FORMS[k].name) || ((C.catalogEntry(k) || {}).form || {}).name || k;

  /* ---------- badge on the tab ---------- */
  let bIv = null;
  async function badge(key) {
    if (key) KEY = key;
    const t = document.getElementById("inTab"); if (!t || !KEY) return;
    try { const j = await call("count"); t.textContent = j.unseen ? `Intake forms (${j.unseen} new)` : "Intake forms"; t.style.fontWeight = j.unseen ? "700" : ""; } catch (e) {}
    if (!bIv) { bIv = setInterval(() => { if (!document.hidden) badge(); }, 60000); setTimeout(() => cfg().catch(() => {}), 1500); }   // and the form settings are ready before the tab is opened
  }

  /* ---------- main view ---------- */
  async function load(key, el) {
    KEY = key; body = el; addCss();
    if (S.busy) return;
    if (S.sent && !S.open && body.querySelector("#ikSent")) return;   // reading a sent form: the minute refresh leaves it alone
    const ask = S.open ? null : call("list"); if (ask) ask.catch(() => {});   // asked for while the form settings load
    await cfg(); if (S.busy) return;
    if (ask && S.list && !S.open && !S.sent && !body.querySelector("#ikLinkWrap")) draw();   // coming back: the last list at once, then the fresh one
    if (S.open) { if (!S.item) await openItem(S.open); else if (!body.querySelector("#ikBack")) drawItem(); return; }   // keep the open form steady during the minute refresh
    try { S.list = await (ask || call("list")); } catch (e) { body.innerHTML = `<div class="wpa-empty">Couldn't load intake forms: ${esc(e.message)}</div>`; return; }
    if (S.sent) openSent(S.sent); else if (body.querySelector("#ikLinkWrap")) drawList(); else draw();
    badge();
  }
  function catalogHtml() {
    return `<div class="ik-cats">${C.CATALOG.map((c) => `<div class="wpa-card ik-cat"><h3>${esc(c.label)}</h3>
      ${c.groups.map((g) => `<div class="ik-grp"><small>${esc(g.label)}</small><div class="ik-forms">
        ${g.forms.map((f) => `<button type="button" class="ik-f ${C.FORMS[f.key] ? "ready" : "soon"}" data-pick="${f.key}" aria-pressed="${S.pick === f.key}">${esc(f.name)}</button>`).join("")}
      </div></div>`).join("")}</div>`).join("")}</div>`;
  }
  // Optional RCIC for a personal link: the client's emails for this form then come from "RCIC | organization · powered by
  // WorkerPool Canada" (functions/_rcic.js). The last one picked is the default (shared with the other tabs).
  const lastRcic = () => { try { return localStorage.getItem("wp_last_rcic") || ""; } catch (e) { return ""; } };
  function rcicOpts() {
    const cur = lastRcic(), L = RC || [];
    return `<option value="">No RCIC: send as WorkerPool</option>` + L.map((x) => `<option value="${esc(x.id)}"${x.id === cur ? " selected" : ""}>${esc(x.name)}${x.firm ? " · " + esc(x.firm) : ""}</option>`).join("");
  }
  async function fillRcic() {
    const sel = body.querySelector("#ikRcic"); if (!sel) return;
    if (!RC) { try { RC = (await call("rcics")).rows; } catch (e) { return; } }
    const v = sel.value; sel.innerHTML = rcicOpts(); if (v) sel.value = v;
    sel.onchange = () => { try { localStorage.setItem("wp_last_rcic", sel.value); } catch (e) {}
      // the general link carries the RCIC too: refresh it and its WhatsApp / preview buttons
      const g = body.querySelector("#ikGen"); if (g && S.pick) { const old = g.value, nu = genLink(S.pick); g.value = nu;
        body.querySelectorAll("#ikLink a").forEach((a) => { if (a.href.includes(encodeURIComponent(old)) || a.href === old) a.href = a.href === old ? nu : a.href.replace(encodeURIComponent(old), encodeURIComponent(nu)); }); } };
  }
  function linkHtml() {
    const k = S.pick, e = C.catalogEntry(k);
    if (!e) return "";
    const where = `${e.cat.label.replace(" applications", "")} · ${e.group.label}`;
    if (!C.FORMS[k]) return `<div class="wpa-card"><h3>${esc(e.form.name)}</h3><p class="ik-note" style="margin:0">${esc(where)}. This intake form isn't built yet. Forms with a green dot are ready to send.</p></div>`;
    const f = C.FORMS[k], made = S.made && S.made.f === k ? S.made : null;
    const invites = ((S.list && S.list.invites) || []).filter((v) => v.form_key === k);
    const wa = (u) => `https://wa.me/?text=${encodeURIComponent(`Please fill your ${f.name} form here: ${u}`)}`;
    return `<div class="ik-link" id="ikLink">
      <div><small class="ik-note">${esc(where)}</small><h3>${esc(f.name)}: client link</h3></div>
      <label class="ik-note" style="display:flex;flex-direction:column;gap:4px;max-width:440px;font-weight:600">Emails to the client come from (RCIC): for this link and personal links below
        <select class="ik-in" id="ikRcic">${rcicOpts()}</select></label>
      <div class="ik-url"><input readonly id="ikGen" value="${esc(genLink(k))}" aria-label="Client link"><button class="ik-btn" type="button" data-copy="ikGen">Copy link</button>
        <a class="ik-btn g" href="${esc(wa(genLink(k)))}" target="_blank" rel="noopener">WhatsApp</a><a class="ik-btn g" href="${esc(genLink(k))}" target="_blank" rel="noopener">Preview ↗</a></div>
      <p class="ik-note" style="margin:0">Send this link to any client. They create an account (or sign in), then fill the form and upload documents. ${f.sections.length} sections and up to ${f.docs.length} document types; questions and the document list adapt to their answers.</p>
      <details open><summary style="cursor:pointer;font-weight:600;font-size:.88rem">Share with one client</summary>
        <p class="ik-note" style="margin:6px 0 0">Type a name and pick the client's email. If they have a recent file, you can copy it into this form. The link shows their name and tells you who opened it.</p>
        <div class="ik-inv" style="margin-top:10px">
          <label>Client name<input class="ik-in" id="ikName" placeholder="Start typing a name" autocomplete="off"></label>
          <label>Client email (optional)<input class="ik-in" id="ikEmail" type="email" placeholder="client@email.com" autocomplete="off"></label>
          <label>Private note (only you see it)<input class="ik-in" id="ikNote" placeholder="e.g. referred by …"></label>
          <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="ik-btn" type="button" id="ikMake">Create link</button><button class="ik-btn g" type="button" id="ikMakeSend" title="Creates the link and emails it to the client">Create &amp; email</button></div>
        </div><div class="ik-note" id="ikInvErr"></div><div id="ikCopyFind"></div>
        ${made ? `<div class="ik-link" style="margin-top:10px"><strong>Personal link for ${esc(made.label || "client")}${made.emailed ? " · emailed ✓" : ""}</strong>
          <div class="ik-url"><input readonly id="ikMade" value="${esc(made.link)}"><button class="ik-btn" type="button" data-copy="ikMade">Copy link</button><a class="ik-btn g" href="${esc(wa(made.link))}" target="_blank" rel="noopener">WhatsApp</a></div></div>` : ""}
        ${invites.length ? `<div class="wpa-tbl" style="margin-top:12px"><table><thead><tr><th>Personal link</th><th>Created</th><th>Opened</th><th>Forms</th><th></th></tr></thead><tbody>
          ${invites.map((v) => `<tr><td><b>${esc(v.label || "(no name)")}</b>${v.email ? `<br><span class="ik-note">${esc(v.email)}</span>` : ""}${v.note ? `<br><span class="ik-note">${esc(v.note)}</span>` : ""}</td><td>${when(v.created)}</td>
            <td>${opensCell(v)}</td><td>${v.started} started · ${v.done} submitted</td>
            <td style="white-space:nowrap"><button class="dl" type="button" data-cp="${esc(site() + "/intake/?i=" + v.code)}">Copy</button> <button class="dl" type="button" data-arch="${esc(v.code)}" title="Stops the link working">Turn off</button></td></tr>`).join("")}
        </tbody></table></div>` : ""}
      </details></div>`;
  }
  // Personal links already shared with a client but not started yet show in Client forms too, as "Link sent" / "Opened" rows.
  function sentRows() {
    return ((S.list && S.list.invites) || []).filter((v) => !v.started).map((v) => ({ sent: true, code: v.code, id: "", status: "sent", form_key: v.form_key,
      name: v.label || "", email: v.email || "", note: v.note || "", opens: v.opens || 0, first_open: v.first_open, last_open: v.last_open, created: v.created, updated: v.created, progress: 0, files: 0 }));
  }
  function allRows() { return ((S.list && S.list.rows) || []).concat(sentRows()); }
  function rows() {
    const R = allRows(), q = S.q.trim().toLowerCase();
    return R.filter((r) => {
      const isNew = (r.status === "submitted" && !r.admin_seen) || !!r.req_new || !!r.replies;
      if (S.filter === "new" && !isNew) return false;
      if (S.filter === "submitted" && r.status !== "submitted") return false;
      if (S.filter === "progress" && r.status === "submitted") return false;
      if (S.filter === "partner" && !r.partner_id) return false;
      if (!q) return true;
      return WPFind(q, [r.name, r.acct_name, r.acct_email, r.acct_phone, r.email, r.phone, formName(r.form_key), r.invite_label, r.sent ? "link sent not started" : stLabel(r.admin_status), r.partner_firm, r.note]);
    });
  }
  function listHtml() {
    const R = allRows();
    const n = { new: R.filter((r) => (r.status === "submitted" && !r.admin_seen) || r.req_new || r.replies).length, submitted: R.filter((r) => r.status === "submitted").length, progress: R.filter((r) => r.status !== "submitted").length, partner: R.filter((r) => r.partner_id).length, all: R.length };
    const L = rows();
    const segs = [["new", `New (${n.new})`], ["submitted", `Submitted (${n.submitted})`], ["progress", `Still filling (${n.progress})`], ["partner", `Partner firms (${n.partner})`], ["all", `All (${n.all})`]];
    return `<div class="wpa-card wide"><div class="ik-top"><h3>Client forms</h3>
      <div class="ik-acts"><div class="wpa-seg">${segs.map(([v, l]) => `<button type="button" data-f="${v}" aria-pressed="${S.filter === v}">${l}</button>`).join("")}</div>
      <input id="ikQ" class="ik-in" type="search" placeholder="Search name, email, phone, form…" value="${esc(S.q)}" style="width:240px"></div></div>
      ${L.length ? `<div class="wpa-tbl"><table><thead><tr><th>Status</th><th>Applicant</th><th>Form</th><th>Account</th><th>Progress</th><th>Files</th><th>Opened by client</th><th>Submitted</th></tr></thead><tbody>
        ${L.map((r) => { if (r.sent) return sentRowHtml(r); const isNew = (r.status === "submitted" && !r.admin_seen) || !!r.req_new || !!r.replies;
          const fresh = r.status === "submitted" && !r.admin_seen;
          const badge = (r.req_new ? `<span class="ik-badge new">New documents</span> ` : "") + (fresh ? `<span class="ik-badge new">${r.resubmitted ? "Updated" : "New"}</span>` : r.status === "submitted" ? `<span class="ik-badge sub">${esc(stLabel(r.admin_status))}</span>` : r.ret_open ? `<span class="ik-badge edit" title="Sections sent back to the client">Sent back</span>` : r.status === "editing" ? `<span class="ik-badge edit">Making changes</span> ${presBadge(presenceOf(r), r.active_at)}` : presBadge(presenceOf(r), r.active_at))
            + (r.replies ? ` <span class="ik-badge new" title="The client answered your message">Reply</span>` : "")
            + (r.partial && r.status === "submitted" ? ` <span class="ik-badge edit" title="${r.missing_n || 0} required items missing">Partial</span>` : "");
          return `<tr class="ik-row${isNew ? " new" : ""}" data-open="${r.id}" tabindex="0"><td>${badge}</td><td>${esc(r.name || "(name not entered)")}${r.partner_id ? `<br><span class="ik-badge sub" title="Sent by a partner firm">Partner: ${esc(r.partner_firm || "firm")}</span>` : ""}${r.invite_label ? `<br><span class="ik-note">Link: ${esc(r.invite_label)}</span>` : ""}</td>
            <td>${esc(formName(r.form_key))}</td><td>${esc(r.acct_name)}<br><span class="ik-note">${esc(r.acct_email || "no email")} · ${esc(r.acct_phone)}</span></td>
            <td><span class="ik-meter"><i style="width:${r.progress || 0}%"></i></span>${r.progress || 0}%</td><td>${r.files}${r.reqs_open ? `<br><span class="ik-badge edit" title="Document request waiting for the client">Requested</span>` : ""}</td><td>${opensCell(r)}</td><td>${r.submitted ? when(r.resubmitted || r.submitted) : `<span class="ik-note">Last saved ${when(r.updated)}</span>`}<br><button class="dl ik-rm" type="button" data-rm="${r.id}">Delete</button></td></tr>`; }).join("")}
      </tbody></table></div>` : `<div class="wpa-empty">${S.filter === "new" ? "No new submissions. Forms clients submit appear here, highlighted, until you open them." : "Nothing here yet."}</div>`}</div>`;
  }
  function sentRowHtml(r) {
    const badge = r.opens ? `<span class="ik-badge away" title="Opened ${r.opens}× · last ${esc(when(r.last_open))}">Opened · not started</span>` : `<span class="ik-badge" title="The client hasn't opened the link yet">Link sent</span>`;
    return `<tr class="ik-row" data-sent="${esc(r.code)}" tabindex="0"><td>${badge}</td><td>${esc(r.name || "(no name)")}${r.note ? `<br><span class="ik-note">${esc(r.note)}</span>` : ""}</td>
      <td>${esc(formName(r.form_key))}</td><td>${r.email ? `<span class="ik-note">${esc(r.email)}</span>` : `<span class="ik-note">No account yet</span>`}</td>
      <td><span class="ik-meter"><i style="width:0%"></i></span>0%</td><td>0</td><td>${opensCell(r)}</td>
      <td><span class="ik-note">Sent ${when(r.created)}</span><br><button class="dl" type="button" data-cp="${esc(site() + "/intake/?i=" + r.code)}">Copy link</button> <button class="dl ik-rm" type="button" data-rmsent="${esc(r.code)}">Delete</button></td></tr>`;
  }
  function draw() {
    body.innerHTML = `<div class="ik-wrap">${catalogHtml()}<div id="ikLinkWrap">${linkHtml()}</div><div id="ikList">${listHtml()}</div></div>`;
    wire(); views();
  }
  function drawList() { const l = body.querySelector("#ikList"); if (l) { l.innerHTML = listHtml(); wire(); views(); } }
  // Client forms on top, the form catalog (new link) one click away (admin/console.js).
  function views() { const R = allRows();
    if (window.WPConsole && window.WPConsole.views) window.WPConsole.views(body.querySelector(".ik-wrap"), "intake", { cases: body.querySelector("#ikList"), make: [body.querySelector(".ik-cats"), body.querySelector("#ikLinkWrap")],
      casesLabel: "Client forms", makeLabel: "New intake link", total: R.length, fresh: ((n) => n ? n + " new" : 0)(R.filter((r) => (r.status === "submitted" && !r.admin_seen) || r.req_new || r.replies).length) }); }
  function wire() {
    body.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => { S.pick = b.dataset.pick; S.made = null;
      body.querySelectorAll("[data-pick]").forEach((x) => x.setAttribute("aria-pressed", x === b)); body.querySelector("#ikLinkWrap").innerHTML = linkHtml(); wire();
      const l = body.querySelector("#ikLink"); if (l) l.scrollIntoView({ behavior: "smooth", block: "nearest" }); });
    body.querySelectorAll("[data-copy]").forEach((b) => b.onclick = () => copy(document.getElementById(b.dataset.copy).value, b));
    body.querySelectorAll("[data-cp]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); copy(b.dataset.cp, b); });
    body.querySelectorAll("[data-arch]").forEach((b) => b.onclick = async () => { if (!confirm("Turn off this personal link? Forms already started stay.")) return; await post("invite-archive", { code: b.dataset.arch }); S.list = await call("list"); body.querySelector("#ikLinkWrap").innerHTML = linkHtml(); wire(); });
    // a client with a recent file: ask whether to copy it before making a blank link (admin/intake-copy.js)
    const findCopy = async () => {
      const box = body.querySelector("#ikCopyFind"), email = body.querySelector("#ikEmail").value.trim().toLowerCase(), name = body.querySelector("#ikName").value.trim(), k = [S.pick, email, name.toLowerCase()].join("|");
      if (!box || !window.WPIntakeCopy || S.copyNo === k) return false;
      let j = { rows: [], others: [], account: null }; if (/^\S+@\S+\.\S+$/.test(email)) try { j = await post("copy-find", { email, name }); } catch (e) {}
      const now = body.querySelector("#ikEmail"); if (!now || now.value.trim().toLowerCase() !== email) return false;   // changed while looking
      const rows = j.rows;
      const rs = body.querySelector("#ikRcic");
      window.WPIntakeCopy.offer(box, rows, { f: S.pick, rcic: rs && rs.value ? rs.value : undefined, no: async () => { S.copyNo = k; } });
      if (!rows.length && j.account !== null) box.innerHTML = `<p class="ik-note" style="margin:8px 0 0">${j.others.length ? `This account's recent file is for ${esc(j.others.join(", "))}, not ${esc(name)}, so it isn't offered. Correct the name if it's the same person.` : "This client has an account, but no file from the last 6 months to copy. They'll get a blank form."}</p>`;
      return rows.length > 0;
    };
    const em = body.querySelector("#ikEmail"), nm = body.querySelector("#ikName");
    if (em) {
      em.onchange = findCopy; nm.onchange = () => { if (em.value.trim()) findCopy(); };
      if (window.WPIntakeCopy) for (const i of [nm, em]) window.WPIntakeCopy.picker(i, (c) => { if (c.name) nm.value = c.name; em.value = c.email; body.querySelector("#ikInvErr").textContent = ""; findCopy(); });
    }
    const mk = (send) => async () => {
      const label = body.querySelector("#ikName").value.trim(), email = body.querySelector("#ikEmail").value.trim(), note = body.querySelector("#ikNote").value.trim(), err = body.querySelector("#ikInvErr");
      if (send && !email) { err.textContent = "Add the client's email to send it."; return; }
      if (email && await findCopy()) { err.textContent = "This client has a recent file. Choose below whether to copy it or start fresh, then create the link."; return; }
      const rcSel = body.querySelector("#ikRcic"), rcic = rcSel ? rcSel.value : "";
      try { const j = await post("invite", { f: S.pick, label, email, note, send, rcic }); S.made = { f: S.pick, label, link: `${site()}/intake/?i=${j.code}`, emailed: j.emailed }; S.list = await call("list");
        body.querySelector("#ikLinkWrap").innerHTML = linkHtml(); wire(); const m = document.getElementById("ikMade"); if (m) { m.select(); copy(m.value); }
        if (send && !j.emailed) body.querySelector("#ikInvErr").textContent = "Link created, but the email couldn't be sent (check RESEND_API_KEY). Copy it instead.";
      } catch (e) { err.textContent = e.message; }
    };
    const m1 = body.querySelector("#ikMake"), m2 = body.querySelector("#ikMakeSend"); if (m1) m1.onclick = mk(false); if (m2) m2.onclick = mk(true);
    fillRcic();
    body.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => { S.filter = b.dataset.f; drawList(); });
    const q = body.querySelector("#ikQ"); if (q) q.oninput = (e) => { S.q = e.target.value; const pos = e.target.selectionStart; drawList(); const n = body.querySelector("#ikQ"); n.focus(); n.setSelectionRange(pos, pos); };
    const rowOpens = (tr, go) => { tr.onclick = go; tr.onkeydown = (e) => { if (e.key === "Enter" && e.target === tr) go(); }; };
    body.querySelectorAll("[data-open]").forEach((tr) => rowOpens(tr, () => openItem(tr.dataset.open)));
    body.querySelectorAll("[data-sent]").forEach((tr) => rowOpens(tr, () => openSent(tr.dataset.sent)));
    const rm = (sel, f) => body.querySelectorAll(sel).forEach((b) => b.onclick = async (e) => { e.stopPropagation(); b.disabled = true; try { if (await f(b)) { S.list = await call("list"); draw(); badge(); return; } } catch (x) { alert("Couldn't delete it: " + x.message); } b.disabled = false; });
    rm("[data-rm]", (b) => { const r = S.list.rows.find((x) => x.id === b.dataset.rm); return delForm(r, r.name || r.acct_name || "this client", r.files || 0); });
    rm("[data-rmsent]", (b) => delSent(b.dataset.rmsent));
  }
  // Delete, from the list or from an open form. Answers true once it's deleted, false if the admin changed their mind.
  // Nothing is deleted until "delete" is typed in the box (capitals or not).
  function askDelete(title, text) {
    return new Promise((done) => {
      const d = document.createElement("dialog"); d.className = "ik-dlg"; d.setAttribute("aria-labelledby", "ikDlgT");
      d.innerHTML = `<form method="dialog"><h3 id="ikDlgT">${esc(title)}</h3><p>${esc(text)}</p><label>Type delete to confirm<input class="ik-in" id="ikDlgI" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></label>
        <div class="ik-acts"><button class="ik-btn red" type="submit" id="ikDlgGo" disabled>Delete</button><button class="ik-btn g" type="button" id="ikDlgX">Cancel</button></div></form>`;
      const i = d.querySelector("#ikDlgI"), go = d.querySelector("#ikDlgGo"), ok = () => i.value.trim().toLowerCase() === "delete"; let yes = false;
      i.oninput = () => { go.disabled = !ok(); };
      d.querySelector("form").onsubmit = (e) => { e.preventDefault(); if (ok()) { yes = true; d.close(); } };
      d.querySelector("#ikDlgX").onclick = () => d.close();
      d.onclose = () => { d.remove(); done(yes); };
      document.body.appendChild(d); d.showModal(); i.focus();
    });
  }
  async function delForm(r, name, files) {
    if (!(await askDelete("Delete this form?", `Permanently delete ${name}'s form and all ${files} files?${r.invite_code && !r.partner_id ? " The personal link you sent stops working too." : ""} This can't be undone.`))) return false;
    await post("delete", { id: r.id }); return true;
  }
  async function delSent(code) {
    const v = invite(code); if (!v) return false;
    if (!(await askDelete("Delete this form?", `Delete the ${formName(v.form_key)} form sent to ${v.label || v.email || "this client"}? The link stops working. This can't be undone.`))) return false;
    await post("invite-delete", { code }); return true;
  }
  /* ---------- a form that was sent but not started: who it went to, whether they opened it, and what it asks ---------- */
  const invite = (code) => ((S.list && S.list.invites) || []).find((v) => v.code === code);
  function openSent(code) {
    const v = invite(code); S.sent = v ? code : null; if (!v) return draw();
    const f = C.FORMS[v.form_key], link = site() + "/intake/?i=" + v.code, wa = `https://wa.me/?text=${encodeURIComponent(`Please fill your ${formName(v.form_key)} form here: ${link}`)}`;
    const docs = f ? f.docs.filter((x) => x.r && !x.if) : [], some = f ? f.docs.length - docs.length : 0;
    body.innerHTML = `<div class="ik-wrap"><div><button class="dl" type="button" id="ikBack">← All intake forms</button></div>
      <div class="wpa-card wide" id="ikSent"><div><small class="ik-note">${esc(formName(v.form_key))}</small><h3 style="font-size:1.3rem">${esc(v.label || "(no name)")}</h3></div>
        <div class="ik-miss">${v.opens ? "The client opened the link but hasn't started the form." : "The client hasn't opened the link yet."} Their answers and documents show here once they start.</div>
        <dl class="ik-dl"><dt>Client's email</dt><dd>${v.email ? `<a href="mailto:${esc(v.email)}">${esc(v.email)}</a>` : "Not entered"}</dd><dt>Private note</dt><dd>${esc(v.note || "None")}</dd><dt>Link made</dt><dd>${when(v.created)}</dd>
          <dt>Opened</dt><dd>${v.opens ? `${v.opens}× · first ${when(v.first_open)} · last ${when(v.last_open)}` : "Not yet"}</dd></dl>
        <div class="ik-url"><input readonly id="ikSentL" value="${esc(link)}" aria-label="Client's personal link"><button class="ik-btn" type="button" data-copy="ikSentL">Copy link</button><a class="ik-btn g" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a></div>
        <div class="ik-acts">${f ? `<a class="ik-btn g" href="${esc(`${site()}/intake/?f=${encodeURIComponent(v.form_key)}`)}" target="_blank" rel="noopener">View the blank form ↗</a>` : ""}<button class="ik-btn g" type="button" id="ikCdocs">📁 Admin info &amp; docs</button></div></div>
      ${f ? `<div class="wpa-card wide"><h3>What this form asks</h3><div class="ik-mis"><section><h4>Sections (${f.sections.length})</h4><ul>${f.sections.map((x) => `<li>${esc(x.title)}</li>`).join("")}</ul></section>
        <section><h4>Documents always needed (${docs.length})</h4>${docs.length ? `<ul>${docs.map((x) => `<li>${esc(x.l)}</li>`).join("")}</ul>` : ""}${some ? `<span class="ik-note">${some} more ${some === 1 ? "is" : "are"} optional or depend on their answers.</span>` : ""}</section></div></div>` : ""}
      <div class="wpa-card wide"><h3>Manage</h3><div class="ik-acts"><button class="ik-btn red" type="button" id="ikSentDel">Delete this form and its link</button></div></div></div>`;
    const $ = (s) => body.querySelector(s); scrollTo(0, 0);
    $("#ikBack").onclick = back; $("#ikCdocs").onclick = () => { location.hash = "cdocs=invite_" + v.code; };
    $("[data-copy]").onclick = (e) => copy(link, e.target);
    $("#ikSentDel").onclick = async (e) => { e.target.disabled = true; try { if (await delSent(code)) return back(); } catch (x) { alert("Couldn't delete it: " + x.message); } e.target.disabled = false; };
  }
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); } catch (e) { const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); }
    if (btn) { const o = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(() => btn.textContent = o, 1600); }
  }

  /* ---------- RCIC for this file (saved profiles, picked per form) ---------- */
  let RC = null;
  addEventListener("wp-rcics", (e) => { RC = e.detail; });   // an RCIC added from the console (admin/console.js)
  async function rcicCard(el, r, ctx) {
    if (!el) return;
    const head = `<h3>RCIC for this file</h3>`;
    try { if (!RC) RC = (await call("rcics")).rows; } catch (e) { el.innerHTML = head + `<span class="ik-note">${esc(e.message)}</span>`; return; }
    let edit = null;
    const draw = () => {
      const cur = RC.find((x) => x.id === r.rcic_id) || null; ctx.rep = cur;
      const F = edit || {}, inp = (k, l, ph) => `<label class="ik-note" style="display:flex;flex-direction:column;gap:3px">${l}<input class="ik-in" data-rf="${k}" value="${esc(F[k] || "")}" placeholder="${esc(ph || "")}"></label>`;
      el.innerHTML = head + `<p class="ik-note" style="margin:0 0 8px">Pick the RCIC who represents this client. They're named on the client file's header sheets, a placeholder is added for the Use of a Representative form (IMM 5476), and Claude writes the letters from their point of view (send to Google Drive again after picking).</p>
        <label class="ik-note" style="display:flex;flex-direction:column;gap:3px">Representative<select class="ik-in" id="rcSel"><option value="">No RCIC (client applies in own name)</option>${RC.map((x) => `<option value="${esc(x.id)}"${x.id === r.rcic_id ? " selected" : ""}>${esc(x.name)}${x.firm ? " – " + esc(x.firm) : ""}</option>`).join("")}</select></label>
        ${cur && !edit ? `<div class="ik-note" style="margin-top:8px;line-height:1.5;color:var(--fg)"><b>${esc(cur.name)}</b>${cur.licence ? ` · CICC licence ${esc(cur.licence)}` : ` · <span style="color:#b42318">licence number missing</span>`}<br>${esc(cur.firm || "")}${cur.address ? "<br>" + esc(cur.address) : ""}${cur.phone || cur.email ? "<br>" + esc([cur.phone, cur.email].filter(Boolean).join(" · ")) : ""}<br>${cur.email ? "Gets a copy of every email to the client, and the client's replies and requests." : `<span style="color:#b42318">No email saved: they get no copies of client emails. Press Edit to add it.</span>`}</div>` : ""}
        ${edit ? `<div style="display:grid;gap:8px;margin-top:10px">${inp("name", "Full name *", "e.g. Gurdeep Singh Sidhu")}${inp("licence", "CICC licence number", "R123456")}${inp("firm", "Firm", "e.g. Flying Falcon Immigration")}${inp("address", "Office address")}${inp("phone", "Phone")}${inp("email", "Email")}
          <div class="ik-acts"><button class="ik-btn" type="button" id="rcSave">Save RCIC</button><button class="ik-btn g" type="button" id="rcX">Cancel</button>${F.id ? `<button class="ik-btn red" type="button" id="rcDel">Delete</button>` : ""}</div></div>`
        : `<div class="ik-acts" style="margin-top:10px"><button class="ik-btn g" type="button" id="rcNew">+ Add RCIC</button>${cur ? `<button class="ik-btn g" type="button" id="rcEd">Edit</button>` : ""}</div>`}
        <div class="ik-note" id="rcMsg" style="margin-top:6px"></div>`;
      const q = (s) => el.querySelector(s), msg = (t) => q("#rcMsg").textContent = t;
      q("#rcSel").onchange = async (e) => { try { await post("rcic-pick", { id: r.id, rcic: e.target.value }); r.rcic_id = e.target.value || null; edit = null; draw(); msg("Saved ✓"); } catch (x) { msg(x.message); } };
      if (q("#rcNew")) q("#rcNew").onclick = () => { edit = {}; draw(); };
      if (q("#rcEd")) q("#rcEd").onclick = () => { edit = { ...cur }; draw(); };
      if (q("#rcX")) q("#rcX").onclick = () => { edit = null; draw(); };
      el.querySelectorAll("[data-rf]").forEach((i) => i.oninput = () => edit[i.dataset.rf] = i.value);
      if (q("#rcSave")) q("#rcSave").onclick = async () => {
        try { const j = await post("rcic-save", { rcic: edit }); RC = j.rows; if (!edit.id) { await post("rcic-pick", { id: r.id, rcic: j.id }); r.rcic_id = j.id; } edit = null; draw(); msg("Saved ✓"); } catch (x) { msg(x.message); } };
      if (q("#rcDel")) q("#rcDel").onclick = async () => {
        if (!confirm(`Delete ${edit.name} from your saved RCICs? Forms that use them will show no RCIC.`)) return;
        try { const j = await post("rcic-delete", { rcic: edit.id }); RC = j.rows; if (r.rcic_id === edit.id) r.rcic_id = null; edit = null; draw(); } catch (x) { msg(x.message); } };
    };
    draw();
  }

  /* ---------- Send to Google Drive (Claude builds the client file from the Drive folder) ---------- */
  let DRV = null;
  async function driveApi(path, method) {
    const x = await fetch("/api/gdrive/" + path, { method: method || "GET", headers: { "x-admin-key": KEY } });
    const j = await x.json().catch(() => ({})); if (!x.ok || !j.ok) throw new Error(j.error || "Google Drive request failed"); return j;
  }
  async function driveCard(el, r, name, form, docs, ctx) {
    if (!el) return;
    const head = `<h3>Send to Google Drive (for Claude)</h3>`;
    try { if (!DRV) DRV = await driveApi("status"); } catch (e) { el.innerHTML = head + `<span class="ik-note">${esc(e.message)}</span>`; return; }
    if (!DRV.ready) { el.innerHTML = head + `<span class="ik-note">Google Drive isn't set up yet: add GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET in Cloudflare (see the README).</span>`; return; }
    if (!DRV.connected) {
      el.innerHTML = head + `<p class="ik-note" style="margin:0 0 10px">Connect your Google Drive once. WorkerPool can then copy a client's answers and documents into a folder in your Drive, where Claude can read them and build the client file. WorkerPool only sees the folders it creates.</p><button class="ik-btn" type="button" id="dvCon">Connect Google Drive</button>`;
      el.querySelector("#dvCon").onclick = async (e) => { try { const j = await driveApi("start", "POST"); window.open(j.url, "_blank", "noopener"); e.target.textContent = "Finish signing in to Google, then come back here"; } catch (x) { alert(x.message); } };
      const back = () => { if (document.hidden) return; DRV = null; driveApi("status").then((j) => { DRV = j; if (j.connected) { document.removeEventListener("visibilitychange", back); driveCard(el, r, name, form, docs, ctx); } }).catch(() => {}); };
      document.addEventListener("visibilitychange", back);
      return;
    }
    // The message pasted into Claude: what to build, the checks to run, the RCIC, and where the file stands now.
    const msgFor = (folder) => {
      const miss = (ctx && ctx.missing) || [], mDocs = miss.filter((x) => x.startsWith("Document: ")).length, rep = ctx && ctx.rep;
      const job = /work permit|lmia|c11|express entry|pnp|provincial|permanent|caregiver|agri|rcip|fcip/i.test(form.name + " " + (r.form_key || ""));
      return [
        `Build the client file for ${name} (${form.name}) from my Google Drive folder "WorkerPool Client Files/${folder}".`,
        ``,
        `Where it stands: ${r.partial ? `partial form, ${r.progress || 0}% complete` : r.status === "submitted" ? "form submitted" : `still being filled, ${r.progress || 0}%`} · ${docs.length} document${docs.length === 1 ? "" : "s"} uploaded · ${miss.length} required item${miss.length === 1 ? "" : "s"} missing (${mDocs} document${mDocs === 1 ? "" : "s"}).`,
        `RCIC: ${rep ? `${rep.name}${rep.licence ? ", CICC licence " + rep.licence : ""}${rep.firm ? ", " + rep.firm : ""}${rep.address ? ", " + rep.address : ""}. Write the cover letter and explanation letters from this RCIC's point of view, signed by them.` : "none chosen yet. Ask me whether to add an RCIC (saved RCIC profiles)."}`,
        job ? `NOC: ask me for the NOC code, fetch its main duties and employment requirements from ESDC (NOC 2021) and Job Bank, including the wage for the job's area, then write the "proof that the applicant meets the job requirements" document and a cover letter that justifies it from the documents and answers.` : `NOC: not needed for this application.`,
        ``,
        `What I need back:`,
        `- Letters as PDFs, cover letter first, for "Assemble client file" (client info file: cover letter on top, each document behind its own header sheet, placeholders for anything missing).`,
        `- IRCC upload pack: one PDF per upload slot, each under 4 MB.`,
        ``,
        `Checks to run and report: missing documents (against IRCC's checklist), mismatch finder (names, dates of birth, passport numbers, job dates, employers across the form and documents), job fit score (against the NOC)${job ? "" : " if a job is involved"}, wage and refusal risks.`,
        `Keep everything confidential: send files in the chat only, no shared links.`,
      ].join("\n");
    };
    const linkBox = (l, at) => `<div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px"><div class="ik-note" style="margin:0 0 6px">📁 Google Drive folder${at ? ` · sent ${when(at)}` : ""}. Copy the link to send this client's Temporary forms to the same folder (Temporary forms → open the form → Send to Google Drive → paste).</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><input class="ik-in" readonly value="${esc(l)}" aria-label="Google Drive folder link" style="flex:1;min-width:200px" onfocus="this.select()">
      <button class="ik-btn" type="button" data-dvcp="${esc(l)}">Copy link</button><a class="ik-btn g" href="${esc(l)}" target="_blank" rel="noopener">Open in Drive ↗</a></div></div>`;
    const last = r.drive_link ? linkBox(r.drive_link, r.drive_at) : "";
    el.innerHTML = head + `<p class="ik-note" style="margin:0 0 8px">Copies the answers summary, a machine-readable answers file and all ${docs.length} document${docs.length === 1 ? "" : "s"} into a new folder in <b>${esc(DRV.email || "your Google Drive")}</b> → WorkerPool Client Files. Then paste the message below into your Claude chat.</p>${last}
      <div class="ik-acts"><button class="ik-btn" type="button" id="dvGo"${r.docs_destroyed_at ? " disabled" : ""}>${r.drive_link ? "Send again (new folder)" : "Send to Google Drive"}</button><button class="ik-btn g" type="button" id="dvOff">Disconnect Drive</button></div>
      <div id="dvOut" class="ik-note" style="margin-top:8px"></div>`;
    const out = el.querySelector("#dvOut");
    const wireCp = () => el.querySelectorAll("[data-dvcp]").forEach((b) => b.onclick = () => copy(b.dataset.dvcp, b));
    wireCp();
    el.querySelector("#dvOff").onclick = async () => { if (!confirm("Disconnect Google Drive? Folders already in your Drive stay there.")) return; try { await driveApi("disconnect", "POST"); DRV = null; driveCard(el, r, name, form, docs, ctx); } catch (e) { alert(e.message); } };
    el.querySelector("#dvGo").onclick = async (e) => {
      const b = e.target; b.disabled = true; const fails = [];
      try {
        b.textContent = "Creating the folder…";
        const st = await post("drive-start", { id: r.id });
        for (let i = 0; i < st.docs.length; i++) {
          const d = st.docs[i]; b.textContent = `Copying ${i + 1} of ${st.docs.length}…`;
          try { await post("drive-doc", { id: r.id, doc: d.doc, folder: st.folder, name: d.name }); }
          catch (x) { try { await post("drive-doc", { id: r.id, doc: d.doc, folder: st.folder, name: d.name }); } catch (y) { fails.push(d.name + ": " + y.message); } }
        }
        const done = await post("drive-done", { id: r.id, folder: st.folder });
        r.drive_link = done.link; r.drive_at = new Date().toISOString();
        const m = msgFor(st.folderName);
        out.innerHTML = linkBox(done.link, r.drive_at) + `<div style="border:1px solid var(--accent);border-radius:12px;padding:12px;margin-top:4px;color:var(--fg)"><b>${fails.length ? "Sent, with problems" : "Sent ✓"}</b> · ${st.docs.length - fails.length} of ${st.docs.length} documents copied · <a href="${esc(done.link)}" target="_blank" rel="noopener">Open in Drive ↗</a>
          ${fails.length ? `<ul style="color:#b42318">${fails.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
          <div style="margin-top:8px">Paste this into your Claude chat:</div><textarea class="ik-in" id="dvMsg" rows="8" style="width:100%;margin-top:4px">${esc(m)}</textarea>
          <button class="ik-btn" type="button" id="dvCopy" style="margin-top:6px">Copy message for Claude</button></div>`;
        out.querySelector("#dvCopy").onclick = (ev) => copy(out.querySelector("#dvMsg").value, ev.target);
        wireCp();
        b.textContent = "Send again (new folder)";
      } catch (x) { out.innerHTML = `<span style="color:#b42318">${esc(x.message)}</span>`; b.textContent = "Send to Google Drive"; if (/connect/i.test(x.message)) DRV = null; }
      b.disabled = false;
    };
  }

  /* ---------- one client's form ---------- */
  const shown = (v) => v === true ? "Yes" : String(v ?? "").trim();
  function answers(form, data) {
    return form.sections.filter((s) => C.sectionOn(s, data)).map((s) => {
      const one = (row) => s.fields.filter((f) => f.t !== "h" && C.fieldOn(f, data, row) && shown((row || {})[f.k])).map((f) => [f.l, shown(row[f.k])]);
      if (s.rep) { const R = Array.isArray(data[s.id]) ? data[s.id] : []; return { title: s.title, reps: R.map(one) }; }
      return { title: s.title, pairs: one(data[s.id] || {}) };
    });
  }
  function asText(r, form, A, docs) {
    const out = [`${form.name}`, `Applicant: ${C.applicantName(r.data) || "-"}`, `Account: ${r.acct_name} · ${r.acct_email} · ${r.acct_phone}`, `Submitted: ${when(r.submitted)}`, ""];
    A.forEach((s) => { out.push(s.title.toUpperCase()); if (s.reps) (s.reps.length ? s.reps : [[["", "None"]]]).forEach((p, i) => { out.push(`  ${i + 1}.`); p.forEach(([l, v]) => out.push(`     ${l}: ${v}`)); }); else s.pairs.forEach(([l, v]) => out.push(`  ${l}: ${v}`)); out.push(""); });
    out.push("DOCUMENTS"); form.docs.forEach((d) => { const f = docs.filter((x) => x.doc_key === d.k); if (f.length) out.push(`  ${d.l}: ${f.map((x) => x.name).join(", ")}`); });
    return out.join("\n");
  }
  async function openItem(id) {
    if (S.last !== id) { topTab = "docs"; S.last = id; } S.open = id; S.sent = null; S.item = null; S.busy = true; S.reqOpen = false; S.reqMade = null;
    body.innerHTML = `<div class="wpa-empty">Opening…</div>`;
    try { S.item = await call("item?id=" + encodeURIComponent(id)); } catch (e) { S.busy = false; S.open = null; body.innerHTML = `<div class="ik-wrap"><div><button class="dl" type="button" id="ikBack">← All intake forms</button></div><div class="wpa-empty">Couldn't open it: ${esc(e.message)}</div></div>`; body.querySelector("#ikBack").onclick = back; return; }
    S.busy = false; drawItem(); badge();
    const r = S.list && S.list.rows.find((x) => x.id === id); if (r && !r.admin_seen && r.status === "submitted") r.admin_seen = new Date().toISOString();
  }
  // Top of an opened form: three tabs. Documents = only what the client shared, by name (files whose question is no longer on
  // the form are under "Other files", so nothing sent is missed); Info filled = every answer given; Missing = required
  // documents and required answers still to come (the same list the client sees). The regular form follows below.
  let topTab = "docs";
  function topCard(r, form, docs, A, missing, sec, name) {
    const known = new Set(form.docs.map((x) => x.k)), n1 = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const groups = form.docs.map((x) => [x.l, docs.filter((y) => y.doc_key === x.k)]).concat([["Other files", docs.filter((y) => !known.has(y.doc_key))]]).filter(([, f]) => f.length);
    const docsHtml = r.docs_destroyed_at ? `<span class="ik-note">${n1(r.docs_destroyed_count || 0, "uploaded document")} permanently deleted on ${when(r.docs_destroyed_at)}.</span>`
      : groups.length ? `<div class="ik-shl">${groups.map(([l, f]) => `<div class="ik-shg"><b>${esc(l)}</b>${f.map((y) => `<div class="ik-shf"><button type="button" class="ik-shn" data-view="${y.id}" data-name="${esc(y.name)}" title="View ${esc(y.name)}">${esc(y.name)}<small>${kb(y.size)} · ${when(y.uploaded)}</small></button><button class="dl" type="button" data-view="${y.id}" data-name="${esc(y.name)}" aria-label="View ${esc(y.name)}">View</button><button class="dl" type="button" data-dl="${y.id}" data-name="${esc(y.name)}" aria-label="Download ${esc(y.name)}">Download</button></div>`).join("")}</div>`).join("")}</div>` : `<span class="ik-note">Nothing shared yet.</span>`;
    // answers: only what's filled
    const F = A.map((x) => (x.reps ? { ...x, reps: x.reps.filter((q) => q.length) } : x)).filter((x) => (x.reps || x.pairs).length);
    const filled = F.reduce((n, x) => n + (x.reps ? x.reps.reduce((m, q) => m + q.length, 0) : x.pairs.length), 0);
    const infoHtml = F.length ? `<div class="ik-inf">${F.map(sec).join("")}</div>` : `<span class="ik-note">Nothing filled in yet.</span>`;
    // missing: documents, then answers by section ("Section: question", "Section #2: question")
    const mDocs = missing.filter((x) => x.startsWith("Document: ")).map((x) => x.slice(10)), by = new Map();
    missing.filter((x) => !x.startsWith("Document: ")).forEach((x) => {
      const t = form.sections.map((q) => q.title).filter((q) => x.startsWith(q)).sort((a, b) => b.length - a.length)[0] || "";
      const m = x.slice(t.length).match(/^( #\d+)?: ([\s\S]*)$/), k = t + ((m && m[1]) || ""), v = m ? m[2] : x;
      by.set(k, (by.get(k) || []).concat(v));
    });
    const mInfo = missing.length - mDocs.length;
    const opt = r.docs_destroyed_at ? [] : form.docs.filter((x) => !x.r && C.when(x.if, r.data) && !docs.some((y) => y.doc_key === x.k));
    const missHtml = `<div class="ik-mis"><section><h4>Missing documents (${mDocs.length})</h4>${mDocs.length ? `<ul>${mDocs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<span class="ik-note">Every required document is in.</span>`}
        ${opt.length ? `<details><summary>Optional, not uploaded (${opt.length})</summary><ul>${opt.map((x) => `<li>${esc(x.l)}</li>`).join("")}</ul></details>` : ""}</section>
      <section><h4>Missing info (${mInfo})</h4>${mInfo ? [...by].map(([t, L]) => `${t ? `<b>${esc(t)}</b>` : ""}<ul>${L.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("") : `<span class="ik-note">Every required answer is filled in.</span>`}</section></div>
      ${missing.length ? `<div class="ik-acts" style="margin-top:12px"><button class="ik-btn" type="button" id="ikAskMiss">Message the client about these</button></div>` : ""}`;
    const T = [["docs", "Documents", docs.length, docsHtml], ["info", "Info filled", filled, infoHtml], ["miss", "Missing", missing.length, missHtml]];
    return `<div class="wpa-card wide ik-shared"><div class="ik-top"><h3>${esc(name)}</h3><button class="dl" type="button" id="ikToForm">Go to the form ↓</button></div>
      <div class="ik-tabs" role="tablist" aria-label="What the client sent">${T.map(([k, l, n]) => `<button type="button" role="tab" id="ikT_${k}" data-top="${k}" aria-controls="ikP_${k}" aria-selected="${topTab === k}"${topTab === k ? "" : ' tabindex="-1"'}>${l} <span class="ik-tn${k === "miss" && n ? " warn" : ""}">${n}</span></button>`).join("")}</div>
      ${T.map(([k, , , h]) => `<div role="tabpanel" id="ikP_${k}" aria-labelledby="ikT_${k}"${topTab === k ? "" : " hidden"}>${h}</div>`).join("")}</div>`;
  }
  function wireTop() {
    const B = [...body.querySelectorAll("[data-top]")], show = (k) => { topTab = k;
      B.forEach((b) => { const on = b.dataset.top === k; b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; body.querySelector("#ikP_" + b.dataset.top).hidden = !on; }); };
    B.forEach((b, i) => { b.onclick = () => show(b.dataset.top);
      b.onkeydown = (e) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (d) { const n = B[(i + d + B.length) % B.length]; show(n.dataset.top); n.focus(); } }; });
    body.querySelector("#ikToForm").onclick = () => body.querySelector("#ikForm").scrollIntoView({ behavior: "smooth", block: "start" });
    // fills the message box in "Live status & messages"; nothing is sent until Send is pressed there
    const a = body.querySelector("#ikAskMiss"); if (a) a.onclick = () => { const m = body.querySelector("#ikNudgeMiss"); if (m) m.click(); body.querySelector("#ikLive").scrollIntoView({ behavior: "smooth", block: "start" }); };
  }
  function drawItem() {
    const { row: r, docs, missing } = S.item, asked = new Set(S.item.asked || []), form = C.formOf(r, S.item.extra, asked);
    if (!form) {   // a kind of form the site no longer has: it can still be left or deleted
      body.innerHTML = `<div class="ik-wrap"><div><button class="dl" type="button" id="ikBack">← All intake forms</button></div><div class="wpa-empty">This form's type (${esc(r.form_key)}) is no longer on the site, so its answers can't be shown.</div><div><button class="ik-btn red" type="button" id="ikDel">Delete form and all files permanently</button></div></div>`;
      body.querySelector("#ikBack").onclick = back; body.querySelector("#ikDel").onclick = async () => { try { if (await delForm(r, C.applicantName(r.data) || r.acct_name, docs.length)) back(); } catch (e) { alert(e.message); } }; return;
    }
    const A = answers(form, r.data), d = r.data, c = d.contact || {}, name = C.applicantName(d) || "(name not entered)";
    if (window.WPRecent) window.WPRecent.client("intake", r.id, name, formName(r.form_key));
    const sec = (s) => `<div class="ik-sec"><h4>${esc(s.title)}</h4>${s.reps ? (s.reps.length ? s.reps.map((p, i) => `<div class="ik-rep"><div class="ik-note" style="font-weight:700;margin-bottom:4px">${i + 1}</div><dl class="ik-dl">${p.map(([l, v]) => `<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join("")}</dl></div>`).join("") : `<span class="ik-note">None</span>`)
      : (s.pairs.length ? `<dl class="ik-dl">${s.pairs.map(([l, v]) => `<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : `<span class="ik-note">Nothing entered</span>`)}</div>`;
    const docRows = form.docs.filter((x) => C.when(x.if, d) || docs.some((y) => y.doc_key === x.k)).map((x) => {
      const f = docs.filter((y) => y.doc_key === x.k);
      return `<div class="ik-doc"><div class="n"><b>${esc(x.l)}</b>${x.req ? ` <span class="ik-badge sub">Custom request</span>` : ""}${asked.has(x.k) ? ` <span class="ik-badge edit">Requested</span>` : ""}${!f.length ? ` <span class="ik-badge${x.r ? " edit" : ""}">${x.r ? "Missing" : "Not uploaded"}</span>` : ""}
        ${f.map((y) => `<div class="ik-note">${esc(y.name)} · ${kb(y.size)} · ${when(y.uploaded)}${y.copied ? " · copied from an earlier file" : ""}${y.req_id ? " · sent through a request link" : ""}</div>`).join("")}</div>
        <div class="ik-acts">${f.map((y) => `<button class="dl" type="button" data-view="${y.id}" data-name="${esc(y.name)}">View</button><button class="dl" type="button" data-dl="${y.id}" data-name="${esc(y.name)}">Download</button>`).join("")}</div></div>`;
    }).join("");
    const canReuse = !!window.WPIntakeCopy && !r.partner_id && Date.now() - Date.parse(r.updated || r.submitted || r.created) < 183 * 864e5;
    const openRet = (S.item.returns || []).find((t) => t.status === "open");
    const stat = r.status === "submitted" ? (r.resubmitted ? `Resubmitted ${when(r.resubmitted)} (first ${when(r.submitted)})` : `Submitted ${when(r.submitted)}`) + (r.partial ? ` · PARTIAL, ${r.progress || 0}% complete` : "") : openRet ? `Sections sent back to the client ${when(openRet.created)} (not returned yet)` : r.status === "editing" ? "Client is making changes (not resubmitted yet)" : `Still filling · ${r.progress || 0}% · last saved ${when(r.updated)}`;
    const phone = String(c.phone || r.acct_phone || "").replace(/[^\d+]/g, "");
    body.innerHTML = `<div class="ik-wrap">
      <div><button class="dl" type="button" id="ikBack">← All intake forms</button></div>
      <div id="ikOffer"></div>
      ${topCard(r, form, docs, A, missing, sec, name)}
      <div class="wpa-card wide" id="ikForm"><div class="ik-top"><div><small class="ik-note">${esc(form.name)}</small><h3 style="font-size:1.3rem">${esc(name)}</h3>
          ${S.item.copied ? `<div class="ik-note"><span class="ik-badge sub">Copied file</span> ${S.item.copied.answers} answers and ${S.item.copied.files} document${S.item.copied.files === 1 ? "" : "s"} came from their ${esc(S.item.copied.form)} form on ${when(S.item.copied.at)}. ${((L) => L.length ? `Client hasn't confirmed yet: ${esc(L.join(", "))}.` : "Client confirmed all of it.")(form.sections.filter((x) => S.item.copied.secs[x.id] && C.sectionOn(x, d) && !(d._checked || []).includes(x.id)).map((x) => x.title))}</div>` : ""}
          <div class="ik-note">${esc(stat)}${r.invite_label ? ` · personal link: ${esc(r.invite_label)}` : ""}</div>
          <div class="ik-note"${r.opens_est ? ` title="${EST}"` : ""}>${opensLine(r)}</div>
          ${r.partner_id ? `<div style="margin-top:6px"><span class="ik-badge sub">Partner form</span> Sent by <b>${esc(r.partner_firm || "a partner firm")}</b>${r.partner_licence ? ` · ${esc(r.partner_licence)}` : ""}${r.partner_email ? ` · <a href="mailto:${esc(r.partner_email)}">${esc(r.partner_email)}</a>` : ""} · firm's status: ${esc(stLabel(r.partner_status || "new"))}${r.partner_downloads ? ` · firm downloaded the ZIP ${r.partner_downloads}×` : ""}</div>` : ""}
          <div style="margin-top:8px;font-size:.88rem">Account: <b>${esc(r.acct_name)}</b> · ${r.acct_email ? `<a href="mailto:${esc(r.acct_email)}">${esc(r.acct_email)}</a>` : "no email"} · ${phone ? `<a href="tel:${esc(phone)}">${esc(r.acct_phone)}</a> · <a href="https://wa.me/${esc(phone.replace(/^\+/, ""))}" target="_blank" rel="noopener">WhatsApp</a>` : esc(r.acct_phone)}
          ${c.email && c.email !== r.acct_email ? `<br>Applicant email: <a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ""}${c.phone && c.phone !== r.acct_phone ? ` · Applicant phone: ${esc(c.phone)}` : ""}</div></div>
        <div class="ik-acts"><button class="ik-btn g" type="button" id="ikCdocs">📁 Admin info &amp; docs</button><button class="ik-btn" type="button" id="ikZip">Download complete ZIP</button><button class="ik-btn g" type="button" id="ikAll">Download all files (${docs.length})</button><button class="ik-btn g" type="button" id="ikPrint">Print / save PDF</button><button class="ik-btn g" type="button" id="ikCopy">Copy answers</button>${canReuse ? `<button class="ik-btn g" type="button" id="ikReuse">Use for another application</button>` : ""}</div></div>
        <div class="ik-inv" style="grid-template-columns:220px 1fr auto">
          <label>Work status<select class="ik-in" id="ikSt">${STATUS.map(([v, l]) => `<option value="${v}"${r.admin_status === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
          <label>Private notes<textarea class="ik-in" id="ikNotes" rows="2" placeholder="Only you see this">${esc(r.admin_note || "")}</textarea></label>
          <div><button class="ik-btn" type="button" id="ikSave">Save</button></div></div><div class="ik-note" id="ikMsg"></div>
        ${missing.length ? `<div class="ik-miss"><b>${missing.length} required item${missing.length > 1 ? "s" : ""} not complete</b>${r.status === "submitted" ? (r.partial ? " (the client submitted a partial form)" : " (the form rules changed after they submitted)") : ""}<ul>${missing.slice(0, 60).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
      </div>
      <div class="wpa-card wide" id="ikLive"><div class="ik-top"><h3>Live status &amp; messages to the client</h3><div class="ik-pres" id="ikPres"><span class="ik-note">Checking…</span></div></div>
        <div class="ik-thr" id="ikThr"></div>
        <label class="ik-note" for="ikNudge" style="font-weight:600">Message: what the client still needs to do</label>
        <textarea class="ik-in" id="ikNudge" rows="5" maxlength="4000" placeholder="e.g. Please upload your passport bio page and finish the Work history section.">${esc(nudgeDraft(r, missing.length <= 15 ? missing : []))}</textarea>
        <div class="ik-acts"><button class="ik-btn" type="button" id="ikNudgeGo">Send</button>${missing.length ? `<button class="ik-btn g" type="button" id="ikNudgeMiss">Put the ${missing.length} missing item${missing.length === 1 ? "" : "s"} in the message</button>` : ""}<button class="dl" type="button" id="ikNudgeAlt"></button></div>
        <div class="ik-note" id="ikNudgeHow"></div><div class="ik-note" id="ikNudgeMsg" role="status"></div></div>
      <div class="ik-asmrow"><div class="wpa-card" id="ikAsm"></div><div class="wpa-card" id="ikRcic"></div></div>
      <div class="wpa-card wide" id="ikDrive"><h3>Send to Google Drive (for Claude)</h3><span class="ik-note">Checking Google Drive…</span></div>
      ${lifeCard(r, docs)}
      ${retCard(r, form)}
      ${reqCard(r, form, docs)}
      <div class="wpa-card wide"><h3>Documents (${docs.length} file${docs.length === 1 ? "" : "s"})</h3>${r.docs_destroyed_at ? `<span class="ik-note">${r.docs_destroyed_count || 0} uploaded document${r.docs_destroyed_count === 1 ? " was" : "s were"} permanently destroyed on ${when(r.docs_destroyed_at)}.</span>` : docRows || `<span class="ik-note">No documents.</span>`}</div>
      <div class="wpa-card wide"><h3>Answers</h3>${A.map(sec).join("")}</div>
      <div class="wpa-card wide"><h3>Manage</h3><div class="ik-acts">
        ${r.status === "submitted" && !r.docs_destroyed_at ? `<button class="ik-btn g" type="button" id="ikUnlock">Let client edit and resubmit</button>` : ""}
        <button class="ik-btn g" type="button" id="ikUnread">Mark as new again</button>
        <button class="ik-btn red" type="button" id="ikDel">Delete form and all files permanently</button></div>
        <p class="ik-note" style="margin:0">Only you can see this page. Files are stored privately and are never public.</p></div></div>`;
    const $ = (s) => body.querySelector(s), msg = (t) => $("#ikMsg").textContent = t;
    $("#ikBack").onclick = back;
    wireTop();
    $("#ikCdocs").onclick = () => { location.hash = "cdocs=intake_" + r.id; };
    if (canReuse) $("#ikReuse").onclick = () => window.WPIntakeCopy.open({ from: r.id, rcicOf: r.rcic_id || "" });
    if (window.WPIntakeCopy) window.WPIntakeCopy.offer($("#ikOffer"), S.item.copy_from, { to: r.id, rcic: r.rcic_id || undefined, no: () => post("copy-no", { id: r.id }) });
    const asmCtx = { name, form, docs, missing, rep: null };
    driveCard($("#ikDrive"), r, name, form, docs, asmCtx);
    if (window.WPAssemble && !r.docs_destroyed_at) window.WPAssemble.card($("#ikAsm"), KEY, asmCtx); else $("#ikAsm").remove();
    rcicCard($("#ikRcic"), r, asmCtx);
    wireLive(r, missing);
    $("#ikSave").onclick = async () => { try { await post("status", { id: r.id, status: $("#ikSt").value, note: $("#ikNotes").value }); r.admin_status = $("#ikSt").value; r.admin_note = $("#ikNotes").value; msg("Saved ✓"); } catch (e) { msg(e.message); } };
    $("#ikCopy").onclick = (e) => copy(asText(r, form, A, docs), e.target);
    $("#ikPrint").onclick = () => printView(r, form, A, docs, name);
    $("#ikZip").onclick = async (e) => { const b = e.target; b.disabled = true; b.textContent = "Building the ZIP…";
      try { const x = await fetch("/api/intake/admin/zip?id=" + encodeURIComponent(r.id), { headers: { "x-admin-key": KEY } }); if (!x.ok) { let j = {}; try { j = await x.json(); } catch (_) {} throw new Error(j.error || "Couldn't build the ZIP."); }
        const cd = x.headers.get("content-disposition") || "", fn = (cd.match(/filename="([^"]+)"/) || [])[1] || "complete-file.zip"; const url = URL.createObjectURL(await x.blob()); const a = document.createElement("a"); a.href = url; a.download = fn; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
      catch (err) { alert(err.message); } b.disabled = false; b.textContent = "Download complete ZIP"; };
    $("#ikAll").onclick = async (e) => { const b = e.target; b.disabled = true; for (let i = 0; i < docs.length; i++) { b.textContent = `Downloading ${i + 1} of ${docs.length}…`; await getFile(docs[i].id, prefix(form, docs[i]) + docs[i].name, false).catch(() => {}); await new Promise((ok) => setTimeout(ok, 400)); } b.textContent = `Download all files (${docs.length})`; b.disabled = false; };
    body.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => getFile(b.dataset.view, b.dataset.name, true).catch((e) => alert(e.message)));
    body.querySelectorAll("[data-dl]").forEach((b) => b.onclick = () => getFile(b.dataset.dl, b.dataset.name, false).catch((e) => alert(e.message)));
    const fz = $("#ikFinal"); if (fz) fz.onclick = async () => {
      if (r.partial && !confirm(`This is a PARTIAL form (${r.progress || 0}% complete, ${missing.length} required items missing). Build and share the complete file anyway?`)) return;
      if (!confirm(`${r.final_key ? "Rebuild the complete file and share it again" : "Build the complete file (answers summary + all " + docs.length + " documents) and share it with the client"}? They get an email and can download it from their WorkerPool account.`)) return;
      fz.disabled = true; fz.textContent = "Building the complete file…";
      try { const j = await post("finalize", { id: r.id }); alert(`Complete file shared: ${j.files} documents, ${(j.final_size / 1048576).toFixed(1)} MB.${j.emailed ? " The client was emailed." : r.acct_email ? " (The email couldn't be sent; tell the client to sign in.)" : " This client has no email, so download the file and send it to them yourself."}`); openItem(r.id); }
      catch (e) { fz.disabled = false; fz.textContent = "Create & share complete file with client"; alert(e.message); }
    };
    const fd = $("#ikFinalDl"); if (fd) fd.onclick = async () => { fd.disabled = true; try { const x = await fetch("/api/intake/admin/final?id=" + encodeURIComponent(r.id), { headers: { "x-admin-key": KEY } }); if (!x.ok) throw new Error("Couldn't download it."); const url = URL.createObjectURL(await x.blob()); const a = document.createElement("a"); a.href = url; a.download = r.final_name || "complete-file.zip"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000); } catch (e) { alert(e.message); } fd.disabled = false; };
    const ds = $("#ikDestroy"); if (ds) ds.onclick = async () => {
      if (!confirm(r.partner_id ? `Permanently delete all ${docs.length} uploaded documents for ${name}? ${r.partner_downloads ? "The firm has downloaded the ZIP." : "The firm has NOT downloaded the ZIP yet."}` : `Permanently destroy all ${docs.length} uploaded documents for ${name}? The client consented to this. Their complete file is ${r.keep_file ? "kept (they asked WorkerPool to save it)" : "kept only until " + when(r.final_expires)}.`)) return;
      if (prompt("Type DESTROY to confirm") !== "DESTROY") return;
      ds.disabled = true; try { const j = await post("destroy", { id: r.id }); alert(`${j.destroyed} documents destroyed.${r.partner_id ? "" : " The client was told by email."}`); openItem(r.id); } catch (e) { ds.disabled = false; alert(e.message); }
    };
    const u = $("#ikUnlock"); if (u) u.onclick = async () => { if (!confirm("Unlock this form so the client can change answers and documents? It returns here as Updated when they resubmit.")) return; await post("unlock", { id: r.id }); openItem(r.id); };
    $("#ikUnread").onclick = async () => { await post("unseen", { id: r.id }); back(); };
    wireReq(r, form);
    wireRet(r);
    $("#ikDel").onclick = async () => { try { if (await delForm(r, name, docs.length)) back(); } catch (e) { alert("Couldn't delete it: " + e.message); } };
  }
  /* ---------- live status and messages (functions/_intake_live.js) ---------- */
  // Editing → the message pops up as a chat on the client's form page. Away / Filling → it's emailed (and pops up the next
  // time they open the form). Read receipts come from the pop-up.
  let liveT = null, LV = null, liveVia = null;
  function nudgeDraft(r, missing) {
    if (!missing.length) return "";
    return `To finish your form, please complete ${missing.length === 1 ? "this item" : "these " + missing.length + " items"}:\n${missing.slice(0, 40).map((x) => "- " + x).join("\n")}${missing.length > 40 ? `\n- and ${missing.length - 40} more` : ""}\n\nIf anything is unclear, reply and we'll help.`;
  }
  function stopLive() { clearInterval(liveT); liveT = null; LV = null; liveVia = null; }
  const autoVia = (p) => p === "editing" ? "chat" : "email";
  function drawLive() {
    const $ = (x) => body.querySelector(x); if (!$("#ikLive") || !LV) return;
    const p = LV.presence, via = liveVia || autoVia(p);
    $("#ikPres").innerHTML = p === "submitted" ? `<span class="ik-badge sub">Submitted</span><span class="ik-note">${esc(ago(LV.active_at))}</span>`
      : `${presBadge(p, LV.active_at)}<span class="ik-note">${p === "editing" ? "on the form right now · " : ""}${esc(ago(LV.active_at))} · ${LV.progress || 0}% done</span>`;
    const thr = $("#ikThr"), atEnd = thr.scrollHeight - thr.scrollTop - thr.clientHeight < 30;
    thr.innerHTML = (LV.msgs || []).map((m) => m.from === "admin"
      ? `<div class="ik-m a">${esc(m.body)}<small>${m.via === "email" ? (m.emailed ? "Emailed" : "Email not sent · waiting on their form page") : "Chat pop-up"} · ${when(m.created)} · ${m.read_at ? `<span class="rd">✓✓ Read ${when(m.read_at)}</span>` : "✓ Not read yet"}</small></div>`
      : `<div class="ik-m c">${esc(m.body)}<small>Client · ${when(m.created)}</small></div>`).join("");
    if (atEnd) thr.scrollTop = thr.scrollHeight;
    $("#ikNudgeGo").textContent = via === "chat" ? "Send chat (pops up on their screen)" : "Send email reminder";
    $("#ikNudgeAlt").textContent = via === "chat" ? "Email it instead" : "Pop it up on their form instead";
    $("#ikNudgeHow").textContent = via === "chat"
      ? (p === "editing" ? "The client is on the form now: this opens a chat pop-up on their screen. You'll see ✓✓ Read when they've seen it, and their reply appears here." : "Shows as a chat pop-up the next time they open the form, with a read receipt. Nothing is emailed.")
      : `The client is ${p === "editing" ? "on the form, but this is" : p === "away" ? "away (nothing for 5+ minutes), so this is" : "not on the form, so this is"} emailed with a link back to the form. It also pops up when they next open the form, and shows ✓✓ Read once they see it there.`;
  }
  async function liveTick(r) {
    if (!body.querySelector("#ikLive") || S.open !== r.id) { stopLive(); return; }
    if (document.hidden && LV) return;
    try { LV = await call("live?id=" + encodeURIComponent(r.id)); } catch (e) { return; }
    drawLive();
    if ((LV.msgs || []).some((m) => m.from === "client" && !m.admin_read) && !document.hidden) {
      post("msgs-seen", { id: r.id }).catch(() => {}); LV.msgs.forEach((m) => { if (m.from === "client") m.admin_read = m.admin_read || new Date().toISOString(); });
      const row = S.list && S.list.rows.find((x) => x.id === r.id); if (row) row.replies = 0; badge();
    }
  }
  function wireLive(r, missing) {
    const $ = (x) => body.querySelector(x);
    stopLive(); liveTick(r); liveT = setInterval(() => liveTick(r), 10000);
    const m = $("#ikNudgeMiss"); if (m) m.onclick = () => { $("#ikNudge").value = nudgeDraft(r, missing); $("#ikNudge").focus(); };
    $("#ikNudgeAlt").onclick = () => { const cur = liveVia || autoVia(LV ? LV.presence : "filling"); liveVia = cur === "chat" ? "email" : "chat"; drawLive(); };
    $("#ikNudgeGo").onclick = async (e) => {
      const b = e.target, text = $("#ikNudge").value.trim(), out = $("#ikNudgeMsg");
      if (!text) { out.textContent = "Write the message first."; return; }
      b.disabled = true; out.textContent = "Sending…";
      try {
        const j = await post("nudge", { id: r.id, body: text, via: liveVia || undefined });
        out.textContent = j.warn || (j.via === "chat" ? "Sent. It's popping up on their form page now." : "Emailed ✓ It will also pop up when they open the form.");
        $("#ikNudge").value = ""; LV = { ...(LV || {}), msgs: j.msgs, presence: j.presence }; liveVia = null; drawLive();
      } catch (err) { out.textContent = err.message; }
      b.disabled = false;
    };
  }
  function lifeCard(r, docs) {
    if (r.status !== "submitted" && !r.consent_at) return "";
    if (r.partner_id) return `<div class="wpa-card wide"><h3>Consent and documents (partner form)</h3>
      <dl class="ik-dl"><dt>Client consent</dt><dd>${r.consent_at ? `✓ Given ${when(r.consent_at)} (shared with ${esc(r.partner_firm || "the firm")})` : "Not given"}</dd>
        <dt>Firm downloaded the complete ZIP</dt><dd>${r.partner_downloads ? `${r.partner_downloads}×` : "Not yet"}</dd>
        <dt>Uploaded documents deleted</dt><dd>${r.docs_destroyed_at ? `✓ ${when(r.docs_destroyed_at)} (${r.docs_destroyed_count} files)` : "Not yet"}</dd></dl>
      ${r.consent_text ? `<details><summary class="ik-note" style="cursor:pointer">Exact consent wording the client agreed to</summary><p class="ik-note" style="white-space:pre-wrap">${esc(r.consent_text)}</p></details>` : ""}
      <div class="ik-acts">${!r.docs_destroyed_at && docs.length ? `<button class="ik-btn red" type="button" id="ikDestroy">Delete uploaded documents (${docs.length})</button>` : ""}</div>
      <p class="ik-note" style="margin:0">The firm downloads the complete file from its partner portal and can delete the documents once it has the ZIP. You keep master access to everything until then.</p></div>`;
    const keep = r.keep_file == null ? "–" : r.keep_file ? "<b>Yes</b> – keep the complete file in their account" : `<b>No</b> – remove the complete file ${r.final_expires ? "on " + when(r.final_expires) : "30 days after it's shared"}`;
    const step1 = r.final_key ? `✓ Shared ${when(r.final_at)} · ${kb(r.final_size)} · downloaded by client ${r.final_downloads || 0}×` : r.final_at ? `Shared ${when(r.final_at)}; since removed (client chose not to keep it)` : "Not yet";
    const step2 = r.docs_destroyed_at ? `✓ Destroyed ${when(r.docs_destroyed_at)} (${r.docs_destroyed_count} files)` : "Not yet";
    return `<div class="wpa-card wide"><h3>Consent, complete file and document destruction</h3>
      <dl class="ik-dl">
        <dt>Client consent</dt><dd>${r.consent_at ? `✓ Given ${when(r.consent_at)}` : "Not given (form not submitted)"}</dd>
        <dt>Save complete file with WorkerPool</dt><dd>${keep}${r.keep_changed && r.keep_changed !== r.consent_at ? ` <span class="ik-note">(changed ${when(r.keep_changed)})</span>` : ""}</dd>
        <dt>1. Complete file shared with client</dt><dd>${step1}</dd>
        <dt>2. Uploaded documents destroyed</dt><dd>${step2}</dd>
      </dl>
      ${r.consent_text ? `<details><summary class="ik-note" style="cursor:pointer">Exact consent wording the client agreed to</summary><p class="ik-note" style="white-space:pre-wrap">${esc(r.consent_text.replace(/ \| /g, "\n"))}</p></details>` : ""}
      <div class="ik-acts">
        ${r.consent_at && !r.docs_destroyed_at ? `<button class="ik-btn" type="button" id="ikFinal">${r.final_key ? "Rebuild & share complete file again" : "Create & share complete file with client"}</button>` : ""}
        ${r.final_key ? `<button class="ik-btn g" type="button" id="ikFinalDl">Download complete file</button>` : ""}
        ${r.final_key && !r.docs_destroyed_at && docs.length ? `<button class="ik-btn red" type="button" id="ikDestroy">Destroy uploaded documents (${docs.length})</button>` : ""}
      </div>
      <p class="ik-note" style="margin:0">Order: finish your work, then share the complete file (a ZIP with an answers summary PDF and every document in numbered folders), then destroy the uploaded documents. The client is emailed at each step.</p></div>`;
  }
  /* ---------- document requests: ask the client for particular documents with a link of their own ---------- */
  /* ---------- send sections back to the client ---------- */
  const RT = { open: ["Waiting for client", "edit"], done: ["Returned", "sub"], cancelled: ["Withdrawn", ""], replaced: ["Replaced", ""] };
  function retCard(r, form) {
    const T = S.item.returns || [], d = r.data, open = T.find((t) => t.status === "open");
    const canSend = (r.status === "submitted" || r.status === "editing") && !r.docs_destroyed_at;
    const docMiss = (S.item.missing || []).filter((x) => x.startsWith("Document: ")).length;
    const made = S.retMade && S.retMade.id === r.id ? S.retMade : null;
    const link = `${location.origin}/intake/?o=${r.id}`;
    const wa = `https://wa.me/${String((d.contact || {}).phone || r.acct_phone || "").replace(/[^\d]/g, "")}?text=${encodeURIComponent(`Please review the sections we sent back on your ${form.name} form: ${link}`)}`;
    return `<div class="wpa-card wide"><div class="ik-top"><h3>Send back to the client</h3>${canSend ? `<button class="ik-btn" type="button" id="retNew">${S.retOpen ? "Close" : open ? "Change what's sent back" : "+ Send sections back"}</button>` : ""}</div>
      <p class="ik-note" style="margin:0">After you review the form, pick whole sections, or only particular questions inside them, for the client to check, correct or complete. Their form unlocks with only those editable (plus any questions that follow from them); everything else stays locked as reviewed. They're emailed a link and press <b>Send back</b> when done.${canSend ? "" : " Available once the client has submitted (a partial submission is fine)."}</p>
      ${made ? `<div class="ik-link"><strong>Sent back${made.emailed ? ` · emailed to ${esc(r.acct_email)} ✓` : " · email not sent, share the link"}</strong>
        <div class="ik-url"><input readonly id="retLink" value="${esc(link)}"><button class="ik-btn" type="button" data-copy="retLink">Copy link</button><a class="ik-btn g" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a></div></div>` : ""}
      ${S.retOpen && canSend ? `<div class="ik-sec" id="retBox"><h4>1. What to send back</h4>
          <div id="retPick">${SB.pickerHtml(form, d, { picked: open ? open.sections : [], badge: "ik-badge edit", btn: "dl", docMiss })}</div>
          <h4 style="margin-top:14px">2. Ask new questions (optional)</h4>
          <p class="ik-note" style="margin:0 0 6px">Questions that aren't on the form. The client answers them in an <b>Additional questions</b> section; the answers show with the rest of the form and in the complete file.</p>
          <div id="retQs">${SB.questionsHtml({ btn: "dl" })}</div>
          <h4 style="margin-top:14px">3. Message</h4>
          <textarea class="ik-in" id="retMsg" rows="3" maxlength="2000" placeholder="What should they fix? e.g. Your travel history is missing your 2019 trip to the USA. Please add every trip in the last 10 years.">${esc(open && open.message || "")}</textarea>
          <div class="ik-acts" style="margin-top:8px;align-items:center"><label class="ik-note" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="retSend"${r.acct_email ? " checked" : " disabled"}> Email ${esc(r.acct_email || "the client")} a link</label>
            <button class="ik-btn" type="button" id="retGo">Send back to client</button></div><div class="ik-note" id="retErr"></div></div>` : ""}
      ${T.length ? T.map((t) => { const st = RT[t.status] || [t.status, ""];
        return `<div class="ik-sec"><div class="ik-top"><div><span class="ik-badge ${st[1]}">${esc(st[0])}</span> <b>${C.returnLabels(form, t.sections).length} part${C.returnLabels(form, t.sections).length === 1 ? "" : "s"}</b>
            <div class="ik-note">Sent ${when(t.created)}${t.emailed ? ` · emailed ${when(t.emailed)}` : ""}${t.done_at ? ` · ${t.status === "done" ? "returned" : "closed"} ${when(t.done_at)}` : ""}</div></div>
          ${t.status === "open" ? `<div class="ik-acts"><button class="dl" type="button" data-retcp="${esc(link)}">Copy link</button><a class="dl" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a><button class="dl" type="button" data-retre="${t.id}">Email reminder</button><button class="dl" type="button" data-retx="${t.id}">Withdraw</button></div>` : ""}</div>
          <ul style="margin:6px 0 0;padding-left:18px;font-size:.86rem">${C.returnLabels(form, t.sections).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
          ${t.message ? `<div class="ik-note" style="margin-top:6px">Message: ${esc(t.message)}</div>` : ""}</div>`; }).join("") : ""}</div>`;
  }
  function wireRet(r) {
    const $ = (x) => body.querySelector(x), again = async () => { S.item = await call("item?id=" + encodeURIComponent(r.id)); drawItem(); };
    const nb = $("#retNew"); if (nb) nb.onclick = () => { S.retOpen = !S.retOpen; S.retMade = null; drawItem(); if (S.retOpen) { const b = $("#retBox"); if (b) b.scrollIntoView({ behavior: "smooth", block: "nearest" }); } };
    const pick = $("#retPick"); if (pick) SB.pickerWire(pick);
    const qbox = $("#retQs"); if (qbox) SB.questionsWire(qbox, { btn: "dl" });
    const go = $("#retGo"); if (go) go.onclick = async () => {
      const sections = SB.pickerValue(pick), questions = SB.questionsValue(qbox);
      if (!sections.length && !questions.length) { $("#retErr").textContent = "Tick at least one section or question, or type a new question."; return; }
      go.disabled = true; go.textContent = "Sending…";
      try { const j = await post("return", { id: r.id, sections, questions, message: $("#retMsg").value, send: $("#retSend").checked });
        S.retOpen = false; S.retMade = { id: r.id, emailed: j.emailed }; await again();
        const row = S.list && S.list.rows.find((x) => x.id === r.id); if (row) { row.status = "editing"; row.ret_open = 1; }
      } catch (e) { go.disabled = false; go.textContent = "Send back to client"; $("#retErr").textContent = e.message; }
    };
    body.querySelectorAll("[data-retcp]").forEach((b) => b.onclick = () => copy(b.dataset.retcp, b));
    body.querySelectorAll('[data-copy="retLink"]').forEach((b) => b.onclick = () => copy($("#retLink").value, b));
    body.querySelectorAll("[data-retre]").forEach((b) => b.onclick = async () => { b.disabled = true; try { const j = await post("return-remind", { id: r.id, rid: b.dataset.retre }); alert(j.emailed ? "Reminder emailed ✓" : "The email couldn't be sent. Copy the link instead."); } catch (e) { alert(e.message); } b.disabled = false; });
    body.querySelectorAll("[data-retx]").forEach((b) => b.onclick = async () => { if (!confirm("Withdraw this send-back? The form locks again as submitted. Anything the client already changed in those sections stays saved.")) return; await post("return-cancel", { id: r.id, rid: b.dataset.retx }); again(); });
  }
  const RQ = { open: ["Waiting for client", "edit"], done: ["Received", "sub"], expired: ["Link expired", ""], cancelled: ["Withdrawn", ""] };
  function reqCard(r, form, docs) {
    const R = S.item.requests || [], d = r.data, label = (it) => it.l || ((form.docs.find((x) => x.k === it.k) || {}).l) || it.k;
    const sent = (q, it) => docs.filter((y) => y.doc_key === it.k && (y.req_id === q.id || (y.uploaded >= q.created))).length;
    const pickable = form.docs.filter((x) => !x.req && (C.when(x.if, d) || docs.some((y) => y.doc_key === x.k)));
    const have = new Set(docs.map((y) => y.doc_key)), email = r.acct_email;
    const made = S.reqMade && S.reqMade.id === r.id ? S.reqMade : null;
    const wa = (u) => `https://wa.me/${String((d.contact || {}).phone || r.acct_phone || "").replace(/[^\d]/g, "")}?text=${encodeURIComponent(`Please upload the documents we need for your ${form.name} file here: ${u}`)}`;
    return `<div class="wpa-card wide"><div class="ik-top"><h3>Document requests</h3><button class="ik-btn" type="button" id="rqNew">${S.reqOpen ? "Close" : "+ Request documents"}</button></div>
      <p class="ik-note" style="margin:0">Ask the client for particular documents. They get a secure link that opens without signing in and has one upload button per document. Files they send land in this form's documents (and in the complete file). They can also upload them from their form.</p>
      ${made ? `<div class="ik-link"><strong>Request created${made.emailed ? ` · emailed to ${esc(email)} ✓` : ""}</strong>
        <div class="ik-url"><input readonly id="rqLink" value="${esc(made.link)}"><button class="ik-btn" type="button" data-copy="rqLink">Copy link</button><a class="ik-btn g" href="${esc(wa(made.link))}" target="_blank" rel="noopener">WhatsApp</a></div></div>` : ""}
      ${S.reqOpen ? `<div class="ik-sec" id="rqBox"><h4>1. Documents on the form</h4>
          <div style="max-height:320px;overflow:auto;display:flex;flex-direction:column;gap:6px">${pickable.map((x) => `<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:start;font-size:.86rem">
            <input type="checkbox" data-rqk="${esc(x.k)}"${x.r && !have.has(x.k) ? " checked" : ""} style="margin-top:3px"><span>${esc(x.l)} ${have.has(x.k) ? `<span class="ik-badge sub">Has ${docs.filter((y) => y.doc_key === x.k).length}</span>` : x.r ? `<span class="ik-badge edit">Missing</span>` : ""}</span>
            <span></span><input class="ik-in" data-rqn="${esc(x.k)}" placeholder="Note for the client (optional), e.g. clearer colour scan, all pages" maxlength="300"></div>`).join("")}</div>
          <h4 style="margin-top:14px">2. Other documents not on the form</h4>
          <div id="rqOther" style="display:flex;flex-direction:column;gap:6px">${otherRow()}</div>
          <div><button class="dl" type="button" id="rqAdd">+ Add another document</button></div>
          <h4 style="margin-top:14px">3. Message and link</h4>
          <textarea class="ik-in" id="rqMsg" rows="2" maxlength="2000" placeholder="Message to the client (optional), e.g. IRCC asked for these in a procedural fairness letter. Please send by Friday."></textarea>
          <div class="ik-acts" style="margin-top:8px;align-items:center"><label class="ik-note" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="rqSend"${email ? " checked" : " disabled"}> Email the link to ${esc(email || "the client (no email on file)")}</label>
            <label class="ik-note">Link works for <select class="ik-in" id="rqDays" style="width:auto">${[7, 14, 30, 60, 90].map((n) => `<option${n === 30 ? " selected" : ""}>${n}</option>`).join("")}</select> days</label>
            <button class="ik-btn" type="button" id="rqGo">Create request</button></div><div class="ik-note" id="rqErr"></div></div>` : ""}
      ${R.length ? R.map((q) => { const st = RQ[q.status] || [q.status, ""], got = q.items.filter((it) => sent(q, it)).length;
        return `<div class="ik-sec"><div class="ik-top"><div><span class="ik-badge ${st[1]}">${esc(st[0])}</span> <b>${got}/${q.items.length} received</b>
            <div class="ik-note">Created ${when(q.created)}${q.status === "open" ? ` · link works until ${when(q.expires)}` : ""} · opened ${q.opens ? q.opens + "×, last " + when(q.last_open) : "not yet"}${q.sent_back ? ` · client pressed Send ${when(q.sent_back)}` : ""}${q.emailed ? ` · emailed ${when(q.emailed)}` : ""}</div></div>
          <div class="ik-acts">${q.status === "open" ? `<button class="dl" type="button" data-rqcp="${esc(location.origin + "/intake/?r=" + q.token)}">Copy link</button><a class="dl" href="${esc(wa(location.origin + "/intake/?r=" + q.token))}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
            <button class="dl" type="button" data-rqre="${q.id}">${q.status === "open" ? "Email reminder" : "Reopen & email"}</button>${q.status === "open" ? `<button class="dl" type="button" data-rqdone="${q.id}">Mark received</button><button class="dl" type="button" data-rqx="${q.id}">Withdraw</button>` : ""}</div></div>
          ${q.message ? `<div class="ik-note" style="margin-top:6px">Message: ${esc(q.message)}</div>` : ""}
          <ul style="margin:8px 0 0;padding-left:18px;font-size:.86rem">${q.items.map((it) => { const n = sent(q, it); return `<li>${n ? "✓" : "○"} ${esc(label(it))}${it.note ? ` <span class="ik-note">(${esc(it.note)})</span>` : ""}${n ? ` <span class="ik-note">· ${n} file${n === 1 ? "" : "s"}</span>` : ""}</li>`; }).join("")}</ul></div>`; }).join("")
        : `<span class="ik-note">No requests yet.</span>`}</div>`;
  }
  const otherRow = () => `<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px" data-rqo><input class="ik-in" data-rqol placeholder="Document name, e.g. Updated employment letter (2026)" maxlength="200"><input class="ik-in" data-rqon placeholder="Note for the client (optional)" maxlength="300"></div>`;
  function wireReq(r, form) {
    const $ = (x) => body.querySelector(x), again = async () => { S.item = await call("item?id=" + encodeURIComponent(r.id)); drawItem(); };
    $("#rqNew").onclick = () => { S.reqOpen = !S.reqOpen; S.reqMade = null; drawItem(); if (S.reqOpen) { const b = $("#rqBox"); if (b) b.scrollIntoView({ behavior: "smooth", block: "nearest" }); } };
    const add = $("#rqAdd"); if (add) add.onclick = () => $("#rqOther").insertAdjacentHTML("beforeend", otherRow());
    const go = $("#rqGo"); if (go) go.onclick = async () => {
      const items = [...body.querySelectorAll("[data-rqk]:checked")].map((c) => ({ k: c.dataset.rqk, note: (body.querySelector(`[data-rqn="${CSS.escape(c.dataset.rqk)}"]`) || {}).value || "" }));
      body.querySelectorAll("[data-rqo]").forEach((row) => { const l = row.querySelector("[data-rqol]").value.trim(); if (l) items.push({ l, note: row.querySelector("[data-rqon]").value.trim() }); });
      if (!items.length) { $("#rqErr").textContent = "Tick at least one document or type the name of another one."; return; }
      go.disabled = true; go.textContent = "Creating…";
      try { const j = await post("request", { id: r.id, items, message: $("#rqMsg").value, send: $("#rqSend").checked, days: $("#rqDays").value });
        S.reqOpen = false; S.reqMade = { id: r.id, link: j.link, emailed: j.emailed }; await again(); const l = $("#rqLink"); if (l) { l.select(); copy(l.value); }
        if ($("#rqSend") && !j.emailed) alert("Request created, but the email couldn't be sent. Copy the link instead.");
      } catch (e) { go.disabled = false; go.textContent = "Create request"; $("#rqErr").textContent = e.message; }
    };
    body.querySelectorAll("[data-rqcp]").forEach((b) => b.onclick = () => copy(b.dataset.rqcp, b));
    body.querySelectorAll("#rqLink").forEach(() => body.querySelectorAll('[data-copy="rqLink"]').forEach((b) => b.onclick = () => copy($("#rqLink").value, b)));
    body.querySelectorAll("[data-rqre]").forEach((b) => b.onclick = async () => { b.disabled = true; try { const j = await post("request-resend", { id: r.id, rid: b.dataset.rqre }); alert(j.emailed ? "Emailed ✓ The link works for another 30 days." : "Reopened, but the email couldn't be sent. Copy the link instead."); await again(); } catch (e) { b.disabled = false; alert(e.message); } });
    body.querySelectorAll("[data-rqdone]").forEach((b) => b.onclick = async () => { await post("request-done", { id: r.id, rid: b.dataset.rqdone }); again(); });
    body.querySelectorAll("[data-rqx]").forEach((b) => b.onclick = async () => { if (!confirm("Withdraw this request? The link stops working. Files already sent stay.")) return; await post("request-cancel", { id: r.id, rid: b.dataset.rqx }); again(); });
  }
  const prefix = (form, d) => { const i = form.docs.findIndex((x) => x.k === d.doc_key); return (i >= 0 ? String(i + 1).padStart(2, "0") + "-" + d.doc_key + "-" : ""); };
  async function getFile(id, name, view) {
    const w = view ? window.open("", "_blank") : null;
    const r = await fetch(`/api/intake/admin/doc?id=${encodeURIComponent(id)}${view ? "&view=1" : ""}`, { headers: { "x-admin-key": KEY } });
    if (!r.ok) { if (w) w.close(); let j = {}; try { j = await r.json(); } catch (e) {} throw new Error(j.error || "Couldn't open the file."); }
    const url = URL.createObjectURL(await r.blob());
    if (w) { w.location.href = url; } else { const a = document.createElement("a"); a.href = url; a.download = name || "document"; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
  function printView(r, form, A, docs, name) {
    const w = window.open("", "_blank"); if (!w) return alert("Allow pop-ups to print.");
    const tbl = (p) => `<table>${p.map(([l, v]) => `<tr><th>${esc(l)}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(name)} – ${esc(form.name)}</title><style>
      body{font:13px/1.45 system-ui,sans-serif;color:#111;margin:28px}h1{font-size:20px;margin:0}h2{font-size:14px;margin:18px 0 6px;padding-bottom:3px;border-bottom:2px solid #24514b;color:#24514b;text-transform:uppercase;letter-spacing:.04em}
      table{width:100%;border-collapse:collapse;margin-bottom:6px}th,td{text-align:left;vertical-align:top;padding:4px 6px;border-bottom:1px solid #ddd}th{width:45%;font-weight:500;color:#555}td{white-space:pre-wrap}
      .n{font-weight:700;margin-top:8px}.m{color:#555}@media print{body{margin:12mm}h2{break-after:avoid}tr{break-inside:avoid}}</style></head><body>
      <h1>${esc(name)}</h1><div class="m">${esc(form.name)} · Submitted ${esc(when(r.submitted))} · Account ${esc(r.acct_name)}, ${esc(r.acct_email)}, ${esc(r.acct_phone)}</div>
      ${A.map((s) => `<h2>${esc(s.title)}</h2>${s.reps ? (s.reps.length ? s.reps.map((p, i) => `<div class="n">${i + 1}.</div>${tbl(p)}`).join("") : "<p>None</p>") : tbl(s.pairs)}`).join("")}
      <h2>Documents</h2>${tbl(form.docs.filter((d) => docs.some((x) => x.doc_key === d.k)).map((d) => [d.l, docs.filter((x) => x.doc_key === d.k).map((x) => x.name).join("\n")]))}
      <p class="m">Confidential client information. WorkerPool.</p><script>onload=()=>print()<\/script></body></html>`);
    w.document.close();
  }
  async function back() { stopLive(); S.open = null; S.sent = null; S.item = null; body.innerHTML = `<div class="wpa-empty">Loading…</div>`; try { S.list = await call("list"); } catch (e) {} draw(); badge(); }
  function leave() { stopLive(); S.open = null; S.sent = null; S.item = null; }

  function focus(id) { S.sent = null; S.open = id; S.item = null; }   // CRM → open this form when the tab loads
  window.WPIntake = { load, badge, leave, focus };
})();
try { const k = sessionStorage.getItem("wp_admin"); if (k) window.WPIntake.badge(k); } catch (e) {}
