import { toolbar, toolsHome } from "./_board-tools.js";
import { listingCard } from "../assets/board-listings.js";
import { PORTALS, searchJobs } from "./_jobs.js";

const copy = {
  youth: ["Youth jobs in Canada", "Looking for your first job? Compare pay and weekly hours. Check the experience section before you apply."],
  newcomer: ["Jobs for newcomers to Canada", "Search by city or occupation. Check the language and education requirements and whether you are authorized to work in Canada."],
  aboriginal: ["Indigenous jobs in Canada", "Explore opportunities for First Nations, Inuit and Métis job seekers. Compare locations and pay, then contact the employer about travel or relocation."],
  jobsforall: ["Find jobs across Canada", "Compare Canadian job openings by province, city and hourly pay. Search by job title, employer or NOC code."]
};

export async function boardHome(res, context, slug) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.pathname !== "/" || res.status !== 200 ||
      !res.headers.get("content-type")?.includes("text/html")) return res;
  const [heading, intro] = copy[slug];
  let html = (await res.text())
    .replace(/<title>.*?<\/title>/, `<title>${heading} | ${PORTALS[slug].name}</title>`)
    .replace(/<meta name="description" [^>]*>/, `<meta name="description" content="${intro}">`)
    .replace(/<h1>.*?<\/h1>/, `<h1>${heading}</h1>`)
    .replace(/<p class="lead">.*?<\/p>/, `<p class="lead">${intro}</p>`)
    .replace('<section class="panel" id="jobs">', toolbar + '<section class="panel" id="jobs">')
    .replace('<div class="grid">', toolsHome(slug) + '<div class="grid">')
    .replace("We email you about your application only.", "Job alerts are optional and require email confirmation.")
    .replace("We email people about an application or an ad they posted.", "We email about applications, postings and confirmed job alerts.")
    .replace("</body>", '<script type="module" src="/assets/board-tools.js?v=3"></script></body>')
    .replace("</head>", '<link rel="stylesheet" href="/assets/board-list.css?v=2"></head>')
    .replace("</head>", '<link rel="stylesheet" href="/assets/board-tools.css?v=2"></head>')
    .replace("job-portal.js?v=8", "job-portal.js?v=11")
    .replace('<p id="count">', '<p id="count" role="status">')
    .replace('<div class="filters">', '<details><summary>More filters · Pay, job type, NOC and TEER</summary><div class="filters">')
    .replace('</form>', '</details><button type="reset" class="ghost">Clear filters</button></form>')
    .replace("Post on this board", "Single job posting · <span data-live=\"adOne\">$6</span> CAD")
    .replace(/One poster account can post[^<]*/, "A network listing shares one ad across four sites. ESDC may count similar sites together as one recruitment method. Each additional online method needs distinct value and a different audience.")
    .replace('<h2>What this board is</h2>', '<h2>Before you post</h2><p>Include a full business address, public hiring contact, all work locations, pay increases, bonuses and benefits where applicable. Confirm every imported field before paying.</p>');
  try {
    const result = await searchJobs(env, new URL("/", url), request);
    if (result.jobs.length) html = html.replace(/<noscript>.*?<\/noscript>/, () => result.jobs.map(listingCard).join(""));
  } catch { /* The client can still load listings if the initial lookup fails. */ }
  const headers = new Headers(res.headers);
  for (const key of ["content-length", "content-encoding", "etag", "last-modified"]) headers.delete(key);
  headers.set("cache-control", "no-store");
  return new Response(html, { headers });
}
