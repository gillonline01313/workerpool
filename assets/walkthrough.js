/* A voluntary follow-up request; uses the existing Live chat inbox, CRM and alerts. */
(function () {
  var context = document.currentScript ? document.currentScript.dataset : {};
  var sessionKey = "wp_walkthrough_seen", savedKey = "wp_walkthrough_sent";
  try {
    if (sessionStorage.getItem(sessionKey) || Date.now() - Number(localStorage.getItem(savedKey) || 0) < 30 * 86400000) return;
    sessionStorage.setItem(sessionKey, "1");
  } catch (e) {}
  if (document.getElementById("wp-walkthrough")) return;
  var study = /^\/student-pool(\/|$)/.test(location.pathname);
  var previous = document.activeElement, dialog = document.createElement("dialog");
  dialog.id = "wp-walkthrough";
  dialog.setAttribute("aria-labelledby", "wp-walkthrough-title");
  dialog.setAttribute("aria-describedby", "wp-walkthrough-copy");
  var style = document.createElement("style");
  style.textContent = '#wp-walkthrough{box-sizing:border-box;width:calc(100% - 28px);max-width:430px;max-height:90dvh;overflow:auto;padding:28px;border:1px solid #dce6e2;border-radius:22px;background:#fff;color:#18362b;box-shadow:0 20px 80px #09291b40;font:16px/1.5 system-ui,sans-serif}#wp-walkthrough::backdrop{background:#102d2459}#wp-walkthrough h2{font-size:25px;line-height:1.2;margin:8px 25px 12px 0;color:#123b2b}#wp-walkthrough p{margin:0 0 16px}#wp-walkthrough .wp-help-brand{font-size:13px;font-weight:700;color:#387459}#wp-walkthrough label{display:block;margin-bottom:8px}#wp-walkthrough input[type=text]{box-sizing:border-box;width:100%;padding:12px;border:1px solid #8fa69b;border-radius:10px;font:inherit}#wp-walkthrough .wp-help-consent{display:flex;align-items:flex-start;gap:8px;font-size:13px;margin:14px 0}#wp-walkthrough input[type=checkbox]{margin-top:4px;flex-shrink:0}#wp-walkthrough button{cursor:pointer;font:inherit}#wp-walkthrough .wp-help-submit{width:100%;border:0;border-radius:10px;padding:12px;color:white;background:#176b48;font-weight:650}#wp-walkthrough button:disabled{opacity:.6;cursor:wait}#wp-walkthrough .wp-help-close{position:absolute;right:14px;top:12px;border:0;background:none;font-size:25px;color:#425f52}#wp-walkthrough .wp-help-later{display:block;margin:12px auto 0;background:none;border:0;color:#425f52;text-decoration:underline}#wp-walkthrough a{color:#176b48}#wp-walkthrough :focus-visible{outline:3px solid #d89e31;outline-offset:3px}#wp-walkthrough .wp-help-trap{display:none}#wp-help-status{font-size:14px;margin-top:12px}';
  document.head.appendChild(style);
  dialog.innerHTML = '<button type="button" class="wp-help-close" aria-label="Close help offer">×</button><div class="wp-help-brand">WorkerPool · A little guidance goes a long way</div><h2 id="wp-walkthrough-title">' +
    (study ? 'Need help choosing where to study?' : 'Need help with your next step in Canada?') + '</h2><p id="wp-walkthrough-copy">' +
    (study ? 'Leave your phone number or email. Our team can walk you through your study matches and show you how to use WorkerPool’s tools to explore your next steps.' : 'Leave your phone number or email. Our team can walk you through WorkerPool’s job, study and immigration tools and help you understand how to use them for your journey.') +
    '</p><form><label for="wp-help-contact">Phone number or email</label><input id="wp-help-contact" name="contact" type="text" maxlength="160" required placeholder="+1 780 555 0123 or you@example.com" aria-describedby="wp-help-status"><div class="wp-help-trap" aria-hidden="true"><input name="website" tabindex="-1" autocomplete="off"></div><label class="wp-help-consent"><input type="checkbox" name="consent" required><span>I agree to be contacted by WorkerPool about this walkthrough request. <a href="/privacy/" target="_blank" rel="noopener">Privacy policy</a></span></label><button class="wp-help-submit" type="submit">Help me get started</button><div id="wp-help-status" role="status" aria-live="polite"></div></form><button type="button" class="wp-help-later">Maybe later</button>';
  document.body.appendChild(dialog);
  function track(label) { if (window.wpaEvent) window.wpaEvent(label); }
  function close() { dialog.close(); dialog.remove(); style.remove(); if (previous && previous.isConnected) previous.focus(); }
  dialog.querySelector(".wp-help-close").onclick = dialog.querySelector(".wp-help-later").onclick = function () { track("Walkthrough dismissed"); close(); };
  dialog.addEventListener("cancel", function (event) { event.preventDefault(); track("Walkthrough dismissed"); close(); });
  dialog.querySelector("form").onsubmit = async function (event) {
    event.preventDefault();
    var form = event.target, contact = form.elements.contact.value.trim(), status = dialog.querySelector("#wp-help-status"), button = form.querySelector("button");
    var valid = contact.includes("@") ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) : /^[+\d() .-]+$/.test(contact) && contact.replace(/\D/g, "").length >= 7 && contact.replace(/\D/g, "").length <= 15;
    if (!valid) { status.textContent = "Please enter a valid email or phone number, including your country code."; form.elements.contact.focus(); return; }
    if (button.disabled) return;
    button.disabled = true; status.textContent = "Sending your request…";
    try {
      var response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callback: true, contact: contact, consent: form.elements.consent.checked, website: form.elements.website.value, page: study ? "Student Pool walkthrough" : "WorkerPool tools walkthrough", where: location.pathname + (context.section ? " · " + context.section : ""), visitId: context.visit, visitorId: context.visitor, source: "workerpool", sourceUrl: location.origin + location.pathname }) });
      var result = await response.json();
      if (!response.ok || !result.ok) throw Error(result.error || "Your request could not be sent. Please try again.");
      try { localStorage.setItem(savedKey, String(Date.now())); } catch (e) {}
      track("Walkthrough requested");
      form.hidden = true;
      dialog.querySelector("#wp-walkthrough-copy").textContent = "Thank you! Your request has been sent to the WorkerPool team. We’ll contact you using the details you provided.";
      dialog.querySelector(".wp-help-later").textContent = "Continue exploring";
      dialog.querySelector(".wp-help-later").focus();
    } catch (error) { status.textContent = error.message || "Unable to connect. Please try again."; button.disabled = false; }
  };
  if (typeof dialog.showModal !== "function") { dialog.remove(); style.remove(); return; }
  dialog.showModal(); track("Walkthrough shown");
})();
