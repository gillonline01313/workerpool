/* Admin → Secure drop: a message and/or files, encrypted in this browser, behind a link that opens once.
   Encryption: assets/drop-crypto.js. API: functions/api/drop/[[path]].js. The page that opens a link: drop/index.html.
   The link is shown once and can't be shown again. The private label stays in this browser only (localStorage wp_drop_labels). */
(function () {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
  const when = (t) => new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const ST = { waiting: "Not opened yet", opened: "Opened", expired: "Expired", locked: "Deleted: 5 wrong passcodes", cancelled: "Cancelled" };
  const css = `
.sd{display:grid;gap:16px;max-width:760px}
.sd-c{border:1px solid var(--line);border-radius:14px;padding:18px;background:var(--surface);display:grid;gap:14px;min-width:0}
.sd h3{margin:0}.sd p{margin:0}
.sd label{display:grid;gap:5px;font-size:.84rem;font-weight:600;min-width:0}
.sd small,.sd-m{font-size:.8rem;color:var(--muted);font-weight:400}
.sd input,.sd select,.sd textarea{font:inherit;font-size:1rem;font-weight:400;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--fg);width:100%;min-width:0;box-sizing:border-box}
.sd textarea{min-height:110px;resize:vertical}
.sd-g{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.sd-b{font:inherit;font-weight:600;font-size:.9rem;padding:10px 16px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}
.sd-b.p{background:var(--accent);border-color:var(--accent);color:var(--surface)}.sd-b:disabled{opacity:.55}
.sd-r{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.sd-r input{flex:1 1 220px;width:auto}
.sd-f{display:flex;justify-content:space-between;gap:10px;align-items:center;font-size:.88rem;overflow-wrap:anywhere}
.sd-e{color:#b3412e;font-size:.88rem}
.sd-new{border:2px solid var(--accent)}
.sd-i{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)}
@media (max-width:560px){.sd-g{grid-template-columns:1fr}.sd-c{padding:14px}}
@media (prefers-color-scheme:dark){.sd-e{color:#ff9d8a}}`;
  let KEY = "", root = null, C = null, files = [], made = null, busy = false, rows = null, RC = null;
  const $ = (s) => root.querySelector(s);
  const labels = () => { try { return JSON.parse(localStorage.getItem("wp_drop_labels") || "{}"); } catch (e) { return {}; } };
  const setLabels = (l) => { try { localStorage.setItem("wp_drop_labels", JSON.stringify(l)); } catch (e) {} };
  async function api(path, opts = {}) {
    const r = await fetch("/api/drop/admin/" + path, { cache: "no-store", ...opts, headers: { "x-admin-key": KEY, ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "That didn't work. Try again.");
    return j;
  }
  function copy(btn, text) {
    const ok = () => { const t = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(() => (btn.textContent = t), 1500); };
    navigator.clipboard.writeText(text).then(ok, () => { const i = btn.parentNode.querySelector("input"); if (i) { i.focus(); i.select(); } });
  }
  function draw() {
    root.innerHTML = `<div class="sd" id="sdWrap"><div id="sdMade"></div>
      <form class="sd-c" id="sdForm" autocomplete="off"><div><h3>New secure drop</h3><p class="sd-m">Encrypted on this device. The link opens once, then everything is permanently deleted.</p></div>
        <label>Message<textarea id="sdMsg" maxlength="100000" placeholder="Optional if you add files"></textarea></label>
        <div><label>Files<input type="file" id="sdFile" multiple></label><div id="sdFiles"></div><small>Up to 25 MB together.</small></div>
        <div class="sd-g">
          <label>Who it's from<select id="sdFrom"><option value="">Don't show a name</option></select><small>For client files, pick the RCIC so the client knows it's genuine.</small></label>
          <label>Delete if not opened within<select id="sdHours"><option value="1">1 hour</option><option value="24" selected>24 hours</option><option value="72">3 days</option><option value="168">7 days</option></select></label>
          <label>Passcode (optional)<input id="sdPass" maxlength="64" autocapitalize="off" spellcheck="false" placeholder="At least 6 characters"><small>Give it by phone or text, not with the link. 5 wrong tries delete the contents.</small></label>
          <label>Private label (optional)<input id="sdLabel" maxlength="80"><small>Only on this device, to tell your drops apart.</small></label>
        </div>
        <p class="sd-e" id="sdErr" role="alert"></p>
        <div><button class="sd-b p" id="sdGo">Encrypt and make link</button></div>
        <p class="sd-m">The link and the page it opens don't show WorkerPool, unless your message, files or the name you pick do. Whatever you use to send the link can still identify you. The recipient can keep a copy of what they open.</p>
      </form>
      <div class="sd-c"><h3>Your drops</h3><div id="sdList"><p class="sd-m">Loading…</p></div></div></div>`;
    $("#sdFile").onchange = (e) => { files.push(...e.target.files); e.target.value = ""; drawFiles(); };
    $("#sdForm").onsubmit = (e) => { e.preventDefault(); make(); };
    drawFiles(); drawMade(); drawFrom();
  }
  async function drawFrom() {
    if (!RC) { try { RC = (await api("rcics")).rows; } catch (e) { return; } }
    const s = $("#sdFrom"); if (!s || s.options.length > 1) return;
    RC.forEach((r) => { const t = r.name + (r.licence ? `, RCIC ${r.licence}` : "") + (r.firm ? ` · ${r.firm}` : ""); s.add(new Option(t, t)); });
  }
  function drawFiles() {
    $("#sdFiles").innerHTML = files.map((f, i) => `<div class="sd-f"><span>${esc(f.name)} · ${kb(f.size)}</span><button type="button" class="sd-b" data-rm="${i}">Remove</button></div>`).join("");
    $("#sdFiles").querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => { files.splice(+b.dataset.rm, 1); drawFiles(); });
  }
  async function make() {
    if (busy) return;
    const err = $("#sdErr"), go = $("#sdGo"), message = $("#sdMsg").value, pass = $("#sdPass").value.trim(), hours = $("#sdHours").value, from = $("#sdFrom").value, label = $("#sdLabel").value.trim();
    err.textContent = "";
    if (!message.trim() && !files.length) { err.textContent = "Write a message or add a file."; return; }
    if (files.reduce((n, f) => n + f.size, 0) > C.MAX_BYTES) { err.textContent = "The files are over 25 MB together. Remove one or make it smaller."; return; }
    if (pass && pass.length < 6) { err.textContent = "Use at least 6 characters for the passcode, or leave it empty."; return; }
    busy = true; go.disabled = true; go.textContent = "Encrypting…";
    try {
      const code = C.newCode(), k = await C.keysFor(code, pass), box = await C.seal(k.enc, { from, message, files });
      go.textContent = "Uploading…";
      const r = await api(`create?hours=${hours}&pass=${pass ? 1 : 0}`, { method: "POST", body: box, headers: { "content-type": "application/octet-stream", "x-drop-id": await C.sha256hex(await C.idFor(code)), "x-drop-auth": await C.sha256hex(k.auth) } });
      if (label) { const l = labels(); l[r.row] = label; setLabels(l); }
      made = { link: `${r.base}#${code}`, expires: r.expires, pass: !!pass, row: r.row };
      files = []; draw(); $("#sdMade").scrollIntoView({ behavior: "smooth", block: "center" }); list();
    } catch (e) { err.textContent = e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : e.message; go.disabled = false; go.textContent = "Encrypt and make link"; }
    busy = false;
  }
  function drawMade() {
    const el = $("#sdMade"); if (!made) { el.innerHTML = ""; return; }
    el.innerHTML = `<div class="sd-c sd-new"><div><h3>Your one-time link</h3><p>Copy it now: it can't be shown again. If nobody opens it by ${when(made.expires)}, it's deleted.</p></div>
      <div class="sd-r"><input readonly value="${esc(made.link)}" aria-label="One-time link"><button type="button" class="sd-b p" id="sdCopy">Copy link</button>${navigator.share ? `<button type="button" class="sd-b" id="sdShare">Share</button>` : ""}<button type="button" class="sd-b" id="sdHide">Done</button></div>
      <p class="sd-m">${made.pass ? "Send the passcode separately, by phone or text. " : ""}Don't open it yourself to test it: that uses it up.</p></div>`;
    $("#sdCopy").onclick = (e) => copy(e.target, made.link);
    if ($("#sdShare")) $("#sdShare").onclick = () => navigator.share({ url: made.link }).catch(() => {});
    $("#sdHide").onclick = () => { made = null; drawMade(); };
  }
  async function list() {
    try { rows = (await api("list")).rows; } catch (e) { const l = $("#sdList"); if (l) l.innerHTML = `<p class="sd-e">${esc(e.message)}</p>`; return; }
    const l = labels(), el = $("#sdList"); if (!el) return;
    const keep = {}; rows.forEach((r) => { if (l[r.id]) keep[r.id] = l[r.id]; }); setLabels(keep);
    el.innerHTML = rows.length ? rows.map((r) => `<div class="sd-i"><div><b>${esc(l[r.id] || "Drop made " + when(r.created))}</b><br><span class="sd-m">${ST[r.state] || esc(r.state)}${r.state === "waiting" ? `, until ${when(r.expires)}` : ` ${when(r.ended)}`} · ${kb(r.size)}${r.pass ? " · passcode" : ""}</span></div>
      ${r.state === "waiting" ? `<button type="button" class="sd-b" data-x="${esc(r.id)}">Cancel and delete</button>` : ""}</div>`).join("") + `<p class="sd-m">Finished drops leave this list after 7 days.</p>` : `<p class="sd-m">None yet.</p>`;
    el.querySelectorAll("[data-x]").forEach((b) => b.onclick = async () => {
      if (!confirm("Delete this drop now? The link will stop working and the contents can't be recovered.")) return;
      b.disabled = true; try { await api("cancel", { method: "POST", body: JSON.stringify({ id: b.dataset.x }) }); } catch (e) { alert(e.message); }
      if (made && made.row === b.dataset.x) { made = null; drawMade(); }
      list();
    });
  }
  window.WPSecureDrop = { async load(key, el) {
    KEY = key; root = el;
    if (!document.getElementById("sdCss")) { const s = document.createElement("style"); s.id = "sdCss"; s.textContent = css; document.head.appendChild(s); }
    if (!C) C = await import("/assets/drop-crypto.js?v=2");
    if (!$("#sdWrap")) draw();   // the minute refresh only redraws the list, so a half-written drop is kept
    await list();
  } };
})();
