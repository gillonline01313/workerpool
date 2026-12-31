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
// NOC 2026 (Statistics Canada, released Dec 4, 2026). IRCC still uses NOC 2021, so pages stay on NOC 2021 and show what changes.
const N26 = rd("tools/noc/noc-2026.json");
const T21 = Object.fromEntries(NOCS.map((x) => [x.c, x.t]));
const title26 = (c) => (N26.new[c] && N26.new[c].t) || N26.renamed[c] || T21[c] || "";
const ee = (t) => t <= 3;
// What a move from one code to another means for Express Entry (TEER 0 to 3), if IRCC adopts NOC 2026 with today's rules
function moveEffect(from, to) {
  const a = +from[1], b = +to[1];
  if (!ee(a) && ee(b)) return { k: "up", t: `TEER ${a} → ${b}: would become eligible for Express Entry` };
  if (ee(a) && !ee(b)) return { k: "down", t: `TEER ${a} → ${b}: would no longer be eligible for Express Entry` };
  if (a !== b && ee(a)) return { k: "same", t: `TEER ${a} → ${b}: still TEER 0 to 3 for Express Entry` };
  if (a !== b) return { k: "same", t: `TEER ${a} → ${b}: still not eligible for Express Entry` };
  return { k: "same", t: `Same TEER ${a}: no change for Express Entry` };
}
const d26 = "December 4, 2026";
function noc26Status(c) {
  const out = N26.moves.filter((m) => m.from === c), inn = N26.moves.filter((m) => m.to === c);
  const ren = N26.renamed[c], gone = N26.retired[c];
  return { out, inn, ren, gone, changed: !!(out.length || inn.length || ren || gone) };
}
function noc26Box(c) {
  const st = noc26Status(c);
  const li = (m, dir) => { const e = moveEffect(m.from, m.to), other = dir === "out" ? m.to : m.from;
    return `<li><b>${esc(m.who)}</b> ${dir === "out" ? "move to" : "move here from"} <a href="${nocUrl(other)}">NOC ${other}</a>${title26(other) ? ` (${esc(title26(other))})` : ""}. <span class="n26-${e.k}">${esc(e.t)}</span></li>`; };
  const head = st.gone ? `<p><b>NOC ${c} is retired in NOC 2026.</b> ${esc(st.gone)}</p>`
    : st.changed ? `<p>NOC ${c} stays in NOC 2026${st.ren ? ` with a new title: <b>${esc(st.ren)}</b>` : ""}${st.out.length || st.inn.length ? ", but some job titles move between codes" : ""}.</p>`
    : `<p><b>No change.</b> NOC ${c} keeps the same code and title in NOC 2026.</p>`;
  return `<section class="n26" id="noc-2026"><h2>NOC ${c} in NOC 2026</h2>
${head}
${st.out.length ? `<ul>${st.out.map((m) => li(m, "out")).join("")}</ul>` : ""}
${st.inn.length ? `<ul>${st.inn.map((m) => li(m, "in")).join("")}</ul>` : ""}
<p class="muted">Statistics Canada released NOC 2026 on ${d26}. ${esc(N26.ircc)} Until then, use NOC 2021 code ${c} in Express Entry, PNP and work permit applications. <a href="/noc-2026/">What changed in NOC 2026 →</a></p></section>`;
}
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
${noc26Box(c)}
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
<section class="prose"><p class="muted">Occupation titles and requirements: adapted from Statistics Canada, National Occupational Classification (NOC) 2021 Version 1.0. NOC 2026 changes: Statistics Canada, NOC 2026 Version 1.0 and its correspondence table with NOC 2021. This does not constitute an endorsement by Statistics Canada. Wages and outlooks: Employment and Social Development Canada, Job Bank, under the Open Government Licence – Canada. Data last updated ${esc(NOC_DAY)}.</p></section>`;
  return page({ path: nocUrl(c), title: nocDocTitle(c, cap(n.t)), ogTitle: `NOC ${c}: ${cap(n.t)}`, desc,
    h1: `NOC ${c}: ${cap(n.t)}`, eyebrow: `NOC 2021 · TEER ${teer} · ${noc26Status(c).changed ? "changes in NOC 2026" : "same in NOC 2026"}`,
    lede: `Job titles, employment requirements, wages by province${outRows.length ? " and job outlook" : ""} for NOC ${c}, from Statistics Canada and Job Bank.`,
    crumbs: [["Home", "/"], ["NOC codes", "/noc/"], [`NOC ${c}`, nocUrl(c)]], body,
    ld: [{ "@type": "Occupation", name: cap(n.t), occupationalCategory: { "@type": "CategoryCode", codeValue: c, inCodeSet: { "@type": "CategoryCodeSet", name: "NOC 2021" } },
      alternateName: titles.slice(0, 20), occupationLocation: { "@type": "Country", name: "Canada" },
      ...(ca && ca[1] != null ? { estimatedSalary: { "@type": "MonetaryAmountDistribution", name: "base", currency: "CAD", duration: ann ? "P1Y" : "PT1H", percentile10: ca[0] ?? undefined, median: ca[1], percentile90: ca[2] ?? undefined } } : {}) }],
    modified: NOC_DAY });
}

function nocIndex() {
  const body = `<aside class="n26"><p><b>NOC 2026 is out.</b> Statistics Canada released NOC 2026 on ${d26}: ${N26.moves.length} job title moves, ${Object.keys(N26.new).length} new codes, 1 retired code and ${Object.keys(N26.renamed).length} new titles. IRCC still uses NOC 2021, so the codes below are the ones to use today. Each page shows what changes for that code. <a href="/noc-2026/">See every NOC 2026 change →</a></p></aside>
<section class="prose"><p>Every occupation in the National Occupational Classification (NOC) 2021, grouped by broad category. Each page shows the job titles, employment requirements, wages by province and the Job Bank outlook. To search by job title, use the <a href="/tools/noc/">NOC Requirements Checker</a>.</p></section>
${BROAD.map((b, i) => { const list = NOCS.filter((x) => +x.c[0] === i); return list.length ? `<section><h2>${i} · ${esc(b)}</h2><ul class="chips">${list.map((x) => `<li><a href="${nocUrl(x.c)}">${x.c} ${esc(x.t)}</a></li>`).join("")}</ul></section>` : ""; }).join("\n")}
<section class="prose"><h2>How NOC codes work</h2><p>A NOC code has five digits. The first digit is the broad occupational category. The second digit is the TEER category, from TEER 0 (management) to TEER 5, which describes the training, education, experience and responsibilities the job usually needs. Immigration programs and work permits often name the NOC codes or TEER categories they accept.</p>
<ul>${TEER.map((t, i) => `<li><b>TEER ${i}:</b> ${esc(t)}</li>`).join("")}</ul>
<p class="muted">Adapted from Statistics Canada, National Occupational Classification (NOC) 2021 Version 1.0. This does not constitute an endorsement by Statistics Canada.</p></section>`;
  return page({ path: "/noc/", title: "NOC Codes 2021 & 2026: Titles, TEER, Wages | WorkerPool",
    desc: `All ${NOCS.length} NOC 2021 codes, the version IRCC uses today, with NOC 2026 changes: job titles, TEER, requirements, wages and outlook.`,
    h1: "NOC codes", eyebrow: `${NOCS.length} occupations · NOC 2021 with NOC 2026 changes`, lede: "Find your NOC code, then see the wages, requirements and outlook for it in every province.",
    crumbs: [["Home", "/"], ["NOC codes", "/noc/"]], body, modified: NOC_DAY,
    ld: [{ "@type": "ItemList", name: "NOC 2021 codes", numberOfItems: NOCS.length, itemListElement: NOCS.map((x, i) => ({ "@type": "ListItem", position: i + 1, url: SITE + nocUrl(x.c), name: `NOC ${x.c} ${x.t}` })) }] });
}

function noc26Hub() {
  const rows = N26.moves.map((m) => ({ ...m, e: moveEffect(m.from, m.to) }));
  const order = { up: 0, down: 1, same: 2 };
  rows.sort((a, b) => order[a.e.k] - order[b.e.k]);
  const tr = (m) => `<tr><td>${esc(m.who)}</td><td><a href="${nocUrl(m.from)}">${m.from}</a><br><small>TEER ${m.from[1]}</small></td><td><a href="${nocUrl(m.to)}">${m.to}</a><br><small>TEER ${m.to[1]}</small></td><td class="n26-${m.e.k}">${esc(m.e.t.split(": ")[1])}</td></tr>`;
  const lookup = JSON.stringify(Object.fromEntries(NOCS.map((x) => [x.c, 1])));
  const body = `<link rel="stylesheet" href="/assets/cta.css?v=1">
<div class="kpis">
<div class="kpi"><small>Released</small><b>Dec 4</b><small>2026</small></div>
<div class="kpi"><small>Job title moves</small><b>${N26.moves.length}</b></div>
<div class="kpi"><small>New codes</small><b>${Object.keys(N26.new).length}</b></div>
<div class="kpi"><small>New titles</small><b>${Object.keys(N26.renamed).length}</b></div>
</div>
<aside class="n26"><p><b>Is IRCC using NOC 2026?</b> Not yet. ${esc(N26.ircc)} Keep using your NOC 2021 code in Express Entry, PNP and work permit applications until IRCC announces the switch. This page shows what would change.</p></aside>
<section><h2>Check your NOC code</h2><form class="n26q" action="/noc/" onsubmit="event.preventDefault();var c=(this.c.value.match(/\d{5}/)||[])[0];if(c&&(${lookup})[c])location.href='/noc/'+c+'/#noc-2026';else this.querySelector('output').textContent='Enter a 5-digit NOC 2021 code, for example 33102.';">
<input name="c" inputmode="numeric" placeholder="Your NOC 2021 code, e.g. 42202" aria-label="NOC 2021 code"><button class="btn" type="submit">Check NOC 2026</button><output></output></form></section>
<section><h2>Jobs that move to a different code</h2><p class="muted">Effects use today's Express Entry rule (TEER 0, 1, 2 or 3) and apply only once IRCC adopts NOC 2026. Provincial programs set their own lists.</p>
<div class="tw"><table class="dt"><thead><tr><th>Job titles</th><th>NOC 2021</th><th>NOC 2026</th><th>Express Entry</th></tr></thead><tbody>
${rows.map(tr).join("\n")}
</tbody></table></div></section>
<section><h2>New codes in NOC 2026</h2><ul class="chips">${Object.entries(N26.new).map(([c, v]) => `<li><a href="${nocUrl(c)}">${c} ${esc(v.t)} · TEER ${c[1]}</a></li>`).join("")}</ul></section>
<section><h2>Retired code</h2><p><a href="${nocUrl("64300")}">NOC 64300</a>: ${esc(N26.retired["64300"])}</p></section>
<section><h2>Same code, new title</h2><div class="tw"><table class="dt"><thead><tr><th>Code</th><th>NOC 2021 title</th><th>NOC 2026 title</th></tr></thead><tbody>
${Object.entries(N26.renamed).map(([c, t]) => `<tr><td><a href="${nocUrl(c)}">${c}</a></td><td>${esc(cap(T21[c] || ""))}</td><td>${esc(t)}</td></tr>`).join("\n")}
</tbody></table></div></section>
<section class="prose"><h2>Everything else stays the same</h2><p>Apart from the codes above, NOC 2026 keeps the same five-digit codes and TEER categories as NOC 2021. Many groups have updated definitions, example titles or duties, so read the official description for your code before you rely on it.</p>
<h2>What should I do now?</h2><ul><li>Keep using your NOC 2021 code until IRCC, your province or ESDC announces it uses NOC 2026.</li><li>If your job is in the table above, check whether your duties match the new code, because your options could change on the switch date.</li><li>Use the <a href="/tools/noc-scanner/">NOC Scanner</a> to see which programs take your NOC 2021 code today.</li></ul>
<p class="muted">Source: ${esc(N26.source)} (<a href="${esc(N26.sourceUrl)}" rel="noopener">Statistics Canada</a>), checked ${esc(N26.checked)}. This does not constitute an endorsement by Statistics Canada. Not immigration advice.</p></section>
<div class="cta"><a class="btn" href="/tools/noc-scanner/">Scan my NOC · $4.99</a><a class="btn sm" href="/noc/">All NOC codes</a><a class="btn sm" href="/tools/noc/">NOC requirements checker</a></div>`;
  const faq = [["Is IRCC using NOC 2026?", N26.ircc + " Keep using your NOC 2021 code until IRCC announces the switch."],
    ["When was NOC 2026 released?", `Statistics Canada released NOC 2026 Version 1.0 on ${d26}.`],
    ["Which jobs gain Express Entry eligibility under NOC 2026?", rows.filter((m) => m.e.k === "up").map((m) => `${m.who} (${m.from} to ${m.to})`).join("; ") + ". This applies only once IRCC adopts NOC 2026."],
    ["Which jobs lose Express Entry eligibility under NOC 2026?", rows.filter((m) => m.e.k === "down").map((m) => `${m.who} (${m.from} to ${m.to})`).join("; ") + ". This applies only once IRCC adopts NOC 2026."]];
  return page({ path: "/noc-2026/", title: "NOC 2026 Changes: New Codes & TEER Moves | WorkerPool",
    desc: `NOC 2026 was released ${d26}. See the ${N26.moves.length} job moves, new codes and TEER changes, and what they mean for Express Entry. IRCC still uses NOC 2021.`,
    h1: "NOC 2026: what changed for your job", eyebrow: "NOC 2026 · released Dec 4, 2026",
    lede: "Every code move, new code and new title from NOC 2021 to NOC 2026, with what each would mean for Express Entry once IRCC switches.",
    crumbs: [["Home", "/"], ["NOC codes", "/noc/"], ["NOC 2026", "/noc-2026/"]], body, modified: N26.checked,
    ld: [{ "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) }] });
}

function noc26NewPage(c) {
  const v = N26.new[c], teer = +c[1];
  const from = v.from.map((f) => { const m = N26.moves.find((x) => x.from === f && x.to === c); return `<li><a href="${nocUrl(f)}">NOC ${f}</a> ${esc(cap(T21[f] || ""))}: ${esc(m ? m.who : "")}. <span class="n26-${moveEffect(f, c).k}">${esc(moveEffect(f, c).t)}</span></li>`; }).join("");
  const body = `<div class="kpis"><div class="kpi"><small>NOC 2026 code</small><b>${c}</b></div><div class="kpi"><small>TEER category</small><b>TEER ${teer}</b></div><div class="kpi"><small>Express Entry</small><b>${ee(teer) ? "TEER 0 to 3" : "Not TEER 0 to 3"}</b></div></div>
<aside class="n26"><p><b>New in NOC 2026, not used yet.</b> ${esc(N26.ircc)} Until IRCC switches, these jobs keep their NOC 2021 code below.</p></aside>
<section><h2>Where these jobs are coded today (NOC 2021)</h2><ul>${from}</ul></section>
<section class="prose"><p>TEER ${teer}: ${esc(TEER[teer])}.</p><p class="muted">Source: ${esc(N26.source)}. This does not constitute an endorsement by Statistics Canada. Not immigration advice.</p></section>
<div class="cta"><a class="btn" href="/noc-2026/">All NOC 2026 changes</a>${v.from.map((f) => `<a class="btn sm" href="/tools/noc-scanner/?noc=${f}">Scan NOC ${f} · $4.99</a>`).join("")}</div>`;
  return page({ path: nocUrl(c), title: `NOC ${c}: ${v.t} (NOC 2026) | WorkerPool`, ogTitle: `NOC ${c}: ${v.t} (NOC 2026)`,
    desc: `NOC ${c} ${v.t} is a new NOC 2026 code (TEER ${teer}). IRCC still uses NOC 2021: until it switches, these jobs use NOC ${v.from.join(" or ")}.`,
    h1: `NOC ${c}: ${v.t}`, eyebrow: `New in NOC 2026 · TEER ${teer}`, lede: `A new unit group in NOC 2026, released ${d26}.`,
    crumbs: [["Home", "/"], ["NOC 2026", "/noc-2026/"], [`NOC ${c}`, nocUrl(c)]], body, modified: N26.checked });
}

// Public pages for the sitemap: [path, lastmod, changefreq, priority]. Private pages (admin, intake, chat, review…) stay out.
const TODAY = new Date().toISOString().slice(0, 10);
const STATIC = [
  ["/", "2026-12-31", "weekly", "1.0"], ["/apply/", "2026-10-25", "monthly", "0.8"], ["/tools/", "2026-12-31", "monthly", "0.9"],
  ["/tools/calculators/", "2026-12-11", "monthly", "0.9"], ["/tools/calculators/express-entry/", "2026-12-31", "monthly", "0.9"],
  ...["bc", "alberta", "saskatchewan", "manitoba", "ontario", "nova-scotia", "new-brunswick", "pei", "newfoundland", "yukon", "northwest-territories", "rcip", "fcip"]
    .map((s) => [`/tools/calculators/${s}/`, "2026-12-11", "monthly", "0.8"]),
  ["/tools/bc/", "2026-12-11", "monthly", "0.7"], ["/tools/ab/", "2026-12-11", "monthly", "0.7"], ["/tools/mb/", "2026-12-11", "monthly", "0.7"],
  ["/tools/profile-scanner/", "2026-12-11", "monthly", "0.9"], ["/tools/noc-scanner/", "2026-12-11", "weekly", "0.8"],
  ["/tools/noc/", "2026-12-11", "monthly", "0.8"], ["/tools/wages/", "2026-12-31", "monthly", "0.9"], ["/tools/flights/", "2026-12-11", "weekly", "0.7"],
  ["/express-entry-2026/", "2026-12-31", "weekly", "0.9"], ["/student-pool/", "2026-11-02", "monthly", "0.8"],
  ["/explore/", "2026-12-31", "daily", "0.9"], ["/job-network/", "2026-12-31", "weekly", "0.8"],
  ["/lmia-jobs/", "2026-12-31", "weekly", "0.8"], ["/alberta-jobs/", "2026-12-31", "weekly", "0.8"], ["/newcomer-jobs/", "2026-12-31", "weekly", "0.8"],
  ["/forum/", "2026-12-31", "daily", "0.7"], ["/news/", "2026-12-31", "daily", "0.7"],
  ["/partners/", "2026-12-11", "monthly", "0.6"], ["/esign/", "2026-12-11", "monthly", "0.5"], ["/esign/verify/", "2026-12-11", "yearly", "0.3"],
  ["/b2b/", "2026-10-25", "monthly", "0.5"], ["/privacy/", "2026-10-25", "yearly", "0.3"], ["/terms/", "2026-10-25", "yearly", "0.3"],
  ["/about/", "2026-12-11", "yearly", "0.5"],
  ["/pr-by-job/", "2026-12-31", "monthly", "0.8"], ["/noc-2026/", "2026-12-14", "weekly", "0.9"], ["/pnp-by-noc/", "2026-12-31", "monthly", "0.8"], ["/low-crs-options/", "2026-12-31", "monthly", "0.8"],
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
    for (const c of Object.keys(N26.new)) if (exists(`noc/${c}/index.html`)) all.push([nocUrl(c), N26.checked, "monthly", "0.6"]);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${all.map(([p, lm, cf, pr]) =>
    `  <url><loc>${SITE}${p}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ""}<changefreq>${cf}</changefreq><priority>${pr}</priority></url>`).join("\n")}\n</urlset>\n`;
  fs.writeFileSync(path.join(ROOT, "sitemap.xml"), xml);
  console.log(`sitemap.xml: ${all.length} URLs`);
}

if (only !== "sitemap") {
  for (const n of NOCS) { fs.mkdirSync(path.join(ROOT, "noc", n.c), { recursive: true }); fs.writeFileSync(path.join(ROOT, "noc", n.c, "index.html"), nocPage(n)); }
  fs.writeFileSync(path.join(ROOT, "noc", "index.html"), nocIndex());
  for (const c of Object.keys(N26.new)) { if (T21[c]) throw new Error(`NOC 2026 code ${c} already exists in NOC 2021`); fs.mkdirSync(path.join(ROOT, "noc", c), { recursive: true }); fs.writeFileSync(path.join(ROOT, "noc", c, "index.html"), noc26NewPage(c)); }
  // Browser copy of the NOC 2026 changes for the NOC checker and NOC Scanner: window.wpNoc26(code) gives a short notice (HTML)
  const mini = { moves: N26.moves, renamed: N26.renamed, retired: N26.retired, t: Object.fromEntries([...new Set(N26.moves.flatMap((m) => [m.from, m.to]))].map((c) => [c, title26(c)])) };
  fs.writeFileSync(path.join(ROOT, "assets", "noc2026.js"), `/* NOC 2026 changes (Statistics Canada, released ${d26}). Built by scripts/seo/build.mjs from tools/noc/noc-2026.json: do not edit. */
(function(){var D=${JSON.stringify(mini)};
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
function eff(a,b){var x=+a[1],y=+b[1];if(x>3&&y<=3)return["#1f7a52","TEER "+x+" → "+y+": would become eligible for Express Entry"];if(x<=3&&y>3)return["#b3412e","TEER "+x+" → "+y+": would no longer be eligible for Express Entry"];return["inherit",x===y?"same TEER "+x:"TEER "+x+" → "+y];}
window.wpNoc26=function(c){c=String(c||"");var out=D.moves.filter(function(m){return m.from===c;}),inn=D.moves.filter(function(m){return m.to===c;}),ren=D.renamed[c],gone=D.retired[c];
var box='<div class="wp-n26" style="margin:12px 0;padding:10px 14px;border-left:4px solid #d9a521;border-radius:10px;background:rgba(255,214,102,.14);font-size:.9rem;line-height:1.45">';
if(!out.length&&!inn.length&&!ren&&!gone)return box+'<b>NOC 2026:</b> same code and title. IRCC still uses NOC 2021, so use '+c+' in applications. <a href="/noc-2026/">What changed in NOC 2026</a></div>';
var h=box+'<b>NOC 2026 update.</b> ';h+=gone?'NOC '+c+' is retired in NOC 2026. '+esc(gone)+' ':ren?'New title in NOC 2026: <b>'+esc(ren)+'</b>. ':'';
out.forEach(function(m){var e=eff(m.from,m.to);h+='<br>'+esc(m.who)+' move to <a href="/noc/'+m.to+'/">'+m.to+'</a> ('+esc(D.t[m.to]||"")+'). <span style="color:'+e[0]+';font-weight:600">'+e[1]+'</span>';});
inn.forEach(function(m){h+='<br>'+esc(m.who)+' move here from <a href="/noc/'+m.from+'/">'+m.from+'</a>.';});
return h+'<br><span style="opacity:.8">Not in force yet: IRCC still uses NOC 2021, so keep using '+c+' in applications.</span> <a href="/noc-2026/">All changes</a></div>';};})();
`);
  fs.mkdirSync(path.join(ROOT, "noc-2026"), { recursive: true }); fs.writeFileSync(path.join(ROOT, "noc-2026", "index.html"), noc26Hub());
  console.log(`noc/: ${NOCS.length} pages + index + ${Object.keys(N26.new).length} new NOC 2026 codes; noc-2026/`);
}
sitemap();
