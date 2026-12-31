/* Browse pages on each board's own domain: jobs by province, city, job type and occupation (NOC), plus a /browse/ hub.
   These are the pages people find from searches like "cook jobs in Calgary" or "part-time jobs in Alberta". Each lists the
   board's current ads for that place or kind of job, links to the narrower and related pages, and carries breadcrumb and
   item-list data for search engines. A page with no current ads still answers (with links onward) but asks not to be indexed,
   and only pages with ads go in the board's sitemap (browseSitemapUrls).
     /browse/                         every province, city, job type and occupation with current ads
     /jobs-in/<province>/             e.g. /jobs-in/alberta/
     /jobs-in/<province>/<city>/      e.g. /jobs-in/alberta/calgary/
     /job-type/<type>/                full-time, part-time, permanent, temporary, seasonal
     /occupation/<noc>/               e.g. /occupation/63200/ (the 5-digit NOC 2021 code) */
import { PORTALS, PROVINCES, escapeHtml as esc } from "../assets/job-check.js";
import { listingCard } from "../assets/board-listings.js";
import { collection } from "./_explorer.js";

export const slugify = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const PROV_BY_SLUG = Object.fromEntries(Object.entries(PROVINCES).map(([code, name]) => [slugify(name), code]));
const TYPES = {
  "full-time": { label: "Full-time", sql: "employment_type = 'full-time'" },
  "part-time": { label: "Part-time", sql: "employment_type = 'part-time'" },
  permanent: { label: "Permanent", sql: "permanence = 'permanent'" },
  temporary: { label: "Temporary", sql: "permanence = 'temporary'" },
  seasonal: { label: "Seasonal", sql: "permanence = 'seasonal'" },
};
// How each board describes its audience in a sentence ("… for youth ages 15 to 30").
const FOR = {
  youth: "for youth ages 15 to 30", newcomer: "for newcomers to Canada", aboriginal: "for First Nations, Inuit and Métis job seekers", jobsforall: "across Canada",
};
const AUDIENCE = {
  newcomer: "If you trained outside Canada, search by the duties you performed. Canadian employers may use a different job title for the same work. Check whether a provincial licence is required before you apply.",
  youth: "Read the hours, start date and experience requested on each ad. For a first job, school projects, volunteer work and team responsibilities can show the same skills.",
  aboriginal: "Confirm the work site, travel and accommodation on each ad. Local First Nations, Inuit and Métis employment offices can also help with training and applications.",
  jobsforall: "Compare hourly pay and guaranteed weekly hours, then check local transport and housing if the job is in another city.",
};
const clipDesc = (s) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length <= 160 ? t : t.slice(0, 159).replace(/\s+\S*$/, "") + "…"; };

export function matchBrowse(pathname) {
  const p = String(pathname || "").replace(/\/+$/, "") + "/";
  if (p === "/browse/") return { kind: "hub" };
  let m = p.match(/^\/jobs-in\/([a-z-]+)\/(?:([a-z0-9-]+)\/)?$/);
  if (m && PROV_BY_SLUG[m[1]]) return m[2] ? { kind: "city", prov: PROV_BY_SLUG[m[1]], city: m[2] } : { kind: "province", prov: PROV_BY_SLUG[m[1]] };
  m = p.match(/^\/job-type\/([a-z-]+)\/$/);
  if (m && TYPES[m[1]]) return { kind: "type", type: m[1] };
  m = p.match(/^\/occupation\/(\d{5})\/$/);
  if (m) return { kind: "noc", noc: m[1] };
  return null;
}

const live = (slug) => ({ where: "portal_slug = ?1 AND status = 'active' AND expires_at > ?2", binds: [slug, new Date().toISOString()] });
const COLS = "id, promotion, title, company_name, city, province, noc, teer, employment_type, permanence, hours_week, wage_amount, wage_unit, published_at";

async function facets(env, slug) {
  const { where, binds } = live(slug);
  const rows = (await env.DB.prepare(`SELECT city, province, noc, title, employment_type, permanence FROM jn_jobs WHERE ${where} LIMIT 5000`).bind(...binds).all()).results || [];
  const provinces = new Map(), cities = new Map(), types = new Map(), nocs = new Map();
  const bump = (map, key, value) => { const e = map.get(key) || { ...value, n: 0 }; e.n++; map.set(key, e); };
  for (const r of rows) {
    const code = String(r.province || "").toUpperCase();
    if (PROVINCES[code]) {
      bump(provinces, code, { code, name: PROVINCES[code] });
      if (r.city && slugify(r.city)) bump(cities, code + "/" + slugify(r.city), { code, city: String(r.city).trim(), slug: slugify(r.city) });
    }
    for (const [key, t] of Object.entries(TYPES)) if (key === r.employment_type || key === r.permanence) bump(types, key, { key, label: t.label });
    if (/^\d{5}$/.test(r.noc || "")) { const e = nocs.get(r.noc) || { noc: r.noc, titles: {}, n: 0 }; e.n++; e.titles[r.title] = (e.titles[r.title] || 0) + 1; nocs.set(r.noc, e); }
  }
  for (const e of nocs.values()) e.title = Object.entries(e.titles).sort((a, b) => b[1] - a[1])[0][0];
  const byCount = (a, b) => b.n - a.n || String(a.name || a.city || a.label || a.title).localeCompare(String(b.name || b.city || b.label || b.title));
  return { total: rows.length, provinces: [...provinces.values()].sort(byCount), cities: [...cities.values()].sort(byCount), types: [...types.values()].sort(byCount), nocs: [...nocs.values()].sort(byCount) };
}

const provPath = (code) => `/jobs-in/${slugify(PROVINCES[code])}/`;
const cityPath = (code, city) => `${provPath(code)}${slugify(city)}/`;
const linkList = (items, href, label) => items.length ? `<ul class="browse-links">${items.map((i) => `<li><a href="${esc(href(i))}">${esc(label(i))}</a> <span>${i.n}</span></li>`).join("")}</ul>` : "";

/* The page for one browse address. layout is the board's page layout from functions/_jobs.js. */
export async function browsePage(env, slug, route, layout) {
  const portal = PORTALS[slug];
  const origin = `https://${portal.host}`, home = origin + "/";
  const f = await facets(env, slug);
  const crumbs = [[portal.name, home]];
  let title, h1, intro, where = "", binds = [], related = "", path;
  const { where: base, binds: baseBinds } = live(slug);

  if (route.kind === "hub") {
    path = "/browse/";
    title = `Browse jobs ${FOR[slug]}`;
    h1 = "Browse jobs";
    intro = `${f.total} current job${f.total === 1 ? "" : "s"} on ${portal.name}, ${FOR[slug]}. Browse by province, city, job type and occupation.`;
    crumbs.push(["Browse jobs", origin + path]);
    const sections = [
      ["By province", linkList(f.provinces, (p) => provPath(p.code), (p) => p.name)],
      ["By city", linkList(f.cities.slice(0, 60), (c) => cityPath(c.code, c.city), (c) => `${c.city}, ${c.code}`)],
      ["By job type", linkList(f.types, (t) => `/job-type/${t.key}/`, (t) => t.label)],
      ["By occupation", linkList(f.nocs.slice(0, 60), (o) => `/occupation/${o.noc}/`, (o) => `${o.title} (NOC ${o.noc})`)],
    ].filter(([, html]) => html);
    const main = `<main class="wrap browse"><p class="crumb"><a href="${esc(home)}">${esc(portal.name)}</a> › Browse jobs</p>
      <h1>${esc(h1)}</h1><p class="lead">${esc(intro)}</p>
      ${sections.length ? sections.map(([h, html]) => `<section><h2>${h}</h2>${html}</section>`).join("") : `<p>No jobs are posted right now. <a href="${esc(home)}">Back to ${esc(portal.name)}</a></p>`}
      <p><a class="btn" href="${esc(home)}#post">Hiring? Post a job</a></p></main>`;
    return page(layout, portal, home, title, main, crumbs, [], f.total === 0, intro, origin + path);
  }

  if (route.kind === "province" || route.kind === "city") {
    const pname = PROVINCES[route.prov];
    where = "UPPER(province) = ?3"; binds = [route.prov];
    path = provPath(route.prov);
    crumbs.push(["Browse jobs", origin + "/browse/"], [`Jobs in ${pname}`, origin + path]);
    if (route.kind === "city") {
      const c = f.cities.find((x) => x.code === route.prov && x.slug === route.city);
      const cityName = c ? c.city : route.city.replace(/-/g, " ").replace(/\b\w/g, (x) => x.toUpperCase());
      // Match the city by its slug, so "St. John's", "St Johns" and "st-johns" are the same page.
      const names = [...new Set((await env.DB.prepare(`SELECT DISTINCT city FROM jn_jobs WHERE ${base} AND UPPER(province) = ?3`).bind(...baseBinds, route.prov).all()).results.map((r) => r.city).filter((n) => slugify(n) === route.city))];
      where += names.length ? ` AND city IN (${names.map((_, i) => "?" + (4 + i)).join(",")})` : " AND 0";
      binds.push(...names);
      path = cityPath(route.prov, cityName);
      crumbs.push([cityName, origin + path]);
      title = `${cityName} jobs ${FOR[slug]}`;
      h1 = `Jobs in ${cityName}, ${pname}`;
    } else {
      title = `${pname} jobs ${FOR[slug]}`;
      h1 = `Jobs in ${pname}`;
      related = linkList(f.cities.filter((c) => c.code === route.prov), (c) => cityPath(c.code, c.city), (c) => c.city);
      if (related) related = `<section><h2>Cities in ${esc(pname)}</h2>${related}</section>`;
    }
    const others = linkList(f.provinces.filter((p) => p.code !== route.prov), (p) => provPath(p.code), (p) => p.name);
    if (others) related += `<section><h2>Other provinces</h2>${others}</section>`;
  } else if (route.kind === "type") {
    const t = TYPES[route.type];
    where = t.sql; path = `/job-type/${route.type}/`;
    title = `${t.label} jobs ${FOR[slug]}`;
    h1 = `${t.label} jobs`;
    crumbs.push(["Browse jobs", origin + "/browse/"], [h1, origin + path]);
    const others = linkList(f.types.filter((x) => x.key !== route.type), (x) => `/job-type/${x.key}/`, (x) => `${x.label} jobs`);
    if (others) related = `<section><h2>Other job types</h2>${others}</section>`;
  } else if (route.kind === "noc") {
    const o = f.nocs.find((x) => x.noc === route.noc);
    where = "noc = ?3"; binds = [route.noc]; path = `/occupation/${route.noc}/`;
    const name = o ? o.title : `NOC ${route.noc}`;
    title = `${name} jobs ${FOR[slug]}`;
    h1 = `${name} jobs`;
    crumbs.push(["Browse jobs", origin + "/browse/"], [`${name} (NOC ${route.noc})`, origin + path]);
    const others = linkList(f.nocs.filter((x) => x.noc !== route.noc).slice(0, 30), (x) => `/occupation/${x.noc}/`, (x) => x.title);
    if (others) related = `<section><h2>Other occupations</h2>${others}</section>`;
  }

  const jobs = (await env.DB.prepare(`SELECT ${COLS} FROM jn_jobs WHERE ${base} AND ${where} ORDER BY published_at DESC, id LIMIT 100`).bind(...baseBinds, ...binds).all()).results || [];
  const n = jobs.length;
  intro = n
    ? `${n} current ${h1.toLowerCase()} on ${portal.name}, ${FOR[slug]}. Each ad lists the employer, pay, hours and how to apply.`
    : `There are no current jobs here on ${portal.name}. Browse other places and job types below, or set up an email alert on the home page.`;
  const about = AUDIENCE[slug] || "";
  const main = `<main class="wrap browse"><p class="crumb">${crumbs.map(([n, u], i) => i === crumbs.length - 1 ? esc(n) : `<a href="${esc(u)}">${esc(n)}</a>`).join(" › ")}</p>
    <h1>${esc(h1)}</h1><p class="lead">${esc(intro)}</p>
    ${about ? `<p>${esc(about)}</p>` : ""}
    ${jobs.length ? `<div class="cards">${jobs.map(listingCard).join("")}</div>` : ""}
    ${related}
    <p><a href="/browse/">All browse pages</a> · <a class="btn" href="${esc(home)}#post">Hiring? Post a job</a></p></main>`;
  const desc = clipDesc(`${h1} ${FOR[slug]}. ${n} current opening${n === 1 ? "" : "s"} on ${portal.name}, with pay, hours and how to apply.`);
  return page(layout, portal, home, title, main, crumbs, jobs.map((j) => ({ name: [j.title, j.city, j.province].filter(Boolean).join(" · "), url: `${origin}/jobs/${encodeURIComponent(j.id)}` })), n < 2, desc, origin + path);
}

function page(layout, portal, home, title, main, crumbs, items, noindex, description, canonical) {
  const breadcrumb = `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: crumbs.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })) }).replace(/</g, "\\u003c")}</script>`;
  const ld = breadcrumb + (items.length ? collection(title, canonical, items) : "");
  const style = `<style>.browse .browse-links{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:8px 18px}.browse .browse-links span{color:var(--muted,#5a696b);font-size:.85em}.browse section{margin:22px 0}.browse .listing{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;overflow-wrap:anywhere}.browse .listing span:not(.rate){grid-column:1/-1}@media(max-width:760px){.browse .listing{grid-template-columns:minmax(0,1fr)}}</style>`;
  return new Response(layout(portal, home, title, style + main, ld, noindex, description, canonical), {
    status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", ...(noindex ? { "x-robots-tag": "noindex" } : {}) } });
}

// Browse addresses with current ads, for the board's sitemap.
export async function browseSitemapUrls(env, slug) {
  const origin = `https://${PORTALS[slug].host}`;
  const f = await facets(env, slug);
  if (!f.total) return [];
  return [`${origin}/browse/`,
    ...f.provinces.filter((p) => p.n >= 2).map((p) => origin + provPath(p.code)),
    ...f.cities.filter((c) => c.n >= 2).map((c) => origin + cityPath(c.code, c.city)),
    ...f.types.filter((t) => t.n >= 2).map((t) => `${origin}/job-type/${t.key}/`),
    ...f.nocs.filter((o) => o.n >= 2).map((o) => `${origin}/occupation/${o.noc}/`)];
}
