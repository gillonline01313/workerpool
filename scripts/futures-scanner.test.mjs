// Coinbase futures scanner: the trend engine (admin/futures-engine.js) and the /api/invest cbfut + cbcandles routes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const E = require("../admin/futures-engine.js");

// Deterministic noise
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function series(n, drift, vol, seed = 1, start = 100) {
  const r = rng(seed), k = []; let c = start;
  for (let i = 0; i < n; i++) {
    const o = c, ch = drift + (r() - 0.5) * 2 * vol; c = Math.max(0.01, o * (1 + ch));
    const hi = Math.max(o, c) * (1 + r() * vol * 0.5), lo = Math.min(o, c) * (1 - r() * vol * 0.5);
    k.push([Date.UTC(2026, 0, 1) + i * 864e5, o, hi, lo, c, 1000 * (1 + r()) * (c > o ? 1.4 : 1)]);
  }
  return k;
}

test("a steady uptrend scores bullish with its signals and levels", () => {
  const a = E.analyse(series(350, 0.006, 0.02, 7), series(300, 0.001, 0.005, 3));
  assert.equal(a.ok, true);
  assert.ok(a.score >= 60, "score " + a.score);
  assert.match(a.label, /bullish/i);
  assert.ok(a.signals.some((s) => s.ok && /EMA 20 above EMA 50/.test(s.t)));
  assert.ok(a.levels.stop < a.price && a.levels.target > a.price);
  assert.ok(a.hist7.base && a.hist7.base.n > 200, "history check ran over past days");
  assert.equal(a.spark.length, 90);
});

test("a steady downtrend scores bearish", () => {
  const a = E.analyse(series(350, -0.006, 0.02, 9));
  assert.equal(a.ok, true);
  assert.ok(a.score < 30, "score " + a.score);
  assert.match(a.label, /bearish/i);
});

test("too little history is refused, short history uses EMA 100", () => {
  assert.equal(E.analyse(series(50, 0.01, 0.02)).ok, false);
  const a = E.analyse(series(120, 0.006, 0.02, 5));
  assert.equal(a.ok, true);
  assert.ok(a.signals.some((s) => /EMA 100/.test(s.t)));
});

test("the score for a past day only uses bars up to that day", () => {
  const k = series(300, 0.004, 0.03, 11), P1 = E.prepare(k.slice(0, 200)), P2 = E.prepare(k);
  assert.equal(E.scoreAt(P1, 199, null).score, E.scoreAt(P2, 199, null).score);
});

// ---- API routes ----
const products = { products: [
  { product_id: "BIP-20DEC30-CDE", display_name: "BTC Perp", price: "58830", price_percentage_change_24h: "1.2", volume_24h: "9000", approximate_quote_24h_volume: "500000000", status: "online", future_product_details: { contract_root_unit: "BTC", non_crypto: false, contract_expiry: "2089-12-30T16:00:00Z", contract_expiry_type: "EXPIRING", perpetual_details: { open_interest: "191677", funding_rate: "0.00001", max_leverage: "10" } } },
  { product_id: "BIT-24DEC26-CDE", display_name: "BTC 24-Dec", price: "58900", status: "online", future_product_details: { contract_root_unit: "BTC", non_crypto: false, contract_expiry: "2026-12-24T16:00:00Z" } },
  { product_id: "GOL-27JAN27-CDE", display_name: "GLD 27-Jan 27", price: "3000", status: "online", future_product_details: { contract_root_unit: "CDEGLD", non_crypto: true } },
  { product_id: "OFF-20DEC30-CDE", display_name: "OFF Perp", price: "1", status: "online", trading_disabled: true, future_product_details: { contract_root_unit: "OFF" } },
] };
async function call(path, qs = "") {
  const { onRequest } = await import("../functions/api/invest/[[path]].js");
  const seen = [];
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    if (/\/products\?product_type=FUTURE/.test(url)) return new Response(JSON.stringify(products));
    if (/\/candles\?/.test(url)) return new Response(JSON.stringify({ candles: [{ start: "1765929600", low: "1", high: "3", open: "2", close: "2.5", volume: "10" }, { start: "1765843200", low: "1", high: "3", open: "2", close: "2", volume: "10" }] }));
    return new Response("{}", { status: 404 });
  };
  const request = new Request("https://workerpool.ca/api/invest/" + path + qs, { headers: { "x-admin-key": "k" } });
  const res = await onRequest({ request, env: { ADMIN_KEY: "k" }, params: { path: [path] }, waitUntil() {} });
  return { res, body: await res.json(), seen };
}

test("cbfut lists crypto futures only, grouped by coin with the perp first", async () => {
  const { body } = await call("cbfut");
  assert.equal(body.ok, true);
  assert.deepEqual(body.coins.map((c) => c.root), ["BTC"]);
  const btc = body.coins[0];
  assert.equal(btc.perp.id, "BIP-20DEC30-CDE");
  assert.equal(btc.perp.perp, true);
  assert.equal(btc.perp.lev, 10);
  assert.equal(btc.contracts[1].expiry, "2026-12-24");
});

test("cbcandles returns oldest-first numeric candles and checks the product", async () => {
  const { body, seen } = await call("cbcandles", "?p=BIP-20DEC30-CDE&g=4H");
  assert.equal(body.ok, true);
  assert.equal(body.k.length, 2);
  assert.ok(body.k[0][0] < body.k[1][0]);
  assert.match(seen[0], /granularity=FOUR_HOUR/);
  const bad = await call("cbcandles", "?p=../x");
  assert.equal(bad.res.status, 400);
});

test("the routes need the admin key", async () => {
  const { onRequest } = await import("../functions/api/invest/[[path]].js");
  const res = await onRequest({ request: new Request("https://x/api/invest/cbfut"), env: { ADMIN_KEY: "k" }, params: { path: ["cbfut"] } });
  assert.equal(res.status, 401);
});
