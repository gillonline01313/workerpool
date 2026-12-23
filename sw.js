/* WorkerPool service worker: shows push notifications (flight deal alerts, and admin notifications for the admin app
   installed from /admin/). It doesn't cache pages or intercept requests. */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: "WorkerPool", body: e.data ? e.data.text() : "" }; }
  var url = d.url || "/tools/flights/";
  var ringing = d.kind === "call", opts = {
    body: d.body || "", icon: d.icon || "/assets/icon-192.png",
    badge: "/assets/badge-96.png",   // the small status-bar icon (white on transparent): without it Android shows Chrome's logo
    data: { url: url, tab: d.tab || "" },
    tag: d.tag || url || "wp", renotify: true, timestamp: d.at ? Date.parse(d.at) : Date.now(),
  };
  opts.data.kind = d.kind || ""; opts.data.call = d.call || ""; opts.data.at = d.at || "";
  // A client is calling: stays on screen and vibrates like a call; "Missed call" takes its place (same tag).
  if (ringing) { opts.requireInteraction = true; opts.vibrate = [600, 250, 600, 250, 600, 250, 600]; opts.actions = [{ action: "open", title: "Answer" }]; }
  if (d.kind === "missed") opts.actions = [{ action: "open", title: "Call back" }];
  // a late "is calling" must not cover "Missed call" for the same call
  var late = ringing ? self.registration.getNotifications({ tag: opts.tag }).then(function (l) { return l.some(function (n) { return n.data && n.data.kind === "missed" && n.data.call === d.call; }); }, function () { return false; }) : Promise.resolve(false);
  var shown = late.then(function (skip) { return skip ? null : self.registration.showNotification(d.title || "WorkerPool", opts); });
  // Each ring is followed by another within 12 seconds, or by "Missed call". Nothing for 25: their phone died or lost
  // its connection, so don't leave "is calling" on the screen.
  if (ringing) shown = shown.then(function () { return new Promise(function (r) { setTimeout(r, 25000); }); }).then(function () { return self.registration.getNotifications({ tag: opts.tag }); }).then(function (l) {
    var n = l[0]; if (!n || !n.data || n.data.kind !== "call" || n.data.call !== d.call || n.data.at !== d.at) return;
    return self.registration.showNotification(String(d.title).replace(/ is calling$/, "").replace("📞 ", "📞 Missed call from "), { body: "Tap to call back.", icon: opts.icon, badge: opts.badge, tag: opts.tag, silent: true,
      timestamp: opts.timestamp, data: { url: url, tab: opts.data.tab, kind: "missed", call: d.call }, actions: [{ action: "open", title: "Call back" }] });
  });
  // an open admin page updates its tab counts straight away
  var tell = d.tab ? self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    list.forEach(function (c) { try { c.postMessage({ type: "admin-event", tab: d.tab }); } catch (x) {} });
  }) : Promise.resolve();
  e.waitUntil(Promise.all([shown, tell]));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || "/";
  var admin = url.indexOf("/admin") === 0;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    // admin notifications open in the admin app (or an admin tab) when one is open, never in a public page
    var pick = null;
    for (var i = 0; i < list.length; i++) {
      var p = new URL(list[i].url).pathname;
      if (admin ? p.indexOf("/admin") === 0 : true) { pick = list[i]; break; }
    }
    if (pick && "focus" in pick) return pick.navigate(url).then(function (c) { return (c || pick).focus(); }, function () { return pick.focus(); });
    return self.clients.openWindow(url);
  }));
});
