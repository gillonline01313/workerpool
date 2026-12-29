// Admin → Investments: data for the crypto scanner (Big gainers, Broke resistance, Closing in).
// Admin only (x-admin-key). Nothing is stored; responses are edge-cached for a few seconds so repeated
// presses don't hammer the free sources.
//
// GET gainers              → { ok, t, coins: [{ id, sym, name, p, mc, vol, ch, fdv, s: [hourly prices, 7 days] }] }
//                            CoinGecko public API, top 500 coins by market cap, sorted by 24-hour change.
// GET tickers              → { ok, t, list: [{ b, i, vv }] }   Crypto.com Exchange spot pairs (USD / USDT), best pair per coin.
// GET candles?i=BTC_USD&tf=1m|1D → { ok, k: [[t, h, l, c, vUsd]…] }   Crypto.com Exchange candles, oldest first.
//
// GET mf?q=Parag Parikh Flexi Cap|Other name → { ok, meta, nav: [[t, nav]…] }   MFAPI.in, Direct Plan Growth option,
//                            last 3 years of daily NAVs (oldest first). `|` separates alternative names (funds get renamed).
// GET mf?code=122639        → same, by AMFI scheme code.
//
// GET cbfut                → { ok, t, coins: [{ root, perp, contracts: [{ id, name, perp, expiry, price, ch, vol, oi, fund, index, lev }] }] }
//                            Coinbase futures (Coinbase Financial Markets / Coinbase Derivatives, the venue Canadian and US
//                            accounts trade), crypto only, grouped by coin. Public market data, no key.
// GET cbcandles?p=BTC-USD&g=1D|4H → { ok, k: [[t, o, h, l, c, v]…] }   Coinbase candles (up to 350), oldest first.
//
// GET nse?s=SBIN           → { ok, s, name, k: [[t, h, l, c, v₹]…], prev: { t, h, l, c }, ch, val, open, mt }   One NSE stock (Yahoo Finance):
//                            the latest session's last 75 one-minute candles, and the trading day before that session
//                            (so weekends and NSE holidays are skipped). `val` ≈ rupees traded that session.
// GET growwltp?s=SBIN,TCS   → { ok, t, p: { SBIN: 1101.8, … } }   Live NSE prices from the user's own Groww Trading API plan. Needs the
//                            header x-groww-token (Groww's daily access token). The token is passed on to Groww and never stored,
//                            cached or logged. Read-only: this file has no route that places orders.
// GET nsesearch?q=irctc    → { ok, list: [{ s, name }] }   NSE-listed shares and ETFs matching a name or symbol.
//
// No API keys needed. CoinGecko's free tier allows a few calls a minute, so gainers are cached for 60 s.
import { json } from "../../_lib.js";

function same(a, b) { if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
const UA = { "user-agent": "Mozilla/5.0 (compatible; WorkerPoolInvest/1.0; +https://workerpool.ca)", accept: "application/json" };
const STABLE = /^(USDT|USDC|DAI|XAUT|PAXG|FDUSD|PYUSD|TUSD|USDE|EURC|USD1|RLUSD|EUR|GBP|USD)$/;

async function getJson(url, ms = 9000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms), cf: { cacheTtl: 0 } });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}
async function cached(request, key, ttl, make) {
  const cache = caches.default, k = new Request(new URL(request.url).origin + "/__iv/" + key);
  const hit = await cache.match(k);
  if (hit) return hit.json();
  const body = await make();
  if (body && body.ok) await cache.put(k, new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": `public, max-age=${ttl}` } }));
  return body;
}
const r6 = (x) => +Number(x).toPrecision(6);

async function gainers() {
  const base = "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&sparkline=true&price_change_percentage=24h&page=";
  const pages = await Promise.allSettled([getJson(base + 1), getJson(base + 2)]);
  const rows = pages.flatMap((p) => (p.status === "fulfilled" && Array.isArray(p.value) ? p.value : []));
  if (!rows.length) throw new Error(pages[0].reason ? pages[0].reason.message : "CoinGecko returned nothing.");
  const coins = rows
    .filter((c) => c && c.current_price > 0 && c.price_change_percentage_24h > 0 && c.total_volume > 0 && c.sparkline_in_7d && (c.sparkline_in_7d.price || []).length > 24 && !STABLE.test(String(c.symbol || "").toUpperCase()))
    .sort((a, b) => b.price_change_percentage_24h - a.price_change_percentage_24h)
    .slice(0, 20)
    .map((c) => ({ id: String(c.id), sym: String(c.symbol || "").toUpperCase(), name: String(c.name || c.id), p: c.current_price, mc: c.market_cap || 0, vol: c.total_volume || 0, ch: c.price_change_percentage_24h, fdv: c.fully_diluted_valuation || 0, s: c.sparkline_in_7d.price.filter((x) => x > 0).map(r6) }));
  return { ok: true, t: Date.now(), coins, partial: pages.some((p) => p.status !== "fulfilled") };
}

async function tickers() {
  const j = await getJson("https://api.crypto.com/exchange/v1/public/get-tickers");
  const best = {};
  for (const x of (j.result && j.result.data) || []) {
    const i = String(x.i || ""), m = i.match(/^([A-Z0-9]+)_(USD|USDT)$/);
    if (!m || STABLE.test(m[1])) continue;
    const vv = +x.vv || 0;
    if (!best[m[1]] || vv > best[m[1]].vv) best[m[1]] = { b: m[1], i, vv };
  }
  const list = Object.values(best).filter((x) => x.vv >= 20000).sort((a, b) => b.vv - a.vv).slice(0, 60);
  return { ok: true, t: Date.now(), list };
}

async function candles(i, tf) {
  const j = await getJson(`https://api.crypto.com/exchange/v1/public/get-candlestick?instrument_name=${encodeURIComponent(i)}&timeframe=${tf}&count=${tf === "1m" ? 60 : 10}`);
  const k = ((j.result && j.result.data) || []).map((c) => [+c.t, +c.h, +c.l, +c.c, (+c.v || 0) * (+c.c || 0)]).filter((c) => c[0] > 0 && c[3] > 0).sort((a, b) => a[0] - b[0]);
  return { ok: true, k };
}

const BADPLAN = /idcw|dividend|bonus|payout|reinvest|segregated|regular/i;
async function mf(q, code) {
  let pick = code;
  if (!pick) {
    for (const name of q.split("|").map((s) => s.trim()).filter(Boolean).slice(0, 3)) {
      const list = await getJson("https://api.mfapi.in/mf/search?q=" + encodeURIComponent(name));
      const ok = (Array.isArray(list) ? list : []).filter((x) => /direct/i.test(x.schemeName) && /growth/i.test(x.schemeName) && !BADPLAN.test(x.schemeName));
      if (ok.length) { ok.sort((a, b) => a.schemeName.length - b.schemeName.length); pick = ok[0].schemeCode; break; }
    }
    if (!pick) return { ok: false, error: "No Direct Plan Growth fund matched “" + q.split("|")[0] + "”." };
  }
  const j = await getJson("https://api.mfapi.in/mf/" + encodeURIComponent(pick), 12000);
  const cut = Date.now() - 3 * 365.25 * 864e5;
  const nav = ((j && j.data) || []).map((d) => { const [dd, mm, yy] = String(d.date).split("-"); return [Date.UTC(+yy, +mm - 1, +dd), +d.nav]; })
    .filter((x) => x[0] >= cut && x[1] > 0).sort((a, b) => a[0] - b[0]);
  const m = (j && j.meta) || {};
  return { ok: true, meta: { code: +m.scheme_code || +pick, name: String(m.scheme_name || ""), house: String(m.fund_house || ""), cat: String(m.scheme_category || "") }, nav };
}

/* ---------- Coinbase futures (Investments → Coinbase futures) ---------- */
const CB = "https://api.coinbase.com/api/v3/brokerage/market";
async function cbFutures() {
  const j = await getJson(`${CB}/products?product_type=FUTURE&limit=500`, 12000);
  const by = {};
  for (const p of j.products || []) {
    const f = p.future_product_details || {}, pd = f.perpetual_details || {};
    if (f.non_crypto || p.is_disabled || p.trading_disabled || p.view_only || String(p.status || "online").toLowerCase() !== "online") continue;
    const root = String(f.contract_root_unit || p.base_display_symbol || "").toUpperCase();
    if (!/^[A-Z0-9]{1,12}$/.test(root) || STABLE.test(root)) continue;
    const name = String(p.display_name || f.display_name || p.product_id);
    const expiry = String(f.contract_expiry || ""), perp = /perp/i.test(name) || String(f.contract_expiry_type || "").toUpperCase() === "PERPETUAL" || (expiry && Date.parse(expiry) - Date.now() > 3 * 365 * 864e5);
    (by[root] ||= []).push({ id: String(p.product_id), name, perp, expiry: perp ? "" : expiry.slice(0, 10), price: +p.price || 0, ch: +p.price_percentage_change_24h || 0,
      vol: +p.volume_24h || 0, usd: +p.approximate_quote_24h_volume || 0, oi: +(pd.open_interest || f.open_interest) || 0, fund: pd.funding_rate !== undefined && pd.funding_rate !== "" ? +pd.funding_rate : (f.funding_rate ? +f.funding_rate : null),
      index: +f.index_price || 0, lev: +pd.max_leverage || 0, size: String(f.contract_size || "") });
  }
  const coins = Object.entries(by).map(([root, contracts]) => {
    contracts.sort((a, b) => (b.perp - a.perp) || (a.expiry < b.expiry ? -1 : 1));
    return { root, perp: contracts.find((c) => c.perp) || null, contracts };
  });
  if (!coins.length) throw new Error("Coinbase didn't list any crypto futures.");
  return { ok: true, t: Date.now(), coins };
}
async function cbCandles(product, g) {
  const sec = g === "1D" ? 86400 : 14400, end = Math.floor(Date.now() / 1000), start = end - sec * 349;
  const j = await getJson(`${CB}/products/${encodeURIComponent(product)}/candles?granularity=${g === "1D" ? "ONE_DAY" : "FOUR_HOUR"}&start=${start}&end=${end}&limit=350`, 12000);
  const k = (j.candles || []).map((c) => [+c.start * 1000, +c.open, +c.high, +c.low, +c.close, +c.volume]).filter((c) => c[4] > 0).sort((a, b) => a[0] - b[0]);
  if (!k.length) throw new Error("No candles for " + product + ".");
  return { ok: true, k };
}

/* ---------- Indian stocks (Investments → Closing in: India) ---------- */
async function yahoo(path) {
  let last;
  for (const host of ["query1", "query2"]) { try { return await getJson(`https://${host}.finance.yahoo.com/${path}`, 8000); } catch (e) { last = e; } }
  throw last;
}
async function yahooBars(s, interval, range) {
  const j = await yahoo(`v8/finance/chart/${encodeURIComponent(s + ".NS")}?interval=${interval}&range=${range}&includePrePost=false`);
  const r = j && j.chart && j.chart.result && j.chart.result[0]; if (!r) throw new Error("No NSE prices for " + s + ".");
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const k = (r.timestamp || []).map((t, i) => [t * 1000, q.high?.[i], q.low?.[i], q.close?.[i], q.volume?.[i] || 0]).filter((c) => c[1] > 0 && c[2] > 0 && c[3] > 0).sort((a, b) => a[0] - b[0]);
  return { meta: r.meta || {}, k };
}
const istDay = (t) => Math.floor((t + 198e5) / 864e5); // calendar day in India (UTC+5:30)
async function nse(request, s) {
  const [m, d] = await Promise.all([yahooBars(s, "1m", "1d"), cached(request, "nd/" + encodeURIComponent(s), 900, async () => ({ ok: true, k: (await yahooBars(s, "1d", "1mo")).k }))]);
  if (!m.k.length) throw new Error("No NSE prices for " + s + ".");
  const day = istDay(m.k[m.k.length - 1][0]), M = m.k.filter((c) => istDay(c[0]) === day), p = d.k.filter((c) => istDay(c[0]) < day).pop();
  if (!p) throw new Error("No previous trading day for " + s + ".");
  const now = Date.now(), reg = (m.meta.currentTradingPeriod || {}).regular || {}, c = M[M.length - 1][3], live = now >= reg.start * 1000 && now < reg.end * 1000;
  return { ok: true, s, name: String(m.meta.longName || m.meta.shortName || s), k: M.slice(-75).map((x) => [x[0], r6(x[1]), r6(x[2]), r6(x[3]), Math.round(x[4] * x[3])]),
    prev: { t: p[0], h: p[1], l: p[2], c: p[3] }, ch: (c / p[3] - 1) * 100, val: (+m.meta.regularMarketVolume || 0) * c,
    open: istDay(now) === day && live, due: live && istDay(now) !== day, // due: trading hours, but no prices for today yet
    mt: (+m.meta.regularMarketTime || 0) * 1000 };
}
async function growwLtp(token, syms) {
  const p = {};
  for (let i = 0; i < syms.length; i += 50) { // Groww allows 50 symbols a call
    const q = syms.slice(i, i + 50).map((s) => encodeURIComponent("NSE_" + s)).join(",");
    let r; try { r = await fetch("https://api.groww.in/v1/live-data/ltp?segment=CASH&exchange_symbols=" + q, { headers: { accept: "application/json", authorization: "Bearer " + token, "x-api-version": "1.0" }, signal: AbortSignal.timeout(8000) }); }
    catch (e) { return { status: 502, ok: false, error: "Groww didn't answer. Trying again shortly." }; }
    let j = null; try { j = await r.json(); } catch (e) {}
    const code = String((j && j.error && j.error.code) || "");
    if (r.status === 401 || r.status === 403 || code === "GA005") return { status: 403, ok: false, auth: true, error: "Groww refused the token. Make a new access token in Groww (it stops working at 6:00 AM India time each day), and check that your Trading API plan is active." };
    if (r.status === 429) return { status: 429, ok: false, error: "Groww asked us to slow down. Trying again shortly." };
    if (!r.ok || !j || j.status !== "SUCCESS" || !j.payload) return { status: 502, ok: false, error: "Groww answered with an error (" + (code || r.status) + ")." };
    for (const [k, v] of Object.entries(j.payload)) { const n = +(v && typeof v === "object" ? v.ltp : v); if (k.startsWith("NSE_") && n > 0) p[k.slice(4)] = n; }
  }
  return { status: 200, ok: true, t: Date.now(), p };
}
async function nseSearch(q) {
  const j = await yahoo(`v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=20&newsCount=0&listsCount=0`);
  const list = (j.quotes || []).filter((x) => /^[A-Z0-9&-]{1,20}\.NS$/.test(String(x.symbol)) && /^(EQUITY|ETF)$/i.test(String(x.quoteType))).map((x) => ({ s: x.symbol.slice(0, -3), name: String(x.longname || x.shortname || x.symbol) }));
  return { ok: true, list };
}

export async function onRequest({ request, env, params }) {
  if (!isAdmin(request, env)) return json({ ok: false, error: "Wrong admin key." }, 401);
  if (request.method !== "GET") return json({ ok: false, error: "Use GET." }, 405);
  const path = [].concat(params.path || []).join("/"), u = new URL(request.url);
  try {
    if (path === "gainers") return json(await cached(request, "g", 60, gainers));
    if (path === "tickers") return json(await cached(request, "t", 30, tickers));
    if (path === "candles") {
      const i = (u.searchParams.get("i") || "").toUpperCase(), tf = u.searchParams.get("tf") === "1D" ? "1D" : "1m";
      if (!/^[A-Z0-9]{1,20}_(USD|USDT)$/.test(i)) return json({ ok: false, error: "Bad instrument." }, 400);
      return json(await cached(request, "c/" + i + "/" + tf, tf === "1D" ? 1800 : 10, () => candles(i, tf)));
    }
    if (path === "cbfut") return json(await cached(request, "cbf", 60, cbFutures));
    if (path === "cbcandles") {
      const p = (u.searchParams.get("p") || "").toUpperCase(), g = u.searchParams.get("g") === "4H" ? "4H" : "1D";
      if (!/^[A-Z0-9]{1,20}-[A-Z0-9]{2,20}(-[A-Z0-9]{2,10})?$/.test(p)) return json({ ok: false, error: "Bad product." }, 400);
      return json(await cached(request, "cbc/" + p + "/" + g, g === "1D" ? 900 : 300, () => cbCandles(p, g)));
    }
    if (path === "nse") {
      const s = (u.searchParams.get("s") || "").toUpperCase();
      if (!/^[A-Z0-9&-]{1,20}$/.test(s)) return json({ ok: false, error: "Bad NSE symbol." }, 400);
      return json(await cached(request, "n/" + encodeURIComponent(s), 15, () => nse(request, s)));
    }
    if (path === "growwltp") {
      const token = (request.headers.get("x-groww-token") || "").trim(), syms = [...new Set((u.searchParams.get("s") || "").toUpperCase().split(",").filter(Boolean))];
      if (!/^[\w.~+/=-]{20,6000}$/.test(token)) return json({ ok: false, auth: true, error: "That doesn't look like a Groww access token. Copy the whole token." }, 400);
      if (!syms.length || syms.length > 200 || syms.some((s) => !/^[A-Z0-9&-]{1,20}$/.test(s))) return json({ ok: false, error: "Bad NSE symbols." }, 400);
      const { status, ...body } = await growwLtp(token, syms);
      return json(body, status);
    }
    if (path === "nsesearch") {
      const q = (u.searchParams.get("q") || "").trim().slice(0, 40);
      if (!q) return json({ ok: false, error: "Type a stock name or NSE symbol." }, 400);
      return json(await cached(request, "ns/" + encodeURIComponent(q.toLowerCase()), 3600, () => nseSearch(q)));
    }
    if (path === "mf") {
      const q = (u.searchParams.get("q") || "").slice(0, 200), code = (u.searchParams.get("code") || "").replace(/\D/g, "").slice(0, 8);
      if (!q && !code) return json({ ok: false, error: "Give a fund name or code." }, 400);
      const body = await cached(request, "mf/" + (code || encodeURIComponent(q.toLowerCase())), 6 * 3600, () => mf(q, code));
      return json(body, body.ok ? 200 : 404);
    }
    return json({ ok: false, error: "Not found." }, 404);
  } catch (e) {
    return json({ ok: false, error: e.message || "Something went wrong." }, 502);
  }
}
