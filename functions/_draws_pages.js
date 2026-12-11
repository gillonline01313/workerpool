// Search-friendly "Latest draws" pages: /draws/ and /draws/<program>/, rendered on the server from the same data as the
// home page feed (/api/draws): data/draws.json + the D1 copy + admin edits (see _draws.js). Official sources only.
import { autoDraws, edits, merge } from "./_draws.js";
import { page, esc, SITE } from "./_seo.js";

export const GROUPS = [
  { slug: "express-entry", jur: ["CA"], name: "Express Entry", long: "Express Entry", calc: ["/tools/calculators/express-entry/", "Express Entry CRS calculator"],
    title: "Express Entry Draws 2026: Latest CRS Cut-off & Invitations", what: "rounds of invitations IRCC has published for Express Entry (Canadian Experience Class, Federal Skilled Worker, Federal Skilled Trades, Provincial Nominee Program and category-based rounds)" },
  { slug: "bc-pnp", jur: ["BC"], name: "BC PNP", long: "British Columbia Provincial Nominee Program", calc: ["/tools/calculators/bc/", "BC PNP SIRS calculator"],
    title: "BC PNP Draws 2026: Latest Skills Immigration Invitations & Scores", what: "BC PNP invitations to apply published by WelcomeBC" },
  { slug: "alberta-aaip", jur: ["AB"], name: "AAIP", long: "Alberta Advantage Immigration Program", calc: ["/tools/calculators/alberta/", "Alberta AAIP EOI calculator"],
    title: "AAIP Draws 2026: Latest Alberta Immigration Draws & Scores", what: "Alberta Advantage Immigration Program draws published by the Government of Alberta" },
  { slug: "ontario-oinp", jur: ["ON"], name: "OINP", long: "Ontario Immigrant Nominee Program", calc: ["/tools/calculators/ontario/", "Ontario OINP calculator"],
    title: "OINP Draws 2026: Latest Ontario Invitations & Scores", what: "Ontario Immigrant Nominee Program invitations published by the Government of Ontario" },
  { slug: "manitoba-mpnp", jur: ["MB"], name: "MPNP", long: "Manitoba Provincial Nominee Program", calc: ["/tools/calculators/manitoba/", "Manitoba MPNP EOI calculator"],
    title: "MPNP Draws 2026: Latest Manitoba EOI Draws & Scores", what: "Manitoba Provincial Nominee Program Expression of Interest draws published by Immigrate Manitoba" },
  { slug: "saskatchewan-sinp", jur: ["SK"], name: "SINP", long: "Saskatchewan Immigrant Nominee Program", calc: ["/tools/calculators/saskatchewan/", "Saskatchewan SINP points calculator"],
    title: "SINP Draws 2026: Latest Saskatchewan EOI Draws", what: "Saskatchewan Immigrant Nominee Program Expression of Interest draws published by the Government of Saskatchewan" },
  { slug: "new-brunswick", jur: ["NB"], name: "New Brunswick", long: "New Brunswick Provincial Nominee Program and Atlantic Immigration Program", calc: ["/tools/calculators/new-brunswick/", "New Brunswick eligibility checker"],
    title: "New Brunswick PNP Draws 2026: Latest NBPNP & AIP Invitations", what: "New Brunswick invitation and selection rounds published by the Government of New Brunswick" },
  { slug: "newfoundland-labrador", jur: ["NL"], name: "Newfoundland and Labrador", long: "Newfoundland and Labrador Provincial Nominee Program and Atlantic Immigration Program", calc: ["/tools/calculators/newfoundland/", "Newfoundland and Labrador eligibility checker"],
    title: "Newfoundland and Labrador PNP Draws 2026: Latest NLPNP & AIP Invitations", what: "invitations to apply published by the Government of Newfoundland and Labrador" },
  { slug: "quebec-arrima", jur: ["QC"], name: "Québec PSTQ", long: "Québec Skilled Worker Selection Program (PSTQ) in Arrima", calc: null,
    title: "Québec Arrima Draws 2026: Latest PSTQ Invitations", what: "Québec Skilled Worker Selection Program (PSTQ) invitations in Arrima published by the Government of Québec" },
  { slug: "nova-scotia", jur: ["NS"], name: "Nova Scotia", long: "Nova Scotia Nominee Program", calc: ["/tools/calculators/nova-scotia/", "Nova Scotia eligibility checker"],
    title: "Nova Scotia Nominee Program Draws 2026: Latest NSNP Invitations", what: "Nova Scotia Nominee Program invitations published by the Government of Nova Scotia" },
  { slug: "pei", jur: ["PE"], name: "PEI PNP", long: "Prince Edward Island Provincial Nominee Program", calc: ["/tools/calculators/pei/", "PEI PNP eligibility checker"],
    title: "PEI PNP Draws 2026: Latest Prince Edward Island EOI Draws", what: "Prince Edward Island Expression of Interest draws published by the Government of PEI" },
  { slug: "yukon", jur: ["YT"], name: "Yukon Nominee Program", long: "Yukon Nominee Program", calc: ["/tools/calculators/yukon/", "Yukon Nominee Program calculator"],
    title: "Yukon Nominee Program Draws 2026: Latest YNP Intakes", what: "Yukon Nominee Program intakes published by the Government of Yukon" },
  { slug: "northwest-territories", jur: ["NT"], name: "NWT Nominee Program", long: "Northwest Territories Nominee Program", calc: ["/tools/calculators/northwest-territories/", "NWT Nominee Program calculator"],
    title: "NWT Nominee Program Draws 2026: Latest Employer Driven EOI Draws", what: "Northwest Territories Employer Driven stream Expression of Interest draws published by the Government of the Northwest Territories" },
  { slug: "rcip-fcip", jur: ["RCIP"], name: "RCIP and FCIP", long: "Rural Community Immigration Pilot and Francophone Community Immigration Pilot", calc: ["/tools/calculators/rcip/", "RCIP calculator"],
    title: "RCIP & FCIP Draws 2026: Latest Community Draws & Scores", what: "Rural and Francophone Community Immigration Pilot draws published by the participating communities" },
];
const BY = new Map(GROUPS.map((g) => [g.slug, g]));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : esc(d || ""); };
const fmtTime = (iso) => { if (!iso) return ""; try { return new Date(iso).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "medium", timeStyle: "short" }) + " Mountain time"; } catch { return iso; } };
const num = (v) => { const n = parseInt(String(v == null ? "" : v).replace(/[^\d]/g, ""), 10); return Number.isFinite(n) ? n : null; };
const score = (d) => (d.score == null || d.score === "" ? "—" : esc(d.score) + (d.scoreLabel && d.scoreLabel !== "CRS" ? ` <small>${esc(d.scoreLabel)}</small>` : ""));
const invites = (d) => (d.invites == null || d.invites === "" ? "—" : esc(d.invites));
const safeUrl = (u) => (/^https:\/\//i.test(String(u || "")) ? String(u) : "");

async function load(request, env) {
  const auto = await autoDraws(request, env);
  const since = new Date(Date.now() - 745 * 864e5).toISOString().slice(0, 10);
  const draws = merge(auto, await edits(env), false).filter((d) => d.date >= since && d.date <= "9999");
  return { draws, sources: auto.sources || [], updated: auto.updated, checked: auto.checked };
}

function table(rows, showProgram) {
  return `<div class="tw"><table class="dt"><thead><tr><th>Date</th>${showProgram ? "<th>Program</th>" : ""}<th>Stream or category</th><th class="n">Invitations</th><th class="n">Lowest score</th><th>Source</th></tr></thead><tbody>
${rows.map((d) => `<tr><td style="white-space:nowrap">${fmtDate(d.date)}</td>${showProgram ? `<td>${esc(d.program)}</td>` : ""}<td>${esc(d.stream || "")}${d.note ? `<br><span class="muted">${esc(d.note)}</span>` : ""}</td><td class="n">${invites(d)}</td><td class="n">${score(d)}</td><td>${safeUrl(d.source) ? `<a href="${esc(safeUrl(d.source))}" rel="nofollow noopener" target="_blank">Official page</a>` : ""}</td></tr>`).join("\n")}
</tbody></table></div>`;
}

function latestByStream(rows, months) {
  const since = new Date(Date.now() - months * 30.5 * 864e5).toISOString().slice(0, 10);
  const seen = new Map();
  for (const d of rows) if (d.date >= since) { const k = (d.program + "|" + (d.stream || "")).toLowerCase(); if (!seen.has(k)) seen.set(k, d); }
  return [...seen.values()];
}

function sourcesList(sources, g) {
  const list = sources.filter((s) => g.jur.includes(s.jur) && safeUrl(s.url));
  if (!list.length) return "";
  return `<section><h2>Official sources</h2><p class="muted">We read these government and community pages three times a day (8 am, 2 pm and 8 pm Mountain time) and list only what they publish.</p>
<ul class="prose">${list.map((s) => `<li><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.name)}</a>${s.checked ? ` <span class="muted">· last read ${esc(fmtTime(s.checked))}</span>` : ""}</li>`).join("")}</ul></section>`;
}

const ctas = (g) => `<section><h2>Check where you stand</h2><div class="cta">${g && g.calc ? `<a class="btn" href="${g.calc[0]}">${esc(g.calc[1])}</a>` : `<a class="btn" href="/tools/calculators/">Immigration calculators</a>`}<a class="btn sm" href="/noc/">Look up your NOC code</a><a class="btn sm" href="/tools/profile-scanner/">Profile Scanner</a><a class="btn sm" href="/apply/">Create a free profile</a></div></section>`;

export function renderGroup(g, data) {
  const rows = data.draws.filter((d) => g.jur.includes(d.jur));
  const latest = rows[0];
  const year = new Date().getUTCFullYear();
  const thisYear = rows.filter((d) => String(d.date).startsWith(String(year)));
  const invYear = thisYear.reduce((s, d) => s + (num(d.invites) || 0), 0);
  const byStream = latestByStream(rows, 12);
  const desc = latest
    ? `Every ${g.name} draw from official sources, updated three times a day. Latest: ${fmtDate(latest.date)}${latest.stream ? ", " + latest.stream : ""}${latest.invites ? ", " + latest.invites + " invitations" : ""}${latest.score != null && latest.score !== "" ? ", lowest score " + latest.score : ""}.`
    : `${g.name} draws from official sources, updated three times a day. No draws from the last two years are on record yet from the official sources we read.`;
  const kpis = latest ? `<div class="kpis">
<div class="kpi"><small>Latest draw</small><b>${fmtDate(latest.date)}</b></div>
<div class="kpi"><small>Lowest score in it</small><b>${score(latest)}</b></div>
<div class="kpi"><small>Invitations in it</small><b>${invites(latest)}</b></div>
<div class="kpi"><small>Draws in ${year}</small><b>${thisYear.length}</b></div>
${invYear ? `<div class="kpi"><small>Invitations in ${year}</small><b>${invYear.toLocaleString("en-CA")}</b></div>` : ""}
</div><p class="muted" style="margin-top:8px">Latest stream: ${esc(latest.stream || "not stated")}. Lists checked ${esc(fmtTime(data.checked || data.updated))}.</p>` : "";
  const body = `${kpis}
${byStream.length > 1 ? `<section><h2>Latest draw for each stream (last 12 months)</h2>${table(byStream, false)}</section>` : ""}
<section><h2>All ${esc(g.name)} draws in the last two years</h2>
${rows.length ? table(rows, g.jur.includes("RCIP") || g.jur.includes("NB") || g.jur.includes("NL")) : `<p>We don't have any ${esc(g.name)} draws from the last two years on record yet. Some programs announce intakes instead of numbered draws, and some publish results in a way we can't read automatically. Please check the official page below.</p>`}</section>
${sourcesList(data.sources, g)}
${ctas(g)}
<section class="prose"><h2>About this page</h2><p>This page lists the ${esc(g.what)}. "Lowest score" is the score of the last person invited in that round, as the official page reports it. A score above a past cut-off does not guarantee an invitation, and programs can change their rules at any time. Always confirm on the official page before you act.</p>
<p>See draws for <a href="/draws/">every program in one place</a>.</p></section>`;
  const ld = rows.length ? [{ "@type": "Dataset", name: `${g.name} draws`, description: desc, url: `${SITE}/draws/${g.slug}/`, creator: { "@id": `${SITE}/#org` },
    isAccessibleForFree: true, temporalCoverage: `${rows[rows.length - 1].date}/${rows[0].date}`, dateModified: data.checked || data.updated || undefined,
    isBasedOn: data.sources.filter((s) => g.jur.includes(s.jur) && safeUrl(s.url)).map((s) => s.url) }] : [];
  return page({ path: `/draws/${g.slug}/`, title: `${g.title} | WorkerPool`, desc, h1: `${g.name} draws`, eyebrow: "Official sources · updated 3 times a day",
    lede: `Every ${esc(g.long)} draw, date by date, with the number of invitations and the lowest score invited.`,
    crumbs: [["Home", "/"], ["Latest draws", "/draws/"], [`${g.name} draws`, `/draws/${g.slug}/`]], body, ld, modified: data.checked || data.updated, noindex: !rows.length });
}

export function renderHub(data) {
  const lines = GROUPS.map((g) => ({ g, d: data.draws.find((x) => g.jur.includes(x.jur)) }));
  const recent = data.draws.slice(0, 25);
  const desc = "Latest Express Entry, provincial nominee (BC PNP, AAIP, OINP, MPNP, SINP and more), Québec and RCIP/FCIP draws in one place, from official sources, updated three times a day.";
  const body = `<section><h2>Latest draw in each program</h2><div class="tw"><table class="dt"><thead><tr><th>Program</th><th>Latest draw</th><th>Stream or category</th><th class="n">Invitations</th><th class="n">Lowest score</th></tr></thead><tbody>
${lines.map(({ g, d }) => `<tr><td><a href="/draws/${g.slug}/">${esc(g.name)}</a></td>${d ? `<td style="white-space:nowrap">${fmtDate(d.date)}</td><td>${esc(d.stream || "")}</td><td class="n">${invites(d)}</td><td class="n">${score(d)}</td>` : `<td colspan="4" class="muted">None on record yet</td>`}</tr>`).join("\n")}
</tbody></table></div><p class="muted" style="margin-top:8px">Lists checked ${esc(fmtTime(data.checked || data.updated))}.</p></section>
<section><h2>The 25 most recent draws in Canada</h2>${table(recent, true)}</section>
${ctas(null)}
<section class="prose"><h2>About these lists</h2><p>WorkerPool reads the official IRCC, provincial and community pages three times a day and lists every published round with its date, number of invitations and lowest score invited. Each row links to the official page it came from. A score above a past cut-off does not guarantee an invitation. Always confirm on the official page before you act.</p></section>`;
  return page({ path: "/draws/", title: "Latest Canada Immigration Draws 2026: Express Entry, PNP & RCIP | WorkerPool", desc, h1: "Latest draws in Canada",
    eyebrow: "Official sources · updated 3 times a day", lede: "Express Entry, every provincial nominee program, Québec and the RCIP and FCIP communities, in one place.",
    crumbs: [["Home", "/"], ["Latest draws", "/draws/"]], body,
    ld: [{ "@type": "ItemList", name: "Immigration draw pages", itemListElement: GROUPS.map((g, i) => ({ "@type": "ListItem", position: i + 1, name: `${g.name} draws`, url: `${SITE}/draws/${g.slug}/` })) }],
    modified: data.checked || data.updated });
}

const html = (body, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": status === 200 ? "public, max-age=600" : "no-store" } });

export async function serve(context, slug) {
  const { request, env } = context;
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  const url = new URL(request.url);
  if (!url.pathname.endsWith("/")) return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 301);
  const g = slug ? BY.get(slug) : null;
  if (slug && !g) return html(page({ path: url.pathname, title: "Page not found | WorkerPool", desc: "This draws page doesn't exist.", h1: "Page not found", noindex: true,
    body: `<p>We don't have a draws page at this address. See <a href="/draws/">all the latest draws</a>.</p>` }), 404);
  let cache = null, key = null;
  try { cache = caches.default; key = new Request(url.origin + url.pathname, { method: "GET" }); const hit = await cache.match(key); if (hit) return hit; } catch { cache = null; }
  const data = await load(request, env);
  const res = html(g ? renderGroup(g, data) : renderHub(data));
  if (cache) { try { context.waitUntil(cache.put(key, res.clone())); } catch {} }
  return res;
}
