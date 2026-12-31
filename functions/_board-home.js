import { collection } from "./_explorer.js";
import { toolbar, toolsHome } from "./_board-tools.js";
import { listingCard } from "../assets/board-listings.js";
import { PORTALS, searchJobs } from "./_jobs.js";

const copy = {
  youth: ["Youth jobs in Canada", "Find Canadian jobs for youth ages 15 to 30. Compare pay, hours and experience requirements.", "For ages 15 to 30"],
  newcomer: ["Newcomer jobs in Canada", "Search Canadian jobs for newcomers and immigrants by city, job title or occupation code.", "Newcomer Jobs Pool"],
  aboriginal: ["Indigenous jobs in Canada", "Explore Canadian jobs for First Nations, Inuit and Métis job seekers.", "Aboriginal Jobs Pool"],
  jobsforall: ["Jobs across Canada", "Compare openings by city, province and pay. Find a role close to home or plan your next move.", "National job board"]
};

export async function boardHome(res, context, slug) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.pathname !== "/" || res.status !== 200 ||
      !res.headers.get("content-type")?.includes("text/html")) return res;
  const [heading, intro, audience] = copy[slug];
  const banner = `<section class="hero billboard">
    <div><p class="eyebrow">${audience}</p><h1>${heading}</h1><p class="lead">${intro}</p></div>
    <img src="/assets/boards/${slug}.webp" alt="" fetchpriority="high" width="960" height="${slug === "youth" ? 1341 : 640}">
  </section>`;
  let html = (await res.text())
    .replace(/<title>.*?<\/title>/, `<title>${heading} | ${PORTALS[slug].name}</title>`)
    .replace(/<meta name="description" [^>]*>/, `<meta name="description" content="${intro}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${heading} | ${PORTALS[slug].name}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${intro}">`)
    .replace(/<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${heading} | ${PORTALS[slug].name}">`)
    .replace(/<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${intro}">`)
    .replace(/<section class="hero">[\s\S]*?<\/section>/, banner)
    .replace('<nav>', '<button type="button" id="menuToggle" aria-controls="boardNav" aria-expanded="false">Menu</button><nav id="boardNav">')
    .replace("Job seeker sign in", "Sign in")
    .replace("Create seeker account", "Create account")
    .replace('<h2>Search jobs</h2>', '')
    .replace('<p id="count">Live jobs on this board</p>', '')
    .replace('<form id="find">','<form id="find" role="search" aria-label="Search jobs">')
    .replace('<div class="cards" id="results">', toolbar + '<div class="resultTitle"><h2>Job openings</h2><span id="count" role="status"></span></div><div class="cards" id="results">')
    .replace('<meta property="og:title"', `<meta property="og:image" content="https://${PORTALS[slug].host}/assets/boards/${slug}.webp"><meta property="og:title"`)
    .replace(/<a class="brand" href="\.\/">[^<]+<\/a>/, `<a class="brand" href="./">${PORTALS[slug].name}</a>`)
    .replace('<div class="grid">', toolsHome(slug) + '<div class="grid">')
    .replace("We email you about your application only.", "Job alerts are optional and require email confirmation.")
    .replace("We email people about an application or an ad they posted.", "We email about applications, postings and confirmed job alerts.")
    .replace("</body>", '<script type="module" src="/assets/board-tools.js?v=4"></script></body>')
    .replace("</head>", '<link rel="stylesheet" href="/assets/board-list.css?v=2"></head>')
    .replace("</head>", '<link rel="stylesheet" href="/assets/board-tools.css?v=3"></head>')
    .replace("</footer>", '<a href="/browse/">Browse jobs by place and type</a> <a href="/admin/" rel="nofollow">Board admin</a></footer>')
    .replace('<div class="cards" id="results">', '<p class="browseLink"><a href="/browse/">Browse jobs by province, city, job type and occupation →</a></p><div class="cards" id="results">')
    
    .replace('<div class="filters">', '<div class="refine"><details><summary>More filters</summary><div class="filters">')
    .replace('</form>', '</details><button type="reset" class="ghost">Clear filters</button></div></form>')
    .replace("Post on this board", "Hiring? Post a job")
    .replace(/One poster account can post[^<]*/, "A network listing shares one ad across four sites. ESDC may count similar sites together as one recruitment method. Each additional online method needs distinct value and a different audience.")
    .replace('<h2>What this board is</h2>', '<h2>Before you post</h2><p>Include a full business address, public hiring contact, all work locations, pay increases, bonuses and benefits where applicable. Confirm every imported field before paying.</p>');
  try {
    const result = await searchJobs(env, new URL("/", url), request);
    if (result.jobs.length) {
      const home = "https://" + PORTALS[slug].host + "/";
      const links = result.jobs.map(job=>({name:[job.title,job.city,job.province].filter(Boolean).join(" · "),url:home+"jobs/"+encodeURIComponent(job.id)}));
      html = html.replace(/<noscript>.*?<\/noscript>/, () => result.jobs.map(listingCard).join(""))
        .replace("</head>",()=>collection(heading,home,links)+"</head>");
    }
  } catch { /* The client can still load listings if the initial lookup fails. */ }
  const headers = new Headers(res.headers);
  for (const key of ["content-length", "content-encoding", "etag", "last-modified"]) headers.delete(key);
  headers.set("cache-control", "no-store");
  return new Response(html, { headers });
}
