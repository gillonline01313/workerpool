/* Optional, non-blocking tools help. Available on every public WorkerPool page. */
(function () {
  if (window.__wpHelpLoaded || !/^(www\.)?workerpool\.ca$/.test(location.hostname) || /^\/(admin|api|leads|b2b|partners|esign|review|quick|card|invoice|privacy|terms|unsubscribe)(\/|$)/.test(location.pathname)) return;
  window.__wpHelpLoaded = true;
  var seenKey = "wp_walkthrough_seen", sentKey = "wp_walkthrough_sent", timeKey = "wp_help_visible_ms";
  var seen = false, elapsed = 0;
  try {
    var sentAt = Number(localStorage.getItem(sentKey) || 0);
    if (sessionStorage.getItem("wp_admin") || localStorage.getItem("wp_me") === "1" || (sentAt > 0 && Date.now() - sentAt < 30 * 86400000)) return;
    seen = !!sessionStorage.getItem(seenKey);
    elapsed = Math.min(60000, Number(sessionStorage.getItem(timeKey) || 0)) || 0;
  } catch (e) {}
  var since = document.hidden ? null : Date.now(), started = false, timer;
  function active() { return elapsed + (since === null ? 0 : Date.now() - since); }
  function saveTime() { try { sessionStorage.setItem(timeKey, String(Math.min(60000, active()))); } catch (e) {} }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { elapsed = active(); since = null; saveTime(); }
    else { since = Date.now(); }
  });
  window.addEventListener("pagehide", saveTime);
  function ready() {
    if (started || document.hidden || !document.body || (!seen && active() < 60000)) return;
    if (document.activeElement && document.activeElement.matches('input,textarea,select,[contenteditable="true"]')) return;
    if (document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')) return;
    started = true; clearInterval(timer); mount();
  }
  timer = setInterval(ready, 1000);
  ready();

  function mount() {
    var study = /^\/student-pool(\/|$)/.test(location.pathname);
    var style = document.createElement("style");
    style.textContent = '#wp-walkthrough{position:fixed;left:16px;bottom:20px;z-index:900;width:min(320px,calc(100vw - 32px));color:#18362b;font:14px/1.5 system-ui,sans-serif}#wp-walkthrough [hidden]{display:none!important}#wp-help-panel{box-sizing:border-box;padding:18px;border:1px solid #d0dfd8;border-radius:16px;background:#fff;box-shadow:0 8px 30px #09291b24;max-height:65dvh;overflow:auto}#wp-walkthrough h2{font-size:18px;line-height:1.25;margin:0 30px 8px 0;color:#123b2b}#wp-walkthrough p{margin:0 0 12px}#wp-walkthrough label{display:block;margin-bottom:6px}#wp-walkthrough input[type=text]{box-sizing:border-box;width:100%;padding:10px;border:1px solid #8fa69b;border-radius:8px;font:inherit;font-size:16px}#wp-walkthrough .wp-help-consent{display:flex;align-items:flex-start;gap:7px;font-size:12px;margin:12px 0}#wp-walkthrough input[type=checkbox]{margin-top:4px;flex-shrink:0}#wp-walkthrough button{cursor:pointer;font:inherit}#wp-walkthrough .wp-help-primary{border:0;border-radius:9px;padding:9px 13px;color:white;background:#176b48;font-weight:650}#wp-walkthrough button:disabled{opacity:.6;cursor:wait}#wp-walkthrough .wp-help-min{position:absolute;right:10px;top:8px;border:0;background:none;font-size:23px;color:#425f52;line-height:1;padding:4px 8px}#wp-help-tab{border:1px solid #bfd4c8;border-radius:24px;padding:9px 15px;background:#fff;color:#176b48;box-shadow:0 3px 14px #09291b1c;font-weight:650!important}#wp-walkthrough a{color:#176b48}#wp-walkthrough :focus-visible{outline:3px solid #d89e31;outline-offset:3px}#wp-walkthrough .wp-help-trap{display:none}#wp-help-status{font-size:13px;margin-top:10px}@media(max-width:600px){#wp-walkthrough{bottom:calc(92px + env(safe-area-inset-bottom,0px));left:12px;width:min(300px,calc(100vw - 24px))}}';
    document.head.appendChild(style);
    var box = document.createElement("aside"); box.id = "wp-walkthrough"; box.setAttribute("aria-label", "Optional WorkerPool tools help");
    box.innerHTML = '<button type="button" id="wp-help-tab" aria-controls="wp-help-panel" aria-expanded="false" hidden>Need help?</button><section id="wp-help-panel" aria-labelledby="wp-help-title"><button type="button" class="wp-help-min" aria-label="Minimise help offer">−</button><h2 id="wp-help-title">' + (study ? 'Want help with your study options?' : 'Want help using WorkerPool’s tools?') + '</h2><p id="wp-help-copy">If you’d like a walkthrough, leave your phone number or email. Keep exploring and reach out whenever you’re ready.</p><button type="button" class="wp-help-primary" id="wp-help-open">Leave my contact details</button><form hidden><label for="wp-help-contact">Phone number or email</label><input id="wp-help-contact" name="contact" type="text" maxlength="160" required placeholder="+1 780 555 0123 or you@example.com" aria-describedby="wp-help-status"><div class="wp-help-trap" aria-hidden="true"><input name="website" tabindex="-1" autocomplete="off"></div><label class="wp-help-consent"><input type="checkbox" name="consent" required><span>I agree to be contacted by WorkerPool about this walkthrough request. <a href="/privacy/" target="_blank" rel="noopener">Privacy policy</a></span></label><button class="wp-help-primary" type="submit">Request a walkthrough</button><div id="wp-help-status" role="status" aria-live="polite"></div></form></section>';
    document.body.appendChild(box);
    var panel = box.querySelector("#wp-help-panel"), tab = box.querySelector("#wp-help-tab"), open = box.querySelector("#wp-help-open"), form = box.querySelector("form"), collapse;
    function track(label) { if (window.wpaEvent) window.wpaEvent(label); }
    function minimise(manual) {
      clearTimeout(collapse); panel.hidden = true; tab.hidden = false; tab.setAttribute("aria-expanded", "false");
      if (manual) { tab.focus(); track("Walkthrough minimised"); }
    }
    function expand() {
      clearTimeout(collapse); panel.hidden = false; tab.hidden = true; tab.setAttribute("aria-expanded", "true");
      if (!form.hidden) form.elements.contact.focus(); else open.focus();
    }
    box.querySelector(".wp-help-min").onclick = function () { minimise(true); };
    tab.onclick = expand;
    open.onclick = function () { clearTimeout(collapse); open.hidden = true; form.hidden = false; form.elements.contact.focus(); track("Walkthrough contact opened"); };
    box.addEventListener("keydown", function (event) { if (event.key === "Escape") { event.preventDefault(); minimise(true); } });
    function scheduleCollapse() { clearTimeout(collapse); if (!open.hidden) collapse = setTimeout(function () { if (!box.contains(document.activeElement) && !box.matches(":hover")) minimise(false); }, 12000); }
    box.addEventListener("pointerenter", function () { clearTimeout(collapse); });
    box.addEventListener("pointerleave", scheduleCollapse);
    box.addEventListener("focusin", function () { clearTimeout(collapse); });
    box.addEventListener("focusout", scheduleCollapse);
    form.onsubmit = async function (event) {
      event.preventDefault();
      var contact = form.elements.contact.value.trim(), status = box.querySelector("#wp-help-status"), button = form.querySelector("button");
      var valid = contact.includes("@") ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) : /^[+\d() .-]+$/.test(contact) && contact.replace(/\D/g, "").length >= 7 && contact.replace(/\D/g, "").length <= 15;
      if (!valid) { status.textContent = "Please enter a valid email or phone number, including your country code."; form.elements.contact.focus(); return; }
      if (button.disabled) return;
      button.disabled = true; status.textContent = "Sending your request…";
      try {
        var ids = window.wpHelpContext ? window.wpHelpContext() : {}; try { ids.visitorId = ids.visitorId || localStorage.getItem("wp_vid"); } catch (e) {}
        var response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callback: true, contact: contact, consent: form.elements.consent.checked, website: form.elements.website.value, page: study ? "Student Pool walkthrough" : "WorkerPool tools walkthrough", where: location.pathname + (ids.section ? " · " + ids.section : ""), visitId: ids.visitId, visitorId: ids.visitorId, source: "workerpool", sourceUrl: location.origin + location.pathname }) });
        var result = await response.json();
        if (!response.ok || !result.ok) throw Error(result.error || "Your request could not be sent. Please try again.");
        try { localStorage.setItem(sentKey, String(Date.now())); } catch (e) {}
        track("Walkthrough requested"); form.hidden = true; open.hidden = true;
        box.querySelector("#wp-help-copy").textContent = "Thank you! The WorkerPool team will contact you using the details you provided.";
      } catch (error) { status.textContent = error.message || "Unable to connect. Please try again."; button.disabled = false; }
    };
    if (seen) minimise(false);
    else { tab.setAttribute("aria-expanded", "true"); scheduleCollapse(); track("Walkthrough shown"); }
    try { sessionStorage.setItem(seenKey, "1"); } catch (e) {}
  }
})();
