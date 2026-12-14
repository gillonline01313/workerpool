/* NOC Scanner: one NOC (and optionally a place) → every program that takes it, the latest cut-off, the Job Bank outlook
   for the region and recent news. Every scan checks the sources live before answering:
     /api/noc-draws    re-reads the official draw pages that matter for this scan (Express Entry, the province, its communities)
     /api/noc-outlook  reads Job Bank's outlook report for the occupation right now (falls back to ESDC open data)
     /api/noc-news     searches news from the last 6 months for each region shown
   Program rules live in programs.js. */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const W = window.WP_NOCSCAN, PLACES = window.WP_PLACES || {};
  const D = "/tools/wages/data/";
  let IDX = [], META = null, TITLES = null, titlesLoading = null, filter = "all", olMin = 0, showNo = false, last = null;
  // ---------- paying for a scan ----------
  // Admin: the dashboard opens this page with #ak=<admin key> (kept in this tab only). Paid scans keep a token per NOC (24 hours).
  let ADMIN = ""; try { const m = location.hash.match(/#ak=([^&]+)/); if (m) { sessionStorage.setItem("wp_noc_admin", decodeURIComponent(m[1])); history.replaceState(null, "", location.pathname + location.search); } ADMIN = sessionStorage.getItem("wp_noc_admin") || ""; } catch (e) {}
  let PRICE = null;
  const priceP = fetch("/api/noc-pay/price").then((r) => r.json()).then((j) => (PRICE = j)).catch(() => (PRICE = { cents: 499, label: "$4.99", free: false, hours: 24 }));
  const tokKey = (noc) => "wp_noc_pass_" + noc;
  const getTok = (noc) => { try { const t = localStorage.getItem(tokKey(noc)) || ""; const ts = +(t.split(".")[2] || 0); return ts && Date.now() / 1000 - ts < 24 * 3600 ? t : ""; } catch (e) { return ""; } };
  const setTok = (noc, t) => { try { localStorage.setItem(tokKey(noc), t); } catch (e) {} };
  const hdrs = (noc) => ({ ...(ADMIN ? { "x-admin-key": ADMIN } : {}), ...(getTok(noc) ? { "x-noc-pass": getTok(noc) } : {}) });
  priceP.then(() => { const el = $("priceLine"); if (!el || !PRICE) return; el.hidden = false; el.querySelector("span").textContent = PRICE.free ? "Free for now · every source checked live" : `${PRICE.label} per scan · every source checked live · rescan the same NOC free for ${PRICE.hours || 24} hours`; });
  let VID = ""; try { VID = localStorage.getItem("wp_noc_vid") || Math.random().toString(36).slice(2, 12); localStorage.setItem("wp_noc_vid", VID); } catch (e) {}

  const PROVS = [["NL", "Newfoundland and Labrador", "ER10"], ["PE", "Prince Edward Island", "ER1110"], ["NS", "Nova Scotia", "ER12"], ["NB", "New Brunswick", "ER13"], ["QC", "Quebec", "ER24"],
    ["ON", "Ontario", "ER35"], ["MB", "Manitoba", "ER46"], ["SK", "Saskatchewan", "ER47"], ["AB", "Alberta", "ER48"], ["BC", "British Columbia", "ER59"], ["YT", "Yukon", "ER6010"],
    ["NT", "Northwest Territories", "ER6110"], ["NU", "Nunavut", "ER6210"]];
  const PROV_ALIAS = { "pei": "PE", "nfld": "NL", "newfoundland": "NL", "labrador": "NL", "québec": "QC", "nwt": "NT", "bc": "BC", "b.c.": "BC", "ab": "AB", "on": "ON", "sk": "SK", "mb": "MB", "ns": "NS", "nb": "NB", "qc": "QC", "pe": "PE", "nl": "NL", "yt": "YT", "nt": "NT", "nu": "NU" };
  // Everyday words people use for an occupation, so the news search finds articles (the NOC title is often not how news describes it)
  const ALIAS = { "33102": ["personal support worker", "PSW", "health care aide", "care aide"], "44101": ["caregiver", "home support worker"], "31301": ["registered nurse", "nurses"],
    "32101": ["licensed practical nurse", "LPN"], "63200": ["cooks", "chef"], "62020": ["food service supervisor"], "73300": ["truck driver"], "72410": ["automotive technician", "mechanic"],
    "42202": ["early childhood educator", "ECE"], "72310": ["carpenter"], "72200": ["electrician"], "72106": ["welder"], "65201": ["food counter attendant"], "21232": ["software developer"],
    "11100": ["accountant"], "64100": ["retail salesperson"], "62010": ["retail supervisor"], "72400": ["heavy duty mechanic"], "75110": ["construction labourer"], "31102": ["family doctor", "physician"],
    "42201": ["social worker", "community service worker"], "41220": ["teacher"], "72300": ["plumber"], "72401": ["heavy equipment mechanic"], "94141": ["meat cutter", "butcher"], "65310": ["cleaner", "janitor"] };

  const fmt = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-CA", { weekday: "short", year: "numeric", month: "short", day: "numeric" });
  const ago = (s) => { const n = Math.round((Date.now() - new Date(s + "T12:00:00")) / 864e5); return n <= 0 ? "today" : n === 1 ? "yesterday" : n < 60 ? n + " days ago" : Math.round(n / 30.4) + " months ago"; };
  const timeAgo = (iso) => { if (!iso) return "never"; const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 2 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago"; };
  const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[–—]/g, "-").replace(/[^a-z0-9 .'-]+/g, " ").replace(/\s+/g, " ").trim();

  // ---------- data ----------
  Promise.all([fetch(D + "index.json").then((r) => r.json()), fetch(D + "meta.json").then((r) => r.json())]).then(([idx, meta]) => {
    IDX = idx.map(([c, t, , id]) => ({ c, t, id, l: t.toLowerCase() })); META = meta;
    const opts = [...PROVS.map((p) => p[1]), ...Object.entries(meta.regions).filter(([c]) => c.length > 4).map(([, r]) => r.n + " region, " + r.p),
      ...W.programs.filter((p) => p.community).map((p) => p.community)];
    $("geoList").innerHTML = [...new Set(opts)].map((o) => `<option value="${esc(o)}">`).join("");
    const q = new URLSearchParams(location.search);
    if (q.get("noc")) { $("noc").value = q.get("noc"); $("geo").value = q.get("geo") || ""; }
    if (q.get("paid")) {
      $("res").innerHTML = `<div class="sum"><h2>Confirming your payment…</h2></div>`;
      fetch("/api/noc-pay/claim?session_id=" + encodeURIComponent(q.get("paid"))).then((r) => r.json()).then((j) => {
        history.replaceState(null, "", `?noc=${q.get("noc") || ""}${q.get("geo") ? "&geo=" + encodeURIComponent(q.get("geo")) : ""}`);
        if (j.ok) { setTok(j.noc, j.token); if (j.upgrade) { try { localStorage.setItem("wp_noc_upgrade", JSON.stringify(j.upgrade)); } catch (e) {} } scan(); } else $("res").innerHTML = `<div class="empty">${esc(j.error || "We couldn't confirm the payment.")}</div>`;
      }).catch(() => { $("res").innerHTML = `<div class="empty">We couldn't confirm the payment. Refresh this page to try again.</div>`; });
    } else if (q.get("noc")) scan();
  });
  const loadTitles = () => titlesLoading || (titlesLoading = fetch(D + "titles.json").then((r) => r.json()).then((t) => (TITLES = t.map(([title, c]) => ({ t: title, l: title.toLowerCase(), c })))));

  // ---------- NOC autocomplete ----------
  let sel = -1, opts = [];
  $("noc").addEventListener("input", () => {
    const v = $("noc").value.trim().toLowerCase(); sel = -1;
    if (!v) return hideSug();
    if (/^\d+$/.test(v)) opts = IDX.filter((x) => x.c.startsWith(v)).slice(0, 8).map((x) => ({ c: x.c, a: x.t }));
    else {
      opts = IDX.filter((x) => x.l.includes(v)).slice(0, 5).map((x) => ({ c: x.c, a: x.t }));
      if (v.length >= 3) { if (TITLES) opts.push(...TITLES.filter((x) => x.l.includes(v)).slice(0, 8 - opts.length).map((x) => ({ c: x.c, a: x.t, b: (IDX.find((i) => i.c === x.c) || {}).t }))); else loadTitles().then(() => $("noc").dispatchEvent(new Event("input"))); }
    }
    if (!opts.length) return hideSug();
    $("sug").innerHTML = opts.map((o, i) => `<button type="button" data-i="${i}"><code>${o.c}</code><span>${esc(o.a)}${o.b ? `<small>${esc(o.b)}</small>` : ""}</span></button>`).join("");
    $("sug").hidden = false;
  });
  $("noc").addEventListener("keydown", (e) => {
    if ($("sug").hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length; [...$("sug").children].forEach((b, i) => b.setAttribute("aria-selected", i === sel)); }
    if (e.key === "Enter" && sel >= 0) { e.preventDefault(); pick(sel); }
    if (e.key === "Escape") hideSug();
  });
  $("sug").addEventListener("mousedown", (e) => { const b = e.target.closest("button"); if (b) { e.preventDefault(); pick(+b.dataset.i); } });
  $("noc").addEventListener("blur", () => setTimeout(hideSug, 150));
  function pick(i) { $("noc").value = opts[i].c; hideSug(); }
  function hideSug() { $("sug").hidden = true; }
  document.querySelectorAll("[data-try]").forEach((b) => b.onclick = () => { const [n, g] = b.dataset.try.split("|"); $("noc").value = n; $("geo").value = g; scan(); });
  $("frm").addEventListener("submit", (e) => { e.preventDefault(); hideSug(); scan(); });

  // ---------- place → province / economic region ----------
  function resolveGeo(raw) {
    const v = norm(raw).replace(/,? (region|canada)$/, "").replace(/ region,? [a-z]{2}$/, "");
    if (!v) return null;
    const pv = PROVS.find(([c, n]) => norm(n) === v || c.toLowerCase() === v) || (PROV_ALIAS[v] && PROVS.find(([c]) => c === PROV_ALIAS[v]));
    if (pv) return { prov: pv[0], er: pv[2], label: pv[1], kind: "province" };
    const com = W.programs.find((p) => p.community && (norm(p.community) === v || p.towns.includes(v)));
    if (com) return { prov: com.prov, er: com.er, label: titleCase(raw), kind: "community" };
    const reg = Object.entries(META.regions).find(([c, r]) => c.length > 4 && norm(r.n) === v);
    if (reg) return { prov: reg[1].p, er: reg[0], label: reg[1].n + " region", kind: "region" };
    for (const [er, towns] of Object.entries(PLACES)) {
      const t = towns.find((x) => norm(x) === v);
      if (t) return { prov: META.regions[er].p, er, label: t, kind: "town", region: META.regions[er].n };
    }
    const part = Object.entries(PLACES).find(([, towns]) => towns.some((x) => norm(x).startsWith(v) && v.length >= 4));
    if (part) { const t = part[1].find((x) => norm(x).startsWith(v)); return { prov: META.regions[part[0]].p, er: part[0], label: t, kind: "town", region: META.regions[part[0]].n }; }
    return { unknown: raw };
  }
  const titleCase = (s) => s.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  const provErOf = (p) => (PROVS.find((x) => x[0] === p) || [])[2];

  // ---------- scan ----------
  async function scan() {
    const nocIn = $("noc").value.trim();
    let noc = (nocIn.match(/\b\d{5}\b/) || [])[0];
    if (!noc && nocIn) { const hit = IDX.find((x) => x.l.includes(nocIn.toLowerCase())); noc = hit && hit.c; }
    const info = IDX.find((x) => x.c === noc);
    if (!info) { $("res").innerHTML = `<div class="empty">Enter a 5-digit NOC 2021 code, or pick a job title from the list.</div>`; return; }
    const geo = resolveGeo($("geo").value);
    if (geo && geo.unknown) { $("res").innerHTML = `<div class="empty">We couldn't find “${esc(geo.unknown)}”. Try a province (Alberta), an economic region (Kootenay) or a town (Timmins). Or leave it empty for all of Canada.</div>`; return; }
    history.replaceState(null, "", `?noc=${noc}${geo ? "&geo=" + encodeURIComponent($("geo").value.trim()) : ""}`);

    // programs that take this NOC, limited to the place when one is given
    const inGeo = (p) => !geo || p.level === "fed" && (p.id !== "aip" || ["NS", "NB", "PE", "NL"].includes(geo.prov))
      || p.level === "pnp" && p.prov === geo.prov
      || p.level === "rcip" && p.prov === geo.prov && (geo.kind === "province" || p.er === geo.er || norm(p.community) === norm(geo.label) || p.towns.includes(norm(geo.label)));
    const rows = W.programs.filter(inGeo).map((p) => { const r = p.test(noc); return r && { p, st: r[0], why: r[1] }; }).filter(Boolean);

    // regions to search news for: the place typed, or each community / province that takes the NOC
    const newsRegions = [];
    if (geo) newsRegions.push(geo.kind === "town" ? geo.label : geo.kind === "region" ? geo.label.replace(/ region$/, "") : geo.label);
    else {
      rows.filter((r) => r.p.level === "rcip" && r.st === "ok").forEach((r) => newsRegions.push(r.p.community.replace(/ \(.*\)$/, "")));
      rows.filter((r) => r.p.level === "pnp" && r.st === "ok").forEach((r) => newsRegions.push(PROVS.find((x) => x[0] === r.p.prov)[1]));
    }
    const regions = [...new Set(newsRegions)].slice(0, 5);
    const occ = [...(ALIAS[noc] || []).slice(0, 3), info.t.split(/,| and /)[0].trim()];

    await priceP;
    if (!(PRICE && PRICE.free) && !ADMIN && !getTok(noc)) return paywall(noc, info, geo, rows);
    // live checks, shown as they finish
    const steps = [
      ["draws", geo ? `Official draw pages for Express Entry and ${geo.prov === "QC" ? "Québec" : (PROVS.find((x) => x[0] === geo.prov) || [])[1]}` : "Official Express Entry draws (IRCC)"],
      ["outlook", "Job Bank outlook for NOC " + noc],
      ...regions.map((r, i) => ["news" + i, "News from the last 6 months: " + r]),
    ];
    $("res").innerHTML = `<div class="sum"><h2>Checking sources for <code>${noc}</code>…</h2><ul class="chk" id="chk" style="list-style:none;padding:0;margin:12px 0 0;font-size:.9rem">${steps.map(([k, l]) => `<li data-k="${k}">⏳ ${esc(l)}</li>`).join("")}</ul></div>`;
    const done = (k, ok, note) => { const li = document.querySelector(`#chk [data-k="${k}"]`); if (li) li.innerHTML = (ok ? "✅ " : "⚠️ ") + li.innerHTML.slice(2) + (note ? ` <small style="color:var(--muted)">· ${esc(note)}</small>` : ""); };
    const er = geo ? geo.er : "";
    const [dr, ol, ...news] = await Promise.all([
      fetch(`/api/noc-draws?noc=${noc}&prov=${geo ? geo.prov : ""}&er=${er}`, { headers: hdrs(noc) }).then(paidOr).then((r) => r.json()).then((j) => { done("draws", true, j.reread && j.reread.length ? `re-read ${j.reread.length} page${j.reread.length > 1 ? "s" : ""} just now` : "read in the last 30 min"); return j; }).catch(() => { done("draws", false, "couldn't check"); return null; }),
      fetch(`/api/noc-outlook?noc=${noc}&id=${info.id || ""}&er=${er}`, { headers: hdrs(noc) }).then(paidOr).then((r) => r.json()).then((j) => { done("outlook", j.ok, j.live ? "read live from Job Bank" : j.fallback ? "Job Bank didn't answer; used ESDC open data" : "no outlook found"); return j; }).catch(() => { done("outlook", false, "couldn't check"); return null; }),
      ...regions.map((r, i) => fetch(`/api/noc-news?noc=${noc}&occ=${encodeURIComponent(occ.join("|"))}&place=${encodeURIComponent(r)}`, { headers: hdrs(noc) }).then(paidOr).then((x) => x.json()).then((j) => { done("news" + i, j.ok, j.ok ? (j.items.length ? j.items.length + " found" : "none found") : "search didn't answer"); return { region: r, ...j }; }).catch(() => { done("news" + i, false, "couldn't search"); return { region: r, ok: false, items: [] }; })),
    ]);
    if (expired) { try { localStorage.removeItem(tokKey(noc)); } catch (e) {} expired = false; return paywall(noc, info, geo, rows); }
    last = { noc, info, geo, rows, dr, ol, news, at: new Date() };
    render();
  }

  let expired = false;
  function paidOr(r) { if (r.status === 402) { expired = true; throw new Error("pay"); } return r; }
  function paywall(noc, info, geo, rows) {
    const ok = rows.filter((r) => r.st === "ok").length, maybe = rows.filter((r) => r.st === "maybe").length;
    const fed = rows.filter((r) => r.st === "ok" && r.p.level === "fed").length, com = rows.filter((r) => r.st === "ok" && r.p.level === "rcip").length;
    $("res").innerHTML = `<div class="sum"><h2><code>${noc}</code> · ${esc(info.t)}</h2>
      <p class="m">TEER ${W.teer(noc)}${geo ? " · " + esc(geo.label) + ", " + esc(geo.prov) : " · all of Canada"}</p>
      ${window.wpNoc26 ? wpNoc26(noc) : ""}
      <div class="kpis"><div class="kpi"><b>${ok}</b><span>programs take this NOC</span></div><div class="kpi"><b>${maybe}</b><span>more with conditions</span></div>
      <div class="kpi"><b>${fed}</b><span>federal programs</span></div><div class="kpi"><b>${com}</b><span>RCIP / FCIP communities</span></div></div>
      <div style="margin-top:16px;padding:16px;border-radius:14px;background:var(--accent-soft)">
        <b style="font-size:1.05rem">Unlock the full scan for ${esc(PRICE.label)}</b>
        <p style="margin-top:6px;font-size:.92rem">Every program with its latest cut-off and date, the live Job Bank outlook${geo ? " for " + esc(geo.label) : " for each region"}, and news from the last 6 months. All sources are checked live when you scan. You can rescan NOC ${noc} with any place for ${PRICE.hours || 24} hours at no extra cost.</p>
        <button class="btn" type="button" id="payBtn" style="margin-top:12px">Pay ${esc(PRICE.label)} and scan</button>
        <p class="m" id="payErr" style="margin-top:8px"></p>
        <p class="m" style="font-size:.78rem;margin-top:6px">Secure payment by Stripe. One-time charge in CAD, no subscription.</p></div></div>`;
    $("payBtn").onclick = async () => {
      $("payBtn").disabled = true; $("payErr").textContent = "Opening secure checkout…";
      try {
        const j = await (await fetch("/api/noc-pay/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ noc, geo: $("geo").value.trim(), vid: VID }) })).json();
        if (j.free) { PRICE = { ...PRICE, free: true }; return scan(); }
        if (j.ok && j.url) location.href = j.url; else throw new Error(j.error || "Checkout didn't open.");
      } catch (e) { $("payErr").textContent = e.message; $("payBtn").disabled = false; }
    };
  }

  // ---------- after the scan: upgrade credit toward the Profile Scanner, and a licensed consultant ----------
  function upgradeInfo() {
    try { const u = JSON.parse(localStorage.getItem("wp_noc_upgrade") || "null"); return u && u.code && (!u.expires || u.expires > new Date().toISOString()) ? u : null; } catch (e) { return null; }
  }
  function nextSteps(noc) {
    const u = upgradeInfo();
    const scan = u ? `<div class="pc" style="border-color:var(--accent)"><div class="t"><div><h3>Next: your own score, from your documents</h3>
        <div class="why">Programs that take NOC ${noc} still rank people by score. The Profile Scanner reads your passport, language test, ECA and reference letters and gives your Express Entry CRS, BC PNP and Alberta AAIP scores, with the changes worth the most points.</div></div>
        <span class="pill ok">${esc(u.credit)} credit</span></div>
        <p style="margin:10px 0 0;font-size:.95rem">Your NOC scan payment counts toward it: <s>${esc(u.was)}</s> <b>${esc(u.label)}</b> until ${fmt(u.expires.slice(0, 10))}.</p>
        <div class="links" style="margin-top:10px"><a class="btn" href="/tools/profile-scanner/?offer=${encodeURIComponent(u.code)}" data-track="NOC result: upgrade to Profile Scanner">Scan my documents for ${esc(u.label)} →</a> <a href="/tools/profile-scanner/?demo=1">See a sample result first</a></div></div>`
      : `<div class="pc"><div class="t"><div><h3>Next: your own score, from your documents</h3>
        <div class="why">The Profile Scanner reads your passport, language test, ECA and reference letters and estimates your Express Entry CRS, BC PNP and Alberta AAIP scores against these cut-offs.</div></div></div>
        <div class="links" style="margin-top:10px"><a class="btn" href="/tools/profile-scanner/" data-track="NOC result: Profile Scanner">Open the Profile Scanner →</a> <a href="/tools/profile-scanner/?demo=1">See a sample result free</a></div></div>`;
    return scan + `<div class="pc"><div class="t"><div><h3>Want advice on your case?</h3>
      <div class="why">WorkerPool doesn't give immigration advice. Create a free profile and ask for a call: with your consent, we pass it to a licensed consultant (CICC) or lawyer, who advises you directly.</div></div></div>
      <div class="links" style="margin-top:10px"><a class="btn ghost" href="/apply/" data-track="NOC result: consultant call">Ask for a consultant call</a></div></div>`;
  }

  // ---------- render ----------
  function latestDraw(p, draws) {
    if (!p.draw || !draws) return null;
    const progOk = (d) => p.draw.program instanceof RegExp ? p.draw.program.test(d.program) : d.program === p.draw.program;
    return draws.filter((d) => progOk(d) && p.draw.rx.test(d.stream)).sort((a, b) => b.date.localeCompare(a.date))[0] || null;
  }
  function outlookFor(p, geo, ol) {
    if (!ol || !ol.regions) return null;
    let code = p.level === "rcip" ? p.er : p.level === "pnp" ? (geo && geo.prov === p.prov && geo.er ? geo.er : provErOf(p.prov)) : geo ? geo.er : null;
    if (!code) return null;
    const o = ol.regions[code] || (p.level !== "fed" ? ol.regions[provErOf(p.prov)] : null);
    return o ? { code, ...o, regionName: (META.regions[code] || {}).n || o.place } : null;
  }
  const starStr = (n) => n ? "★".repeat(n) + "☆".repeat(5 - n) : "";
  function lmoHtml(o, ol) {
    if (!o) return "";
    return `<div class="lmo"><b class="h">Job Bank outlook · ${esc(o.regionName)}${o.period ? " · " + esc(o.period) : ""}:</b> ${o.stars ? `<span class="stars">${starStr(o.stars)}</span> ` : ""}<b>${esc(o.outlook)}</b>${o.workers ? ` · about ${esc(o.workers)} people work in this occupation here` : ""}.
      ${o.trend ? `<div style="margin-top:4px">${esc(o.trend)}</div>` : ""}${o.factors ? `<details><summary>Why</summary>${esc(o.factors)}</details>` : ""}
      <div style="margin-top:4px"><a href="${esc(o.page || ol.link)}" target="_blank" rel="noopener">Open on Job Bank ↗</a></div></div>`;
  }
  function newsHtml(n) {
    if (!n) return "";
    if (!n.ok) return `<div class="news"><b>Recent news · ${esc(n.region)}</b><div><small>The news search didn't answer this time. <a href="${esc(n.search || "#")}" target="_blank" rel="noopener">Search it yourself ↗</a></small></div></div>`;
    return `<div class="news"><b>Recent news · ${esc(n.region)} (last 6 months)</b>${n.items.length ? n.items.map((a) => `<div style="margin-top:5px"><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}</a><br><small>${esc(a.source)} · ${fmt(a.date)}</small></div>`).join("") : `<div><small>No articles about hiring or shortages found here in the last 6 months. <a href="${esc(n.search)}" target="_blank" rel="noopener">Search more ↗</a></small></div>`}</div>`;
  }
  function card(r, ctx) {
    const { p, st, why } = r, pill = { ok: ["Eligible", "ok"], maybe: ["Conditions apply", "maybe"], no: ["Not eligible", "no"] }[st];
    const d = latestDraw(p, ctx.draws), src = ctx.sources && p.sourceId ? ctx.sources.find((s) => s.id === p.sourceId) : null;
    const o = st !== "no" ? outlookFor(p, ctx.geo, ctx.ol) : null;
    const nkey = p.level === "rcip" ? p.community.replace(/ \(.*\)$/, "") : p.level === "pnp" ? (PROVS.find((x) => x[0] === p.prov) || [])[1] : null;
    // each region's outlook and news appear once, on the first card for that region (in a place search, in the summary)
    const showO = o && !ctx.shown.has("o" + o.code); if (showO) ctx.shown.add("o" + o.code);
    const n = st !== "no" && !ctx.geo && nkey && !ctx.shown.has("n" + nkey) ? ctx.newsBy[nkey] : null; if (n) ctx.shown.add("n" + nkey);
    return `<div class="pc"><div class="t"><div><h3>${esc(p.name)}</h3><div class="why">${esc(why)}</div></div><span class="pill ${pill[1]}">${pill[0]}</span></div>
      ${d ? `<div class="cut"><div><small>Latest draw · ${esc(d.stream)}</small><b>${d.score != null ? esc((d.scoreLabel === "CRS" ? "CRS " : "") + d.score) : "—"}</b>${d.invites ? ` · ${esc(d.invites)} invited` : ""} · ${fmt(d.date)} <small style="display:inline">(${ago(d.date)})</small></div></div>` : ""}
      ${src && src.status && st !== "no" ? `<div class="st">ℹ️ ${esc(src.status)}${src.changed ? ` <small style="color:var(--muted)">· page changed ${timeAgo(src.changed)}</small>` : ""}</div>` : ""}
      ${showO ? lmoHtml(o, ctx.ol) : ""}${n ? newsHtml(n) : ""}
      <div class="links"><a href="${esc(p.src)}" target="_blank" rel="noopener">Official program page ↗</a>${d && d.source ? ` · <a href="${esc(d.source)}" target="_blank" rel="noopener">Draw source ↗</a>` : ""}</div></div>`;
  }
  function render() {
    const { noc, info, geo, rows, dr, ol, news, at } = last;
    const ctx = { geo, ol, draws: dr && dr.draws, sources: dr && dr.sources, newsBy: Object.fromEntries((news || []).map((n) => [n.region, n])), shown: new Set() };
    const ok = rows.filter((r) => r.st === "ok"), maybe = rows.filter((r) => r.st === "maybe"), no = rows.filter((r) => r.st === "no");
    const fedCrs = ok.filter((r) => r.p.level === "fed").map((r) => latestDraw(r.p, ctx.draws)).filter((d) => d && d.score != null).sort((a, b) => a.score - b.score)[0];
    const newestOf = (list) => list.map((r) => latestDraw(r.p, ctx.draws)).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date))[0];
    const newest = newestOf(ok) || newestOf(maybe);
    const here = geo && ol && ol.regions && (ol.regions[geo.er] || ol.regions[provErOf(geo.prov)]);
    const best = !geo && ol && ol.regions ? Object.values(ol.regions).filter((x) => x.stars).sort((a, b) => b.stars - a.stars) : [];
    const teer = W.teer(noc);
    const chk = [dr ? `Draw pages: ${dr.reread && dr.reread.length ? dr.reread.filter((x) => x.ok).length + " of " + dr.reread.length + " re-read just now" : "read within the last 30 min"}${dr.error ? " (" + dr.error + ")" : ""}` : "Draw pages: couldn't check",
      ol ? (ol.live ? "Job Bank: read live" : ol.fallback ? "Job Bank: didn't answer, used ESDC open data" : "Job Bank: no outlook found") : "Job Bank: couldn't check",
      news.length ? `News: ${news.filter((x) => x.ok).length} of ${news.length} searches answered` : ""].filter(Boolean);
    let h = `<div class="sum"><h2><code>${noc}</code> · ${esc(info.t)}</h2>
      <p class="m">TEER ${teer}${geo ? ` · showing ${esc(geo.label)}${geo.region ? " (" + esc(geo.region) + " region)" : ""}, ${esc(geo.prov)}` : " · all of Canada"} · checked ${at.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" })}</p>
      ${window.wpNoc26 ? wpNoc26(noc) : ""}
      <div class="kpis"><div class="kpi"><b>${ok.length}</b><span>programs take this NOC</span></div><div class="kpi"><b>${maybe.length}</b><span>more with conditions</span></div>
      <div class="kpi"><b>${fedCrs ? "CRS " + fedCrs.score : "—"}</b><span>${fedCrs ? "lowest recent federal cut-off (" + esc(fedCrs.stream.replace(/,? ?2026-Version \d|\(Version \d\)/, "")) + ", " + fmt(fedCrs.date).replace(/^\w+, /, "") + ")" : "no federal draw for this NOC's programs yet"}</span></div>
      <div class="kpi"><b>${here ? starStr(here.stars) || esc(here.outlook) : best.length ? starStr(best[0].stars) : "—"}</b><span>${here ? "Job Bank outlook here: " + esc(here.outlook) : best.length ? "best outlook: " + esc(best[0].place) : "outlook not available"}</span></div></div>
      ${newest ? `<p class="m" style="margin-top:10px">Most recent draw that fits: <b>${esc(newest.program)}</b>, ${fmt(newest.date)} (${ago(newest.date)}).</p>` : ""}
      <p class="m" style="margin-top:6px;font-size:.8rem">Checked live: ${chk.map(esc).join(" · ")}</p>
      ${geo && here ? lmoHtml({ code: ol.regions[geo.er] ? geo.er : provErOf(geo.prov), ...here, regionName: (META.regions[ol.regions[geo.er] ? geo.er : provErOf(geo.prov)] || {}).n || here.place }, ol) : ""}
      ${geo ? (news || []).map(newsHtml).join("") : ""}</div>`;
    if (geo && here) ctx.shown.add("o" + (ol.regions[geo.er] ? geo.er : provErOf(geo.prov)));
    h += `<div class="chips">${[["all", "All"], ["fed", "Federal"], ["pnp", "Provincial"], ["rcip", "RCIP / FCIP"], ["ok", "Eligible only"]].map(([k, l]) => `<button type="button" data-f="${k}" class="${filter === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
    // Job outlook filter: keep programs whose region's Job Bank outlook is at least this many stars.
    // Federal programs without a place use the best outlook anywhere in Canada (they aren't tied to one region).
    const OLF = [[0, "Any outlook"], [5, "Very good"], [4, "Good or better"], [3, "Moderate or better"], [2, "Limited or better"]];
    const bestStars = ol && ol.regions ? Math.max(0, ...Object.values(ol.regions).map((x) => x.stars || 0)) : 0;
    const starsOf = (r) => { if (r.p.level === "fed" && !geo) return bestStars; const o = outlookFor(r.p, geo, ol); return o && o.stars ? o.stars : 0; };
    const olOk = (r) => !olMin || starsOf(r) >= olMin;
    h += `<div class="chips" aria-label="Filter by Job Bank outlook"><span style="align-self:center;font-size:.84rem;color:var(--muted)">Job outlook:</span>${OLF.map(([k, l]) => `<button type="button" data-ol="${k}" class="${olMin === k ? "on" : ""}">${k ? starStr(k).replace(/☆+$/, "") + " " : ""}${l}</button>`).join("")}</div>`;
    if (olMin && ol && ol.regions) {
      const good = Object.entries(ol.regions).filter(([, x]) => (x.stars || 0) >= olMin).map(([c, x]) => ({ c, x, n: (META.regions[c] || {}).n || x.place })).sort((a, b) => b.x.stars - a.x.stars || String(a.n).localeCompare(String(b.n)));
      h += `<div class="lmo"><b class="h">Regions with a ${esc(OLF.find((x) => x[0] === olMin)[1].toLowerCase())} outlook for NOC ${noc}${geo ? " (all of Canada)" : ""}:</b> ${good.length ? good.map((g) => `${g.x.page ? `<a href="${esc(g.x.page)}" target="_blank" rel="noopener">${esc(g.n)}</a>` : esc(g.n)} <span class="stars">${starStr(g.x.stars)}</span>`).join(" · ") : "none right now."}</div>`;
    } else if (olMin) h += `<div class="lmo">Job Bank outlook isn't available for this NOC right now, so the outlook filter can't be applied.</div>`;
    const groups = [["fed", "Federal – Express Entry and pilots"], ["pnp", "Provincial nominee programs"], ["rcip", "RCIP and FCIP communities"]];
    let any = false, olHidden = 0;
    for (const [lvl, label] of groups) {
      if (!["all", "ok", lvl].includes(filter)) continue;
      const pre = rows.filter((r) => r.p.level === lvl && r.st !== "no" && (filter !== "ok" || r.st === "ok"));
      const list = pre.filter(olOk).sort((a, b) => (a.st === "ok" ? 0 : 1) - (b.st === "ok" ? 0 : 1) || (olMin ? starsOf(b) - starsOf(a) : 0));
      olHidden += pre.length - list.length;
      if (!list.length) continue;
      any = true;
      h += `<div class="grp">${label}</div>` + list.map((r) => card(r, ctx)).join("");
    }
    if (!any) h += `<div class="empty">No program ${geo ? "in " + esc(geo.label) + " " : ""}takes this NOC${filter !== "all" || olMin ? " under this filter" : ""}.</div>`;
    if (olHidden) h += `<p style="margin:0;color:var(--muted);font-size:.84rem">${olHidden} program${olHidden === 1 ? "" : "s"} hidden because the Job Bank outlook there is lower or not published. <button type="button" class="btn ghost sm" data-ol="0">Show all outlooks</button></p>`;
    if (no.length) {
      h += `<button type="button" class="btn ghost sm" id="tgNo" style="align-self:flex-start">${showNo ? "Hide" : "Show"} programs that don't take this NOC (${no.length})</button>`;
      if (showNo) h += no.map((r) => card(r, ctx)).join("");
    }
    h += nextSteps(noc);
    $("res").innerHTML = h;
    $("res").querySelectorAll("[data-f]").forEach((b) => b.onclick = () => { filter = b.dataset.f; render(); });
    $("res").querySelectorAll("[data-ol]").forEach((b) => b.onclick = () => { olMin = +b.dataset.ol || 0; render(); });
    const t = $("tgNo"); if (t) t.onclick = () => { showNo = !showNo; render(); };
  }
})();
