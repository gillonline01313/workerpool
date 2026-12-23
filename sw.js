/* WorkerPool service worker: shows push notifications (flight deal alerts, and admin notifications for the admin app
   installed from /admin/). It doesn't cache pages or intercept requests. */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: "WorkerPool", body: e.data ? e.data.text() : "" }; }
  var url = d.url || "/tools/flights/";
  var shown = self.registration.showNotification(d.title || "WorkerPool", {
    body: d.body || "", icon: d.icon || "/assets/icon-192.png",
    badge: "/assets/badge-96.png",   // the small status-bar icon (white on transparent): without it Android shows Chrome's logo
    data: { url: url, tab: d.tab || "" },
    tag: d.tag || url || "wp", renotify: true, timestamp: d.at ? Date.parse(d.at) : Date.now(),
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
