// The branded job-ad PDF: board colours and photo, key facts, the location map, and the place lookup behind the map's pin.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PDFDocument } from "../../functions/_vendor/pdf-lib.js";
import { adProofPdf, pdfContext, project, BOARD_THEME } from "../../functions/_ad_pdf.js";
import { geocodePlace } from "../../functions/_geo.js";
import { CANADA } from "../../functions/_canada_map.js";

const root = path.resolve(import.meta.dirname, "../..");
function d1() {
  const db = new DatabaseSync(":memory:");
  const make = (sql, args) => ({
    async run() { db.prepare(sql).run(...args); return { success: true }; },
    async first() { return db.prepare(sql).get(...args) || null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
  });
  return { db, prepare(sql) { const s = make(sql, []); s.bind = (...a) => make(sql, a); return s; } };
}
const ad = (over = {}) => ({
  id: "ad-1", portal_slug: "youth", title: "Early childhood educator (ECE)", company_name: "Little Oaks Child Care Centre & Montessori",
  city: "Waterloo", province: "ON", wage_amount: 24, wage_unit: "hour", hours_week: 40, employment_type: "full-time", permanence: "permanent",
  language: "English", noc: "42202", teer: "2", duties: "Plan activities\nRead stories\nGuide children", education: "College/CEGEP",
  experience: "7 months to less than 1 year", benefits: "Dental plan\nGroup insurance", apply_method: "Direct Apply",
  business_address: "Waterloo, ON N2L 1L7", status: "active", published_at: "2026-12-12T05:18:07Z", expires_at: "2027-02-06T05:18:07Z", ...over,
});

test("every board has a theme, a photo for the PDF and map outlines for every province", () => {
  for (const slug of ["youth", "newcomer", "aboriginal", "jobsforall"]) {
    assert.ok(BOARD_THEME[slug]);
    const jpg = fs.readFileSync(path.join(root, "assets/boards/pdf", slug + ".jpg"));
    assert.equal(jpg[0], 0xff); assert.equal(jpg[1], 0xd8); // JPEG
  }
  for (const code of ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"]) assert.ok(CANADA[code]?.length, code);
  const [wx] = project(-123, 49), [ex] = project(-63, 45);
  assert.ok(wx < ex); // west is left
});

test("the PDF has the board photo, a page per ad, and still builds without a photo or a pin", async () => {
  const photo = (slug) => fs.readFileSync(path.join(root, "assets/boards/pdf", slug + ".jpg"));
  let asked = [];
  const ctx = { loadImage: async (s) => photo(s), geocode: async (c, p) => { asked.push(c + "," + p); return { lat: 43.46, lng: -80.52 }; }, adUrl: (a) => "https://youthjobspool.ca/jobs/" + a.id };
  const bytes = await adProofPdf([ad(), ad({ id: "ad-2", portal_slug: "aboriginal" })], { ctx });
  assert.deepEqual(asked, ["Waterloo,ON"]); // one lookup per place in a PDF
  const doc = await PDFDocument.load(bytes);
  const one = (await PDFDocument.load(await adProofPdf([ad()], { ctx }))).getPageCount();
  assert.equal(doc.getPageCount(), one * 2); // each ad starts on its own page
  assert.equal(doc.getTitle(), "Job advertisements");
  assert.match((await PDFDocument.load(await adProofPdf([ad()], {}))).getTitle(), /Early childhood educator/);
  assert.ok(bytes.length > 60000, "photos are embedded");
  const bare = await PDFDocument.load(await adProofPdf([ad({ city: "", province: "", duties: "x\n".repeat(120) })], {}));
  assert.ok(bare.getPageCount() >= 2); // long ads run on to more pages
  const history = new Map([["ad-1", [{ at: "2026-12-12T05:18:07Z", action: "edit", actor: "Admin", changes: [{ label: "Wage", from: "23", to: "24" }] }]]]);
  assert.equal((await PDFDocument.load(await adProofPdf([ad()], { logsByJob: history, ctx }))).getPageCount() >= 1, true);
});

test("places are looked up once, kept, and a failed lookup is not kept", async () => {
  const env = { DB: d1() };
  const calls = [];
  const ok = async (u, o) => { calls.push({ u: String(u), ua: o.headers["user-agent"] }); return new Response(JSON.stringify([{ lat: "49.18", lon: "-119.55" }])); };
  assert.deepEqual(await geocodePlace(env, "Oliver", "BC", { fetchImpl: ok }), { lat: 49.18, lng: -119.55 });
  assert.deepEqual(await geocodePlace(env, " oliver ", "bc", { fetchImpl: ok }), { lat: 49.18, lng: -119.55 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].u, /state=British\+Columbia/);
  assert.match(calls[0].ua, /WorkerPool/);
  assert.equal(await geocodePlace(env, "Paris", "ON", { fetchImpl: async () => new Response(JSON.stringify([{ lat: "48.85", lon: "2.35" }])) }), null); // outside Canada
  const down = async () => new Response("busy", { status: 503 });
  assert.equal(await geocodePlace(env, "Timmins", "ON", { fetchImpl: down }), null);
  assert.deepEqual(await geocodePlace(env, "Timmins", "ON", { fetchImpl: async () => new Response(JSON.stringify([{ lat: "48.48", lon: "-81.33" }])) }), { lat: 48.48, lng: -81.33 });
});

test("pdfContext has every board photo built in (no file fetch) and builds the live ad address", async () => {
  const ctx = pdfContext({}, new Request("https://youthjobspool.ca/api/jobs/postings.pdf"), { geocodeImpl: async () => null });
  for (const slug of ["youth", "newcomer", "aboriginal", "jobsforall"]) {
    const built = await ctx.loadImage(slug);
    assert.deepEqual(Buffer.from(built), fs.readFileSync(path.join(root, "assets/boards/pdf", slug + ".jpg")), slug); // same as the file
  }
  assert.equal(await ctx.loadImage("../secret"), null);
  assert.equal(ctx.adUrl({ portal_slug: "newcomer", id: "abc" }), "https://newcomerjobspool.ca/jobs/abc");
});
