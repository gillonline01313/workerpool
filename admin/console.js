/* Admin console shell: the sidebar, Recent (tools and clients used in the last 15 minutes, shared by every admin window
   on this computer), Pinned tools, the search box (Ctrl/⌘+K) and opening tools in their own window.
   - Tool buttons stay the original #tabs [data-t] buttons (badges and other tabs' code keep working); this file only adds
     what's around them.
   - "Open tools in: new window / this window" is a setting (default new window on a computer, this window on a phone).
     Ctrl/⌘/Shift-click or middle-click always opens a new window; ⧉ on any row too. Each tool gets one named window
     (wpadm-<tool>), so pressing it again brings that window to the front instead of opening another.
   - Clients are recorded by each tab (WPRecent.client) when one is opened; a recent client reopens through the same
     /admin/#<tab>=<id> links the phone alerts use. */
(function () {
  const TTL = 15 * 60000, ACTIVE = 2 * 60000;
  const ls = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const $ = (s) => document.querySelector(s);
  const narrow = () => matchMedia("(max-width: 900px)").matches || matchMedia("(display-mode: standalone)").matches;
  const mode = () => ls.get("wp_open_mode", narrow() ? "here" : "window");
  const CLIENT_TABS = { crm: "CRM", intake: "Intake form", quick: "Temporary form", review: "Final review", fstatus: "File status", notices: "Notice", cards: "Card request", leads: "Lead", cchat: "Chat", esign: "eSign", partners: "Partner", cdocs: "Admin info & docs" };
  let lastAct = Date.now();
  ["pointerdown", "keydown", "wheel", "touchstart"].forEach((e) => addEventListener(e, () => (lastAct = Date.now()), { passive: true, capture: true }));

  /* ---------- the tools ---------- */
  const btnOf = (t) => document.querySelector(`#tabs [data-t="${t}"],#tabs [data-p="${t}"]`);
  const label = (t) => { const b = btnOf(t); return b ? b.dataset.label || b.textContent.trim() : t; };
  const tools = () => [...document.querySelectorAll("#tabs [data-t],#tabs [data-p]")].map((b) => { const g = b.closest(".adm-g"); return { id: b.dataset.t || b.dataset.p, b, name: b.dataset.label || b.textContent.trim(), group: g ? g.dataset.g : "" }; });
  const current = () => { const b = document.querySelector('#tabs button[aria-pressed="true"]'); return b ? b.dataset.t : ""; };
  const urlOf = (t) => { const b = btnOf(t); return b && b.dataset.p ? b.getAttribute("href") : "/admin/#tab=" + t; };

  function openWin(url, name) {
    let w = null;
    try { w = window.open(url, name); } catch (e) {}   // not noopener: the new window gets this one's signed-in session
    if (w) { try { w.focus(); } catch (e) {} return true; }
    return false;   // pop-up blocked: open here instead
  }
  /* ---------- Home: every tool as a tile (🏠 in the top bar, /admin/#home) ----------
     Shown over the tool in front, which stays as it was: opening it again from Home brings back what was on screen. */
  let homeTab = "";
  const atHome = () => document.body.classList.contains("at-home");
  // Counts from last time stay on the tiles until this time's have arrived, so "(1 new)" doesn't blink off and on.
  const T0 = Date.now(), WAIT = 6000, was = {};
  try { const d = document.createElement("template"); d.innerHTML = localStorage.getItem("wp_home_html") || "";
    d.content.querySelectorAll("[data-home]").forEach((b) => { const i = b.querySelector("i"); was[b.dataset.home] = { t: b.querySelector("span").textContent, n: i ? i.textContent : "" }; }); } catch (e) {}
  setTimeout(() => drawHome(), WAIT + 50);
  function drawHome() {
    const box = $("#admHome"); if (!box || !atHome()) return;
    const P = ls.get("wp_pins", []).filter((t) => btnOf(t)), L = tools();
    const tile = (x) => { const w = Date.now() - T0 < WAIT && was[x.id]; let n = x.b.getAttribute("data-new"), t = x.b.textContent.replace(/\s*↗$/, "").trim();
      if (w && t === x.name && w.t.startsWith(x.name + " (")) t = w.t;
      if (w && n === null) n = w.n;
      return `<button type="button" data-home="${esc(x.id)}"><span>${esc(t)}</span>${n ? `<i class="adm-n" style="font-style:normal">${esc(n)}</i>` : ""}</button>`; };
    const sec = (h, l) => l.length ? `<section class="hm-g"><h3>${esc(h)}</h3><div class="hm-t">${l.map(tile).join("")}</div></section>` : "";
    const html = `<button type="button" class="hm-find" id="hmFind">🔎 Find a tool or client…</button>` + sec("★ Pinned", P.map((t) => L.find((x) => x.id === t)).filter(Boolean)) + [...new Set(L.map((x) => x.group))].map((g) => sec(g, L.filter((x) => x.group === g))).join("");
    if (box._h !== html) { box._h = html; box.innerHTML = html; try { localStorage.setItem("wp_home_html", html); } catch (e) {} }   // shown straight away next time (admin/index.html)
  }
  function goHome() {
    closeDrawer(); homeTab = current(); document.body.classList.add("at-home");
    const b = $("#admHome"); if (b) b.hidden = false;
    $("#admTitle").textContent = "Home"; $("#admGroup").textContent = "WorkerPool admin"; drawHome(); scrollTop0();
  }
  const scrollTop0 = () => { const o = document.querySelector(".wpa-ov"); if (o) o.scrollTop = 0; scrollTo(0, 0); };
  function leaveHome() { if (!atHome()) return; document.body.classList.remove("at-home"); const b = $("#admHome"); if (b) b.hidden = true; shown(); scrollTop0(); if (window.__admOpenTool) setTimeout(window.__admOpenTool, 0); }
  function goTool(t, newWin) {
    const b = btnOf(t); if (!b) return;
    closeDrawer();
    if (newWin && openWin(urlOf(t), "wpadm-" + t)) { touchTool(t); render(); return; }
    if (b.dataset.p) { location.href = b.getAttribute("href"); return; }
    leaveHome();
    if (b.getAttribute("aria-pressed") !== "true") b.click();
  }
  function goClient(c, newWin) {
    closeDrawer();
    const url = `/admin/#${c.type}=${c.id}`;
    if (newWin && openWin(url, "wpadm-" + c.type)) return;
    leaveHome();
    if (location.hash === `#${c.type}=${c.id}`) location.hash = "";
    location.hash = `${c.type}=${c.id}`;
  }
  // Called by the tab buttons' own click handler: true = handled here (opened elsewhere).
  function intercept(t, e) {
    if (!e || !e.isTrusted) return false;   // clicks made by code (one tab opening another) stay in this window
    const b = btnOf(t); if (b && b.getAttribute("aria-pressed") === "true") { leaveHome(); closeDrawer(); return false; }
    const wantNew = e.ctrlKey || e.metaKey || e.shiftKey || mode() === "window";
    if (!wantNew) { leaveHome(); closeDrawer(); return false; }
    if (openWin(urlOf(t), "wpadm-" + t)) { touchTool(t); render(); return true; }
    return false;
  }

  /* ---------- recent ---------- */
  const R = () => { const r = ls.get("wp_recent", {}), now = Date.now(); r.tools = r.tools || {}; r.clients = r.clients || {};
    for (const k in r.tools) if (now - r.tools[k] > TTL) delete r.tools[k];
    for (const k in r.clients) if (now - r.clients[k].at > TTL) delete r.clients[k];
    return r; };
  function touchTool(t) { if (!t) return; const r = R(); r.tools[t] = Date.now(); ls.set("wp_recent", r); }
  let curClient = null;
  function client(type, id, name, sub) {
    if (!id || !CLIENT_TABS[type]) return;
    const k = type + ":" + id, r = R(), old = r.clients[k];
    if (old && document.hidden) return;   // a background refresh doesn't keep a client "recent"
    r.clients[k] = { type, id, name: String(name || "(no name)").slice(0, 80), sub: String(sub || CLIENT_TABS[type]).slice(0, 90), at: Date.now() };
    ls.set("wp_recent", r); curClient = { k, tab: current() }; render();
  }
  // While you're working (window in front, used in the last 2 minutes) the tool and client in front stay recent.
  setInterval(() => {
    if (document.hidden || Date.now() - lastAct > ACTIVE || !window.__admKey || !window.__admKey()) return;
    const t = current(), r = R(); if (t) r.tools[t] = Date.now();
    if (curClient && curClient.tab === t && r.clients[curClient.k]) r.clients[curClient.k].at = Date.now();
    ls.set("wp_recent", r); render();
  }, 60000);
  const ago = (at) => { const m = Math.floor((Date.now() - at) / 60000); return m < 1 ? "now" : m + " min"; };

  /* ---------- drawing ---------- */
  function render() {
    const box = $("#admRecent"); if (!box) return;
    const r = R(), cur = current();
    const T = Object.entries(r.tools).filter(([t]) => btnOf(t)).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const C = Object.values(r.clients).sort((a, b) => b.at - a.at).slice(0, 10);
    box.innerHTML = `<div class="adm-sec"><div class="adm-gh"><span>Recent clients</span><small>last 15 min</small></div>
      ${C.length ? C.map((c) => `<div class="adm-r"><button type="button" class="adm-go" data-c="${esc(c.type + ":" + c.id)}" title="${esc(c.name)} · ${esc(c.sub)}"><b>${esc(c.name)}</b><small>${esc(c.sub)}</small></button><span class="adm-ago">${ago(c.at)}</span><span class="adm-x" role="button" tabindex="0" data-cwin="${esc(c.type + ":" + c.id)}" title="Open in a new window">⧉</span></div>`).join("")
        : `<p class="adm-empty">Clients you open show here for 15 minutes.</p>`}</div>
      <div class="adm-sec"><div class="adm-gh"><span>Recent tools</span></div>
      ${T.length ? `<div class="adm-chips">${T.map(([t]) => `<button type="button" class="adm-chip${t === cur ? " on" : ""}" data-go="${t}">${esc(label(t))}</button>`).join("")}</div>` : `<p class="adm-empty">Tools you use show here.</p>`}</div>`;
    const P = ls.get("wp_pins", []).filter((t) => btnOf(t));
    const pb = $("#admPins");
    if (pb) pb.innerHTML = `<div class="adm-gh"><span>Pinned</span></div>${P.length ? P.map((t) => { const b = btnOf(t), n = b.getAttribute("data-new");
      return `<div class="adm-r"><button type="button" class="adm-go${t === cur ? " on" : ""}" data-go="${t}"><b>${esc(b.textContent.trim())}</b></button>${n ? `<span class="adm-n">${esc(n)}</span>` : ""}<span class="adm-x" role="button" tabindex="0" data-win="${t}" title="Open in a new window">⧉</span></div>`; }).join("")
      : `<p class="adm-empty">Press ☆ next to a tool to keep it here.</p>`}`;
    document.querySelectorAll("#tabs .adm-pin").forEach((s) => { const on = P.includes(s.dataset.pin); s.textContent = on ? "★" : "☆"; s.classList.toggle("on", on); s.title = on ? "Unpin" : "Pin to the top"; });
    const m = $("#admMode"); if (m) m.value = mode();
    drawHome();
  }
  function shown() {
    const t = current(); if (!t) return;
    if (atHome()) { if (!homeTab) homeTab = t; if (t === homeTab) return render(); return leaveHome(); }   // an alert or another tool switched the tab
    touchTool(t);
    if (curClient && curClient.tab !== t) curClient = null;
    const name = label(t);
    window.__admTitle = name + " · Admin · WorkerPool";
    if (!/^\(\d+\)/.test(document.title)) document.title = window.__admTitle;
    else document.title = document.title.replace(/\)\s.*$/, ") " + window.__admTitle);
    const h = $("#admTitle"); if (h) h.textContent = name;
    const g = btnOf(t) && btnOf(t).closest(".adm-g"); const gs = $("#admGroup"); if (gs) gs.textContent = g ? g.dataset.g : "";
    const vs = $("#admVs"); if (vs) vs.hidden = t !== "analytics";
    if (g && g.classList.contains("shut")) { g.classList.remove("shut"); }
    prefill(); render();
  }

  // A search result in a tool without record links: the tool opens with the name typed in its own search box.
  let pfT = 0;
  function prefill() {
    const p = ls.get("wp_prefill", null); if (!p || p.t !== current() || Date.now() - p.at > 15000) return;
    try { localStorage.removeItem("wp_prefill"); } catch (e) {}
    const end = Date.now() + 8000; let all = false; clearInterval(pfT);
    pfT = setInterval(() => {
      if (Date.now() > end || current() !== p.t) return clearInterval(pfT);
      if (p.t === "students" && !all) { const b = document.querySelector('#ctl button[data-v="all"]'); if (!b) return; all = true; if (b.getAttribute("aria-pressed") !== "true") { b.click(); return; } }
      if (p.v) { const b = [...document.querySelectorAll("#wpaBody button")].find((x) => x.textContent.trim() === p.v); if (!b) return; p.v = ""; if (b.getAttribute("aria-pressed") !== "true") { b.click(); return; } }
      if (!p.f) return clearInterval(pfT);
      const i = [...document.querySelectorAll("#ctl input,#wpaBody input")].find((x) => x.offsetParent && /^(search|email, name|name)/i.test(x.placeholder));
      if (!i || /Loading/.test($("#wpaBody").textContent.slice(0, 40))) return;
      clearInterval(pfT); i.value = p.q; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true }));
    }, 200);
  }

  /* ---------- search (Ctrl/⌘+K) ---------- */
  function finder() {
    let ov = $("#admFindOv");
    if (!ov) { ov = document.createElement("div"); ov.id = "admFindOv"; ov.className = "adm-ov"; document.body.appendChild(ov); ov.addEventListener("pointerdown", (e) => { if (e.target === ov) ov.hidden = true; }); }
    ov.hidden = false;
    ov.innerHTML = `<div class="adm-find" role="dialog" aria-label="Go to a tool or client"><input id="admQ" placeholder="Type a tool, or any client, signer, RCIC or partner: name, email or phone…" autocomplete="off"><div id="admRes"></div>
      <p class="adm-hint">Enter opens · Shift+Enter opens in the other place (${mode() === "window" ? "this window" : "a new window"}) · Esc closes</p></div>`;
    const q = $("#admQ"), res = $("#admRes"); let sel = 0, list = [], found = { q: "", rows: [], docs: [], busy: false }, timer = 0;
    // Records from every tab (server search: admin API "search"), for 2+ letters or 4+ digits.
    const ask = (s) => {
      clearTimeout(timer);
      if (s.length < 2) { found = { q: s, rows: [], docs: [], busy: false }; return; }
      found.busy = true;
      timer = setTimeout(async () => {
        try { const r = await fetch("/api/admin/search?q=" + encodeURIComponent(s), { headers: { "x-admin-key": (window.__admKey && window.__admKey()) || "" } });
          const j = await r.json(); if (q.value.trim().toLowerCase() === s) { found = { q: s, rows: j.rows || [], docs: j.docs || [], busy: false }; draw(); } }
        catch (e) { found.busy = false; draw(); }
      }, 220);
    };
    const draw = () => {
      const s = q.value.trim().toLowerCase(), r = R();
      const C = Object.values(r.clients).sort((a, b) => b.at - a.at).filter((c) => WPFind(s, c.name, c.sub)).map((c) => ({ k: "c", c, t: c.name, sub: c.sub, g: "Recent" }));
      const have = new Set(C.map((x) => x.c.type + ":" + x.c.id));
      const F = found.q === s ? found.rows.filter((x) => !have.has(x.type + ":" + x.id)).map((x) => x.href ? { rk: x.type + ":" + x.id, k: "h", href: x.href, id: x.type, t: x.name, sub: x.sub + (x.at ? " · " + x.at : ""), g: "Records" } : x.type.startsWith("tool:") ? { rk: x.type + ":" + x.id, find: x.name, view: x.view, fill: x.fill, k: "t", id: x.type.slice(5), t: x.name, sub: x.sub, g: "Records" }
        : { k: "c", c: { type: x.type, id: x.id, name: x.name, sub: x.sub }, t: x.name, sub: x.sub + (x.at ? " · " + x.at : ""), g: "Records" }) : [];
      // Every client found also gets "Admin info & docs", right after their first record (or first, when that one is in Recent).
      if (found.q === s) (found.docs || []).forEach((d) => { const it = { k: "c", c: { type: "cdocs", id: d.ref, name: d.name, sub: "Admin info & docs" }, icon: "📁 ", t: d.name, sub: "Admin info & docs" + (d.email ? " · " + d.email : ""), g: "Records" };
        const at = F.findIndex((x) => (x.c ? x.c.type + ":" + x.c.id : x.rk) === d.after); F.splice(at + 1, 0, it); });
      const T = tools().filter((x) => WPFind(s, x.name, x.group)).map((x) => ({ k: "t", id: x.id, t: x.name, sub: x.group, at: r.tools[x.id] || 0, g: "Tools" }))
        .sort((a, b) => (s ? 0 : b.at - a.at));
      list = [...C, ...T.slice(0, s ? 4 : 14), ...F].slice(0, 40);
      // tools that match come first only when nothing else does; with a name typed, records lead
      if (s && (C.length || F.length)) list = [...C, ...F, ...T.slice(0, 4)].slice(0, 40);
      sel = Math.min(sel, Math.max(0, list.length - 1));
      let g = "";
      res.innerHTML = (list.length ? list.map((x, i) => { const head = s && x.g !== g ? `<div class="adm-gh" style="padding:8px 10px 2px">${(g = x.g) === "Records" ? "In every tab" : g === "Recent" ? "Recent clients" : "Tools"}</div>` : "";
        return head + `<button type="button" class="adm-hit${i === sel ? " on" : ""}" data-i="${i}"><span>${x.icon || (x.k === "c" ? "👤 " : "")}${esc(x.t)}</span><small>${esc(x.sub)}</small></button>`; }).join("") : found.busy ? "" : `<p class="adm-empty">Nothing matches.</p>`)
        + (found.busy && s.length >= 2 ? `<p class="adm-empty">Searching every tab…</p>` : "");
      res.querySelectorAll("[data-i]").forEach((b) => (b.onclick = (e) => pick(list[+b.dataset.i], e.shiftKey || e.ctrlKey || e.metaKey)));
      const on = res.querySelector(".adm-hit.on"); if (on) on.scrollIntoView({ block: "nearest" });
    };
    const pick = (x, other) => { if (!x) return; ov.hidden = true;
      if (x.k === "c" && CLIENT_TABS[x.c.type]) { const r = R(); r.clients[x.c.type + ":" + x.c.id] = { type: x.c.type, id: x.c.id, name: String(x.c.name).slice(0, 80), sub: String(x.c.sub).slice(0, 90), at: Date.now() }; ls.set("wp_recent", r); } const nw = (mode() === "window") !== !!other; if (x.k === "h") { if (!(nw && openWin(x.href, "wpadm-" + x.id))) location.href = x.href; return; }
      if (x.find) { ls.set("wp_prefill", { t: x.id, q: x.find, v: x.view || "", f: x.fill !== false, at: Date.now() }); if (x.id === current() && !nw) setTimeout(prefill, 50); }
      x.k === "c" ? goClient(x.c, nw) : goTool(x.id, nw && x.id !== current()); };
    q.oninput = () => { sel = 0; ask(q.value.trim().toLowerCase()); draw(); };
    q.onkeydown = (e) => {
      if (e.key === "ArrowDown") { sel = Math.min(list.length - 1, sel + 1); draw(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
      else if (e.key === "Enter") { pick(list[sel], e.shiftKey); e.preventDefault(); }
      else if (e.key === "Escape") ov.hidden = true;
    };
    draw(); q.focus();
  }

  // Height left above the phone's keyboard, for windows that must stay visible while typing (admin/mobile.css).
  if (window.visualViewport) { const vv = () => document.documentElement.style.setProperty("--vvh", Math.round(visualViewport.height) + "px"); visualViewport.addEventListener("resize", vv); vv(); }

  /* ---------- drawer (phones) ---------- */
  function closeDrawer() { document.body.classList.remove("adm-open"); }

  function init() {
    const side = $("#admSide"); if (!side || side.dataset.on) return; side.dataset.on = "1";
    document.querySelectorAll("#tabs [data-t],#tabs [data-p]").forEach((b) => { b.dataset.label = b.textContent.replace(/\s*↗$/, "").trim(); });
    // collapsed groups remembered
    const shut = new Set(ls.get("wp_groups_shut", []));
    document.querySelectorAll("#tabs .adm-g").forEach((g) => { if (shut.has(g.dataset.g)) g.classList.add("shut"); });
    side.addEventListener("click", (e) => {
      const gh = e.target.closest(".adm-g > .adm-gh");
      if (gh) { const g = gh.parentNode; g.classList.toggle("shut"); const s = new Set(ls.get("wp_groups_shut", [])); g.classList.contains("shut") ? s.add(g.dataset.g) : s.delete(g.dataset.g); ls.set("wp_groups_shut", [...s]); return; }
      const pin = e.target.closest("[data-pin]");
      if (pin) { const P = ls.get("wp_pins", []), t = pin.dataset.pin, i = P.indexOf(t); i >= 0 ? P.splice(i, 1) : P.push(t); ls.set("wp_pins", P); render(); return; }
      const win = e.target.closest("[data-win]"); if (win) { goTool(win.dataset.win, true); return; }
      const cw = e.target.closest("[data-cwin],[data-c]");
      if (cw) { const k = cw.dataset.cwin || cw.dataset.c, c = R().clients[k]; if (c) goClient(c, !!cw.dataset.cwin || e.ctrlKey || e.metaKey || e.shiftKey || mode() === "window"); return; }
      const go = e.target.closest("[data-go]");
      if (go) { const t = go.dataset.go; goTool(t, t !== current() && (e.ctrlKey || e.metaKey || e.shiftKey || mode() === "window")); return; }
      const a = e.target.closest("#tabs a[data-p]");
      if (a) { e.preventDefault(); goTool(a.dataset.p, !(mode() === "here" && !e.ctrlKey && !e.metaKey && !e.shiftKey)); }
    });
    side.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches('[role="button"]')) { e.preventDefault(); e.target.click(); } });
    // middle-click a tool → new window
    side.addEventListener("auxclick", (e) => { if (e.button !== 1) return; const b = e.target.closest("[data-t],[data-go]"); if (b) { e.preventDefault(); goTool(b.dataset.t || b.dataset.go, true); } });
    $("#admFind").onclick = finder;
    $("#admMode").onchange = (e) => { ls.set("wp_open_mode", e.target.value); render(); };
    $("#admMenu").onclick = () => document.body.classList.toggle("adm-open");
    $("#admScrim").onclick = closeDrawer;
    $("#admHomeBtn").onclick = goHome;
    $("#admHome").addEventListener("click", (e) => { if (e.target.closest("#hmFind")) return finder(); const b = e.target.closest("[data-home]"); if (b) goTool(b.dataset.home, e.ctrlKey || e.metaKey || e.shiftKey || mode() === "window"); });
    addEventListener("hashchange", (e) => { const h = new URL(e.newURL).hash; if (h === "#home") { history.replaceState(null, "", location.pathname + location.search); goHome(); } else if (/^#\w+=/.test(h)) leaveHome(); });
    $("#admPop").onclick = () => { const t = current(); if (t) openWin(urlOf(t), "wpadm-" + t + "-" + Date.now()); };
    addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !$("#app").hidden) { e.preventDefault(); finder(); }
      else if (e.key === "Escape") closeDrawer();
    });
    // Which tool is in front: follows the tab buttons whoever switches them (click, phone-alert link, another tab).
    new MutationObserver(() => shown()).observe($("#tabs"), { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    // Badges changed (counts on tabs): redraw the pinned copies.
    let rt = 0; new MutationObserver(() => { clearTimeout(rt); rt = setTimeout(render, 300); }).observe($("#tabs"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-new"] });
    // Live visitors "now" in the sidebar.
    const now = document.querySelector('#vstats [data-k="now"]'), dot = $("#admLive");
    if (now && dot) new MutationObserver(() => { const n = now.textContent.trim(); dot.innerHTML = `<i></i>${esc(n)} on the site`; dot.hidden = n === "–"; }).observe(now, { childList: true, characterData: true, subtree: true });
    addEventListener("storage", (e) => { if (e.key === "wp_recent" || e.key === "wp_pins" || e.key === "wp_open_mode") render(); });
    setInterval(render, 30000);
    shown();
    // Home link, or the phone app opened without a link to a tool
    const h0 = window.__admHash || "";
    try { localStorage.setItem("wp_start_home", narrow() ? "1" : ""); } catch (e) {}
    window.__admReady = true; const tap = window.__admTap;
    if (h0 === "#home" || (!h0 && (narrow() || (window.__admStart || {}).home))) { if (location.hash === "#home") history.replaceState(null, "", location.pathname + location.search); goHome(); }
    if (tap) { if (tap === "find") finder(); else goTool(tap); }
  }

  /* ---------- Cases | New switch at the top of a tool (Intake forms, Temporary forms, Card requests, CRM) ----------
     views(root, key, { cases, make, casesLabel, makeLabel, total, fresh, after, extra, more })
     cases: the list element; make: the "create" element(s); extra: elements shown with the list (below it);
     more: other views [{ v, label, els, total, fresh, icon }] placed between the list and "create";
     after: element the switch goes under (default: top of root). Remembers the view per tool. Safe to call again after
     a redraw: the same switch is reused and its counts are updated. */
  function views(root, key, o) {
    if (!root || !o.cases) return;
    const arr = (x) => [].concat(x || []).filter(Boolean);
    const V = [{ v: "cases", icon: "📂", label: o.casesLabel || "Cases", els: [o.cases, ...arr(o.extra)], total: o.total, fresh: o.fresh },
      ...arr(o.more).map((m) => ({ icon: "", ...m, els: arr(m.els) })),
      { v: "make", icon: "＋", label: o.makeLabel || "New", els: arr(o.make), plain: true }];
    let bar = root.querySelector(":scope > .adm-views");
    // In front: what you picked on this screen; else the list you last used (never "New": opening a tool shows the cases).
    const view = () => { const ok = (v) => V.some((x) => x.v === v); if (ok(bar && bar._cur)) return bar._cur; const v = ls.get("wp_view_" + key, ""); return ok(v) && v !== "make" ? v : o.total === 0 ? "make" : "cases"; };
    if (!bar) {
      bar = document.createElement("div"); bar.className = "adm-views"; bar.setAttribute("role", "tablist");
      if (o.after && o.after.parentNode === root) o.after.after(bar); else root.prepend(bar);
      let at = bar; V.forEach((x) => x.els.forEach((el) => { if (el !== at) { at.after(el); at = el; } }));   // page order = tab order
      bar.addEventListener("click", (e) => {
        const b = e.target.closest("[data-v]"); if (!b) return;
        bar._cur = b.dataset.v; if (b.dataset.v !== "make") ls.set("wp_view_" + key, b.dataset.v); bar._apply();
        const mk = (bar._V.find((x) => x.v === b.dataset.v) || {}).els || [];
        if (b.dataset.v === "make") { const i = mk[0] && mk[0].querySelector("input:not([type=hidden]):not([type=checkbox]),textarea"); if (i) setTimeout(() => i.focus({ preventScroll: true }), 30); }
        if (bar.getBoundingClientRect().top < 0) bar.scrollIntoView({ block: "start" });
      });
    }
    const apply = () => {
      const cur = view();
      bar.innerHTML = V.map((x) => `<button type="button" role="tab" data-v="${x.v}" aria-pressed="${cur === x.v}">${x.icon ? x.icon + " " : ""}${esc(x.label)}${!x.plain && x.total != null ? ` <span class="adm-vc">${x.total}</span>` : ""}${x.fresh ? ` <span class="adm-vn">${esc(String(x.fresh))}</span>` : ""}</button>`).join("");
      V.forEach((x) => x.els.forEach((el) => (el.hidden = x.v !== cur)));
    };
    bar._apply = apply; bar._V = V; apply();
  }
  /* Fills an "Emails to the client come from (RCIC)" <select> with the saved RCICs; the last one picked (any tab) is the default. */
  let RCICS = null;
  async function rcicSelect(sel) {
    if (!sel) return;
    if (!RCICS) { try { const r = await fetch("/api/intake/admin/rcics", { headers: { "x-admin-key": (window.__admKey && window.__admKey()) || "" } }); RCICS = (await r.json()).rows || []; } catch (e) { RCICS = null; return; } }
    let last = ""; try { last = localStorage.getItem("wp_last_rcic") || ""; } catch (e) {}
    sel.innerHTML = `<option value="">No RCIC: send as WorkerPool</option>` + RCICS.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}${x.firm ? " · " + esc(x.firm) : ""}</option>`).join("");
    if (RCICS.some((x) => x.id === last)) sel.value = last;
    sel.addEventListener("change", () => { try { localStorage.setItem("wp_last_rcic", sel.value); } catch (e) {} });
  }
  /* "＋ Add a new RCIC…" at the end of every "Send as RCIC" list (Intake, CRM, Temporary forms, Card requests, Chats,
     eSign): a small form saves the profile (the same list Final review and Intake forms use) and picks it there. */
  const RCIC_SELECTS = "#ikRcic,#qkRcic,#aRcic,#bRcic,#cnRcic,#ccRcic,#fsRcic,#fsURcic,#fsERcic,.ntRcic";
  const addOpt = (sel) => { if (sel && sel.matches(RCIC_SELECTS) && !sel.querySelector('option[value="__new"]')) { const o = document.createElement("option"); o.value = "__new"; o.textContent = "＋ Add a new RCIC…"; sel.appendChild(o); } };
  ["mousedown", "focusin", "keydown"].forEach((ev) => document.addEventListener(ev, (e) => addOpt(e.target && e.target.closest && e.target.closest("select")), true));
  // and keep it in every RCIC list as soon as the list is drawn or refilled, so it's visible without opening the list first
  let rcObsT = 0;
  new MutationObserver(() => { clearTimeout(rcObsT); rcObsT = setTimeout(() => document.querySelectorAll(RCIC_SELECTS).forEach((s) => { if (s.tagName === "SELECT") addOpt(s); }), 50); })
    .observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("change", (e) => {
    const sel = e.target; if (!sel.matches || !sel.matches(RCIC_SELECTS) || sel.value !== "__new") return;
    e.stopImmediatePropagation();
    const prev = sel.dataset.prev || ""; sel.value = prev;
    rcicForm(async (rc) => {
      if (!rc) return;
      const o = document.createElement("option"); o.value = rc.id; o.textContent = rc.name + (rc.firm ? " · " + rc.firm : "");
      sel.insertBefore(o, sel.querySelector('option[value="__new"]')); sel.value = rc.id; sel.dataset.prev = rc.id;
      sel.dispatchEvent(new Event("change", { bubbles: true }));   // the tab saves the choice as usual
    });
  }, true);
  document.addEventListener("change", (e) => { if (e.target.matches && e.target.matches(RCIC_SELECTS) && e.target.value !== "__new") e.target.dataset.prev = e.target.value; });
  function rcicForm(done) {
    let ov = $("#admRcicOv"); if (ov) ov.remove();
    ov = document.createElement("div"); ov.id = "admRcicOv"; ov.className = "adm-ov";
    const f = (k, l, ph, t) => `<label class="adm-fl">${l}<input id="arc_${k}" ${t ? `type="${t}"` : ""} placeholder="${ph}" autocomplete="off"></label>`;
    ov.innerHTML = `<form class="adm-find" id="arcF" style="gap:10px;padding:16px"><b style="font-size:1.05rem">Add a new RCIC</b>
      <p class="adm-hint" style="margin:0">Saved to your RCIC list for every tab. Client emails for files with this RCIC come from “name | organization · powered by WorkerPool Canada”.</p>
      <div class="adm-fg">${f("name", "RCIC name *", "e.g. Gurdeep Singh Sidhu")}${f("firm", "Organization *", "e.g. Sidhu Immigration Services")}${f("licence", "CICC licence #", "R712345")}
        ${f("email", "Email (gets copies of client emails)", "rcic@firm.ca", "email")}${f("phone", "Phone", "+1 306 …")}${f("address", "Address", "Street, city, province")}</div>
      <div style="display:flex;gap:8px;align-items:center"><button class="adm-chip on" type="submit" id="arcSave" style="padding:8px 16px">Save and use</button><button class="adm-chip" type="button" id="arcX" style="padding:8px 16px">Cancel</button><span id="arcErr" style="color:#c0392b;font-size:.84rem"></span></div></form>`;
    document.body.appendChild(ov);
    const close = (rc) => { ov.remove(); done(rc || null); };
    ov.addEventListener("pointerdown", (e) => { if (e.target === ov) close(); });
    $("#arcX").onclick = () => close();
    ov.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    $("#arc_name").focus();
    $("#arcF").onsubmit = async (e) => {
      e.preventDefault();
      const rc = {}; ["name", "licence", "firm", "email", "phone", "address"].forEach((k) => (rc[k] = $("#arc_" + k).value.trim()));
      if (!rc.name) { $("#arcErr").textContent = "Enter the RCIC's name."; return; }
      if (!rc.firm) { $("#arcErr").textContent = "Enter the organization."; return; }
      $("#arcSave").disabled = true;
      try {
        const r = await fetch("/api/intake/admin/rcic-save", { method: "POST", headers: { "x-admin-key": (window.__admKey && window.__admKey()) || "", "content-type": "application/json" }, body: JSON.stringify({ rcic: rc }) });
        const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || "Couldn't save.");
        RCICS = j.rows || null;
        window.dispatchEvent(new CustomEvent("wp-rcics", { detail: j.rows || [] }));   // tabs with their own copy of the list refresh it
        close({ ...rc, id: j.id });
      } catch (x) { $("#arcErr").textContent = x.message; $("#arcSave").disabled = false; }
    };
  }
  window.WPRecent = { client };
  window.WPConsole = { init, intercept, goTool, render, views, rcicSelect };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", init); else init();
})();
