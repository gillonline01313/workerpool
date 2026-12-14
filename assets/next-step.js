/* "Next step" box shown under a free tool's result, so people who just learned something about their job can go on to a paid scan.
   Used by the Median Wage Checker (tools/wages), the NOC Requirements Checker (tools/noc) and the questionnaire's finish screen (apply).
   wpNextStep({ from, noc, title, geo, heading, text }) returns HTML. Prices are the live ones (admin can change them); the defaults show if that call fails.
   Clicks are counted in admin → Analytics as "Next step (<from>): …". */
(function () {
  if (window.wpNextStep) return;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var css = ".wpns{margin-top:18px;border:1px solid var(--line,#d7e0de);border-radius:18px;padding:18px 20px;background:var(--accent-soft,#e6f2f0);display:flex;flex-direction:column;gap:10px;text-align:left}"
    + ".wpns h3{margin:0;font-size:1.08rem;line-height:1.3;color:var(--fg,#1b2628)}.wpns p{margin:0;color:var(--fg,#1b2628);font-size:.94rem;line-height:1.5}"
    + ".wpns .wpns-a{display:flex;flex-wrap:wrap;gap:10px;margin-top:4px}"
    + ".wpns a.wpns-b{display:inline-flex;align-items:center;justify-content:center;gap:6px;font:inherit;font-weight:650;font-size:.95rem;padding:11px 20px;border-radius:999px;text-decoration:none;border:1px solid var(--accent,#3f7a72);background:var(--accent,#3f7a72);color:var(--accent-fg,#fff)}"
    + ".wpns a.wpns-b.sec{background:transparent;color:var(--accent-deep,var(--accent,#3f7a72))}"
    + ".wpns small{color:var(--muted,#5a696b);font-size:.82rem}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var price = { noc: "$4.99", scan: "$9.99" }, loaded = false;
  function fill() { document.querySelectorAll("[data-wpns-p]").forEach(function (el) { el.textContent = price[el.getAttribute("data-wpns-p")] || el.textContent; }); }
  function load() {
    if (loaded) return; loaded = true;
    fetch("/api/noc-pay/price").then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok && j.label) { price.noc = j.label; fill(); } }).catch(function () {});
    fetch("/api/scanner/price").then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok && j.label) { price.scan = j.label; fill(); } }).catch(function () {});
  }

  window.wpNextStep = function (o) {
    o = o || {}; load();
    var from = o.from || "page", job = o.noc || o.title || "";
    var q = job ? "?noc=" + encodeURIComponent(job) + (o.geo ? "&geo=" + encodeURIComponent(o.geo) : "") : "";
    var label = o.noc ? "NOC " + o.noc : o.title ? "your job" : "your job";
    var heading = o.heading || (job ? "Next: can " + (o.noc ? "this job" : "your job") + " get you PR?" : "Next: find out which PR programs take your job");
    var text = o.text || ("The NOC Scanner checks every Express Entry category, provincial nominee program, RCIP and FCIP community for " + label
      + (o.geo ? " in " + o.geo : "") + ", with the latest cut-off and draw date from official pages.");
    setTimeout(fill, 0);
    return '<div class="wpns" role="complementary" aria-label="Next step">'
      + "<h3>" + esc(heading) + "</h3><p>" + esc(text) + "</p>"
      + '<div class="wpns-a"><a class="wpns-b" href="/tools/noc-scanner/' + esc(q) + '" data-track="Next step (' + esc(from) + '): NOC Scanner">Scan ' + esc(o.noc ? "NOC " + o.noc : "my job") + ' · <span data-wpns-p="noc">' + esc(price.noc) + "</span></a>"
      + '<a class="wpns-b sec" href="/tools/profile-scanner/" data-track="Next step (' + esc(from) + '): Profile Scanner">Full Profile Scanner · <span data-wpns-p="scan">' + esc(price.scan) + "</span></a></div>"
      + "<small>One-time payment, not a subscription. You see the price before you pay.</small></div>";
  };
})();
