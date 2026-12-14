// Bots and cloud servers are marked when a visit is saved, and left out of visitor counts.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { isBotRequest, botSql } from "../../functions/_bots.js";
import { onRequestPost as collect } from "../../functions/api/collect.js";
import { onRequestGet as stats } from "../../functions/api/stats.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  const make = (sql, args) => ({
    async run() { db.prepare(sql).run(...args); return { success: true }; },
    async first() { return db.prepare(sql).get(...args) || null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
  });
  return { db, prepare(sql) { const s = make(sql, []); s.bind = (...a) => make(sql, a); return s; } };
}

const req = (ua, asn, body) => {
  const r = new Request("https://workerpool.ca/api/collect", { method: "POST", headers: { "content-type": "application/json", "user-agent": ua }, body: JSON.stringify(body) });
  Object.defineProperty(r, "cf", { value: { asn, country: "CA", region: "Alberta", city: "Calgary" } });
  return r;
};
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

test("people on home and mobile networks are not bots; cloud servers, crawlers and previews are", () => {
  const r = (ua, asn) => isBotRequest({ cf: { asn }, headers: { get: () => ua } });
  assert.equal(r(PHONE, 852), false);          // Telus mobile
  assert.equal(r(PHONE, 13335), false);        // iCloud Private Relay / WARP through Cloudflare
  assert.equal(r(PHONE, 8075), true);          // Microsoft cloud
  assert.equal(r(PHONE, 16509), true);         // AWS
  assert.equal(r("facebookexternalhit/1.1", 852), true);
  assert.equal(r("Mozilla/5.0 (compatible; bingbot/2.0)", 852), true);
  assert.equal(r("Mozilla/5.0 HeadlessChrome/120", 852), true);
  assert.equal(r("", 852), true);
});

test("collect stores the bot flag and the stats count people only", async () => {
  const DB = d1();
  DB.db.exec(`CREATE TABLE visits (id TEXT PRIMARY KEY, vid TEXT NOT NULL, page TEXT, t TEXT NOT NULL, tz TEXT, lang TEXT, src TEXT, dev TEXT, country TEXT, region TEXT, city TEXT, sec TEXT, clk TEXT, dur INTEGER DEFAULT 0)`);
  const env = { DB, ADMIN_KEY: "k" };
  assert.equal((await collect({ request: req(PHONE, 852, { id: "visit01", vid: "person01", page: "home", dur: 30 }), env })).status, 200);
  assert.equal((await collect({ request: req(PHONE, 8075, { id: "visit02", vid: "server01", page: "home", dur: 2 }), env })).status, 200);
  const rows = DB.db.prepare(`SELECT vid, bot, asn FROM visits ORDER BY vid`).all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ vid: "person01", bot: 0, asn: 852 }, { vid: "server01", bot: 1, asn: 8075 }]);

  // a visit saved before bot marking, from a data-centre town for a few seconds, also counts as a bot
  DB.db.prepare(`INSERT INTO visits (id, vid, page, t, country, city, dur) VALUES ('old1','oldbot','home',?, 'US','Moses Lake',3), ('old2','oldperson','home',?, 'US','Seattle',3)`).run(new Date().toISOString(), new Date().toISOString());
  const bots = DB.db.prepare(`SELECT vid FROM visits WHERE ${botSql()} ORDER BY vid`).all().map((r) => r.vid);
  assert.deepEqual(bots, ["oldbot", "server01"]);

  const s = await (await stats({ request: new Request("https://workerpool.ca/api/stats", { headers: { "x-admin-key": "k" } }), env })).json();
  assert.equal(s.total, 2); // person01 and oldperson
});

test("job board visits are marked too, and board analytics show people unless bots are asked for", async () => {
  const { recordPortalVisit, adminRoute, migrateJobs } = await import("../../functions/_jn_admin.js");
  const DB = d1();
  DB.db.exec(`CREATE TABLE jn_visits (id TEXT PRIMARY KEY, vid TEXT NOT NULL, portal TEXT NOT NULL, host TEXT, page TEXT, path TEXT, t TEXT NOT NULL, tz TEXT, lang TEXT, src TEXT, dev TEXT, browser TEXT, country TEXT, region TEXT, city TEXT, sec TEXT, clk TEXT, dur INTEGER DEFAULT 0)`);
  const env = { DB };
  const visit = (ua, asn, id, vid) => { const r = new Request("https://youthjobspool.ca/api/jobs/collect", { method: "POST", headers: { "user-agent": ua } }); Object.defineProperty(r, "cf", { value: { asn, country: "CA", city: "Calgary" } }); return recordPortalVisit(env, r, { id, vid, portal: "youth", path: "/", page: "home", dur: 20 }); };
  await visit(PHONE, 852, "visit0001", "person001");
  await visit(PHONE, 8075, "visit0002", "server001");
  assert.deepEqual(DB.db.prepare("SELECT vid, bot, asn FROM jn_visits ORDER BY vid").all().map((r) => ({ ...r })), [{ vid: "person001", bot: 0, asn: 852 }, { vid: "server001", bot: 1, asn: 8075 }]);
  const stats = async (q) => (await adminRoute(env, new Request("https://workerpool.ca/x"), "analytics", "GET", {}, "", new URL("https://workerpool.ca/api/jobs/admin/analytics?days=7" + q))).json();
  const people = await stats("");
  assert.equal(people.summary.visitors, 1); assert.equal(people.botsHidden, 1); assert.equal(people.rows.length, 1);
  const all = await stats("&bots=1");
  assert.equal(all.summary.visitors, 2); assert.equal(all.botsHidden, 0);
});
