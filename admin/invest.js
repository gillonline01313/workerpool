/* Admin → Investments. Four views:
   1. Calculator   — target selling price and stop-loss price from a buy price (5 decimals), investment (margin),
                     leverage, profit and loss amounts, long or short, with fees and NSE tick rounding.
   2. Big gainers  — top 24-hour crypto gainers (CoinGecko), 7-day chart, buy / stop / target, Monte Carlo odds.
   3. Broke resistance — Crypto.com coins whose finished 1-minute candle just closed above R1 / R2 / R3
                     (daily pivots from yesterday's high, low and close).
   4. Closing in   — how much of the gap between each coin's last-hour average price and its next resistance
                     level has been covered (50 / 70 / 80% marks).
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
async function api(path) {
  const r = await fetch("/api/invest/" + path, { headers: { "x-admin-key": KEY } });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || "The data source didn't answer (" + r.status + "). Try again in a minute.");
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
function renderC() {
  if (!X || !$("iv-clist")) return;
  const s = BO(), th = +s.apct / 100, aw = +s.awin;
  const L = X.list.map((x) => {
    const e = x.last.c, lv = [["R1", x.R1], ["R2", x.R2], ["R3", x.R3]].find(([, v]) => v > x.base); if (!lv) return null;
    const gap = lv[1] - x.base, prog = (e - x.base) / gap, then = x.C[Math.max(0, x.C.length - 1 - aw)].c, climb = prog - (then - x.base) / gap;
    return { x, n: lv[0], L: lv[1], gap, prog, climb, left: lv[1] - e };
  }).filter((z) => z && z.prog > 0 && z.prog < 1).sort((a, b) => b.prog - a.prog);
  const hit = L.filter((z) => z.prog >= th), show = L.slice(0, Math.max(8, hit.length));
  say("iv-cmsg", (!L.length ? "Every coin checked is either below its hourly average or already past its next resistance level, so none are closing in right now." : hit.length ? hit.length + " coin" + (hit.length > 1 ? "s have" : " has") + " climbed more than " + Math.round(th * 100) + "% of the way to resistance." + (show.length > hit.length ? " Faded cards are the next closest, for reference." : "") : "No coin has climbed " + Math.round(th * 100) + "% of the way yet. Faded cards are the closest ones, for reference.") + " Checked at " + clock(X.t) + ".");
  $("iv-clist").innerHTML = show.length ? show.map((z) => { const x = z.x, p = Math.min(1, z.prog), ok = p >= th, tag = p >= 0.8 ? "hot" : "solid";
    return `<article class="iv-c${ok ? "" : " dim"}">
      <div class="iv-ct"><h3>${esc(x.u.b)}</h3><span class="iv-pill ${ok ? tag : "p"}">${Math.floor(p * 100)}% of the way to ${esc(z.n)}</span></div>
      <div class="iv-gap" role="img" aria-label="${Math.floor(p * 100)}% of the gap to ${esc(z.n)} covered"><i style="width:${p * 100}%"></i><u style="left:50%"><span>50</span></u><u style="left:70%"><span>70</span></u><u style="left:80%"><span>80</span></u><em class="l">Hour avg ${esc(usd(x.base))}</em><em class="r">${esc(z.n)} ${esc(usd(z.L))}</em></div>
      <div class="iv-trio"><div>Price now<b>${esc(usd(x.last.c))}</b></div><div>Still to go<b>${esc(usd(z.left))}</b>${esc(((z.L / x.last.c - 1) * 100).toFixed(2))}%</div><div>Last ${aw} min<b style="${z.climb < 0 ? "color:#b3412e" : ""}">${z.climb >= 0 ? "+" : "−"}${Math.abs(Math.round(z.climb * 100))}%</b>of the gap</div></div>
      <span class="iv-note">${x.up ? "In an uptrend." : "Trend not confirmed."} The gap from the hour average to ${esc(z.n)} is ${esc(usd(z.gap))}; the price has climbed ${esc(usd(x.last.c - x.base))} of it.</span>
    </article>`; }).join("") : `<div class="iv-empty">Nothing closing in right now.</div>`;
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

/* ---------- shell ---------- */
const VIEWS = [["calc", "Calculator"], ["gain", "Big gainers"], ["bo", "Broke resistance"], ["ci", "Closing in"]];
function render() {
  ROOT.innerHTML = `<style>${css}</style>
    <div class="iv-seg" role="group" aria-label="Investments">${VIEWS.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${view === v}">${l}</button>`).join("")}</div>
    <div id="iv-body" style="display:flex;flex-direction:column;gap:14px">${view === "calc" ? calcView() : view === "gain" ? gainView() : view === "bo" ? boView() : ciView()}</div>
    <p class="iv-note">Not financial advice. The scanners only describe recent prices; the odds come from replaying past moves and can't see news or pump-and-dumps. Only use money you're fine losing.</p>`;
  ROOT.querySelectorAll(".iv-seg button").forEach((b) => (b.onclick = () => { view = b.dataset.v; LS.set("wp_iv_view", view); render(); }));
  if (view === "calc") bindCalc(); else if (view === "gain") bindG(); else bindBC(view);
}
async function load(key, body) {
  KEY = key;
  if (ROOT && body.contains(ROOT)) return; // the console refreshes tabs every minute; keep what's on screen
  view = LS.get("wp_iv_view") || "calc";
  ROOT = document.createElement("div"); ROOT.className = "iv";
  body.innerHTML = ""; body.appendChild(ROOT); render();
}
function leave() { ROOT = null; KEY = ""; G = null; X = null; }
window.WPInvest = { load, leave };
})();
