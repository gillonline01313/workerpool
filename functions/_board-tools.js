import { escapeHtml as esc, PORTALS } from "../assets/job-check.js";
import { listingCard } from "../assets/board-listings.js";
import { storedExtras } from "../assets/ad-extras.js";

const guides = {
  youth: ["First job toolkit", "Build a résumé from school projects, volunteer work or team responsibilities. Describe one task you completed and the result.",
    "Before an interview, write down when you can start, your weekly availability and how you will get home after a late shift.",
    "Explore student and summer jobs", "https://www.jobbank.gc.ca/jeunesse",
    "List training, supervisor support and shifts that fit school schedules. Share the opening with local school career offices."],
  newcomer: ["Working in a new province", "Search for the duties you performed abroad. Canadian employers may use a different job title for the same work.",
    "Check whether a provincial licence is needed. Ask the employer which credentials or assessments they accept before paying for an assessment.",
    "Job Bank resources for newcomers", "https://www.jobbank.gc.ca/findajob/newcomers",
    "Identify required credentials separately from skills you can teach. Share vacancies with local settlement employment programs."],
  aboriginal: ["Training and community employment", "Find a local Indigenous employment service to ask about training, apprenticeships and support for your job search.",
    "For work away from home, confirm the pickup point, rotation schedule, travel costs and accommodation arrangements in writing.",
    "Find an Indigenous skills and training provider", "https://www.canada.ca/en/employment-social-development/programs/indigenous-skills-employment-training/service-delivery-organizations.html",
    "Ask local First Nations, Inuit and Métis employment offices how they prefer to receive vacancies. Describe mentorship and travel support available."],
  jobsforall: ["Compare offers across Canada", "Multiply hourly pay by guaranteed weekly hours to compare gross earnings. Check whether hours vary with the season.",
    "Compare local rents, transport and moving costs. Ask about relocation support and confirm the work site before committing to a move.",
    "Compare wages by region", "https://www.jobbank.gc.ca/trend-analysis/search-wages",
    "Specify the work site and whether remote applicants can live in another province. State any relocation assistance and interview options."]
};

export function toolsHome(slug) {
  const [title,first,second,link,url,tip] = guides[slug];
  return `<section class="guide" id="resources"><div><h2>${title}</h2><p>${first}</p><p>${second}</p><a href="${url}">${link} ↗</a></div>
    <div><h3>For employers</h3><p>${tip}</p><a href="#contact">Ask about featured or sponsored listings</a></div></section>`;
}
export const toolbar = `<nav class="picks" aria-label="Job tools"><button data-list="saved">Saved jobs</button><button data-list="recent">Recently viewed</button><button id="alerts">Email alerts</button><a href="#resources">Career resources</a></nav>
  <section class="panel" id="shelf" hidden></section><div role="status" id="toolStatus"></div>`;

export async function companyPage(env, slug, id, layout) {
  const portal = PORTALS[slug];
  const now = new Date().toISOString();
  const rows = (await env.DB.prepare(`SELECT j.id,j.title,j.company_name,j.city,j.province,j.wage_amount,j.wage_unit,j.noc,j.employment_type,j.hours_week,j.permanence,j.extras_json,j.promotion
    FROM jn_jobs j JOIN jn_jobs source ON source.id=?1 AND j.portal_slug=source.portal_slug
    AND j.employer_id=source.employer_id AND j.company_name=source.company_name
    WHERE j.portal_slug=?2 AND j.status='active' AND j.expires_at>?3 ORDER BY j.published_at DESC,j.id LIMIT 100`).bind(id,slug,now).all()).results;
  if (!rows.length) return new Response("No current openings.", {status:404});
  const home = "https://" + portal.host + "/";
  const name = esc(rows[0].company_name);
  const info = rows.map(storedExtras);
  const site = info.find(v => v.website)?.website;
  const logo = info.find(v => v.logo)?.logo;
  const locations = [...new Set(rows.map(r => [r.city,r.province].filter(Boolean).join(", ")))];
  const main = `<main class="wrap"><section class="hero"><p class="eyebrow">Employer profile</p>
    ${logo ? `<img width="90" referrerpolicy="no-referrer" alt="" src="${esc(logo)}">` : ""}
    <h1>${name}</h1><p>${esc(locations.join(" · "))}</p>
    ${site ? `<a rel="nofollow noreferrer" href="${esc(site)}">Employer website ↗</a>` : ""}</section>
    <h2>Current openings</h2><div class="cards">${rows.map(listingCard).join("")}</div><p><a href="/">Browse all jobs</a></p></main>`;
  return new Response(layout(portal,home,rows[0].company_name+" jobs",main,"",false,
    "Current openings at "+rows[0].company_name,home+"employers/"+rows[0].id),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});
}
