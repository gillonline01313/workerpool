// The admin console's search (globalSearch in functions/api/admin): every source must run on D1, which refuses a query
// given more values than it uses. That once made eSign and unopened intake links silently never show.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { globalSearch } from "../../functions/api/admin/[[path]].js";

function d1() {
  const db = new DatabaseSync(":memory:");
  const prepare = (sql) => { let v = []; const st = { bind(...a) { const need = Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((m) => +m[1])); if (a.length !== need) throw new Error(`D1_ERROR: Wrong number of parameter bindings (${a.length} for ${need})`); v = a; return st; },
    async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; }, async run() { return db.prepare(sql).run(...v); } }; return st; };
  return { db, DB: { prepare, batch: async (l) => { for (const s of l) await s.run(); } } };
}
function setup() {
  const e = d1();
  e.db.exec(`CREATE TABLE esign_envelopes (id TEXT, owner TEXT, title TEXT, orig_names TEXT, status TEXT, rcic_id TEXT, created TEXT, updated TEXT);
    CREATE TABLE esign_recipients (id TEXT, env_id TEXT, role TEXT, name TEXT, email TEXT);
    CREATE TABLE intakes (id TEXT, invite_code TEXT); CREATE TABLE intake_invites (code TEXT, label TEXT, email TEXT, form_key TEXT, rcic_id TEXT, created TEXT, archived INTEGER DEFAULT 0, partner_id TEXT);
    CREATE TABLE crm_contacts (id TEXT, partner_id TEXT, name TEXT, email TEXT, phone TEXT, whatsapp TEXT, service TEXT, status TEXT, referred_by TEXT, rcic_name TEXT, rcic_firm TEXT, created TEXT, updated TEXT);
    INSERT INTO esign_envelopes VALUES ('E1','admin','Asha Sample Rep','["IMM5476 - Asha Devi Sample.pdf"]','completed',NULL,'2026-12-10','2026-12-10'),('E2','admin','Asha Sample Retainer','[]','completed',NULL,'2026-12-09','2026-12-09'),
      ('E3','admin','Natasha Retainer','[]','completed',NULL,'2026-12-20','2026-12-20'),('E4','someone-else','Asha private','[]','completed',NULL,'2026-12-21','2026-12-21'),('E5','admin','Asha Job Offer','[]','draft',NULL,'2026-12-08','2026-12-08');
    INSERT INTO esign_recipients VALUES ('r1','E1','signer','Asha Sample','asha@example.com'),('r2','E2','signer','Asha Sample','asha@example.com'),('r3','E3','signer','Natasha Test','n@example.com'),('r4','E4','signer','Asha Sample','asha@example.com'),('r5','E5','signer','Employer Person','boss@example.com');
    INSERT INTO intake_invites (code,label,email,form_key,created) VALUES ('C1','Asha Sample','asha@example.com','wp','2026-12-01');
    INSERT INTO crm_contacts (id,name,phone,created) VALUES ('K1','Natasha Test','+1 604-555-0100','2026-12-22'),('K2','Asha Sample','+1 604-555-0199','2026-12-01');`);
  return e;
}
const ids = async (e, q) => (await globalSearch(e, q)).rows.map((r) => r.id);

test("eSign documents and unopened intake links are found by the client's name", async () => {
  const got = await ids(setup(), "asha");
  for (const id of ["E1", "E2", "C1", "K2"]) assert.ok(got.includes(id), id + " missing");
  assert.ok(!got.includes("E4"), "another account's envelope must not show");
});
test("closest names come first", async () => {
  const got = await ids(setup(), "asha");
  assert.ok(Math.max(got.indexOf("E1"), got.indexOf("E2"), got.indexOf("K2")) < Math.min(got.indexOf("E3"), got.indexOf("K1")));
});
test("words match in any order, and in the title or file name", async () => {
  const e = setup();
  assert.ok((await ids(e, "sample asha")).includes("E1"));
  assert.deepEqual(await ids(e, "asha retainer"), ["E2", "E3"]);
  assert.deepEqual(await ids(e, "asha devi sample"), ["E1"]);
});
test("a match on the title alone is marked, so its signer isn't offered as the person", async () => {
  const r = (await globalSearch(setup(), "asha")).rows; assert.equal(r.find((x) => x.id === "E5").via, "title"); assert.equal(r.find((x) => x.id === "E1").via, undefined);
});
test("phone numbers still match", async () => { assert.deepEqual(await ids(setup(), "604 555 0199"), ["K2"]); });
