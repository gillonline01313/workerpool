// NOC Scanner, live Job Bank outlooks. Reads Job Bank's outlook report for the occupation at scan time (every province
// and economic region on one page) and, for the region being looked at, that region's page for the recent labour
// market trend (shortage / balanced / surplus). Falls back to ESDC's open-data copy (tools/noc-scanner/data/outlook/)
// if Job Bank doesn't answer.  GET /api/noc-outlook?noc=33102&id=<Job Bank title id>&er=ER5940
import { nocAccess, payRequired } from "../_nocpass.js";
const JB = "https://www.jobbank.gc.ca";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 WorkerPoolNOCScanner/1.0 (+https://workerpool.ca)";
const STARS = { "very good": 5, good: 4, moderate: 3, limited: 2, "very limited": 1, undetermined: 0 };
const PROVS = [["NL", "Newfoundland and Labrador", "ER10"], ["PE", "Prince Edward Island", "ER1110"], ["NS", "Nova Scotia", "ER12"], ["NB", "New Brunswick", "ER13"], ["QC", "Quebec", "ER24"],
  ["ON", "Ontario", "ER35"], ["MB", "Manitoba", "ER46"], ["SK", "Saskatchewan", "ER47"], ["AB", "Alberta", "ER48"], ["BC", "British Columbia", "ER59"], ["YT", "Yukon", "ER6010"],
  ["NT", "Northwest Territories", "ER6110"], ["NU", "Nunavut", "ER6210"]];
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s*[-–—]\s*/g, "-").replace(/\b(the|region|economic)\b/g, "").replace(/[^a-z0-9-]+/g, " ").trim();
const text = (html) => html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&eacute;/g, "é").replace(/\s+/g, " ");

async function get(url, ms = 15000) {
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "text/html", "accept-language": "en-CA,en;q=0.9" }, redirect: "follow", signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.text();
}

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  const noc = (u.searchParams.get("noc") || "").replace(/\D/g, "").slice(0, 5);
  const id = (u.searchParams.get("id") || "").replace(/\D/g, "").slice(0, 8);
  const er = (u.searchParams.get("er") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  if (noc.length !== 5) return json({ ok: false, error: "Need a 5-digit NOC." }, 400);
  { const n = new URL(request.url).searchParams.get("noc") || ""; if (!/^\d{5}$/.test(n) || !(await nocAccess(env, request, n))) return payRequired(); }
  // region names → codes, from the wage data shipped with the site
  let meta = null;
  try { meta = await (await env.ASSETS.fetch(new URL("/tools/wages/data/meta.json", request.url))).json(); } catch {}
  const regions = Object.entries((meta && meta.regions) || {});
  const findEr = (name, prov) => {
    const n = norm(name);
    const p = PROVS.find(([, full]) => norm(full) === n); if (p) return p[2];
    const hit = regions.find(([code, r]) => code.length > 4 && r.p === prov && norm(r.n) === n);
    return hit ? hit[0] : null;
  };
  const out = { ok: true, noc, live: false, checked: new Date().toISOString(), regions: {}, link: id ? `${JB}/outlookreport/occupation/${id}` : `${JB}/trend-analysis/search-job-outlooks` };
  if (id) {
    try {
      const html = await get(`${JB}/outlookreport/occupation/${id}`);
      const t = text(html);
      // where each province's name appears: a region sentence belongs to the last province named before it
      const provAt = [];
      for (const [code, full] of PROVS) { let i = -1; while ((i = t.indexOf(full, i + 1)) >= 0) provAt.push([i, code]); }
      provAt.sort((a, b) => a[0] - b[0]);
      const re = /The employment outlook will be (very good|good|moderate|limited|very limited|undetermined) for [^.]*?\(NOC (\d{5})\) in (?:the )?(.+?) for the (\d{4})\s*-\s*(\d{4}) period\./gi;
      let m;
      while ((m = re.exec(t))) {
        if (m[2] !== noc) continue;
        const place = m[3].replace(/\s+region$/i, "").trim();
        const pv = PROVS.find(([, full]) => full === place);
        const prov = pv ? pv[0] : (provAt.filter(([i]) => i < m.index).pop() || [])[1];
        const code = findEr(place, prov);
        if (!code) continue;
        out.regions[code] = { stars: STARS[m[1].toLowerCase()], outlook: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(), place, period: `${m[4]}–${m[5]}` };
        out.period = `${m[4]}–${m[5]}`;
      }
      // links to each region's own page (for the recent-trend line)
      const links = [...html.matchAll(/href="([^"]*outlook-occupation\/\d+\/(geo\d+|[A-Z]{2}))[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)].map((x) => [x[1], text(x[3]).trim()]);
      out.live = Object.keys(out.regions).length > 0;
      if (er && out.regions[er]) {
        const want = out.regions[er].place, link = links.find(([, label]) => norm(label) === norm(want) || norm(label).includes(norm(want)));
        const prov = (regions.find(([c]) => c === er) || [])[1]?.p;
        const page = link ? new URL(link[0], JB).href : (prov && PROVS.find(([c]) => c === prov) && er.length <= 4 ? `${JB}/marketreport/outlook-occupation/${id}/${prov}` : null);
        if (page) {
          try {
            const rt = text(await get(page, 12000));
            const tr = rt.match(/(Over the past few years \(\d{4}-\d{4}\),[^.]+\.(?: [^.]{0,200}\.)?)/) || rt.match(/(We were not able to determine labour market conditions[^.]+\.)/);
            const why = rt.match(/The following factors contributed to this outlook:\s*((?:[^.]{5,220}\.\s*){1,4})/);
            const people = rt.match(/Approximately ([\d,]+) people work(?:ed)? in this occupation/);
            Object.assign(out.regions[er], { trend: tr ? tr[1].trim() : null, factors: why ? why[1].trim() : null, workers: people ? people[1] : null, page });
          } catch {}
        }
      }
    } catch (e) { out.liveError = "Job Bank didn't answer just now (" + String(e.message).slice(0, 40) + ")."; }
  }
  if (!out.live) { // ESDC open-data copy, rebuilt weekly
    try {
      const r = await env.ASSETS.fetch(new URL(`/tools/noc-scanner/data/outlook/${noc}.json`, request.url));
      if (r.ok) { const d = await r.json(); out.period = d.period; for (const [code, v] of Object.entries(d.r || {})) out.regions[code] = { stars: v[0], outlook: v[1], factors: v[2] || null, place: v[3] || "" }; out.fallback = "ESDC open data (weekly copy)"; }
    } catch {}
  }
  if (!Object.keys(out.regions).length) out.ok = false;
  return json(out);
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "private, max-age=900" } });
