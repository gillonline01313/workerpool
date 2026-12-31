import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { handleJobs, applyCheckout, publishGroup } from "../../functions/_jobs.js";
import { onRequest } from "../../functions/_middleware.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  const api = {
    prepare(sql) {
      const make = (args) => ({
        async run() {
          const info = db.prepare(sql).run(...args);
          return { success: true, meta: { changes: info.changes ?? 0 } };
        },
        async first() {
          return db.prepare(sql).get(...args) || null;
        },
        async all() {
          return { results: db.prepare(sql).all(...args) };
        },
      });
      const stmt = make([]);
      stmt.bind = (...args) => make(args);
      return stmt;
    },
  };
  return api;
}

function memoryR2() {
  const files = new Map();
  return {
    files,
    async put(key, buf) { files.set(key, buf); },
    async get(key) { const buf = files.get(key); return buf ? { body: buf } : null; },
    async delete(key) { files.delete(key); },
  };
}

const good = {
  company_name: "Harbour Cafe Ltd.",
  business_address: "10 Water Street, Halifax, Nova Scotia",
  title: "Cook",
  duties: "Prepare lunch and dinner service, follow recipes, and clean the kitchen at the end of each shift. Keep food safety records.",
  employment_type: "full-time",
  permanence: "permanent",
  hours_week: 40,
  language: "English",
  wage_amount: 22.5,
  wage_unit: "hour",
  benefits: "None",
  city: "Halifax",
  province: "NS",
  contact_email: "jobs@harbour.example",
  education: "Secondary school",
  experience: "1 year of kitchen experience",
  noc: "63200",
  teer: "3",
  stream: "low",
};

function env() {
  return { DB: d1(), RESUMES: memoryR2(), ADMIN_KEY: "test-admin-key" };
}

async function call(env, path, { method = "GET", json, cookie, host = "workerpool.ca" } = {}) {
  // A normal phone browser, so analytics count these visits as people (functions/_bots.js).
  const headers = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1" };
  if (cookie) headers.cookie = cookie;
  if (json) headers["content-type"] = "application/json";
  const res = await handleJobs(new Request("https://" + host + path, { method, headers, body: json ? JSON.stringify(json) : undefined }), env);
  const text = await res.text();
  let body = {};
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  return { status: res.status, body, cookie: res.headers.get("set-cookie") || "", text };
}

function token(setCookie, name) {
  const m = setCookie.match(new RegExp(name + "=([^;]+)"));
  return m ? name + "=" + m[1] : "";
}

test("employer can save, is blocked until the ad is complete, and a paid session publishes every board", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada Poster", email: "ada@cafe.example", password: "correct horse" } });
  assert.equal(up.body.ok, true, up.body.error);
  const cookie = token(up.cookie, "wp_jne");
  const bad = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["youth", "newcomer"], fields: { title: "Cook", stream: "low" } } });
  assert.equal(bad.body.ok, true);
  assert.equal(bad.body.check.canPublish, false);
  assert.equal(bad.body.quote.cents, 1999);
  assert.equal(bad.body.quote.portals.length, 4);
  const payBlocked = await call(e, "/api/jobs/checkout", { method: "POST", cookie, json: { group_id: bad.body.group_id, acknowledgeWarnings: true, return_path: "/job-network/" } });
  assert.equal(payBlocked.status, 400);

  const saved = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { group_id: bad.body.group_id, portals: ["youth", "newcomer"], fields: { ...good, stream: "low" }, acknowledgeWarnings: true } });
  assert.equal(saved.body.ok, true, saved.body.error);
  assert.equal(saved.body.check.canPublish, true);
  const noStripe = await call(e, "/api/jobs/checkout", { method: "POST", cookie, json: { group_id: saved.body.group_id, acknowledgeWarnings: true, return_path: "/job-network/" } });
  assert.equal(noStripe.status, 503);

  const orderId = "order-1";
  await e.DB.prepare(`INSERT INTO jn_orders (id, employer_id, kind, amount_cents, currency, portals, group_id, status, created) VALUES (?1,?2,'ad',1200,'cad',?3,?4,'pending',?5)`)
    .bind(orderId, up.body.employer.id, JSON.stringify(saved.body.quote.portals), saved.body.group_id, new Date().toISOString()).run();
  const done = await applyCheckout(e, {
    id: "cs_test_publish", payment_status: "paid", amount_subtotal: 1200,
    metadata: { product: "job-network", kind: "ad", order_id: orderId, employer_id: up.body.employer.id },
  });
  assert.equal(done.ok, true);
  const published = (await e.DB.prepare("SELECT portal_slug, published_at, status FROM jn_jobs WHERE group_id=?1").bind(saved.body.group_id).all()).results;
  // Ads run 1 year unless the poster picks 6 or 3 months.
  const lengths = (await e.DB.prepare("SELECT duration_days, published_at, expires_at FROM jn_jobs WHERE group_id=?1").bind(saved.body.group_id).all()).results;
  for (const r of lengths) {
    assert.equal(r.duration_days, 365);
    assert.equal(Math.round((Date.parse(r.expires_at) - Date.parse(r.published_at)) / 864e5), 365);
  }
  assert.deepEqual(published.map(j => j.portal_slug).sort(), ["aboriginal","jobsforall","newcomer","youth"]);
  assert.ok(published.every(j => j.status === "active" && j.published_at === published[0].published_at));
  const list = await call(e, "/api/jobs/list?portal=youth");
  assert.equal(list.body.total, 1);
  assert.equal(list.body.jobs[0].title, "Cook");
  const again = await applyCheckout(e, { id: "cs_test_publish", payment_status: "paid", amount_subtotal: 1200, metadata: { product: "job-network", kind: "ad", order_id: orderId, employer_id: up.body.employer.id } });
  assert.equal(again.already, true);
});

test("a portal host can only post on that board, and seeker accounts are separate", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", host: "youthjobspool.ca", json: { name: "Sam", email: "sam@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const saved = await call(e, "/api/jobs/save", { method: "POST", host: "youthjobspool.ca", cookie, json: { portals: ["youth", "newcomer", "jobsforall"], fields: good } });
  assert.deepEqual(saved.body.quote.portals, ["youth"]);
  assert.equal(saved.body.quote.cents, 999);
  const s1 = await call(e, "/api/jobs/seeker/signup", { method: "POST", host: "youthjobspool.ca", json: { portal: "youth", name: "Jules", email: "jules@example.com", password: "correct horse" } });
  const s2 = await call(e, "/api/jobs/seeker/signup", { method: "POST", host: "newcomerjobspool.ca", json: { portal: "newcomer", name: "Jules", email: "jules@example.com", password: "correct horse" } });
  assert.equal(s1.body.ok, true, s1.body.error);
  assert.equal(s2.body.ok, true, s2.body.error);
  const youthCookie = token(s1.cookie, "wp_jns");
  const me = await call(e, "/api/jobs/seeker/me?portal=newcomer", { cookie: youthCookie, host: "workerpool.ca" });
  assert.equal(me.body.seeker, null);
});

test("applying stores the resume and the recruitment record lists it", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada2@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const saved = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["youth"], fields: good } });
  await publishGroup(e, saved.body.group_id, "ad");
  const seeker = await call(e, "/api/jobs/seeker/signup", { method: "POST", json: { portal: "youth", name: "Jules Applicant", email: "apply@example.com", password: "correct horse" } });
  const form = () => {
    const fd = new FormData();
    fd.set("portal", "youth");
    fd.set("job_id", saved.body.ids.youth);
    fd.set("consent", "yes");
    fd.set("resume", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a])], "cv.pdf", { type: "application/pdf" }));
    return fd;
  };
  const res = await handleJobs(new Request("https://youthjobspool.ca/api/jobs/apply", { method: "POST", body: form(), headers: { cookie: token(seeker.cookie, "wp_jns") } }), e);
  const applied = await res.json();
  assert.equal(applied.ok, true, applied.error);
  const refused = await handleJobs(new Request("https://youthjobspool.ca/api/jobs/apply", { method: "POST", body: form(), headers: { cookie: token(seeker.cookie, "wp_jns") } }), e);
  const second = await refused.json();
  assert.equal(second.ok, false);
  const cert = await handleJobs(new Request("https://workerpool.ca/api/jobs/certificate?group=" + saved.body.group_id, { headers: { cookie } }), e);
  const html = await cert.text();
  assert.equal(cert.status, 200);
  assert.match(html, /https:\/\/youthjobspool\.ca\/jobs\//);
  assert.match(html, /365 consecutive days \(1 year\)/);
  assert.match(html, /Jules Applicant/);
  assert.match(html, /not an LMIA/);
  const page = await onRequest({
    request: new Request("https://youthjobspool.ca/jobs/" + saved.body.ids.youth),
    env: e,
    next() { throw new Error("job page should not fall through"); },
  });
  const jobHtml = await page.text();
  assert.match(jobHtml, /application\/ld\+json/);
  assert.match(jobHtml, /JobPosting/);
  assert.match(jobHtml, /Cook/);
  const home = await onRequest({
    request: new Request("https://workerpool.ca/admin/"),
    env: e,
    next: () => new Response("admin", { status: 200 }),
  });
  assert.equal(await home.text(), "admin");
});

test("quick apply needs only a CV, an email and consent; the ad links the employer's email", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada9@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const saved = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["youth"], fields: good } });
  await publishGroup(e, saved.body.group_id, "ad");
  const id = saved.body.ids.youth;
  const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
  const quick = async (fields, ua = UA) => {
    const fd = new FormData();
    fd.set("job_id", id); fd.set("consent", "yes");
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    if (!("noFile" in fields)) fd.set("resume", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a])], "cv.pdf", { type: "application/pdf" }));
    const res = await handleJobs(new Request("https://youthjobspool.ca/api/jobs/quick-apply", { method: "POST", body: fd, headers: { "user-agent": ua } }), e);
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await quick({ email: "not-an-email" })).body.ok, false);
  assert.equal((await quick({ email: "mia@example.com", consent: "no" })).body.ok, false);
  assert.equal((await quick({ email: "mia@example.com", noFile: "1" })).body.ok, false);
  assert.equal((await quick({ email: "mia@example.com" }, "curl/8.0")).status, 403);
  const sent = await quick({ email: "Mia@Example.com" });
  assert.equal(sent.body.ok, true, sent.body.error);
  assert.equal((await quick({ email: "mia@example.com" })).body.ok, false, "same email can't apply twice to one job");
  const row = await e.DB.prepare("SELECT seeker_id, name, email, resume_key FROM jn_applications").first();
  assert.equal(row.seeker_id, null); assert.equal(row.email, "mia@example.com"); assert.equal(row.name, "mia"); assert.ok(row.resume_key);
  const page = await onRequest({ request: new Request("https://youthjobspool.ca/jobs/" + id), env: e, next() { throw new Error("no fall through"); } });
  const html = await page.text();
  assert.match(html, /href="mailto:jobs@harbour\.example\?subject=/);
  assert.match(html, /#quick=/);
  assert.match(html, /Quick apply, no account/);
});

test("seeker sign-up keeps the phone number; sign-in needs only email and password", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/seeker/signup", { method: "POST", json: { portal: "youth", name: "Lee", phone: "403-555-0100", email: "lee@example.com", password: "correct horse" } });
  assert.equal(up.body.seeker.phone, "403-555-0100");
  const signin = await call(e, "/api/jobs/seeker/login", { method: "POST", json: { portal: "youth", email: "lee@example.com", password: "correct horse" } });
  assert.equal(signin.body.ok, true, signin.body.error);
});

test("admin sees distinct company names and can remove an ad", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada3@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["jobsforall"], fields: { ...good, stream: "high", wage_amount: 40, company_name: "Harbour Cafe Ltd." } } });
  for (const [chosen, days] of [["91", 91], ["182", 182], ["999", 365], [undefined, 365]]) {
    const r = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["jobsforall"], fields: { ...good, stream: "high", wage_amount: 40, duration_days: chosen } } });
    assert.equal((await e.DB.prepare("SELECT duration_days FROM jn_jobs WHERE group_id=?1").bind(r.body.group_id).first()).duration_days, days, String(chosen));
  }
  await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["jobsforall"], fields: { ...good, stream: "high", wage_amount: 40, company_name: "Northline Logistics Inc." } } });
  const no = await call(e, "/api/jobs/admin/overview");
  assert.equal(no.status, 401);
  const overview = await call(e, "/api/jobs/admin/overview", { headers: { "x-admin-key": "test-admin-key" } });
  // call() doesn't pass extra headers. Use handleJobs directly.
  assert.equal(overview.status, 401);
  const res = await handleJobs(new Request("https://workerpool.ca/api/jobs/admin/overview", { headers: { "x-admin-key": "test-admin-key" } }), e);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.posters.length, 1);
  assert.equal(body.posters[0].distinct_companies, 2);
  assert.deepEqual(body.posters[0].companies, ["Harbour Cafe Ltd.", "Northline Logistics Inc."]);
  const job = body.jobs.find((j) => j.company_name === "Harbour Cafe Ltd.");
  await e.DB.prepare(`UPDATE jn_jobs SET status = 'active', published_at = ?1, expires_at = ?2 WHERE id = ?3`)
    .bind(new Date().toISOString(), new Date(Date.now() + 864e5).toISOString(), job.id).run();
  const mod = await handleJobs(new Request("https://workerpool.ca/api/jobs/admin/moderate", { method: "POST", headers: { "content-type": "application/json", "x-admin-key": "test-admin-key" }, body: JSON.stringify({ id: job.id, status: "removed" }) }), e);
  const modBody = await mod.json();
  assert.equal(modBody.ok, true);
  const gone = await call(e, "/api/jobs/list?portal=jobsforall");
  assert.equal(gone.body.total, 0);
});

test("yearly plan publishes without a per-ad charge", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada4@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const orderId = "sub-1";
  await e.DB.prepare(`INSERT INTO jn_orders (id, employer_id, kind, amount_cents, currency, portals, sub_scope, status, created) VALUES (?1,?2,'sub',45000,'cad',?3,'network','pending',?4)`)
    .bind(orderId, up.body.employer.id, JSON.stringify(["newcomer", "youth", "aboriginal", "jobsforall"]), new Date().toISOString()).run();
  const end = Math.floor(Date.now() / 1000) + 86400 * 300;
  const sub = await applyCheckout(e, { id: "cs_test_sub", payment_status: "paid", mode: "subscription", amount_subtotal: 45000, subscription: "sub_123", subscription_period_end: end, customer: "cus_123", metadata: { product: "job-network", kind: "sub", order_id: orderId, employer_id: up.body.employer.id } });
  assert.equal(sub.ok, true);
  const saved = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["youth", "newcomer"], fields: good, acknowledgeWarnings: true } });
  const pub = await call(e, "/api/jobs/checkout", { method: "POST", cookie, json: { group_id: saved.body.group_id, acknowledgeWarnings: true, return_path: "/job-network/" } });
  assert.equal(pub.body.published, true, pub.body.error);
  assert.equal(pub.body.via, "subscription");
});

test("board homes link live jobs in HTML and exclude other boards and expired ads", async () => {
  const { readFile } = await import("node:fs/promises");
  const e = env();
  await call(e, "/api/jobs/list?portal=youth");
  const { PORTALS } = await import("../../functions/_jobs.js");
  for (const [slug, portal] of Object.entries(PORTALS)) {
    const url = "https://" + portal.host + "/";
    for (const [key, end] of [["open","2099"],["closed","2020"]]) {
      await e.DB.prepare("INSERT INTO jn_jobs (id,group_id,employer_id,portal_slug,title,status,expires_at,created,stream,duration_days,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(key + slug, "g", "e", slug, "Cook <test>", "active", end + "-01-01", "2026-01-01","low",56,"2026-01-01").run();
    }
    e.ASSETS = { fetch: async () => new Response(await readFile(new URL("../../portals/" + slug + "/index.html", import.meta.url)), {headers:{"content-type":"text/html"}}) };
    const res = await onRequest({request:new Request(url),env:e,next:()=>new Response("fallback")});
    const html = await res.text();
    assert.ok(html.includes('href="/jobs/open' + slug + '"'));
    assert.equal(html.match(/href="\/jobs\//g).length, 1);
    assert.ok(html.includes("Cook &lt;test&gt;"));
    assert.ok(html.includes("Clear filters"));
    assert.ok(html.includes(`src="/assets/boards/${slug}.webp"`));
    assert.equal(html.includes('src="/assets/boards/workerpool.webp"'), false);
    assert.match(html, /"@type":"Organization"/);
    assert.match(html, /"@type":"WebSite"/);
    assert.match(html, /og:title/);
  }
});

test("board checks reject imported headings, missing contacts and city-only addresses", async () => {
  const {boardAdIssue} = await import("../../assets/board-listings.js");
  assert.equal(boardAdIssue(good), "");
  assert.match(boardAdIssue({...good, experience:"JOB POSTING ADVERTISED"}), /experience/);
  assert.match(boardAdIssue({...good, contact_email:"", contact_phone:""}), /public/);
  assert.match(boardAdIssue({...good, business_address:good.city}), /address/);
});

test("all optional details survive network publication and can be cleared on all four boards", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method:"POST", json:{name:"Hiring",email:"jobs@cafe.example",password:"correct horse"} });
  const cookie = token(up.cookie,"wp_jne");
  const extras = {
    vacancies:"3", start_date:"2027-01-01", bank_number:"12345", workplace:"Hybrid",
    schedule:"Days <weekends>", overtime:"Time and a half", incentives:"Annual bonus",
    eligibility:"Authorized to work in Canada", licences:"Food safety", deadline:"2026-12-31",
    logo:"https://cafe.example/logo.png", website:"https://cafe.example/"
  };
  const save = (values,group_id) => call(e,"/api/jobs/save",{method:"POST",cookie,json:{
    fields:{...good, extras:values},group_id,edit:!!group_id,portals:["youth","newcomer"],acknowledgeWarnings:true
  }});
  assert.equal((await save({website:"javascript:alert(1)"})).status,400);
  const saved = await save(extras);
  const group = saved.body.group_id;
  assert.ok(group,saved.body.error);
  await publishGroup(e, group, "sub");
  const read = async () => (await call(e,"/api/jobs/ad?group="+group,{cookie})).body.fields.extras;
  assert.deepEqual(await read(), extras);
  const {PORTALS} = await import("../../functions/_jobs.js");
  const rows = (await e.DB.prepare("SELECT id,portal_slug FROM jn_jobs WHERE group_id=?1").bind(group).all()).results;
  assert.equal(rows.length,4);
  const page = async row => (await onRequest({env:e,request:new Request("https://"+PORTALS[row.portal_slug].host+"/jobs/"+row.id)})).text();
  for (const row of rows) {
    const html = await page(row);
    for (const val of Object.values(extras)) assert.ok(html.includes(val.replace("<","&lt;").replace(">","&gt;")),val);
    assert.ok(html.includes('"totalJobOpenings":3'));
  }
  assert.equal((await save({},group)).status,200);
  assert.deepEqual(await read(),{});
  for (const row of rows) assert.doesNotMatch(await page(row),/Additional job details|totalJobOpenings/);
});

test("placements require admin, profiles separate clients, and owners see board-specific metrics",async()=>{
  const e=env(), host="youthjobspool.ca";
  const signup=async email=>token((await call(e,"/api/jobs/employer/signup",{method:"POST",json:{name:"Company",email,password:"correct horse"}})).cookie,"wp_jne");
  const cookie=await signup("hire@jobs.example");
  async function post(company_name) {
    const r=await call(e,"/api/jobs/save",{host,cookie,method:"POST",json:{fields:{...good,company_name}}});
    await publishGroup(e,r.body.group_id,"sub");
    return (await e.DB.prepare("SELECT id FROM jn_jobs WHERE group_id=?1").bind(r.body.group_id).first()).id;
  }
  const first=await post("North Cafe"), second=await post("South Cafe");
  const place = key=>handleJobs(new Request("https://workerpool.ca/api/jobs/admin/placement",{method:"POST",headers:{"content-type":"application/json","x-admin-key":key},body:JSON.stringify({id:first,promotion:"Sponsored"})}),e);
  assert.equal((await place("invalid")).status,401);
  assert.equal((await place(e.ADMIN_KEY)).status,200);
  const top=(await call(e,"/api/jobs/list",{host})).body.jobs[0];
  assert.equal(top.id,first);
  assert.equal(top.promotion,"Sponsored");
  const profile=await (await onRequest({env:e,request:new Request("https://"+host+"/employers/"+first)})).text();
  assert.match(profile,/North Cafe/);
  assert.doesNotMatch(profile,/South Cafe|hire@jobs/);
  for (const id of ["visit001","visit002"]) await call(e,"/api/jobs/collect",{host,method:"POST",json:{id,vid:"reader123",path:"/jobs/"+first}});
  const jobs=(await call(e,"/api/jobs/mine",{cookie})).body.jobs;
  assert.equal(jobs.find(j=>j.id===first).visitors,1);
  assert.equal(jobs.find(j=>j.id===first).views,2);
  assert.equal(jobs.find(j=>j.id===second).views,0);
  assert.equal((await call(e,"/api/jobs/mine",{cookie:await signup("other@jobs.example")})).body.jobs.length,0);
});

test("alerts require consent and confirmation, scope matches, prevent repeat mail and honour unsubscribe",async()=>{
  const e=env(), host="youthjobspool.ca";
  const {alertRequest,digest}=await import("../../functions/_board-alerts.js");
  const {ok,fail}=await import("../../functions/_jobs.js");
  const email="test@candidate.example";
  await call(e,"/api/jobs/seeker/signup",{method:"POST",host,json:{email,name:"Test",password:"correct horse"}});
  const user=await e.DB.prepare("SELECT * FROM jn_seekers WHERE email=?1").bind(email).first();
  const out=[], mail=async(env,to,subject,text)=>{out.push(text);return true;};
  e.RESEND_API_KEY="mock"; e.JOB_ALERT_ADDRESS="Test address"; e.JOB_ALERT_SECRET="test";
  const act=data=>alertRequest(e,"youth",user,data,ok,fail,mail);
  assert.equal((await act({action:"subscribe"})).status,400);
  await act({action:"subscribe",consent:true,keyword:"Cook",city:"Halifax"});
  assert.equal(await digest(e,mail),0);
  const token=out[0].match(/#confirm=([\w-]+)/)[1];
  assert.equal((await act({action:"confirm",token})).status,200);
  await e.DB.prepare("UPDATE jn_alerts SET due='2000',cursor='2000'").run();
  for(const [id,slug,title] of [["yes","youth","Cook"],["wrong","newcomer","Cook"],["other","youth","Server"]])
    await e.DB.prepare("INSERT INTO jn_jobs(id,group_id,employer_id,portal_slug,title,company_name,city,stream,duration_days,status,published_at,expires_at,created,updated) VALUES(?1,'g','e',?2,?3,'Example','Halifax','low',56,'active','2020','2099','2020','2020')").bind(id,slug,title).run();
  assert.equal(await digest(e,mail),1);
  assert.match(out[1],/jobs\/yes/);
  assert.doesNotMatch(out[1],/wrong|other/);
  assert.equal(await digest(e,mail),0);
  await act({action:"stop",token:out[1].match(/#unsubscribe=(\w+)/)[1]});
  assert.equal(await e.DB.prepare("SELECT * FROM jn_alerts").first(),null);
});

test("Pages job alerts use the board identity without a separate cron key and cap delivery checks", async (t) => {
  const e=env();
  const host="jobsforallpool.ca";
  e.RESEND_API_KEY="mock";
  e.JOB_ALERT_ADDRESS="Test address";
  e.JOB_ALERT_TEST_TO="fixed@example.org";
  const sent=[];
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    assert.equal(url,"https://api.resend.com/emails");
    sent.push(JSON.parse(opts.body));
    return Response.json({id:"mock"});
  });
  const check=()=>call(e,"/api/jobs/alerts/check",{host,method:"POST",json:{to:"ignored@example.org"}});
  assert.equal((await check()).body.probe,"accepted");
  assert.equal((await check()).body.probe,"accepted");
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].to,[e.JOB_ALERT_TEST_TO]);
  assert.match(sent[0].from,/info@jobsforallpool.ca/);
  const {runDueAlerts}=await import("../../functions/_board-alerts.js");
  await runDueAlerts(e);
  await runDueAlerts(e);
  assert.equal(sent.length,1);
  assert.ok(await e.DB.prepare("SELECT wake FROM jn_digest_clock").first());
});

test("board passwords, sessions, reports, exports and updates are isolated by host", async () => {
  const e = env();
  const youth = "youthjobspool.ca";
  const password = "a long test password";
  const invoke = (host,route,key,payload) => handleJobs(new Request("https://"+host+"/api/jobs/admin/"+route,{
    method:payload?"POST":"GET", headers:{"x-admin-key":key,"content-type":"application/json"},
    body:JSON.stringify(payload)
  }),e);
  const reset = password => invoke("workerpool.ca","board-password",e.ADMIN_KEY,{portal:"youth",password});
  assert.equal((await reset(password)).status,200);
  assert.equal((await invoke(youth,"login","",{password:"wrong"})).status,401);
  const {token:key} = await (await invoke(youth,"login","",{password})).json();
  assert.ok(key);
  const get = (route,payload) => invoke(youth,route,key,payload);
  for (const host of ["workerpool.ca","newcomerjobspool.ca","aboriginaljobspool.ca","jobsforallpool.ca"])
    assert.equal((await invoke(host,"overview",key)).status,401);
  for (const slug of ["newcomer","youth"]) {
    const date = new Date().toISOString();
    await e.DB.prepare("INSERT INTO jn_jobs(id,group_id,portal_slug,employer_id,title,status,created,updated,stream,duration_days) VALUES (?, 'shared',?, 'emp',?, 'draft',?,?,'low',56)").bind(slug,slug,slug,date,date).run();
    await e.DB.prepare("INSERT INTO jn_visits(id,vid,portal,path,t) VALUES (?,?,?,'/',?)").bind(slug,slug,slug,date).run();
    await e.DB.prepare("INSERT INTO jn_orders(id,employer_id,kind,amount_cents,portals,status,created) VALUES (?,'emp','ad',600,?,'paid',?)").bind(slug,JSON.stringify([slug]),date).run();
  }
  const overview=await (await get("overview")).json();
  assert.equal(overview.revenue_cents,600);
  assert.deepEqual(overview.jobs.map(j=>j.id),["youth"]);
  const stats=await (await get("analytics?portal=newcomer")).json();
  assert.deepEqual(stats.rows.map(r=>r.portal),["youth"]);
  assert.deepEqual(Object.keys(stats.summary.byPortal),["youth"]);
  for(const route of ["jobs","log","applications","inquiries","export/jobs","export/orders","export/employers","export/applications","export/seekers","export/log"]) {
    const res=await get(route+"?portal=newcomer");
    assert.equal(res.status,200,route);
    assert.doesNotMatch(await res.text(),/newcomer/);
  }
  for(const route of ["ad","ads-pdf","resume"]) assert.equal((await get(route+"?id=newcomer")).status,403);
  for(const route of ["moderate","job/delete","job","application","application/delete","placement","plan","promo","board-password","inquiry-reply","analytics-telegram"])
    assert.equal((await get(route,{id:"newcomer"})).status,403,route);
  assert.equal((await get("job",{id:"youth",fields:{title:"Only Youth"},portals:["newcomer"]})).status,200);
  assert.equal((await e.DB.prepare("SELECT title FROM jn_jobs WHERE id='newcomer'").first()).title,"newcomer");
  assert.equal((await reset(password+" changed")).status,200);
  assert.equal((await get("jobs")).status,401);
});

test("posters can download their ads together and individual board copies", async () => {
  const e=env();
  const {PDFDocument}=await import("../../functions/_vendor/pdf-lib.js");
  const up=await call(e,"/api/jobs/employer/signup",{method:"POST",json:{name:"Ada Poster",email:"ada@cafe.example",password:"correct horse"}});
  const cookie=token(up.cookie,"wp_jne");
  const id=(await e.DB.prepare("SELECT id FROM jn_employers").first()).id;
  for (const [job,slug,owner] of [["one","youth",id],["two","newcomer",id],["other","youth","another"]]) {
    await e.DB.prepare("INSERT INTO jn_jobs(id,group_id,portal_slug,employer_id,title,status,created,updated,stream,duration_days) VALUES (?,'group',?,?,?,'draft','2026','2026','low',56)").bind(job,slug,owner,job).run();
  }
  const pdf=(suffix="",host="workerpool.ca",auth=cookie)=>handleJobs(new Request("https://"+host+"/api/jobs/postings.pdf"+suffix,{headers:{cookie:auth}}),e);
  assert.equal((await pdf("","workerpool.ca","")).status,401);
  assert.equal((await pdf("?id=other")).status,404);
  assert.equal((await pdf("?id=two","youthjobspool.ca")).status,404);
  assert.equal((await pdf("","youthjobspool.ca")).status,400);
  for (const [res,count] of [[await pdf(),2],[await pdf("?group=group"),2],[await pdf("?id=one","youthjobspool.ca"),1]]) {
    assert.equal(res.headers.get("content-type"),"application/pdf");
    assert.match(res.headers.get("content-disposition"),/^attachment/);
    assert.equal((await PDFDocument.load(await res.arrayBuffer())).getPageCount(),count);
  }
});

test("board admin replaces the central sign-in only on custom hosts",async()=>{
  const {PORTALS}=await import("../../functions/_jobs.js");
  for(const board of Object.values(PORTALS)){
    const res=await onRequest({request:new Request("https://"+board.host+"/admin/"),env:env()});
    const text=await res.text();
    assert.ok(text.includes(board.name));
    assert.ok(text.includes('data-board="'+board.slug+'"'));
    assert.equal(res.headers.get("x-robots-tag"),"noindex");
  }
});

test("poster logout clears the cookie and invalidates the employer session", async () => {
  const e = env();
  const json = {name:"Test Poster",email:"poster@example.com",password:"sample password"};
  const signed = await call(e,"/api/jobs/employer/signup",{method:"POST",json});
  const cookie = token(signed.cookie,"wp_jne");
  const me = () => call(e,"/api/jobs/employer/me",{cookie});
  const account = (await me()).body.employer;
  assert.equal(account.name,json.name);
  assert.equal(account.email,json.email);
  const out = await call(e,"/api/jobs/employer/logout",{method:"POST",cookie});
  assert.equal(out.body.ok,true);
  assert.match(out.cookie,/Max-Age=0/i);
  assert.equal((await me()).body.employer,null);
  assert.equal((await call(e,"/api/jobs/mine",{cookie})).status,401);
});

test("Explorer groups network postings, excludes private and stale records and links back to the board",async()=>{
  const {onRequestGet}=await import("../../functions/api/explorer.js");
  const {onRequestGet:page}=await import("../../functions/explore/index.js");
  const e=env();
  await call(e,"/api/jobs/list?portal=youth");
  const ctx=path=>({env:e,request:new Request("https://workerpool.ca/"+path)});
  const query=async suffix=>(await onRequestGet(ctx("api/explorer?"+suffix))).json();
  for(const [id,slug,status,end] of [["a","jobsforall","active","2099"],["b","youth","active","2099"],["c","newcomer","draft","2099"],["d","youth","active","2010"]]){
    await e.DB.prepare("INSERT INTO jn_jobs(id,group_id,employer_id,portal_slug,title,city,province,status,created,updated,stream,duration_days,expires_at,contact_email) VALUES (?,?,?,?,?,'Calgary','AB',?,'2026','2026','low',56,?,'secret@test.invalid')").bind(id,id==="b"?"a":id,"emp",slug,"Cook <test>",status,end+"-01-01").run();
  }
  const jobs=await query("kind=jobs&q=cook+calgary&province=AB");
  assert.equal(jobs.items.length,1);
  assert.equal(jobs.items[0].url,"https://jobsforallpool.ca/jobs/a");
  assert.doesNotMatch(JSON.stringify(jobs),/secret|employer_id|group_id/);
  assert.equal((await query("board=youth")).items[0].url,"https://youthjobspool.ca/jobs/b");
  assert.equal((await query("kind=jobs&province=BC")).items.length,0);
  assert.equal((await onRequestGet(ctx("api/explorer?kind=private"))).status,400);
  const html=await (await page(ctx("explore/"))).text();
  assert.match(html,/Cook &lt;test&gt;/);
  assert.match(html,/ItemList/);
  assert.doesNotMatch(html,/Cook <test>/);
  await e.DB.prepare("CREATE TABLE study_schools(id,name,city,province,applyboard,website)").run();
  await e.DB.prepare("CREATE TABLE study_programs(id,school_id,name,level,field,campus,intakes,tuition,months,link,active)").run();
  await e.DB.prepare("INSERT INTO study_schools VALUES(1,'Academy','London','ON',1,'https://school.example/'),(2,'Other','London','ON',0,'')").run();
  for(const [school,active] of [[1,1],[1,0],[2,1]]) await e.DB.prepare("INSERT INTO study_programs VALUES(1,?,'Accounting','diploma','accounting',NULL,NULL,12000,24,'javascript:alert(1)',?)").bind(school,active).run();
  // Study programs are no longer listed: the Student Pool consultant replies instead.
  const programs=await query("kind=study&q=accounting");
  assert.equal(programs.items.length,0);
  assert.match(programs.note,/within 1 working hour/);
  const studyPage=await page(ctx("explore/?kind=study"));
  assert.equal(studyPage.status,301);
  assert.match(studyPage.headers.get("location"),/\/student-pool\/$/);
  assert.ok((await query("kind=tools")).tools.occupation.endsWith("/noc-scanner/"));
});

test("posters download a receipt for each paid order, and only their own", async () => {
  const e = env();
  const {PDFDocument}=await import("../../functions/_vendor/pdf-lib.js");
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada Poster", email: "ada@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const other = token((await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Bo", email: "bo@cafe.example", password: "correct horse" } })).cookie, "wp_jne");
  const id = up.body.employer.id;
  await e.DB.prepare("INSERT INTO jn_jobs(id,group_id,portal_slug,employer_id,title,company_name,city,province,status,created,updated,stream,duration_days,published_at,expires_at) VALUES ('j1','g1','youth',?1,'Cook','Harbour Cafe','Halifax','NS','active','2026','2026','low',365,'2026-12-12T00:00:00Z','2027-12-12T00:00:00Z')").bind(id).run();
  for (const [oid, status, amt] of [["paid-order-1", "paid", 600], ["open-order-2", "pending", 600]])
    await e.DB.prepare("INSERT INTO jn_orders (id, employer_id, kind, amount_cents, currency, portals, group_id, status, created, paid_at, list_cents) VALUES (?1,?2,'ad',?3,'cad','[\"youth\"]','g1',?4,'2026-12-12T00:00:00Z','2026-12-12T00:00:00Z',?3)").bind(oid, id, amt, status).run();
  const mine = await call(e, "/api/jobs/mine", { cookie });
  assert.deepEqual(mine.body.orders.map((o) => [o.id, o.number, o.total_cents]), [["paid-order-1", "JN-PAIDORDE", 600]]);
  const get = (order, c = cookie) => handleJobs(new Request("https://workerpool.ca/api/jobs/receipt.pdf?order=" + order, { headers: { cookie: c } }), e);
  const res = await get("paid-order-1");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("content-disposition"), /receipt-JN-PAIDORDE\.pdf/);
  const doc = await PDFDocument.load(await res.arrayBuffer());
  assert.equal(doc.getPageCount(), 1);
  assert.match(doc.getTitle(), /Receipt JN-PAIDORDE - Youth Jobs Pool/);
  assert.equal((await get("paid-order-1", other)).status, 404); // someone else's
  assert.equal((await get("paid-order-1", "")).status, 401);
  assert.equal((await get("open-order-2")).status, 409); // not paid
});

test("one-click sign-in carries a poster to another board once, on that board only", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada Poster", email: "ada@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const get = (url, c = "") => handleJobs(new Request(url, { headers: c ? { cookie: c } : {} }), e);
  const go = await get("https://workerpool.ca/api/jobs/employer/go?to=youth", cookie);
  assert.equal(go.status, 302);
  const link = new URL(go.headers.get("location"));
  assert.equal(link.origin + link.pathname, "https://youthjobspool.ca/api/jobs/employer/claim");
  const t = link.searchParams.get("t");
  assert.equal(await e.DB.prepare("SELECT COUNT(*) AS n FROM jn_handoffs WHERE token_hash = ?1").bind(t).first().then((r) => r.n), 0); // stored hashed
  assert.equal((await get("https://newcomerjobspool.ca/api/jobs/employer/claim?t=" + t)).headers.get("set-cookie"), null); // wrong board
  const claim = await get("https://youthjobspool.ca/api/jobs/employer/claim?t=" + t);
  assert.equal(claim.status, 302);
  assert.equal(claim.headers.get("location"), "/#post");
  const there = token(claim.headers.get("set-cookie"), "wp_jne");
  assert.ok(there && there !== cookie);
  const me = await call(e, "/api/jobs/employer/me", { cookie: there, host: "youthjobspool.ca" });
  assert.equal(me.body.employer.email, "ada@cafe.example");
  assert.equal((await get("https://youthjobspool.ca/api/jobs/employer/claim?t=" + t)).headers.get("set-cookie"), null); // used once
  // Expired codes don't work; not signed in just opens the site; the same site needs no code.
  const late = new URL((await get("https://workerpool.ca/api/jobs/employer/go?to=jobsforall", cookie)).headers.get("location")).searchParams.get("t");
  await e.DB.prepare("UPDATE jn_handoffs SET expires = '2000-01-01T00:00:00Z'").run();
  assert.equal((await get("https://jobsforallpool.ca/api/jobs/employer/claim?t=" + late)).headers.get("set-cookie"), null);
  assert.equal((await get("https://workerpool.ca/api/jobs/employer/go?to=aboriginal")).headers.get("location"), "https://aboriginaljobspool.ca/#post");
  assert.match((await get("https://youthjobspool.ca/api/jobs/employer/go?to=network", there)).headers.get("location"), /^https:\/\/workerpool\.ca\/api\/jobs\/employer\/claim\?t=[A-Za-z0-9_-]{40,}$/);
  assert.equal((await get("https://youthjobspool.ca/api/jobs/employer/go?to=youth", there)).headers.get("location"), "/#post");
  assert.equal((await get("https://workerpool.ca/api/jobs/employer/go?to=elsewhere.example", cookie)).status, 400);
});

test("browse pages list a board's current jobs by province, city, type and occupation, and go in the sitemap", async () => {
  const e = env();
  await call(e, "/api/jobs/list?portal=youth");
  const add = (id, city, prov, noc, title, type, status = "active") => e.DB.prepare("INSERT INTO jn_jobs(id,group_id,employer_id,portal_slug,title,company_name,city,province,noc,employment_type,permanence,status,created,updated,stream,duration_days,published_at,expires_at) VALUES (?,'g','emp','youth',?,'Cafe',?,?,?,?,'permanent',?,'2026','2026','low',365,'2026-12-01','2099-01-01')").bind(id, title, city, prov, noc, type, status).run();
  await add("job-aaaa-1", "Calgary", "AB", "63200", "Cook", "full-time");
  await add("job-aaaa-2", "St. John's", "NL", "63200", "Cook", "part-time");
  await add("job-aaaa-3", "Calgary", "AB", "65201", "Food counter attendant", "part-time", "draft"); // not live
  const page = async (path) => { const r = await onRequest({ env: e, request: new Request("https://youthjobspool.ca" + path), next: () => new Response("asset", { status: 404 }) }); return { status: r.status, robots: r.headers.get("x-robots-tag"), html: await r.text() }; };
  const ab = await page("/jobs-in/alberta/");
  assert.equal(ab.status, 200); assert.equal(ab.robots, "noindex");
  assert.match(ab.html, /<h1>Jobs in Alberta<\/h1>/);
  assert.match(ab.html, /\/jobs\/job-aaaa-1/); assert.doesNotMatch(ab.html, /job-aaaa-3|job-aaaa-2/);
  assert.match(ab.html, /BreadcrumbList/); assert.match(ab.html, /href="\/jobs-in\/alberta\/calgary\/"/);
  assert.match(ab.html, /og:title/);
  assert.match((await page("/jobs-in/newfoundland-and-labrador/st-john-s/")).html, /job-aaaa-2/);
  assert.match((await page("/job-type/part-time/")).html, /job-aaaa-2/);
  const occ = await page("/occupation/63200/");
  assert.equal(occ.robots, null);
  assert.match(occ.html, /<h1>Cook jobs<\/h1>/); assert.match(occ.html, /job-aaaa-1/);
  const empty = await page("/jobs-in/quebec/");
  assert.equal(empty.status, 200); assert.equal(empty.robots, "noindex"); assert.match(empty.html, /noindex/);
  const hub = await page("/browse/");
  assert.match(hub.html, /href="\/occupation\/63200\/"/); assert.doesNotMatch(hub.html, /65201/);
  const map = await (await onRequest({ env: e, request: new Request("https://youthjobspool.ca/sitemap.xml") })).text();
  for (const u of ["/browse/", "/occupation/63200/"]) assert.ok(map.includes("https://youthjobspool.ca" + u), u);
  for (const u of ["/jobs-in/alberta/", "/jobs-in/alberta/calgary/", "/job-type/full-time/", "/jobs-in/quebec/"]) assert.ok(!map.includes("https://youthjobspool.ca" + u), u);
  assert.match(map, /\/employers\//);
  const job = await page("/jobs/job-aaaa-1");
  assert.match(job.html, /href="\/jobs-in\/alberta\/calgary\/"/);
});

test("job seekers add a resume profile; posters with a live ad on the board see contact details and the file", async () => {
  const e = env();
  const host = "youthjobspool.ca";
  const seek = await call(e, "/api/jobs/seeker/signup", { method: "POST", host, json: { portal: "youth", name: "Mia Lopez", email: "mia@example.com", password: "correct horse" } });
  const sc = token(seek.cookie, "wp_jns");
  const form = (fields, file) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) for (const x of [].concat(v)) fd.append(k, x); if (file) fd.set("resume", new File([file], "mia.pdf", { type: "application/pdf" })); return fd; };
  const post = (fd) => handleJobs(new Request(`https://${host}/api/jobs/seeker/profile`, { method: "POST", headers: { cookie: sc }, body: fd }), e).then((r) => r.json());
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
  assert.match((await post(form({ headline: "Line cook", desired: "Cook", visible: "yes" }, pdf))).error, /consent/);
  assert.match((await post(form({ headline: "Line cook", desired: "Cook", visible: "yes", consent: "yes" }))).error, /resume file/);
  const saved = await post(form({ headline: "Line cook, 3 years", desired: "Cook", city: "Calgary", province: "AB", years: "3 to 5 years", work_types: ["Full-time", "Bogus"], skills: "grill, prep", visible: "yes", consent: "yes" }, pdf));
  assert.equal(saved.ok, true, saved.error); assert.equal(saved.profile.visible, true); assert.equal(saved.profile.work_types, "Full-time");
  const row = await e.DB.prepare("SELECT consent_text, consent_at FROM jn_profiles").first();
  assert.match(row.consent_text, /Youth Jobs Pool/); assert.ok(row.consent_at);

  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada@cafe.example", password: "correct horse" } });
  const ec = token(up.cookie, "wp_jne");
  const get = (path) => handleJobs(new Request(`https://${host}/api/jobs/${path}`, { headers: { cookie: ec } }), e);
  let list = await (await get("resumes?q=cook")).json();
  assert.equal(list.total, 1); assert.equal(list.access, false);
  assert.equal(list.profiles[0].short_name, "Mia L."); assert.equal(list.profiles[0].email, undefined);
  let view = await (await get("resumes/view?id=" + list.profiles[0].id)).json();
  assert.equal(view.profile.email, undefined); assert.match(view.locked, /live ad/);
  assert.equal((await get("resumes/file?id=" + list.profiles[0].id)).status, 403);
  assert.equal((await handleJobs(new Request(`https://${host}/api/jobs/resumes`), e)).status, 401); // not signed in

  await e.DB.prepare("INSERT INTO jn_jobs(id,group_id,employer_id,portal_slug,title,status,created,updated,stream,duration_days,expires_at) VALUES ('live-ad-1','g',?1,'youth','Cook','active','2026','2026','low',365,'2099-01-01')").bind(up.body.employer.id).run();
  view = await (await get("resumes/view?id=" + list.profiles[0].id)).json();
  assert.equal(view.access, true); assert.equal(view.profile.email, "mia@example.com"); assert.equal(view.profile.name, "Mia Lopez");
  const file = await get("resumes/file?id=" + list.profiles[0].id);
  assert.equal(file.status, 200); assert.match(file.headers.get("content-disposition"), /mia\.pdf/);
  const mine = await (await handleJobs(new Request(`https://${host}/api/jobs/seeker/profile`, { headers: { cookie: sc } }), e)).json();
  assert.equal(mine.views, 1);
  // Other boards don't see it; hiding removes it; deleting the account deletes it
  assert.equal((await (await handleJobs(new Request(`https://newcomerjobspool.ca/api/jobs/resumes`, { headers: { cookie: ec } }), e)).json()).total, 0);
  await post(form({ headline: "Line cook, 3 years", desired: "Cook" }));
  assert.equal((await (await get("resumes")).json()).total, 0);
  await call(e, "/api/jobs/seeker/delete", { method: "POST", host, cookie: sc, json: { portal: "youth", password: "correct horse" } });
  assert.equal((await e.DB.prepare("SELECT COUNT(*) AS n FROM jn_profiles").first()).n, 0);
  assert.equal([...e.RESUMES.files.keys()].filter((k) => k.startsWith("profiles/")).length, 0);
});
