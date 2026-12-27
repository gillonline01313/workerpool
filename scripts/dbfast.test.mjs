// functions/_dbfast.js: setup statements answered from one layout query, everything else unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fastDb } from "../functions/_dbfast.js";
import { ensureIntake } from "../functions/_partners.js";

function d1(db = new DatabaseSync(":memory:")) {
  const log = [];
  const one = (sql) => { let v = []; const st = { sql, bind(...a) { v = a; return st; },
    async run() { log.push(sql); return st.go(); }, async all() { log.push(sql); return { success: true, results: db.prepare(sql).all(...v) }; }, async first() { log.push(sql); return db.prepare(sql).get(...v) || null; },
    go() { const r = db.prepare(sql).run(...v); return { success: true, results: [], meta: { changes: Number(r.changes) } }; } }; return st; };
  return { log, db, prepare: one, async batch(l) { log.push("batch " + l.length); return l.map((s) => { assert.ok(s.go, "a wrapped statement reached D1"); return s.go(); }); }, async exec(q) { log.push(q); db.exec(q); } };
}
test("creates what's missing, then answers from one query", async () => {
  const raw = d1(), f = fastDb(raw); assert.equal(fastDb(raw), f); assert.equal(fastDb(f), f);
  await f.prepare("CREATE TABLE IF NOT EXISTS a (id TEXT)").run(); await f.prepare("ALTER TABLE a ADD COLUMN b TEXT").run(); await f.prepare("CREATE INDEX IF NOT EXISTS ai ON a (b)").run();
  await f.prepare("INSERT INTO a (id, b) VALUES (?1, ?2)").bind("1", "x").run(); assert.equal((await f.prepare("SELECT b FROM a").first()).b, "x");
  const raw2 = d1(raw.db), g = fastDb(raw2);   // a fresh copy of the code
  await g.prepare("CREATE TABLE IF NOT EXISTS A (id TEXT)").run(); await g.prepare("CREATE UNIQUE INDEX IF NOT EXISTS ai ON a (b)").run();
  await assert.rejects(g.prepare("ALTER TABLE a ADD COLUMN b TEXT").run(), /duplicate column name: b/);
  assert.equal(raw2.log.length, 1);
});
test("batch: skips what exists, runs the rest in order, keeps the results' places", async () => {
  const raw = d1(); raw.db.exec("CREATE TABLE a (id TEXT)"); const f = fastDb(raw);
  const r = await f.batch([f.prepare("CREATE TABLE IF NOT EXISTS a (id TEXT)"), f.prepare("INSERT INTO a (id) VALUES (?1)").bind("1"), f.prepare("CREATE TABLE IF NOT EXISTS z (id TEXT)")]);
  assert.deepEqual(r.map((x) => x.success), [true, true, true]); assert.equal(r[1].meta.changes, 1);
  await f.prepare("ALTER TABLE z ADD COLUMN q TEXT").run(); assert.equal(raw.db.prepare("SELECT COUNT(*) n FROM pragma_table_info('z')").get().n, 2);
  raw.log.length = 0; await f.batch([f.prepare("CREATE TABLE IF NOT EXISTS a (id TEXT)")]); assert.ok(!raw.log.some((x) => /^batch/.test(x)));
});
test("dropping or renaming a table is noticed", async () => {
  const raw = d1(), f = fastDb(raw); await f.prepare("CREATE TABLE IF NOT EXISTS a (id TEXT)").run();
  await f.prepare("CREATE INDEX IF NOT EXISTS x ON a (id)").run();
  await f.batch([f.prepare("DROP TABLE a")]); await f.prepare("CREATE TABLE IF NOT EXISTS a (id TEXT)").run(); await f.prepare("INSERT INTO a VALUES ('1')").run();
});
test("if the layout can't be read, everything runs as before", async () => {
  const raw = d1(), p = raw.prepare; raw.prepare = (s) => { if (/pragma_table_info/.test(s)) return { all: async () => { throw new Error("no"); } }; return p(s); };
  const f = fastDb(raw); await f.prepare("CREATE TABLE IF NOT EXISTS a (id TEXT)").run(); await f.prepare("CREATE TABLE IF NOT EXISTS a (id TEXT)").run(); assert.equal(raw.log.filter((q) => /^CREATE/.test(q)).length, 2);
});
test("Intake forms' setup on a ready database: a handful of trips, not dozens", async () => {
  const raw = d1(); await ensureIntake({ DB: raw }); const slow = raw.log.length;
  const { ensureIntake: again } = await import("../functions/_partners.js?fresh"); const raw2 = d1(raw.db); await again({ DB: fastDb(raw2) });
  console.log(`trips before ${slow}, now ${raw2.log.length}`); assert.ok(slow > 45 && raw2.log.length < 10, raw2.log.join("\n"));
});
test("the layout is kept between fresh copies; an old answer is safe", async () => {
  const m = new Map(); globalThis.caches = { open: async () => ({ match: async (k) => m.get(k)?.clone(), put: async (k, r) => void m.set(k, r), delete: async (k) => m.delete(k) }) };
  try {
    const raw = d1(); raw.db.exec("CREATE TABLE a (id TEXT, b TEXT)"); const make = "CREATE TABLE IF NOT EXISTS a (id TEXT)", reads = (x) => x.log.filter((q) => /pragma_table_info/.test(q)).length;
    await fastDb(raw).prepare(make).run(); assert.equal(reads(raw), 1); assert.equal(m.size, 1);
    const two = d1(raw.db); await fastDb(two).prepare(make).run(); await assert.rejects(fastDb(two).prepare("ALTER TABLE a ADD COLUMN b TEXT").run(), /duplicate column name/); assert.equal(two.log.length, 0);
    raw.db.exec("CREATE TABLE late (id TEXT); ALTER TABLE a ADD COLUMN c TEXT");   // added elsewhere since
    const three = d1(raw.db), f = fastDb(three); await assert.rejects(f.prepare("ALTER TABLE a ADD COLUMN c TEXT").run(), /duplicate column name/);
    await f.prepare("CREATE TABLE IF NOT EXISTS late (id TEXT)").run(); await f.prepare("CREATE TABLE IF NOT EXISTS late (id TEXT)").run(); assert.equal(reads(three), 1);
    const four = d1(raw.db); await fastDb(four).prepare("CREATE TABLE IF NOT EXISTS late (id TEXT)").run(); assert.equal(four.log.length, 0, "the kept answer was refreshed");
    await fastDb(four).prepare("DROP TABLE late").run(); await new Promise((r) => setTimeout(r, 5)); assert.equal(m.size, 0); assert.equal(raw.db.prepare("SELECT COUNT(*) n FROM wp_layout").get().n, 0);
    const five = d1(raw.db); await fastDb(five).prepare("CREATE TABLE IF NOT EXISTS late (id TEXT)").run(); assert.ok(raw.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'late'").get());
    globalThis.caches = { open: async () => { throw new Error("no cache"); } }; const six = d1(raw.db); await fastDb(six).prepare(make).run(); assert.equal(reads(six), 0, "the database row still answers"); assert.equal(six.log.length, 1);
  } finally { delete globalThis.caches; }
});
test("another Cloudflare location (its own empty cache) reads one row, not the layout", async () => {
  const place = () => { const m = new Map(); globalThis.caches = { open: async () => ({ match: async (k) => m.get(k)?.clone(), put: async (k, r) => void m.set(k, r), delete: async (k) => m.delete(k) }) }; return m; };
  const full = (x) => x.log.filter((q) => /pragma_table_info/.test(q)).length, make = "CREATE TABLE IF NOT EXISTS a (id TEXT)";
  try {
    const raw = d1(); raw.db.exec("CREATE TABLE a (id TEXT)"); place(); await fastDb(raw).prepare(make).run(); assert.equal(full(raw), 1);
    const m = place(), two = d1(raw.db); await fastDb(two).prepare(make).run(); assert.deepEqual(two.log, ["SELECT v, at FROM wp_layout WHERE k = 1"]); assert.equal(m.size, 1);
    raw.db.exec("ALTER TABLE a ADD COLUMN z TEXT"); place(); const three = d1(raw.db); await assert.rejects(fastDb(three).prepare("ALTER TABLE a ADD COLUMN z TEXT").run(), /duplicate column/);
    place(); const four = d1(raw.db); await assert.rejects(fastDb(four).prepare("ALTER TABLE a ADD COLUMN z TEXT").run(), /duplicate column/); assert.equal(four.log.length, 1, "corrected for everyone");
    raw.db.exec("UPDATE wp_layout SET at = at - 90000000"); place(); const five = d1(raw.db); await fastDb(five).prepare(make).run(); assert.equal(full(five), 1, "read again after a day");
    raw.db.exec("UPDATE wp_layout SET v = 'broken'"); place(); const six = d1(raw.db); await fastDb(six).prepare(make).run(); assert.equal(full(six), 1);
  } finally { delete globalThis.caches; }
});
