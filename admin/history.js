/* Admin → Client history. One page per client with their complete history:
   name → each file's submission date and documents → link to the complete submitted file → status updates →
   the response with its letter → the client's documents (permits, passports, request letters) with expiry dates.
   Alerts: expiring documents, deadlines on request letters, and a prompt to check each pending file's status every
   few weeks. Uploaded PDFs are read automatically (dates, numbers, decision); scanned ones use Workers AI if connected.
   Loaded by admin/index.html; the API is functions/api/history/[[path]].js; rules are in assets/history-rules.js. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
  const dt = (d) => d ? new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }) : "–";
  let KEY = "", body = null, R = null, bIv = null;
  const S = { data: null, view: "home", cur: null, q: "", filter: "all", events: [], blobs: new Map(), ai: null };
  const rules = async () => (R ||= await import("/assets/history-rules.js?v=2"));
  const iso = () => R.today().toISOString().slice(0, 10);
  const daysTo = (d) => R.days(d, R.today());

  const css = `
.fh{display:flex;flex-direction:column;gap:14px}
.fh-top{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.fh-top input{flex:1;min-width:200px}
.fh-in{font:inherit;font-size:.9rem;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%}
.fh-btn{font:inherit;font-weight:600;font-size:.84rem;padding:8px 14px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none;white-space:nowrap}
.fh-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.fh-btn.s{padding:5px 11px;font-size:.78rem}
.fh-btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.fh-btn:disabled{opacity:.5;cursor:not-allowed}
.fh-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px;min-width:0}
.fh-card h3{margin:0;font-family:var(--display);font-size:1.02rem}
.fh-card h4{margin:0;font-size:.78rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.fh-al{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
@media (max-width:980px){.fh-al{grid-template-columns:1fr}}
.fh-al .fh-card{border-top:4px solid var(--line)}
.fh-al .red{border-top-color:#c0392b}.fh-al .amber{border-top-color:#d08a2c}.fh-al .blue{border-top-color:#3b78b8}
.fh-a{display:flex;flex-direction:column;gap:3px;padding:8px 0;border-top:1px solid var(--line)}
.fh-a:first-of-type{border-top:0}
.fh-a b{cursor:pointer;color:var(--accent)}
.fh-a small{color:var(--muted);font-size:.78rem}
.fh-a .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:3px}
.fh-tbl{width:100%;border-collapse:collapse;font-size:.86rem}
.fh-tbl th{text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);padding:8px;border-bottom:1px solid var(--line)}
.fh-tbl td{padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.fh-tbl tr[data-c]{cursor:pointer}.fh-tbl tr[data-c]:hover td{background:var(--accent-soft)}
.fh-pill{display:inline-block;font-size:.72rem;font-weight:700;padding:2px 9px;border-radius:999px;background:var(--accent-soft);color:var(--fg);white-space:nowrap}
.fh-pill.approved{background:#d7efe0;color:#1e6b3e}.fh-pill.refused,.fh-pill.returned{background:#f6dcd8;color:#9c2f22}.fh-pill.withdrawn{background:#e6e6e6;color:#555}
.fh-pill.req{background:#fbe9d3;color:#8a5212}
.fh-pill.red{background:#c0392b;color:#fff}.fh-pill.amber{background:#f3d9a8;color:#6d4810}.fh-pill.ok{background:#d7efe0;color:#1e6b3e}.fh-pill.mute{background:transparent;border:1px solid var(--line);color:var(--muted)}
@media (prefers-color-scheme:dark){.fh-pill.approved,.fh-pill.ok{background:#1f3b2b;color:#8fd3a8}.fh-pill.refused,.fh-pill.returned{background:#41231f;color:#f0a497}.fh-pill.amber,.fh-pill.req{background:#3d2f17;color:#f0c987}}
.fh-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}
.fh-head h2{margin:0;font-family:var(--display);font-size:1.45rem}
.fh-meta{display:flex;gap:6px 16px;flex-wrap:wrap;font-size:.84rem;color:var(--muted)}
.fh-meta b{color:var(--fg);font-weight:600}
.fh-file{border:1px solid var(--line);border-radius:14px;overflow:hidden}
.fh-file>header{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:12px 14px;background:var(--bg);border-bottom:1px solid var(--line)}
.fh-file>header b{font-size:1rem}
.fh-steps{display:flex;flex-direction:column}
.fh-step{display:grid;grid-template-columns:30px 170px minmax(0,1fr);gap:10px;padding:12px 14px;border-top:1px solid var(--line);align-items:start}
.fh-step:first-child{border-top:0}
@media (max-width:700px){.fh-step{grid-template-columns:30px 1fr}.fh-step>div:last-child{grid-column:2}}
.fh-step .n{width:26px;height:26px;border-radius:50%;background:var(--accent-soft);color:var(--accent);display:grid;place-items:center;font-weight:700;font-size:.8rem}
.fh-step .n.done{background:var(--accent);color:var(--surface)}
.fh-step .l{font-weight:700;font-size:.86rem;padding-top:3px}
.fh-step .v{display:flex;flex-direction:column;gap:6px;font-size:.88rem;min-width:0}
.fh-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.fh-doc{font:inherit;font-size:.82rem;display:inline-flex;gap:6px;align-items:center;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:9px;padding:5px 9px;cursor:pointer;max-width:100%}
.fh-doc span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fh-muted{color:var(--muted);font-size:.82rem}
.fh-tl{display:flex;flex-direction:column}
.fh-ev{display:grid;grid-template-columns:110px 1fr auto;gap:10px;padding:8px 0;border-top:1px dashed var(--line);font-size:.86rem}
.fh-ev:first-child{border-top:0}
.fh-ev time{color:var(--muted);font-size:.8rem}
.fh-ev .k{font-size:.7rem;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--accent);margin-right:6px}
.fh-modal{position:fixed;inset:0;background:rgba(10,20,20,.45);z-index:8000;display:flex;align-items:flex-start;justify-content:center;padding:5vh 14px;overflow-y:auto}
.fh-dlg{background:var(--surface);color:var(--fg);border-radius:16px;padding:18px;width:min(680px,100%);display:flex;flex-direction:column;gap:12px;box-shadow:0 20px 60px rgba(0,0,0,.3)}
.fh-dlg h3{margin:0;font-family:var(--display)}
.fh-form{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media (max-width:560px){.fh-form{grid-template-columns:1fr}}
.fh-form label{display:flex;flex-direction:column;gap:4px;font-size:.76rem;font-weight:600;color:var(--muted)}
.fh-form .w{grid-column:1/-1}
.fh-form .cb{flex-direction:row;align-items:center;gap:8px;color:var(--fg);font-weight:500;font-size:.86rem}
.fh-read{background:var(--accent-soft);border-radius:10px;padding:10px 12px;font-size:.86rem}
.fh-err{color:#b3412e;font-size:.84rem;min-height:1em}
.fh-drop{border:2px dashed var(--line);border-radius:12px;padding:18px;text-align:center;color:var(--muted);cursor:pointer}
.fh-drop.on{border-color:var(--accent);background:var(--accent-soft)}`;
  const addCss = () => { if (document.getElementById("fhCss")) return; const s = document.createElement("style"); s.id = "fhCss"; s.textContent = css; document.head.appendChild(s); };

  async function api(path, opts = {}) {
    const r = await fetch("/api/history/" + path, { ...opts, headers: { "x-admin-key": KEY, ...(typeof opts.body === "string" ? { "content-type": "application/json" } : {}), ...(opts.headers || {}) } });
    if (r.status === 401) throw new Error("Admin key expired. Unlock again.");
    const j = await r.json().catch(() => ({ ok: false, error: "Network problem." }));
    if (!j.ok) throw new Error(j.error || "Request failed.");
    return j;
  }
  const post = (path, d) => api(path, { method: "POST", body: JSON.stringify(d) });
  async function refresh() { await rules(); S.data = await api("all"); badge(); }
  const $ = (s) => body && body.querySelector(s);
  const client = (id) => S.data.clients.find((c) => c.id === id);
  const filesOf = (id) => S.data.files.filter((f) => f.client_id === id).sort((a, b) => ((b.submitted || b.created) > (a.submitted || a.created) ? 1 : -1));
  const docsOf = (id) => S.data.docs.filter((d) => d.client_id === id);
  const allAlerts = () => R.alerts(S.data.clients, S.data.files, S.data.docs);

  function badge() {
    const t = document.getElementById("fhTab"); if (!t || !S.data || !R) return;
    const a = allAlerts().filter((x) => x.level !== "amber" || x.n <= 30);
    t.textContent = "Client history" + (a.length ? ` (${a.length})` : "");
  }

  /* ---------- small modal ---------- */
  function modal(title, html, mount) {
    const m = document.createElement("div"); m.className = "fh-modal";
    m.innerHTML = `<div class="fh-dlg" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${html}</div>`;
    const close = () => { m.remove(); document.removeEventListener("keydown", key); };
    const key = (e) => { if (e.key === "Escape") close(); };
    m.addEventListener("mousedown", (e) => { if (e.target === m) close(); }); document.addEventListener("keydown", key);
    document.body.appendChild(m); mount(m.querySelector(".fh-dlg"), close);
    const f = m.querySelector("input:not([type=hidden]):not([type=file]),select,textarea"); if (f) setTimeout(() => f.focus(), 30);
    return close;
  }
  const opt = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(l)}</option>`).join("");

  /* ---------- home: alerts + every client ---------- */
  function home() {
    S.view = "home"; S.cur = null; history.replaceState(null, "", "#history");
    const al = allAlerts(), col = (lv, title, empty) => {
      const xs = al.filter((a) => a.level === lv);
      return `<div class="fh-card ${lv}"><h3>${title} <span class="fh-muted">${xs.length || ""}</span></h3>${xs.length ? xs.slice(0, 40).map(alertHTML).join("") : `<div class="fh-muted">${empty}</div>`}</div>`;
    };
    const q = S.q.trim().toLowerCase();
    const rows = S.data.clients.filter((c) => !q || [c.name, c.phone, c.email, c.uci, c.rcic, ...filesOf(c.id).map((f) => [f.title, f.app_no].join(" "))].join(" ").toLowerCase().includes(q))
      .filter((c) => S.filter === "all" || (S.filter === "pending" ? filesOf(c.id).some((f) => !R.FINAL.has(f.status)) : al.some((a) => a.client_id === c.id)));
    body.innerHTML = `<div class="fh">
      <div class="fh-al">${col("red", "Act now", "Nothing urgent.")}${col("amber", "Coming up", "No expiries in the next few months.")}${col("blue", "Check file status", "No status checks due.")}</div>
      <div class="fh-card"><div class="fh-top"><button class="fh-btn" type="button" id="fhNew">+ New client</button>
        <input class="fh-in" id="fhQ" type="search" placeholder="Search name, phone, UCI, application number…" value="${esc(S.q)}">
        <select class="fh-in" id="fhF" style="width:auto">${opt([["all", "All clients"], ["pending", "Files still pending"], ["alerts", "Has alerts"]], S.filter)}</select>
        <button class="fh-btn g" type="button" id="fhMail" title="Sends today's alerts to your admin email now (it also goes out every morning)">Email me the alerts</button></div>
        ${rows.length ? `<div style="overflow-x:auto"><table class="fh-tbl"><thead><tr><th>Client</th><th>Latest file</th><th>Submitted</th><th>Status</th><th>Next expiry</th><th>Alerts</th></tr></thead><tbody>
        ${rows.map((c) => { const f = filesOf(c.id)[0], ds = docsOf(c.id).filter((d) => d.kind === "document" && d.expires && !d.alert_off).sort((a, b) => (a.expires > b.expires ? 1 : -1)), nx = ds.find((d) => d.expires >= iso()), n = al.filter((a) => a.client_id === c.id);
          return `<tr data-c="${esc(c.id)}"><td><b>${esc(c.name)}</b>${c.uci ? `<br><small class="fh-muted">UCI ${esc(c.uci)}</small>` : ""}</td><td>${f ? esc(f.title || R.catLabel(f.category)) + (f.app_no ? `<br><small class="fh-muted">${esc(f.app_no)}</small>` : "") : '<span class="fh-muted">No files yet</span>'}</td>
          <td>${f ? dt(f.submitted) : "–"}</td><td>${f ? statusPill(f) : "–"}</td><td>${nx ? `${esc(nx.doc_type)}<br><small class="fh-muted">${dt(nx.expires)} · ${daysTo(nx.expires)} days</small>` : "–"}</td>
          <td>${n.length ? n.map((a) => `<span class="fh-pill ${a.level === "blue" ? "" : a.level}">${a.kind === "check" ? "Check" : a.kind === "late" ? "Late" : a.n < 0 ? "Expired" : a.n + "d"}</span>`).join(" ") : ""}</td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="wpa-empty">${S.data.clients.length ? "No clients match." : "No clients yet. Click <b>+ New client</b> to start a client's history."}</div>`}</div></div>`;
    $("#fhNew").onclick = () => clientForm();
    $("#fhQ").oninput = (e) => { S.q = e.target.value; const p = e.target.selectionStart; home(); const i = $("#fhQ"); i.focus(); i.setSelectionRange(p, p); };
    $("#fhF").onchange = (e) => { S.filter = e.target.value; home(); };
    $("#fhMail").onclick = async (e) => { const b = e.target; b.disabled = true; try { const j = await post("digest", {}); b.textContent = j.sent ? `Sent (${j.alerts}) ✓` : j.alerts ? "Couldn't send" : "Nothing to send"; } catch (x) { b.textContent = x.message; } };
    body.querySelectorAll("tr[data-c]").forEach((tr) => tr.onclick = () => openClient(tr.dataset.c));
    wireAlerts(body);
  }
  function alertHTML(a) {
    return `<div class="fh-a"><span><b data-open="${esc(a.client_id)}">${esc(a.client)}</b> · ${esc(a.text)}</span>${a.tip ? `<small>${esc(a.tip)}</small>` : ""}
      <div class="acts">${a.kind === "check" || a.kind === "late" ? `<button class="fh-btn s" type="button" data-chk="${esc(a.id)}">Checked: no change</button><button class="fh-btn s g" type="button" data-st="${esc(a.id)}">Update status</button>`
        : `<button class="fh-btn s g" type="button" data-open="${esc(a.client_id)}">Open</button><button class="fh-btn s g" type="button" data-off="${esc(a.id)}" title="Stop alerting about this document">Stop alert</button>`}</div></div>`;
  }
  function wireAlerts(root) {
    root.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => openClient(b.dataset.open));
    root.querySelectorAll("[data-chk]").forEach((b) => b.onclick = () => checkedForm(b.dataset.chk));
    root.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => statusForm(b.dataset.st));
    root.querySelectorAll("[data-off]").forEach((b) => b.onclick = async () => { const d = S.data.docs.find((x) => x.id === b.dataset.off); if (!d) return; b.disabled = true;
      try { await post("doc-save", { ...d, alert_off: true }); await reload(); } catch (x) { alert(x.message); } });
  }
  const statusPill = (f) => `<span class="fh-pill ${R.FINAL.has(f.status) ? f.status : ["biometrics", "medical", "docs", "pfl", "passport"].includes(f.status) ? "req" : ""}">${esc(R.stLabel(f.status))}</span>`;
  async function reload() { await refresh(); if (S.view === "client" && client(S.cur)) await openClient(S.cur, true); else home(); }

  /* ---------- one client ---------- */
  async function openClient(id, keepScroll) {
    const y = window.scrollY;
    S.view = "client"; S.cur = id; history.replaceState(null, "", "#history/" + id);
    const c = client(id); if (!c) return home();
    try { S.events = (await api("events?id=" + encodeURIComponent(id))).rows; } catch (e) { S.events = []; }
    const files = filesOf(id), docs = docsOf(id), al = allAlerts().filter((a) => a.client_id === id);
    const own = docs.filter((d) => d.kind === "document").sort((a, b) => ((a.expires || "9999") > (b.expires || "9999") ? 1 : -1));
    body.innerHTML = `<div class="fh">
      <div><button class="fh-btn g" type="button" id="fhBack">← All clients</button></div>
      <div class="fh-card"><div class="fh-head"><div><h2>${esc(c.name)}</h2><div class="fh-meta">
        ${c.phone ? `<span>📞 <b>${esc(c.phone)}</b></span>` : ""}${c.email ? `<span>✉️ <b>${esc(c.email)}</b></span>` : ""}${c.uci ? `<span>UCI <b>${esc(c.uci)}</b></span>` : ""}
        ${c.dob ? `<span>Born <b>${dt(c.dob)}</b></span>` : ""}${c.country ? `<span>${esc(c.country)}</span>` : ""}${c.rcic ? `<span>Representative <b>${esc(c.rcic)}</b></span>` : ""}
        <span>${files.length} file${files.length === 1 ? "" : "s"} · ${own.length} document${own.length === 1 ? "" : "s"}</span></div>${c.notes ? `<p class="fh-muted" style="margin:8px 0 0;white-space:pre-wrap">${esc(c.notes)}</p>` : ""}</div>
        <div class="fh-row"><button class="fh-btn" type="button" id="fhAddFile">+ Add file</button><button class="fh-btn g" type="button" id="fhAddDoc">⬆ Upload document</button><button class="fh-btn g" type="button" id="fhEditC">Edit</button></div></div>
        ${al.length ? `<div>${al.map(alertHTML).join("")}</div>` : ""}</div>
      <div class="fh-card"><h3>Files</h3>${files.length ? files.map(fileHTML).join("") : `<div class="fh-muted">No files yet. Click <b>+ Add file</b> and enter the submission date.</div>`}</div>
      <div class="fh-card"><div class="fh-head"><h3>Documents</h3><button class="fh-btn s g" type="button" id="fhAddDoc2">⬆ Upload document</button></div>
        ${own.length ? `<div style="overflow-x:auto"><table class="fh-tbl"><thead><tr><th>Document</th><th>Number</th><th>Issued</th><th>Expires / due</th><th>File</th><th></th></tr></thead><tbody>${own.map(docRow).join("")}</tbody></table></div>`
          : `<div class="fh-muted">Upload permits, visas, passports and request letters. Their expiry or due dates drive the alerts.</div>`}</div>
      <div class="fh-card"><div class="fh-head"><h3>Complete history</h3><button class="fh-btn s g" type="button" id="fhNote">+ Add note</button></div>
        <div class="fh-tl">${S.events.length ? S.events.map((e) => `<div class="fh-ev"><time>${dt(e.at)}</time><span><span class="k">${esc({ submitted: "Submitted", status: "Status", response: "Response", check: "Checked", doc: "Document", note: "Note", client: "Client" }[e.kind] || e.kind)}</span>${esc(e.text)}${e.file_id ? ` <small class="fh-muted">· ${esc((S.data.files.find((f) => f.id === e.file_id) || {}).title || "")}</small>` : ""}</span>${e.kind === "note" ? `<button class="fh-btn s g" type="button" data-delev="${e.id}" aria-label="Delete note">✕</button>` : "<span></span>"}</div>`).join("") : `<div class="fh-muted">Nothing yet.</div>`}</div></div>
      <div><button class="fh-btn red s" type="button" id="fhDelC">Delete client and all their files</button></div></div>`;
    if (keepScroll) window.scrollTo(0, y); else window.scrollTo(0, 0);
    $("#fhBack").onclick = home;
    $("#fhEditC").onclick = () => clientForm(c);
    $("#fhAddFile").onclick = () => fileForm({ client_id: id });
    $("#fhAddDoc").onclick = $("#fhAddDoc2").onclick = () => uploadForm({ client_id: id, kind: "document" });
    $("#fhNote").onclick = () => noteForm(id);
    $("#fhDelC").onclick = async () => { if (!confirm(`Delete ${c.name} with every file, document and note? This can't be undone.`)) return; try { await post("client-delete", { id }); await refresh(); home(); } catch (x) { alert(x.message); } };
    body.querySelectorAll("[data-delev]").forEach((b) => b.onclick = async () => { if (!confirm("Delete this note?")) return; await post("event-delete", { id: b.dataset.delev }); reload(); });
    body.querySelectorAll("[data-dl]").forEach((b) => b.onclick = () => download(b.dataset.dl, b.dataset.name, b.dataset.view === "1"));
    body.querySelectorAll("[data-up]").forEach((b) => b.onclick = () => uploadForm({ client_id: id, file_id: b.dataset.file, kind: b.dataset.up }));
    body.querySelectorAll("[data-fedit]").forEach((b) => b.onclick = () => fileForm(S.data.files.find((f) => f.id === b.dataset.fedit)));
    body.querySelectorAll("[data-fchk]").forEach((b) => b.onclick = () => checkedForm(b.dataset.fchk));
    body.querySelectorAll("[data-fnext]").forEach((b) => b.onclick = () => nextForm(b.dataset.fnext));
    body.querySelectorAll("[data-fst]").forEach((b) => b.onclick = () => statusForm(b.dataset.fst, b.dataset.final === "1"));
    body.querySelectorAll("[data-dedit]").forEach((b) => b.onclick = () => docForm(S.data.docs.find((d) => d.id === b.dataset.dedit)));
    wireAlerts(body.querySelector(".fh-card"));
  }
  function docBtn(d) {
    if (!d.has_file) return `<span class="fh-doc" style="cursor:default">${esc(d.doc_type)} (no file)</span>`;
    return `<button class="fh-doc" type="button" data-dl="${esc(d.id)}" data-name="${esc(d.name)}" data-view="1" title="Open ${esc(d.name)}">📄 <span>${esc(d.label || d.name)}</span> <small class="fh-muted">${kb(d.size)}</small></button>`;
  }
  function fileHTML(f) {
    const docs = S.data.docs.filter((d) => d.file_id === f.id), of = (k) => docs.filter((d) => d.kind === k);
    const since = f.submitted ? -daysTo(f.submitted) : null, final = R.FINAL.has(f.status), linked = docs.filter((d) => d.kind === "document");
    const nextN = f.next_check ? daysTo(f.next_check) : null;
    return `<div class="fh-file"><header><div><b>${esc(f.title || R.catLabel(f.category))}</b> ${statusPill(f)}<div class="fh-meta"><span>${esc(R.catLabel(f.category))}${f.app_no ? ` · Application <b>${esc(f.app_no)}</b>` : ""}${f.method ? " · " + esc(f.method) : ""}</span></div></div>
      <div class="fh-row"><button class="fh-btn s g" type="button" data-fedit="${esc(f.id)}">Edit file</button></div></header>
      <div class="fh-steps">
        <div class="fh-step"><span class="n ${f.submitted ? "done" : ""}">1</span><span class="l">Submitted</span><div class="v">
          <span>${f.submitted ? `<b>${dt(f.submitted)}</b> <span class="fh-muted">· ${since === 0 ? "today" : since + " day" + (since === 1 ? "" : "s") + " ago"}</span>` : '<span class="fh-muted">No submission date yet</span>'}</span>
          <div class="fh-row">${of("submission").map(docBtn).join("")}<button class="fh-btn s g" type="button" data-up="submission" data-file="${esc(f.id)}">⬆ Submission document</button></div>
          <span class="fh-muted">Submission confirmation, payment receipt or acknowledgement of receipt.</span></div></div>
        <div class="fh-step"><span class="n ${f.file_link || of("complete").length ? "done" : ""}">2</span><span class="l">Complete submitted file</span><div class="v">
          <div class="fh-row">${f.file_link ? `<a class="fh-btn s" href="${esc(f.file_link)}" target="_blank" rel="noopener noreferrer">Open complete file ↗</a>` : ""}${of("complete").map(docBtn).join("")}
          <button class="fh-btn s g" type="button" data-up="complete" data-file="${esc(f.id)}">⬆ Upload complete file</button>${f.file_link ? "" : `<button class="fh-btn s g" type="button" data-fedit="${esc(f.id)}">+ Add link</button>`}</div></div></div>
        <div class="fh-step"><span class="n ${final ? "done" : ""}">3</span><span class="l">Status</span><div class="v">
          <span>${statusPill(f)} ${f.status_date ? `<span class="fh-muted">since ${dt(f.status_date)}</span>` : ""}</span>
          ${final ? "" : `<span class="fh-muted">${nextN == null ? "No check-in scheduled (add a submission date)." : nextN <= 0 ? `<b style="color:#3b78b8">Status check due${nextN < 0 ? " since " + dt(f.next_check) : " today"}.</b>` : `Next status check ${dt(f.next_check)} (in ${nextN} days, every ${f.follow_days} days).`}${f.expected ? ` Expected decision by ${dt(f.expected)}.` : ""}</span>
          <div class="fh-row"><button class="fh-btn s" type="button" data-fchk="${esc(f.id)}">Checked: no change</button><button class="fh-btn s g" type="button" data-fnext="${esc(f.id)}">Change check date</button><button class="fh-btn s g" type="button" data-fst="${esc(f.id)}">Update status</button></div>`}</div></div>
        <div class="fh-step"><span class="n ${final ? "done" : ""}">4</span><span class="l">Response</span><div class="v">
          ${final ? `<span><span class="fh-pill ${f.decision}">${esc(R.stLabel(f.decision))}</span> <b>${dt(f.decision_date)}</b>${f.submitted && f.decision_date ? ` <span class="fh-muted">· ${R.days(f.decision_date, new Date(f.submitted + "T00:00:00Z"))} days after submission</span>` : ""}</span>${f.response_note ? `<span style="white-space:pre-wrap">${esc(f.response_note)}</span>` : ""}` : '<span class="fh-muted">No decision yet.</span>'}
          <div class="fh-row">${of("response").map(docBtn).join("")}<button class="fh-btn s g" type="button" data-up="response" data-file="${esc(f.id)}">⬆ Response letter</button>${final ? `<button class="fh-btn s g" type="button" data-fst="${esc(f.id)}" data-final="1">Change response</button>` : `<button class="fh-btn s g" type="button" data-fst="${esc(f.id)}" data-final="1">Record response</button>`}</div></div></div>
        <div class="fh-step"><span class="n ${linked.length ? "done" : ""}">5</span><span class="l">Documents issued</span><div class="v">
          <div class="fh-row">${linked.map((d) => `${docBtn(d)}${d.expires ? ` <small class="fh-muted">${R.DEADLINE_TYPES.has(d.doc_type) ? "due" : "expires"} ${dt(d.expires)}</small>` : ""}`).join(" ")}<button class="fh-btn s g" type="button" data-up="document" data-file="${esc(f.id)}">⬆ Upload permit / visa</button></div></div></div>
      </div>${f.notes ? `<div style="padding:0 14px 12px" class="fh-muted">${esc(f.notes)}</div>` : ""}</div>`;
  }
  function docRow(d) {
    let exp = "–";
    if (d.expires) { const n = daysTo(d.expires), dl = R.DEADLINE_TYPES.has(d.doc_type);
      const cls = d.alert_off ? "mute" : n < 0 ? "red" : n <= (dl ? 3 : 30) ? "red" : n <= (dl ? 14 : 120) ? "amber" : "ok";
      exp = `${dt(d.expires)} <span class="fh-pill ${cls}">${n < 0 ? (dl ? "passed" : "expired") : n === 0 ? "today" : n + " days"}</span>${d.alert_off ? ' <small class="fh-muted">alert off</small>' : ""}`; }
    return `<tr><td><b>${esc(d.doc_type)}</b>${d.label ? `<br><small class="fh-muted">${esc(d.label)}</small>` : ""}</td><td>${esc(d.number || "–")}</td><td>${dt(d.issued)}</td><td>${exp}</td>
      <td>${d.has_file ? docBtn(d) : '<span class="fh-muted">–</span>'}</td><td><button class="fh-btn s g" type="button" data-dedit="${esc(d.id)}">Edit</button></td></tr>`;
  }
  async function download(id, name, view) {
    try {
      let u = S.blobs.get(id);
      if (!u) { const r = await fetch("/api/history/doc?id=" + encodeURIComponent(id), { headers: { "x-admin-key": KEY } }); if (!r.ok) throw new Error("Couldn't open that file."); u = URL.createObjectURL(await r.blob()); S.blobs.set(id, u); }
      if (view && /\.(pdf|jpe?g|png)$/i.test(name || "")) { const w = window.open(u, "_blank"); if (w) return; }
      const a = document.createElement("a"); a.href = u; a.download = name || "file"; a.click();
    } catch (e) { alert(e.message); }
  }

  /* ---------- forms ---------- */
  function clientForm(c = {}) {
    modal(c.id ? "Edit client" : "New client", `<form class="fh-form" id="f">
      <label class="w">Full name *<input class="fh-in" name="name" required maxlength="120" value="${esc(c.name || "")}"></label>
      <label>Phone / WhatsApp<input class="fh-in" name="phone" maxlength="40" value="${esc(c.phone || "")}"></label><label>Email<input class="fh-in" name="email" type="email" maxlength="160" value="${esc(c.email || "")}"></label>
      <label>UCI / client ID<input class="fh-in" name="uci" maxlength="30" value="${esc(c.uci || "")}"></label><label>Date of birth<input class="fh-in" name="dob" type="date" value="${esc(c.dob || "")}"></label>
      <label>Country of citizenship<input class="fh-in" name="country" maxlength="60" value="${esc(c.country || "")}"></label><label>Representative (RCIC / lawyer)<input class="fh-in" name="rcic" maxlength="120" value="${esc(c.rcic || "")}"></label>
      <label class="w">Notes<textarea class="fh-in" name="notes" rows="3" maxlength="4000">${esc(c.notes || "")}</textarea></label>
      <div class="w fh-row"><button class="fh-btn" type="submit">${c.id ? "Save" : "Add client"}</button><button class="fh-btn g" type="button" data-x>Cancel</button><span class="fh-err"></span></div></form>`, (d, close) => {
      d.querySelector("[data-x]").onclick = close;
      d.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
        try { const j = await post("client-save", { ...v, id: c.id }); close(); await refresh(); await openClient(j.id); if (!c.id) fileForm({ client_id: j.id }); }
        catch (x) { d.querySelector(".fh-err").textContent = x.message; } };
    });
  }
  function fileForm(f = {}) {
    const c = client(f.client_id);
    modal(f.id ? "Edit file" : `New file for ${c ? c.name : "client"}`, `<form class="fh-form" id="f">
      <label>Type of application<select class="fh-in" name="category">${opt(R.CATEGORIES.map((x) => [x[0], x[1]]), f.category || "work")}</select></label>
      <label>Title<input class="fh-in" name="title" maxlength="160" placeholder="e.g. C16 work permit – Pizza Hut" value="${esc(f.title || "")}"></label>
      <label>Date submitted<input class="fh-in" name="submitted" type="date" value="${esc(f.submitted || "")}"></label>
      <label>Application number<input class="fh-in" name="app_no" maxlength="40" placeholder="e.g. W307654321" value="${esc(f.app_no || "")}"></label>
      <label>Submitted through<input class="fh-in" name="method" list="fhMethods" maxlength="60" value="${esc(f.method || "")}"><datalist id="fhMethods"><option>IRCC portal</option><option>IRCC secure account (GCKey)</option><option>PR portal</option><option>Paper</option><option>BC PNP portal</option><option>AAIP portal</option><option>Employer portal</option><option>Federal Court</option></datalist></label>
      <label>Ask me to check the status every<select class="fh-in" name="follow_days">${opt([1, 3, 5, 7, 14, 21, 30, 45, 60, 90].map((n) => [String(n), n + (n === 1 ? " day" : " days")]), String(f.follow_days || R.catDays(f.category || "work")))}</select></label>
      <label class="w">Link to the complete submitted file<input class="fh-in" name="file_link" maxlength="1000" placeholder="Google Drive, OneDrive, Dropbox or intake form link" value="${esc(f.file_link || "")}"></label>
      <label>Expected decision by (optional)<input class="fh-in" name="expected" type="date" value="${esc(f.expected || "")}"></label><span></span>
      <label class="w">Notes<textarea class="fh-in" name="notes" rows="2" maxlength="4000">${esc(f.notes || "")}</textarea></label>
      <div class="w fh-row"><button class="fh-btn" type="submit">${f.id ? "Save" : "Add file"}</button><button class="fh-btn g" type="button" data-x>Cancel</button>${f.id ? `<button class="fh-btn red s" type="button" data-del style="margin-left:auto">Delete file</button>` : ""}<span class="fh-err"></span></div></form>`, (d, close) => {
      const cat = d.querySelector("[name=category]"), fol = d.querySelector("[name=follow_days]");
      cat.onchange = () => { if (!f.id) fol.value = String(R.catDays(cat.value)); };
      d.querySelector("[data-x]").onclick = close;
      const del = d.querySelector("[data-del]"); if (del) del.onclick = async () => { if (!confirm("Delete this file with its submission documents, complete file and response letters?")) return; await post("file-delete", { file_id: f.id }); close(); reload(); };
      d.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
        try { await post("file-save", { ...v, id: f.id, client_id: f.client_id }); close(); await reload(); } catch (x) { d.querySelector(".fh-err").textContent = x.message; } };
    });
  }
  function nextForm(fid) {
    const f = S.data.files.find((x) => x.id === fid); if (!f) return;
    const quick = [1, 3, 5, 7, 14, 30].map((n) => `<button class="fh-btn s g" type="button" data-q="${n}">${n === 1 ? "Tomorrow" : "In " + n + " days"}</button>`).join("");
    modal("Change the status check date", `<form class="fh-form"><p class="w fh-muted" style="margin:0">${esc(client(f.client_id).name)} · ${esc(f.title || R.catLabel(f.category))}${f.next_check ? ` · now ${dt(f.next_check)}` : ""}</p>
      <label>Next status check<input class="fh-in" name="date" type="date" required min="${iso()}" value="${esc(f.next_check && f.next_check >= iso() ? f.next_check : R.addDays(iso(), 1))}"></label><span></span>
      <div class="w fh-row">${quick}</div>
      <label class="w">Note (optional)<input class="fh-in" name="note" maxlength="500" placeholder="e.g. Client says the certificate will be ready Friday"></label>
      <div class="w fh-row"><button class="fh-btn" type="submit">Save</button><button class="fh-btn g" type="button" data-x>Cancel</button><span class="fh-err"></span></div></form>`, (d, close) => {
      d.querySelector("[data-x]").onclick = close;
      d.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => (d.querySelector("[name=date]").value = R.addDays(iso(), +b.dataset.q)));
      d.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
        try { await post("file-next", { file_id: fid, ...v }); close(); await reload(); } catch (x) { d.querySelector(".fh-err").textContent = x.message; } };
    });
  }
  function checkedForm(fid) {
    const f = S.data.files.find((x) => x.id === fid); if (!f) return;
    modal("Checked the status: no change", `<form class="fh-form"><p class="w fh-muted" style="margin:0">${esc(client(f.client_id).name)} · ${esc(f.title || R.catLabel(f.category))} · still "${esc(R.stLabel(f.status))}"</p>
      <label>Ask me again in<select class="fh-in" name="days">${opt([1, 3, 5, 7, 14, 21, 30, 45, 60].map((n) => [String(n), n + (n === 1 ? " day" : " days")]), String(f.follow_days || 30))}</select></label>
      <label class="w">Note (optional)<input class="fh-in" name="note" maxlength="500" placeholder="e.g. Account shows background check in progress"></label>
      <div class="w fh-row"><button class="fh-btn" type="submit">Save</button><button class="fh-btn g" type="button" data-x>Cancel</button><span class="fh-err"></span></div></form>`, (d, close) => {
      d.querySelector("[data-x]").onclick = close;
      d.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
        try { await post("file-check", { file_id: fid, ...v }); close(); await reload(); } catch (x) { d.querySelector(".fh-err").textContent = x.message; } };
    });
  }
  function statusForm(fid, final, preset = {}) {
    const f = S.data.files.find((x) => x.id === fid); if (!f) return;
    const list = R.STATUSES.filter(([k]) => (final ? R.FINAL.has(k) : true));
    modal(final ? "Record the response" : "Update status", `<form class="fh-form"><p class="w fh-muted" style="margin:0">${esc(client(f.client_id).name)} · ${esc(f.title || R.catLabel(f.category))}</p>
      <label>${final ? "Decision" : "New status"}<select class="fh-in" name="status">${opt(list, preset.status || (final ? f.decision || "approved" : f.status))}</select></label>
      <label>Date<input class="fh-in" name="date" type="date" value="${esc(preset.date || iso())}"></label>
      <label class="w">${final ? "Summary of the response" : "Note"}<textarea class="fh-in" name="note" rows="3" maxlength="2000" placeholder="${final ? "e.g. Approved until 2028-05-31, permit sent by mail / Refused: purpose of visit" : "e.g. Biometrics due by Dec 20"}">${esc(preset.note || "")}</textarea></label>
      ${final ? `<label class="w">Response letter (optional)<input class="fh-in" type="file" name="letter" accept=".pdf,.jpg,.jpeg,.png,.heic,.webp,.doc,.docx"></label>` : ""}
      <div class="w fh-row"><button class="fh-btn" type="submit">Save</button><button class="fh-btn g" type="button" data-x>Cancel</button><span class="fh-err"></span></div></form>`, (d, close) => {
      d.querySelector("[data-x]").onclick = close;
      d.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const fd = new FormData(e.target), v = Object.fromEntries(fd), btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
        try {
          await post("file-status", { file_id: fid, status: v.status, date: v.date, note: v.note });
          const file = fd.get("letter"); if (file && file.size) await sendFile(file, { client_id: f.client_id, file_id: fid, kind: "response" }, {});
          close(); await reload();
        } catch (x) { d.querySelector(".fh-err").textContent = x.message; btn.disabled = false; } };
    });
  }
  function noteForm(cid) {
    const files = filesOf(cid);
    modal("Add a note", `<form class="fh-form"><label>Date<input class="fh-in" name="date" type="date" value="${iso()}"></label>
      <label>About<select class="fh-in" name="file_id"><option value="">The client in general</option>${files.map((f) => `<option value="${esc(f.id)}">${esc(f.title || R.catLabel(f.category))}</option>`).join("")}</select></label>
      <label class="w">Note<textarea class="fh-in" name="text" rows="4" maxlength="4000" required placeholder="e.g. Called client, they will send the new job offer next week"></textarea></label>
      <div class="w fh-row"><button class="fh-btn" type="submit">Add note</button><button class="fh-btn g" type="button" data-x>Cancel</button><span class="fh-err"></span></div></form>`, (d, close) => {
      d.querySelector("[data-x]").onclick = close;
      d.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
        try { await post("note", { client_id: cid, ...v }); close(); await reload(); } catch (x) { d.querySelector(".fh-err").textContent = x.message; } };
    });
  }
  function docFields(d, files) {
    return `<label>Document type<select class="fh-in" name="doc_type">${opt(R.DOC_TYPES.map((t) => [t, t]), d.doc_type || "Work permit")}</select></label>
      <label>Label (optional)<input class="fh-in" name="label" maxlength="120" placeholder="e.g. Pizza Hut C16" value="${esc(d.label || "")}"></label>
      <label>Number<input class="fh-in" name="number" maxlength="60" value="${esc(d.number || "")}"></label>
      <label>Issued<input class="fh-in" name="issued" type="date" value="${esc(d.issued || "")}"></label>
      <label><span data-explabel>${R.DEADLINE_TYPES.has(d.doc_type) ? "Due date (deadline)" : "Expiry date"}</span><input class="fh-in" name="expires" type="date" value="${esc(d.expires || "")}"></label>
      <label>Belongs to file<select class="fh-in" name="file_id"><option value="">None</option>${files.map((f) => `<option value="${esc(f.id)}"${f.id === d.file_id ? " selected" : ""}>${esc(f.title || R.catLabel(f.category))}</option>`).join("")}</select></label>`;
  }
  function docForm(doc) {
    if (!doc) return;
    modal("Edit document", `<form class="fh-form">${docFields(doc, filesOf(doc.client_id))}
      <label class="w cb"><input type="checkbox" name="alert_off" ${doc.alert_off ? "checked" : ""}> Don't alert me about this document</label>
      <label class="w">Notes<input class="fh-in" name="notes" maxlength="2000" value="${esc(doc.notes || "")}"></label>
      <div class="w fh-row"><button class="fh-btn" type="submit">Save</button><button class="fh-btn g" type="button" data-x>Cancel</button><button class="fh-btn red s" type="button" data-del style="margin-left:auto">Delete</button><span class="fh-err"></span></div></form>`, (d, close) => {
      d.querySelector("[data-x]").onclick = close;
      const ty = d.querySelector("[name=doc_type]"); ty.onchange = () => (d.querySelector("[data-explabel]").textContent = R.DEADLINE_TYPES.has(ty.value) ? "Due date (deadline)" : "Expiry date");
      d.querySelector("[data-del]").onclick = async () => { if (!confirm("Delete this document?")) return; await post("doc-delete", { id: doc.id }); close(); reload(); };
      d.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
        try { await post("doc-save", { ...v, id: doc.id, alert_off: !!v.alert_off }); close(); await reload(); } catch (x) { d.querySelector(".fh-err").textContent = x.message; } };
    });
  }

  /* ---------- upload with smart read ---------- */
  const TITLES = { submission: "Upload submission document", complete: "Upload the complete submitted file", response: "Upload the response letter", document: "Upload a document" };
  function uploadForm(ctx) {
    const files = filesOf(ctx.client_id), isDoc = ctx.kind === "document", f = ctx.file_id && S.data.files.find((x) => x.id === ctx.file_id);
    modal(TITLES[ctx.kind], `<form class="fh-form">
      <div class="w fh-drop" data-drop tabindex="0" role="button">Drop the file here or <b>click to choose</b><br><small>PDF, photo, Word, Excel or ZIP · up to 50 MB${isDoc || ctx.kind === "response" || ctx.kind === "submission" ? " · PDFs are read automatically" : ""}</small></div>
      <input type="file" name="file" hidden accept=".pdf,.jpg,.jpeg,.png,.heic,.webp,.doc,.docx,.xlsx,.zip">
      <div class="w fh-read" data-read hidden></div>
      ${isDoc ? docFields({ file_id: ctx.file_id, doc_type: "Work permit" }, files) : `<label class="w">Label (optional)<input class="fh-in" name="label" maxlength="120" value=""></label>`}
      <div class="w" data-apply></div>
      <div class="w fh-row"><button class="fh-btn" type="submit" disabled>Upload</button>${isDoc ? `<button class="fh-btn g" type="button" data-nofile>Save without a file</button>` : ""}<button class="fh-btn g" type="button" data-x>Cancel</button><span class="fh-err"></span></div></form>`, (d, close) => {
      const inp = d.querySelector("[type=file]"), drop = d.querySelector("[data-drop]"), go = d.querySelector("[type=submit]"), err = d.querySelector(".fh-err");
      let file = null, found = {};
      d.querySelector("[data-x]").onclick = close;
      const ty = d.querySelector("[name=doc_type]"); if (ty) ty.onchange = () => (d.querySelector("[data-explabel]").textContent = R.DEADLINE_TYPES.has(ty.value) ? "Due date (deadline)" : "Expiry date");
      drop.onclick = () => inp.click(); drop.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); } };
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("on"); }; drop.ondragleave = () => drop.classList.remove("on");
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("on"); if (e.dataTransfer.files[0]) pick(e.dataTransfer.files[0]); };
      inp.onchange = () => inp.files[0] && pick(inp.files[0]);
      async function pick(fl) {
        file = fl; go.disabled = false; err.textContent = "";
        drop.innerHTML = `📄 <b>${esc(fl.name)}</b> · ${kb(fl.size)}<br><small>Click to choose a different file</small>`;
        if (fl.size > 50 * 1024 * 1024) { err.textContent = "That file is over 50 MB."; go.disabled = true; return; }
        if (ctx.kind === "complete") return;
        const box = d.querySelector("[data-read]"); box.hidden = false; box.textContent = "Reading the document…";
        found = await readDoc(fl).catch(() => ({}));
        if (!found.summary && !Object.keys(found).length) { box.textContent = /\.pdf$/i.test(fl.name) || /^image\//.test(fl.type) ? "Couldn't read details from this file. Fill them in by hand." : "Fill in the details by hand."; return; }
        box.innerHTML = `✨ Read from the document: <b>${esc(found.summary || "details found")}</b>. Check the fields below before you upload.`;
        const set = (n, v) => { const el = d.querySelector(`[name=${n}]`); if (el && v && !el.value) el.value = v; };
        if (isDoc) {
          if (found.doc_type && R.DOC_TYPES.includes(found.doc_type)) { ty.value = found.doc_type; ty.onchange(); }
          set("number", found.number); set("issued", found.issued);
          const ex = d.querySelector("[name=expires]"); if (!ex.value) ex.value = R.DEADLINE_TYPES.has(ty.value) ? found.deadline || found.expires || "" : found.expires || "";
        }
        // offer to update the file itself
        const ap = d.querySelector("[data-apply]"), ff = ctx.file_id ? f : null, bits = [];
        if (ff && found.status && found.status !== ff.status && (ctx.kind === "response" || ctx.kind === "submission" || isDoc)) bits.push(`<label class="cb"><input type="checkbox" name="ap_status" checked> Set the file's status to <b>${esc(R.stLabel(found.status))}</b>${R.FINAL.has(found.status) ? " (records the response)" : ""}</label>`);
        if (ff && found.app_no && !ff.app_no) bits.push(`<label class="cb"><input type="checkbox" name="ap_app" checked> Save application number <b>${esc(found.app_no)}</b> on the file</label>`);
        const cl = client(ctx.client_id); if (found.uci && cl && !cl.uci) bits.push(`<label class="cb"><input type="checkbox" name="ap_uci" checked> Save UCI <b>${esc(found.uci)}</b> on the client</label>`);
        if (!ff && found.status && files.length && !isDoc) bits.push(`<span class="fh-muted">Tip: upload this from a file's Response step to update its status too.</span>`);
        ap.innerHTML = bits.join("");
      }
      async function save(withFile) {
        go.disabled = true; err.textContent = withFile ? "Uploading…" : "Saving…";
        const v = Object.fromEntries(new FormData(d.querySelector("form"))); delete v.file;
        try {
          const meta = isDoc ? { doc_type: v.doc_type, label: v.label, number: v.number, issued: v.issued, expires: v.expires } : { label: v.label };
          await sendFile(withFile ? file : null, { client_id: ctx.client_id, file_id: isDoc ? v.file_id || "" : ctx.file_id, kind: ctx.kind }, meta);
          if (f && v.ap_status) await post("file-status", { file_id: f.id, status: found.status, date: found.letter_date && found.letter_date <= iso() ? found.letter_date : iso(), note: found.summary ? "From the uploaded letter: " + found.summary : "" });
          if (f && v.ap_app) await post("file-save", { ...f, app_no: found.app_no });
          if (v.ap_uci) { const c = client(ctx.client_id); await post("client-save", { ...c, uci: found.uci }); }
          close(); await reload();
        } catch (x) { err.textContent = x.message; go.disabled = false; }
      }
      d.querySelector("form").onsubmit = (e) => { e.preventDefault(); if (file) save(true); };
      const nf = d.querySelector("[data-nofile]"); if (nf) nf.onclick = () => save(false);
    });
  }
  async function sendFile(file, ctx, meta) {
    const r = await fetch("/api/history/upload", { method: "POST", headers: { "x-admin-key": KEY, "x-client-id": ctx.client_id, "x-file-id": ctx.file_id || "", "x-kind": ctx.kind,
      "x-file-name": encodeURIComponent(file ? file.name : ""), "x-meta": encodeURIComponent(JSON.stringify(meta || {})), "content-type": "application/octet-stream" }, body: file || new Uint8Array(0) });
    const j = await r.json().catch(() => ({ ok: false, error: "Upload failed." }));
    if (!j.ok) throw new Error(j.error || "Upload failed.");
    return j;
  }

  /* ---------- reading documents: PDF text rules first, Workers AI for scans and photos ---------- */
  const pdfjs = () => (window.__wpPdfjs ||= import("/assets/vendor/pdfjs/pdf.min.js").then((m) => { m.GlobalWorkerOptions.workerSrc = "/assets/vendor/pdfjs/pdf.worker.min.js"; return m; }));
  async function readDoc(fl) {
    let text = "", images = [];
    if (/\.pdf$/i.test(fl.name)) {
      const P = await pdfjs(), doc = await P.getDocument({ data: new Uint8Array(await fl.arrayBuffer()), isEvalSupported: false }).promise;
      for (let i = 1; i <= Math.min(doc.numPages, 6); i++) { const tc = await (await doc.getPage(i)).getTextContent(); text += tc.items.map((it) => it.str || "").join(" ") + "\n"; }
      if (text.replace(/\s/g, "").length < 120) for (let i = 1; i <= Math.min(doc.numPages, 2); i++) images.push(await render(await doc.getPage(i)));
    } else if (/^image\/(jpeg|png|webp)$/.test(fl.type)) images.push(await shrink(fl));
    const local = text ? R.smartRead(text) : {};
    if (local.summary && (local.expires || local.decision || local.deadline || local.app_no)) return local;
    if (S.ai === null) S.ai = await fetch("/api/tools/smart-read", { headers: { "x-admin-key": KEY } }).then((r) => r.json()).then((j) => !!j.ai).catch(() => false);
    if (!S.ai || (!images.length && !text)) return local;
    try { const j = await post("read", { text: text.slice(0, 15000), images }); const o = j.result || {};
      const parts = [o.doc_type, o.decision, o.expires && "expires " + o.expires, o.deadline && "deadline " + o.deadline, o.app_no && "application " + o.app_no, o.uci && "UCI " + o.uci, o.number && "no. " + o.number].filter(Boolean);
      return { ...local, ...o, summary: parts.join(" · ") || o.summary || local.summary };
    } catch (e) { return local; }
  }
  async function render(pg) {
    const v1 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: Math.min(2, 1400 / Math.max(v1.width, v1.height)) });
    const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: x, viewport: vp }).promise; return c.toDataURL("image/jpeg", 0.8);
  }
  async function shrink(fl) {
    const im = await createImageBitmap(fl), k = Math.min(1, 1400 / Math.max(im.width, im.height)), c = document.createElement("canvas");
    c.width = im.width * k; c.height = im.height * k; c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", 0.8);
  }

  /* ---------- hooks for admin/index.html ---------- */
  window.WPHistory = {
    async load(key, el) {
      KEY = key; body = el; addCss();
      if (el.querySelector(".fh") && S.data) { // the console's 1-minute refresh: don't disturb an open form
        if (document.querySelector(".fh-modal") || (document.activeElement && el.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName))) return;
        await refresh(); return S.view === "client" && client(S.cur) ? openClient(S.cur, true) : home();
      }
      try { await refresh(); } catch (e) { el.innerHTML = `<div class="wpa-empty">${esc(e.message)}</div>`; return; }
      const m = location.hash.match(/^#history\/([\w-]+)/);
      if (m && client(m[1])) openClient(m[1]); else if (S.view === "client" && client(S.cur)) openClient(S.cur); else home();
    },
    async badge(key) { KEY = key; try { await refresh(); } catch (e) {} clearInterval(bIv); bIv = setInterval(() => { if (!document.hidden && KEY) refresh().catch(() => {}); }, 600000); },
    leave() { KEY = ""; clearInterval(bIv); },
  };
  try { const k = sessionStorage.getItem("wp_admin"); if (k) window.WPHistory.badge(k); } catch (e) {}
  if (/^#history/.test(location.hash)) addEventListener("load", () => setTimeout(() => { const t = document.getElementById("fhTab"); if (t && t.getAttribute("aria-pressed") !== "true") t.click(); }, 300));
})();
