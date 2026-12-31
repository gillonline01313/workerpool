import { PORTALS, PROVINCES, escapeHtml, jsonLdScript } from "../assets/job-check.js";
import { LEVELS, FIELDS, AB_EVIDENCE, SEED, slug } from "./_study.js";

const root = "https://workerpool.ca";
const boards = Object.values(PORTALS);
const link = path => root + path;
const tools = {
  study:link("/student-pool/"), occupation:link("/tools/noc-scanner/"),
  crs:link("/tools/calculators/express-entry/"), draws:link("/draws/express-entry/"),
  employers: link("/job-network/"), explorer:link("/explore/")
};

function schoolLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol==="https:" && !url.username && !url.password) return url.href;
  } catch {}
  return null;
}

// On first installation the student matching tables may not have been initialized.
// Use only the already public catalogue, never override an existing school or programme.
async function starterPrograms(env,checked,q,province,page) {
  const response=await env.ASSETS.fetch(new Request(root+"/data/study-programs.json"));
  if (!response.ok) throw Error("Catalogue unavailable");
  const catalog=await response.json();
  const schools=new Map();
  for (const [code,entries] of Object.entries(SEED)) for (const [school,,city] of entries) {
    const id=slug(school);
    if (AB_EVIDENCE[id] && (!province || province===code)) schools.set(id,{school,province:code,city});
  }
  const words=q.toLowerCase().split(/\s+/);
  const matches=catalog.programs.filter(p=>{
    const s=schools.get(p.school);
    return s && words.every(w=>[p.name,p.level,p.field,s.school,s.city].join(" ").toLowerCase().includes(w));
  });
  return {kind:"study",checked,catalogDate:catalog.checked,tools,nextPage:matches.length>page*10?page+1:null,
    items:matches.slice((page-1)*10,page*10).map(p=>({...schools.get(p.school),program:p.name,
      field:FIELDS[p.field]||p.field,level:LEVELS[p.level]||p.level,url:schoolLink(p.link)||tools.study}))};
}

export async function explore(env, params) {
  const kind=params.get("kind") || "jobs";
  const q=(params.get("q")||"").trim();
  const province=(params.get("province")||"").toUpperCase();
  const board=params.get("board")||"";
  const page=Number(params.get("page")||1);
  if (!["jobs","study","tools"].includes(kind) || q.length>70 || /[@<>\x00-\x1f]/.test(q) ||
      (province && !Object.hasOwn(PROVINCES,province)) ||
      (board && (kind!=="jobs" || !Object.hasOwn(PORTALS,board))) ||
      !Number.isInteger(page) || page<1 || page>200)
    throw new RangeError("Check the category, province, board and page. Use keywords only.");
  const checked=new Date().toISOString();
  if (kind==="tools") return {checked,kind,tools};
  // Study programs are no longer listed publicly: students send their profile to /student-pool/ and a consultant replies within 1 working hour.
  if (kind==="study") return {checked,kind,items:[],nextPage:null,tools,
    note:"Send your education details through the Student Pool and an education consultant gets back to you with study options within 1 working hour (Monday to Friday, 9 am to 5 pm Mountain Time, except Canadian statutory holidays)."};
  const jobs=kind==="jobs";
  if (!jobs && env.ASSETS) {
    const table=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='study_programs'").first();
    if (!table) return starterPrograms(env,checked,q,province,page);
  }
  const conditions=jobs ? ["status='active'","expires_at > ?","portal_slug IN (?,?,?,?)"] : ["p.active=1","s.applyboard=1"];
  const args=jobs?[checked,...boards.map(b=>b.slug)]:[];
  if (province) { conditions.push((jobs?"province":"s.province")+"=?"); args.push(province); }
  if (board) { conditions.push("portal_slug=?");args.push(board); }
  const cols=jobs ? ["title","company_name","city","noc","employment_type"] : ["p.name","p.level","p.field","s.name","s.city","p.campus"];
  for (const word of q.split(/\s+/).filter(Boolean)) {
    conditions.push("instr(lower("+cols.map(c=>"coalesce("+c+",'')").join("||' '||") +"),lower(?))>0");
    args.push(word);
  }
  const where=conditions.join(" AND ");
  const sql=jobs ? `SELECT id,portal_slug,title,company_name,city,province,noc,wage_amount,wage_unit,employment_type,published_at,expires_at,promotion FROM (
    SELECT id,portal_slug,title,company_name,city,province,noc,wage_amount,wage_unit,employment_type,published_at,expires_at,promotion,
    row_number() OVER (PARTITION BY employer_id,coalesce(nullif(group_id,''),id) ORDER BY CASE WHEN portal_slug='jobsforall' THEN 0 ELSE 1 END,id) AS position
    FROM jn_jobs WHERE ${where}) WHERE position=1 ORDER BY published_at DESC,id`
    : `SELECT p.name AS program,p.level,p.field,p.campus,p.intakes,p.tuition AS annualTuitionCAD,p.months,p.link,s.website,s.name AS school,s.province,s.city
       FROM study_programs p JOIN study_schools s ON s.id=p.school_id WHERE ${where} ORDER BY p.name,s.name,p.id`;
  const {results}=await env.DB.prepare(sql+" LIMIT 11 OFFSET ?").bind(...args,(page-1)*10).all();
  const items=results.slice(0,10).map(row=>{
    if (jobs) {
      const {id,portal_slug,...ad}=row;
      const source=PORTALS[portal_slug];
      return {...ad,board:source.name,url:"https://"+source.host+"/jobs/"+encodeURIComponent(id)};
    }
    const {website,link,...program}=row;
    return {...program,level:LEVELS[row.level]||row.level,field:FIELDS[row.field]||row.field,
      url:schoolLink(link)||schoolLink(website)||tools.study};
  });
  return {checked,kind,items,nextPage:results.length>10 && page<200?page+1:null,tools};
}

export function collection(title,url,items) {
  return jsonLdScript({"@context":"https://schema.org","@type":"CollectionPage",name:title,url,
    mainEntity:{"@type":"ItemList",itemListElement:items.map(({name,url},i)=>({"@type":"ListItem",position:i+1,name,url}))}});
}

export function directory(data,params) {
  const esc = v=>escapeHtml(String(v??""));
  const study=data.kind==="study";
  const query=params.get("q")||"";
  const title=study?"Study programs in Canada":"Jobs across Canada";
  const canonical=tools.explorer+(study?"?kind=study":"");
  const next=new URL(canonical);
  for (const key of ["q","province","board"]) if (params.get(key)) next.searchParams.set(key,params.get(key));
  next.searchParams.set("page",data.nextPage);
  const cards=data.items.map(r=>{
    const details=study?[r.school,r.city,r.province,r.level,r.campus,r.annualTuitionCAD?"CAD $"+r.annualTuitionCAD+" per year":null]:
      [r.company_name,r.city,r.province,r.employment_type,r.wage_amount?"CAD $"+r.wage_amount+" / "+r.wage_unit:null,r.noc?"NOC "+r.noc:null];
    return `<article><small>${esc(study?r.field:[r.promotion,r.board].filter(Boolean).join(" · "))}</small>
    <h2><a href="${esc(r.url)}">${esc(r.title||r.program)} ↗</a></h2>
    <p>${details.filter(Boolean).map(esc).join(" · ")}</p></article>`;
  }).join("");
  const desc = study ? "Browse Canadian programs by subject, institution and province. Compare credentials and follow school links." : "Find current Canadian job postings by city, job title or NOC across four WorkerPool boards. Compare wages and apply directly.";
  return `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title} | WorkerPool Canada</title><link rel="canonical" href="${canonical}">
  <meta name="description" content="${desc}">
  <meta property="og:type" content="website"><meta property="og:site_name" content="WorkerPool"><meta property="og:locale" content="en_CA">
  <meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:url" content="${canonical}">
  <meta property="og:image" content="https://workerpool.ca/assets/og.png"><meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${desc}"><meta name="twitter:image" content="https://workerpool.ca/assets/og.png">
  <link rel="icon" href="/favicon.ico">
  ${query||params.get("province")||params.get("board")||params.has("page")||!cards?'<meta name="robots" content="noindex,follow">':""}
  ${collection(title,canonical,data.items.map(r=>({name:r.title||r.program,url:r.url})))}
  <script type="application/ld+json">${JSON.stringify({"@context":"https://schema.org","@type":"WebPage","name":title,"url":canonical,"description":desc,"isPartOf":{"@type":"WebSite","name":"WorkerPool","url":"https://workerpool.ca/"}}).replace(/</g,"\\u003c")}</script>
  <style>body{font:16px/1.5 system-ui;background:#f3f7f6;color:#152b30;margin:auto;max-width:920px;padding:20px}a,small{color:#23665d;font-weight:650}
  nav,form{display:flex;gap:14px;flex-wrap:wrap;align-items:center}nav{margin-bottom:24px}nav a:first-child{margin-right:auto}h1{line-height:1.1;font-size:clamp(32px,6vw,52px)}
  form,article{padding:18px;background:white;border-radius:18px;border:1px solid #d4e3de;margin:14px 0}h2,p{margin:6px 0}h2{font-size:20px}
  input,select,button{max-width:100%;min-width:0;box-sizing:border-box;padding:13px;font:inherit;border-radius:12px;border:1px solid #a2b9b6;background:white}input{flex:1 1 225px}button{background:#27675f;color:white;cursor:pointer}article{overflow-wrap:anywhere}</style></head>
  <body><nav><a href="/">WorkerPool</a><a href="/explore/">Find jobs</a><a href="/student-pool/">Study</a><a href="/tools/noc-scanner/">NOC Scanner</a></nav>
  <main><h1>${title}</h1><p>${study?'Explore the WorkerPool catalogue. Check current fees, availability and admission requirements with the school. <a href="/student-pool/">Find a study match</a>':'Search four job boards together. Each network posting appears once. <a href="/job-network/">Post a job</a>'}</p>
  <form action="/explore/"><input type="hidden" name="kind" value="${data.kind}"><input type="search" name="q" maxlength="70" aria-label="Search keywords" placeholder="${study?"Subject or school":"Title, city or NOC"}" value="${esc(query)}">
  <select aria-label="Province" name="province"><option value="">All provinces and territories</option>${Object.keys(PROVINCES).map(code=>`<option ${code===params.get("province")?"selected":""}>${code}</option>`).join("")}</select>
  <button>Search</button></form>
  ${cards||'<p>No matches. Try a shorter keyword or <a href="'+canonical+'">clear filters</a>.</p>'}
  ${data.nextPage?`<a href="${esc(next.href)}">Next results →</a>`:""}
  <h2>Explore WorkerPool</h2><nav>${boards.map(b=>`<a href="https://${b.host}/">${b.name}</a>`).join("")}</nav>
  <nav><a href="/lmia-jobs/">LMIA jobs</a><a href="/alberta-jobs/">Alberta jobs</a><a href="/newcomer-jobs/">Newcomer jobs</a><a href="/tools/calculators/express-entry/">CRS calculator</a><a href="/draws/express-entry/">Express Entry draws</a><a href="/privacy/">Privacy</a></nav></main>
  <script>window.WPA_PAGE="explorer"</script><script src="/assets/wpa.js" defer></script></body></html>`;
}
