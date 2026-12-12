import test from "node:test";
import assert from "node:assert/strict";
import {
  checkJob, parseJobBankText, normalizeAdPortals, subQuote, defaultPortals, hourlyWage,
  classifyPortalRequest, jobPostingJsonLd, jsonLdScript, PRICES, cleanJobFields, CONSENT_TEXT,
} from "../../assets/job-check.js";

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

test("a complete low-wage ad passes the 12 fields", () => {
  const c = checkJob(good, { portals: ["newcomer", "youth", "aboriginal", "jobsforall"] });
  assert.equal(c.missing, 0);
  assert.equal(c.canPublish, true);
  assert.equal(c.suggestedStream, "low");
  assert.equal(c.items.filter((i) => i.n >= 1 && i.n <= 12).length, 12);
});

test("empty ad is missing the required fields and cannot publish", () => {
  const c = checkJob({ stream: "low" });
  assert.ok(c.missing >= 8);
  assert.equal(c.canPublish, false);
});

test("wage below the provincial threshold cannot be marked high-wage", () => {
  const c = checkJob({ ...good, province: "ON", city: "Toronto", business_address: "1 King St, Toronto, Ontario", stream: "high" }, { portals: ["jobsforall"] });
  const wage = c.items.find((i) => i.id === 7);
  assert.equal(wage.status, "warning");
  assert.equal(wage.action.value, "low");
  assert.equal(c.suggestedStream, "low");
});

test("wage at the Ontario threshold is high-wage", () => {
  const c = checkJob({ ...good, province: "ON", city: "Toronto", business_address: "1 King St, Toronto, Ontario", wage_amount: 36.92, stream: "high" }, { portals: ["jobsforall"] });
  assert.equal(c.items.find((i) => i.id === 7).status, "pass");
  assert.equal(c.suggestedStream, "high");
});

test("annual salary converts to hourly before the stream check", () => {
  const hourly = hourlyWage({ wage_amount: 80000, wage_unit: "year", hours_week: 40 });
  assert.ok(Math.abs(hourly - 80000 / (40 * 52)) < 0.02);
  const c = checkJob({ ...good, province: "ON", city: "Toronto", business_address: "1 King St, Toronto, Ontario", wage_amount: 80000, wage_unit: "year", stream: "low" }, { portals: ["jobsforall"] });
  assert.equal(c.suggestedStream, "high");
});

test("below minimum wage and a non-official language are warnings", () => {
  const c = checkJob({ ...good, province: "AB", city: "Calgary", business_address: "1 Centre St, Calgary, Alberta", wage_amount: 10, language: "Mandarin required" });
  assert.equal(c.items.find((i) => i.id === 7).status, "warning");
  assert.match(c.items.find((i) => i.id === 7).detail, /minimum wage/i);
  assert.equal(c.items.find((i) => i.id === 6).status, "warning");
});

test("TEER 5 with a degree, and a TEER that disagrees with the NOC, are warnings", () => {
  const degree = checkJob({ ...good, noc: "65100", teer: "5", education: "Bachelor's degree required", experience: "No experience required" });
  assert.equal(degree.items.find((i) => i.id === 11).status, "warning");
  const teer = checkJob({ ...good, noc: "63200", teer: "5" });
  const row = teer.items.find((i) => i.id === 12);
  assert.equal(row.status, "warning");
  assert.equal(row.action.value, "3");
});

test("low-wage on only the national board is a warning; high-wage without it is a warning", () => {
  const low = checkJob(good, { portals: ["jobsforall"] });
  assert.equal(low.items.find((i) => i.id === "boards").status, "warning");
  const high = checkJob({ ...good, stream: "high", wage_amount: 40 }, { portals: ["youth"] });
  assert.equal(high.items.find((i) => i.id === "boards").status, "warning");
});

test("pricing is $6 for one board and $12 for more than one, which includes all four", () => {
  assert.deepEqual(normalizeAdPortals(["youth"]), { portals: ["youth"], cents: PRICES.adOne, bundle: false, label: "Youth Jobs Pool only" });
  const all = normalizeAdPortals(["youth", "newcomer"]);
  assert.equal(all.cents, 1200);
  assert.deepEqual(all.portals, ["newcomer", "youth", "aboriginal", "jobsforall"]);
  assert.equal(subQuote("network").cents, 45000);
  assert.equal(subQuote("portal", "youth").cents, 15000);
  assert.deepEqual(defaultPortals("high"), ["jobsforall"]);
  assert.equal(defaultPortals("low").length, 4);
});

test("Job Bank text fills the form fields", () => {
  const text = `Job title: Cook
Employer: Harbour Cafe Ltd.
Location: Halifax, NS
Salary: $22.50 per hour
Hours per week: 40
Employment type: Permanent full-time
Languages: English
Education: Secondary school
Experience: 1 year
Benefits: None
NOC: 63200
Responsibilities
Prepare lunch and dinner service and clean the kitchen at the end of each shift.
How to apply
Email resume to jobs@harbour.example`;
  const parsed = parseJobBankText(text);
  const fields = cleanJobFields(parsed.fields);
  assert.equal(fields.title, "Cook");
  assert.equal(fields.company_name, "Harbour Cafe Ltd.");
  assert.equal(fields.province, "NS");
  assert.equal(fields.city, "Halifax");
  assert.equal(fields.wage_amount, 22.5);
  assert.equal(fields.wage_unit, "hour");
  assert.equal(fields.hours_week, 40);
  assert.equal(fields.noc, "63200");
  assert.equal(fields.teer, "3");
  assert.match(fields.duties, /kitchen/i);
  assert.equal(fields.contact_email, "jobs@harbour.example");
});

test("host routing leaves workerpool.ca alone and catches the four domains", () => {
  for (const path of ["/", "/admin/", "/api/jobs/list", "/partners/", "/apply/", "/tools/wages/", "/portals/youth/", "/job-network/"]) {
    assert.equal(classifyPortalRequest("https://workerpool.ca" + path), null, path);
  }
  assert.equal(classifyPortalRequest("https://www.newcomerjobspool.ca/").type, "asset");
  assert.equal(classifyPortalRequest("https://www.newcomerjobspool.ca/").path, "/portals/newcomer/index.html");
  assert.equal(classifyPortalRequest("https://youthjobspool.ca/sitemap.xml").type, "sitemap");
  assert.equal(classifyPortalRequest("https://www.aboriginaljobspool.ca/robots.txt").slug, "aboriginal");
  const job = classifyPortalRequest("https://jobsforallpool.ca/jobs/11111111-1111-1111-1111-111111111111");
  assert.equal(job.type, "job");
  assert.equal(job.custom, true);
  assert.equal(classifyPortalRequest("https://jobsforallpool.ca/api/jobs/list"), null);
  const preview = classifyPortalRequest("https://workerpool.ca/portals/youth/jobs/11111111-1111-1111-1111-111111111111");
  assert.equal(preview.type, "job");
  assert.equal(preview.custom, false);
  assert.equal(classifyPortalRequest("https://workerpool.ca/assets/job-portal.css"), null);
});

test("JobPosting JSON-LD is on the page and cannot break out of the script tag", () => {
  const job = { ...cleanJobFields(good), id: "11111111-1111-1111-1111-111111111111", published_at: "2026-12-01T00:00:00.000Z", expires_at: "2027-01-26T00:00:00.000Z", title: "</script><script>alert(1)" };
  const portal = { name: "Youth Jobs Pool", slug: "youth" };
  const url = "https://youthjobspool.ca/jobs/" + job.id;
  const ld = jobPostingJsonLd(job, portal, url);
  assert.equal(ld["@type"], "JobPosting");
  assert.equal(ld.hiringOrganization.name, "Harbour Cafe Ltd.");
  assert.equal(ld.jobLocation.address.addressCountry, "CA");
  assert.equal(ld.directApply, true);
  assert.equal(ld.url, url);
  const html = jsonLdScript(ld);
  assert.match(html, /application\/ld\+json/);
  assert.equal(html.includes("</script><script>"), false);
  const json = html.replace(/^<script type="application\/ld\+json">/, "").replace(/<\/script>$/, "");
  const parsed = JSON.parse(json);
  assert.equal(parsed["@type"], "JobPosting");
});

test("consent text names the privacy laws and does not invent a role", () => {
  assert.match(CONSENT_TEXT, /PIPEDA/);
  assert.match(CONSENT_TEXT, /Law 25/);
  assert.match(CONSENT_TEXT, /not a regulated Canadian immigration consultant/);
});
