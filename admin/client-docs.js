/* Admin → Admin info & docs: one page per client for what the admin adds: drafts prepared for them, documents received by
   WhatsApp or email, screenshots and notes. Opened from the console search (📁 under the client's name), from an open
   intake form, or from this tool's list; link: /admin/#cdocs=<type>_<record id>.
   Every time something is added it asks to send it to Google Drive. Sent files leave WorkerPool: only the name and the
   Drive link stay. API and folder rules: functions/api/cdocs/[[path]].js, functions/_cdocs.js. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
  const KIND = { received: "Received", draft: "Draft", info: "Info" }, MAX = 40 * 1024 * 1024;
  const files = (n) => n + (n === 1 ? " item" : " items");
  let KEY = "", body = null, ref = null, D = null, busy = "", errs = [], kind = "received", bIv = 0, seq = 0;

  const css = `.cd-wrap{display:flex;flex-direction:column;gap:14px}.cd-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.cd-b{font:inherit;font-weight:600;font-size:.86rem;padding:8px 14px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;text-decoration:none;display:inline-block}
.cd-b.g{background:var(--surface);color:var(--fg);border-color:var(--line)}.cd-b:disabled{opacity:.55;cursor:default}
.cd-n{color:var(--muted);font-size:.84rem;margin:0}.cd-in{font:inherit;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--bg);color:var(--fg);width:100%;box-sizing:border-box}
.cd-drop{border:1.5px dashed var(--line);border-radius:12px;padding:18px;text-align:center;color:var(--muted);font-size:.88rem}.cd-drop.on{border-color:var(--accent);background:var(--accent-soft)}
.cd-warn{border:1px solid #d9a441;background:#d9a44122;border-radius:12px;padding:12px 14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between}
.cd-it{display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;border-top:1px solid var(--line);padding:10px 0}.cd-it>div:first-child{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}
.cd-tag{font-size:.72rem;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--accent-soft);margin-right:6px}.cd-err{color:#b42318;font-size:.86rem;margin:0}
.cd-seg button[aria-pressed="true"]{background:var(--accent);color:var(--surface);border-color:var(--accent)}`;
  async function call(path, opts = {}) {
    const r = await fetch("/api/cdocs/" + path, { ...opts, headers: { "x-admin-key": KEY, ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "That didn't work (" + r.status + "). Try again.");
    return j;
  }
  const post = (path, b) => call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); } catch (e) { prompt("Copy:", text); return; }
    const l = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(() => (btn.textContent = l), 1400);
  }
  const mine = () => body && body.querySelector(".cd-wrap");
  const waiting = () => (D ? D.docs.filter((d) => !d.sent_at) : []);

  /* ---------- screens ---------- */
  async function load(key, el) {
    KEY = key; body = el;
    if (mine() && mine().dataset.ref === String(ref || "")) return;   // the console's timed refresh: nothing typed is lost
    const n = ++seq;
    try {
      if (ref) { const d = await post("open", { ref }); if (n !== seq) return; D = d; errs = []; ref = "c_" + d.client.id; if (window.WPRecent) window.WPRecent.client("cdocs", ref, d.client.name, "Admin info & docs"); draw(); }
      else { const l = await call("list"); if (n !== seq) return; D = null; list(l.rows); }
    } catch (e) { if (n === seq) { ref = null; body.innerHTML = `<div class="wpa-empty">${esc(e.message)}</div>`; } }
  }
  function list(rows) {
    body.innerHTML = `<style>${css}</style><div class="cd-wrap" data-ref=""><div class="wpa-card wide"><h3>Admin info &amp; docs</h3>
      <p class="cd-n">Drafts you prepared, documents received by WhatsApp or email, screenshots and notes, client by client. To open any client, search their name and choose 📁 Admin info &amp; docs.</p>
      <div class="cd-row"><button class="cd-b" type="button" id="cdFind">🔎 Find a client</button></div>
      ${rows.length ? rows.map((r) => `<div class="cd-it"><div><b>${esc(r.name)}</b><br><span class="cd-n">${files(r.total)}${r.waiting ? ` · <b>${r.waiting} not in Google Drive yet</b>` : " · all in Google Drive"} · ${when(r.at)}</span></div>
        <div class="cd-row"><button class="cd-b g" type="button" data-open="${esc(r.id)}">Open</button>${r.folder_link ? `<a class="cd-b g" href="${esc(r.folder_link)}" target="_blank" rel="noopener">Drive folder ↗</a>` : ""}</div></div>`).join("") : `<p class="cd-n">Nothing saved yet.</p>`}</div></div>`;
    body.querySelector("#cdFind").onclick = () => document.getElementById("admFind").click();
    body.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => go("c_" + b.dataset.open)));
  }
  function go(r) { ref = r; D = null; body.innerHTML = `<div class="wpa-empty">Loading…</div>`; load(KEY, body); }

  function draw() {
    if (!D || !body) return;
    const c = D.client, W = waiting(), S = D.docs.filter((d) => d.sent_at), dr = D.drive, keep = {};
    ["cdTitle", "cdText"].forEach((i) => { const x = body.querySelector("#" + i); if (x) keep[i] = x.value; });
    const item = (d) => `<div class="cd-it"><div><span class="cd-tag">${esc(KIND[d.kind] || d.kind)}</span><b>${esc(d.name)}</b><br><span class="cd-n">${kb(d.size)} · added ${when(d.created)}${d.sent_at ? " · in Google Drive" : " · waiting here"}</span></div><div class="cd-row">
      ${d.sent_at ? `<a class="cd-b g" href="${esc(d.link)}" target="_blank" rel="noopener">View ↗</a><button class="cd-b g" type="button" data-cp="${esc(d.link)}">Copy link</button>` : `<button class="cd-b g" type="button" data-view="${d.id}">View</button><button class="cd-b" type="button" data-send="${d.id}"${busy || !dr.connected ? " disabled" : ""}>Send to Drive</button>`}
      <button class="cd-b g" type="button" data-rm="${d.id}"${busy ? " disabled" : ""}>${d.sent_at ? "Take off list" : "Delete"}</button></div></div>`;
    body.innerHTML = `<style>${css}</style><div class="cd-wrap" data-ref="${esc(ref)}"><div><button class="dl" type="button" id="cdBack">← All clients</button></div>
      <div class="wpa-card wide"><h3 style="font-size:1.25rem">${esc(c.name)}</h3><p class="cd-n">Admin info &amp; docs${c.emails ? " · " + esc(c.emails.replace(/,/g, ", ")) : ""}${c.phones ? " · " + esc(c.phones.replace(/,/g, ", ")) : ""}</p>
        ${c.folder_link ? `<div class="cd-row"><span class="cd-n">📁 ${esc(c.folder_name || "Client folder")}</span><a class="cd-b g" href="${esc(c.folder_link)}" target="_blank" rel="noopener">Open folder ↗</a><button class="cd-b g" type="button" data-cp="${esc(c.folder_link)}">Copy folder link</button></div>`
          : `<p class="cd-n">Google Drive folder: the one their intake form was sent to, or a new one in WorkerPool Client Files, is used the first time you send something.</p>`}
        ${dr.connected ? "" : `<div class="cd-warn"><span>Google Drive isn't connected, so files stay here for now.</span><button class="cd-b" type="button" id="cdCon">Connect Google Drive</button></div>`}
        ${W.length ? `<div class="cd-warn"><span><b>${files(W.length)} not in Google Drive yet.</b></span><button class="cd-b" type="button" id="cdAll"${busy || !dr.connected ? " disabled" : ""}>Send ${W.length === 1 ? "it" : "all " + W.length} to Google Drive</button></div>` : ""}
        ${busy ? `<p class="cd-n" role="status">${esc(busy)}</p>` : ""}${errs.map((x) => `<p class="cd-err" role="alert">${esc(x)}</p>`).join("")}</div>
      <div class="wpa-card wide"><h3>Add documents or screenshots</h3>
        <div class="cd-row cd-seg" role="group" aria-label="What is it?">${[["received", "Received (WhatsApp, email…)"], ["draft", "Draft we prepared"], ["info", "Other info"]].map(([v, l]) => `<button class="cd-b g" type="button" data-kind="${v}" aria-pressed="${kind === v}">${l}</button>`).join("")}</div>
        <div class="cd-drop" id="cdDrop"><button class="cd-b" type="button" id="cdPick"${busy ? " disabled" : ""}>Choose files or photos</button><p style="margin:8px 0 0">or drop files here, or paste a screenshot. Up to 40 MB each.</p></div><input type="file" id="cdFile" multiple hidden></div>
      <div class="wpa-card wide"><h3>Add a note</h3><input class="cd-in" id="cdTitle" maxlength="80" placeholder="Title, e.g. WhatsApp call about the LMIA" aria-label="Note title"><textarea class="cd-in" id="cdText" rows="4" maxlength="20000" placeholder="Any information about this client" aria-label="Note"></textarea>
        <div class="cd-row"><button class="cd-b" type="button" id="cdNote"${busy ? " disabled" : ""}>Save note</button></div></div>
      ${W.length ? `<div class="wpa-card wide"><h3>Waiting to be sent (${W.length})</h3>${W.map(item).join("")}</div>` : ""}
      <div class="wpa-card wide"><h3>In Google Drive (${S.length})</h3>${S.length ? S.map(item).join("") + (S.length > 1 ? `<div class="cd-row"><button class="cd-b g" type="button" id="cdCpAll">Copy all links</button></div>` : "") + `<p class="cd-n">Links open for people your Drive folder is shared with.</p>` : `<p class="cd-n">Nothing sent yet.</p>`}</div></div>`;
    const $ = (s) => body.querySelector(s), all = (s, f) => body.querySelectorAll(s).forEach(f);
    for (const i in keep) $("#" + i).value = keep[i];
    $("#cdBack").onclick = () => { if (!busy) go(null); };
    $("#cdPick").onclick = () => $("#cdFile").click();
    $("#cdFile").onchange = (e) => add([...e.target.files]);
    all("[data-kind]", (b) => (b.onclick = () => { kind = b.dataset.kind; all("[data-kind]", (x) => x.setAttribute("aria-pressed", x === b)); }));
    const dz = $("#cdDrop");
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("on"); }; dz.ondragleave = () => dz.classList.remove("on");
    dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove("on"); add([...e.dataTransfer.files]); };
    $("#cdNote").onclick = async (e) => {
      const text = $("#cdText").value.trim(); if (!text) { $("#cdText").focus(); return; }
      e.target.disabled = true; const at = D;
      try { const j = await post("note", { client: c.id, title: $("#cdTitle").value, text }); at.docs.unshift(j.doc); errs = []; if (D === at) { $("#cdTitle").value = ""; $("#cdText").value = ""; draw(); badge(); ask([j.doc]); } }
      catch (x) { errs = [x.message]; if (D === at) draw(); }
    };
    if ($("#cdAll")) $("#cdAll").onclick = () => send(waiting());
    if ($("#cdCon")) $("#cdCon").onclick = connect;
    if ($("#cdCpAll")) $("#cdCpAll").onclick = (e) => copy(S.map((d) => `${d.name}: ${d.link}`).join("\n"), e.target);
    all("[data-cp]", (b) => (b.onclick = () => copy(b.dataset.cp, b)));
    const byId = (id) => D.docs.find((d) => d.id === id);
    all("[data-send]", (b) => (b.onclick = () => send([byId(b.dataset.send)])));
    all("[data-view]", (b) => (b.onclick = () => view(byId(b.dataset.view), b)));
    all("[data-rm]", (b) => (b.onclick = async () => {
      const d = byId(b.dataset.rm), at = D;
      if (!confirm(d.sent_at ? `Take "${d.name}" off this list?\n\nThe file stays in Google Drive; only its link here is removed.` : `Delete "${d.name}" for good?\n\nIt hasn't been sent to Google Drive, so there is no other copy here.`)) return;
      try { await post("remove", { doc: d.id }); at.docs = at.docs.filter((x) => x !== d); errs = []; badge(); } catch (x) { errs = [x.message]; }
      if (D === at) draw();
    }));
  }

  /* ---------- add, ask, send ---------- */
  async function add(list) {
    if (!list.length || busy || !D) return;
    const at = D, k = kind, fresh = []; errs = [];
    for (let i = 0; i < list.length; i++) {
      const f = list[i]; busy = `Adding ${i + 1} of ${list.length}: ${f.name}`; if (D === at) draw();
      try {
        if (f.size > MAX) throw new Error("it's over 40 MB.");
        const j = await call(`upload?client=${at.client.id}&kind=${k}`, { method: "POST", headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(f.name) }, body: f });
        at.docs.unshift(j.doc); fresh.push(j.doc);
      } catch (x) { errs.push(`${f.name}: ${x.message}`); }
    }
    busy = ""; badge(); if (D !== at) return;
    draw(); if (fresh.length) ask(fresh);
  }
  // Asked every time something is added.
  function ask(fresh) {
    if (!D.drive.connected) return;   // the page already says to connect it
    const W = waiting(), old = document.getElementById("cdAsk"); if (old) old.remove();
    const ov = document.createElement("div"); ov.id = "cdAsk"; ov.className = "adm-ov";
    ov.innerHTML = `<div class="adm-find" role="alertdialog" aria-label="Send to Google Drive?" style="padding:18px;gap:12px"><b style="font-size:1.1rem">Send to Google Drive now?</b>
      <p class="cd-n">${fresh.length === 1 ? `“${esc(fresh[0].name)}” was added` : files(fresh.length) + " were added"} for ${esc(D.client.name)}.${W.length > fresh.length ? ` ${files(W.length)} in total are waiting.` : ""} Once in Drive, the copy here is removed and the link stays.</p>
      <div class="cd-row"><button class="cd-b" type="button" data-y>Send ${W.length === 1 ? "it" : "all " + W.length} to Google Drive</button><button class="cd-b g" type="button" data-n>Not now</button></div></div>`;
    document.body.appendChild(ov);
    ov.querySelector("[data-n]").onclick = () => ov.remove();
    ov.querySelector("[data-y]").onclick = () => { ov.remove(); send(waiting()); };
    ov.onkeydown = (e) => { if (e.key === "Escape") ov.remove(); };
    ov.querySelector("[data-y]").focus();
  }
  async function send(list) {
    if (!list.length || busy || !D) return;
    const at = D; errs = []; let ok = 0;
    for (let i = 0; i < list.length; i++) {
      const d = list[i]; busy = `Sending ${i + 1} of ${list.length} to Google Drive: ${d.name}`; if (D === at) draw();
      try { const j = await post("send", { doc: d.id }); Object.assign(d, j.doc); at.client.folder_link = j.folder_link; at.client.folder_name = j.folder_name; ok++; }
      catch (x) { errs.push(`${d.name}: ${x.message}`); if (/isn't connected|expired or was removed/i.test(x.message)) { at.drive.connected = false; break; } }
    }
    busy = ""; badge(); if (D !== at) return;
    draw(); if (ok) toast(`${files(ok)} sent to Google Drive ✓`);
  }
  function toast(t) { const x = document.createElement("div"); x.setAttribute("role", "status"); x.textContent = t; x.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--fg);color:var(--bg);padding:10px 16px;border-radius:999px;font-size:.9rem;z-index:1100"; document.body.appendChild(x); setTimeout(() => x.remove(), 3000); }
  async function view(d, b) {
    const show = /^(application\/pdf|image\/(jpeg|png|webp|gif)|text\/plain|audio\/|video\/)/.test(d.type), w = show ? window.open("", "_blank") : null;
    b.disabled = true;
    try {
      const r = await fetch("/api/cdocs/file?doc=" + d.id, { headers: { "x-admin-key": KEY } }); if (!r.ok) throw new Error("That file couldn't be opened.");
      const u = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: show ? d.type + (d.type === "text/plain" ? ";charset=utf-8" : "") : "application/octet-stream" }));
      if (w) w.location = u; else { const a = document.createElement("a"); a.href = u; a.download = d.name; a.click(); }
      setTimeout(() => URL.revokeObjectURL(u), 120000);
    } catch (x) { if (w) w.close(); alert(x.message); }
    b.disabled = false;
  }
  async function connect(e) {
    const b = e.target, w = window.open("", "_blank");
    try {
      const r = await fetch("/api/gdrive/start", { method: "POST", headers: { "x-admin-key": KEY } }), j = await r.json(); if (!j.ok) throw new Error(j.error);
      if (w) w.location = j.url; else location.href = j.url;
      b.textContent = "Finish signing in to Google, then come back";
    } catch (x) { if (w) w.close(); alert(x.message); }
  }
  // Back from Google's sign-in: check the connection again.
  addEventListener("focus", async () => {
    const at = D; if (!at || at.drive.connected || !KEY || !mine()) return;
    try { const r = await fetch("/api/gdrive/status", { headers: { "x-admin-key": KEY } }), j = await r.json(); if (j.ok && j.connected && D === at && mine()) { at.drive = j; errs = []; draw(); } } catch (e) {}
  });
  addEventListener("paste", (e) => {
    if (!D || !mine() || !mine().offsetParent || !e.clipboardData) return;
    const f = [...e.clipboardData.files]; if (!f.length) return;   // pasted text goes where it was pasted
    e.preventDefault();
    const at = new Date().toLocaleString("sv-SE").slice(0, 19).replace(/:/g, "-");
    add(f.map((x, i) => (/^image\.\w+$/.test(x.name) ? new File([x], `Screenshot ${at}${f.length > 1 ? " " + (i + 1) : ""}.${x.name.split(".").pop()}`, { type: x.type }) : x)));
  });

  /* ---------- count on the tool: files not in Google Drive yet ---------- */
  async function badge(key) {
    if (key) KEY = key;
    const run = async () => { const t = document.getElementById("cdTab"); if (!t || !KEY) return; try { const j = await call("badge"); t.textContent = "Admin info & docs" + (j.n ? ` (${j.n})` : ""); } catch (e) {} };
    clearInterval(bIv); bIv = setInterval(run, 120000); await run();
  }
  function focus(id) { ref = id; D = null; }
  function leave() { KEY = ""; ref = null; D = null; clearInterval(bIv); const a = document.getElementById("cdAsk"); if (a) a.remove(); }
  window.WPClientDocs = { load, badge, focus, leave };
})();
