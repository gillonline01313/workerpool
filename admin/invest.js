/* Admin → Investments. Four views:
   1. Calculator   — target selling price and stop-loss price from a buy price (5 decimals), investment (margin),
                     leverage, profit and loss amounts, long or short, with fees and NSE tick rounding.
   2. Big gainers  — top 24-hour crypto gainers (CoinGecko), 7-day chart, buy / stop / target, Monte Carlo odds.
   3. Broke resistance — Crypto.com coins whose finished 1-minute candle just closed above R1 / R2 / R3
                     (daily pivots from yesterday's high, low and close).
   4. Closing in   — how much of the gap between each coin's last-hour average price and its next resistance
                     level has been covered (50 / 70 / 80% marks).
      Closing in: India — the same check for NSE stocks (Nifty 50 / Next 50 / your own list), in rupees (Yahoo Finance).
   5. Mutual funds — Indian Direct Plan Growth funds ranked by steadiness over the last year, with a block-bootstrap
                     Monte Carlo of the next 12 months from 3 years of daily NAVs (MFAPI.in).
   Data comes from /api/invest (admin only). Every scan runs once when you press its button, never in the background.
   Not financial advice; the page says so. */
(function () {
"use strict";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let KEY = "", ROOT = null, view = "calc";
const LS = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };

const css = `
.iv{display:flex;flex-direction:column;gap:14px}
.iv-seg{display:flex;flex-wrap:wrap;gap:6px}
.iv-seg button{font:inherit;font-weight:600;padding:9px 16px;border-radius:999px;border:1px solid var(--line);background:transparent;color:var(--fg);cursor:pointer}
.iv-seg button[aria-pressed="true"]{background:var(--fg);color:var(--surface);border-color:var(--fg)}
.iv-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px}
.iv-note{font-size:.8rem;color:var(--muted);margin:0}
.iv-hd{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-end}
.iv-hd h2{margin:0;font-family:var(--display);font-size:1.35rem}
.iv-hd p{margin:4px 0 0;max-width:62ch}
.iv-go{font:inherit;font-weight:700;padding:11px 22px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer}
.iv-go:disabled{opacity:.55;cursor:progress}
.iv-msg{font-size:.9rem;font-weight:500;margin:0;min-height:1.4em}.iv-msg.err{color:#b3412e}
.iv-set{display:flex;flex-wrap:wrap;gap:10px 16px}
.iv-set label{display:flex;flex-direction:column;gap:4px;font-size:.8rem;color:var(--muted)}
.iv-set select,.iv-set input{font:inherit;min-height:40px;padding:0 10px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--fg)}
.iv-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(330px,100%),1fr));gap:14px}
.iv-c{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px}
.iv-c.dim{opacity:.6}
.iv-ct{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}.iv-ct h3{margin:0;font-family:var(--display);font-size:1.3rem}
.iv-pill{display:inline-block;font-size:.72rem;font-weight:700;padding:3px 9px;border-radius:999px;border:1.5px solid currentColor}
.iv-pill.solid{background:var(--fg);color:var(--surface);border-color:var(--fg)}.iv-pill.hot{background:#b3412e;color:#fff;border-color:#b3412e}.iv-pill.x{color:#b3412e}.iv-pill.p{color:var(--muted)}
.iv-big{font-size:1.15rem;font-weight:700}
.iv-trio{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid var(--line);padding-top:8px;gap:6px;font-size:.78rem;color:var(--muted)}
.iv-trio b{display:block;font-size:1rem;color:var(--fg)}
.iv-ch{width:100%;height:90px;display:block}
.iv-bar{display:flex;height:12px;border-radius:3px;overflow:hidden}.iv-bar i{display:block}
.iv-bar .t{background:var(--fg)}.iv-bar .n{background:var(--line)}.iv-bar .s{background:#b3412e}
.iv-odds{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));font-size:.78rem;color:var(--muted);margin-top:6px}.iv-odds b{display:block;font-size:1.05rem;color:var(--fg)}
.iv-fl{margin:0;padding:0;list-style:none;font-size:.84rem}.iv-fl li{padding:2px 0 2px 14px;position:relative}
.iv-fl li::before{content:"";position:absolute;left:0;top:.6em;width:6px;height:6px;background:#b3412e;border-radius:50%}
.iv-empty{border:1px dashed var(--line);border-radius:14px;padding:22px;text-align:center;color:var(--muted)}
.iv-gap{position:relative;height:18px;background:var(--line);border-radius:4px;margin:30px 0 26px}
.iv-gap i{position:absolute;inset:0 auto 0 0;background:var(--fg);border-radius:4px}
.iv-gap u{position:absolute;top:-4px;bottom:-4px;width:2px;background:#b3412e}
.iv-gap u span{position:absolute;top:-19px;left:50%;transform:translateX(-50%);font-size:.7rem;color:#b3412e;font-weight:700}
.iv-gap em{position:absolute;bottom:-22px;font-style:normal;font-size:.78rem;color:var(--muted);white-space:nowrap}.iv-gap em.l{left:0}.iv-gap em.r{right:0}
/* calculator */
.iv-calc{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
@media(max-width:760px){.iv-calc{grid-template-columns:minmax(0,1fr)}}
.iv-f{margin-bottom:12px}.iv-f>label{display:block;font-size:.8rem;color:var(--muted);margin-bottom:4px}
.iv-in{display:flex;align-items:center;border:1px solid var(--line);border-radius:10px;background:var(--bg)}
.iv-in span{padding:0 10px;color:var(--muted);font-weight:700}
.iv-in input{flex:1;min-height:48px;border:0;background:transparent;color:var(--fg);font:inherit;font-size:1.25rem;font-weight:700;padding:0 10px 0 0;width:100%}
.iv-in input:focus{outline:none}.iv-in:focus-within{outline:2px solid var(--accent);outline-offset:1px}
.iv-tg{display:flex;border:1px solid var(--line);border-radius:10px;overflow:hidden}
.iv-tg button{flex:1;min-height:40px;font:inherit;font-weight:600;border:0;background:transparent;color:var(--fg);cursor:pointer}
.iv-tg button[aria-pressed="true"]{background:var(--fg);color:var(--surface)}
.iv-row{display:flex;gap:10px;flex-wrap:wrap}.iv-row>*{flex:1 1 140px}
.iv-res{border:1px solid var(--line);border-radius:14px;padding:14px 16px;background:var(--surface)}
.iv-res.sell{border-left:6px solid var(--fg)}.iv-res.stop{border-left:6px solid #b3412e}
.iv-res h3{margin:0;font-size:.85rem;font-weight:500;color:var(--muted)}
.iv-val{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.iv-val b{font-size:clamp(1.8rem,5vw,2.5rem);line-height:1.1;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.iv-res.stop .iv-val b{color:#b3412e}
.iv-val button{font:inherit;font-size:.8rem;font-weight:700;padding:5px 12px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--fg);cursor:pointer}
.iv-lad{position:relative;height:150px;margin-top:6px}
.iv-lad div{position:absolute;left:0;right:0;display:flex;justify-content:space-between;border-top:2px solid var(--fg);padding-top:2px;font-size:.84rem}
.iv-lad .s{border-color:#b3412e;color:#b3412e}.iv-lad .b{border-top-style:dashed;border-color:var(--muted);color:var(--muted)}
.iv-warn{color:#b3412e;font-weight:500;font-size:.9rem;margin:0}
`;

/* ---------- shared helpers ---------- */
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
const pct = (x, d = 0) => (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(d) + "%";
const usd = (x) => { if (!isFinite(x)) return "–"; const a = Math.abs(x), d = a >= 100 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : 6; return "$" + x.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: Math.min(2, d) }); };
const big = (x) => x >= 1e9 ? "$" + (x / 1e9).toFixed(1) + "B" : x >= 1e6 ? "$" + (x / 1e6).toFixed(1) + "M" : x >= 1e3 ? "$" + (x / 1e3).toFixed(0) + "K" : "$" + Math.round(x);
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const $ = (id) => ROOT && ROOT.querySelector("#" + id);
function say(id, t, err) { const e = $(id); if (e) { e.textContent = t; e.className = "iv-msg" + (err ? " err" : ""); } }
async function api(path, extra) {
  const r = await fetch("/api/invest/" + path, { headers: Object.assign({ "x-admin-key": KEY }, extra) });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok || !j || !j.ok) throw Object.assign(new Error((j && j.error) || "The data source didn't answer (" + r.status + "). Try again in a minute."), { auth: !!(j && j.auth) });
  return j;
}
function line(vals, level) {
  const all = level ? [...vals, level] : vals, lo = Math.min(...all), hi = Math.max(...all), k = hi - lo || 1, y = (v) => (42 - (v - lo) / k * 38).toFixed(2);
  const pts = vals.map((v, i) => (i / Math.max(1, vals.length - 1) * 100).toFixed(2) + "," + y(v)).join(" ");
  return `<svg class="iv-ch" viewBox="0 0 100 44" preserveAspectRatio="none" role="img" aria-label="Price chart">${level ? `<line x1="0" x2="100" y1="${y(level)}" y2="${y(level)}" stroke="#b3412e" stroke-width="1.5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : ""}<polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
function mc(r, steps, S, T, seed) {
  if (!r.length) return { pT: 0, pS: 0, pN: 1, aN: 0 };
  const m = r.reduce((a, v) => a + v, 0) / r.length, rr = r.map((v) => v - m), up = Math.log(1 + T), dn = Math.log(1 - S), R = rng(seed), N = 4000;
  let hT = 0, hS = 0, sN = 0;
  for (let k = 0; k < N; k++) { let z = 0, d = 0; for (let j = 0; j < steps; j++) { z += rr[(R() * rr.length) | 0]; if (z >= up) { hT++; d = 1; break; } if (z <= dn) { hS++; d = 1; break; } } if (!d) sN += Math.exp(z) - 1; }
  const pT = hT / N, pS = hS / N, pN = 1 - pT - pS; return { pT, pS, pN, aN: pN ? sN / (N - hT - hS) : 0 };
}
const oddsHTML = (o, a = "take-profit first") => `<div><div class="iv-bar" role="img" aria-label="Simulated odds"><i class="t" style="width:${o.pT * 100}%"></i><i class="n" style="width:${o.pN * 100}%"></i><i class="s" style="width:${o.pS * 100}%"></i></div>
  <div class="iv-odds"><div><b>${Math.round(o.pT * 100)}%</b>${a}</div><div><b>${Math.round(o.pN * 100)}%</b>neither</div><div><b style="color:#b3412e">${Math.round(o.pS * 100)}%</b>stop first</div></div></div>`;
const SO = () => Object.assign({ amt: 15, fee: 1.5 }, LS.get("wp_iv_scan") || {});

/* ---------- 1 · calculator ---------- */
const CDEF = { cur: "$", mode: "frac", side: "long", buy: "", inv: "", lev: "1", pro: "", los: "", fee: "0", tick: "0" };
function calcView() {
  const s = Object.assign({}, CDEF, LS.get("wp_iv_calc") || {});
  const tg = (k, opts) => `<div class="iv-tg" role="group">${opts.map(([v, l]) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${s[k] === v}">${l}</button>`).join("")}</div>`;
  const inp = (id, label, cs, step, ph) => `<div class="iv-f"><label for="iv-${id}">${label}</label><div class="iv-in">${cs ? `<span class="iv-cs">${esc(s.cur)}</span>` : ""}<input id="iv-${id}" type="number" inputmode="decimal" min="0" step="${step}" placeholder="${ph}" value="${esc(s[id])}"${cs ? "" : ' style="padding-left:10px"'}>${id === "lev" ? "<span>×</span>" : ""}</div></div>`;
  return `<div class="iv-hd"><div><h2>Target and stop-loss calculator</h2><p class="iv-note">Enter the buy price, how much of your own money is in the trade (margin) and the leverage. Profit and loss are worked out on the full position, the way TradingView and futures accounts do.</p></div></div>
  <div class="iv-calc">
    <div class="iv-card">
      <div class="iv-row"><div class="iv-f"><label>Currency</label>${tg("cur", [["$", "$ Dollars"], ["₹", "₹ Rupees"]])}</div><div class="iv-f"><label>Direction</label>${tg("side", [["long", "Long (buy)"], ["short", "Short (sell)"]])}</div></div>
      ${inp("buy", '<span id="iv-buyL">Buy price</span> (up to 5 decimals)', 1, "0.00001", "147.20000")}
      <div class="iv-row">${inp("inv", "Investment (your margin)", 1, "any", "1000")}<div style="flex:0 1 130px">${inp("lev", "Leverage", 0, "1", "1")}</div></div>
      <div class="iv-row">${inp("pro", "Profit I want", 1, "any", "122")}${inp("los", "Loss I can accept", 1, "any", "50")}</div>
      <div class="iv-f"><label>Quantity</label>${tg("mode", [["frac", "Fractions (crypto)"], ["whole", "Whole shares (stocks)"]])}</div>
      <div class="iv-row iv-set"><label>Fees per buy or sell (%)<input id="iv-fee" type="number" inputmode="decimal" min="0" max="10" step="0.005" value="${esc(s.fee)}"></label>
        <label>Round prices to<select id="iv-tick"><option value="0"${s.tick === "0" ? " selected" : ""}>5 decimals</option><option value="0.05"${s.tick === "0.05" ? " selected" : ""}>0.05 (NSE tick)</option><option value="0.01"${s.tick === "0.01" ? " selected" : ""}>0.01</option></select></label></div>
      <p class="iv-note" style="margin-top:8px">Your TAO trade on TradingView paid about 0.035% per side. Rounding always goes your way: you never make less than the profit or lose more than the loss you entered.</p>
    </div>
    <div style="display:flex;flex-direction:column;gap:12px" aria-live="polite">
      <div class="iv-res sell"><h3 id="iv-sellH">Sell at (target)</h3><div class="iv-val"><b id="iv-sell">–</b><button type="button" data-copy="iv-sell">Copy</button></div><div class="iv-note" style="font-size:.88rem" id="iv-sellSub"></div></div>
      <div class="iv-res stop"><h3>Stop-loss trigger price</h3><div class="iv-val"><b id="iv-stop">–</b><button type="button" data-copy="iv-stop">Copy</button></div><div class="iv-note" style="font-size:.88rem" id="iv-stopSub"></div></div>
      <div class="iv-card"><h3 class="iv-note" style="font-size:.85rem;margin:0">Where the prices sit</h3><div class="iv-lad" id="iv-lad"></div><p class="iv-note" id="iv-qty"></p></div>
      <p class="iv-warn" id="iv-warn"></p>
    </div>
  </div>
  <p class="iv-note">For a stop-loss limit order, use the trigger price above and set the limit a little past it so the order still fills in a fast move. Prices can jump past a stop, so the real loss can be larger. At 10× leverage a 1% move is 10% of your margin.</p>`;
}
const ceilTo = (x, t) => t ? Math.ceil(x / t - 1e-9) * t : Math.ceil(x * 1e5 - 1e-6) / 1e5;
const floorTo = (x, t) => t ? Math.floor(x / t + 1e-9) * t : Math.floor(x * 1e5 + 1e-6) / 1e5;
function calc() {
  const s = Object.assign({}, CDEF, LS.get("wp_iv_calc") || {});
  ["buy", "inv", "lev", "pro", "los", "fee", "tick"].forEach((k) => { const e = $("iv-" + k); if (e) s[k] = e.value; });
  LS.set("wp_iv_calc", s);
  const cur = s.cur, fmt = (x) => isFinite(x) ? cur + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 }) : "–";
  const money = (x) => cur + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  ROOT.querySelectorAll(".iv-cs").forEach((e) => (e.textContent = cur));
  const buy = +s.buy, inv = +s.inv, P = +s.pro || 0, L = +s.los || 0, f = (+s.fee || 0) / 100, tick = +s.tick, lev = Math.max(1, +s.lev || 1), long = s.side === "long";
  $("iv-buyL").textContent = long ? "Buy price" : "Entry (sell) price";
  $("iv-sellH").textContent = long ? "Sell at (target)" : "Buy back at (target)";
  const w = $("iv-warn"), blank = (msg) => { $("iv-sell").textContent = $("iv-stop").textContent = "–"; $("iv-sellSub").textContent = $("iv-stopSub").textContent = $("iv-qty").textContent = ""; $("iv-lad").innerHTML = ""; w.textContent = msg; };
  w.textContent = "";
  if (!(buy > 0) || !(inv > 0)) return blank("Enter a buy price and an investment amount above zero.");
  let q = lev > 1 ? inv * lev / buy : inv / (buy * (1 + f));
  if (s.mode === "whole") q = Math.floor(q + 1e-9);
  if (q <= 0) return blank("The investment is less than one share at this price. Switch to Fractions, or invest more.");
  const cost = q * buy * (1 + f), value = q * buy;
  let sell, stop, realP, realL;
  if (long) { sell = ceilTo((P / q + buy * (1 + f)) / (1 - f), tick); stop = ceilTo((buy * (1 + f) - L / q) / (1 - f), tick); realP = q * sell * (1 - f) - cost; realL = cost - q * stop * (1 - f); }
  else { sell = floorTo((q * buy * (1 - f) - P) / (q * (1 + f)), tick); stop = floorTo((q * buy * (1 - f) + L) / (q * (1 + f)), tick); realP = q * buy * (1 - f) - q * sell * (1 + f); realL = q * stop * (1 + f) - q * buy * (1 - f); }
  const liq = lev > 1 ? (long ? buy * (1 - 1 / lev + 0.005) : buy * (1 + 1 / lev - 0.005)) : NaN;
  $("iv-sell").textContent = fmt(sell); $("iv-stop").textContent = fmt(stop);
  $("iv-sellSub").innerHTML = `Price ${long ? "rise" : "drop"} needed: <b>${long ? "+" : "−"}${Math.abs((sell / buy - 1) * 100).toFixed(2)}%</b> · profit <b>${money(realP)}</b>${lev > 1 ? ` · <b>${(realP / inv * 100).toFixed(1)}%</b> of your margin` : ""}`;
  $("iv-stopSub").innerHTML = stop > 0 ? `Price ${long ? "drop" : "rise"} allowed: <b>${long ? "−" : "+"}${Math.abs((stop / buy - 1) * 100).toFixed(2)}%</b> · loss <b>${money(realL)}</b>` : "";
  const qs = s.mode === "whole" ? q.toLocaleString("en-US") + " shares" : q.toLocaleString("en-US", { maximumFractionDigits: 8 }) + " units";
  $("iv-qty").textContent = (lev > 1 ? `Position: ${qs} worth ${money(value)} (your ${money(inv)} × ${lev}). Fees on the full position: about ${money(value * f * 2)} for the round trip.${isFinite(liq) ? " Rough liquidation price: " + fmt(liq) + " (check your exchange)." : ""}` : `You ${long ? "buy" : "sell"} ${qs} for ${money(cost)}${f ? " including fees" : ""}.${s.mode === "whole" && inv - cost > 0.005 ? " " + money(inv - cost) + " of your investment is left over." : ""}`) + ` Risk to reward: 1 : ${L > 0 ? (realP / realL).toFixed(2) : "–"}.`;
  if (long && stop <= 0) { w.textContent = "The loss is as big as the whole investment, so there is no stop-loss price above zero. Lower the loss amount."; $("iv-stop").textContent = "–"; }
  else if (!long && sell <= 0) { w.textContent = "That profit would need the price to fall below zero. Lower the profit amount."; $("iv-sell").textContent = "–"; }
  else if (isFinite(liq) && (long ? stop <= liq : stop >= liq)) w.textContent = "Your stop-loss is past the rough liquidation price, so the exchange would close the trade first and you would lose your whole margin. Lower the loss amount or the leverage.";
  else if (lev > 1 && L > inv) w.textContent = "The loss is bigger than your margin.";
  else if (L === 0) w.textContent = "Enter a loss amount to get a stop-loss price.";
  if (f > 0 && f * 200 >= Math.abs(sell / buy - 1) * 50) w.textContent += (w.textContent ? " " : "") + "Fees take a big share of this target. Consider a larger profit goal.";
  const hi = Math.max(sell, stop, buy), lo = Math.max(0, Math.min(stop, sell, buy)), span = hi - lo || 1, y = (v) => (1 - (v - lo) / span) * 120 + 6;
  $("iv-lad").innerHTML = [[sell, (long ? "Sell " : "Buy back ") + fmt(sell), ""], [buy, (long ? "Buy " : "Entry ") + fmt(buy), "b"], [stop > 0 ? stop : NaN, "Stop " + fmt(stop), "s"]].filter((a) => isFinite(a[0])).map(([v, t, c]) => `<div class="${c}" style="top:${y(v).toFixed(1)}px"><span>${esc(t)}</span><span>${v === buy ? "" : ((v / buy - 1) * 100 > 0 ? "+" : "") + ((v / buy - 1) * 100).toFixed(2) + "%"}</span></div>`).join("");
}
function bindCalc() {
  ["buy", "inv", "lev", "pro", "los", "fee", "tick"].forEach((k) => $("iv-" + k).addEventListener("input", calc));
  ROOT.querySelectorAll(".iv-tg button").forEach((b) => (b.onclick = () => {
    const s = Object.assign({}, CDEF, LS.get("wp_iv_calc") || {}); s[b.dataset.k] = b.dataset.v; LS.set("wp_iv_calc", s);
    ROOT.querySelectorAll(`.iv-tg button[data-k="${b.dataset.k}"]`).forEach((x) => x.setAttribute("aria-pressed", x === b)); calc();
  }));
  ROOT.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => { const t = $(b.dataset.copy).textContent.replace(/[^0-9.]/g, ""); try { await navigator.clipboard.writeText(t); b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1500); } catch (e) { b.textContent = "Copy failed"; } }));
  calc();
}

/* ---------- 2 · big gainers ---------- */
let G = null;
function analyseG(c, o) {
  const s = c.s.filter((x) => x > 0), r = []; for (let i = 1; i < s.length; i++) r.push(Math.log(s[i] / s[i - 1]));
  const stepH = 168 / Math.max(1, r.length), m = r.reduce((a, b) => a + b, 0) / r.length, sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length), sdDay = sd * Math.sqrt(24 / stepH);
  const S = Math.min(0.3, Math.max(0.08, sdDay)), T = Math.round(S * 150) / 100, n = Math.max(1, Math.round(o.hor / stepH));
  const od = mc(r, n, S, T, hash(c.id)), exp = o.amt * (od.pT * T - od.pS * S + od.pN * od.aN) - o.amt * o.fee / 100 * 2;
  const hi = Math.max(...s), lo = Math.min(...s), p = c.p, turn = c.mc ? c.vol / c.mc : 0, fl = [];
  if (c.ch >= 60) fl.push("Jumped " + Math.round(c.ch) + "% in a day. Late buyers often get caught in the drop.");
  if (c.vol < 250000 || (c.mc && turn < 0.02)) fl.push("Hardly traded (" + big(c.vol) + " today). It may be hard to sell.");
  if (turn > 1.5) fl.push("Traded " + turn.toFixed(1) + "× its whole value today, which can reverse fast.");
  if (c.mc && c.mc < 25e6) fl.push("Small (" + big(c.mc) + " market cap), so it moves hard both ways.");
  if (c.fdv && c.mc && c.fdv / c.mc > 2.5) fl.push("Only " + Math.round(c.mc / c.fdv * 100) + "% of its tokens are out yet.");
  if (p < hi * 0.85) fl.push("Still " + Math.round((1 - p / hi) * 100) + "% below its high from this week.");
  let st = "w", lab = "Worth watching";
  if (c.vol < 250000 || (c.mc && turn < 0.02)) { st = "x"; lab = "Skip: too thin"; }
  else if (p < hi * 0.85 && p < s[s.length - 3]) { st = "p"; lab = "Fading"; }
  else if (c.ch >= 60 || p / lo >= 2.2) { st = "p"; lab = "Ran far, wait for a dip"; }
  return { c, s, S, T, od, exp, st, lab, fl };
}
function gainView() {
  const o = Object.assign({ hor: 24 }, SO());
  return `<div class="iv-hd"><div><h2>Big gainers today</h2><p class="iv-note">Coins up the most in 24 hours among the top 500 on CoinGecko. Each card shows a buy price, stop-loss and take-profit set from the coin's own swings, and simulated odds of reaching the take-profit first.</p></div><button class="iv-go" type="button" id="iv-gscan">Scan gainers</button></div>
  <div class="iv-set"><label>Amount per trade ($)<input id="iv-amt" type="number" min="1" value="${esc(o.amt)}"></label><label>Fees per buy or sell (%)<input id="iv-fee2" type="number" min="0" step="0.05" value="${esc(o.fee)}"></label><label>Look-ahead<select id="iv-hor">${[6, 12, 24, 48].map((h) => `<option value="${h}"${+o.hor === h ? " selected" : ""}>${h} hours</option>`).join("")}</select></label></div>
  <p class="iv-msg" id="iv-gmsg">${G ? "" : "Press Scan gainers. It looks once, then stops."}</p><div class="iv-cards" id="iv-glist"></div>`;
}
function renderG() {
  if (!G) return;
  const o = Object.assign({ hor: 24 }, SO());
  const A = G.coins.map((c) => analyseG(c, o)).sort((a, b) => (a.st === "x") - (b.st === "x") || b.exp - a.exp);
  say("iv-gmsg", "Scanned at " + clock(G.t) + ". " + A.filter((a) => a.st === "w").length + " of " + A.length + " look worth watching." + (G.partial ? " (CoinGecko returned only the top 250 this time.)" : ""));
  $("iv-glist").innerHTML = A.length ? A.map((a) => { const c = a.c; return `<article class="iv-c${a.st === "x" ? " dim" : ""}">
    <div class="iv-ct"><h3>${esc(c.name)}</h3><span class="iv-note">${esc(c.sym)}</span><span class="iv-big">${esc(pct(c.ch))}</span><span class="iv-pill ${a.st === "w" ? "solid" : a.st}">${esc(a.lab)}</span></div>
    <div>${esc(usd(c.p))} <span class="iv-note" style="display:inline">· cap ${esc(big(c.mc))} · volume ${esc(big(c.vol))}</span></div>
    ${line(a.s)}<span class="iv-note" style="margin-top:-8px">Last 7 days</span>
    <div class="iv-trio"><div>Buy near<b>${esc(usd(c.p))}</b></div><div>Stop-loss<b style="color:#b3412e">${esc(usd(c.p * (1 - a.S)))}</b>−${Math.round(a.S * 100)}%</div><div>Take profit<b>${esc(usd(c.p * (1 + a.T)))}</b>+${Math.round(a.T * 100)}%</div></div>
    ${oddsHTML(a.od)}
    <span class="iv-note">Next ${o.hor} hours, 4,000 simulated runs. Average result on $${esc(o.amt)} after fees: ${a.exp >= 0 ? "+" : "−"}$${Math.abs(a.exp).toFixed(2)}.</span>
    ${a.fl.length ? `<ul class="iv-fl">${a.fl.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
    <span class="iv-note"><a href="https://www.coingecko.com/en/coins/${encodeURIComponent(c.id)}" target="_blank" rel="noopener">CoinGecko page, including where it trades ↗</a></span>
  </article>`; }).join("") : `<div class="iv-empty">No gainers came back.</div>`;
}
function bindG() {
  const save = () => { LS.set("wp_iv_scan", Object.assign(SO(), { amt: +$("iv-amt").value || 15, fee: +$("iv-fee2").value || 0, hor: +$("iv-hor").value })); renderG(); };
  ["iv-amt", "iv-fee2", "iv-hor"].forEach((id) => $(id).addEventListener("change", save));
  $("iv-gscan").onclick = async () => {
    const b = $("iv-gscan"); b.disabled = true; say("iv-gmsg", "Fetching the top gainers…");
    try { const j = await api("gainers"); G = { t: j.t || Date.now(), coins: j.coins || [], partial: j.partial }; renderG(); }
    catch (e) { say("iv-gmsg", e.message, 1); } finally { b.disabled = false; }
  };
  renderG();
}

/* ---------- Crypto.com 1-minute check (views 3 and 4) ---------- */
let X = null;
const toK = (k) => k.map((a) => ({ t: a[0], h: a[1], l: a[2], c: a[3], v: a[4] }));
async function coin(u) {
  const [m1, d1] = await Promise.all([api("candles?tf=1m&i=" + encodeURIComponent(u.i)), api("candles?tf=1D&i=" + encodeURIComponent(u.i))]);
  const M = toK(m1.k), D = toK(d1.k); if (M.length < 12 || D.length < 2) return null;
  const now = Date.now(), d0 = new Date(), day = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate());
  const y = D.find((k) => k.t === day - 864e5) || D[D.length - 2];
  const P = (y.h + y.l + y.c) / 3, R1 = 2 * P - y.l, R2 = P + (y.h - y.l), R3 = y.h + 2 * (P - y.l);
  const C = M.filter((k) => k.t + 6e4 <= now + 3000); if (C.length < 12) return null;
  const vs = C.slice(-31, -1).map((k) => k.v).filter((v) => v > 0).sort((a, b) => a - b), med = vs.length ? vs[vs.length >> 1] : 0;
  const avg = (a) => a.reduce((s, k) => s + k.c, 0) / a.length, s20 = avg(C.slice(-20)), s20p = avg(C.slice(-30, -10));
  const vw = C.reduce((s, k) => s + k.v, 0), base = vw > 0 ? C.reduce((s, k) => s + k.c * k.v, 0) / vw : avg(C);
  return { u, C, last: C[C.length - 1], R1, R2, R3, med, base, up: C[C.length - 1].c > s20 && s20 > s20p, now };
}
async function cxCheck(n, msgId) {
  say(msgId, "Finding the most-traded coins on Crypto.com…");
  const T = await api("tickers"), U = (T.list || []).slice(0, n), out = []; let done = 0, failed = 0;
  for (let i = 0; i < U.length; i += 5) {
    await Promise.all(U.slice(i, i + 5).map((u) => coin(u).then((x) => { if (x) out.push(x); }, () => { failed++; }).finally(() => { done++; say(msgId, "Checked " + done + " of " + U.length + " coins…"); })));
  }
  X = { t: Date.now(), list: out, failed }; return X;
}
const BO = () => Object.assign({ win: 1, n: 25, bhor: 60, apct: 50, awin: 5 }, LS.get("wp_iv_bo") || {});
function setBO(k, v) { const s = BO(); s[k] = v; LS.set("wp_iv_bo", s); }

/* ---------- 3 · broke resistance ---------- */
function brkOf(x, win) {
  const C = x.C;
  for (let i = C.length - 1; i > 0; i--) {
    const ago = (x.now - (C[i].t + 6e4)) / 6e4; if (ago > win) break;
    for (const [n, L] of [["R3", x.R3], ["R2", x.R2], ["R1", x.R1]]) if (C[i].c > L && C[i - 1].c <= L) return { n, L, k: C[i], ago: Math.max(0, ago), vr: x.med ? C[i].v / x.med : 0 };
  }
  return null;
}
function boView() {
  const s = BO();
  return `<div class="iv-hd"><div><h2>Just broke resistance</h2><p class="iv-note">Coins whose price just closed above a resistance level (R1, R2 or R3) on a 1-minute chart (Crypto.com). The dashed line on each chart is the level it broke.</p></div><button class="iv-go" type="button" id="iv-bscan">Check breakouts</button></div>
  <div class="iv-set"><label>Broke within<select id="iv-win">${[[1, "last 1 minute"], [3, "last 3 minutes"], [5, "last 5 minutes"], [15, "last 15 minutes"]].map(([v, l]) => `<option value="${v}"${+s.win === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>Coins to check<select id="iv-n">${[15, 25, 40].map((v) => `<option value="${v}"${+s.n === v ? " selected" : ""}>Top ${v} by volume</option>`).join("")}</select></label>
    <label>Look-ahead for odds<select id="iv-bhor">${[[30, "30 minutes"], [60, "1 hour"], [240, "4 hours"]].map(([v, l]) => `<option value="${v}"${+s.bhor === v ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
  <p class="iv-msg" id="iv-bmsg">${X ? "" : "Press Check breakouts. It checks each coin once, then stops."}</p><div class="iv-cards" id="iv-blist"></div>`;
}
function renderB() {
  if (!X || !$("iv-blist")) return;
  const s = BO(), o = SO(), win = +s.win, rank = { R3: 3, R2: 2, R1: 1 };
  const B = X.list.map((x) => ({ x, b: brkOf(x, win) })).filter((z) => z.b).sort((p, q) => rank[q.b.n] - rank[p.b.n] || (q.x.up - p.x.up) || q.b.vr - p.b.vr).slice(0, 10);
  const w = win === 1 ? "the last minute" : "the last " + win + " minutes";
  say("iv-bmsg", (B.length ? B.length + " of " + X.list.length + " coins broke a resistance level in " + w + "." : "None of the " + X.list.length + " coins broke R1, R2 or R3 in " + w + ". Try a longer window, or check again shortly.") + " Checked at " + clock(X.t) + ".");
  $("iv-blist").innerHTML = B.length ? B.map(({ x, b }) => {
    const e = x.last.c, g = x.R3 - x.R2, lv = [x.R1, x.R2, x.R3, x.R3 + g, x.R3 + 2 * g, x.R3 + 3 * g];
    const stop = Math.min(b.L * 0.996, e * 0.997), tgt = lv.find((L) => L > e * 1.005) || e * 1.01, S = 1 - stop / e, T = tgt / e - 1;
    const r = []; for (let i = 1; i < x.C.length; i++) r.push(Math.log(x.C[i].c / x.C[i - 1].c));
    const od = mc(r, +s.bhor, S, T, hash(x.u.i)), ex = o.amt * (od.pT * T - od.pS * S + od.pN * od.aN) - o.amt * o.fee / 100 * 2;
    return `<article class="iv-c">
      <div class="iv-ct"><h3>${esc(x.u.b)}</h3><span class="iv-pill ${b.n === "R1" ? "solid" : "hot"}">Broke ${esc(b.n)}</span><span class="iv-note">${b.ago < 1 ? "under a minute ago" : esc(Math.round(b.ago) + " min ago")}</span></div>
      <div><span class="iv-big">${esc(usd(e))}</span> <span class="iv-note" style="display:inline">· ${esc(pct((e / b.L - 1) * 100, 2))} above ${esc(b.n)} (${esc(usd(b.L))})</span></div>
      ${line(x.C.map((k) => k.c), b.L)}<span class="iv-note" style="margin-top:-8px">Last ${x.C.length} minutes · dashed line = ${esc(b.n)}</span>
      <div><span class="iv-pill ${b.vr >= 2 ? "solid" : "p"}">${b.vr ? esc(b.vr.toFixed(1) + "× usual volume") : "volume unknown"}</span> <span class="iv-pill ${x.up ? "solid" : "p"}">${x.up ? "Uptrend" : "Trend not confirmed"}</span></div>
      <div class="iv-trio"><div>Price now<b>${esc(usd(e))}</b></div><div>Stop-loss<b style="color:#b3412e">${esc(usd(stop))}</b>−${esc((S * 100).toFixed(1))}%</div><div>Take profit<b>${esc(usd(tgt))}</b>+${esc((T * 100).toFixed(1))}%</div></div>
      ${oddsHTML(od)}
      <span class="iv-note">Next ${+s.bhor >= 60 ? +s.bhor / 60 + " hour" + (+s.bhor > 60 ? "s" : "") : s.bhor + " minutes"}. Average result on $${esc(o.amt)} after fees: ${ex >= 0 ? "+" : "−"}$${Math.abs(ex).toFixed(2)}.</span>
    </article>`; }).join("") : `<div class="iv-empty">No breakouts in ${esc(w)}.</div>`;
}

/* ---------- 4 · closing in ---------- */
function ciView() {
  const s = BO();
  return `<div class="iv-hd"><div><h2>Closing in on resistance</h2><p class="iv-note">Each bar runs from the coin's average price over the last hour (left) to its next resistance level (right). The black fill is how far the price has climbed toward it. Coins that already broke through are under Broke resistance.</p></div><button class="iv-go" type="button" id="iv-cscan">Check closing in</button></div>
  <div class="iv-set"><label>Show coins past<select id="iv-apct">${[50, 70, 80].map((v) => `<option value="${v}"${+s.apct === v ? " selected" : ""}>${v}% of the gap</option>`).join("")}</select></label>
    <label>Recent climb measured over<select id="iv-awin">${[3, 5, 15].map((v) => `<option value="${v}"${+s.awin === v ? " selected" : ""}>last ${v} minutes</option>`).join("")}</select></label>
    <label>Coins to check<select id="iv-cn">${[15, 25, 40].map((v) => `<option value="${v}"${+s.n === v ? " selected" : ""}>Top ${v} by volume</option>`).join("")}</select></label></div>
  <p class="iv-msg" id="iv-cmsg">${X ? "" : "Press Check closing in. It checks each coin once, then stops."}</p><div class="iv-cards" id="iv-clist"></div>`;
}
// Where each price sits between its hour average and the next level above it; closest first.
function closing(list, aw) {
  return list.map((x) => {
    const e = x.last.c, lv = [["R1", x.R1], ["R2", x.R2], ["R3", x.R3]].find(([, v]) => v > x.base); if (!lv) return null;
    const gap = lv[1] - x.base, prog = (e - x.base) / gap, then = x.C[Math.max(0, x.C.length - 1 - aw)].c, climb = prog - (then - x.base) / gap;
    return { x, n: lv[0], L: lv[1], gap, prog, climb, left: lv[1] - e };
  }).filter((z) => z && z.prog > 0 && z.prog < 1).sort((a, b) => b.prog - a.prog);
}
function ciCard(z, th, aw, money, o = {}) {
  const x = z.x, p = Math.min(1, z.prog), ok = p >= th, tag = p >= 0.8 ? "hot" : "solid", avg = o.avg || "hour";
  return `<article class="iv-c${ok ? "" : " dim"}">
      <div class="iv-ct"><h3>${esc(x.u.b)}</h3>${o.sub ? `<span class="iv-note">${esc(o.sub)}</span>` : ""}<span class="iv-pill ${ok ? tag : "p"}">${Math.floor(p * 100)}% of the way to ${esc(z.n)}</span></div>
      <div class="iv-gap" role="img" aria-label="${Math.floor(p * 100)}% of the gap to ${esc(z.n)} covered"><i style="width:${p * 100}%"></i><u style="left:50%"><span>50</span></u><u style="left:70%"><span>70</span></u><u style="left:80%"><span>80</span></u><em class="l">${avg === "hour" ? "Hour avg" : "Avg today"} ${esc(money(x.base))}</em><em class="r">${esc(z.n)} ${esc(money(z.L))}</em></div>
      <div class="iv-trio"><div>Price now<b>${esc(money(x.last.c))}</b>${o.now || ""}</div><div>Still to go<b>${esc(money(z.left))}</b>${esc(((z.L / x.last.c - 1) * 100).toFixed(2))}%</div><div>Last ${aw} min<b style="${z.climb < 0 ? "color:#b3412e" : ""}">${z.climb >= 0 ? "+" : "−"}${Math.abs(Math.round(z.climb * 100))}%</b>of the gap</div></div>
      <span class="iv-note">${x.up ? "In an uptrend." : "Trend not confirmed."} The gap from ${avg === "hour" ? "the hour average" : "today's average"} to ${esc(z.n)} is ${esc(money(z.gap))}; the price has climbed ${esc(money(x.last.c - x.base))} of it.</span>
      ${o.foot || ""}
    </article>`;
}
function renderC() {
  if (!X || !$("iv-clist")) return;
  const s = BO(), th = +s.apct / 100, aw = +s.awin;
  const L = closing(X.list, aw);
  const hit = L.filter((z) => z.prog >= th), show = L.slice(0, Math.max(8, hit.length));
  say("iv-cmsg", (!L.length ? "Every coin checked is either below its hourly average or already past its next resistance level, so none are closing in right now." : hit.length ? hit.length + " coin" + (hit.length > 1 ? "s have" : " has") + " climbed more than " + Math.round(th * 100) + "% of the way to resistance." + (show.length > hit.length ? " Faded cards are the next closest, for reference." : "") : "No coin has climbed " + Math.round(th * 100) + "% of the way yet. Faded cards are the closest ones, for reference.") + " Checked at " + clock(X.t) + ".");
  $("iv-clist").innerHTML = show.length ? show.map((z) => ciCard(z, th, aw, usd)).join("") : `<div class="iv-empty">Nothing closing in right now.</div>`;
}
function bindBC(which) {
  const ids = which === "bo" ? [["iv-win", "win"], ["iv-n", "n"], ["iv-bhor", "bhor"]] : [["iv-apct", "apct"], ["iv-awin", "awin"], ["iv-cn", "n"]];
  ids.forEach(([id, k]) => $(id).addEventListener("change", () => { setBO(k, +$(id).value); which === "bo" ? renderB() : renderC(); }));
  const btn = which === "bo" ? "iv-bscan" : "iv-cscan", msg = which === "bo" ? "iv-bmsg" : "iv-cmsg";
  $(btn).onclick = async () => {
    const b = $(btn); b.disabled = true;
    try { await cxCheck(+BO().n, msg); which === "bo" ? renderB() : renderC(); }
    catch (e) { say(msg, e.message, 1); } finally { b.disabled = false; }
  };
  which === "bo" ? renderB() : renderC();
}

/* ---------- closing in: Indian stocks (NSE) ---------- */
// Index members from 30 September 2026. NSE reviews them every March and September: update these two lines then.
const NIFTY50 = "ADANIENT ADANIPORTS APOLLOHOSP ASIANPAINT AXISBANK BAJAJ-AUTO BAJFINANCE BAJAJFINSV BEL BHARTIARTL BSE CIPLA COALINDIA DRREDDY EICHERMOT ETERNAL GRASIM HCLTECH HDFCBANK HDFCLIFE HINDALCO HINDUNILVR ICICIBANK INDIGO INFY ITC JIOFIN JSWSTEEL KOTAKBANK LT M&M MARUTI MAXHEALTH NESTLEIND NTPC ONGC POWERGRID RELIANCE SBILIFE SHRIRAMFIN SBIN SUNPHARMA TCS TATACONSUM TMPV TATASTEEL TECHM TITAN TRENT ULTRACEMCO".split(" ");
const NEXT50 = "ABB ADANIENSOL ADANIGREEN ADANIPOWER AMBUJACEM BAJAJHLDNG BANKBARODA BPCL BRITANNIA BOSCHLTD CANBK CGPOWER CHOLAFIN CUMMINSIND DIVISLAB DLF DMART GAIL GODREJCP HDFCAMC HAL HINDZINC HYUNDAI POWERINDIA IOC IRFC JINDALSTEL LTM MAZDOCK MUTHOOTFIN PIDILITIND POLYCAB PFC PNB MOTHERSON SIEMENS ENRIN SOLARINDS TATACAP TMCV TATAPOWER TORNTPHARM TVSMOTOR UNIONBANK VAML VBL VEDL IDEA WIPRO ZYDUSLIFE".split(" ");
let NS = null; // { t, list, failed: [], early }
const NSO = () => Object.assign({ set: "n50", apct: 50, awin: 15 }, LS.get("wp_iv_nse") || {});
const myNse = () => LS.get("wp_iv_nse_my") || [];
const nseSet = (v) => v === "my" ? myNse() : [...new Set([...(v === "nn50" ? [] : NIFTY50), ...(v === "n50" ? [] : NEXT50), ...(v === "all" ? myNse() : [])])];
const rs = (x) => isFinite(x) ? "₹" + x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "–";
const crore = (x) => "₹" + (x / 1e7).toLocaleString("en-IN", { maximumFractionDigits: x >= 1e8 ? 0 : 1 }) + " crore";
const ist = (t, o) => new Date(t).toLocaleString("en-IN", Object.assign({ timeZone: "Asia/Kolkata" }, o));
const istClock = (t) => ist(t, { hour: "numeric", minute: "2-digit", hour12: true }) + " India time";
function nseStock(j) {
  const now = Date.now(), M = toK(j.k), C = M.filter((k) => !j.open || k.t + 6e4 <= now + 3000); if (C.length < 10) return null;
  const y = j.prev, P = (y.h + y.l + y.c) / 3, H = C.slice(-60), avg = (a) => a.reduce((s, k) => s + k.c, 0) / a.length;
  const vw = H.reduce((s, k) => s + k.v, 0), base = vw > 0 ? H.reduce((s, k) => s + k.c * k.v, 0) / vw : avg(H), s20 = avg(C.slice(-20));
  return { u: { b: j.s, i: j.s, name: j.name }, C, last: C[C.length - 1], R1: 2 * P - y.l, R2: P + (y.h - y.l), R3: y.h + 2 * (P - y.l), base, full: H.length >= 60,
    up: C.length >= 30 && C[C.length - 1].c > s20 && s20 > avg(C.slice(-30, -10)), now, pc: j.prev.c, ch: j.ch, val: j.val, open: j.open, due: j.due };
}
/* Groww live prices. The access token stays in this browser and goes with each price request; the server passes it to Groww and keeps nothing.
   Groww ends every token at 6:00 AM India time. */
const GW_EVERY = 5000;
let gwTimer = 0, gwBusy = 0, gwErr = "";
const gwEnd = (t) => { const d = 864e5, s = 198e5 - 6 * 36e5; return (Math.floor((t + s) / d) + 1) * d - s; };
const gwTok = () => { const g = LS.get("wp_iv_groww"); return g && g.k && Date.now() < g.end ? g.k : ""; };
const gwLtp = (tok, syms) => api("growwltp?s=" + syms.map(encodeURIComponent).join(","), { "x-groww-token": tok });
function gwBox() {
  const on = gwTok(), old = !on && LS.get("wp_iv_groww");
  return on ? `<div class="iv-card" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between"><div><b>Groww live prices: on</b><p class="iv-note">Works until ${esc(new Date(LS.get("wp_iv_groww").end).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }))} your time, then paste a new token.</p></div><button type="button" class="iv-go" id="iv-gwoff" style="background:transparent;color:var(--fg);border-color:var(--line)">Disconnect</button></div>`
    : `<details class="iv-card"${old ? " open" : ""}><summary style="cursor:pointer;font-weight:700">${old ? "Groww live prices: paste today's token" : "Connect Groww live prices"}</summary>
      <ol style="padding-left:20px;font-size:.9rem;margin:10px 0"><li>Open <a href="https://groww.in/user/profile/trading-apis" target="_blank" rel="noopener">Trading APIs in Groww ↗</a>. The first time, subscribe to the monthly plan there.</li><li>Press Generate API keys, then Access Token, and copy it.</li><li>Paste it here. Groww ends each token at 6:00 AM India time, so you do this once per trading day.</li></ol>
      <div class="iv-set"><label style="flex:1 1 200px">Groww access token<input id="iv-gwk" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste token"></label><button class="iv-go" type="button" id="iv-gwon" style="align-self:flex-end">Connect</button></div>
      <p class="iv-msg" id="iv-gwmsg"></p><p class="iv-note">Treat this token like a password: it can also place orders. It is kept only in this browser. This tool only reads prices with it.</p></details>`;
}
// Put live prices on the last check. The hour average and the levels stay as they were when you pressed Check.
async function gwRefresh() {
  const tok = gwTok(), N = NS; if (!tok || !N || !N.list.length || gwBusy) return;
  gwBusy = 1;
  try {
    const before = new Set(closing(N.list, 1).map((z) => z.x.u.b)), j = await gwLtp(tok, N.list.map((x) => x.u.b));
    if (N !== NS) return;
    for (const x of N.list) { const v = j.p[x.u.b]; x.live = v > 0; if (x.live) { x.ch = (v / x.pc - 1) * 100; x.last = Object.assign({}, x.last, { c: v }); } }
    for (const x of N.list) { if (!x.live || !before.has(x.u.b)) continue; const lv = [["R1", x.R1], ["R2", x.R2], ["R3", x.R3]].find(([, v]) => v > x.base); if (lv && x.last.c >= lv[1]) N.broke = [x.u.b + " passed " + lv[0] + " (" + rs(lv[1]) + ")", ...(N.broke || [])].slice(0, 6); }
    N.liveT = j.t; gwErr = "";
  } catch (e) {
    if (N !== NS) return;
    gwErr = e.message; N.liveT = 0; N.list.forEach((x) => (x.live = false));
    if (e.auth) { LS.set("wp_iv_groww", { end: 0 }); if ($("iv-gw")) { $("iv-gw").innerHTML = gwBox(); bindGw(); } }
  } finally { gwBusy = 0; }
}
function gwLoop() {
  clearInterval(gwTimer);
  gwTimer = setInterval(async () => {
    if (!$("iv-nlist")) return clearInterval(gwTimer);
    if (document.hidden || !NS || !NS.list.some((x) => x.open) || !gwTok()) return;
    await gwRefresh(); renderN();
  }, GW_EVERY);
}
function bindGw() {
  const on = $("iv-gwon"), off = $("iv-gwoff");
  if (off) off.onclick = () => { LS.set("wp_iv_groww", null); if (NS) { NS.liveT = 0; NS.list.forEach((x) => (x.live = false)); } gwErr = ""; $("iv-gw").innerHTML = gwBox(); bindGw(); renderN(); };
  if (on) on.onclick = async () => {
    const k = $("iv-gwk").value.trim().replace(/^Bearer\s+/i, ""); if (!k) return say("iv-gwmsg", "Paste the token first.", 1);
    on.disabled = true; say("iv-gwmsg", "Checking with Groww…");
    try {
      const j = await gwLtp(k, ["SBIN"]); if (!(j.p.SBIN > 0)) throw new Error("Groww accepted the token but sent no price. Check that your plan includes live data.");
      LS.set("wp_iv_groww", { k, end: gwEnd(Date.now()) }); gwErr = "";
      $("iv-gw").innerHTML = gwBox(); bindGw(); say("iv-nmsg", "Groww connected. SBIN is " + rs(j.p.SBIN) + ". Press Check Indian stocks."); if (NS) { await gwRefresh(); renderN(); }
    } catch (e) { say("iv-gwmsg", e.message, 1); on.disabled = false; }
  };
}
function nseView() {
  const s = NSO(), my = myNse();
  return `<div class="iv-hd"><div><h2>Closing in on resistance: Indian stocks</h2><p class="iv-note">NSE stocks climbing toward their next resistance level (R1, R2 or R3, from the previous trading day's high, low and close). Each bar runs from the average price over the last hour (left) to that level (right); the black fill is how far the price has climbed. Search the symbol in Groww to trade it.</p></div><button class="iv-go" type="button" id="iv-nscan">Check Indian stocks</button></div>
  <div id="iv-gw">${gwBox()}</div>
  <div class="iv-set"><label>Show stocks past<select id="iv-napct">${[50, 70, 80].map((v) => `<option value="${v}"${+s.apct === v ? " selected" : ""}>${v}% of the gap</option>`).join("")}</select></label>
    <label>Recent climb measured over<select id="iv-nawin">${[3, 5, 15].map((v) => `<option value="${v}"${+s.awin === v ? " selected" : ""}>last ${v} minutes</option>`).join("")}</select></label>
    <label>Stocks to check<select id="iv-nset">${[["n50", "Nifty 50"], ["nn50", "Nifty Next 50"], ["all", "Both, plus my stocks"], ["my", "My stocks (" + my.length + ")"]].map(([v, l]) => `<option value="${v}"${s.set === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label></div>
  <div class="iv-set"><label style="flex:1 1 200px">Add a stock to My stocks<input id="iv-nadd" type="search" placeholder="Name or NSE symbol, e.g. IRCTC"></label><button class="iv-go" type="button" id="iv-naddb" style="align-self:flex-end;background:transparent;color:var(--fg);border-color:var(--line)">Add</button></div>
  <div id="iv-npick" style="display:flex;flex-wrap:wrap;gap:6px"></div>
  ${my.length ? `<div class="iv-seg">${my.map((x) => `<button type="button" data-nrm="${esc(x)}" aria-label="Remove ${esc(x)}" style="padding:5px 12px;font-size:.85rem">${esc(x)} ✕</button>`).join("")}</div>` : ""}
  <p class="iv-msg" id="iv-nmsg">${NS ? "" : "Press Check Indian stocks. It checks each stock once, then stops. NSE trades 9:15 AM to 3:30 PM India time, Monday to Friday."}</p><div class="iv-cards" id="iv-nlist"></div>`;
}
function renderN() {
  if (!NS || !$("iv-nlist")) return;
  const s = NSO(), th = +s.apct / 100, aw = +s.awin, all = NS.list, L = closing(all, aw), hit = L.filter((z) => z.prog >= th), show = L.slice(0, Math.max(8, hit.length));
  const miss = NS.failed.length ? " Couldn't read: " + NS.failed.join(", ") + "." : "";
  if (!all.length) { say("iv-nmsg", NS.early ? "NSE has only just opened. Check again about 10 minutes after the open, once there are enough prices to average." : "No prices came back. Try again in a minute." + miss, !NS.early); $("iv-nlist").innerHTML = ""; return; }
  const latest = Math.max(...all.map((x) => x.last.t + 6e4)), open = all.some((x) => x.open), late = Math.round((NS.t - latest) / 6e4);
  const old = Math.round((Date.now() - NS.t) / 6e4), some = all.filter((x) => !x.live).length;
  const when = open && NS.liveT ? " Live Groww prices at " + ist(NS.liveT, { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }) + " India time, updating every " + GW_EVERY / 1000 + " seconds." + (some ? " " + some + " with no Groww price show Yahoo's." : "") + (old >= 5 ? " The hour averages are " + old + " minutes old: press Check again." : "") + (NS.broke ? " Just broke through: " + NS.broke.join(", ") + "." : "")
    : open ? (gwErr ? " Groww live prices stopped: " + gwErr : "") + " Prices up to " + istClock(latest) + (late >= 3 ? ", which is " + late + " minutes behind. Check the live price in Groww." : ".")
    : (all.some((x) => x.due) ? " No prices for today yet (NSE has just opened, or it's a holiday): this is" : " NSE is closed: this is") + " how the session on " + ist(latest, { weekday: "short", day: "numeric", month: "short" }) + " ended, not live prices. New levels apply once it opens again.";
  say("iv-nmsg", (!L.length ? "Every stock checked is either below its hourly average or already past its next resistance level, so none are closing in." : hit.length ? hit.length + " of " + all.length + " stocks " + (hit.length > 1 ? "have" : "has") + " climbed more than " + Math.round(th * 100) + "% of the way to resistance." + (show.length > hit.length ? " Faded cards are the next closest, for reference." : "") : "No stock has climbed " + Math.round(th * 100) + "% of the way. Faded cards are the closest ones, for reference.") + when + miss);
  $("iv-nlist").innerHTML = show.length ? show.map((z) => { const x = z.x;
    return ciCard(z, th, aw, rs, { sub: x.u.name, avg: x.full ? "hour" : "day", now: esc(pct(x.ch, 2)) + " on the day" + (NS.liveT && x.open ? (x.live ? "<br>● Groww live" : "<br>Yahoo") : ""),
      foot: `<span class="iv-note">Traded this session: about ${esc(crore(x.val))}. <a href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent("NSE:" + x.u.b.replace(/[&-]/g, "_"))}" target="_blank" rel="noopener">Chart in TradingView ↗</a></span>` });
  }).join("") : `<div class="iv-empty">Nothing closing in.</div>`;
}
async function nseCheck() {
  const U = nseSet(NSO().set), out = [], failed = []; let done = 0, early = 0;
  if (!U.length) throw new Error("My stocks is empty. Add a stock below, or pick Nifty 50.");
  say("iv-nmsg", "Reading NSE prices…");
  const one = (s) => api("nse?s=" + encodeURIComponent(s)).then((j) => { const x = nseStock(j); if (x) out.push(x); else early++; });
  const run = async (list, onFail) => { for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map((s) => one(s).then(() => { done++; }, () => onFail(s)).finally(() => say("iv-nmsg", "Checked " + done + " of " + U.length + " stocks…")))); };
  const again = []; await run(U, (s) => again.push(s)); await run(again, (s) => failed.push(s)); // one retry for any the source refused
  NS = { t: Date.now(), list: out, failed, early };
}
function bindN() {
  [["iv-napct", "apct"], ["iv-nawin", "awin"], ["iv-nset", "set"]].forEach(([id, k]) => $(id).addEventListener("change", () => { const o = NSO(); o[k] = k === "set" ? $(id).value : +$(id).value; LS.set("wp_iv_nse", o); if (k === "set") { NS = null; $("iv-nlist").innerHTML = ""; say("iv-nmsg", "Press Check Indian stocks to read this list."); } else renderN(); }));
  $("iv-nscan").onclick = async () => {
    const b = $("iv-nscan"), sel = $("iv-nset"); b.disabled = sel.disabled = true;
    try { await nseCheck(); if (NS.list.some((x) => x.open)) await gwRefresh(); renderN(); } catch (e) { say("iv-nmsg", e.message, 1); } finally { b.disabled = sel.disabled = false; }
  };
  const put = (x) => { LS.set("wp_iv_nse_my", [...new Set([...myNse(), x.s])].slice(-60)); render(); say("iv-nmsg", "Added " + x.name + " (" + x.s + ") to My stocks. Pick “My stocks” or “Both, plus my stocks”, then press Check Indian stocks."); };
  const add = async () => {
    const q = $("iv-nadd").value.trim(); if (!q) return;
    const b = $("iv-naddb"); b.disabled = true; say("iv-nmsg", "Looking up “" + q + "”…");
    try {
      const j = await api("nsesearch?q=" + encodeURIComponent(q)), hit = j.list.find((x) => x.s === q.toUpperCase()) || (j.list.length === 1 ? j.list[0] : null);
      if (hit) return put(hit);
      if (!j.list.length) return say("iv-nmsg", "No NSE stock matched “" + q + "”.", 1);
      say("iv-nmsg", "Which one?");
      $("iv-npick").innerHTML = j.list.slice(0, 8).map((x, i) => `<button type="button" class="iv-go" data-i="${i}" style="padding:7px 14px;background:transparent;color:var(--fg);border-color:var(--line)">${esc(x.name)} (${esc(x.s)})</button>`).join("");
      $("iv-npick").querySelectorAll("button").forEach((e) => (e.onclick = () => put(j.list[+e.dataset.i])));
    } catch (e) { say("iv-nmsg", e.message, 1); } finally { b.disabled = false; }
  };
  $("iv-naddb").onclick = add; $("iv-nadd").addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  bindGw(); gwLoop();
  ROOT.querySelectorAll("[data-nrm]").forEach((b) => (b.onclick = () => { LS.set("wp_iv_nse_my", myNse().filter((x) => x !== b.dataset.nrm)); render(); }));
  renderN();
}

/* ---------- 5 · mutual funds ---------- */
// Search names for popular Direct Plan Growth funds; "|" gives alternatives because funds get renamed.
const MF_LIST = [
  "Parag Parikh Flexi Cap", "HDFC Flexi Cap", "Kotak Flexicap", "Franklin India Flexi Cap", "Quant Flexi Cap",
  "Nippon India Large Cap", "ICICI Prudential Large Cap|ICICI Prudential Bluechip", "SBI Large Cap|SBI Bluechip", "HDFC Large Cap|HDFC Top 100", "Axis Large Cap|Axis Bluechip", "Aditya Birla Sun Life Large Cap|Aditya Birla Sun Life Frontline Equity", "Canara Robeco Large Cap|Canara Robeco Bluechip Equity",
  "UTI Nifty 50 Index", "UTI Nifty Next 50 Index", "Motilal Oswal Nifty Midcap 150 Index",
  "Mirae Asset Large & Midcap|Mirae Asset Emerging Bluechip", "Kotak Midcap|Kotak Emerging Equity", "HDFC Mid Cap|HDFC Mid-Cap Opportunities", "Motilal Oswal Midcap", "Edelweiss Mid Cap", "DSP Midcap",
  "Nippon India Small Cap", "SBI Small Cap", "Axis Small Cap", "Quant Small Cap", "HDFC Small Cap", "Tata Small Cap", "Bandhan Small Cap",
  "Mirae Asset ELSS Tax Saver|Mirae Asset Tax Saver", "Quant ELSS Tax Saver|Quant Tax Plan",
  "ICICI Prudential Value|ICICI Prudential Value Discovery", "Nippon India Multi Cap", "Quant Active",
  "HDFC Balanced Advantage", "ICICI Prudential Balanced Advantage", "SBI Equity Hybrid",
];
let MF = null; // { t, list: [{ meta, nav }] }
const inr = (x) => isFinite(x) ? "₹" + x.toLocaleString("en-IN", { maximumFractionDigits: 0 }) : "–";
const MFO = () => Object.assign({ amt: 10000, cat: "all", top: 10, drift: "past", sip: 0 }, LS.get("wp_iv_mf") || {});
function catOf(c) {
  c = c.toLowerCase();
  if (/index|etf/.test(c)) return "index"; if (/elss/.test(c)) return "elss"; if (/small/.test(c)) return "small";
  if (/large & mid|large and mid/.test(c)) return "largemid"; if (/mid/.test(c)) return "mid"; if (/large/.test(c)) return "large";
  if (/flexi|multi|focused|value|contra/.test(c)) return "flexi"; if (/hybrid|balanced|asset allocation|arbitrage/.test(c)) return "hybrid"; return "other";
}
const CATS = [["all", "All"], ["large", "Large cap"], ["flexi", "Flexi / multi / value"], ["largemid", "Large & mid"], ["mid", "Mid cap"], ["small", "Small cap"], ["index", "Index"], ["elss", "ELSS (tax saver)"], ["hybrid", "Hybrid"]];
function mfStats(f, o) {
  const N = f.nav, last = N[N.length - 1], t1 = last[0] - 365.25 * 864e5;
  const Y = N.filter((x) => x[0] >= t1); if (Y.length < 120) return null;
  const r1 = last[1] / Y[0][1] - 1, first = N[0], yrs = (last[0] - first[0]) / (365.25 * 864e5), cagr = yrs > 1.5 ? Math.pow(last[1] / first[1], 1 / yrs) - 1 : NaN;
  // steadiness: R² of a straight line through log NAV over the year
  const xs = Y.map((x) => (x[0] - Y[0][0]) / 864e5), ys = Y.map((x) => Math.log(x[1])), n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  const slope = sxy / sxx, r2 = syy ? (sxy * sxy) / (sxx * syy) : 0;
  let peak = 0, dd = 0; for (const x of Y) { peak = Math.max(peak, x[1]); dd = Math.min(dd, x[1] / peak - 1); }
  let up = 0, months = 0; for (let k = 12; k >= 1; k--) { const a = N.filter((x) => x[0] <= last[0] - k * 30.44 * 864e5).pop(), b = N.filter((x) => x[0] <= last[0] - (k - 1) * 30.44 * 864e5).pop(); if (a && b) { months++; if (b[1] > a[1]) up++; } }
  const rd = []; for (let i = 1; i < N.length; i++) rd.push(Math.log(N[i][1] / N[i - 1][1]));
  const ry = rd.slice(-(Y.length - 1)), m1 = ry.reduce((a, b) => a + b, 0) / ry.length, vol = Math.sqrt(ry.reduce((a, b) => a + (b - m1) ** 2, 0) / ry.length * 248);
  const checks = [["Up over the year", r1 > 0], ["Steady line (R² " + r2.toFixed(2) + ")", r2 >= 0.7 && slope > 0], ["Worst fall " + Math.round(dd * 100) + "%", dd > -0.15], [up + " of " + months + " months up", up >= 7]];
  const pass = checks.filter((c) => c[1]).length;
  // Monte Carlo: 252 trading days built from random 20-day blocks of the last 3 years' daily moves
  const mean = rd.reduce((a, b) => a + b, 0) / rd.length, src = o.drift === "none" ? rd.map((v) => v - mean) : rd, B = 20, P = 3000, R = rng(hash(String(f.meta.code))), ends = [];
  const sip = +o.sip || 0;
  for (let p = 0; p < P; p++) {
    let z = 0, units = 0;
    for (let d = 0; d < 252;) { const s = (R() * Math.max(1, src.length - B)) | 0; for (let j = 0; j < B && d < 252; j++, d++) { z += src[s + j]; if (sip && d % 21 === 20) units += sip / Math.exp(z); } }
    ends.push(sip ? { lump: Math.exp(z) - 1, sipVal: units * Math.exp(z) } : { lump: Math.exp(z) - 1 });
  }
  ends.sort((a, b) => a.lump - b.lump);
  const q = (p) => ends[Math.min(P - 1, Math.floor(P * p))].lump, pUp = ends.filter((e) => e.lump > 0).length / P, pBad = ends.filter((e) => e.lump < -0.1).length / P;
  let sipMed = NaN; if (sip) { const sv = ends.map((e) => e.sipVal).sort((a, b) => a - b); sipMed = sv[P >> 1]; }
  const score = pass * 25 + Math.max(0, Math.min(25, r1 / Math.max(vol, 0.05) * 10)) ;
  return { f, Y, r1, cagr, r2, dd, up, months, vol, checks, pass, med: q(0.5), p10: q(0.1), p90: q(0.9), pUp, pBad, sipMed, score, cat: catOf(f.meta.cat) };
}
function mfView() {
  const o = MFO();
  return `<div class="iv-hd"><div><h2>Mutual funds: steady growers</h2><p class="iv-note">Indian Direct Plan (Growth) funds ranked by how steadily they grew over the last year, then a Monte Carlo simulation of the next year built from their last 3 years of daily NAV moves. Data from MFAPI.in (AMFI NAVs).</p></div><button class="iv-go" type="button" id="iv-mscan">Check funds</button></div>
  <div class="iv-set">
    <label>Category<select id="iv-mcat">${CATS.map(([v, l]) => `<option value="${v}"${o.cat === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>Lump sum (₹)<input id="iv-mamt" type="number" min="500" step="500" value="${esc(o.amt)}"></label>
    <label>Monthly SIP (₹, optional)<input id="iv-msip" type="number" min="0" step="500" value="${esc(o.sip)}"></label>
    <label>Show<select id="iv-mtop">${[5, 10, 20, 99].map((v) => `<option value="${v}"${+o.top === v ? " selected" : ""}>${v === 99 ? "All" : "Top " + v}</option>`).join("")}</select></label>
    <label>Simulated growth<select id="iv-mdrift"><option value="past"${o.drift === "past" ? " selected" : ""}>Like the past 3 years</option><option value="none"${o.drift === "none" ? " selected" : ""}>No growth assumed (risk only)</option></select></label>
  </div>
  <div class="iv-set"><label style="flex:1 1 260px">Add any fund by name<input id="iv-madd" type="search" placeholder="e.g. Axis Midcap"></label><button class="iv-go" type="button" id="iv-maddb" style="align-self:flex-end;background:transparent;color:var(--fg);border-color:var(--line)">Add</button></div>
  <p class="iv-msg" id="iv-mmsg">${MF ? "" : "Press Check funds. It reads " + MF_LIST.length + " popular funds once (NAVs update once a day after 9 PM India time), then stops."}</p><div class="iv-cards" id="iv-mlist"></div>`;
}
function renderMF() {
  if (!MF || !$("iv-mlist")) return;
  const o = MFO(), A = MF.list.map((f) => mfStats(f, o)).filter(Boolean).filter((a) => o.cat === "all" || a.cat === o.cat).sort((a, b) => b.score - a.score);
  const steady = A.filter((a) => a.pass >= 3), show = A.slice(0, +o.top);
  const nd = MF.list.length ? new Date(Math.max(...MF.list.map((f) => f.nav[f.nav.length - 1][0]))).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }) : "";
  say("iv-mmsg", A.length + " funds checked, " + steady.length + " pass at least 3 of the 4 steadiness checks. Latest NAV: " + nd + "." + (MF.miss.length ? " Not found: " + MF.miss.join(", ") + "." : ""));
  $("iv-mlist").innerHTML = show.length ? show.map((a, i) => { const m = a.f.meta, amt = +o.amt || 10000, sip = +o.sip || 0;
    const lo = Math.min(a.p10, 0), hi = Math.max(a.p90, 0), span = hi - lo || 1, X = (v) => ((v - lo) / span * 100).toFixed(1);
    return `<article class="iv-c${a.pass < 3 ? " dim" : ""}">
      <div class="iv-ct"><span class="iv-big">#${i + 1}</span><h3 style="font-size:1.05rem">${esc(m.name.replace(/\s*-\s*Direct Plan.*$/i, "").replace(/\s*Direct.*Growth.*$/i, ""))}</h3></div>
      <div class="iv-note">${esc(m.house)} · ${esc(m.cat.replace(/^.*Scheme - /, ""))} · code ${esc(m.code)}</div>
      <div><span class="iv-pill ${a.pass >= 4 ? "solid" : a.pass >= 3 ? "solid" : "p"}">${a.pass} of 4 steadiness checks</span> <span class="iv-big" style="margin-left:6px">${esc(pct(a.r1 * 100, 1))}</span> <span class="iv-note" style="display:inline">last 12 months${isFinite(a.cagr) ? " · " + pct(a.cagr * 100, 1) + " a year over 3 years" : ""}</span></div>
      ${line(a.Y.map((x) => x[1]))}<span class="iv-note" style="margin-top:-8px">NAV over the last year</span>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${a.checks.map(([l, ok]) => `<span class="iv-pill ${ok ? "solid" : "p"}" style="${ok ? "" : "text-decoration:line-through"}">${esc(l)}</span>`).join("")}</div>
      <div><div class="iv-note" style="margin-bottom:4px">Next 12 months, 3,000 simulated paths: middle 80% of outcomes, black tick = median, red line = break-even</div>
        <div style="position:relative;height:16px;background:var(--line);border-radius:4px"><i style="position:absolute;top:0;bottom:0;left:${X(a.p10)}%;width:${(X(a.p90) - X(a.p10)).toFixed(1)}%;background:var(--accent-soft);border:1px solid var(--accent);border-radius:4px"></i><i style="position:absolute;top:-3px;bottom:-3px;width:3px;left:${X(a.med)}%;background:var(--fg)"></i><i style="position:absolute;top:-3px;bottom:-3px;width:2px;left:${X(0)}%;background:#b3412e"></i></div>
        <div style="display:flex;justify-content:space-between" class="iv-note"><span>${esc(pct(a.p10 * 100))}</span><span>${esc(pct(a.p90 * 100))}</span></div></div>
      <div class="iv-trio"><div>Median in a year<b>${esc(pct(a.med * 100, 1))}</b>${esc(inr(amt * (1 + a.med)))}</div><div>Chance of a gain<b>${Math.round(a.pUp * 100)}%</b>loss over 10%: ${Math.round(a.pBad * 100)}%</div><div>Bad year (1 in 10)<b style="color:#b3412e">${esc(inr(amt * (1 + a.p10)))}</b>good year ${esc(inr(amt * (1 + a.p90)))}</div></div>
      ${sip ? `<span class="iv-note">SIP of ${esc(inr(sip))} a month for 12 months (${esc(inr(sip * 12))} in): median value about <b>${esc(inr(a.sipMed))}</b>.</span>` : ""}
      <span class="iv-note">Ups and downs over the year: ${Math.round(a.vol * 100)}% (annualised volatility). <a href="https://www.mfapi.in/" target="_blank" rel="noopener">Source</a></span>
    </article>`; }).join("") : `<div class="iv-empty">No funds in this category yet. Press Check funds or add one by name.</div>`;
}
async function mfLoad(names) {
  const out = [], miss = []; let done = 0;
  for (let i = 0; i < names.length; i += 4) {
    await Promise.all(names.slice(i, i + 4).map((q) => api("mf?q=" + encodeURIComponent(q)).then((j) => { if (j.nav && j.nav.length > 150) out.push({ meta: j.meta, nav: j.nav }); else miss.push(q.split("|")[0]); }, () => miss.push(q.split("|")[0])).finally(() => { done++; say("iv-mmsg", "Read " + done + " of " + names.length + " funds…"); })));
  }
  return { out, miss };
}
function bindMF() {
  const save = () => { LS.set("wp_iv_mf", Object.assign(MFO(), { amt: +$("iv-mamt").value || 10000, sip: +$("iv-msip").value || 0, cat: $("iv-mcat").value, top: +$("iv-mtop").value, drift: $("iv-mdrift").value })); renderMF(); };
  ["iv-mamt", "iv-msip", "iv-mcat", "iv-mtop", "iv-mdrift"].forEach((id) => $(id).addEventListener("change", save));
  $("iv-mscan").onclick = async () => {
    const b = $("iv-mscan"); b.disabled = true;
    try { const extra = LS.get("wp_iv_mf_extra") || []; const r = await mfLoad([...MF_LIST, ...extra]); const seen = {}; MF = { t: Date.now(), list: r.out.filter((f) => !seen[f.meta.code] && (seen[f.meta.code] = 1)), miss: r.miss }; renderMF(); }
    catch (e) { say("iv-mmsg", e.message, 1); } finally { b.disabled = false; }
  };
  const add = async () => {
    const q = $("iv-madd").value.trim(); if (!q) return;
    const b = $("iv-maddb"); b.disabled = true; say("iv-mmsg", "Looking up “" + q + "”…");
    try { const j = await api("mf?q=" + encodeURIComponent(q)); if (!MF) MF = { t: Date.now(), list: [], miss: [] };
      if (!MF.list.some((f) => f.meta.code === j.meta.code)) MF.list.push({ meta: j.meta, nav: j.nav });
      const ex = LS.get("wp_iv_mf_extra") || []; if (!ex.includes(q)) LS.set("wp_iv_mf_extra", [...ex, q].slice(-20));
      $("iv-madd").value = ""; renderMF(); say("iv-mmsg", "Added " + j.meta.name + ". It stays in your list for next time.");
    } catch (e) { say("iv-mmsg", e.message, 1); } finally { b.disabled = false; }
  };
  $("iv-maddb").onclick = add; $("iv-madd").addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  renderMF();
}

/* ---------- Coinbase futures: bullish trend scanner ---------- */
let FU = null; // { t, rows: [{ coin, c (contract), a (analysis) }], skipped: [] }
const FUO = () => Object.assign({ show: "bull", top: 10 }, LS.get("wp_iv_fu") || {});
const fmtP = (v) => v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(v >= 100 ? 1 : 2) : v.toPrecision(3);
const pctS = (v) => v === null || v === undefined || !isFinite(v) ? "–" : (v >= 0 ? "+" : "") + (v * 100).toFixed(1) + "%";
function fuView() {
  const o = FUO();
  return `<div class="iv-hd"><div><h2>Coinbase futures: bullish trends</h2><p class="iv-note">Every crypto futures contract listed on Coinbase (Coinbase Financial Markets, the venue your TradingView–Coinbase account trades), scored 0–100 on the daily chart: EMA 20/50/200 trend, ADX trend strength, MACD and RSI momentum, higher highs and lows, Supertrend, how steady the climb is, volume (OBV), and a 4-hour check. Each pick also shows its own track record: how this coin moved 7 and 14 days after past days with the same label.</p></div>
    <button class="iv-go" type="button" id="iv-fscan">Scan Coinbase futures</button></div>
  <div class="iv-set">
    <label>Show<select id="iv-fshow"><option value="bull"${o.show === "bull" ? " selected" : ""}>Bullish and Strong bullish only</option><option value="all"${o.show === "all" ? " selected" : ""}>All contracts, best first</option></select></label>
    <label>How many<select id="iv-ftop">${[10, 20, 99].map((v) => `<option value="${v}"${+o.top === v ? " selected" : ""}>${v === 99 ? "All" : "Top " + v}</option>`).join("")}</select></label>
  </div>
  <p class="iv-msg" id="iv-fmsg">${FU ? "" : "Press Scan. It reads Coinbase's futures list and about a year of daily prices for each coin (two to three dozen coins, about 20 seconds), then stops."}</p><div class="iv-cards" id="iv-flist"></div>`;
}
function fuCard(r, i) {
  const a = r.a, c = r.c, L = a.levels, strong = a.label === "Strong bullish", bull = strong || a.label === "Bullish";
  const tv = "https://www.tradingview.com/chart/?symbol=" + encodeURIComponent("COINBASE:" + r.coin.root + "USD");
  const h = (s) => s && s.same ? `${Math.round(s.same.up * 100)}% up, median ${pctS(s.same.med)} <span class="iv-note" style="display:inline">(${s.same.n} days; any day: ${Math.round(s.base.up * 100)}%, ${pctS(s.base.med)})</span>` : `<span class="iv-note" style="display:inline">not enough past days with this label</span>`;
  const others = r.coin.contracts.filter((x) => x.id !== c.id).map((x) => x.name).slice(0, 3);
  return `<article class="iv-c${bull ? "" : " dim"}">
    <div class="iv-ct"><span class="iv-big">#${i + 1}</span><h3 style="font-size:1.05rem">${esc(c.name)}</h3><span class="iv-pill ${bull ? "solid" : "p"}" style="${strong ? "background:#1f7a4d;border-color:#1f7a4d" : ""}">${esc(a.label)} · ${a.score}</span></div>
    <div class="iv-note">Contract <b>${esc(c.id)}</b>${c.expiry ? " · expires " + esc(c.expiry) : " · perpetual-style"}${c.lev ? " · up to " + c.lev + "x" : ""}${c.fund !== null && c.fund !== undefined && isFinite(c.fund) ? " · funding " + (c.fund * 100).toFixed(4) + "%/hr" : ""}${c.oi ? " · open interest " + Math.round(c.oi).toLocaleString("en-US") : ""}</div>
    <div><span class="iv-big">${esc(fmtP(c.price || a.price))}</span> <span class="iv-note" style="display:inline">24h ${pctS((c.ch || 0) / 100)} · 7d ${pctS(a.r7)} · 30d ${pctS(a.r30)} · 90d ${pctS(a.r90)}</span></div>
    ${line(a.spark)}<span class="iv-note" style="margin-top:-8px">Last 90 days (${esc(r.src)})</span>
    <div style="display:flex;flex-wrap:wrap;gap:6px">${a.signals.map((s) => `<span class="iv-pill ${s.ok ? "solid" : "p"}" style="${s.ok ? "" : "opacity:.75"}">${s.ok ? "✓" : "✗"} ${esc(s.t)}</span>`).join("")}</div>
    <div class="iv-trio"><div>Stop idea (2 ATR)<b>${esc(fmtP(L.stop))}</b>${pctS(L.stop / a.price - 1)}</div><div>Target idea (3 ATR)<b>${esc(fmtP(L.target))}</b>${pctS(L.target / a.price - 1)}</div><div>Support<b>${L.support ? esc(fmtP(L.support)) : "–"}</b>EMA 20 ${esc(fmtP(L.ema20))}</div></div>
    <div class="iv-note"><b>Track record</b> (this coin, same label): 7 days later ${h(a.hist7)}<br>14 days later ${h(a.hist14)}</div>
    <span class="iv-note">Daily range ≈ ${(a.atrPct * 100).toFixed(1)}% (ATR). At 5x a 2-ATR stop is about ${(a.atrPct * 1000).toFixed(0)}% of margin.${others.length ? " Also on Coinbase: " + esc(others.join(", ")) + "." : ""} <a href="${tv}" target="_blank" rel="noopener">Chart in TradingView</a> (Coinbase spot chart; search “${esc(r.coin.root)}” under Futures for the contract).</span>
  </article>`;
}
function renderFU() {
  if (!FU || !$("iv-flist")) return;
  const o = FUO(), all = FU.rows.slice().sort((x, y) => y.a.score - x.a.score), bull = all.filter((r) => r.a.score >= 60);
  const list = (o.show === "bull" ? bull : all).slice(0, +o.top), strong = bull.filter((r) => r.a.label === "Strong bullish").length;
  say("iv-fmsg", `Scanned ${all.length} Coinbase crypto futures at ${new Date(FU.t).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })}: ${strong} strong bullish, ${bull.length - strong} bullish.${FU.skipped.length ? " Skipped (too little history): " + FU.skipped.join(", ") + "." : ""}`);
  $("iv-flist").innerHTML = list.length ? list.map(fuCard).join("") : `<div class="iv-empty">No contract is in a bullish trend right now. Switch Show to “All contracts” to see the closest ones.</div>`;
}
async function fuScan() {
  const E = window.WPFutures; if (!E) throw new Error("The futures engine didn't load. Reload the page.");
  say("iv-fmsg", "Reading Coinbase's futures list…");
  const j = await api("cbfut");
  const coins = j.coins.filter((c) => c.contracts.length).sort((a, b) => Math.max(...b.contracts.map((x) => x.usd || 0)) - Math.max(...a.contracts.map((x) => x.usd || 0)));
  const rows = [], skipped = []; let done = 0;
  const one = async (coin) => {
    const c = coin.perp || coin.contracts[0];
    let d = null, src = c.id;
    try { d = (await api("cbcandles?g=1D&p=" + encodeURIComponent(c.id))).k; } catch (e) {}
    if (!d || d.length < 200) { // young contract: use the coin's Coinbase spot history, which the future tracks
      try { const s = (await api("cbcandles?g=1D&p=" + encodeURIComponent(coin.root + "-USD"))).k; if (s.length > (d ? d.length : 0)) { d = s; src = coin.root + "-USD spot"; } } catch (e) {}
    }
    let h4 = null; try { h4 = (await api("cbcandles?g=4H&p=" + encodeURIComponent(c.id))).k; } catch (e) {}
    const a = d ? E.analyse(d, h4) : { ok: false };
    if (a.ok) rows.push({ coin, c, a, src }); else skipped.push(coin.root);
    say("iv-fmsg", `Analysing ${++done} of ${coins.length}: ${coin.root}…`);
  };
  for (let i = 0; i < coins.length; i += 4) await Promise.all(coins.slice(i, i + 4).map(one));
  return { t: Date.now(), rows, skipped };
}
function bindFU() {
  const save = () => { LS.set("wp_iv_fu", { show: $("iv-fshow").value, top: +$("iv-ftop").value }); renderFU(); };
  ["iv-fshow", "iv-ftop"].forEach((id) => $(id).addEventListener("change", save));
  $("iv-fscan").onclick = async () => {
    const b = $("iv-fscan"); b.disabled = true;
    try { FU = await fuScan(); renderFU(); } catch (e) { say("iv-fmsg", e.message, 1); } finally { b.disabled = false; }
  };
  renderFU();
}

/* ---------- shell ---------- */
const VIEWS = [["calc", "Calculator"], ["gain", "Big gainers"], ["bo", "Broke resistance"], ["ci", "Closing in"], ["nse", "Closing in: India"], ["mf", "Mutual funds"], ["fu", "Coinbase futures"]];
function render() {
  ROOT.innerHTML = `<style>${css}</style>
    <div class="iv-seg" role="group" aria-label="Investments">${VIEWS.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${view === v}">${l}</button>`).join("")}</div>
    <div id="iv-body" style="display:flex;flex-direction:column;gap:14px">${view === "calc" ? calcView() : view === "gain" ? gainView() : view === "bo" ? boView() : view === "mf" ? mfView() : view === "fu" ? fuView() : view === "nse" ? nseView() : ciView()}</div>
    <p class="iv-note">Not financial advice. The scanners only describe recent prices; the odds come from replaying past moves and can't see news or pump-and-dumps. Only use money you're fine losing.</p>`;
  ROOT.querySelectorAll(".iv-seg button[data-v]").forEach((b) => (b.onclick = () => { view = b.dataset.v; LS.set("wp_iv_view", view); render(); }));
  if (view === "calc") bindCalc(); else if (view === "gain") bindG(); else if (view === "mf") bindMF(); else if (view === "fu") bindFU(); else if (view === "nse") bindN(); else bindBC(view);
}
async function load(key, body) {
  KEY = key;
  if (ROOT && body.contains(ROOT)) return; // the console refreshes tabs every minute; keep what's on screen
  view = LS.get("wp_iv_view") || "calc";
  ROOT = document.createElement("div"); ROOT.className = "iv";
  body.innerHTML = ""; body.appendChild(ROOT); render();
}
function leave() { clearInterval(gwTimer); ROOT = null; KEY = ""; G = null; X = null; MF = null; FU = null; NS = null; }
window.WPInvest = { load, leave };
})();
