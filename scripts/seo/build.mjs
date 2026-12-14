// Builds the search-friendly NOC pages (/noc/ and /noc/<code>/) and sitemap.xml from data already in the site:
//   tools/noc/noc-2021.json                 Statistics Canada NOC 2021 titles, example titles, employment requirements
//   tools/wages/data/noc/<code>.json        ESDC Job Bank wages (low / median / high) by province
//   tools/noc-scanner/data/outlook/<code>.json  ESDC Job Bank 3-year employment outlooks by province
// The list of PR programs per NOC is the paid NOC Scanner's result, so it is NOT published on these pages.
// Run from the repo root:  node scripts/seo/build.mjs          (NOC pages + sitemap)
//                          node scripts/seo/build.mjs sitemap  (sitemap only, used by the Latest draws workflow)
import fs from "node:fs";
import path from "node:path";
import { page, esc, SITE } from "../../functions/_seo.js";
import { GROUPS } from "../../functions/_draws_pages.js";

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const rd = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const only = process.argv[2] || "all";

const NOCS = rd("tools/noc/noc-2021.json").sort((a, b) => a.c.localeCompare(b.c));
const WMETA = rd("tools/wages/data/meta.json");
const OMETA = exists("tools/noc-scanner/data/outlook-meta.json") ? rd("tools/noc-scanner/data/outlook-meta.json") : {};
const day = (iso) => String(iso || "").slice(0, 10);
const NOC_DAY = [day(WMETA.updated), day(OMETA.built)].filter(Boolean).sort().pop() || new Date().toISOString().slice(0, 10);

const BROAD = ["Legislative and senior management occupations", "Business, finance and administration occupations",
  "Natural and applied sciences and related occupations", "Health occupations",
  "Occupations in education, law and social, community and government services", "Occupations in art, culture, recreation and sport",
  "Sales and service occupations", "Trades, transport and equipment operators and related occupations",
  "Natural resources, agriculture and related production occupations", "Occupations in manufacturing and utilities"];
const TEER = ["Management occupations", "Occupations that usually require a university degree",
  "Occupations that usually require a college diploma, apprenticeship training of two or more years, or supervisory duties",
  "Occupations that usually require a college diploma, apprenticeship training of less than two years, or more than six months of on-the-job training",
  "Occupations that usually require a high school diploma or several weeks of on-the-job training",
  "Occupations that usually need a short work demonstration and no formal education"];
// [wage region, outlook region, short name]
const PROV = [["ER00", null, "Canada"], ["ER10", "ER1000", "NL"], ["ER1110", "ER1110", "PE"], ["ER12", "ER1200", "NS"], ["ER13", "ER1300", "NB"], ["ER24", "ER2400", "QC"],
  ["ER35", "ER3500", "ON"], ["ER46", "ER4600", "MB"], ["ER47", "ER4700", "SK"], ["ER48", "ER4800", "AB"], ["ER59", "ER5900", "BC"], ["ER6010", "ER6010", "YT"], ["ER6110", "ER6110", "NT"], ["ER6210", "ER6210", "NU"]];
const regionName = (k) => (WMETA.regions[k] && WMETA.regions[k].n) || k;
const outName = (ok) => regionName(PROV.find((x) => x[1] === ok)[0]);
const money = (v, annual) => (v == null || v === "" ? "—" : annual ? "$" + Math.round(v).toLocaleString("en-CA") : "$" + Number(v).toFixed(2));
const unit = (annual) => (annual ? "per year" : "per hour");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plain = (h) => String(h || "").replace(/<\/(p|li)>/gi, "\n").replace(/<li>/gi, "• ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\n{2,}/g, "\n").trim();
const nocUrl = (c) => `/noc/${c}/`;
const TITLE_STOP = new Set(["and", "or", "of", "the", "in", "for", "a", "to", "with", "&"]);
// Document titles aim for about 60 characters. The official occupation name stays in og:title.
function nocDocTitle(code, name) {
  const brand = " | WorkerPool";
  const prefix = `NOC ${code}: `;
  const full = prefix + name + brand;
  if (full.length <= 60) return full;
  const plain = prefix + name;
  if (plain.length <= 60) return plain;
  const budget = 60 - prefix.length;
  const words = String(name).split(/\s+/);
  const acc = [];
  for (const w of words) {
    const trial = acc.concat(w).join(" ");
    if (trial.length > budget) break;
    acc.push(w);
  }
  while (acc.length > 1 && TITLE_STOP.has(acc[acc.length - 1].replace(/[,.:]/g, "").toLowerCase())) acc.pop();
  const short = (acc.join(" ") || String(name).slice(0, budget)).replace(/[\s,;:\-–]+$/g, "");
  return prefix + short;
}

function nocOffer(code, title) {
  const name = esc(cap(title));
  return `<aside class="upg" aria-labelledby="noc-offer-${code}">
  <div>
    <p class="upg-kicker">${name}</p>
    <h2 id="noc-offer-${code}">See every Canadian PR &amp; PNP program that accepts NOC ${code}</h2>
    <p>The report covers federal Express Entry categories, provincial PNP streams, and eligibility signals for NOC ${code}, including RCIP and FCIP communities and the latest cut-off and date when a program has published one.</p>
  </div>
  <div class="upg-acts">
    <a class="btn" href="/tools/noc-scanner/?noc=${code}">Scan NOC ${code} · $4.99</a>
    <a class="upg-sec" href="/tools/profile-scanner/">Full Profile Scanner · $9.99</a>
    <p class="upg-note">Matches age, language and work history to a CRS estimate, then scores Express Entry, BC PNP and Alberta AAIP.</p>
  </div>
</aside>`;
}

function nocPage(n) {
  const c = n.c, teer = +c[1], broad = +c[0];
  const W = exists(`tools/wages/data/noc/${c}.json`) ? rd(`tools/wages/data/noc/${c}.json`) : null;
  const O = exists(`tools/noc-scanner/data/outlook/${c}.json`) ? rd(`tools/noc-scanner/data/outlook/${c}.json`) : null;
  const ann = !!(W && W.a);
  const ca = W && W.w && W.w.ER00;
  const wageRows = W ? PROV.filter(([k]) => W.w[k] && W.w[k].some((v, i) => i < 3 && v != null)) : [];
  const outRows = O ? PROV.filter(([, ok]) => ok && O.r[ok]) : [];
  const titles = n.ex || [];
  const sibs = NOCS.filter((x) => x.c !== c && x.c.slice(0, 3) === c.slice(0, 3));
  const related = (sibs.length >= 4 ? sibs : [...sibs, ...NOCS.filter((x) => x.c !== c && x.c.slice(0, 2) === c.slice(0, 2) && !sibs.includes(x))]).slice(0, 10);
  const desc = `NOC ${c} (TEER ${teer}): ${n.t}. ${ca && ca[1] != null ? `Median wage in Canada ${money(ca[1], ann)} ${unit(ann)} (Job Bank). ` : ""}Job titles, employment requirements, wages by province${outRows.length ? " and job outlook" : ""}.`;
  const kpis = `<div class="kpis">
<div class="kpi"><small>NOC code</small><b>${c}</b></div>
<div class="kpi"><small>TEER category</small><b>TEER ${teer}</b></div>
${ca && ca[1] != null ? `<div class="kpi"><small>Median wage, Canada</small><b>${money(ca[1], ann)}</b><small>${unit(ann)}</small></div>` : ""}
<div class="kpi"><small>Job titles in this NOC</small><b>${titles.length}</b></div>
</div>
<p class="muted" style="margin-top:8px">Broad category ${broad}: ${esc(BROAD[broad])}. TEER ${teer}: ${esc(TEER[teer])}.${W && W.fr ? ` French title: ${esc(W.fr)}.` : ""}</p>`;
  const body = `<link rel="stylesheet" href="/assets/cta.css?v=1">
${kpis}
${nocOffer(c, n.t)}
<section><h2>Job titles under NOC ${c}</h2><p class="muted">Example titles from the official NOC 2021 classification. Employers may use other titles for the same work.</p>
<ul class="chips">${titles.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></section>
${n.req && n.req.length ? `<section class="prose"><h2>Employment requirements for NOC ${c}</h2><ul>${n.req.map((r) => `<li>${esc(r.x)}</li>`).join("")}</ul>
<p class="muted">Check each requirement against the province where you'll work. Some trades and professions need a provincial licence or certificate.</p></section>` : ""}
${wageRows.length ? `<section><h2>NOC ${c} wages by province (${esc(String(WMETA.source && WMETA.source.year || ""))})</h2>
<div class="tw"><table class="dt"><thead><tr><th>Where</th><th class="n">Low</th><th class="n">Median</th><th class="n">High</th></tr></thead><tbody>
${wageRows.map(([k]) => { const v = W.w[k]; return `<tr><td>${esc(regionName(k))}</td><td class="n">${money(v[0], ann)}</td><td class="n"><b>${money(v[1], ann)}</b></td><td class="n">${money(v[2], ann)}</td></tr>`; }).join("\n")}
</tbody></table></div><p class="muted" style="margin-top:8px">Wages ${unit(ann)}. Source: Employment and Social Development Canada, Job Bank wages (${esc(WMETA.source && WMETA.source.name || "")}). For wages by city or economic region, use the <a href="/tools/wages/#noc=${c}">Median Wage Checker</a>.</p></section>` : ""}
${outRows.length ? `<section><h2>Job outlook for NOC ${c} (${esc(O.period || OMETA.period || "")})</h2>
<div class="tw"><table class="dt"><thead><tr><th>Province or territory</th><th>Outlook</th></tr></thead><tbody>
${outRows.map(([, ok, p]) => { const v = O.r[ok]; return `<tr><td>${esc(outName(ok))}</td><td>${esc(v[1] || "")}${v[0] ? ` <span class="muted">(${"★".repeat(Math.max(0, Math.min(5, +v[0])))})</span>` : ""}</td></tr>`; }).join("\n")}
</tbody></table></div>
${outRows.map(([, ok]) => { const v = O.r[ok], t = plain(v[2]); return t ? `<details class="more"><summary>Why the outlook is ${esc((v[1] || "").toLowerCase())} in ${esc(outName(ok))}</summary><div class="prose">${t.split("\n").map((l) => `<p>${esc(l)}</p>`).join("")}</div></details>` : ""; }).join("\n")}
<p class="muted" style="margin-top:8px">Source: Employment and Social Development Canada, Job Bank employment outlooks.</p></section>` : ""}
<section><h2>Which immigration programs take NOC ${c}?</h2><p>The <a href="/tools/noc-scanner/?noc=${c}">NOC Scanner</a> checks every Express Entry category, provincial nominee program, RCIP and FCIP community for NOC ${c}, with the latest cut-off and date, read live from official pages. It's a paid scan, and the price is shown before you pay.</p>
<div class="cta"><a class="btn" href="/tools/noc-scanner/?noc=${c}">Scan NOC ${c}</a><a class="btn sm" href="/tools/noc/#${c}">Requirements checker</a><a class="btn sm" href="/tools/calculators/express-entry/">CRS calculator</a><a class="btn sm" href="/draws/">Latest draws</a></div></section>
${related.length ? `<section><h2>Related NOC codes</h2><ul class="chips">${related.map((x) => `<li><a href="${nocUrl(x.c)}">${x.c} ${esc(x.t)}</a></li>`).join("")}</ul></section>` : ""}
<section class="prose"><p class="muted">Occupation titles and requirements: adapted from Statistics Canada, National Occupational Classification (NOC) 2021 Version 1.0. This does not constitute an endorsement by Statistics Canada. Wages and outlooks: Employment and Social Development Canada, Job Bank, under the Open Government Licence – Canada. Data last updated ${esc(NOC_DAY)}.</p></section>`;
  return page({ path: nocUrl(c), title: nocDocTitle(c, cap(n.t)), ogTitle: `NOC ${c}: ${cap(n.t)}`, desc,
    h1: `NOC ${c}: ${cap(n.t)}`, eyebrow: `NOC 2021 · TEER ${teer} · official data`,
    lede: `Job titles, employment requirements, wages by province${outRows.length ? " and job outlook" : ""} for NOC ${c}, from Statistics Canada and Job Bank.`,
    crumbs: [["Home", "/"], ["NOC codes", "/noc/"], [`NOC ${c}`, nocUrl(c)]], body,
    ld: [{ "@type": "Occupation", name: cap(n.t), occupationalCategory: { "@type": "CategoryCode", codeValue: c, inCodeSet: { "@type": "CategoryCodeSet", name: "NOC 2021" } },
      alternateName: titles.slice(0, 20), occupationLocation: { "@type": "Country", name: "Canada" },
      ...(ca && ca[1] != null ? { estimatedSalary: { "@type": "MonetaryAmountDistribution", name: "base", currency: "CAD", duration: ann ? "P1Y" : "PT1H", percentile10: ca[0] ?? undefined, median: ca[1], percentile90: ca[2] ?? undefined } } : {}) }],
    modified: NOC_DAY });
}

function nocIndex() {
  const body = `<section class="prose"><p>Every occupation in the National Occupational Classification (NOC) 2021, grouped by broad category. Each page shows the job titles, employment requirements, wages by province and the Job Bank outlook. To search by job title, use the <a href="/tools/noc/">NOC Requirements Checker</a>.</p></section>
${BROAD.map((b, i) => { const list = NOCS.filter((x) => +x.c[0] === i); return list.length ? `<section><h2>${i} · ${esc(b)}</h2><ul class="chips">${list.map((x) => `<li><a href="${nocUrl(x.c)}">${x.c} ${esc(x.t)}</a></li>`).join("")}</ul></section>` : ""; }).join("\n")}
<section class="prose"><h2>How NOC codes work</h2><p>A NOC code has five digits. The first digit is the broad occupational category. The second digit is the TEER category, from TEER 0 (management) to TEER 5, which describes the training, education, experience and responsibilities the job usually needs. Immigration programs and work permits often name the NOC codes or TEER categories they accept.</p>
<ul>${TEER.map((t, i) => `<li><b>TEER ${i}:</b> ${esc(t)}</li>`).join("")}</ul>
<p class="muted">Adapted from Statistics Canada, National Occupational Classification (NOC) 2021 Version 1.0. This does not constitute an endorsement by Statistics Canada.</p></section>`;
  return page({ path: "/noc/", title: "NOC 2021 Codes: Titles, TEER & Wages | WorkerPool",
    desc: `All ${NOCS.length} NOC 2021 codes with job titles, TEER category, employment requirements, Job Bank wages by province and job outlook.`,
    h1: "NOC 2021 codes", eyebrow: `${NOCS.length} occupations · official data`, lede: "Find your NOC code, then see the wages, requirements and outlook for it in every province.",
    crumbs: [["Home", "/"], ["NOC codes", "/noc/"]], body, modified: NOC_DAY,
    ld: [{ "@type": "ItemList", name: "NOC 2021 codes", numberOfItems: NOCS.length, itemListElement: NOCS.map((x, i) => ({ "@type": "ListItem", position: i + 1, url: SITE + nocUrl(x.c), name: `NOC ${x.c} ${x.t}` })) }] });
}

// Public pages for the sitemap: [path, lastmod, changefreq, priority]. Private pages (admin, intake, chat, review…) stay out.
const TODAY = new Date().toISOString().slice(0, 10);
const STATIC = [
  ["/", "2026-12-11", "weekly", "1.0"], ["/apply/", "2026-10-25", "monthly", "0.8"], ["/tools/", "2026-12-11", "monthly", "0.9"],
  ["/tools/calculators/", "2026-12-11", "monthly", "0.9"], ["/tools/calculators/express-entry/", "2026-12-11", "monthly", "0.9"],
  ...["bc", "alberta", "saskatchewan", "manitoba", "ontario", "nova-scotia", "new-brunswick", "pei", "newfoundland", "yukon", "northwest-territories", "rcip", "fcip"]
    .map((s) => [`/tools/calculators/${s}/`, "2026-12-11", "monthly", "0.8"]),
  ["/tools/bc/", "2026-12-11", "monthly", "0.7"], ["/tools/ab/", "2026-12-11", "monthly", "0.7"], ["/tools/mb/", "2026-12-11", "monthly", "0.7"],
  ["/tools/profile-scanner/", "2026-12-11", "monthly", "0.9"], ["/tools/noc-scanner/", "2026-12-11", "weekly", "0.8"],
  ["/tools/noc/", "2026-12-11", "monthly", "0.8"], ["/tools/wages/", "2026-12-11", "monthly", "0.8"], ["/tools/flights/", "2026-12-11", "weekly", "0.7"],
  ["/express-entry-2026/", "2026-10-25", "weekly", "0.9"], ["/student-pool/", "2026-11-02", "monthly", "0.8"],
  ["/explore/", null, "daily", "0.9"], ["/explore/?kind=study", null, "weekly", "0.8"],
  ["/forum/", null, "daily", "0.7"], ["/news/", null, "daily", "0.7"],
  ["/partners/", "2026-12-11", "monthly", "0.6"], ["/esign/", "2026-12-11", "monthly", "0.5"], ["/esign/verify/", "2026-12-11", "yearly", "0.3"],
  ["/b2b/", "2026-10-25", "monthly", "0.5"], ["/privacy/", "2026-10-25", "yearly", "0.3"], ["/terms/", "2026-10-25", "yearly", "0.3"],
  ["/about/", "2026-12-11", "yearly", "0.5"],
  ["/pr-by-job/", "2026-12-11", "monthly", "0.8"], ["/pnp-by-noc/", "2026-12-11", "monthly", "0.8"], ["/low-crs-options/", "2026-12-11", "monthly", "0.8"],
];

function sitemap() {
  const d = rd("data/draws.json");
  const draws = (d.draws || []);
  const latest = (jur) => draws.filter((x) => jur.includes(x.jur)).map((x) => x.date).sort().pop();
  const all = [...STATIC];
  const anyDraw = draws.map((x) => x.date).sort().pop();
  all.push(["/draws/", anyDraw || null, "daily", "0.9"]);
  for (const g of GROUPS) { const l = latest(g.jur); if (l) all.push([`/draws/${g.slug}/`, l, "daily", g.slug === "express-entry" ? "0.9" : "0.8"]); }
  if (exists("noc/index.html")) {
    all.push(["/noc/", NOC_DAY, "monthly", "0.8"]);
    for (const n of NOCS) if (exists(`noc/${n.c}/index.html`)) all.push([nocUrl(n.c), NOC_DAY, "monthly", "0.6"]);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${all.map(([p, lm, cf, pr]) =>
    `  <url><loc>${SITE}${p}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ""}<changefreq>${cf}</changefreq><priority>${pr}</priority></url>`).join("\n")}\n</urlset>\n`;
  fs.writeFileSync(path.join(ROOT, "sitemap.xml"), xml);
  console.log(`sitemap.xml: ${all.length} URLs`);
}

if (only !== "sitemap") {
  for (const n of NOCS) { fs.mkdirSync(path.join(ROOT, "noc", n.c), { recursive: true }); fs.writeFileSync(path.join(ROOT, "noc", n.c, "index.html"), nocPage(n)); }
  fs.writeFileSync(path.join(ROOT, "noc", "index.html"), nocIndex());
  console.log(`noc/: ${NOCS.length} pages + index`);
}
sitemap();
