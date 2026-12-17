/* Client intake form page: tells the team whether the client is working on the form right now, and shows the team's
   messages in a pop-up chat (with a reply box). The pop-up marks messages read once it is on screen, so the team sees a
   read receipt. Used by intake/index.html: WPIntakeLive.attach(formId, teamName) when a form opens, detach() when it
   closes. The API is /api/intake/ping, /msg-read and /msg (functions/_intake_live.js). */
(function () {
  const PING_MS = 10000, ACTIVE_MS = 60000;
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const tm = (t) => { const d = new Date(t), n = new Date();
    return d.toDateString() === n.toDateString() ? d.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" }) : d.toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); };
  let id = null, team = "Our team", last = Date.now(), timer = null, msgs = [], open = false, closedAt = "", el = null, sending = false, baseTitle = document.title, busy = false;

  const css = `
.wil{position:fixed;left:max(16px,env(safe-area-inset-left,0px));bottom:max(16px,env(safe-area-inset-bottom,0px));z-index:1000;font:15px/1.5 var(--body,system-ui,sans-serif);color:var(--fg,#1a2629)}
.wil-card{width:min(360px,calc(100vw - 32px));max-height:min(520px,calc(100vh - 32px));display:flex;flex-direction:column;background:var(--surface,#fff);border:2px solid var(--accent,#24514b);border-radius:18px;box-shadow:0 14px 44px rgba(0,0,0,.25);overflow:hidden;animation:wilIn .25s ease-out}
@keyframes wilIn{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}
@media (prefers-reduced-motion:reduce){.wil-card{animation:none}}
.wil-head{display:flex;align-items:center;gap:10px;padding:12px 14px;background:var(--accent,#24514b);color:var(--accent-fg,#fff)}
.wil-head b{flex:1;font-size:.95rem}
.wil-head small{display:block;font-weight:400;font-size:.75rem;opacity:.85}
.wil-x{font:inherit;border:0;background:transparent;color:inherit;font-size:1.3rem;line-height:1;cursor:pointer;padding:2px 6px;border-radius:8px}
.wil-msgs{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:var(--bg,#f1f4f5);min-height:120px}
.wil-m{max-width:86%;padding:8px 12px 6px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.92rem}
.wil-m.a{align-self:flex-start;background:var(--surface,#fff);border:1px solid var(--line,#d2dbdd);border-bottom-left-radius:4px}
.wil-m.c{align-self:flex-end;background:var(--accent,#24514b);color:var(--accent-fg,#fff);border-bottom-right-radius:4px}
.wil-m small{display:block;font-size:.7rem;opacity:.7;margin-top:2px;text-align:right}
.wil-form{display:flex;gap:8px;padding:10px;border-top:1px solid var(--line,#d2dbdd);background:var(--surface,#fff)}
.wil-form textarea{flex:1;font:inherit;font-size:.92rem;padding:8px 10px;border:1px solid var(--line,#d2dbdd);border-radius:10px;background:var(--field,#f7f9fa);color:inherit;resize:none;min-height:40px;max-height:120px}
.wil-form button,.wil-pill{font:inherit;font-weight:600;font-size:.88rem;border:1px solid var(--accent,#24514b);background:var(--accent,#24514b);color:var(--accent-fg,#fff);border-radius:999px;padding:8px 14px;cursor:pointer}
.wil-form button:disabled{opacity:.5;cursor:default}
.wil-pill{display:inline-flex;align-items:center;gap:8px;box-shadow:0 6px 20px rgba(0,0,0,.2)}
.wil-pill i{background:#d4572f;color:#fff;border-radius:999px;font-style:normal;font-size:.72rem;padding:0 7px}
.wil-err{font-size:.8rem;color:#b3412e;padding:0 12px 8px;background:var(--surface,#fff)}
@media (max-width:560px){.wil{left:8px;right:8px;bottom:8px}.wil-card{width:100%;max-height:70vh}}`;

  function mount() {
    if (el) return;
    if (!document.getElementById("wilCss")) { const s = document.createElement("style"); s.id = "wilCss"; s.textContent = css; document.head.appendChild(s); }
    el = document.createElement("div"); el.className = "wil"; el.setAttribute("aria-live", "polite"); document.body.appendChild(el);
  }
  const unread = () => msgs.filter((m) => m.from === "admin" && !m.read_at);

  let sig = "";
  function draw() {
    if (!id || !msgs.length) { if (el) el.innerHTML = ""; sig = ""; setTitle(0); return; }
    mount();
    const n = unread().length;
    setTitle(n);
    const s = `${open}|${n}|${team}|${msgs.map((m) => m.id).join(",")}`;
    if (s === sig) return;   // nothing new: don't redraw (keeps what the client is typing)
    sig = s;
    if (!open) { el.innerHTML = `<button class="wil-pill" type="button" id="wilOpen">💬 Messages from ${esc(team)}${n ? ` <i>${n}</i>` : ""}</button>`; el.querySelector("#wilOpen").onclick = () => { open = true; draw(); markRead(); }; return; }
    const old = el.querySelector("#wilTxt"), draft = old ? old.value : "", typing = old && document.activeElement === old;
    el.innerHTML = `<div class="wil-card" role="dialog" aria-label="Messages from ${esc(team)}">
      <div class="wil-head"><b>Message from ${esc(team)}<small>About the form you're filling. Reply here.</small></b><button class="wil-x" type="button" id="wilMin" aria-label="Minimize">–</button></div>
      <div class="wil-msgs" id="wilMsgs">${msgs.map((m) => `<div class="wil-m ${m.from === "admin" ? "a" : "c"}">${esc(m.body)}<small>${m.from === "admin" ? esc(team) + " · " : ""}${tm(m.created)}</small></div>`).join("")}</div>
      <div class="wil-err" id="wilErr" hidden></div>
      <form class="wil-form" id="wilForm"><textarea id="wilTxt" rows="1" maxlength="4000" placeholder="Write a reply…" aria-label="Your reply">${esc(draft)}</textarea><button type="submit" id="wilSend">Send</button></form></div>`;
    const box = el.querySelector("#wilMsgs"); box.scrollTop = box.scrollHeight;
    if (typing) { const t = el.querySelector("#wilTxt"); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
    el.querySelector("#wilMin").onclick = () => { open = false; closedAt = (msgs[msgs.length - 1] || {}).created || ""; draw(); };
    el.querySelector("#wilForm").onsubmit = (e) => { e.preventDefault(); send(); };
    el.querySelector("#wilTxt").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
  }
  function setTitle(n) { document.title = n ? `(${n}) New message · ${baseTitle}` : baseTitle; }

  async function post(path, body) {
    const r = await fetch("/api/intake/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Couldn't reach the server.");
    return j;
  }
  function take(list) {
    const before = new Set(msgs.map((m) => m.id));
    msgs = list || [];
    const fresh = msgs.filter((m) => m.from === "admin" && !before.has(m.id) && !m.read_at);
    // a new message from the team opens the pop-up (again, even if it was minimized)
    if (fresh.length || (unread().length && !closedAt)) open = true;
    if (unread().some((m) => m.created > closedAt)) open = true;
    draw();
    markRead();
  }
  async function markRead() {
    if (!id || !open || document.hidden || !unread().length) return;
    const now = new Date().toISOString();
    try { await post("msg-read", { id }); unread().forEach((m) => m.read_at = now); setTitle(0); } catch (e) {}
  }
  async function ping() {
    if (!id || document.hidden || busy) return;
    busy = true;
    const at = id;
    try { const j = await post("ping", { id, active: Date.now() - last < ACTIVE_MS }); if (at === id) take(j.msgs); } catch (e) {}
    busy = false;
  }
  async function send() {
    const t = el && el.querySelector("#wilTxt"), err = el && el.querySelector("#wilErr");
    const text = t ? t.value.trim() : "";
    if (!text || sending) return;
    sending = true; el.querySelector("#wilSend").disabled = true;
    try { const j = await post("msg", { id, body: text }); t.value = ""; take(j.msgs); }
    catch (e) { if (err) { err.hidden = false; err.textContent = e.message; } }
    sending = false; const b = el && el.querySelector("#wilSend"); if (b) b.disabled = false;
  }

  // anything the client does on the page counts as working on the form
  const act = () => { last = Date.now(); };
  ["input", "keydown", "pointerdown", "focusin", "touchstart"].forEach((ev) => document.addEventListener(ev, act, { passive: true, capture: true }));
  let mv = 0; document.addEventListener("pointermove", () => { const n = Date.now(); if (n - mv > 5000) { mv = n; act(); } }, { passive: true });
  window.addEventListener("scroll", act, { passive: true });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { act(); ping(); markRead(); } });

  function attach(formId, teamName) {
    if (id === formId) return;
    detach();
    id = formId; team = teamName || "Our team"; msgs = []; open = false; closedAt = ""; last = Date.now(); baseTitle = document.title.replace(/^\(\d+\) New message · /, "");
    ping();
    timer = setInterval(ping, PING_MS);
  }
  function detach() { clearInterval(timer); timer = null; id = null; msgs = []; draw(); }
  window.WPIntakeLive = { attach, detach };
})();
