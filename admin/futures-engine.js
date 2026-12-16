/* Admin → Investments → Coinbase futures: the trend engine. Pure functions, no DOM, no network.

   Input: daily candles (up to 350, oldest first) and 4-hour candles of the coin a futures contract tracks:
   [[t, o, h, l, c, v], …]. Output: a 0–100 trend score, a label (Strong bullish, Bullish, Neutral, Bearish, Strong
   bearish), the signals behind it, risk levels, and a history check of how this coin moved after past days with the
   same label.

   Signals (daily unless noted), each worth points toward the score:
     Trend      price above EMA 20, EMA 20 above EMA 50, EMA 50 above EMA 200 (EMA 100 if there isn't enough
                history), EMA 50 rising over 10 days                                                      30 pts
     Strength   ADX 14 with +DI above −DI (25+ = trending, 35+ = strong)                                   15 pts
     Momentum   MACD 12/26/9 histogram above zero and rising; RSI 14 between 50 and 72                     15 pts
     Structure  higher swing highs and higher swing lows; close within reach of the 20-day high          12 pts
     Supertrend 10/3 pointing up                                                                            8 pts
     Quality    30-day regression slope × R² (steady climbs beat jumpy ones)                                8 pts
     Volume     up-day volume beats down-day volume over 20 days; OBV rising                               6 pts
     4 hours    price above EMA 50 and MACD histogram above zero on 4-hour bars (short-term agreement)      6 pts
   Penalties: RSI above 78 (stretched), price more than 3 ATR above EMA 20 (chasing).

   History check ("pattern"): the same score is worked out for every past day using only the bars up to that day,
   then the price 7 and 14 days later is looked up. For days with the same label as today it reports how often the
   price was higher, the median move, and the plain base rate for all days, so the label comes with its track record.

   This is statistics on past prices, not a forecast and not financial advice. Leverage multiplies losses. */
(function (root) {
"use strict";
const ema = (a, n) => { const k = 2 / (n + 1), o = new Array(a.length); let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[i]; o[i] = e; } return o; };
function rsi(c, n = 14) {
  const o = new Array(c.length).fill(50); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up / n; l += dn / n; if (i === n) o[i] = l ? 100 - 100 / (1 + g / l) : 100; continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = l ? 100 - 100 / (1 + g / l) : 100; }
  return o;
}
function atrAdx(h, l, c, n = 14) {
  const N = c.length, atr = new Array(N).fill(0), adx = new Array(N).fill(0), pdi = new Array(N).fill(0), mdi = new Array(N).fill(0);
  let tr14 = 0, p14 = 0, m14 = 0, dx14 = 0;
  for (let i = 1; i < N; i++) {
    const tr = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i], pdm = up > dn && up > 0 ? up : 0, mdm = dn > up && dn > 0 ? dn : 0;
    if (i <= n) { tr14 += tr; p14 += pdm; m14 += mdm; } else { tr14 = tr14 - tr14 / n + tr; p14 = p14 - p14 / n + pdm; m14 = m14 - m14 / n + mdm; }
    atr[i] = i < n ? tr14 / i : tr14 / n;
    if (i >= n) { pdi[i] = tr14 ? 100 * p14 / tr14 : 0; mdi[i] = tr14 ? 100 * m14 / tr14 : 0;
      const dx = pdi[i] + mdi[i] ? 100 * Math.abs(pdi[i] - mdi[i]) / (pdi[i] + mdi[i]) : 0;
      dx14 = i < 2 * n ? dx14 + dx / n : (dx14 * (n - 1) + dx) / n; adx[i] = dx14; }
  }
  return { atr, adx, pdi, mdi };
}
function supertrend(h, l, c, atr, n = 10, m = 3) {
  const N = c.length, dir = new Array(N).fill(1); let ub = 0, lb = 0;
  for (let i = 1; i < N; i++) {
    const mid = (h[i] + l[i]) / 2, bu = mid + m * atr[i], bl = mid - m * atr[i];
    ub = bu < ub || c[i - 1] > ub ? bu : ub; lb = bl > lb || c[i - 1] < lb ? bl : lb;
    dir[i] = dir[i - 1] === 1 ? (c[i] < lb ? -1 : 1) : (c[i] > ub ? 1 : -1);
  }
  return dir;
}
function regQuality(c, end, n = 30) { // slope (%/day) × R² over the last n closes up to end
  const s = Math.max(0, end - n + 1), y = []; for (let i = s; i <= end; i++) y.push(Math.log(c[i]));
  const m = y.length; if (m < 10) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0; y.forEach((v, i) => { sx += i; sy += v; sxx += i * i; sxy += i * v; });
  const b = (m * sxy - sx * sy) / (m * sxx - sx * sx || 1), a = (sy - b * sx) / m;
  let ssr = 0, sst = 0; const my = sy / m; y.forEach((v, i) => { ssr += (v - (a + b * i)) ** 2; sst += (v - my) ** 2; });
  const r2 = sst ? 1 - ssr / sst : 0; return b * 100 * Math.max(0, r2);
}
function swings(h, l, end, k = 3, look = 90) { // last two confirmed swing highs and lows up to end
  const H = [], L = [];
  for (let i = Math.max(k, end - look); i <= end - k; i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++) { if (h[i] <= h[i - j] || h[i] < h[i + j]) hi = false; if (l[i] >= l[i - j] || l[i] > l[i + j]) lo = false; }
    if (hi) H.push(h[i]); if (lo) L.push(l[i]);
  }
  return { H: H.slice(-2), L: L.slice(-2) };
}

// Everything that can be worked out once for a series; score(i) then only reads these arrays (causal: bar i only)
function prepare(k) {
  const t = k.map((x) => x[0]), o = k.map((x) => x[1]), h = k.map((x) => x[2]), l = k.map((x) => x[3]), c = k.map((x) => x[4]), v = k.map((x) => x[5]);
  const e20 = ema(c, 20), e50 = ema(c, 50), e100 = ema(c, 100), e200 = ema(c, 200), e12 = ema(c, 12), e26 = ema(c, 26);
  const macd = c.map((_, i) => e12[i] - e26[i]), sig = ema(macd, 9), hist = macd.map((m, i) => m - sig[i]);
  const R = rsi(c), A = atrAdx(h, l, c), st = supertrend(h, l, c, A.atr);
  const obv = [0]; for (let i = 1; i < c.length; i++) obv.push(obv[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0));
  return { t, o, h, l, c, v, e20, e50, e100, e200, hist, R, ...A, st, obv, n: c.length };
}

// Bullish signals earn points, so a coin going nowhere lands around 35, not 50; the bands below reflect that.
const LABELS = [[75, "Strong bullish"], [60, "Bullish"], [30, "Neutral"], [15, "Bearish"], [-1, "Strong bearish"]];
const labelOf = (s) => LABELS.find(([m]) => s >= m)[1];

function scoreAt(P, i, h4) {
  if (i < 60) return null;
  const { c, h, l, v } = P, sig = [];
  let pts = 0;
  const add = (ok, w, good, bad) => { pts += ok ? w : 0; sig.push({ ok: !!ok, w, t: ok ? good : bad }); };
  const longE = i >= 200 ? P.e200 : P.e100, longN = i >= 200 ? "EMA 200" : "EMA 100";
  // Trend (30)
  add(c[i] > P.e20[i], 7, "Price above EMA 20", "Price below EMA 20");
  add(P.e20[i] > P.e50[i], 8, "EMA 20 above EMA 50", "EMA 20 below EMA 50");
  add(P.e50[i] > longE[i], 8, `EMA 50 above ${longN}`, `EMA 50 below ${longN}`);
  add(P.e50[i] > P.e50[i - 10], 7, "EMA 50 rising", "EMA 50 falling");
  // Strength (15)
  const adx = P.adx[i], bullDI = P.pdi[i] > P.mdi[i];
  pts += bullDI ? (adx >= 35 ? 15 : adx >= 25 ? 11 : adx >= 18 ? 5 : 0) : 0;
  sig.push({ ok: bullDI && adx >= 25, w: 15, t: `ADX ${adx.toFixed(0)}, ${bullDI ? "buyers (+DI) in control" : "sellers (−DI) in control"}${adx < 20 ? ", weak trend" : adx >= 35 ? ", strong trend" : ""}` });
  // Momentum (15)
  add(P.hist[i] > 0 && P.hist[i] > P.hist[i - 1], 8, "MACD histogram positive and rising", P.hist[i] > 0 ? "MACD positive but fading" : "MACD histogram negative");
  if (P.hist[i] > 0 && P.hist[i] <= P.hist[i - 1]) pts += 3;
  const r = P.R[i];
  add(r >= 50 && r <= 72, 7, `RSI ${r.toFixed(0)}: healthy momentum`, r > 72 ? `RSI ${r.toFixed(0)}: overbought` : `RSI ${r.toFixed(0)}: weak momentum`);
  // Structure (12)
  const sw = swings(h, l, i), hh = sw.H.length === 2 && sw.H[1] > sw.H[0], hl = sw.L.length === 2 && sw.L[1] > sw.L[0];
  add(hh && hl, 8, "Higher highs and higher lows", hh ? "Higher highs, but not higher lows" : hl ? "Higher lows, but not higher highs" : "No higher highs / higher lows");
  let hi20 = 0; for (let j = i - 19; j <= i; j++) hi20 = Math.max(hi20, h[j]);
  add(c[i] >= hi20 - 0.5 * P.atr[i], 4, "At or near the 20-day high (breakout zone)", "Below the 20-day high");
  // Supertrend (8)
  add(P.st[i] === 1, 8, "Supertrend up", "Supertrend down");
  // Quality (8)
  const q = regQuality(c, i); pts += Math.max(0, Math.min(8, q * 8 / 0.6)); sig.push({ ok: q > 0.25, w: 8, t: q > 0.25 ? "Steady 30-day climb" : q > 0 ? "Choppy 30-day climb" : "No steady 30-day climb" });
  // Volume (6)
  let upV = 0, dnV = 0; for (let j = i - 19; j <= i; j++) { if (c[j] > c[j - 1]) upV += v[j]; else dnV += v[j]; }
  add(upV > dnV && P.obv[i] > P.obv[i - 20], 6, "Volume backs the rise (OBV up)", "Volume doesn't back the rise");
  // 4 hours (6), only for the latest bar
  if (h4) add(h4.ok, 6, "4-hour chart agrees", "4-hour chart doesn't agree yet");
  else pts += 3; // history days: neutral credit
  // Penalties
  const stretch = (c[i] - P.e20[i]) / (P.atr[i] || 1);
  if (r > 78) { pts -= 8; sig.push({ ok: false, w: 0, t: `RSI ${r.toFixed(0)}: very stretched, pullback risk` }); }
  if (stretch > 3) { pts -= 6; sig.push({ ok: false, w: 0, t: `${stretch.toFixed(1)} ATR above EMA 20: chasing risk` }); }
  const score = Math.max(0, Math.min(100, Math.round(pts)));
  return { score, label: labelOf(score), sig, adx, rsi: r, stretch };
}

function fourHour(k4) {
  if (!k4 || k4.length < 60) return null;
  const P = prepare(k4), i = P.n - 1;
  return { ok: P.c[i] > P.e50[i] && P.hist[i] > 0, above: P.c[i] > P.e50[i], macd: P.hist[i] > 0 };
}

function history(P, label, ahead) { // how the price moved `ahead` days after past days with this label
  const same = [], all = [];
  for (let i = 60; i + ahead < P.n; i++) {
    const s = scoreAt(P, i, null); if (!s) continue;
    const ret = P.c[i + ahead] / P.c[i] - 1; all.push(ret);
    const bull = label === "Strong bullish" || label === "Bullish";
    if (s.label === label || (bull && label === "Bullish" && s.label === "Strong bullish")) same.push(ret);
  }
  const stat = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return { n: a.length, up: a.filter((x) => x > 0).length / a.length, med: s[Math.floor(s.length / 2)] }; };
  return { same: stat(same), base: stat(all) };
}

function analyse(k1d, k4h) {
  if (!k1d || k1d.length < 80) return { ok: false, why: "Not enough daily history (needs 80+ days)." };
  const P = prepare(k1d), i = P.n - 1, h4 = fourHour(k4h), s = scoreAt(P, i, h4);
  const c = P.c[i], atr = P.atr[i], sw = swings(P.h, P.l, i);
  const ret = (d) => (i - d >= 0 ? c / P.c[i - d] - 1 : null);
  const support = sw.L.length ? sw.L[sw.L.length - 1] : null;
  return {
    ok: true, price: c, score: s.score, label: s.label, signals: s.sig, adx: s.adx, rsi: s.rsi, h4,
    r7: ret(7), r30: ret(30), r90: ret(90), atrPct: atr / c,
    levels: { stop: c - 2 * atr, target: c + 3 * atr, support: support && support < c ? support : null, ema20: P.e20[i], ema50: P.e50[i] },
    hist7: history(P, s.label, 7), hist14: history(P, s.label, 14), days: P.n,
    spark: P.c.slice(-90),
  };
}

const api = { analyse, prepare, scoreAt, ema, rsi, atrAdx, supertrend, labelOf };
if (typeof module === "object" && module.exports) module.exports = api; else root.WPFutures = api;
})(typeof self !== "undefined" ? self : this);
