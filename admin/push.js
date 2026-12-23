/* Admin app on the phone's home screen + push notifications for every tab (server: functions/_admin_push.js).
   • 📲 Install: Chrome's install prompt (admin/manifest.webmanifest, scope /admin/), or the steps to add it by hand.
   • 🔔 Notifications: turn them on for this device, switch tabs on/off, send a test, see and remove devices.
   • Counts on the tab buttons: what happened since this browser last opened each tab (data-new on the button).
   • "Keep me signed in on this device": keeps the admin key in this browser so the home-screen app opens straight in. */
(function () {
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const key = () => { try { return sessionStorage.getItem("wp_admin") || ""; } catch (e) { return ""; } };
  const SEEN = "wp_push_seen", OFF = "wp_push_off";
  const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  let installEvt = null, tabs = {}, pollIv = null;
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  async function api(route, body) {
    const r = await fetch("/api/admin/" + route, body ? { method: "POST", headers: { "x-admin-key": key(), "content-type": "application/json" }, body: JSON.stringify(body) }
      : { headers: { "x-admin-key": key() } });
    const j = await r.json().catch(() => ({ ok: false, error: "Server error" }));
    if (!j.ok) throw new Error(j.error || "Request failed"); return j;
  }
  // same id the server keeps for a subscription (first 32 hex characters of SHA-256 of the endpoint)
  const idOf = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  const b64ToBytes = (s) => { const p = "=".repeat((4 - s.length % 4) % 4); const r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
  // The admin has its own registration of /sw.js with scope /admin/. Chrome hands a notification to the WP Admin Android app
  // only when the app's link filter (/admin/) matches the registration's scope; with scope "/" Chrome showed it itself.
  const SCOPE = "/admin/";
  async function reg() {
    const r = await navigator.serviceWorker.register("/sw.js", { scope: SCOPE });
    if (!r.active) await new Promise((ok) => { const w = r.installing || r.waiting; if (!w) return ok(); w.addEventListener("statechange", () => { if (w.state === "activated" || w.state === "redundant") ok(); }); if (w.state === "activated") ok(); });
    return r;
  }
  const regAt = async (path) => (await navigator.serviceWorker.getRegistrations()).find((r) => new URL(r.scope).pathname === path) || null;
  const subAt = async (path) => { const r = supported() ? await regAt(path) : null; return r ? r.pushManager.getSubscription() : null; };
  const currentSub = () => subAt(SCOPE);
  // Devices turned on before the admin had its own registration: subscribe on it, then drop the old one from the admin list.
  // (The old browser subscription itself stays: flight deal alerts use it.)
  async function moveOld() {
    const old = await subAt("/"); if (!old) return;
    const id = await idOf(old.endpoint);
    if (!(await api("push-devices")).devices.some((d) => d.id === id)) return;
    if (!(await currentSub())) { if (Notification.permission !== "granted") return; await turnOn(); }
    await api("push-unsubscribe", { id });
  }
  const label = () => { const ua = navigator.userAgent, m = ua.match(/Pixel[^;)]*|SM-[A-Z0-9]+|iPhone|iPad|Windows|Macintosh|Android|Linux/); return (m ? m[0].trim() : "Device") + (standalone() ? " · app" : " · browser"); };

  const BLOCKED = () => standalone() ? "Notifications are blocked for this app. Android Settings → Apps → WP Admin → Notifications → Allow, then reopen the app."
    : "Notifications are blocked for workerpool.ca. Chrome: ⋮ → Settings → Site settings → Notifications → workerpool.ca → Allow, then come back.";
  async function turnOn() {
    if (!supported()) throw new Error("This browser can't receive push notifications. On a phone use Chrome.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error(perm === "denied" ? BLOCKED() : "Notifications weren't allowed.");
    const { key: pub, tabs: t } = await api("push-key"); tabs = t || tabs;
    const r = await reg();
    let sub = await r.pushManager.getSubscription();
    if (sub) { const k = sub.options && sub.options.applicationServerKey; if (k && btoa(String.fromCharCode(...new Uint8Array(k))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") !== pub) { await sub.unsubscribe(); sub = null; } }
    if (!sub) sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(pub) });
    await api("push-subscribe", { sub: sub.toJSON(), off: ls.get(OFF, []), label: label() });
  }
  async function turnOff() {
    const sub = await currentSub(); if (!sub) return;
    try { await api("push-unsubscribe", { endpoint: sub.endpoint }); } catch (e) {}
    await sub.unsubscribe();
  }

  /* ---------- counts on the tab buttons ---------- */
  function markSeen(tab) { if (!tab) return; const s = ls.get(SEEN, {}); s[tab] = new Date().toISOString(); ls.set(SEEN, s); const b = document.querySelector(`#tabs [data-t="${tab}"],#tabs [data-p="${tab}"]`); if (b) b.removeAttribute("data-new"); }
  const items = () => [...document.querySelectorAll("#tabs button[data-t],#tabs [data-p]")];
  const tabOf = (b) => b.dataset.t || b.dataset.p;
  async function poll() {
    if (!key() || document.hidden) return;
    let seen = ls.get(SEEN, null);
    if (!seen) { seen = { _start: new Date().toISOString() }; ls.set(SEEN, seen); }   // first time: start counting from now
    const since = {}; items().forEach((b) => { since[tabOf(b)] = seen[tabOf(b)] || seen._start; });
    try {
      const j = await api("push-events", { since });
      const cur = document.querySelector('#tabs button[aria-pressed="true"]'), active = cur && cur.dataset.t;
      let total = 0;
      items().forEach((b) => {
        const t = tabOf(b), n = t === active ? 0 : j.counts[t] || 0;
        if (t === active && j.counts[t]) markSeen(active);
        if (n) { b.setAttribute("data-new", n > 99 ? "99+" : String(n)); total += n; } else b.removeAttribute("data-new");
      });
      if ("setAppBadge" in navigator) { try { total ? navigator.setAppBadge(total) : navigator.clearAppBadge(); } catch (e) {} }
      lastRecent = j.recent || [];
      if ($("#npRecent")) $("#npRecent").innerHTML = recentHtml();
    } catch (e) {}
  }
  let lastRecent = [];
  const when = (iso) => new Date(iso).toLocaleString("en-CA", { timeZone: "America/Edmonton", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const recentHtml = () => lastRecent.length ? lastRecent.slice(0, 25).map((e) => `<a class="np-ev" href="${esc(e.url)}"><b>${esc(e.title)}</b><small>${esc((tabs[e.tab] || e.tab))} · ${when(e.at)}${e.body ? " · " + esc(e.body.split("\n")[0]).slice(0, 120) : ""}</small></a>`).join("") : `<p class="np-m">Nothing yet. Events from every tab show here as they happen.</p>`;

  /* ---------- panel ---------- */
  async function openPanel() {
    let p = $("#npPanel");
    if (!p) { p = document.createElement("div"); p.id = "npPanel"; p.className = "np-ov"; p.addEventListener("click", (e) => { if (e.target === p) p.hidden = true; }); document.body.appendChild(p); }
    p.hidden = false; p.innerHTML = `<div class="np-box"><p class="np-m">Loading…</p></div>`;
    try { const j = await api("push-key"); tabs = j.tabs || {}; } catch (e) { p.innerHTML = `<div class="np-box"><p class="np-m">${esc(e.message)}</p></div>`; return; }
    draw();
  }
  async function draw(msg) {
    const p = $("#npPanel"); if (!p || p.hidden) return;
    const sub = await currentSub().catch(() => null), off = new Set(ls.get(OFF, [])), perm = supported() ? Notification.permission : "unsupported";
    let devices = []; try { devices = (await api("push-devices")).devices; } catch (e) {}
    const myId = sub ? await idOf(sub.endpoint) : "";
    const kept = !!localStorage.getItem("wp_admin_keep");
    p.innerHTML = `<div class="np-box" role="dialog" aria-label="Notifications">
      <div class="np-head"><h3>🔔 Notifications &amp; app</h3><button type="button" class="wpa-close" data-np="close">Close</button></div>
      ${msg ? `<div class="np-msg">${msg}</div>` : ""}
      <section><h4>📲 Home screen app</h4>
        ${standalone() ? `<p class="np-m">✅ You're using the installed WorkerPool Admin app.</p>`
          : installEvt ? `<p class="np-m">Add WorkerPool Admin to this phone's home screen. It opens full screen, straight to the dashboard.</p><button type="button" class="np-btn" data-np="install">📲 Add to home screen</button>`
          : `<p class="np-m">In Chrome on your Pixel: tap <b>⋮</b> (top right) → <b>Add to Home screen</b> → <b>Install</b>. The icon <b>WP Admin</b> opens this dashboard full screen. (If you see <b>Open in app</b> instead, it's already installed.)</p>`}
        <label class="np-row"><input type="checkbox" data-np="keep"${kept ? " checked" : ""}> <span>Keep me signed in on this device <small>(the admin key stays in this browser until you press Lock; use only on your own phone)</small></span></label>
      </section>
      <section><h4>This device</h4>
        ${perm === "unsupported" ? `<p class="np-m">This browser can't receive push notifications. Use Chrome on Android, or Chrome / Edge on a computer.</p>`
          : sub ? `<p class="np-m">✅ Notifications are <b>on</b> for this device.</p><div class="np-acts"><button type="button" class="np-btn" data-np="test">Send a test</button><button type="button" class="wpa-close" data-np="off">Turn off on this device</button></div>`
          : `<p class="np-m">${perm === "denied" ? "⛔ " + BLOCKED() : "Get a notification on this device the moment something happens in any admin tab."}</p><button type="button" class="np-btn" data-np="on"${perm === "denied" ? " disabled" : ""}>🔔 Turn on notifications</button>`}
      </section>
      <section><h4>Tabs that notify${sub ? "" : " (choose now, applies when you turn them on)"}</h4>
        <div class="np-acts"><button type="button" class="wpa-close" data-np="all">All on</button><button type="button" class="wpa-close" data-np="none">All off</button></div>
        <div class="np-grid">${Object.entries(tabs).map(([t, l]) => `<label class="np-row"><input type="checkbox" data-tab="${esc(t)}"${off.has(t) ? "" : " checked"}> <span>${esc(l)}</span></label>`).join("")}</div>
      </section>
      <section><h4>Devices with notifications on (${devices.length})</h4>
        ${devices.length ? devices.map((d) => `<div class="np-dev"><span>${esc(d.label || "Device")}${d.id === myId ? " <b>(this device)</b>" : ""}<small>since ${when(d.created)}${d.last_ok ? " · last delivered " + when(d.last_ok) : ""}${d.fails ? ` · ${d.fails} failed` : ""}${d.off.length ? ` · ${d.off.length} tab${d.off.length > 1 ? "s" : ""} off` : ""}</small></span><button type="button" class="wpa-close" data-rm="${esc(d.id)}">Remove</button></div>`).join("") : `<p class="np-m">None yet.</p>`}
      </section>
      <section><h4>Latest events</h4><div id="npRecent">${recentHtml()}</div></section>
    </div>`;
    const act = async (fn, ok) => { try { await fn(); draw(ok); } catch (e) { draw("⚠️ " + esc(e.message)); } };
    p.querySelectorAll("[data-np]").forEach((b) => {
      const k = b.dataset.np;
      if (k === "keep") b.onchange = () => { try { if (b.checked) localStorage.setItem("wp_admin_keep", key()); else localStorage.removeItem("wp_admin_keep"); } catch (e) {} };
      else b.onclick = () => {
        if (k === "close") p.hidden = true;
        else if (k === "install") act(async () => { installEvt.prompt(); const c = await installEvt.userChoice; installEvt = null; if (c.outcome !== "accepted") throw new Error("Not installed."); }, "✅ Added. Open <b>WP Admin</b> from your home screen.");
        else if (k === "on") { b.disabled = true; act(turnOn, "✅ Notifications are on. Try <b>Send a test</b>."); }
        else if (k === "off") act(turnOff, "Notifications are off on this device.");
        else if (k === "test") act(() => api("push-test", { tab: "draws" }), "Test sent. It should arrive in a few seconds.");
        else if (k === "all" || k === "none") { ls.set(OFF, k === "all" ? [] : Object.keys(tabs)); saveTabs(); }
      };
    });
    p.querySelectorAll("[data-tab]").forEach((c) => c.onchange = () => { const o = new Set(ls.get(OFF, [])); c.checked ? o.delete(c.dataset.tab) : o.add(c.dataset.tab); ls.set(OFF, [...o]); saveTabs(true); });
    p.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => act(async () => { await api("push-unsubscribe", { id: b.dataset.rm }); if (sub && b.dataset.rm === myId) await sub.unsubscribe().catch(() => {}); }, "Device removed."));
  }
  async function saveTabs(quiet) {
    const sub = await currentSub().catch(() => null);
    if (sub) { try { await api("push-settings", { endpoint: sub.endpoint, off: ls.get(OFF, []) }); } catch (e) { return draw("⚠️ " + esc(e.message)); } }
    if (!quiet) draw(sub ? "Saved." : ""); else if (sub) { const m = $("#npPanel .np-msg"); if (m) m.textContent = "Saved."; }
  }

  /* ---------- installed app: offer notifications until they're on (or "Not now", asked again after a week) ---------- */
  async function nudge() {
    if (!standalone() || !supported() || $("#npNudge") || Date.now() < ls.get("wp_push_later", 0)) return;
    if (Notification.permission === "granted" && await currentSub().catch(() => null)) return;
    const app = $("#app"); if (!app || app.hidden) return;
    const n = document.createElement("div"); n.id = "npNudge"; n.className = "np-msg"; n.setAttribute("role", "region"); n.setAttribute("aria-label", "Turn on notifications");
    n.innerHTML = `<b>🔔 Get alerts on this phone?</b><p class="np-m">New intake forms, client chats, emails, leads, payments and eSign, the moment they happen.</p><div class="np-acts"><button type="button" class="np-btn">Turn on notifications</button><button type="button" class="wpa-close">Not now</button></div>`;
    const [on, later] = n.querySelectorAll("button");
    on.onclick = async () => { on.disabled = true; let m = "✅ Notifications are on. Try <b>Send a test</b>."; try { await turnOn(); } catch (e) { m = "⚠️ " + esc(e.message); } n.remove(); await openPanel(); draw(m); };
    later.onclick = () => { ls.set("wp_push_later", Date.now() + 7 * 864e5); n.remove(); };
    app.prepend(n);
  }

  /* ---------- start ---------- */
  function ui() {
    const out = $("#out"); if (!out || $("#npBtn")) return;
    const b = document.createElement("button"); b.type = "button"; b.id = "npBtn"; b.className = "wpa-close"; b.textContent = "🔔"; b.title = "Notifications and home screen app"; b.setAttribute("aria-label", "Notifications and home screen app");
    b.onclick = openPanel; out.parentNode.insertBefore(b, out);
    items().forEach((t) => t.addEventListener("click", () => markSeen(tabOf(t))));
  }
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; draw(); });
  window.addEventListener("appinstalled", () => { installEvt = null; draw("✅ Installed. Open <b>WP Admin</b> from your home screen."); });
  if ("serviceWorker" in navigator) {
    reg().catch(() => {});   // needed for the install prompt and for notifications
    navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.type === "admin-event") poll(); });
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
  window.WPPush = {
    start() { ui(); moveOld().catch(() => {}).then(nudge); const cur = document.querySelector('#tabs button[aria-pressed="true"]'); if (cur) markSeen(cur.dataset.t); poll(); clearInterval(pollIv); pollIv = setInterval(poll, 60000);
      // keep the subscription's tab choices in step if this device is subscribed
      currentSub().then((s) => { if (s) api("push-subscribe", { sub: s.toJSON(), off: ls.get(OFF, []), label: label() }).catch(() => {}); }).catch(() => {}); },
    seen: markSeen, poll,
  };
  if (document.readyState !== "loading") ui(); else document.addEventListener("DOMContentLoaded", ui);
  // the dashboard may already be open (signed in before this script loaded)
  if (key() && $("#app") && !$("#app").hidden) window.WPPush.start();
})();
