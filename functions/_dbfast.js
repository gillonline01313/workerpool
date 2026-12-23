/* Makes the tools' "create what's missing" setup cheap.
   Every tool checks its tables, indexes and columns the first time a fresh copy of the site's code serves it (CREATE … IF NOT
   EXISTS, ALTER TABLE … ADD COLUMN), one trip to the database each: Intake forms alone made more than 50, several seconds.
   fastDb(env.DB) (set for every request in functions/_middleware.js) reads the whole layout in one query and answers those
   statements from it. What's really missing is still created, and every other statement goes straight to D1.
     CREATE TABLE / INDEX IF NOT EXISTS   there already: done, no trip
     ALTER TABLE … ADD COLUMN             there already: the same "duplicate column name" error D1 gives (callers rely on it)
   If the layout can't be read, everything runs as before. Tests: node --test scripts/dbfast.test.mjs */
const N = "[\"`\\[]?(\\w+)[\"`\\]]?";
const TABLE = new RegExp(`^\\s*CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${N}`, "i");
const INDEX = new RegExp(`^\\s*CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+IF\\s+NOT\\s+EXISTS\\s+${N}`, "i");
const COLUMN = new RegExp(`^\\s*ALTER\\s+TABLE\\s+${N}\\s+ADD\\s+(?:COLUMN\\s+)?${N}`, "i");
const OTHER = /^\s*(?:DROP|ALTER|CREATE)\s/i;   // changes the layout in another way: run it, then read the layout again
const LAYOUT = `SELECT m.type AS k, m.name AS n, NULL AS c FROM sqlite_master m WHERE m.type IN ('table', 'index')
  UNION ALL SELECT 'col', m.name, p.name FROM sqlite_master m JOIN pragma_table_info(m.name) p
  WHERE m.type = 'table' AND m.name NOT LIKE '\\_cf%' ESCAPE '\\' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`;
const DONE = () => ({ success: true, results: [], meta: { duration: 0, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0, changed_db: false } });
const low = (s) => String(s).toLowerCase();

function parse(sql) {
  let m;
  if ((m = TABLE.exec(sql))) return { kind: "table", key: "t:" + low(m[1]) };
  if ((m = INDEX.exec(sql))) return { kind: "index", key: "i:" + low(m[1]) };
  if ((m = COLUMN.exec(sql))) return { kind: "col", key: `c:${low(m[1])}.${low(m[2])}`, name: m[2] };
  return OTHER.test(sql) ? { kind: "other" } : null;
}
const wrapped = new WeakMap();
export function fastDb(raw) {
  if (!raw || typeof raw.prepare !== "function" || raw.__fast) return raw;
  if (wrapped.has(raw)) return wrapped.get(raw);
  let have = null;   // Set of what exists. Only the finished answer is shared: a request can't wait on another request's query.
  const layout = async () => {
    if (have) return have;
    try {
      const s = new Set();
      for (const r of (await raw.prepare(LAYOUT).all()).results) s.add(r.k === "table" ? "t:" + low(r.n) : r.k === "index" ? "i:" + low(r.n) : `c:${low(r.n)}.${low(r.c)}`);
      have = s;
    } catch (e) { return new Set(); }
    return have;
  };
  const ran = (d) => { if (d.kind === "table" || d.kind === "other") have = null; else if (have) have.add(d.key); };   // a new table brings columns with it
  const dup = (d) => new Error(`D1_ERROR: duplicate column name: ${d.name}: SQLITE_ERROR`);
  function setup(sql, d) {
    const go = (how) => async (...a) => {
      if (d.kind !== "other" && (await layout()).has(d.key)) { if (d.kind === "col") throw dup(d); return how === "first" ? null : how === "raw" ? [] : DONE(); }
      const r = await raw.prepare(sql)[how](...a); ran(d); return r;
    };
    const st = { __d: d, __sql: sql, bind: () => st, run: go("run"), all: go("all"), first: go("first"), raw: go("raw") };
    return st;
  }
  const db = {
    __fast: true,
    prepare(sql) { const d = parse(sql); return d ? setup(sql, d) : raw.prepare(sql); },
    async batch(list) {
      if (!list.some((s) => s && s.__d)) return raw.batch(list);
      const L = await layout(), out = list.map(() => null), send = [], at = [];
      list.forEach((s, i) => {
        const d = s.__d;
        if (d && d.kind !== "other" && L.has(d.key)) { if (d.kind === "col") throw dup(d); out[i] = DONE(); return; }
        send.push(d ? raw.prepare(s.__sql) : s); at.push(i);
      });
      if (send.length) { const r = await raw.batch(send); at.forEach((i, j) => { out[i] = r[j]; if (list[i].__d) ran(list[i].__d); }); }
      return out;
    },
    exec: (q) => { have = null; return raw.exec(q); },
    dump: () => raw.dump(),
    withSession: (...a) => raw.withSession(...a),
  };
  wrapped.set(raw, db);
  return db;
}
