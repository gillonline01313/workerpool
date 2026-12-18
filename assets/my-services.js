/* My services panel: every WorkerPool service the signed-in client uses, from /api/account/services.
   WPMyServices.mount(el, {compact}) fills el. Used on /account/ and the questionnaire's finish screen (/apply/).
   Styles use the page's own CSS variables (--accent, --line, --field, --muted…) with fallbacks. */
(function () {
  if (window.WPMyServices) return;
  var css = '.wpms{display:flex;flex-direction:column;gap:14px}' +
    '.wpms h3{font-family:var(--display,inherit);font-size:1.1rem;margin:0}' +
    '.wpms .wpms-sub{margin:-8px 0 0;color:var(--muted,#5d6b6d);font-size:.88rem}' +
    '.wpms-grp{border:1px solid var(--line,#d5dedc);border-radius:12px;overflow:hidden;background:var(--surface,#fff)}' +
    '.wpms-gh{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:12px 14px;background:var(--field,#f7faf9);border-bottom:1px solid var(--line,#d5dedc)}' +
    '.wpms-gh b{font-weight:650}.wpms-gh small{color:var(--muted,#5d6b6d);font-size:.8rem}' +
    '.wpms-gh a{font-size:.82rem;color:var(--accent,#3f7a72);white-space:nowrap}' +
    '.wpms-it{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border-top:1px solid var(--line,#d5dedc);color:inherit;text-decoration:none}' +
    '.wpms-it:first-of-type{border-top:0}.wpms-it:hover{background:var(--accent-soft,#e0ece9)}' +
    '.wpms-it div{display:flex;flex-direction:column;min-width:0}.wpms-it b{font-weight:600;overflow-wrap:anywhere}' +
    '.wpms-it small{color:var(--muted,#5d6b6d);font-size:.82rem}' +
    '.wpms-it span.go{flex:none;font-size:.85rem;font-weight:600;color:var(--accent,#3f7a72)}' +
    '.wpms-st{display:inline-block;font-size:.75rem;font-weight:600;padding:1px 8px;border-radius:99px;background:var(--accent-soft,#e0ece9);color:var(--accent,#3f7a72);margin-top:3px;width:max-content;max-width:100%}' +
    '.wpms-ver{background:var(--warn-soft,#f6ecdd);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:10px;font-size:.92rem}' +
    '.wpms-ver .row{display:flex;gap:8px;flex-wrap:wrap}.wpms-ver input{font:inherit;padding:10px 12px;border:1px solid var(--line,#d5dedc);border-radius:9px;width:9em;letter-spacing:.2em;background:var(--surface,#fff);color:inherit}' +
    '.wpms-btn{font:inherit;font-weight:600;padding:10px 16px;border-radius:9px;cursor:pointer;border:1px solid var(--accent,#3f7a72);background:var(--accent,#3f7a72);color:var(--accent-fg,#fff)}' +
    '.wpms-btn.ghost{background:transparent;color:var(--accent,#3f7a72)}.wpms-btn:disabled{opacity:.5}' +
    '.wpms-err{color:var(--warn,#9a6a2e);font-size:.85rem}' +
    '.wpms-more{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px}' +
    '.wpms-more a{border:1px dashed var(--line,#d5dedc);border-radius:10px;padding:10px 12px;color:inherit;text-decoration:none;font-size:.88rem}' +
    '.wpms-more a b{display:block;color:var(--accent,#3f7a72)}';
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var day = function (d) { if (!d) return ""; var x = new Date(d.length === 10 ? d + "T12:00:00" : d); return isNaN(x) ? "" : x.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }); };
  // Services a client can start, shown under their list (only the ones they don't use yet)
  var MORE = [
    ["profile", "/apply/", "Candidate profile", "Consultant call and Employer Match"],
    ["intake", "/intake/", "Intake forms", "Fill in your immigration forms"],
    ["payroll-employer", "/tools/payroll/", "Payroll (Alberta)", "Pay stubs, remittance and PD7A"],
    ["noc", "/tools/noc-scanner/", "NOC Scanner", "Which PR programs take your job"],
    ["student", "/student-pool/", "Student Pool", "Study in Canada"],
    ["jobs", "/job-network/", "Post a job", "One ad on four job boards"]
  ];

  async function call(url, body) {
    var r = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    var j = {}; try { j = await r.json(); } catch (e) {}
    return { ok: r.ok && j.ok !== false, status: r.status, j: j };
  }

  function mount(el, opt) {
    opt = opt || {};
    el.innerHTML = '<div class="wpms"><p class="wpms-sub" style="margin:0">Loading your services…</p></div>';
    load(el, opt);
  }
  async function load(el, opt) {
    var r = await call("/api/account/services");
    if (r.status === 401) { el.innerHTML = ""; if (opt.onSignedOut) opt.onSignedOut(); return; }
    if (!r.ok) { el.innerHTML = '<div class="wpms"><p class="wpms-err">' + esc(r.j.error || "We couldn't load your services. Refresh to try again.") + "</p></div>"; return; }
    var d = r.j, list = d.services || [], used = {};
    list.forEach(function (g) { used[g.key] = 1; });
    var h = '<div class="wpms">';
    if (!opt.noHeading) h += "<h3>My services</h3><p class=\"wpms-sub\">Everything you use on WorkerPool with " + esc(d.user.email) + ". Tap any item to open it.</p>";
    list.forEach(function (g) {
      h += '<section class="wpms-grp"><div class="wpms-gh"><div><b>' + esc(g.title) + "</b><br><small>" + esc(g.about) + "</small></div>" +
        (g.home ? '<a href="' + esc(g.home) + '">Open</a>' : "") + "</div>";
      g.items.forEach(function (it) {
        h += '<a class="wpms-it" href="' + esc(it.href) + '"><div><b>' + esc(it.name) + "</b>" +
          (it.sub || it.when ? "<small>" + esc([it.sub, it.when ? "Updated " + day(it.when) : ""].filter(Boolean).join(" · ")) + "</small>" : "") +
          (it.status ? '<span class="wpms-st">' + esc(it.status) + "</span>" : "") +
          '</div><span class="go">' + esc(it.action || "Open") + " →</span></a>";
      });
      h += "</section>";
    });
    if (!d.verified) {
      h += '<div class="wpms-ver" id="wpmsVer"><div><b>See everything linked to ' + esc(d.user.email) + "</b><br>File status, temporary forms, final reviews, chats, invoices, pay stubs and more show here once you confirm this email is yours. We'll email you a 6-digit code.</div>" +
        '<div class="row"><button class="wpms-btn" type="button" id="wpmsSend">Email me a code</button></div>' +
        '<div class="row" id="wpmsCodeRow" hidden><input id="wpmsCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" aria-label="6-digit code"><button class="wpms-btn" type="button" id="wpmsOk">Confirm</button><button class="wpms-btn ghost" type="button" id="wpmsAgain">Send again</button></div>' +
        '<div class="wpms-err" id="wpmsErr"></div></div>';
    } else if (!list.length) {
      h += '<p class="wpms-sub" style="margin:0">You aren\'t using any WorkerPool services with this email yet.</p>';
    }
    var more = MORE.filter(function (m) { return !used[m[0]]; });
    if (more.length && !opt.noMore) {
      h += '<div><b style="font-size:.9rem">More from WorkerPool</b><div class="wpms-more" style="margin-top:8px">' +
        more.map(function (m) { return '<a href="' + m[1] + '"><b>' + esc(m[2]) + "</b>" + esc(m[3]) + "</a>"; }).join("") + "</div></div>";
    }
    h += "</div>";
    el.innerHTML = h;
    if (!d.verified) wireVerify(el, opt);
  }
  function wireVerify(el, opt) {
    var $ = function (id) { return el.querySelector("#" + id); };
    var err = function (m) { $("wpmsErr").textContent = m || ""; };
    var send = async function (btn) {
      btn.disabled = true; err("");
      var r = await call("/api/account/code", {});
      btn.disabled = false;
      if (r.ok && r.j.verified) return load(el, opt);
      if (!r.ok) return err(r.j.error || "We couldn't send the code.");
      $("wpmsCodeRow").hidden = false; $("wpmsSend").hidden = true; err("Code sent. Check your inbox (and spam folder).");
      $("wpmsCode").focus();
    };
    $("wpmsSend").onclick = function () { send(this); };
    $("wpmsAgain").onclick = function () { send(this); };
    $("wpmsOk").onclick = async function () {
      var code = $("wpmsCode").value.replace(/\D/g, "");
      if (code.length !== 6) return err("Enter the 6-digit code from the email.");
      this.disabled = true;
      var r = await call("/api/account/verify", { code: code });
      this.disabled = false;
      if (!r.ok) return err(r.j.error || "That didn't work. Try again.");
      load(el, opt);
    };
    $("wpmsCode").onkeydown = function (e) { if (e.key === "Enter") $("wpmsOk").click(); };
  }
  window.WPMyServices = { mount: mount };
})();
