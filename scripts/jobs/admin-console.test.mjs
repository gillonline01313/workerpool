import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { handleJobs, publishGroup } from "../../functions/_jobs.js";
import { discountCents, aggregateVisits } from "../../functions/_jn_admin.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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

async function call(e, path, { method = "GET", json, cookie, host = "workerpool.ca", admin = false, cf } = {}) {
  // A normal phone browser, so analytics count these visits as people (functions/_bots.js).
  const headers = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1" };
  if (cookie) headers.cookie = cookie;
  if (admin) headers["x-admin-key"] = "test-admin-key";
  if (json) headers["content-type"] = "application/json";
  const req = new Request("https://" + host + path, { method, headers, body: json ? JSON.stringify(json) : undefined });
  const sent = cf ? new Proxy(req, { get(t, p, r) { if (p === "cf") return cf; const v = Reflect.get(t, p, r); return typeof v === "function" ? v.bind(t) : v; } }) : req;
  const res = await handleJobs(sent, e);
  const buf = await res.arrayBuffer();
  const text = new TextDecoder().decode(buf);
  let body = {};
  const type = res.headers.get("content-type") || "";
  if (type.includes("json")) { try { body = JSON.parse(text); } catch { body = { raw: text }; } }
  else body = { raw: text, bytes: new Uint8Array(buf) };
  return { status: res.status, body, headers: res.headers, text, cookie: res.headers.get("set-cookie") || "" };
}

function token(setCookie, name) {
  const m = setCookie.match(new RegExp(name + "=([^;]+)"));
  return m ? name + "=" + m[1] : "";
}

const ADMIN = [
  ["GET", "/api/jobs/admin/overview"],
  ["GET", "/api/jobs/admin/jobs"],
  ["POST", "/api/jobs/admin/job"],
  ["POST", "/api/jobs/admin/job/delete"],
  ["POST", "/api/jobs/admin/moderate"],
  ["GET", "/api/jobs/admin/applications"],
  ["POST", "/api/jobs/admin/application"],
  ["POST", "/api/jobs/admin/application/delete"],
  ["GET", "/api/jobs/admin/resume?id=missing"],
  ["GET", "/api/jobs/admin/plans"],
  ["POST", "/api/jobs/admin/plan"],
  ["GET", "/api/jobs/admin/promos"],
  ["POST", "/api/jobs/admin/promo"],
  ["POST", "/api/jobs/admin/promo/delete"],
  ["GET", "/api/jobs/admin/export/jobs"],
  ["GET", "/api/jobs/admin/export/applications"],
  ["GET", "/api/jobs/admin/export/employers"],
  ["GET", "/api/jobs/admin/export/seekers"],
  ["GET", "/api/jobs/admin/export/orders"],
  ["GET", "/api/jobs/admin/analytics"],
  ["GET", "/api/jobs/admin/seekers"],
  ["GET", "/api/jobs/admin/orders"],
  ["GET", "/api/jobs/admin/redemptions"],
];

test("every new admin route rejects a missing or wrong key", async () => {
  const e = env();
  for (const [method, path] of ADMIN) {
    const open = await call(e, path, { method, json: method === "POST" ? {} : undefined });
    assert.equal(open.status, 401, path);
    const wrong = await handleJobs(new Request("https://workerpool.ca" + path, { method, headers: { "x-admin-key": "nope", "content-type": "application/json" }, body: method === "POST" ? "{}" : undefined }), e);
    assert.equal(wrong.status, 401, path);
  }
});

test("admin can edit, pause, approve, export and delete a job", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada-admin@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const saved = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["youth"], fields: good } });
  const id = saved.body.ids.youth;
  const edited = await call(e, "/api/jobs/admin/job", { method: "POST", admin: true, json: { id, title: "Line Cook", city: "Dartmouth", province: "NS", wage_amount: 24, noc: "63200", status: "paused", duration_days: 40 } });
  assert.equal(edited.body.ok, true, edited.body.error);
  assert.equal(edited.body.job.title, "Line Cook");
  assert.equal(edited.body.job.status, "paused");
  assert.equal(edited.body.job.city, "Dartmouth");
  const filtered = await call(e, "/api/jobs/admin/jobs?status=paused&portal=youth&province=NS&noc=63200&company=Harbour", { admin: true });
  assert.equal(filtered.body.jobs.length, 1);
  const hidden = await call(e, "/api/jobs/list?portal=youth");
  assert.equal(hidden.body.total, 0);
  const approved = await call(e, "/api/jobs/admin/moderate", { method: "POST", admin: true, json: { id, action: "approve" } });
  assert.equal(approved.body.status, "active");
  const live = await call(e, "/api/jobs/list?portal=youth");
  assert.equal(live.body.total, 1);
  assert.equal(live.body.jobs[0].title, "Line Cook");
  const csv = await call(e, "/api/jobs/admin/export/jobs?q=Line", { admin: true });
  assert.match(csv.text, /Line Cook/);
  assert.match(csv.headers.get("content-type"), /text\/csv/);
  await call(e, "/api/jobs/admin/job/delete", { method: "POST", admin: true, json: { id } });
  const gone = await call(e, "/api/jobs/admin/jobs?q=Line", { admin: true });
  assert.equal(gone.body.jobs.length, 0);
});

test("admin can read, note, export and delete an application and its CV", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada-cv@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const saved = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["newcomer"], fields: good } });
  await publishGroup(e, saved.body.group_id, "ad");
  const seeker = await call(e, "/api/jobs/seeker/signup", { method: "POST", json: { portal: "newcomer", name: "Jules Applicant", email: "cv@example.com", password: "correct horse" } });
  const fd = new FormData();
  fd.set("portal", "newcomer");
  fd.set("job_id", saved.body.ids.newcomer);
  fd.set("consent", "yes");
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
  fd.set("resume", new File([pdf], "cv.pdf", { type: "application/pdf" }));
  const appliedRes = await handleJobs(new Request("https://newcomerjobspool.ca/api/jobs/apply", { method: "POST", body: fd, headers: { cookie: token(seeker.cookie, "wp_jns") } }), e);
  const applied = await appliedRes.json();
  assert.equal(applied.ok, true, applied.error);
  const list = await call(e, "/api/jobs/admin/applications?portal=newcomer&q=Jules", { admin: true });
  assert.equal(list.body.applications.length, 1);
  const app = list.body.applications[0];
  const locked = await call(e, "/api/jobs/admin/resume?id=" + app.id);
  assert.equal(locked.status, 401);
  const file = await call(e, "/api/jobs/admin/resume?id=" + app.id, { admin: true });
  assert.equal(file.status, 200);
  assert.equal(file.body.bytes[0], 0x25);
  const noted = await call(e, "/api/jobs/admin/application", { method: "POST", admin: true, json: { id: app.id, status: "shortlisted", admin_notes: "Call Tuesday", phone: "902-555-0100" } });
  assert.equal(noted.body.application.status, "shortlisted");
  assert.equal(noted.body.application.admin_notes, "Call Tuesday");
  const csv = await call(e, "/api/jobs/admin/export/applications", { admin: true });
  assert.match(csv.text, /Jules Applicant/);
  assert.match(csv.text, /Call Tuesday/);
  await call(e, "/api/jobs/admin/application/delete", { method: "POST", admin: true, json: { id: app.id } });
  assert.equal(e.RESUMES.files.size, 0);
  const after = await call(e, "/api/jobs/admin/applications", { admin: true });
  assert.equal(after.body.applications.length, 0);
  const seekers = await call(e, "/api/jobs/admin/export/seekers", { admin: true });
  assert.match(seekers.text, /cv@example.com/);
  assert.doesNotMatch(seekers.text, /pass_hash/);
});

test("employer export keeps the silent distinct company count", async () => {
  const e = env();
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada-co@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["jobsforall"], fields: { ...good, stream: "high", wage_amount: 40, company_name: "Harbour Cafe Ltd." } } });
  await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["jobsforall"], fields: { ...good, stream: "high", wage_amount: 40, company_name: "Northline Logistics Inc." } } });
  const csv = await call(e, "/api/jobs/admin/export/employers", { admin: true });
  assert.match(csv.text, /distinct_companies/);
  assert.match(csv.text, /Harbour Cafe Ltd\.; Northline Logistics Inc\./);
  assert.match(csv.text, /"2"/);
});

test("live plan prices and promo codes change checkout, including a free offer", async () => {
  const e = env();
  const price = await call(e, "/api/jobs/admin/plan", { method: "POST", admin: true, json: { id: "ad_all", label: "All 4 boards", description: "Network ad", amount_cents: 1500, active: 1 } });
  assert.equal(price.body.ok, true, price.body.error);
  const up = await call(e, "/api/jobs/employer/signup", { method: "POST", json: { name: "Ada", email: "ada-price@cafe.example", password: "correct horse" } });
  const cookie = token(up.cookie, "wp_jne");
  const saved = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["youth", "newcomer"], fields: good, acknowledgeWarnings: true } });
  assert.equal(saved.body.quote.cents, 1500);
  const half = await call(e, "/api/jobs/admin/promo", { method: "POST", admin: true, json: { code: "HALF", label: "Half off", kind: "percent", amount: 50, auto: 0, plans: ["ad_all"], active: 1 } });
  assert.equal(half.body.ok, true, half.body.error);
  const preview = await call(e, "/api/jobs/promo", { method: "POST", json: { plan_id: "ad_all", code: "half" } });
  assert.equal(preview.body.list_cents, 1500);
  assert.equal(preview.body.discount_cents, 750);
  assert.equal(preview.body.final_cents, 750);
  const pay = await call(e, "/api/jobs/checkout", { method: "POST", cookie, json: { group_id: saved.body.group_id, acknowledgeWarnings: true, promo_code: "HALF", return_path: "/job-network/" } });
  assert.equal(pay.status, 503);
  assert.equal(pay.body.price_cents, 750);
  const expired = await call(e, "/api/jobs/admin/promo", { method: "POST", admin: true, json: { code: "OLD", label: "Old", kind: "percent", amount: 10, ends_at: "2020-01-01T00:00:00.000Z", active: 1 } });
  assert.equal(expired.body.ok, true, expired.body.error);
  const late = await call(e, "/api/jobs/promo", { method: "POST", json: { plan_id: "ad_all", code: "OLD" } });
  assert.equal(late.body.ok, false);
  assert.match(late.body.error, /expired/i);
  const free = await call(e, "/api/jobs/admin/promo", { method: "POST", admin: true, json: { code: "LAUNCH100", label: "Launch", kind: "percent", amount: 100, max_redemptions: 1, active: 1 } });
  assert.equal(free.body.ok, true, free.body.error);
  const again = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["youth"], fields: { ...good, title: "Baker" }, acknowledgeWarnings: true } });
  const zero = await call(e, "/api/jobs/checkout", { method: "POST", cookie, json: { group_id: again.body.group_id, acknowledgeWarnings: true, promo_code: "LAUNCH100", return_path: "/job-network/" } });
  assert.equal(zero.body.ok, true, zero.body.error);
  assert.equal(zero.body.free, true);
  assert.equal(zero.body.published, true);
  const live = await call(e, "/api/jobs/list?portal=youth");
  assert.equal(live.body.jobs.some((j) => j.title === "Baker"), true);
  const third = await call(e, "/api/jobs/save", { method: "POST", cookie, json: { portals: ["youth"], fields: { ...good, title: "Server" }, acknowledgeWarnings: true } });
  const limited = await call(e, "/api/jobs/checkout", { method: "POST", cookie, json: { group_id: third.body.group_id, acknowledgeWarnings: true, promo_code: "LAUNCH100", return_path: "/job-network/" } });
  assert.equal(limited.body.ok, false);
  assert.match(limited.body.error, /limit/i);
  const orders = await call(e, "/api/jobs/admin/export/orders", { admin: true });
  assert.match(orders.text, /LAUNCH100/);
  assert.match(orders.text, /"0"/);
  const fixed = discountCents(1200, { kind: "fixed", amount: 5000 });
  assert.equal(fixed.final_cents, 0);
  assert.equal(discountCents(1200, { kind: "percent", amount: 100 }).final_cents, 0);
});

test("portal analytics record page, geography and board without touching WorkerPool visits", async () => {
  const e = env();
  const youth = await call(e, "/api/jobs/collect", {
    method: "POST", host: "youthjobspool.ca",
    json: { id: "visit0001", vid: "visitor01", page: "home", path: "/", src: "google.com", dev: "Mobile", dur: 12 },
    cf: { country: "CA", region: "Alberta", city: "Calgary" },
  });
  assert.equal(youth.body.ok, true, youth.body.error);
  assert.equal(youth.body.portal, "youth");
  const preview = await call(e, "/api/jobs/collect", {
    method: "POST",
    json: { id: "visit0002", vid: "visitor02", portal: "newcomer", page: "job", path: "/portals/newcomer/jobs/job-12345678", src: "Direct", dev: "Desktop" },
    cf: { country: "CA", region: "Ontario", city: "Toronto" },
  });
  assert.equal(preview.body.portal, "newcomer");
  const mismatch = await call(e, "/api/jobs/collect", {
    method: "POST",
    json: { id: "visit0003", vid: "visitor03", portal: "newcomer", page: "home", path: "/portals/aboriginal/", src: "example.com" },
    cf: { country: "CA", region: "Manitoba", city: "Winnipeg" },
  });
  assert.equal(mismatch.body.portal, "aboriginal");
  await e.DB.prepare(`INSERT INTO jn_visits (id, vid, portal, page, path, t, country, region, city, src, dev, browser) VALUES ('oldvisit01','visitor09','youth','home','/old',?1,'US','California','Oakland','Old','Desktop','Chrome')`)
    .bind(new Date(Date.now() - 40 * 864e5).toISOString()).run();
  const recent = await call(e, "/api/jobs/admin/analytics?portal=all&days=7", { admin: true });
  assert.equal(recent.body.summary.visits, 3);
  assert.equal(recent.body.summary.visitors, 3);
  assert.equal(recent.body.summary.byPortal.youth.visits, 1);
  assert.equal(recent.body.summary.byPortal.newcomer.visits, 1);
  assert.equal(recent.body.summary.byPortal.aboriginal.visits, 1);
  const pages = recent.body.summary.pages.map((p) => p.path);
  assert.ok(pages.includes("/"));
  assert.ok(pages.includes("/portals/newcomer/jobs/job-12345678"));
  assert.deepEqual(recent.body.summary.cities.map((c) => c.name).sort(), ["Calgary", "Toronto", "Winnipeg"]);
  assert.equal(recent.body.summary.countries[0].name, "CA");
  assert.ok(recent.body.summary.regions.some((r) => r.name === "Alberta"));
  assert.ok(recent.body.summary.referrers.some((r) => r.name === "google.com"));
  assert.ok(recent.body.summary.devices.some((d) => d.name === "Mobile"));
  const youthOnly = await call(e, "/api/jobs/admin/analytics?portal=youth&days=7", { admin: true });
  assert.equal(youthOnly.body.summary.visits, 1);
  assert.equal(youthOnly.body.summary.byPortal.aboriginal.visits, 1);
  const folded = aggregateVisits(recent.body.rows);
  assert.equal(folded.visits, 3);
  let visitsMissing = false;
  try { await e.DB.prepare(`SELECT COUNT(*) AS n FROM visits`).all(); } catch { visitsMissing = true; }
  assert.equal(visitsMissing, true);
  const closed = await call(e, "/api/jobs/admin/analytics", {});
  assert.equal(closed.status, 401);
});

test("the four boards use distinct palettes and workerpool stays teal", () => {
  const css = fs.readFileSync(path.join(root, "assets/job-portal.css"), "utf8");
  assert.match(css, /#3f7a72/);
  const palette = { youth:"#4932a5", newcomer:"#00675e", aboriginal:"#8b391a", jobsforall:"#154c93" };
  assert.doesNotMatch(css, /#D80621/i);
  const admin = fs.readFileSync(path.join(root, "admin/index.html"), "utf8");
  assert.match(admin, /#3f7a72/);
  assert.doesNotMatch(admin, /#D80621/);
  const network = fs.readFileSync(path.join(root, "job-network/index.html"), "utf8");
  assert.doesNotMatch(network, /#D80621/);
  assert.match(network, /data-mode="network"/);
  for (const slug of ["newcomer", "youth", "aboriginal", "jobsforall"]) {
    const html = fs.readFileSync(path.join(root, "portals", slug, "index.html"), "utf8");
    assert.ok(css.includes(`[data-portal=${slug}] {--ink:${palette[slug]}`));
    assert.ok(html.includes(`name="theme-color" content="${palette[slug]}"`));
    assert.match(html, /id="about"/);
    assert.match(html, /WorkerPool Group initiative/);
    assert.match(html, /wp-mark\.svg/);
    assert.match(html, /jn-analytics\.js/);
    const hero = html.split('class="hero"')[1].split("</section>")[0];
    assert.doesNotMatch(hero, /WorkerPool/);
  }
  const mark = fs.readFileSync(path.join(root, "assets/wp-mark.svg"), "utf8");
  assert.match(mark, /#3f7a72/);
});
