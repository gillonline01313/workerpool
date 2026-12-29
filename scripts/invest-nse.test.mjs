// Investments → Closing in: India: the /api/invest nse + nsesearch routes.
import { test } from "node:test";
import assert from "node:assert/strict";
const { onRequest } = await import("../functions/api/invest/[[path]].js");
const DAY = 864e5, OPEN = Date.UTC(2026, 11, 28, 3, 45); // Mon 28 Dec 2026, 9:15 AM IST
const chart = (meta, bars) => ({ chart: { result: [{ meta, timestamp: bars.map((b) => b[0] / 1000), indicators: { quote: [{ high: bars.map((b) => b[1]), low: bars.map((b) => b[2]), close: bars.map((b) => b[3]), volume: bars.map((b) => b[4]) }] } }] } });
async function call(path, qs, now, key = "k") {
  const seen = [], real = Date.now; Date.now = () => now;
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  const meta = { longName: "Mahindra & Mahindra Limited", regularMarketVolume: 1000, regularMarketTime: now / 1000, currentTradingPeriod: { regular: { start: OPEN / 1000, end: OPEN / 1000 + 22500 } } };
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    if (/search\?/.test(url)) return new Response(JSON.stringify({ quotes: [{ symbol: "IRCTC.NS", quoteType: "EQUITY", longname: "IRCTC Ltd" }, { symbol: "IRCTC.BO", quoteType: "EQUITY" }, { symbol: "AAPL", quoteType: "EQUITY" }] }));
    if (/interval=1m/.test(url)) return new Response(JSON.stringify(chart(meta, Array.from({ length: 100 }, (_, i) => [OPEN + i * 6e4, 101, 99, i === 50 ? null : 100, 10]))));
    // Thu 24 Dec, (Fri 25 holiday), Mon 28 Dec
    return new Response(JSON.stringify(chart(meta, [[OPEN - 4 * DAY, 98, 92, 95, 1], [OPEN, 500, 1, 100, 1]])));
  };
  try { const res = await onRequest({ request: new Request("https://x/api/invest/" + path + qs, { headers: { "x-admin-key": key } }), env: { ADMIN_KEY: "k" }, params: { path: [path] } }); return { res, body: await res.json(), seen }; }
  finally { Date.now = real; }
}
test("levels come from the previous trading day, across a holiday and weekend", async () => {
  const { body, seen } = await call("nse", "?s=M%26M", OPEN + 100 * 6e4);
  assert.equal(body.ok, true); assert.deepEqual([body.prev.h, body.prev.l, body.prev.c], [98, 92, 95]);
  assert.equal(body.k.length, 75); assert.equal(body.open, true); assert.equal(body.val, 1e5);
  assert.match(seen[0], /M%26M\.NS/);
});
test("after the close, and before the next open, it says the market is closed", async () => {
  assert.equal((await call("nse", "?s=SBIN", OPEN + 8 * 36e5)).body.open, false);
  assert.equal((await call("nse", "?s=SBIN", OPEN + DAY)).body.open, false);
});
test("bad symbols and a wrong key are refused; search keeps NSE listings only", async () => {
  assert.equal((await call("nse", "?s=../x", OPEN)).res.status, 400);
  assert.equal((await call("nse", "?s=SBIN", OPEN, "no")).res.status, 401);
  assert.deepEqual((await call("nsesearch", "?q=irctc", OPEN)).body.list, [{ s: "IRCTC", name: "IRCTC Ltd" }]);
});

async function groww(qs, reply, status = 200, token = "eyJ.fake-token_for.tests-only") {
  const seen = [], puts = [];
  globalThis.caches = { default: { match: async () => undefined, put: async (k) => { puts.push(k); } } };
  globalThis.fetch = async (url, o) => { seen.push([String(url), o]); return new Response(JSON.stringify(typeof reply === "function" ? reply(url) : reply), { status }); };
  const res = await onRequest({ request: new Request("https://x/api/invest/growwltp" + qs, { headers: { "x-admin-key": "k", "x-groww-token": token } }), env: { ADMIN_KEY: "k" }, params: { path: ["growwltp"] } });
  return { res, text: await res.text(), seen, puts };
}
test("Groww prices: 50 symbols a call, read-only, token never cached or returned", async () => {
  const syms = Array.from({ length: 60 }, (_, i) => "S" + i);
  const { res, text, seen, puts } = await groww("?s=M%26M," + syms.join(","), (url) => ({ status: "SUCCESS", payload: Object.fromEntries(new URL(url).searchParams.get("exchange_symbols").split(",").map((k) => [k, 10.5])) }));
  assert.equal(res.status, 200); assert.equal(JSON.parse(text).p["M&M"], 10.5); assert.equal(Object.keys(JSON.parse(text).p).length, 61);
  assert.equal(seen.length, 2); assert.ok(seen.every(([u, o]) => u.startsWith("https://api.groww.in/v1/live-data/ltp?") && !o.method && o.headers.authorization === "Bearer eyJ.fake-token_for.tests-only"));
  assert.equal(puts.length, 0); assert.ok(!text.includes("fake-token"));
});
test("Groww prices: expired token and junk are explained", async () => {
  const bad = await groww("?s=SBIN", { status: "FAILURE", error: { code: "GA005" } }, 401);
  assert.equal(bad.res.status, 403); assert.equal(JSON.parse(bad.text).auth, true);
  assert.equal((await groww("?s=SBIN", {}, 200, "short")).res.status, 400);
  assert.equal((await groww("?s=../x", {})).res.status, 400);
});
