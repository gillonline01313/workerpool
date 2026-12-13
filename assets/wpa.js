/* WorkerPool first-party analytics. No third-party services, no cookies, no IP addresses stored.
   Each page load is one "visit"; the browser sends it to /api/collect when it starts and as it changes. */
(function () {
  var PAGE = window.WPA_PAGE || "page";
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
  var vid;
  try { vid = localStorage.getItem("wp_vid"); if (!vid) { vid = rid(); localStorage.setItem("wp_vid", vid); } } catch (e) { vid = rid(); }
  var tz = "Unknown"; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Unknown"; } catch (e) {}
  var src = "Direct";
  try {
    var r = document.referrer;
    if (r) { var h = new URL(r).hostname.replace(/^www\./, ""); src = h === location.hostname ? "Internal" : h; }
    var u = new URLSearchParams(location.search).get("utm_source"); if (u) src = u.slice(0, 40);
  } catch (e) {}
  var dev = innerWidth <= 700 ? "Mobile" : (navigator.maxTouchPoints > 0 && innerWidth < 1100 ? "Tablet" : "Desktop");
  var visit = { id: rid(), vid: vid, page: PAGE, t: new Date().toISOString(), tz: tz,
    lang: (navigator.language || "unknown").slice(0, 16), src: src, dev: dev, sec: [], clk: [], ev: [], dur: 0,
    path: location.pathname.slice(0, 120), dw: [] };
  var activeMs = 0, visibleSince = document.hidden ? null : Date.now(), timer = null, curSec = "";
  function active() { return activeMs + (visibleSince ? Date.now() - visibleSince : 0); }

  // Offer help after one minute of visible page time. Contact details are sent only on submission.
  var helpLoaded = false;
  var helpTimer = setInterval(function () {
    if (helpLoaded || me || document.hidden || active() < 60000) return;
    if (!/^(www\.)?workerpool\.ca$/.test(location.hostname) || /^\/(admin|api|leads|b2b|partners|esign|privacy|terms|unsubscribe)(\/|$)/.test(location.pathname)) {
      clearInterval(helpTimer); return;
    }
    if (document.activeElement && document.activeElement.matches('input,textarea,select,[contenteditable="true"]')) return;
    if (document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')) return;
    helpLoaded = true;
    clearInterval(helpTimer);
    var script = document.createElement("script"); script.src = "/assets/walkthrough.js?v=1";
    script.dataset.visit = visit.id; script.dataset.visitor = vid; script.dataset.section = curSec;
    document.head.appendChild(script);
  }, 1000);

  /* ---------- time on one section ----------
     Counts the visible time spent on each section (the one in view, [data-sec]; the whole page when it has none).
     When one passes 60 seconds the visit is sent with dw: [{ s: section, t: seconds }] and the admin gets a phone alert
     (admin → Phone alerts → "Website visitors"). Not counted on admin pages, or in a browser where the admin signed in. */
  var DWELL = 60000, secMs = {}, dwellDone = {}, lastAt = visibleSince, me = /^\/admin(\/|$)/.test(location.pathname);
  try { me = me || !!sessionStorage.getItem("wp_admin") || localStorage.getItem("wp_me") === "1"; } catch (e) {}
  function accrue() {   // add the time since lastAt to the section in view
    if (me || !lastAt) return;
    var now = Date.now(), k = curSec || "";
    secMs[k] = (secMs[k] || 0) + (now - lastAt); lastAt = now;
    if (secMs[k] >= DWELL && !dwellDone[k] && visit.dw.length < 20) { dwellDone[k] = 1; visit.dw.push({ s: String(k).slice(0, 60), t: Math.round(secMs[k] / 1000) }); schedule(300); }
  }
  if (!me) setInterval(function () { if (!document.hidden) accrue(); }, 5000);
  function send(beacon) {
    visit.dur = Math.round(active() / 1000);
    var body = JSON.stringify(visit);
    try {
      if (beacon && navigator.sendBeacon) { navigator.sendBeacon("/api/collect", new Blob([body], { type: "application/json" })); return; }
      fetch("/api/collect", { method: "POST", headers: { "Content-Type": "application/json" }, body: body, keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(function () { send(false); }, ms == null ? 4000 : ms); }

  var queued = window.__wpaq || [];
  window.wpaSection = function (name) {
    if (name !== curSec) accrue();
    curSec = name;
    if (visit.sec.indexOf(name) < 0 && visit.sec.length < 40) { visit.sec.push(String(name).slice(0, 60)); schedule(); }
  };
  queued.forEach(function (n) { window.wpaSection(n); }); window.__wpaq = [];

  /* ---------- saved & shared signals ----------
     Browsers never tell a website when it's bookmarked or when its address is copied from the address bar,
     so these are the signals a page CAN see: bookmark/save shortcuts, printing, copying, the Share button,
     installing to the home screen, opening from the home-screen icon or the app, and opening a link someone shared. */
  window.wpaEvent = function (label, by) {
    label = String(label).slice(0, 80);
    for (var i = 0; i < visit.ev.length; i++) if (visit.ev[i].l === label) { visit.ev[i].n++; schedule(800); return; }
    if (visit.ev.length < 30) visit.ev.push(by ? { l: label, n: 1, by: String(by).slice(0, 24) } : { l: label, n: 1 });
    schedule(800);
  };
  try {
    var P = new URLSearchParams(location.search), sharer = P.get("s");
    if (sharer && /^[a-z0-9]{6,24}$/.test(sharer)) {
      if (sharer !== vid) { visit.src = "Shared link"; window.wpaEvent("Opened a shared link", sharer); }
      try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) {} // keep the address clean for re-sharing
    }
    var standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
    if (/^android-app:\/\/ca\.workerpool\.app/.test(document.referrer)) { visit.src = "Android app"; window.wpaEvent("Opened in the Android app"); }
    else if (standalone || P.get("src") === "homescreen") { visit.src = "Home-screen icon"; window.wpaEvent("Opened from the home-screen icon"); }
  } catch (e) {}
  document.addEventListener("keydown", function (e) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    var k = (e.key || "").toLowerCase();
    if (k === "d") window.wpaEvent("Bookmark shortcut (Ctrl/Cmd+D)");
    else if (k === "s") window.wpaEvent("Save page shortcut (Ctrl/Cmd+S)");
  }, true);
  window.addEventListener("beforeprint", function () { window.wpaEvent("Printed or saved as PDF"); });
  document.addEventListener("copy", function () {
    var t = ""; try { t = String(window.getSelection() || ""); } catch (e) {}
    window.wpaEvent(/https?:\/\/|workerpool\.ca/i.test(t) ? "Copied a link from the page" : "Copied text from the page");
  });
  window.addEventListener("beforeinstallprompt", function () { window.wpaEvent("Browser offered to install"); });
  window.addEventListener("appinstalled", function () { window.wpaEvent("Installed to home screen"); });
  window.wpaShareUrl = function () { return location.origin + location.pathname + "?s=" + vid; };

  document.addEventListener("click", function (e) {
    var el = e.target.closest && e.target.closest("a,button,[data-track]");
    if (!el) return;
    var t = (el.getAttribute("data-track") || el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 48);
    if (!t) return;
    var s = el.closest("[data-sec]"), sec = s ? s.getAttribute("data-sec") : curSec;
    var l = sec ? sec + ": " + t : t;
    for (var i = 0; i < visit.clk.length; i++) if (visit.clk[i].l === l) { visit.clk[i].n++; schedule(); return; }
    if (visit.clk.length < 60) visit.clk.push({ l: l, n: 1 });
    schedule();
  }, true);

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { accrue(); lastAt = null; if (visibleSince) { activeMs += Date.now() - visibleSince; visibleSince = null; } clearTimeout(timer); send(true); }
    else { visibleSince = Date.now(); lastAt = visibleSince; }
  });
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (en) { if (en.isIntersecting) window.wpaSection(en.target.getAttribute("data-sec")); }); }, { threshold: 0.35 });
    document.querySelectorAll("[data-sec]").forEach(function (el) { io.observe(el); });
  }
  send(false);
})();
