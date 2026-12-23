/* Admin → Client notices. Important IRCC information sent to clients as an HTML email from their RCIC:
   - pick clients with the console's global search, then which of their services it's about and the RCIC;
   - write it (visual editor, HTML source, or open an .html file), add links and documents, preview the exact email;
   - see for each client: delivered, opened, page viewed, links clicked, documents downloaded, "I've read this";
   - answer their questions (each notice has its own chat, also in Chats).
   Loaded by admin/index.html; the API is functions/api/notices/[[path]].js. Opens at /admin/#notices=<id>. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
  const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || "");
  let KEY = "", body = null, bIv = null, focusId = null;
  const S = { view: "list", filter: "all", q: "", rows: [], stages: {}, rcics: [], c: null, d: null, busy: false };
  const CATS = ["IRCC update", "Rule or program change", "Fee change", "Processing times", "Action needed", "Deadline", "Appointment", "Important information"];
  const STARTERS = {
    "Rule or program change": ["Change to IRCC rules that may affect your {{service}}", "<p>Immigration, Refugees and Citizenship Canada (IRCC) has announced a change that may affect your {{service}}.</p><p><b>What is changing</b></p><ul><li>[what changed]</li></ul><p><b>When it takes effect</b><br>[date]</p><p><b>What it means for you</b><br>[explain]</p><p><b>What you need to do</b><br>[action, or: nothing at this time]</p>"],
    "Action needed": ["Action needed for your {{service}}", "<p>IRCC has asked for the following for your {{service}}:</p><ul><li>[item]</li></ul><p><b>Please send it to us by [date]</b> so we can respond before IRCC's deadline.</p>"],
    "Fee change": ["IRCC fee change for your {{service}}", "<p>IRCC is changing the government fee for your {{service}}.</p><ul><li>Current fee: [amount]</li><li>New fee: [amount]</li><li>In effect from: [date]</li></ul><p>[what the client should do]</p>"],
    "Processing times": ["IRCC processing times for your {{service}}", "<p>IRCC has updated its processing time for your {{service}}. It is now about <b>[time]</b>.</p><p>This is an estimate from IRCC and can change. You don't need to do anything. We'll write to you as soon as there is news on your file.</p>"],
  };

  const css = `
.nt{display:flex;flex-direction:column;gap:14px}.nt [hidden]{display:none!important}
.nt h3{margin:0;font-size:1.05rem}.nt .mut{color:var(--muted);font-size:.86rem;margin:0}
.nt-card{border:1px solid var(--line);border-radius:14px;background:var(--surface);padding:16px;display:flex;flex-direction:column;gap:12px;min-width:0}
.nt-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.nt-b{font:inherit;font-weight:600;font-size:.86rem;padding:8px 15px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}
.nt-b.p,.nt-b[aria-pressed="true"]{background:var(--accent);color:var(--surface);border-color:var(--accent)}.nt-b.red{color:#b3412e;border-color:#b3412e}.nt-b:disabled{opacity:.5;cursor:not-allowed}
.nt-in{font:inherit;font-size:.9rem;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%;min-width:0}
.nt-l{display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted);min-width:0}
.nt-g{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}@media (max-width:900px){.nt-g{grid-template-columns:1fr 1fr}}@media (max-width:520px){.nt-g{grid-template-columns:1fr}}
.nt-find{position:relative}.nt-res{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:30;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.18);max-height:min(420px,60vh);overflow:auto;padding:6px}
.nt-hit{display:flex;justify-content:space-between;gap:10px;width:100%;text-align:left;font:inherit;border:0;background:transparent;color:var(--fg);padding:9px 10px;border-radius:8px;cursor:pointer}.nt-hit:hover,.nt-hit.on{background:var(--accent-soft)}
.nt small{color:var(--muted);font-size:.78rem}.nt-hit small{display:block}
.nt-rc{border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;background:var(--bg)}
.nt-tb{display:flex;gap:2px;flex-wrap:wrap;border:1px solid var(--line);border-bottom:0;border-radius:10px 10px 0 0;padding:5px;background:var(--bg)}
.nt-tb button,.nt-tb select{font:inherit;font-size:.86rem;border:0;background:none;color:var(--fg);padding:6px 9px;border-radius:6px;cursor:pointer;min-width:32px}.nt-tb button:hover{background:var(--accent-soft)}
.nt-ed{min-height:260px;max-height:60vh;overflow:auto;border:1px solid var(--line);border-radius:0 0 10px 10px;padding:14px;background:#fff;color:#1a2629;font-size:15px;line-height:1.55;outline:none;overflow-wrap:anywhere}
.nt-ed img{max-width:100%}.nt-src{min-height:300px;font-family:ui-monospace,Consolas,monospace;font-size:.82rem;white-space:pre-wrap}
.nt-pv{width:100%;height:620px;border:1px solid var(--line);border-radius:10px;background:#fff}
.nt-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.nt-row .nt-in{flex:1 1 180px;width:auto}
.nt-item{display:flex;flex-direction:column;gap:7px;border:1px solid var(--line);border-radius:12px;padding:12px 14px;background:var(--surface);cursor:pointer;text-align:left;font:inherit;color:var(--fg)}.nt-item.ask{border:2px solid #b3412e}
.nt-p{font-size:.74rem;font-weight:600;border-radius:999px;padding:2px 9px;background:var(--line);color:var(--fg);display:inline-block}.nt-p.ok{background:#dcefe3;color:#1f5d39}.nt-p.wait{background:#f6ebdc;color:#7a4a17}.nt-p.bad{background:#b3412e;color:#fff}
.nt-err{color:#b3412e;font-size:.88rem;min-height:1.2em}
.nt-hits{display:flex;flex-direction:column;gap:3px;font-size:.84rem}
.nt-th{display:flex;flex-direction:column;gap:6px;max-height:340px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--bg)}
.nt-m{max-width:82%;padding:7px 11px;border-radius:12px;background:var(--surface);border:1px solid var(--line);white-space:pre-wrap;overflow-wrap:anywhere;font-size:.9rem;align-self:flex-start}.nt-m.me{align-self:flex-end;background:var(--accent-soft)}
.nt-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#1a2629;color:#fff;padding:10px 16px;border-radius:999px;font-size:.88rem;font-weight:600;z-index:99}`;
  const addCss = () => { if (document.getElementById("ntCss")) return; const s = document.createElement("style"); s.id = "ntCss"; s.textContent = css; document.head.appendChild(s); };
  const $ = (s) => body.querySelector(s), $$ = (s) => [...body.querySelectorAll(s)];
  const here = () => body && body.querySelector(".nt");
  function toast(t) { const d = document.createElement("div"); d.className = "nt-toast"; d.setAttribute("role", "status"); d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 3500); }
  async function call(path, data) {
    const r = await fetch("/api/notices/admin/" + path, data === undefined ? { headers: { "x-admin-key": KEY }, cache: "no-store" } : { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify(data) });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (r.status === 401) throw new Error("Admin key expired. Lock and unlock again.");
    if (!r.ok || !j.ok) throw Object.assign(new Error(j.error || "Request failed."), j);
    return j;
  }
  const chat = async (path, data) => { const r = await fetch("/api/cchat/admin/" + path, data ? { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify(data) } : { headers: { "x-admin-key": KEY } }); const j = await r.json(); if (!j.ok) throw new Error(j.error || "Request failed."); return j; };

  // Only safe tags, attributes and addresses reach the editor (this page holds the admin session). The server cleans again.
  function clean(html) {
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    const OK = /^(p|div|br|b|strong|i|em|u|s|a|ul|ol|li|blockquote|span|table|thead|tbody|tfoot|tr|td|th|caption|h[1-6]|hr|font|img|pre|code|small|sub|sup|center)$/i;
    const ATTR = ["href", "src", "alt", "title", "style", "colspan", "rowspan", "width", "height", "align", "valign", "bgcolor", "color", "border", "cellpadding", "cellspacing", "start", "dir"];
    (function walk(n) { [...n.childNodes].forEach((c) => {
      if (c.nodeType === 8) return c.remove(); if (c.nodeType !== 1) return;
      if (!OK.test(c.tagName)) { if (/^(script|style|iframe|frame|object|embed|form|input|button|textarea|select|link|meta|base|svg|math|title|noscript|template|video|audio)$/i.test(c.tagName)) c.remove(); else { walk(c); c.replaceWith(...c.childNodes); } return; }
      [...c.attributes].forEach((a) => { const k = a.name.toLowerCase(), v = a.value.trim();
        if (!ATTR.includes(k) || (k === "href" && !/^(https?:\/\/|mailto:|tel:)/i.test(v)) || (k === "src" && !/^https:\/\//i.test(v)) || (k === "style" && /url\s*\(|expression|javascript|@import|position\s*:/i.test(v))) c.removeAttribute(a.name); });
      if (c.tagName === "IMG" && !c.getAttribute("src")) return c.remove();
      walk(c); }); })(doc.body);
    return doc.body.innerHTML.trim();
  }
  // {{service}} and names in a subject, as text for this screen: the client's own when there is one client
  const subj = (t, L) => String(t || "").replace(/\{\{\s*(service|name|first_name)\s*\}\}/gi, (_, k) => (L && L.length === 1 ? (k.toLowerCase() === "service" ? L[0].service : L[0].name) : `[${k.replace("_", " ")}]`));
  const lastRcic = () => { try { return localStorage.getItem("wp_last_rcic") || ""; } catch (e) { return ""; } };
  const rcicOk = (id) => id === "none" || S.rcics.some((r) => r.id === id);
  const rcicName = (id) => { const r = S.rcics.find((x) => x.id === id); return r ? r.name + (r.firm ? " | " + r.firm : "") : "WorkerPool"; };
  const rcicOpts = (cur) => `<option value="" disabled${rcicOk(cur) ? "" : " selected"}>Choose the RCIC…</option>${S.rcics.map((r) => `<option value="${esc(r.id)}"${r.id === cur ? " selected" : ""}>${esc(r.name)}${r.firm ? " · " + esc(r.firm) : ""}</option>`).join("")}<option value="none"${cur === "none" ? " selected" : ""}>No RCIC: send as WorkerPool</option>`;
  addEventListener("wp-rcics", (e) => { S.rcics = e.detail || S.rcics; });

  async function badge(key) {
    if (key) KEY = key; const t = document.getElementById("ntTab"); if (!t) return;
    const run = async () => { try { const n = (await call("badge")).questions; t.textContent = n ? `Client notices (${n})` : "Client notices"; } catch (e) {} };
    await run(); clearInterval(bIv); bIv = setInterval(run, 60000);
  }
  async function load(key, el) {
    KEY = key; body = el; addCss();
    if (focusId) { const id = focusId; focusId = null; S.c = null; return open(id); }
    if (S.view === "make" && S.c) { if (!here()) drawMake(); return; }   // the minute refresh leaves what you're writing alone
    if (S.view === "one" && S.d) { const a = document.activeElement; if (here() && (S.busy || (a && body.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || $$("textarea").some((t) => t.value.trim()))) return; return open(S.d.notice.id, true); }
    if (here() && document.activeElement && document.activeElement.id === "ntQ") return;
    await list();
  }
  const fail = (e) => { body.innerHTML = `<div class="nt"><div class="wpa-empty">${esc(e.message)}</div><div><button class="nt-b" type="button" id="ntBk">← All notices</button></div></div>`; $("#ntBk").onclick = list; };

  /* ---------- list ---------- */
  async function list() {
    S.view = "list"; S.d = null;
    try { const j = await call("list"); S.rows = j.rows; S.stages = j.stages; S.rcics = j.rcics; } catch (e) { return fail(e); }
    drawList();
  }
  const unread = (r) => r.sends.reduce((a, s) => a + (s.unread || 0), 0);
  function drawList() {
    const F = { all: () => true, conf: (r) => r.ack && r.sends.some((s) => !s.acked_at && !s.withdrawn_at), ask: (r) => unread(r), sent: (r) => r.sends.length, draft: (r) => !r.sends.length };
    body.innerHTML = `<div class="nt"><p class="mut">Send important IRCC information to clients by email, from their RCIC. Each client gets a private page where they can read it, open the documents and ask you questions.</p>
      <div class="nt-bar">${[["all", "All"], ["ask", "Questions"], ["conf", "Not confirmed"], ["sent", "Sent"], ["draft", "Drafts"]].map(([k, l]) => `<button type="button" class="nt-b" data-f="${k}" aria-pressed="${S.filter === k}">${l} ${S.rows.filter(F[k]).length}</button>`).join("")}
      <button type="button" class="nt-b p" id="ntNew" style="margin-left:auto">＋ New notice</button></div>
      <input class="nt-in" id="ntQ" type="search" placeholder="Search notices: subject, client, email or service…" aria-label="Search notices" value="${esc(S.q)}"><div class="nt" id="ntRows" style="gap:8px"></div></div>`;
    const rows = () => { const q = S.q.trim().toLowerCase();
      const R = S.rows.filter(F[S.filter]).filter((r) => WPFind(q, [r.subject, r.category, ...r.sends.flatMap((s) => [s.name, s.email, s.service])]));
      $("#ntRows").innerHTML = R.length ? R.map((r) => { const n = r.sends.length, c = (k) => r.sends.filter((s) => s[k]).length, u = unread(r);
        return `<button type="button" class="nt-item${u ? " ask" : ""}" data-id="${esc(r.id)}"><span><b>${esc(subj(r.subject, r.sends) || "(no subject)")}</b> <small>${esc(r.category || "")}</small></span>
          <small>${n ? `${esc(r.sends.slice(0, 3).map((s) => s.name).join(", "))}${n > 3 ? ` and ${n - 3} more` : ""} · sent ${when(r.sent_at)}` : `Draft · saved ${when(r.updated)}${r.recips ? ` · ${r.recips} client${r.recips > 1 ? "s" : ""} chosen` : ""}`}</small>
          <span class="nt-bar" style="gap:6px">${u ? `<span class="nt-p bad">${u} new question${u > 1 ? "s" : ""}</span>` : ""}${n ? `<span class="nt-p${c("opened_at") || c("viewed_at") ? " ok" : ""}">Opened ${r.sends.filter((s) => s.opened_at || s.viewed_at).length}/${n}</span>${r.ack ? `<span class="nt-p${c("acked_at") === n ? " ok" : ""}">Confirmed read ${c("acked_at")}/${n}</span>` : ""}` : `<span class="nt-p wait">Not sent</span>`}</span></button>`; }).join("")
        : `<div class="wpa-empty">${S.rows.length ? "Nothing matches." : "No notices yet. Press ＋ New notice to write to a client."}</div>`;
      $$("[data-id]").forEach((b) => (b.onclick = () => open(b.dataset.id))); };
    rows();
    $("#ntQ").oninput = (e) => { S.q = e.target.value; rows(); };
    $$("[data-f]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; drawList(); }));
    $("#ntNew").onclick = () => make();
  }

  /* ---------- composer ---------- */
  function make(d) {
    S.view = "make"; S.d = null;
    const n = d && d.notice;
    S.c = { id: n ? n.id : "", subject: n ? n.subject : "", category: n ? n.category : CATS[0], html: n ? n.html : "", links: n ? n.links.filter((l) => l.extra) : [], docs: d ? d.docs : [], recips: n ? n.recips : [], attach: !!(n && n.attach), ack: n ? !!n.ack : true, mode: "visual", locked: !!(d && d.sends.length), dirty: false };
    S.c.recips.forEach((r) => loadServices(r));
    drawMake();
  }
  function grab() {   // what's on screen → S.c
    const c = S.c; if (!c || !$("#ntMake") || c.locked) return;
    c.subject = $("#ntSub").value.trim(); c.category = $("#ntCat").value; c.attach = $("#ntAtt").checked; c.ack = $("#ntAck").checked;
    if (c.mode === "visual") c.html = clean($("#ntEd").innerHTML); else if (c.mode === "html") c.html = clean($("#ntSrc").value);
    if (!/<img/i.test(c.html) && !c.html.replace(/<[^>]*>|&nbsp;|\s/g, "")) c.html = "";
  }
  async function save(quiet) {
    grab(); const c = S.c;
    const j = await call("save", { id: c.id, subject: c.subject, category: c.category, html: c.html, links: c.links.filter((l) => l.url.trim()), attach: c.attach, ack: c.ack, recips: c.recips.map(({ svc, other, ...r }) => r) });
    c.id = j.id; c.dirty = false; if (!quiet) toast("Draft saved"); return j;
  }
  function drawMake() {
    const c = S.c;
    body.innerHTML = `<div class="nt" id="ntMake"><div class="nt-bar"><button class="nt-b" type="button" id="ntBack">← ${c.locked ? "Back to the notice" : "All notices"}</button></div>
      <div class="nt-card"><h3>1. Who is it for?</h3><p class="mut">Search every client in admin, then choose the service this is about. You can add more than one client: each gets their own email and never sees the others.</p>
        <div class="nt-find"><input class="nt-in" id="ntPick" type="search" autocomplete="off" aria-label="Find a client" placeholder="🔍 Find a client: name, email or phone…"><div class="nt-res" id="ntPickRes" hidden></div></div>
        <div class="nt" id="ntRecs" style="gap:8px"></div></div>
      ${c.locked ? `<div class="nt-card"><h3>2. Message</h3><p class="mut">“${esc(subj(c.subject))}” was already sent, so its content stays the same for the clients you add. To change it, go back and press Copy to a new notice.</p></div>` : `
      <div class="nt-card"><h3>2. Message</h3>
        <div class="nt-g" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))"><label class="nt-l">Type<select class="nt-in" id="ntCat">${CATS.map((x) => `<option${x === c.category ? " selected" : ""}>${x}</option>`).join("")}</select></label>
          <label class="nt-l">Start from<select class="nt-in" id="ntStart"><option value="">A blank message</option>${Object.keys(STARTERS).map((k) => `<option>${k}</option>`).join("")}</select></label></div>
        <label class="nt-l">Subject *<input class="nt-in" id="ntSub" maxlength="200" value="${esc(c.subject)}"></label>
        <div class="nt-bar" role="group" aria-label="Editor">${[["visual", "Write"], ["html", "HTML"], ["preview", "Preview email"]].map(([k, l]) => `<button type="button" class="nt-b" data-mode="${k}">${l}</button>`).join("")}
          <label class="nt-b" style="margin-left:auto">Open an .html file<input type="file" id="ntHtml" accept=".html,.htm,text/html" hidden></label></div>
        <div id="ntArea"></div>
        <p class="mut">Text size: select some text and press A− or A+, or select nothing to change the whole message. {{first_name}}, {{name}} and {{service}} are filled in for each client. The greeting, the RCIC's sign-off and the buttons are added for you.</p></div>
      <div class="nt-card"><h3>3. Links and documents</h3><p class="mut">Links inside the message are tracked by themselves. Add others here to list them under the message.</p>
        <div class="nt" id="ntLinks" style="gap:8px"></div><div><button class="nt-b" type="button" id="ntAddL">＋ Add a link</button></div>
        <div class="nt" id="ntDocs" style="gap:8px"></div><div class="nt-bar"><label class="nt-b">📎 Add documents<input type="file" id="ntFile" multiple accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" hidden></label><small>PDF, JPG, PNG or Word, up to 10 MB each</small></div>
        <label style="display:flex;gap:8px;font-size:.9rem"><input type="checkbox" id="ntAtt"${c.attach ? " checked" : ""}><span>Also attach the files to the email itself (up to 15 MB together). Clients always get a download button; opening an attached copy can't be seen here.</span></label>
        <label style="display:flex;gap:8px;font-size:.9rem"><input type="checkbox" id="ntAck"${c.ack ? " checked" : ""}><span>Ask the client to confirm they've read it</span></label></div>`}
      <div class="nt-card"><h3>${c.locked ? "3" : "4"}. Send</h3><div id="ntSum" class="mut"></div><div class="nt-err" id="ntErr" role="alert"></div>
        <div class="nt-bar"><button class="nt-b p" type="button" id="ntSend">Send</button><button class="nt-b" type="button" id="ntSave">Save ${c.locked ? "for later" : "draft"}</button>${c.id && !c.locked ? `<button class="nt-b red" type="button" id="ntDel">Delete draft</button>` : ""}</div></div></div>`;
    const err = (e) => { $("#ntErr").textContent = e.message || e; };
    $("#ntMake").addEventListener("input", (e) => { if (e.target.id !== "ntPick") c.dirty = true; });
    $("#ntBack").onclick = async () => { grab(); if (c.dirty && (c.subject || c.html || c.recips.length)) { try { await save(true); toast("Saved as a draft"); } catch (e) { return err(e); } } S.c = null; c.locked ? open(c.id) : list(); };
    $("#ntSave").onclick = () => save().catch(err);
    if ($("#ntDel")) $("#ntDel").onclick = async () => { if (!confirm("Delete this draft and its documents? This can't be undone.")) return; try { await call("delete", { id: c.id }); S.c = null; list(); } catch (e) { err(e); } };
    $("#ntSend").onclick = send;
    picker(); drawRecs();
    if (c.locked) return;
    $("#ntStart").onchange = (e) => { const s = STARTERS[e.target.value]; if (!s) return; grab(); if (c.html && !confirm("Replace the message you've written?")) { e.target.value = ""; return; } c.html = s[1]; c.subject = $("#ntSub").value = s[0]; c.category = $("#ntCat").value = e.target.value; c.dirty = true; area("visual"); };
    $$("[data-mode]").forEach((b) => (b.onclick = () => { grab(); area(b.dataset.mode); }));
    $("#ntHtml").onchange = async (e) => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; if (f.size > 2e6) return err("That HTML file is over 2 MB."); grab(); if (c.html && !confirm("Replace the message you've written?")) return; c.html = clean(await f.text()); c.dirty = true; area("visual"); toast("HTML loaded. Scripts, forms and embedded pictures are taken out."); };
    $("#ntAddL").onclick = () => { c.links.push({ url: "", label: "", extra: true }); drawLinks(); const i = $$("[data-lu]").pop(); if (i) i.focus(); };
    $("#ntFile").onchange = async (e) => { const F = [...e.target.files]; e.target.value = ""; $("#ntErr").textContent = "";
      try { await save(true); for (const f of F) { toast("Adding " + f.name + "…"); const r = await fetch("/api/notices/admin/upload?id=" + encodeURIComponent(c.id), { method: "POST", headers: { "x-admin-key": KEY, "x-file-name": encodeURIComponent(f.name) }, body: f }); const j = await r.json(); if (!j.ok) throw new Error(`${f.name}: ${j.error}`); c.docs.push(j.doc); drawDocs(); } } catch (x) { err(x); } };
    area("visual"); drawLinks(); drawDocs();
  }
  /* Text size: changes the selected text, or the whole message when nothing is selected. pick(current px) → new px.
     Sizes are inline styles, so the email and the client's page show the same. */
  const SIZES = [11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 36];
  const step = (d) => (n) => (d > 0 ? SIZES.find((x) => x > n + .5) : [...SIZES].reverse().find((x) => x < n - .5)) || n;
  const pxOf = (n) => parseFloat(getComputedStyle(n.nodeType === 1 ? n : n.parentElement).fontSize) || 15;
  function resize(ed, range, pick) {
    const all = !range || range.collapsed, texts = [], w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) if (n.data.trim() && (all || range.intersectsNode(n))) texts.push(n);
    // cut the first and last text at the selection's edges, so only what's selected changes
    if (!all) { const { startContainer: a, startOffset: i, endContainer: b, endOffset: j } = range;
      const e = texts.indexOf(b); if (e >= 0) { if (!j) texts.splice(e, 1); else if (j < b.length) b.splitText(j); }
      const s = texts.indexOf(a); if (s >= 0) { if (i >= a.length) texts.splice(s, 1); else if (i) texts[s] = a.splitText(i); } }
    const todo = texts.filter((n) => n.data.trim()).map((n) => [n, pick(pxOf(n))]);
    const done = todo.map(([n, px]) => { let el = n.parentElement;
      if (el === ed || el.tagName !== "SPAN" || el.childNodes.length > 1) { el = document.createElement("span"); n.replaceWith(el); el.append(n); }
      el.style.fontSize = px + "px"; return n; });
    if (!all && done.length) { const r = document.createRange(); r.setStart(done[0], 0); r.setEnd(done[done.length - 1], done[done.length - 1].length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return r; }
    return range;
  }
  async function area(mode) {
    const c = S.c, A = $("#ntArea"); c.mode = mode;
    $$("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === mode));
    if (mode === "html") { A.innerHTML = `<textarea class="nt-in nt-src" id="ntSrc" spellcheck="false" aria-label="HTML source" placeholder="Paste or type HTML here…"></textarea>`; $("#ntSrc").value = c.html; return; }
    if (mode === "preview") {
      A.innerHTML = `<p class="mut">Loading the preview…</p>`;
      try { await save(true); const to = c.recips[0] || { name: "Client Name", service: "your immigration file", rcic: "" }; const j = await call("preview", { id: c.id, to: { ...to, svc: undefined } }); if (c.mode !== "preview") return;
        A.innerHTML = `<p class="mut" style="margin-bottom:8px">From <b>${esc(j.from)}</b> · Subject <b>${esc(j.subject)}</b> · Replies to ${esc(j.reply.join(" and "))}${c.recips.length ? ` · as ${esc(to.name)} will get it` : " · sample client"}</p><iframe class="nt-pv" title="Email preview" sandbox="allow-popups"></iframe>`; A.querySelector("iframe").srcdoc = j.html.replace("<head>", '<head><base target="_blank">'); }
      catch (e) { A.innerHTML = `<p class="nt-err">${esc(e.message)}</p>`; }
      return;
    }
    A.innerHTML = `<div class="nt-tb"><select id="ntFmt" aria-label="Text style"><option value="p">Text</option><option value="h2">Heading</option><option value="h3">Small heading</option><option value="blockquote">Quote</option></select><button type="button" data-fs="-1" title="Smaller text" aria-label="Smaller text">A−</button><select id="ntFs" title="Text size" aria-label="Text size">${SIZES.map((n) => `<option value="${n}"${n === 15 ? " selected" : ""}>${n}</option>`).join("")}</select><button type="button" data-fs="1" title="Larger text" aria-label="Larger text">A+</button>${[["bold", "<b>B</b>", "Bold"], ["italic", "<i>I</i>", "Italic"], ["underline", "<u>U</u>", "Underline"], ["insertUnorderedList", "• List", "Bullet list"], ["insertOrderedList", "1. List", "Numbered list"], ["link", "🔗 Link", "Add a link"], ["unlink", "Unlink", "Remove the link"], ["removeFormat", "Clear", "Clear formatting"]].map(([k, l, t]) => `<button type="button" data-x="${k}" title="${t}">${l}</button>`).join("")}</div>
      <div class="nt-ed" id="ntEd" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message"></div>`;
    const ed = $("#ntEd"); ed.innerHTML = clean(c.html) || "<p><br></p>";
    try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch (e) {}
    ed.onpaste = (e) => { const h = e.clipboardData.getData("text/html"); e.preventDefault(); document.execCommand("insertHTML", false, h ? clean(h) : esc(e.clipboardData.getData("text/plain")).replace(/\r?\n/g, "<br>")); };
    ed.ondrop = (e) => e.preventDefault();
    // remember what's selected: choosing from the size list takes the focus away from the message
    let range = null; const track = () => { const s = getSelection(); if (!ed.isConnected) return document.removeEventListener("selectionchange", track); if (!s.rangeCount || !ed.contains(s.getRangeAt(0).commonAncestorContainer)) return; range = s.getRangeAt(0).cloneRange(); const n = pxOf(range.startContainer); $("#ntFs").value = SIZES.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a)); };
    document.addEventListener("selectionchange", track);
    const size = (pick) => { if (!ed.textContent.trim()) return toast("Type the message first, then change its size"); range = resize(ed, range, pick); c.dirty = true; const t = range && !range.collapsed ? range.startContainer : document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, (n) => (n.data.trim() && !n.parentElement.closest("h1,h2,h3") ? 1 : 3)).nextNode(); if (t) $("#ntFs").value = Math.round(pxOf(t)); };
    $$("[data-fs]").forEach((b) => { b.onmousedown = (e) => e.preventDefault(); b.onclick = () => size(step(+b.dataset.fs)); });
    $("#ntFs").onchange = (e) => { const n = +e.target.value; size(() => n); };
    $("#ntFmt").onchange = (e) => { ed.focus(); document.execCommand("formatBlock", false, e.target.value); e.target.value = "p"; };
    $$("[data-x]").forEach((b) => { b.onmousedown = (e) => e.preventDefault(); b.onclick = () => { ed.focus(); const x = b.dataset.x; if (x !== "link") { document.execCommand(x); c.dirty = true; return; }
      let u = prompt("Link address", "https://"); if (!u || u === "https://") return; u = u.trim(); if (!/^(https?:\/\/|mailto:|tel:)/i.test(u)) u = "https://" + u;
      if (getSelection().isCollapsed) document.execCommand("insertHTML", false, `<a href="${esc(u)}">${esc(u)}</a>`); else document.execCommand("createLink", false, u); c.dirty = true; }; });
  }
  function drawLinks() {
    const c = S.c;
    $("#ntLinks").innerHTML = c.links.map((l, i) => `<div class="nt-row"><input class="nt-in" data-ll="${i}" placeholder="What the client sees, e.g. IRCC notice" aria-label="Link text" value="${esc(l.label === l.url ? "" : l.label)}"><input class="nt-in" data-lu="${i}" type="url" placeholder="https://www.canada.ca/…" aria-label="Link address" value="${esc(l.url)}"><button class="nt-b" type="button" data-lx="${i}">Remove</button></div>`).join("");
    $$("[data-ll]").forEach((x) => (x.oninput = () => (c.links[+x.dataset.ll].label = x.value)));
    $$("[data-lu]").forEach((x) => { x.oninput = () => (c.links[+x.dataset.lu].url = x.value.trim()); x.onblur = () => { const l = c.links[+x.dataset.lu]; if (l && l.url && !/^[a-z]+:/i.test(l.url)) x.value = l.url = "https://" + l.url; }; });
    $$("[data-lx]").forEach((x) => (x.onclick = () => { c.links.splice(+x.dataset.lx, 1); c.dirty = true; drawLinks(); }));
  }
  function drawDocs() {
    const c = S.c;
    $("#ntDocs").innerHTML = c.docs.map((d, i) => `<div class="nt-row"><span>📄</span><input class="nt-in" data-dn="${i}" aria-label="Document name the client sees" value="${esc(d.name)}"><small>${esc(d.orig_name)} · ${kb(d.size)}</small><button class="nt-b" type="button" data-dx="${i}">Remove</button></div>`).join("");
    $$("[data-dn]").forEach((x) => (x.onchange = async () => { const d = c.docs[+x.dataset.dn]; try { await call("doc-name", { id: d.id, name: x.value }); d.name = x.value; } catch (e) { $("#ntErr").textContent = e.message; } }));
    $$("[data-dx]").forEach((x) => (x.onclick = async () => { const i = +x.dataset.dx; try { await call("doc-remove", { id: c.docs[i].id }); c.docs.splice(i, 1); drawDocs(); } catch (e) { $("#ntErr").textContent = e.message; } }));
  }
  /* clients */
  function picker() {
    const q = $("#ntPick"), res = $("#ntPickRes"); let t = 0, P = [], sel = 0;
    const add = (p) => { res.hidden = true; q.value = ""; const c = S.c;
      if (p.email && c.recips.some((r) => r.email === p.email)) return toast(p.name + " is already on the list");
      if (c.recips.length >= 100) return toast("A notice can go to 100 clients at a time");
      const r = { name: p.name, email: p.email || "", phone: p.phone || "", service: "", stage: "active", src: "", rcic: "" }; c.recips.push(r); c.dirty = true; drawRecs(); loadServices(r, true); };
    const draw = (msg) => { const s = q.value.trim();
      res.innerHTML = (msg ? `<p class="mut" style="padding:8px 10px">${msg}</p>` : P.map((p, i) => `<button type="button" class="nt-hit${i === sel ? " on" : ""}" data-i="${i}"><span>👤 ${esc(p.name)}<small>${esc(p.email || "no email saved")}${p.phone ? " · " + esc(p.phone) : ""}${p.names.length > 1 ? " · also " + esc(p.names.filter((x) => x !== p.name).join(", ")) : ""}</small></span><small style="text-align:right">${esc(p.in.join(" · "))}<br>${esc(p.at)}</small></button>`).join(""))
        + `<button type="button" class="nt-hit" id="ntType"><span>＋ Add “${esc(s)}” by typing the details</span></button>`;
      res.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => add(P[+b.dataset.i])));
      res.querySelector("#ntType").onclick = () => add(/@/.test(s) ? { name: "", email: s.toLowerCase() } : { name: s }); res.hidden = false; };
    q.oninput = () => { clearTimeout(t); const s = q.value.trim(); if (s.length < 2) { res.hidden = true; return; }
      t = setTimeout(async () => { P = []; sel = 0; draw("Searching every tab…"); try { const j = await call("people?q=" + encodeURIComponent(s)); if (q.value.trim() !== s || !res.isConnected) return; P = j.rows; draw(P.length ? "" : "No client found."); } catch (e) { draw(esc(e.message)); } }, 250); };
    q.onkeydown = (e) => { if (e.key === "Escape") res.hidden = true; else if (res.hidden || !P.length) return; else if (e.key === "Enter") { e.preventDefault(); add(P[sel]); } else if (/^Arrow(Down|Up)$/.test(e.key)) { e.preventDefault(); sel = Math.max(0, Math.min(P.length - 1, sel + (e.key === "ArrowDown" ? 1 : -1))); draw(); } };
  }
  document.addEventListener("pointerdown", (e) => { const f = document.querySelector(".nt-find"); if (f && !f.contains(e.target)) { const r = f.querySelector(".nt-res"); if (r) r.hidden = true; } });
  async function loadServices(r, choose) {
    r.svc = []; if (isEmail(r.email)) { const e = r.email; try { const j = await call("services?email=" + encodeURIComponent(e)); if (r.email !== e) return; r.svc = j.rows; } catch (x) {} }
    if (choose && r.svc.length === 1 && !r.service) useService(r, r.svc[0]);
    if (r.service && !r.src) r.other = true;
    if (S.c && S.c.recips.includes(r) && $("#ntRecs")) drawRecs();
  }
  const useService = (r, s) => { r.service = s.service; r.stage = s.stage; r.src = s.src; r.other = false; if (rcicOk(s.rcic)) r.rcic = s.rcic; else if (!rcicOk(r.rcic)) r.rcic = rcicOk(lastRcic()) ? lastRcic() : ""; };
  function drawRecs() {
    const c = S.c, box = $("#ntRecs"); if (!box) return;
    box.innerHTML = c.recips.map((r, i) => { const L = r.svc || [], g = (k) => L.map((s, n) => ({ s, n })).filter((x) => x.s.stage === k);
      return `<div class="nt-rc" data-r="${i}"><div class="nt-bar"><b>${esc(r.name || r.email || "New client")}</b><button class="nt-b" type="button" data-k="x" style="margin-left:auto">Remove</button></div>
        <div class="nt-g"><label class="nt-l">Name *<input class="nt-in" data-k="name" value="${esc(r.name)}"></label><label class="nt-l">Email *<input class="nt-in" data-k="email" type="email" value="${esc(r.email)}"></label>
        <label class="nt-l">Service this is about *<select class="nt-in" data-k="svc"><option value="" disabled${r.service || r.other ? "" : " selected"}>Choose the service…</option>${["active", "starting", "done"].map((k) => g(k).length ? `<optgroup label="${esc(S.stages[k])}">${g(k).map(({ s, n }) => `<option value="${n}"${s.src === r.src ? " selected" : ""}>${esc(s.service)} (${esc(s.kind)}${s.at ? ", " + esc(s.at) : ""})</option>`).join("")}</optgroup>` : "").join("")}<option value="other"${r.other ? " selected" : ""}>Another service (type it)…</option></select></label>
        <label class="nt-l">Email comes from (RCIC) *<select class="nt-in ntRcic" data-k="rcic">${rcicOpts(r.rcic)}</select></label></div>
        ${r.other ? `<div class="nt-g"><label class="nt-l">Service name *<input class="nt-in" data-k="service" value="${esc(r.service)}" placeholder="e.g. Spousal sponsorship"></label><label class="nt-l">Where it stands<select class="nt-in" data-k="stage">${Object.entries(S.stages).map(([k, l]) => `<option value="${k}"${k === r.stage ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label></div>` : ""}</div>`; }).join("");
    box.querySelectorAll("[data-r]").forEach((el) => { const r = c.recips[+el.dataset.r], f = (k) => el.querySelector(`[data-k="${k}"]`);
      f("x").onclick = () => { c.recips.splice(+el.dataset.r, 1); c.dirty = true; drawRecs(); };
      f("name").oninput = (e) => (r.name = e.target.value.trim());
      f("email").onchange = (e) => { r.email = e.target.value.trim().toLowerCase(); loadServices(r, true); };
      f("svc").onchange = (e) => { c.dirty = true; if (e.target.value === "other") { r.other = true; r.src = ""; r.service = ""; if (!rcicOk(r.rcic) && rcicOk(lastRcic())) r.rcic = lastRcic(); } else useService(r, r.svc[+e.target.value]); drawRecs(); };
      f("rcic").onchange = (e) => { if (e.target.value === "__new") return; r.rcic = e.target.value; c.dirty = true; try { if (r.rcic !== "none") localStorage.setItem("wp_last_rcic", r.rcic); } catch (x) {} sum(); };
      if (r.other) { f("service").oninput = (e) => (r.service = e.target.value.trim()); f("stage").onchange = (e) => (r.stage = e.target.value); } });
    sum();
  }
  // where email replies go: info@ and each chosen RCIC's saved email
  function replies(L) { const R = [...new Set(L.map((r) => r.rcic))].map((id) => S.rcics.find((x) => x.id === id)).filter(Boolean), no = R.filter((r) => !isEmail(r.email)).map((r) => r.name);
    return ` Replies go to info@workerpool.ca${R.length > no.length ? " and " + (R.length === 1 ? R[0].email : "each client's RCIC") : ""}.${no.length ? ` ${no.join(", ")} ${no.length > 1 ? "have" : "has"} no email saved, so those replies go only to info@workerpool.ca. Add it to the RCIC's profile to include them.` : ""}`; }
  function sum() { const c = S.c, n = c.recips.length, b = $("#ntSend"); if (!b) return;
    $("#ntSum").textContent = n ? [...new Set(c.recips.filter((r) => rcicOk(r.rcic)).map((r) => rcicName(r.rcic)))].map((x) => `From ${x}${x === "WorkerPool" ? "" : " · powered by WorkerPool Canada"}`).join("; ") + "." + replies(c.recips) : "Add at least one client above.";
    b.textContent = n > 1 ? `Send to ${n} clients` : "Send"; b.disabled = !n; }
  async function send() {
    const c = S.c, E = $("#ntErr"), btn = $("#ntSend"); E.textContent = ""; grab();
    const bad = c.recips.find((r) => !r.name || !isEmail(r.email) || !r.service || !rcicOk(r.rcic));
    if (bad) { E.textContent = `${bad.name || bad.email || "One client"}: fill in the name, email, service and RCIC.`; return; }
    if (new Set(c.recips.map((r) => r.email)).size < c.recips.length) { E.textContent = "Two clients have the same email. Send them separate notices."; return; }
    if (!c.locked) { if (!c.subject) { E.textContent = "Add a subject."; $("#ntSub").focus(); return; } if (!c.html.replace(/<[^>]*>|&nbsp;|\s/g, "")) { E.textContent = "Write the message."; return; }
      const gap = (c.subject + " " + c.html.replace(/<[^>]*>/g, " ")).match(/\[[^\]\d][^\]]{0,60}\]/); if (gap && !confirm(`The message still has ${gap[0]} in it. Send it anyway?`)) return; }
    const show = subj(c.subject, c.recips);
    if (!confirm(`Send “${show}” to ${c.recips.length === 1 ? `${c.recips[0].name} (${c.recips[0].email})` : `${c.recips.length} clients`}?`)) return;
    btn.disabled = true; S.busy = true; const fails = [], todo = [...c.recips]; let done = 0;
    try {
      await save(true);
      for (const r of todo) { btn.textContent = `Sending ${done + fails.length + 1} of ${todo.length}…`; const { svc, other, ...to } = r;
        for (let k = 0; ; k++) { try { await call("send", { id: c.id, to }); done++; c.recips.splice(c.recips.indexOf(r), 1); break; }
          catch (e) { if (e.busy && k < 3) { await new Promise((x) => setTimeout(x, 1500 * (k + 1))); continue; } if (e.already) c.recips.splice(c.recips.indexOf(r), 1); fails.push(e.message); break; } } }
      if (done) c.locked = true;
      await save(true);
    } catch (e) { fails.push(e.message); }
    S.busy = false;
    if (S.c !== c || S.view !== "make" || !$("#ntMake")) return;
    if (!fails.length) { toast(done === 1 ? "Sent" : `Sent to ${done} clients`); S.c = null; return open(c.id); }
    drawMake(); $("#ntErr").textContent = `${done ? `Sent to ${done}. ` : ""}Not sent: ${fails.join(" ")}`;
  }
  addEventListener("beforeunload", (e) => { if (S.busy || (S.view === "make" && S.c && S.c.dirty)) { e.preventDefault(); e.returnValue = ""; } });

  /* ---------- one notice: who read what, and their questions ---------- */
  async function open(id, quiet) {
    S.view = "one"; if (!quiet) body.innerHTML = `<div class="wpa-empty">Opening…</div>`;
    let d; try { d = await call("notice?id=" + encodeURIComponent(id)); } catch (e) { return fail(e); }
    S.stages = d.stages; S.rcics = d.rcics; if (S.view !== "one") return;
    if (!d.sends.length) return make(d);
    S.d = d; drawOne();
  }
  function receipts(s) {
    const p = (c, t) => `<span class="nt-p ${c}">${t}</span>`, st = s.email_state;
    return [s.withdrawn_at ? p("bad", "Withdrawn " + when(s.withdrawn_at)) : "",
      !s.emailed ? p("bad", "Not confirmed as sent") : /bounced|failed|suppressed/.test(st) ? p("bad", "Email bounced: check the address") : st === "complained" ? p("bad", "Marked as spam") : /delivered|opened|clicked/.test(st) ? p("ok", "Delivered") : p("", "Sent"),
      s.opened_at ? p("ok", `Email opened ${when(s.opened_at)}${s.opens > 1 ? ` (${s.opens}×)` : ""}`) : p("wait", "Email not opened"),
      s.viewed_at ? p("ok", `Page viewed ${when(s.viewed_at)}${s.views > 1 ? ` (${s.views}×)` : ""}`) : p("wait", "Page not viewed"),
      S.d.notice.ack ? (s.acked_at ? p("ok", `Confirmed read ${when(s.acked_at)}`) : p("wait", "Not confirmed as read")) : "", s.reminders ? p("", `Reminded ${when(s.reminded_at)}${s.reminders > 1 ? ` (${s.reminders}×)` : ""}`) : "", s.unread ? p("bad", `${s.unread} new question${s.unread > 1 ? "s" : ""}`) : ""].join(" ");
  }
  /* ---------- reminders to confirm ---------- */
  const canRemind = (s) => S.d.notice.ack && s.emailed && !s.acked_at && !s.withdrawn_at && !/bounced|failed|suppressed|complained/.test(s.email_state || "");
  const recent = (s) => s.reminded_at && Date.now() - Date.parse(s.reminded_at) < 864e5;
  async function remind(L, again, btn) {   // → [sent, problems]
    const label = btn.textContent, fails = []; let done = 0; btn.disabled = true; S.busy = true;
    for (const s of L) { btn.textContent = L.length > 1 ? `Sending ${done + fails.length + 1} of ${L.length}…` : "Sending…";
      for (let k = 0; ; k++) { try { await call("remind", { send: s.id, again }); done++; break; } catch (e) { if (e.busy && k < 2) { await new Promise((x) => setTimeout(x, 1500 * (k + 1))); continue; } fails.push(e.message); break; } } }
    S.busy = false; btn.textContent = label; btn.disabled = false;
    return [done, fails];
  }
  function drawOne() {
    const { notice: n, sends, docs } = S.d;
    const wait = sends.filter(canRemind), due = wait.filter((s) => !recent(s));
    if (window.WPRecent && sends[0]) window.WPRecent.client("notices", n.id, sends[0].name + (sends.length > 1 ? ` +${sends.length - 1}` : ""), "Notice · " + subj(n.subject, sends));
    const link = (u) => (n.links.find((l) => l.url === u) || {}).label || u, hits = (s) => [
      ...n.links.map((l) => ({ i: "🔗", l: l.label, h: s.hits.find((h) => h.kind === "link" && h.ref === l.url), v: "opened" })), ...docs.map((d) => ({ i: "📄", l: d.name, h: s.hits.find((h) => h.kind === "doc" && h.ref === d.id), v: "downloaded" }))]
      .map((x) => `<span>${x.i} ${esc(x.l)}: ${x.h ? `<b>${x.v} ${when(x.h.first_at)}</b>${x.h.n > 1 ? ` (${x.h.n}×)` : ""}` : `<span class="mut">not ${x.v}</span>`}</span>`).join("");
    body.innerHTML = `<div class="nt"><div class="nt-bar"><button class="nt-b" type="button" id="ntBack">← All notices</button><span style="margin-left:auto"></span><button class="nt-b" type="button" id="ntCopy">Copy to a new notice</button><button class="nt-b p" type="button" id="ntMore">Send to more clients</button></div>
      <div class="nt-card"><h3>${esc(subj(n.subject, sends))}</h3><p class="mut">${esc(n.category || "")} · sent ${when(n.sent_at)} · ${sends.length} client${sends.length > 1 ? "s" : ""}</p><details id="ntShow"><summary>Show the email</summary><iframe class="nt-pv" title="The email" sandbox="allow-popups" style="margin-top:10px"></iframe></details>
        <p class="mut">Some mail apps block or auto-load images and scan links, so “Email opened” and link times can be off. “Confirmed read” is the sure sign.</p>
        ${wait.length ? `<div class="nt-bar"><button class="nt-b p" type="button" id="ntRemAll"${due.length ? "" : " disabled"}>🔔 ${due.length ? `Remind ${due.length === 1 ? esc(due[0].name) : `all ${due.length} who haven't confirmed`}` : "Everyone was reminded today"}</button></div><div class="nt-err" id="ntRemErr" role="alert"></div>` : ""}</div>
      ${sends.map((s) => `<div class="nt-card" data-s="${esc(s.id)}"><div class="nt-bar"><b>${esc(s.name)}</b><small>${esc(s.email)}${s.phone ? " · " + esc(s.phone) : ""}</small></div>
        <p class="mut">${esc(s.service)} · ${esc(S.stages[s.stage] || "")} · from ${esc(rcicName(s.rcic_id))} · ${when(s.at)}</p><div class="nt-bar" style="gap:6px">${receipts(s)}</div><div class="nt-hits">${hits(s)}</div>
        ${s.asked ? `<div class="nt-th" data-th="${esc(s.chat_id)}"><span class="mut">Loading questions…</span></div><div class="nt-row"><textarea class="nt-in" data-a="msg" rows="2" aria-label="Your answer" placeholder="Answer ${esc(s.name)}…"></textarea><button class="nt-b p" type="button" data-a="reply">Reply</button></div>` : `<p class="mut">No questions yet.</p>`}
        <div class="nt-bar">${canRemind(s) ? `<button class="nt-b p" type="button" data-a="rem">🔔 Send reminder</button>` : ""}<button class="nt-b" type="button" data-a="link">Copy client link</button>${s.chat_id ? `<button class="nt-b" type="button" data-a="chat">Open in Chats</button>` : ""}<button class="nt-b${s.withdrawn_at ? "" : " red"}" type="button" data-a="wd">${s.withdrawn_at ? "Restore" : "Withdraw"}</button></div><div class="nt-err" data-a="err" role="alert"></div></div>`).join("")}</div>`;
    $("#ntBack").onclick = list;
    $("#ntMore").onclick = () => make(S.d);
    $("#ntCopy").onclick = async (e) => { e.target.disabled = true; try { open((await call("copy", { id: n.id })).id); } catch (x) { toast(x.message); e.target.disabled = false; } };
    if ($("#ntRemAll")) $("#ntRemAll").onclick = async (e) => {
      const skip = wait.length - due.length;
      if (!confirm(`Email a reminder to confirm this notice to ${due.length === 1 ? `${due[0].name} (${due[0].email})` : `${due.length} clients: ${due.map((s) => s.name).join(", ")}`}?${skip ? ` ${skip} reminded in the last day ${skip > 1 ? "are" : "is"} left out.` : ""}`)) return;
      const [ok, bad] = await remind(due, false, e.target); if (ok) toast(ok === 1 ? "Reminder sent" : `Reminder sent to ${ok} clients`);
      if (S.view !== "one" || !S.d || S.d.notice.id !== n.id) return;
      await open(n.id, true); if (bad.length) { const E = $("#ntRemErr"); E ? (E.textContent = bad.join(" ")) : toast(bad[0]); } };
    $("#ntShow").ontoggle = async (e) => { const f = e.target.querySelector("iframe"); if (!e.target.open || f.srcdoc) return; const s = sends[0]; try { f.srcdoc = (await call("preview", { id: n.id, to: { ...s, rcic: s.rcic_id || "none" } })).html.replace("<head>", '<head><base target="_blank">'); } catch (x) { toast(x.message); } };
    $$("[data-s]").forEach((el) => { const s = sends.find((x) => x.id === el.dataset.s), a = (k) => el.querySelector(`[data-a="${k}"]`), err = (x) => (a("err").textContent = x.message);
      a("link").onclick = async () => { try { await navigator.clipboard.writeText(s.link); toast("Link copied"); } catch (x) { prompt("Client link", s.link); } };
      if (a("rem")) a("rem").onclick = async () => {
        if (!confirm(recent(s) ? `${s.name} was already reminded ${when(s.reminded_at)}. Send another reminder now?` : `Email ${s.name} (${s.email}) a reminder to confirm they've read this notice?`)) return;
        const [ok, bad] = await remind([s], true, a("rem")); if (!ok) return err({ message: bad[0] });
        toast("Reminder sent"); if (S.view === "one" && S.d && S.d.notice.id === n.id) open(n.id, true); };
      if (a("chat")) a("chat").onclick = () => { location.hash = "cchat=" + s.chat_id; };
      a("wd").onclick = async () => { if (!s.withdrawn_at && !confirm(`Withdraw this notice from ${s.name}? Their page and documents stop working. The email itself stays in their inbox.`)) return; try { await call("withdraw", { send: s.id, on: !s.withdrawn_at }); open(n.id, true); } catch (x) { err(x); } };
      if (!s.asked) return;
      const th = el.querySelector("[data-th]"), thread = async () => { try { const j = await chat("thread?id=" + encodeURIComponent(s.chat_id)); th.innerHTML = j.messages.map((m) => `<div class="nt-m${m.sender === "admin" ? " me" : ""}">${m.kind === "file" ? "📎 " + esc(m.file_name) + "\n" : m.kind === "voice" ? "🎤 Voice note (open it in Chats)" : ""}${esc(m.body || "")}<br><small>${when(m.created)}</small></div>`).join(""); th.scrollTop = th.scrollHeight; badge(); } catch (x) { th.textContent = x.message; } };
      thread();
      a("reply").onclick = async () => { const t = a("msg").value.trim(); if (!t) return a("msg").focus(); a("reply").disabled = true; a("err").textContent = ""; try { await chat("send", { link: s.chat_id, body: t }); a("msg").value = ""; await thread(); toast("Reply sent"); } catch (x) { err(x); } a("reply").disabled = false; };
    });
  }
  window.WPNotices = { load, badge, focus(id) { focusId = id; }, leave() { clearInterval(bIv); KEY = ""; S.c = S.d = null; S.view = "list"; S.rows = []; } };
})();
