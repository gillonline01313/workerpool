/* Admin → Card requests. Send a client a secure link (/pc/TOKEN) to enter the credit or debit card for a payment made
   on their behalf (IRCC fees etc.) plus name, email, phone and billing address. Card number, expiry and CVV are
   encrypted in the client's browser with this vault's public key; only this browser, unlocked with the vault
   passphrase, can decrypt them, and it copies them straight to the clipboard: they are never shown on screen.
   Loaded by admin/index.html; the API is functions/api/cards/[[path]].js. */
(function () {
  // Integrated File Management System (partner portal): when a client is chosen first (window.WP_CLIENT), this
  // screen shows only that client's items and new ones start with their details.
  const WPC = () => window.WP_CLIENT || null;
  const forClient = (name, email) => { const c = WPC(); if (!c) return true; const e = String(email || "").trim().toLowerCase();
    return c.email ? e === c.email : String(name || "").trim().toLowerCase() === c.name.trim().toLowerCase(); };

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const dayOf = (t) => t ? new Date(t).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }) : "–";
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const ub64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const ITER = 600000, IDLE = 10 * 60 * 1000, CLIP = 30 * 1000;
  let KEY = "", body = null, VAULT = undefined, PRIV = null, lockAt = 0, lockIv = null, clipT = null, bIv = null;
  const S = { filter: "received", q: "", open: null, item: null, list: null, made: null, busy: false };

  const css = `
.cr-wrap{display:flex;flex-direction:column;gap:16px}
.cr-card{border:1px solid var(--line);border-radius:14px;background:var(--surface);padding:16px;display:flex;flex-direction:column;gap:12px}
.cr-card h3{margin:0;font-size:1.05rem}
.cr-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
@media (max-width:800px){.cr-grid{grid-template-columns:1fr 1fr}}
@media (max-width:520px){.cr-grid{grid-template-columns:1fr}}
.cr-l{display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)}
.cr-in{font:inherit;font-size:.9rem;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%}
.cr-btn{font:inherit;font-weight:600;font-size:.86rem;padding:9px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.cr-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.cr-btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.cr-btn:disabled{opacity:.5;cursor:not-allowed}
.cr-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.cr-err{color:#b3412e;font-size:.86rem;min-height:1.2em}
.cr-mut{color:var(--muted);font-size:.86rem}
.cr-vault{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-radius:14px;padding:12px 16px;border:2px solid var(--line);background:var(--surface)}
.cr-vault.on{border-color:#2f7a4f}
.cr-vault.off{border-color:#9a5b1e}
.cr-vault b{font-size:.95rem}
.cr-vault .cr-in{max-width:260px}
.cr-seg{display:flex;gap:6px;flex-wrap:wrap}
.cr-seg button{font:inherit;font-size:.82rem;font-weight:600;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:999px;padding:6px 12px;cursor:pointer}
.cr-seg button[aria-pressed="true"]{background:var(--accent);color:var(--surface);border-color:var(--accent)}
.cr-list{display:flex;flex-direction:column;gap:8px}
.cr-row{display:grid;grid-template-columns:1.4fr 1.3fr .9fr 1fr;gap:10px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:11px 14px;background:var(--surface);cursor:pointer;text-align:left;font:inherit;color:var(--fg)}
.cr-row.new{border:2px solid var(--accent);background:var(--accent-soft)}
@media (max-width:720px){.cr-row{grid-template-columns:1fr 1fr}}
.cr-row small{display:block;color:var(--muted);font-size:.78rem}
.cr-chip{display:inline-block;font-size:.72rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;border-radius:999px;padding:3px 9px;background:var(--line);color:var(--fg)}
.cr-chip.open{background:#f6ebdc;color:#7a4a17}.cr-chip.got{background:#dcefe3;color:#1f5d39}.cr-chip.done{background:var(--line);color:var(--muted)}
.cr-kv{display:grid;grid-template-columns:170px 1fr auto;gap:6px 12px;align-items:center;font-size:.9rem}
.cr-kv dt{color:var(--muted)}.cr-kv dd{margin:0;overflow-wrap:anywhere}
@media (max-width:560px){.cr-kv{grid-template-columns:1fr auto}.cr-kv dt{grid-column:1/-1;margin-top:6px}}
.cr-cp{font:inherit;font-size:.78rem;font-weight:600;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer;white-space:nowrap}
.cr-cp.ok{border-color:#2f7a4f;color:#2f7a4f}
.cr-sec{border:2px solid var(--accent);border-radius:14px;padding:16px;background:var(--surface);display:flex;flex-direction:column;gap:12px}
.cr-pan{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:1.15rem;letter-spacing:.08em}
.cr-cbtns{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.cr-cbtns button{font:inherit;font-weight:700;font-size:.88rem;padding:12px 10px;border-radius:10px;border:1px solid var(--accent);background:var(--accent-soft);color:var(--fg);cursor:pointer}
.cr-cbtns button.ok{background:#2f7a4f;color:#fff;border-color:#2f7a4f}
.cr-cbtns button:disabled{opacity:.45;cursor:not-allowed}
.cr-link{border:2px solid var(--accent);background:var(--accent-soft);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px}
.cr-link input{font:inherit;font-weight:600;padding:10px 12px;border:1px solid var(--accent);border-radius:10px;background:var(--surface);color:var(--fg);flex:1;min-width:220px}
.cr-log{margin:0;padding-left:18px;font-size:.82rem;color:var(--muted);max-height:220px;overflow:auto}
.cr-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#1a2629;color:#fff;padding:10px 16px;border-radius:999px;font-size:.88rem;font-weight:600;z-index:99;box-shadow:0 6px 20px rgba(0,0,0,.25)}`;
  const addCss = () => { if (document.getElementById("crCss")) return; const s = document.createElement("style"); s.id = "crCss"; s.textContent = css; document.head.appendChild(s); };
  const $ = (s) => body && body.querySelector(s);

  async function call(path, data) {
    const r = await fetch("/api/cards/admin/" + path, data === undefined ? { headers: { "x-admin-key": KEY }, cache: "no-store" }
      : { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify(data) });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (r.status === 401) throw new Error("Admin key expired. Lock and unlock again.");
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed.");
    return j;
  }
  function toast(t) { let el = document.getElementById("crToast"); if (!el) { el = document.createElement("div"); el.id = "crToast"; el.className = "cr-toast"; document.body.appendChild(el); }
    el.textContent = t; el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 3500); }

  /* ---------- vault crypto ---------- */
  async function kek(pass, salt, iter) {
    const base = await crypto.subtle.importKey("raw", te.encode(pass), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function wrap(pkcs8, pass, fp) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode("wpvault|" + fp) }, await kek(pass, salt, ITER), pkcs8);
    return { salt: b64(salt), iv: b64(iv), ct: b64(ct), iter: ITER };
  }
  async function unwrapRaw(pass) {
    const w = VAULT.wrapped;
    try { return await crypto.subtle.decrypt({ name: "AES-GCM", iv: ub64(w.iv), additionalData: te.encode("wpvault|" + VAULT.fp) }, await kek(pass, ub64(w.salt), w.iter), ub64(w.ct)); }
    catch (e) { throw new Error("Wrong passphrase."); }
  }
  async function makeVault(pass, reset) {
    const kp = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
    const spki = await crypto.subtle.exportKey("spki", kp.publicKey), pkcs8 = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
    const fp = [...new Uint8Array(await crypto.subtle.digest("SHA-256", spki))].slice(0, 16).map((x) => x.toString(16).padStart(2, "0")).join("");
    await call("vault", { pub: b64(spki), fp, wrapped: await wrap(pkcs8, pass, fp), ...(reset ? { reset: "RESET" } : {}) });
    VAULT = (await call("vault")).vault;
    PRIV = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
    touch();
  }
  async function unlock(pass) {
    const raw = await unwrapRaw(pass);
    PRIV = await crypto.subtle.importKey("pkcs8", raw, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
    touch();
  }
  async function changePass(oldP, newP) {
    const raw = await unwrapRaw(oldP);
    const r = await fetch("/api/cards/admin/vault", { method: "PUT", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ fp: VAULT.fp, wrapped: await wrap(raw, newP, VAULT.fp) }) });
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error(j.error || "Couldn't change the passphrase.");
    VAULT = (await call("vault")).vault;
  }
  function touch() { lockAt = Date.now() + IDLE; if (!lockIv) lockIv = setInterval(tick, 15000); }
  function tick() { if (PRIV && Date.now() > lockAt) { lockVault(); toast("Card vault locked after 10 minutes"); } else vaultBar(); }
  function lockVault() { PRIV = null; lockAt = 0; clearInterval(lockIv); lockIv = null; if ($("#crVault")) { if (S.item && $("#crBack")) drawItem(); else vaultBar(); } }   // only when this tab is on screen
  async function decryptCard(row) {
    if (!PRIV) throw new Error("Unlock the card vault first.");
    if (!row.enc) throw new Error("The card details were deleted.");
    if (row.key_fp && row.key_fp !== VAULT.fp) throw new Error("This card was sealed with an older vault key and can't be opened. Ask the client to enter it again.");
    const raw = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, PRIV, ub64(row.enc.ek));
    const k = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: ub64(row.enc.iv), additionalData: te.encode("wpcard|" + row.id) }, k, ub64(row.enc.ct));
    return JSON.parse(td.decode(pt));
  }

  /* ---------- clipboard ---------- */
  async function copy(text, sensitive) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {   // older browsers: a short-lived hidden textarea
      const t = document.createElement("textarea"); t.value = text; t.setAttribute("readonly", ""); t.style.cssText = "position:fixed;opacity:0;left:-9999px";
      document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand("copy"); } catch (x) {} t.value = ""; t.remove();
      if (!ok) throw new Error("This browser blocked copying. Use Chrome or Edge.");
    }
    if (sensitive) { clearTimeout(clipT); clipT = setTimeout(() => { navigator.clipboard && navigator.clipboard.writeText("").catch(() => {}); }, CLIP); }
  }
  const flash = (b, label) => { const old = b.dataset.l || b.textContent; b.dataset.l = old; b.textContent = label || "Copied ✓"; b.classList.add("ok"); setTimeout(() => { b.textContent = old; b.classList.remove("ok"); }, 1800); };

  /* ---------- badge ---------- */
  async function badge(key) {
    if (key) KEY = key;
    const t = document.getElementById("crTab"); if (!t || !KEY) return;
    try { const j = await call("count"); t.textContent = j.unseen ? `Card requests (${j.unseen} new)` : "Card requests"; t.style.fontWeight = j.unseen ? "700" : ""; } catch (e) {}
    if (!bIv) bIv = setInterval(() => { if (!document.hidden) badge(); }, 60000);
  }

  /* ---------- main ---------- */
  async function load(key, el) {
    KEY = key; body = el; addCss();
    if (S.busy) return;
    if (VAULT === undefined) { try { VAULT = (await call("vault")).vault; } catch (e) { body.innerHTML = `<div class="wpa-empty">Couldn't load card requests: ${esc(e.message)}</div>`; return; } }
    if (S.open) { if (!S.item || S.item.id !== S.open) await openItem(S.open); else if (!$("#crBack")) drawItem(); return; }
    try { S.list = (await call("list")).rows; } catch (e) { body.innerHTML = `<div class="wpa-empty">Couldn't load card requests: ${esc(e.message)}</div>`; return; }
    if ($("#crListWrap")) drawList(); else draw();
    badge();
  }

  function vaultHtml() {
    if (!VAULT) return `<div class="cr-vault off" id="crVault" style="flex-direction:column;align-items:stretch">
      <b>🔐 Set up the card vault (one time)</b>
      <span class="cr-mut">Pick a passphrase only you know. Card details clients send are encrypted for this vault, and only this passphrase can open them. WorkerPool can't recover it: if it's lost, cards already received can't be read and the clients must enter them again. Use at least 12 characters.</span>
      <div class="cr-acts"><input class="cr-in" id="crP1" type="password" autocomplete="new-password" placeholder="New vault passphrase">
        <input class="cr-in" id="crP2" type="password" autocomplete="new-password" placeholder="Type it again">
        <button class="cr-btn" id="crSetup" type="button">Create vault</button></div><div class="cr-err" id="crVErr"></div></div>`;
    if (!PRIV) return `<div class="cr-vault off" id="crVault"><b>🔒 Card vault locked</b><span class="cr-mut">Unlock to copy card details.</span>
      <input class="cr-in" id="crPass" type="password" autocomplete="current-password" placeholder="Vault passphrase">
      <button class="cr-btn" id="crUnlock" type="button">Unlock</button><span class="cr-err" id="crVErr"></span>
      <span style="margin-left:auto" class="cr-acts"><button class="cr-btn g" id="crChange" type="button">Change passphrase</button><button class="cr-btn red" id="crReset" type="button">Reset vault</button></span></div>`;
    const mins = Math.max(1, Math.ceil((lockAt - Date.now()) / 60000));
    return `<div class="cr-vault on" id="crVault"><b>🔓 Card vault unlocked</b><span class="cr-mut">Locks itself in ${mins} min, or when you lock the dashboard. Copied card values are cleared from the clipboard after 30 seconds.</span>
      <button class="cr-btn g" id="crLockV" type="button" style="margin-left:auto">Lock vault</button></div>`;
  }
  function vaultBar() { const v = $("#crVault"); if (!v) return; v.outerHTML = vaultHtml(); wireVault(); }
  function wireVault() {
    const err = $("#crVErr");
    if ($("#crSetup")) $("#crSetup").onclick = async () => {
      const a = $("#crP1").value, b = $("#crP2").value;
      if (a.length < 12) { err.textContent = "Use at least 12 characters."; return; }
      if (a !== b) { err.textContent = "The two passphrases don't match."; return; }
      $("#crSetup").disabled = true; err.textContent = "Creating keys…";
      try { await makeVault(a); toast("Card vault created and unlocked"); draw(); } catch (e) { err.textContent = e.message; $("#crSetup").disabled = false; }
    };
    if ($("#crUnlock")) {
      const go = async () => { const p = $("#crPass").value; if (!p) return; $("#crUnlock").disabled = true; err.textContent = "Unlocking…";
        try { await unlock(p); toast("Card vault unlocked"); if (S.item) drawItem(); else vaultBar(); } catch (e) { err.textContent = e.message; $("#crUnlock").disabled = false; } };
      $("#crUnlock").onclick = go; $("#crPass").onkeydown = (e) => { if (e.key === "Enter") go(); };
    }
    if ($("#crLockV")) $("#crLockV").onclick = () => lockVault();
    if ($("#crChange")) $("#crChange").onclick = async () => {
      const o = prompt("Current vault passphrase"); if (!o) return;
      const n = prompt("New vault passphrase (at least 12 characters)"); if (!n) return;
      if (n.length < 12) return alert("Use at least 12 characters.");
      if (prompt("Type the new passphrase again") !== n) return alert("The two passphrases don't match.");
      try { await changePass(o, n); toast("Passphrase changed"); } catch (e) { alert(e.message); }
    };
    if ($("#crReset")) $("#crReset").onclick = async () => {
      if (prompt("Reset makes a new vault. Every card already received is deleted and can't be read (clients would have to enter them again).\n\nType RESET to continue.") !== "RESET") return;
      const a = prompt("New vault passphrase (at least 12 characters)"); if (!a) return;
      if (a.length < 12) return alert("Use at least 12 characters.");
      if (prompt("Type it again") !== a) return alert("The two passphrases don't match.");
      try { await makeVault(a, true); toast("New vault created"); S.list = (await call("list")).rows; draw(); } catch (e) { alert(e.message); }
    };
  }

  const state = (r) => r.state === "open" ? ["open", "Waiting for client"] : r.state === "expired" ? ["done", "Link expired"] : r.state === "closed" ? ["done", "Link off"]
    : r.paid_at ? ["done", "Payment done"] : r.has_card ? ["got", "Card received"] : ["done", "Card deleted"];
  const inFilter = (r) => S.filter === "all" ? true : S.filter === "open" ? r.state === "open" : S.filter === "received" ? (r.state === "submitted" && r.has_card) : !(r.state === "open" || (r.state === "submitted" && r.has_card));

  function draw() {
    body.innerHTML = `<div class="cr-wrap">${vaultHtml()}
      ${VAULT ? `<div class="cr-card" id="crNew"><h3>Request card details from a client</h3>
        <span class="cr-mut">The client gets a link to enter the card (number, expiry, CVV), name on the card, email, phone and billing address, and authorizes the payment. No sign-up needed.</span>
        <div class="cr-grid">
          <label class="cr-l">Client name *<input class="cr-in" id="cnName"${window.WP_PORTAL ? "" : ` placeholder="Type to find a saved client"`} maxlength="120"></label>
          <label class="cr-l">Email<input class="cr-in" id="cnEmail" type="email" maxlength="160"></label>
          ${window.WP_PORTAL ? "" : `<label class="cr-l">Emails to the client come from (RCIC)<select class="cr-in" id="cnRcic"></select></label>`}
          <label class="cr-l">Phone / WhatsApp<input class="cr-in" id="cnPhone" maxlength="40"></label>
          <label class="cr-l">Payment for<input class="cr-in" id="cnPurpose" maxlength="200" value="IRCC application fees" list="crPurposes"></label>
          <label class="cr-l">Amount (optional)<input class="cr-in" id="cnAmount" maxlength="40" placeholder="e.g. $255 CAD"></label>
          <label class="cr-l">Link works for<select class="cr-in" id="cnDays"><option value="1">1 day</option><option value="3" selected>3 days</option><option value="7">7 days</option><option value="14">14 days</option></select></label>
          <label class="cr-l">Delete card details after<select class="cr-in" id="cnWipe"><option value="1">1 day</option><option value="3">3 days</option><option value="7" selected>7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></label>
          <label class="cr-l" style="grid-column:span 2">Message to the client (optional)<input class="cr-in" id="cnMsg" maxlength="1000"></label>
          <label class="cr-l" style="grid-column:1/-1">Internal note (only you see it)<input class="cr-in" id="cnNote" maxlength="1000"></label>
        </div>
        <datalist id="crPurposes"><option value="IRCC application fees"><option value="IRCC work permit fees"><option value="IRCC visitor visa fees + biometrics"><option value="IRCC study permit fees"><option value="IRCC PR fees + right of PR fee"><option value="Open work permit holder fee"><option value="Employer compliance fee"><option value="Biometrics fee"></datalist>
        <div class="cr-acts"><button class="cr-btn" id="cnMake" type="button">Create link</button><button class="cr-btn g" id="cnSend" type="button">Create &amp; email to client</button><span class="cr-err" id="cnErr"></span></div>
        <div id="crMade"></div></div>` : ""}
      ${VAULT ? `<div id="crListWrap"></div>` : ""}</div>`;
    wireVault();
    if (!VAULT) return;
    const mk = async (send) => {
      const err = $("#cnErr"), v = (id) => $("#" + id).value.trim();
      if (!v("cnName")) { err.textContent = "Type the client's name."; $("#cnName").focus(); return; }
      if (send && !v("cnEmail")) { err.textContent = "Add the client's email, or press Create link and copy it."; $("#cnEmail").focus(); return; }
      err.textContent = ""; S.busy = true;
      try {
        const j = await call("create", { rcic: ($("#cnRcic") || {}).value || "", name: v("cnName"), email: v("cnEmail"), phone: v("cnPhone"), purpose: v("cnPurpose"), amount: v("cnAmount"), days: v("cnDays"), wipe: v("cnWipe"), message: v("cnMsg"), note: v("cnNote"), send });
        S.made = { ...j, name: v("cnName"), phone: v("cnPhone"), purpose: v("cnPurpose"), amount: v("cnAmount"), sentTo: send && j.emailed ? v("cnEmail") : "" };
        ["cnName", "cnEmail", "cnPhone", "cnAmount", "cnMsg", "cnNote"].forEach((id) => { $("#" + id).value = ""; });
        drawMade(); S.list = (await call("list")).rows; S.filter = "open"; drawList();
        if (send && !j.emailed) err.textContent = "Link made, but the email couldn't be sent. Copy the link instead.";
      } catch (e) { err.textContent = e.message; }
      S.busy = false;
    };
    $("#cnMake").onclick = () => mk(false); $("#cnSend").onclick = () => mk(true);
    { const c = WPC(); if (c) { for (const [id, v] of [["cnName", c.name], ["cnEmail", c.email], ["cnPhone", c.phone]]) { const i = $("#" + id); if (i && !i.value) i.value = v || ""; } } }
    if (window.WPConsole && window.WPConsole.rcicSelect) window.WPConsole.rcicSelect($("#cnRcic"));
    if (window.WPClientFind) window.WPClientFind({ name: $("#cnName"), email: $("#cnEmail"), phone: $("#cnPhone") }, () => KEY);
    drawMade(); drawList();
  }
  // Card requests on top (under the vault), a new request one click away (admin/console.js).
  function views() { const W = body.querySelector(".cr-wrap"), N = body.querySelector("#crNew"), L = S.list || []; if (!W || !N) return;
    if (window.WPConsole && window.WPConsole.views) window.WPConsole.views(W, "cards", { cases: body.querySelector("#crListWrap"), make: N, after: N.previousElementSibling,
      casesLabel: "Card requests", makeLabel: "New card request", total: L.length, fresh: ((n) => n ? n + " new" : 0)(L.filter((r) => r.state === "submitted" && !r.admin_seen).length) }); }
  const waNum = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length === 10 ? "1" + d : d.length >= 11 ? d : ""; };
  const waText = (r, link) => `Hi ${String(r.name || "").split(/\s+/)[0]}, please use this secure link to enter the card details for ${r.purpose || "your application fees"}${r.amount ? ` (${r.amount})` : ""}. Your card is encrypted on your phone before it's sent. Please don't send card details by message. ${link}`;
  function linkBox(r, link) {
    return `<div class="cr-link"><b>Link for ${esc(r.name)}${r.sentTo ? ` · emailed to ${esc(r.sentTo)}` : ""}</b>
      <div class="cr-acts"><input readonly value="${esc(link)}" id="crUrl"><button class="cr-btn" type="button" id="crCopyUrl">Copy link</button>
      <a class="cr-btn g" target="_blank" rel="noopener" href="https://wa.me/${waNum(r.phone)}?text=${encodeURIComponent(waText(r, link))}">WhatsApp</a>
      <button class="cr-btn g" type="button" id="crCopyMsg">Copy message</button></div></div>`;
  }
  function wireLink(r, link) {
    if ($("#crCopyUrl")) $("#crCopyUrl").onclick = async (e) => { await copy(link); flash(e.target); };
    if ($("#crCopyMsg")) $("#crCopyMsg").onclick = async (e) => { await copy(waText(r, link)); flash(e.target); };
  }
  function drawMade() { const el = $("#crMade"); if (!el) return; el.innerHTML = S.made ? linkBox(S.made, S.made.link) : ""; if (S.made) wireLink(S.made, S.made.link); }

  function drawList() {
    const el = $("#crListWrap"); if (!el) return;
    const L = S.list || [], q = S.q.toLowerCase();
    const n = (f) => L.filter((r) => { const k = S.filter; S.filter = f; const ok = inFilter(r); S.filter = k; return ok; }).length;
    const rows = L.filter(inFilter).filter((r) => forClient(r.name, r.email)).filter((r) => WPFind(q, [r.name, r.holder, r.email, r.phone, r.purpose, r.last4]));
    el.innerHTML = `<div class="cr-card"><div class="cr-acts" style="justify-content:space-between"><h3>Card requests</h3>
      <input class="cr-in" id="crQ" placeholder="Search name, email, phone, last 4" value="${esc(S.q)}" style="max-width:280px"></div>
      <div class="cr-seg">${[["received", "Card received"], ["open", "Waiting"], ["done", "Done / closed"], ["all", "All"]].map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${S.filter === k}">${l} (${n(k)})</button>`).join("")}</div>
      <div class="cr-list">${rows.length ? rows.map((r) => { const [c, l] = state(r); return `<button type="button" class="cr-row${r.state === "submitted" && !r.admin_seen ? " new" : ""}" data-id="${esc(r.id)}">
        <span><b>${esc(r.name)}</b><small>${esc(r.holder && r.holder !== r.name ? "Card: " + r.holder : r.email || r.phone || "")}</small></span>
        <span>${esc(r.purpose || "")}<small>${esc(r.amount || "")}</small></span>
        <span>${r.last4 ? `${esc(r.brand)} ·· ${esc(r.last4)}` : "–"}<small>${r.has_card ? "deletes " + dayOf(r.wipe_at) : ""}</small></span>
        <span><span class="cr-chip ${c}">${l}</span><small>${r.submitted ? "Received " + when(r.submitted) : "Sent " + dayOf(r.created) + (r.first_open ? " · opened" : "")}</small></span></button>`; }).join("")
        : `<div class="cr-mut">Nothing here.</div>`}</div></div>`;
    el.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => { S.filter = b.dataset.f; drawList(); });
    el.querySelectorAll("[data-id]").forEach((b) => b.onclick = () => openItem(b.dataset.id));
    const qi = $("#crQ"); qi.oninput = () => { S.q = qi.value; const p = qi.selectionStart; drawList(); const x = $("#crQ"); x.focus(); x.setSelectionRange(p, p); };
    views();
  }

  /* ---------- one request ---------- */
  async function openItem(id) {
    S.open = id; body.innerHTML = `<div class="wpa-empty">Loading…</div>`;
    try { S.item = (await call("get?id=" + encodeURIComponent(id))).row; } catch (e) { body.innerHTML = `<div class="wpa-empty">${esc(e.message)}</div>`; S.open = null; return; }
    drawItem(); badge();
  }
  function drawItem() {
    const r = S.item, a = r.addr || {}, [c, l] = state(r);
    if (window.WPRecent) window.WPRecent.client("cards", r.id, r.name, "Card request" + (r.purpose ? " · " + r.purpose : ""));
    const oneLine = [a.line1, a.line2, a.city, [a.prov, a.postal].filter(Boolean).join(" "), a.country].filter(Boolean).join(", ");
    const kv = (label, v, k) => v ? `<dt>${label}</dt><dd>${esc(v)}</dd><button class="cr-cp" type="button" data-cp="${k}">Copy</button>` : "";
    const plain = { holder: r.holder, email: r.c_email, phone: r.c_phone, phoned: String(r.c_phone || "").replace(/\D/g, ""), line1: a.line1, line2: a.line2, city: a.city, prov: a.prov, postal: a.postal, country: a.country, full: oneLine };
    const can = r.has_card && PRIV;
    body.innerHTML = `<div class="cr-wrap">${vaultHtml()}
      <div class="cr-acts"><button class="cr-btn g" id="crBack" type="button">← All card requests</button><span class="cr-chip ${c}">${l}</span></div>
      <div class="cr-card"><h3>${esc(r.name)} · ${esc(r.purpose || "")}${r.amount ? " · " + esc(r.amount) : ""}</h3>
        <span class="cr-mut">Sent ${when(r.created)}${r.email ? " · " + esc(r.email) : ""}${r.phone ? " · " + esc(r.phone) : ""} · ${r.state === "open" ? "link works until " + when(r.expires) : r.submitted ? "received " + when(r.submitted) : "link " + esc(r.state)}${r.opens ? ` · opened ${r.opens}×` : ""}</span>
        ${r.state === "open" ? linkBox(r, r.link) : ""}</div>
      ${r.submitted ? `<div class="cr-sec"><h3>💳 Card</h3>
        ${r.has_card ? `<div class="cr-pan">${esc(r.brand)} •••• •••• •••• ${esc(r.last4)}</div>
          <div class="cr-cbtns">
            <button type="button" data-cc="number" ${can ? "" : "disabled"}>Copy card number</button>
            <button type="button" data-cc="expiry" ${can ? "" : "disabled"}>Copy expiry MM/YY</button>
            <button type="button" data-cc="month" ${can ? "" : "disabled"}>Copy month (MM)</button>
            <button type="button" data-cc="year" ${can ? "" : "disabled"}>Copy year (YY)</button>
            <button type="button" data-cc="year4" ${can ? "" : "disabled"}>Copy year (YYYY)</button>
            <button type="button" data-cc="cvv" ${can ? "" : "disabled"}>Copy CVV</button></div>
          <span class="cr-mut">${PRIV ? "Values go straight to the clipboard and are never shown. Each copy is logged." : "Unlock the card vault above to copy."} Card details are deleted automatically on ${when(r.wipe_at)}.</span>`
          : `<div class="cr-mut">${r.last4 ? esc(r.brand) + " ending " + esc(r.last4) + " · " : ""}card details deleted ${when(r.wiped_at)}${r.wipe_reason ? " (" + esc(r.wipe_reason) + ")" : ""}.</div>`}
        <div class="cr-err" id="crCErr"></div>
        <div class="cr-acts">${r.has_card ? `<button class="cr-btn" id="crPaid" type="button">✓ Payment done · delete card</button><button class="cr-btn g" id="crWipe" type="button">Delete card details now</button>` : ""}
          <button class="cr-btn g" id="crAgain" type="button">Ask client to enter a card again</button></div></div>
      <div class="cr-card"><h3>Cardholder &amp; billing address</h3>
        <dl class="cr-kv">${kv("Name on card", plain.holder, "holder")}${kv("Email", plain.email, "email")}${kv("Phone", plain.phone, "phone")}${plain.phoned && plain.phoned !== plain.phone ? kv("Phone (digits only)", plain.phoned, "phoned") : ""}
          ${kv("Street address", plain.line1, "line1")}${kv("Apt / unit", plain.line2, "line2")}${kv("City", plain.city, "city")}${kv("Province / state", plain.prov, "prov")}${kv("Postal / ZIP", plain.postal, "postal")}${kv("Country", plain.country, "country")}${kv("Full address", plain.full, "full")}</dl></div>
      <div class="cr-card"><h3>Authorization</h3><div style="font-size:.9rem">${esc(r.consent_text)}</div>
        <span class="cr-mut">Signed “${esc(r.consent_name)}” · ${when(r.consent_at)}${r.ip ? " · IP " + esc(r.ip) : ""}</span></div>` : ""}
      <div class="cr-card"><h3>Notes &amp; history</h3>
        <textarea class="cr-in" id="crNote" rows="2" placeholder="Internal note">${esc(r.note || "")}</textarea>
        <div class="cr-acts"><button class="cr-btn g" id="crNoteSave" type="button">Save note</button>
          ${r.state === "open" ? `${r.email ? `<button class="cr-btn g" id="crEmail" type="button">Email link to ${esc(r.email)}</button>` : ""}<button class="cr-btn g" id="crExt" type="button">Extend link 3 days</button><button class="cr-btn g" id="crClose" type="button">Turn off link</button>` : ""}
          ${r.state === "expired" || r.state === "closed" ? `<button class="cr-btn g" id="crExt" type="button">Open link again (3 days)</button>` : ""}
          <button class="cr-btn red" id="crDel" type="button">Delete request</button></div>
        <ol class="cr-log">${(r.log || []).slice().reverse().map((x) => `<li>${when(x.t)} · ${esc(x.a)}</li>`).join("")}</ol></div></div>`;
    wireVault(); if (r.state === "open") wireLink(r, r.link);
    $("#crBack").onclick = back;
    body.querySelectorAll("[data-cp]").forEach((b) => b.onclick = async () => { try { await copy(plain[b.dataset.cp]); flash(b); } catch (e) { toast(e.message); } });
    body.querySelectorAll("[data-cc]").forEach((b) => b.onclick = async () => {
      const err = $("#crCErr"); err.textContent = "";
      try {
        const d = await decryptCard(r), w = b.dataset.cc;
        const v = { number: d.n, expiry: `${d.m}/${String(d.y).slice(-2)}`, month: d.m, year: String(d.y).slice(-2), year4: String(d.y), cvv: d.c }[w];
        await copy(v, true); touch(); flash(b);
        toast(w === "cvv" ? "CVV copied · clipboard clears in 30 s" : "Copied · clipboard clears in 30 s");
        call("log", { id: r.id, what: w }).catch(() => {});
      } catch (e) { err.textContent = e.message; }
    });
    const act = (sel, fn) => { const b = $(sel); if (b) b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { alert(e.message); } b.disabled = false; }; };
    act("#crPaid", async () => { if (!confirm("Mark the payment done? The card details are deleted permanently.")) return; await call("paid", { id: r.id }); await openItem(r.id); });
    act("#crWipe", async () => { if (!confirm("Delete the card details now? This can't be undone.")) return; await call("wipe", { id: r.id }); await openItem(r.id); });
    act("#crAgain", async () => { if (!confirm("Open the same link again so the client can enter a card (e.g. the card was declined)? The current card details are deleted.")) return; await call("again", { id: r.id, days: 3 }); await openItem(r.id); toast("Link open again for 3 days. Send it to the client."); });
    act("#crNoteSave", async () => { await call("note", { id: r.id, note: $("#crNote").value }); toast("Note saved"); });
    act("#crEmail", async () => { await call("email", { id: r.id }); toast("Link emailed"); await openItem(r.id); });
    act("#crExt", async () => { await call("extend", { id: r.id, days: 3 }); await openItem(r.id); });
    act("#crClose", async () => { if (!confirm("Turn off this link? The client won't be able to open it.")) return; await call("close", { id: r.id }); await openItem(r.id); });
    act("#crDel", async () => { if (!confirm("Delete this request and everything in it (card, address, history)?")) return; await call("delete", { id: r.id }); back(); });
  }
  async function back() { S.open = null; S.item = null; body.innerHTML = `<div class="wpa-empty">Loading…</div>`; try { S.list = (await call("list")).rows; } catch (e) {} draw(); badge(); }
  function leave() { S.open = null; S.item = null; PRIV = null; lockAt = 0; clearInterval(lockIv); lockIv = null; }   // dashboard locked: forget the vault key too
  function focus(id) { S.open = id; S.item = null; }   // /admin/#cards=<id> (from Telegram)
  window.WPCards = { load, badge, leave, focus };
})();
try { const k = sessionStorage.getItem("wp_admin"); if (k) window.WPCards.badge(k); } catch (e) {}
