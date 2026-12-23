/* The admin sign-in, shared by every admin page (console, Mail, Invoices, document viewer). Load it before the page's own script.
   sessionStorage wp_admin: the key while this window is open (what every page reads).
   localStorage wp_admin_keep: the key kept on this device, so a page opened by a notification, or after the app was closed,
     doesn't ask again. Kept by itself in the installed WP Admin app; in a browser only with "Keep me signed in on this device"
     (🔔 panel). Unticking that is remembered (wp_admin_keep_off). Lock, or a refused key, removes both. */
(function () {
  "use strict";
  const get = (s, k) => { try { return s().getItem(k) || ""; } catch (e) { return ""; } };
  const set = (s, k, v) => { try { v ? s().setItem(k, v) : s().removeItem(k); } catch (e) {} };
  const S = () => sessionStorage, L = () => localStorage, K = "wp_admin", KEEP = "wp_admin_keep", OFF = "wp_admin_keep_off";
  const app = () => { try { return matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches || navigator.standalone === true || /^android-app:/.test(document.referrer); } catch (e) { return false; } };
  const W = window.WPKey = {
    get: () => get(S, K),
    save(k) { set(S, K, k); if (k && (get(L, KEEP) || (app() && !get(L, OFF)))) set(L, KEEP, k); },
    keep(on) { set(L, KEEP, on ? get(S, K) : ""); set(L, OFF, on ? "" : "1"); },
    clear() { set(S, K, ""); set(L, KEEP, ""); },
  };
  W.save(get(S, K) || get(L, KEEP));   // new window: take the kept key; already signed in inside the app: keep it
})();
