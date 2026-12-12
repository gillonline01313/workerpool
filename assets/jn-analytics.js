/* First-party page analytics for the four job boards only.
   newcomerjobspool.ca, youthjobspool.ca, aboriginaljobspool.ca, jobsforallpool.ca,
   including the same pages at /portals/<slug>/. Writes to /api/jobs/collect (jn_visits), never /api/collect. */
(function () {
  var HOSTS = {
    "newcomerjobspool.ca": "newcomer",
    "youthjobspool.ca": "youth",
    "aboriginaljobspool.ca": "aboriginal",
    "jobsforallpool.ca": "jobsforall",
  };
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
  var host = location.hostname.replace(/^www\./, "");
  var portal = HOSTS[host] || (document.body && document.body.dataset.portal) || "";
  if (!portal) {
    var m = location.pathname.match(/^\/portals\/(newcomer|youth|aboriginal|jobsforall)(\/|$)/);
    portal = m ? m[1] : "";
  }
  if (!HOSTS[host] && !portal) return;
  if (!portal) return;
  var vid;
  try {
    vid = localStorage.getItem("jn_vid");
    if (!vid || !/^[a-z0-9]{6,24}$/.test(vid)) { vid = rid(); localStorage.setItem("jn_vid", vid); }
  } catch (e) { vid = rid(); }
  var tz = "Unknown";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Unknown"; } catch (e) {}
  var src = "Direct";
  try {
    var r = document.referrer;
    if (r) {
      var h = new URL(r).hostname.replace(/^www\./, "");
      src = h === host ? "Internal" : h;
    }
    var u = new URLSearchParams(location.search).get("utm_source");
    if (u) src = u.slice(0, 40);
  } catch (e) {}
  var dev = innerWidth <= 700 ? "Mobile" : (navigator.maxTouchPoints > 0 && innerWidth < 1100 ? "Tablet" : "Desktop");
  var path = location.pathname.slice(0, 120);
  var page = (document.body && document.body.dataset.page) || "";
  if (!page) {
    if (/\/jobs\/[^/]+\/?$/.test(path)) page = "job";
    else if (path === "/" || /\/portals\/[^/]+\/?$/.test(path)) page = "home";
    else page = "page";
  }
  var visit = {
    id: rid(), vid: vid, portal: portal, page: page, path: path, tz: tz,
    lang: (navigator.language || "").slice(0, 16), src: src, dev: dev, dur: 0, sec: [], clk: [],
  };
  var activeMs = 0, visibleSince = document.hidden ? null : Date.now();
  function send(beacon) {
    visit.dur = Math.round((activeMs + (visibleSince ? Date.now() - visibleSince : 0)) / 1000);
    var body = JSON.stringify(visit);
    try {
      if (beacon && navigator.sendBeacon) {
        navigator.sendBeacon("/api/jobs/collect", new Blob([body], { type: "application/json" }));
        return;
      }
      fetch("/api/jobs/collect", { method: "POST", headers: { "Content-Type": "application/json" }, body: body, keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      if (visibleSince) { activeMs += Date.now() - visibleSince; visibleSince = null; }
      send(true);
    } else visibleSince = Date.now();
  });
  send(false);
})();
