/* Admin → Chats. A private chat link for each client (link-based, no sign-up), for every discussion about their file:
   messages, files, voice notes and voice calls. Links work until you turn them off; opening the link again picks the
   chat up where it was left. New messages and incoming calls show here (badge, sound, desktop alert) on any tab.
   Loaded by admin/index.html; the API is functions/api/cchat/[[path]].js; calls and recording use /assets/cc-media.js. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
  const tm = (t) => new Date(t).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });
  const when = (t) => { if (!t) return "–"; const d = new Date(t), n = new Date();
    return d.toDateString() === n.toDateString() ? tm(t) : d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: d.getFullYear() === n.getFullYear() ? undefined : "numeric" }); };
  const full = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const ago = (t) => { if (!t) return "never opened"; const s = (Date.now() - Date.parse(t)) / 1000;
    return s < 40 ? "online now" : s < 3600 ? `last seen ${Math.round(s / 60)} min ago` : s < 86400 ? `last seen ${Math.round(s / 3600)} h ago` : `last seen ${when(t)}`; };
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const digits = (p) => String(p || "").replace(/[^\d]/g, "");
  let KEY = "", body = null, pollT = null, threadT = null, prevUnread = null, lastSig = "", mounted = false;
  const S = { rows: [], ring: [], cur: null, msgs: [], last: 0, clientRead: 0, filter: "active", q: "", made: null, form: false, edit: false, turn: false, files: true, blobs: new Map() };

  const css = `
.cc-top{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.cc-top input{flex:1;min-width:180px}
.cc-in{font:inherit;font-size:.9rem;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%}
.cc-btn{font:inherit;font-weight:600;font-size:.85rem;padding:8px 14px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none;white-space:nowrap}
.cc-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.cc-btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.cc-btn.call{background:#2f8a55;border-color:#2f8a55;color:#fff}
.cc-btn:disabled{opacity:.5;cursor:not-allowed}
.cc-seg{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden}
.cc-seg button{font:inherit;font-size:.8rem;font-weight:600;border:0;background:var(--surface);color:var(--muted);padding:7px 12px;cursor:pointer}
.cc-seg button[aria-pressed="true"]{background:var(--accent);color:var(--surface)}
.cc-form{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
@media (max-width:900px){.cc-form{grid-template-columns:1fr 1fr}}
@media (max-width:560px){.cc-form{grid-template-columns:1fr}}
.cc-form label{display:flex;flex-direction:column;gap:4px;font-size:.76rem;font-weight:600;color:var(--muted)}
.cc-form .w{grid-column:1/-1}
.cc-made{border:2px solid var(--accent);background:var(--accent-soft);border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px}
.cc-url{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.cc-url input{flex:1;min-width:200px;font:inherit;font-size:.88rem;font-weight:600;padding:8px 11px;border:1px solid var(--accent);border-radius:9px;background:var(--surface);color:var(--fg)}
.cc-grid{display:grid;grid-template-columns:320px minmax(0,1fr);gap:12px;min-height:560px}
#ccBack{display:none}
@media (max-width:820px){.cc-grid{grid-template-columns:1fr}.cc-grid.open .cc-list{display:none}#ccBack{display:inline-flex}}
.cc-list{display:flex;flex-direction:column;gap:6px;max-height:720px;overflow-y:auto}
.cc-item{font:inherit;text-align:left;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--fg);padding:10px 12px;cursor:pointer;display:flex;flex-direction:column;gap:2px}
.cc-item[aria-current="true"]{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}
.cc-item.off{opacity:.6}
.cc-item .r1{display:flex;justify-content:space-between;gap:8px;align-items:center}
.cc-item small{font-size:.76rem;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cc-item .ab{color:var(--accent);font-weight:600}
.cc-on{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2f8a55;margin-right:5px}
.cc-un{background:#d4572f;color:#fff;border-radius:999px;font-size:.7rem;font-weight:700;padding:1px 7px}
.cc-conv{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:12px;overflow:hidden;min-height:560px;background:var(--surface);position:relative}
.cc-head{padding:12px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:8px}
.cc-head .r{display:flex;gap:10px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}
.cc-head b{font-size:1.02rem}
.cc-head small{display:block;color:var(--muted);font-size:.78rem}
.cc-acts{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.cc-msgs{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:6px;background:var(--bg);max-height:560px;min-height:300px}
.cc-m{max-width:78%;padding:7px 11px 5px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.9rem}
.cc-m.c{align-self:flex-start;background:var(--surface);border:1px solid var(--line);border-bottom-left-radius:4px}
.cc-m.a{align-self:flex-end;background:var(--accent);color:var(--surface);border-bottom-right-radius:4px}
.cc-m .t{display:block;text-align:right;font-size:.68rem;opacity:.7;margin-top:2px}
.cc-m.sys{align-self:center;background:transparent;font-size:.8rem;color:var(--muted);padding:2px}
.cc-day{align-self:center;font-size:.7rem;font-weight:700;color:var(--muted);background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:2px 10px;margin:6px 0 2px}
.cc-m img{display:block;max-width:100%;max-height:300px;border-radius:9px;margin:2px 0 4px;cursor:pointer;background:var(--line)}
.cc-m audio{display:block;width:min(260px,100%);height:38px}
.cc-f{font:inherit;color:inherit;background:none;border:0;padding:4px 0;cursor:pointer;display:flex;gap:9px;align-items:center;text-align:left}
.cc-f i{font-style:normal;width:36px;height:36px;border-radius:9px;background:color-mix(in srgb,currentColor 14%,transparent);display:grid;place-items:center;font-size:.66rem;font-weight:700;flex:none}
.cc-f b{display:block;font-weight:600;overflow-wrap:anywhere}.cc-f small{opacity:.75;font-size:.74rem}
.cc-reply{display:flex;gap:8px;padding:10px;border-top:1px solid var(--line);align-items:flex-end}
.cc-reply textarea{flex:1;font:inherit;font-size:.92rem;padding:9px 11px;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--fg);resize:vertical;min-height:44px;max-height:200px}
.cc-rec{display:flex;gap:10px;align-items:center;padding:10px;border-top:1px solid var(--line)}
.cc-rec i{width:11px;height:11px;border-radius:50%;background:#d64541;animation:ccP 1s infinite}
@keyframes ccP{50%{opacity:.3}}
.cc-rec b{flex:1;font-variant-numeric:tabular-nums}
.cc-err{color:#b3412e;font-size:.84rem;padding:0 12px;min-height:0}
.cc-err:not(:empty){padding:6px 12px}
.cc-note{color:var(--muted)}
.cc-drop{position:absolute;inset:0;background:color-mix(in srgb,var(--accent) 82%,transparent);color:var(--surface);display:grid;place-items:center;font-weight:700;font-size:1.1rem;z-index:3;pointer-events:none}
.cc-empty{margin:auto;color:var(--muted);text-align:center;padding:30px;font-size:.9rem}
.cc-call{position:fixed;right:18px;bottom:18px;z-index:9000;width:300px;max-width:calc(100vw - 36px);background:#16302c;color:#fff;border-radius:18px;padding:16px;box-shadow:0 18px 50px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:12px;animation:ccIn .25s ease-out}
@keyframes ccIn{from{transform:translateY(20px);opacity:0}}
.cc-call .who{display:flex;gap:12px;align-items:center}
.cc-call .av{width:46px;height:46px;border-radius:50%;background:rgba(255,255,255,.14);display:grid;place-items:center;font-weight:700;font-size:1.1rem;flex:none}
.cc-call.ring .av{animation:ccR 1.2s infinite}
@keyframes ccR{0%{box-shadow:0 0 0 0 rgba(127,207,158,.6)}100%{box-shadow:0 0 0 16px transparent}}
.cc-call b{display:block;font-size:1rem}.cc-call small{opacity:.8;font-variant-numeric:tabular-nums}
.cc-call .bt{display:flex;gap:8px}
.cc-call .bt button{flex:1;font:inherit;font-weight:700;border:0;border-radius:999px;padding:10px;cursor:pointer;color:#fff;background:rgba(255,255,255,.16)}
.cc-call .bt .ok{background:#2f9e5b}.cc-call .bt .no{background:#d64541}.cc-call .bt .on{background:#fff;color:#16302c}
@media (prefers-reduced-motion:reduce){.cc-call,.cc-call.ring .av,.cc-rec i{animation:none}}
.cc-toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:var(--fg);color:var(--bg);padding:9px 16px;border-radius:999px;font-size:.86rem;z-index:9001;max-width:90vw;cursor:pointer}
.cc-zoom{position:fixed;inset:0;z-index:9002;background:rgba(0,0,0,.88);display:grid;place-items:center;padding:16px;cursor:zoom-out}
.cc-zoom img{max-width:100%;max-height:100%}`;
  function addCss() { if (document.getElementById("ccCss")) return; const s = document.createElement("style"); s.id = "ccCss"; s.textContent = css; document.head.appendChild(s); }

  async function api(path, opts = {}) {
    const r = await fetch("/api/cchat/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, ...(typeof opts.body === "string" ? { "content-type": "application/json" } : {}), ...(opts.headers || {}) }, cache: "no-store" });
    if (r.status === 401) throw new Error("auth");
    const j = await r.json().catch(() => ({ ok: false, error: "Network problem." }));
    if (!j.ok) throw new Error(j.error || "Request failed.");
    return j;
  }
  const post = (path, data) => api(path, { method: "POST", body: JSON.stringify(data) });
  const $ = (s) => (body ? body.querySelector(s) : null);
  const cur = () => S.rows.find((r) => r.id === S.cur);
  const isOn = () => { const t = document.querySelector('#tabs button[data-t="cchat"]'); return t && t.getAttribute("aria-pressed") === "true" && body && body.querySelector("#ccRoot"); };
  function toast(t, onclick) { const d = document.createElement("div"); d.className = "cc-toast"; d.textContent = t; if (onclick) d.onclick = () => { d.remove(); onclick(); }; document.body.appendChild(d); setTimeout(() => d.remove(), 6000); }
  const waText = (r) => encodeURIComponent(`Hi ${String(r.name || "").split(" ")[0]}, this is your private chat link with the WorkerPool team. Use it for everything about your file: messages, documents, voice notes and calls.\n\n${r.link}\n\nPlease keep it private.`);
  const wa = (r) => `https://wa.me/${digits(r.phone).length >= 10 ? (digits(r.phone).length === 10 ? "1" + digits(r.phone) : digits(r.phone)) : ""}?text=${waText(r)}`;
  async function copy(text, btn) { try { await navigator.clipboard.writeText(text); } catch (e) { const i = document.createElement("textarea"); i.value = text; document.body.appendChild(i); i.select(); document.execCommand("copy"); i.remove(); }
    if (btn) { const l = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(() => (btn.textContent = l), 1600); } }

  /* ---------- polling (runs on every tab while the console is unlocked) ---------- */
  let inflight = null;
  function poll() { if (!inflight) inflight = pollOnce().finally(() => (inflight = null)); return inflight; }
  async function pollOnce() {
    clearTimeout(pollT);
    if (!KEY) return;
    try {
      const j = await api("list");
      S.rows = j.rows; S.ring = j.ring; S.turn = j.turn; S.files = j.files;
      const unread = S.rows.reduce((n, r) => n + (r.state === "active" && !(r.id === S.cur && isOn() && !document.hidden) ? r.unread : 0), 0);
      if (prevUnread !== null && unread > prevUnread) alertNew();
      prevUnread = unread; badge(unread);
      // incoming call: ring on whatever tab you're on
      const ring = S.ring[0];
      call.observe(ring ? { id: ring.id, state: "ringing", offer: ring.offer } : (call.state === "incoming" ? null : undefined), ring && ring.link_id);
      if (isOn()) { const sig = JSON.stringify(S.rows.map((r) => [r.id, r.updated, r.unread, r.state, r.client_seen && Date.now() - Date.parse(r.client_seen) < 4e4])); if (sig !== lastSig) { lastSig = sig; drawList(); drawHead(); } }
    } catch (e) { if (e.message === "auth") { KEY = ""; pollT = null; return; } }
    pollT = setTimeout(poll, document.hidden ? 10000 : (isOn() ? 3000 : 5000));
  }
  function badge(n) {
    const t = document.querySelector('#tabs button[data-t="cchat"]'); if (t) t.textContent = "Chats" + (n ? ` (${n})` : "");
  }
  function alertNew() {
    const r = S.rows.filter((x) => x.unread && x.state === "active").sort((a, b) => (a.updated < b.updated ? 1 : -1))[0]; if (!r) return;
    const [, kind, text] = String(r.last || "").split("|");
    const what = kind === "voice" ? "🎤 Voice note" : kind === "file" ? "📎 " + text : text;
    if (window.WPMedia) WPMedia.beep();
    if (!(r.id === S.cur && isOn() && !document.hidden)) toast(`💬 ${r.name}: ${String(what || "").slice(0, 80)}`, () => openChat(r.id, true));
    if (document.hidden && "Notification" in window && Notification.permission === "granted") {
      try { const n = new Notification(`${r.name} · WorkerPool chat`, { body: String(what || "New message").slice(0, 140), tag: "cc-" + r.id }); n.onclick = () => { window.focus(); openChat(r.id, true); n.close(); }; } catch (e) {}
    }
  }
  function goTab() { const t = document.querySelector('#tabs button[data-t="cchat"]'); if (t && t.getAttribute("aria-pressed") !== "true") t.click(); }
  async function openChat(id, switchTab) { S.cur = id; S.made = null; S.form = false; if (switchTab) goTab(); if (isOn()) { drawAll(); } }

  /* ---------- voice calls ---------- */
  const audioEl = document.createElement("audio"); audioEl.autoplay = true; audioEl.setAttribute("playsinline", ""); document.body.appendChild(audioEl);
  const call = window.WPMedia ? new WPMedia.Call({
    post: (b) => fetch("/api/cchat/admin/call", { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ ...b, link: call.ctx }) }).then((r) => r.json()).catch(() => ({ ok: false, error: "Network problem." })),
    poll: (cid) => api(`call?id=${encodeURIComponent(call.ctx)}&cid=${encodeURIComponent(cid)}`).then((j) => j.call),
    ice: () => api(`ice?id=${encodeURIComponent(call.ctx)}`).then((j) => j.iceServers),
    audioEl, onChange: (st, info) => showCall(info),
  }) : { observe() {}, state: "idle" };
  let callIv = null, wasIn = "";
  // answered or declined here: take the "is calling" notification away
  async function clearRing(id) { try { const r = await navigator.serviceWorker.getRegistration("/admin/"); (await r.getNotifications({ tag: "call:" + id })).forEach((n) => { if (n.data && n.data.kind === "call") n.close(); }); } catch (e) {} }
  function showCall(info = {}) {
    clearInterval(callIv);
    if (call.state === "incoming") wasIn = call.ctx; else if (wasIn) { clearRing(wasIn); wasIn = ""; }
    let box = document.getElementById("ccCall");
    const r = S.rows.find((x) => x.id === call.ctx) || { name: "Client" };
    if (call.state === "idle") {
      if (box) box.remove();
      if (info.error) toast(info.error); else if (info.ended) toast(info.secs ? `Call with ${r.name} ended · ${fmt(info.secs)}` : info.ended);
      if (isOn()) { drawHead(); thread(); }
      return;
    }
    if (!box) { box = document.createElement("div"); box.id = "ccCall"; box.className = "cc-call"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Voice call"); document.body.appendChild(box); }
    box.classList.toggle("ring", call.state === "incoming" || call.state === "calling");
    const ini = esc(String(r.name || "?").trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase());
    const status = call.state === "incoming" ? "is calling you…" : call.state === "active" ? fmt(call.elapsed()) : info.note || "Connecting…";
    box.innerHTML = `<div class="who"><span class="av">${ini}</span><div><b>${esc(r.name)}</b><small id="ccCallSt">${esc(status)}</small>${r.about ? `<small style="display:block">${esc(r.about)}</small>` : ""}</div></div>
      <div class="bt">${call.state === "incoming" ? `<button class="no" type="button" data-c="no">Decline</button><button class="ok" type="button" data-c="yes">Accept</button>`
        : `<button type="button" data-c="mute" class="${call.muted ? "on" : ""}">${call.muted ? "Unmute" : "Mute"}</button><button class="no" type="button" data-c="end">End</button>`}
        <button type="button" data-c="open" title="Open this chat">Chat</button></div>`;
    box.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => {
      const c = b.dataset.c;
      if (c === "yes") { if (window.WPMedia) WPMedia.unlock(); call.accept(); }
      else if (c === "no") call.decline();
      else if (c === "end") call.hangup();
      else if (c === "mute") { call.mute(!call.muted); showCall({ note: info.note }); }
      else if (c === "open") openChat(call.ctx, true);
    });
    if (call.state === "incoming" && document.hidden && "Notification" in window && Notification.permission === "granted") {
      try { const n = new Notification(`📞 ${r.name} is calling`, { body: "Open the admin console to answer.", tag: "cc-call", requireInteraction: true }); n.onclick = () => { window.focus(); n.close(); }; } catch (e) {}
    }
    if (call.state === "active") callIv = setInterval(() => { const s = document.getElementById("ccCallSt"); if (s) s.textContent = fmt(call.elapsed()); }, 500);
    if (isOn()) drawHead();
  }
  async function startCall() {
    const r = cur(); if (!r || call.state !== "idle") return;
    if (!WPMedia.canCall) return toast("This browser can't make calls. Use Chrome, Edge or Safari.");
    call.start(r.id);
  }
  addEventListener("beforeunload", () => { if (call.state !== "idle" && call.state !== "incoming") call.hangup(); });

  /* ---------- the tab ---------- */
  function mount() {
    addCss();
    body.innerHTML = `<div class="wpa-card wide" id="ccRoot" style="gap:14px">
      <div class="cc-top"><button class="cc-btn" type="button" id="ccNew">+ New chat link</button>
        <input class="cc-in" id="ccQ" type="search" placeholder="Search name, phone, email or file…" value="${esc(S.q)}">
        <span class="cc-seg" id="ccSeg">${[["active", "Active"], ["unread", "Unread"], ["revoked", "Turned off"], ["all", "All"]].map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${S.filter === k}">${l}</button>`).join("")}</span>
        <button class="cc-btn g" type="button" id="ccAlerts" hidden>🔔 Turn on desktop alerts</button></div>
      <div id="ccForm"></div>
      <div class="cc-grid" id="ccGrid"><div class="cc-list" id="ccList"></div><div class="cc-conv" id="ccConv"></div></div>
      <p class="cc-note" style="margin:0;font-size:.78rem">Each link opens the client's chat at <b>workerpool.ca/c/…</b> without signing up and keeps working until you turn it off. Clients can send PDFs, photos, Word, Excel and ZIP files up to 25 MB, voice notes up to 5 minutes, and call you: your phone gets a notification even when the app is closed. ${S.turn ? "Calls use the TURN relay when needed." : "Tip: add TURN_KEY_ID and TURN_KEY_API_TOKEN (Cloudflare Realtime TURN) so calls connect on strict office or mobile networks too."}</p></div>`;
    $("#ccNew").onclick = () => { S.form = !S.form; S.made = null; drawForm(); if (S.form) setTimeout(() => $("#ccName") && $("#ccName").focus(), 30); };
    $("#ccQ").oninput = (e) => { S.q = e.target.value; drawList(); };
    $("#ccSeg").querySelectorAll("button").forEach((b) => b.onclick = () => { S.filter = b.dataset.f; $("#ccSeg").querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawList(); });
    const al = $("#ccAlerts");
    if ("Notification" in window && Notification.permission === "default") { al.hidden = false; al.onclick = () => Notification.requestPermission().then(() => (al.hidden = true)); }
    mounted = true;
  }
  function drawAll() { if (!body || !body.querySelector("#ccRoot")) mount(); drawForm(); drawList(); drawConv(); }

  function drawForm() {
    const F = $("#ccForm"); if (!F) return;
    if (S.made) {
      const r = S.made;
      F.innerHTML = `<div class="cc-made"><b>Chat link ready for ${esc(r.name)}</b>
        <div class="cc-url"><input readonly value="${esc(r.link)}" onclick="this.select()"><button class="cc-btn" type="button" id="ccMCopy">Copy link</button>
        <a class="cc-btn g" target="_blank" rel="noopener" href="${wa(r)}">WhatsApp</a><button class="cc-btn g" type="button" id="ccMOpen">Open chat</button><button class="cc-btn g" type="button" id="ccMX">Close</button></div>
        <small class="cc-note">${r.emailed ? "We also emailed the link to " + esc(r.email) + ". " : ""}The link keeps working until you turn it off.</small></div>`;
      $("#ccMCopy").onclick = (e) => copy(r.link, e.target);
      $("#ccMOpen").onclick = () => { const id = r.id; S.made = null; drawForm(); openChat(id); };
      $("#ccMX").onclick = () => { S.made = null; drawForm(); };
      return;
    }
    if (!S.form) { F.innerHTML = ""; return; }
    F.innerHTML = `<form class="cc-form" id="ccF" autocomplete="off">
      <label>Client's name *<input class="cc-in" id="ccName" maxlength="100" required></label>
      <label>Phone / WhatsApp<input class="cc-in" id="ccPhone" maxlength="40" inputmode="tel"></label>
      <label>Email<input class="cc-in" id="ccEmail" type="email" maxlength="160"></label>
      <label>File or service<input class="cc-in" id="ccAbout" maxlength="200" placeholder="e.g. Work permit restoration"></label>
      <label class="w">First message (optional, shown in the chat)<textarea class="cc-in" id="ccHello" rows="2" maxlength="2000" placeholder="Hi, please send your passport, current permit and job offer here. You can also call us from this chat."></textarea></label>
      <label class="w">Emails to the client come from (RCIC)<select class="cc-in" id="ccRcic"></select></label>
      <label class="w" style="flex-direction:row;align-items:center;gap:8px;color:var(--fg);font-weight:500"><input type="checkbox" id="ccMail"> Email the link to the client</label>
      <div class="w cc-top"><button class="cc-btn" type="submit">Create chat link</button><button class="cc-btn g" type="button" id="ccFX">Cancel</button><span class="cc-err" id="ccFErr" style="padding:0"></span></div></form>`;
    $("#ccFX").onclick = () => { S.form = false; drawForm(); };
    if (window.WPConsole && window.WPConsole.rcicSelect) window.WPConsole.rcicSelect($("#ccRcic"));
    $("#ccF").onsubmit = async (e) => {
      e.preventDefault(); const b = e.target.querySelector("[type=submit]"); b.disabled = true; $("#ccFErr").textContent = "";
      const d = { name: $("#ccName").value.trim(), phone: $("#ccPhone").value.trim(), email: $("#ccEmail").value.trim(), about: $("#ccAbout").value.trim(), hello: $("#ccHello").value.trim(), sendEmail: $("#ccMail").checked, rcic: ($("#ccRcic") || {}).value || "" };
      try { const j = await post("create", d); S.form = false; S.made = { ...d, id: j.id, link: j.link, emailed: d.sendEmail && d.email }; S.filter = "active"; await poll(); drawAll(); }
      catch (x) { $("#ccFErr").textContent = x.message === "auth" ? "Admin key expired. Unlock again." : x.message; b.disabled = false; }
    };
  }

  function shown() {
    const q = S.q.trim().toLowerCase();
    return S.rows.filter((r) => (S.filter === "all" || (S.filter === "revoked" ? r.state !== "active" : S.filter === "unread" ? r.unread > 0 : r.state === "active"))
      && (WPFind(q, [r.name, r.phone, r.email, r.about]) || digits(r.phone).includes(digits(q) || "x")));
  }
  function drawList() {
    const L = $("#ccList"); if (!L) return;
    const rows = shown();
    L.innerHTML = rows.length ? rows.map((r) => {
      const [snd, kind, text] = String(r.last || "").split("|");
      const last = !r.last ? "No messages yet" : (snd === "admin" ? "You: " : "") + (kind === "voice" ? "🎤 Voice note" : kind === "call" ? "📞 " + text : kind === "file" ? "📎 " + text : text);
      const online = r.client_seen && Date.now() - Date.parse(r.client_seen) < 4e4;
      const unread = r.unread && !(r.id === S.cur);
      return `<button class="cc-item${r.state !== "active" ? " off" : ""}" type="button" data-id="${esc(r.id)}" aria-current="${r.id === S.cur}">
        <span class="r1"><b>${online ? '<span class="cc-on" title="Online now"></span>' : ""}${esc(r.name)}</b>${unread ? `<span class="cc-un">${r.unread}</span>` : `<small>${when(r.updated)}</small>`}</span>
        ${r.about ? `<small class="ab">${esc(r.about)}</small>` : ""}<small>${esc(String(last).slice(0, 90))}</small>${r.state !== "active" ? "<small>Link turned off</small>" : ""}</button>`;
    }).join("") : `<div class="wpa-empty">${S.rows.length ? "No chats match." : "No chat links yet. Click <b>+ New chat link</b>, then send the link to your client."}</div>`;
    L.querySelectorAll("[data-id]").forEach((b) => b.onclick = () => openChat(b.dataset.id));
  }

  function drawConv() {
    const C = $("#ccConv"); if (!C) return;
    const r = cur(); $("#ccGrid").classList.toggle("open", !!r);
    clearTimeout(threadT);
    if (!r) { C.innerHTML = `<div class="cc-empty">Pick a chat, or make a new chat link for a client.</div>`; return; }
    S.msgs = []; S.last = 0; S.edit = false;
    C.innerHTML = `<div class="cc-head" id="ccHead"></div><div class="cc-msgs" id="ccMsgs"><div class="cc-empty">Loading…</div></div><div class="cc-err" id="ccErr" role="alert"></div>
      <div class="cc-reply" id="ccReply"><button class="cc-btn g" type="button" id="ccAtt" title="PDF, photos, Word, Excel or ZIP up to 25 MB">📎</button><input type="file" id="ccFile" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.xls,.xlsx,.zip">
        <button class="cc-btn g" type="button" id="ccMic" title="Record a voice note">🎤</button>
        <textarea id="ccText" rows="2" maxlength="4000" placeholder="Message ${esc(r.name)} (Enter to send, Shift+Enter for a new line)"></textarea><button class="cc-btn" type="button" id="ccSend">Send</button></div>
      <div class="cc-rec" id="ccRec" hidden><i></i><b id="ccRecT">0:00</b><button class="cc-btn g" type="button" id="ccRecX">Cancel</button><button class="cc-btn" type="button" id="ccRecGo">Send voice note</button></div>`;
    drawHead();
    const T = $("#ccText");
    $("#ccSend").onclick = send;
    T.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
    $("#ccAtt").onclick = () => { const f = $("#ccFile"); f.value = ""; f.click(); };
    $("#ccFile").onchange = () => sendFiles([...$("#ccFile").files]);
    $("#ccMic").onclick = recStart; $("#ccRecX").onclick = recCancel; $("#ccRecGo").onclick = recSend;
    let n = 0; const drop = document.createElement("div"); drop.className = "cc-drop"; drop.textContent = `Drop files to send to ${r.name}`; drop.hidden = true; C.appendChild(drop);
    C.ondragenter = (e) => { if ([...e.dataTransfer.types].includes("Files")) { n++; drop.hidden = false; } };
    C.ondragleave = () => { if (--n <= 0) { n = 0; drop.hidden = true; } };
    C.ondragover = (e) => e.preventDefault();
    C.ondrop = (e) => { e.preventDefault(); n = 0; drop.hidden = true; if (e.dataTransfer.files.length) sendFiles([...e.dataTransfer.files]); };
    T.onpaste = (e) => { const fs = [...(e.clipboardData && e.clipboardData.files || [])]; if (fs.length) { e.preventDefault(); sendFiles(fs); } };
    thread(true).then(() => T.focus());
  }
  function drawHead() {
    const H = $("#ccHead"), r = cur(); if (!H || !r) return;
    if (window.WPRecent) window.WPRecent.client("cchat", r.id, r.name, "Chat" + (r.about ? " · " + r.about : ""));
    if (S.edit) return; // don't wipe the edit form on a refresh
    const off = r.state !== "active", inCall = call.state !== "idle";
    H.innerHTML = `<div class="r"><div><button class="cc-btn g" type="button" id="ccBack" style="padding:4px 10px;margin-bottom:6px" aria-label="Back to the list">← Chats</button>
        <b>${esc(r.name)}</b>${r.about ? ` <span class="pill">${esc(r.about)}</span>` : ""}
        <small>${[r.phone && esc(r.phone), r.email && esc(r.email)].filter(Boolean).join(" · ") || "No phone or email saved"}</small>
        <small>${off ? "🔒 Link turned off " + when(r.revoked) : (r.client_seen && Date.now() - Date.parse(r.client_seen) < 4e4 ? '<span class="cc-on"></span><b style="font-size:.78rem;color:#2f8a55">Online now</b>' : esc(ago(r.client_seen)))} · opened ${r.opens || 0}× · made ${full(r.created)} · ${r.files || 0} file${r.files === 1 ? "" : "s"}</small></div>
      <div class="cc-acts"><button class="cc-btn call" type="button" id="ccCallB" ${off || inCall ? "disabled" : ""}>📞 Call</button>
        ${r.crm_id ? `<button class="cc-btn g" type="button" id="ccCrm">Open CRM</button>` : ""}<button class="cc-btn g" type="button" id="ccEdit">Edit</button>
        ${off ? `<button class="cc-btn" type="button" id="ccOn">Turn link back on</button>` : `<button class="cc-btn red" type="button" id="ccOff">Turn off link</button>`}</div></div>
      ${off ? "" : `<div class="cc-url"><input readonly value="${esc(r.link)}" onclick="this.select()" aria-label="Chat link"><button class="cc-btn" type="button" id="ccCopy">Copy link</button>
        <a class="cc-btn g" target="_blank" rel="noopener" href="${wa(r)}">WhatsApp</a>${r.email ? `<button class="cc-btn g" type="button" id="ccMailL">Email link</button>` : ""}<button class="cc-btn g" type="button" id="ccRot" title="Make a new link; the old one stops working. The chat history stays.">Replace link</button></div>`}`;
    const on = (id, f) => { const b = H.querySelector("#" + id); if (b) b.onclick = f; };
    on("ccBack", () => { S.cur = null; drawList(); drawConv(); });
    on("ccCallB", startCall);
    on("ccCrm", () => { if (window.WPCrm && r.crm_id) { window.WPCrm.focus(r.crm_id); const t = document.querySelector('[data-t="crm"]'); if (t) t.click(); } });
    on("ccCopy", (e) => copy(r.link, e.target));
    on("ccMailL", async (e) => { const b = e.target; b.disabled = true; try { await post("email-link", { link: r.id }); b.textContent = "Emailed ✓"; } catch (x) { err(x.message); b.disabled = false; } });
    on("ccOff", async () => { if (!confirm(`Turn off ${r.name}'s chat link? They won't be able to open the chat until you turn it back on. Everything stays here.`)) return; await act("state", { link: r.id, on: false }); });
    on("ccOn", () => act("state", { link: r.id, on: true }));
    on("ccRot", async () => { if (!confirm(`Make a new link for ${r.name}? The current link stops working right away; the chat history stays. Send them the new link.`)) return; await act("rotate", { link: r.id }); });
    on("ccEdit", () => editForm(r));
  }
  async function act(path, data) { try { await post(path, data); lastSig = ""; await poll(); drawHead(); drawList(); } catch (x) { err(x.message); } }
  function editForm(r) {
    S.edit = true; const H = $("#ccHead");
    H.innerHTML = `<form class="cc-form" id="ccE"><label>Name *<input class="cc-in" id="ceN" maxlength="100" required value="${esc(r.name)}"></label><label>Phone / WhatsApp<input class="cc-in" id="ceP" maxlength="40" value="${esc(r.phone || "")}"></label>
      <label>Email<input class="cc-in" id="ceE" type="email" maxlength="160" value="${esc(r.email || "")}"></label><label>File or service<input class="cc-in" id="ceA" maxlength="200" value="${esc(r.about || "")}"></label>
      <div class="w cc-top"><button class="cc-btn" type="submit">Save</button><button class="cc-btn g" type="button" id="ceX">Cancel</button><span class="cc-err" id="ceErr" style="padding:0"></span></div></form>`;
    H.querySelector("#ceX").onclick = () => { S.edit = false; drawHead(); };
    H.querySelector("#ccE").onsubmit = async (e) => {
      e.preventDefault();
      try { await post("edit", { link: r.id, name: H.querySelector("#ceN").value.trim(), phone: H.querySelector("#ceP").value.trim(), email: H.querySelector("#ceE").value.trim(), about: H.querySelector("#ceA").value.trim() });
        S.edit = false; lastSig = ""; await poll(); drawHead(); drawList(); }
      catch (x) { H.querySelector("#ceErr").textContent = x.message; }
    };
  }
  const err = (t) => { const e = $("#ccErr"); if (e) e.textContent = t === "auth" ? "Admin key expired. Unlock again." : t || ""; };

  /* ---------- messages ---------- */
  async function thread(first) {
    clearTimeout(threadT);
    const id = S.cur; if (!id || !$("#ccMsgs")) return;
    try {
      const j = await api(`thread?id=${encodeURIComponent(id)}&after=${S.last}`);
      if (id !== S.cur) return;
      const fresh = j.messages.filter((m) => m.id > S.last);
      const seenChanged = j.clientRead !== S.clientRead; S.clientRead = j.clientRead;
      if (fresh.length) { S.msgs.push(...fresh); S.last = fresh[fresh.length - 1].id; const r = cur(); if (r) { r.unread = 0; }
        if (!first && fresh.some((m) => m.sender === "client") && window.WPMedia) WPMedia.beep(); }
      if (fresh.length || seenChanged || first) drawMsgs(first);
      if (fresh.length) { prevUnread = S.rows.reduce((n, r) => n + (r.state === "active" && r.id !== S.cur ? r.unread : 0), 0); badge(prevUnread); }
    } catch (e) { if (e.message === "auth") return err("auth"); }
    if (id === S.cur && isOn()) threadT = setTimeout(thread, document.hidden ? 10000 : 3000);
  }
  function msgHTML(m) {
    if (m.kind === "call") return `<div class="cc-m sys">📞 ${esc(m.body)} · ${m.sender === "admin" ? "you called" : "they called"} · ${tm(m.created)}</div>`;
    const mine = m.sender === "admin"; let inner = "";
    if (m.kind === "voice") inner = `<span style="font-size:.78rem;opacity:.85">🎤 Voice note${m.secs ? " · " + fmt(m.secs) : ""}</span><audio controls preload="none" data-mid="${m.id}"></audio><button class="cc-f" type="button" data-dl="${m.id}" data-name="${esc(m.file_name)}"><small>${kb(m.file_size)} · Download</small></button>`;
    else if (m.kind === "file" && /^image\/(png|jpeg)$/.test(m.file_type)) inner = `<img data-mid="${m.id}" data-name="${esc(m.file_name)}" alt="${esc(m.file_name)}" title="Click to view · ${esc(m.file_name)}"><button class="cc-f" type="button" data-dl="${m.id}" data-name="${esc(m.file_name)}"><small>${esc(m.file_name)} · ${kb(m.file_size)} · Download</small></button>${m.body ? esc(m.body) : ""}`;
    else if (m.kind === "file") inner = `<button class="cc-f" type="button" data-dl="${m.id}" data-name="${esc(m.file_name)}"><i>${esc((m.file_name.split(".").pop() || "").toUpperCase().slice(0, 4))}</i><span><b>${esc(m.file_name)}</b><small>${kb(m.file_size)} · Download</small></span></button>${m.body ? esc(m.body) : ""}`;
    else inner = esc(m.body);
    return `<div class="cc-m ${mine ? "a" : "c"}">${inner}<span class="t">${tm(m.created)}${mine && m.id <= S.clientRead ? " · Seen" : ""}</span></div>`;
  }
  function drawMsgs(force) {
    const box = $("#ccMsgs"); if (!box) return;
    const near = force || box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    let html = "", day = "";
    S.msgs.forEach((m) => { const d = new Date(m.created).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", year: "numeric" }); if (d !== day) { html += `<div class="cc-day">${d}</div>`; day = d; } html += msgHTML(m); });
    box.innerHTML = html || `<div class="cc-empty">No messages yet. Send the link to ${esc((cur() || {}).name || "the client")} and say hello.</div>`;
    box.querySelectorAll("img[data-mid]").forEach(async (i) => { try { i.src = await blob(i.dataset.mid); i.onload = () => { if (near) box.scrollTop = box.scrollHeight; }; } catch (e) { i.alt = "Couldn't load the image"; } });
    box.querySelectorAll("audio[data-mid]").forEach((a) => {
      a.addEventListener("play", async function once() { if (a.dataset.ready) return; a.removeEventListener("play", once); a.pause(); try { a.src = await blob(a.dataset.mid); a.dataset.ready = 1; a.play(); } catch (e) { err("Couldn't load that voice note."); } });
    });
    if (near) box.scrollTop = box.scrollHeight;
  }
  async function blob(mid) {
    const k = S.cur + ":" + mid; if (S.blobs.has(k)) return S.blobs.get(k);
    const r = await fetch(`/api/cchat/admin/file?id=${encodeURIComponent(S.cur)}&mid=${mid}`, { headers: { "x-admin-key": KEY } });
    if (!r.ok) throw new Error("Couldn't open that file.");
    const u = URL.createObjectURL(await r.blob()); S.blobs.set(k, u); return u;
  }
  document.addEventListener("click", async (e) => {
    const d = e.target.closest("#ccMsgs [data-dl]"), im = e.target.closest("#ccMsgs img[data-mid]");
    if (im && im.src) { const z = document.createElement("div"); z.className = "cc-zoom"; z.innerHTML = `<img src="${im.src}" alt="">`; z.onclick = () => z.remove(); document.body.appendChild(z); return; }
    if (!d) return;
    try { const u = await blob(d.dataset.dl); const a = document.createElement("a"); a.href = u; a.download = d.dataset.name || "file"; a.click(); } catch (x) { err(x.message); }
  });

  async function send() {
    const T = $("#ccText"), text = T.value.trim(); if (!text) return;
    const b = $("#ccSend"); b.disabled = true; err("");
    try { const j = await post("send", { link: S.cur, body: text }); T.value = ""; await thread();
      if (j.emailed) err(""), toast("They're not on the chat right now, so we also emailed them."); }
    catch (x) { err(x.message); }
    b.disabled = false; T.focus();
  }
  function up(path, data, headers) {
    return fetch("/api/cchat/admin/" + path, { method: "POST", headers: { "x-admin-key": KEY, "x-link-id": S.cur, "content-type": "application/octet-stream", ...headers }, body: data })
      .then((r) => r.json().catch(() => ({ ok: false, error: "Network problem." })));
  }
  const OK = /\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?|zip)$/i;
  async function sendFiles(files) {
    const a = $("#ccAtt"); if (!a) return; a.disabled = true; err("");
    for (let i = 0; i < files.length; i++) {
      const f = files[i]; let name = f.name || "image.png";
      if (!/\.[a-z0-9]+$/i.test(name) && /^image\/(png|jpeg)$/.test(f.type)) name += f.type === "image/png" ? ".png" : ".jpg";
      if (!OK.test(name)) { err(`${name}: send a PDF, photo, Word, Excel or ZIP file.`); continue; }
      if (f.size > 25 * 1024 * 1024) { err(`${name} is over 25 MB.`); continue; }
      a.textContent = `${i + 1}/${files.length}…`;
      const j = await up("file", f, { "x-file-name": encodeURIComponent(name) }).catch(() => ({ ok: false, error: "Network problem." }));
      if (!j.ok) err(`${name}: ${j.error || "couldn't send."}`);
    }
    a.textContent = "📎"; a.disabled = false; await thread();
  }
  let rec = null;
  async function recStart() {
    err("");
    try { rec = await WPMedia.record({ max: 300, onTick: (s) => { const t = $("#ccRecT"); if (t) t.textContent = fmt(s) + " / 5:00"; }, onAuto: recSend });
      $("#ccReply").hidden = true; $("#ccRec").hidden = false; }
    catch (x) { err(x.message); }
  }
  function recCancel() { if (rec) rec.cancel(); rec = null; if ($("#ccRec")) { $("#ccRec").hidden = true; $("#ccReply").hidden = false; } }
  async function recSend() {
    if (!rec) return; const r = rec; rec = null; $("#ccRec").hidden = true; $("#ccReply").hidden = false;
    const out = await r.stop(); if (!out) return;
    const j = await up("voice", out.blob, { "x-duration": String(out.secs) }).catch(() => ({ ok: false, error: "Network problem." }));
    if (!j.ok) err(j.error || "Couldn't send the voice note."); await thread();
  }

  /* ---------- hooks for admin/index.html ---------- */
  window.WPClientChat = {
    async load(key, el) {
      KEY = key; body = el;
      const fresh = !el.querySelector("#ccRoot");
      if (fresh) { mount(); lastSig = ""; $("#ccList").innerHTML = `<div class="wpa-empty">Loading…</div>`; }
      await poll();
      if (fresh) drawAll(); else { drawList(); drawHead(); } // the console refreshes every minute: keep forms and the open chat as they are
    },
    badge(key) { KEY = key; poll(); },
    leave() { KEY = ""; clearTimeout(pollT); pollT = null; clearTimeout(threadT); if (call.state !== "idle" && call.hangup) call.hangup(); },
    focus(id) { if (!id) return; S.cur = id; S.made = null; S.form = false; if (isOn()) drawAll(); },
    callLink(id) { if (!id) return; if (!window.WPMedia || !WPMedia.canCall) return toast("This browser can't make calls. Try Chrome or Safari."); call.start(id); },
    observe(c, id) { if (call.observe) call.observe(c, id); },
  };
  addCss(); // the call panel and alerts show on every tab
  try { const k = sessionStorage.getItem("wp_admin"); if (k) window.WPClientChat.badge(k); } catch (e) {}
  // Links in alert emails go to /admin/#chats
  if (/^#chats/.test(location.hash)) addEventListener("load", () => setTimeout(goTab, 300));
})();
