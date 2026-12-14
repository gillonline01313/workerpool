/* WorkerPool Calculators: shared engine.
   Each page loads this file, then one spec file from /tools/calculators/specs/ that calls WPCalc.define(spec).
   A spec lists form sections and fields and a compute(values) function that returns the result.
   Everything runs in the browser. Answers are kept only in this browser (localStorage) so a visitor
   can come back to them. Nothing is sent anywhere unless the visitor asks for the "Email me my results" copy
   (POST /api/calc-email: the email, the answers and the result, kept so the admin sees it in Analytics).
   Under the result, a "Latest draws" card shows recent rounds for the program (from /api/draws). A spec can set
   draws(values) to choose them; otherwise DRAWS_BY_ID below picks the province or program.

   Field types: select, number, yesno, lang (test + four scores -> CLB), noc (5-digit code), checks, info.
   Result: { total, max, label, status: good|warn|bad, verdict, rows: [[label, pts, max?]], notes: [],
             panels: [{ title, total, max, status, verdict, rows, notes }], checks: [{ name, ok, items: [[ok, text]] }] } */
(function () {
"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------------- language tests -> CLB / NCLC (IRCC equivalency charts) ---------------- */
// Minimum score for CLB/NCLC 10, 9, 8, 7, 6, 5, 4 in each ability.
const CONV = {
  ielts: { L: [8.5, 8, 7.5, 6, 5.5, 5, 4.5], R: [8, 7, 6.5, 6, 5, 4, 3.5], W: [7.5, 7, 6.5, 6, 5.5, 5, 4], S: [7.5, 7, 6.5, 6, 5.5, 5, 4] },
  pte: { L: [89, 82, 71, 60, 50, 39, 28], R: [88, 78, 69, 60, 51, 42, 33], W: [90, 88, 79, 69, 60, 51, 41], S: [89, 84, 76, 68, 59, 51, 42] },
  tef: { L: [316, 298, 280, 249, 217, 181, 145], R: [263, 248, 233, 207, 181, 151, 121], W: [393, 371, 349, 310, 271, 226, 181], S: [393, 371, 349, 310, 271, 226, 181] },
  tcf: { L: [549, 523, 503, 458, 398, 369, 331], R: [549, 524, 499, 453, 406, 375, 342], W: [16, 14, 12, 10, 7, 6, 4], S: [16, 14, 12, 10, 7, 6, 4] },
};
const TESTS = {
  ielts: ["IELTS General Training", "0 to 9 in steps of 0.5", 0.5, 9],
  celpip: ["CELPIP-General", "Level 1 to 12", 1, 12],
  pte: ["PTE Core", "10 to 90", 1, 90],
  tef: ["TEF Canada", "TEF Canada scores", 1, 699],
  tcf: ["TCF Canada", "Listening/reading 100–699, writing/speaking 0–20", 1, 699],
  clb: ["I know my CLB / NCLC levels", "Level 1 to 12", 1, 12],
};
const EN_TESTS = ["ielts", "celpip", "pte", "clb"], FR_TESTS = ["tef", "tcf", "clb"];
const ABIL = [["L", "Listening"], ["R", "Reading"], ["W", "Writing"], ["S", "Speaking"]];
function toClb(test, ab, v) {
  if (v === "" || v == null || isNaN(+v)) return 0;
  v = +v;
  if (test === "clb" || test === "celpip") return Math.max(0, Math.min(12, Math.floor(v)));
  const row = CONV[test] && CONV[test][ab];
  if (!row) return 0;
  for (let i = 0; i < row.length; i++) if (v >= row[i]) return 10 - i;
  return 0;
}

/* ---------------- NOC helpers ---------------- */
const TEER_TXT = ["Management", "University degree", "College diploma, apprenticeship 2+ years or supervisory", "College diploma or apprenticeship under 2 years", "High school and on-the-job training", "Short-term demonstration, no formal education"];
const BOC = { 0: "Legislative and senior management", 1: "Business, finance and administration", 2: "Natural and applied sciences", 3: "Health", 4: "Education, law and social, community and government services", 5: "Art, culture, recreation and sport", 6: "Sales and service", 7: "Trades, transport and equipment operators", 8: "Natural resources, agriculture and related production", 9: "Manufacturing and utilities" };
const nocOk = (c) => /^\d{5}$/.test(c || "");
const teerOf = (c) => (nocOk(c) ? +c[1] : null);
const bocOf = (c) => (nocOk(c) ? +c[0] : null);

/* ---------------- small helpers shared with specs ---------------- */
const H = {
  esc, toClb, teerOf, bocOf, nocOk, BOC, TEER_TXT,
  minClb: (l) => (l ? l.min : 0),
  // the better of two language results, by lowest ability
  best: (...ls) => ls.filter(Boolean).sort((a, b) => b.min - a.min)[0] || null,
  money: (n) => "$" + Math.round(n).toLocaleString("en-CA"),
  num: (x, d = 0) => (x == null || isNaN(x) ? d : +x),
  // [ok, text] check line
  chk: (ok, text) => [ok, text],
  FUNDS_EE: [0, 15263, 19001, 23360, 28362, 32168, 36280, 40392], FUNDS_EE_ADD: 4112,          // IRCC, updated July 7, 2025
  FUNDS_RURAL: [0, 10507, 13080, 16080, 19524, 22143, 24975, 27806], FUNDS_RURAL_ADD: 2831,   // RCIP / FCIP, updated July 29, 2025
  funds(tbl, add, n) { n = Math.max(1, Math.floor(n || 1)); return n <= 7 ? tbl[n] : tbl[7] + (n - 7) * add; },
};

/* ---------------- rendering ---------------- */
let SPEC = null, V = {}, KEY = "";
function opt(o, cur) { return `<option value="${esc(o[0])}"${String(o[0]) === String(cur) ? " selected" : ""}>${esc(o[1])}</option>`; }

function fieldHtml(f) {
  const help = f.help ? `<span class="sub">${f.help}</span>` : "";
  const cls = "f" + (f.full ? " full" : "");
  if (f.type === "info") return `<div class="f full info" data-f="${f.id}">${f.html}</div>`;
  if (f.type === "select") return `<div class="${cls}" data-f="${f.id}"><label for="${f.id}">${f.label}</label><select id="${f.id}">${f.options.map((o) => opt(o, f.def)).join("")}</select>${help}</div>`;
  if (f.type === "yesno") return `<div class="${cls}" data-f="${f.id}"><label for="${f.id}">${f.label}</label><select id="${f.id}">${opt(["no", "No"], f.def ? "yes" : "no")}${opt(["yes", "Yes"], f.def ? "yes" : "no")}</select>${help}</div>`;
  if (f.type === "number") return `<div class="${cls}" data-f="${f.id}"><label for="${f.id}">${f.label}</label><input id="${f.id}" type="number" inputmode="decimal" min="${f.min ?? 0}" ${f.max != null ? `max="${f.max}"` : ""} step="${f.step ?? 1}" value="${f.def ?? ""}" placeholder="${esc(f.ph || "")}">${help}</div>`;
  if (f.type === "noc") return `<div class="${cls}" data-f="${f.id}"><label for="${f.id}">${f.label}</label><input id="${f.id}" type="text" inputmode="numeric" maxlength="5" pattern="\\d{5}" placeholder="e.g. 21232" value="${esc(f.def || "")}" autocomplete="off"><span class="sub" id="${f.id}_info">${f.help || "5-digit NOC 2021 code"}</span></div>`;
  if (f.type === "checks") return `<div class="f full" data-f="${f.id}"><span class="lbl">${f.label}</span><div class="checks">${f.options.map((o) => `<label class="ck"><input type="checkbox" data-group="${f.id}" value="${esc(o[0])}"><span>${esc(o[1])}</span></label>`).join("")}</div>${help}</div>`;
  if (f.type === "lang") {
    const tests = f.tests || EN_TESTS;
    return `<div class="f full lang" data-f="${f.id}"><label for="${f.id}_t">${f.label}</label>
      <select id="${f.id}_t">${opt(["none", f.noneLabel || "No test"], f.def || "none")}${tests.map((t) => opt([t, TESTS[t][0]], f.def)).join("")}</select>
      <div class="abil" id="${f.id}_s" hidden>${ABIL.map(([k, n]) => `<label><span>${n}</span><input id="${f.id}_${k}" type="number" inputmode="decimal" step="any" min="0"><em id="${f.id}_${k}c"></em></label>`).join("")}</div>${help}</div>`;
  }
  return "";
}

/* ---------------- latest draws for this calculator ---------------- */
// [title, jurisdictions, draws page, score comparable with this calculator's total, draw-alert program]
const DRAWS_BY_ID = {
  "express-entry": ["Express Entry", ["CA"], "/draws/express-entry/", true, "ee"],
  "bc-sirs": ["BC PNP", ["BC"], "/draws/bc-pnp/", true, "bc"],
  "ab-aaip": ["Alberta AAIP", ["AB"], "/draws/alberta-aaip/", true, "ab"],
  "on-owp": ["Ontario OINP", ["ON"], "/draws/ontario-oinp/", true, "on"],
  "mb-mpnp": ["Manitoba MPNP", ["MB"], "/draws/manitoba-mpnp/", true, "mb"],
  "sk-sinp": ["Saskatchewan SINP", ["SK"], "/draws/saskatchewan-sinp/", true, "sk"],
  "yt-ynp": ["Yukon Nominee Program", ["YT"], "/draws/yukon/", true, "other"],
  "nt-ntnp": ["NWT Nominee Program", ["NT"], "/draws/northwest-territories/", true, "other"],
  "elig-nb": ["New Brunswick", ["NB"], "/draws/new-brunswick/", false, "other"],
  "elig-nl": ["Newfoundland and Labrador", ["NL"], "/draws/newfoundland-labrador/", false, "other"],
  "elig-ns": ["Nova Scotia", ["NS"], "/draws/nova-scotia/", false, "other"],
  "elig-pe": ["PEI PNP", ["PE"], "/draws/pei/", false, "other"],
};
let DRAWS = null, drawsTried = false;
function loadDraws() {
  if (drawsTried) return; drawsTried = true;
  fetch("/api/draws?days=400").then((r) => r.json()).then((j) => { DRAWS = j && j.ok ? j : { draws: [], sources: [] }; update(); })
    .catch(() => { DRAWS = { draws: [], sources: [], failed: true }; update(); });
}
function drawCfg(v) {
  if (typeof SPEC.draws === "function") { const c = SPEC.draws(v); if (c) return c; }
  const d = DRAWS_BY_ID[SPEC.id]; if (!d) return null;
  return { title: d[0], match: (x) => d[1].includes(x.jur), sources: (x) => d[1].includes(x.jur), page: d[2], compare: d[3], alert: d[4] };
}
const fmtD = (iso) => { const d = new Date(iso + "T12:00:00"); return isNaN(d) ? iso : d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }); };
const cutOf = (x) => x.score != null ? String(x.score) + (x.scoreLabel && !/lowest/i.test(x.scoreLabel) ? " " + x.scoreLabel : "") : "";
// Works out the card once per paint; the same facts go into the email.
function drawFacts(r) {
  const c = drawCfg(V); if (!c) return null;
  if (!DRAWS) return { c, loading: true };
  const all = (DRAWS.draws || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  const list = all.filter(c.match).slice(0, 6);
  const srcs = (DRAWS.sources || []).filter(c.sources || c.match);
  const you = c.compare && r && typeof r.total === "number" ? r.total : null;
  const scored = you == null ? [] : list.filter((x) => typeof x.score === "number" && (!SPEC.max || x.score <= (r.max || SPEC.max)));
  const met = scored.filter((x) => you >= x.score).length;
  const related = !list.length && c.related ? all.filter(c.related).slice(0, 3) : [];
  return { c, list, srcs, you, scored, met, related };
}
function drawsCardHtml(F) {
  if (!F) return "";
  const { c } = F;
  if (F.loading) return `<div class="card dr"><h3>Latest draws: ${esc(c.title)}</h3><p class="note">Loading the latest draws…</p></div>`;
  const row = (x) => `<tr><td>${fmtD(x.date)}<small>${esc(x.program && x.program !== c.title ? x.program : "")}</small></td><td>${esc((x.stream || "").slice(0, 90))}</td><td class="n">${cutOf(x) ? esc(cutOf(x)) + (F.you != null && typeof x.score === "number" ? (F.you >= x.score ? ' <span class="ok" title="Your score meets this cut-off">✓</span>' : "") : "") : "—"}</td><td class="n">${esc(x.invites || "—")}</td></tr>`;
  const table = (rows) => `<div class="drw"><table class="bd drt"><thead><tr><td>Date</td><td>Stream</td><td class="n">Cut-off</td><td class="n">Invited</td></tr></thead><tbody>${rows.map(row).join("")}</tbody></table></div>`;
  let h = `<div class="card dr"><span class="eyebrow">Latest draws</span><h3>${esc(c.title)}</h3>`;
  if (F.list.length) {
    const L = F.list[0];
    h += `<p class="dr-last">Last draw <b>${fmtD(L.date)}</b>${cutOf(L) ? ` · cut-off <b>${esc(cutOf(L))}</b>` : L.note ? ` · ${esc(L.note)}` : ""}${L.invites ? ` · ${esc(L.invites)} invited` : ""}</p>`;
    if (F.scored.length) h += `<p class="dr-you ${F.met ? "good" : "warn"}">Your ${F.you} meets <b>${F.met} of the last ${F.scored.length}</b> published cut-offs below. Cut-offs differ by stream, so compare with the stream you'd apply to.</p>`;
    h += table(F.list);
  } else {
    h += F.srcs.length ? F.srcs.map((x) => `<p class="dr-st"><b>${esc(x.program || x.name)}:</b> ${esc(x.status || "No draw results published in the last year.")} <a href="${esc(x.url)}" target="_blank" rel="noopener">Official page ↗</a></p>`).join("")
      : `<p class="dr-st">No published draws for ${esc(c.title)} in the last year.</p>`;
    if (F.related.length) h += `<p class="note" style="margin-top:10px"><b>${esc(c.relatedTitle || "Recent draws in similar programs")}</b></p>` + table(F.related);
  }
  h += `<p class="dr-links"><a href="${esc(c.page || "/draws/")}">All ${esc(c.page === "/draws/rcip-fcip/" ? "RCIP and FCIP" : c.title)} draws →</a> <a href="#emCard">Email me these results</a></p>`;
  if (DRAWS.checked) h += `<p class="note">From official pages, checked ${esc(fmtD(String(DRAWS.checked).slice(0, 10)))}.</p>`;
  return h + "</div>";
}

/* ---------------- "Email me my results" ---------------- */
const txt = (h) => { const d = document.createElement("div"); d.innerHTML = String(h ?? ""); return (d.textContent || "").replace(/\s+/g, " ").trim(); };
function answersText() {
  const out = [];
  SPEC.sections.forEach((sec, i) => {
    const el = document.querySelector(`[data-sec="${i}"]`); if (!el || el.hidden) return;
    sec.fields.forEach((f) => {
      const fe = document.querySelector(`[data-f="${f.id}"]`); if (f.type === "info" || (fe && fe.hidden)) return;
      const v = V[f.id]; let shown = "";
      if (f.type === "select") { const o = $(f.id); shown = o && o.selectedIndex >= 0 ? o.options[o.selectedIndex].text : ""; }
      else if (f.type === "yesno") shown = v ? "Yes" : "No";
      else if (f.type === "number") shown = v == null ? "" : String(v);
      else if (f.type === "noc") shown = v || "";
      else if (f.type === "checks") shown = (f.options || []).filter((o) => v.includes(o[0])).map((o) => txt(o[1])).join("; ") || "None";
      else if (f.type === "lang") shown = v ? `${TESTS[v.test][0]}: ${f.nclc || v.test === "tef" || v.test === "tcf" ? "NCLC" : "CLB"} ${v.L}/${v.R}/${v.W}/${v.S} (listening/reading/writing/speaking)` : "No test";
      if (shown !== "") out.push([txt(f.label), shown]);
    });
  });
  return out.slice(0, 80);
}
function resultPayload(r) {
  const main = Object.assign({ title: SPEC.resultTitle, max: r.max ?? SPEC.max }, r);
  const panel = (p) => ({ title: txt(p.title || p.label || ""), total: p.total ?? null, max: p.max ?? null, verdict: txt(p.verdict),
    rows: (p.rows || []).map((x) => [txt(x[0]), x[1] == null ? null : x[1], x[2] ?? null]),
    checks: (p.checks || []).map((c) => ({ name: txt(c.name), ok: c.ok ?? null, items: c.items.map(([ok, t]) => [ok ?? null, txt(t)]) })),
    notes: (p.notes || []).map(txt) });
  const F = drawFacts(r);
  const draws = F && !F.loading ? { title: F.c.title, page: F.c.page || "/draws/",
    lines: (F.list.length ? F.list : F.related).map((x) => `${fmtD(x.date)} · ${x.program || ""} · ${x.stream || ""}${cutOf(x) ? " · cut-off " + cutOf(x) : ""}${x.invites ? " · " + x.invites + " invited" : ""}`),
    status: F.list.length ? [] : F.srcs.map((x) => `${x.program || x.name}: ${x.status || "No draw results published in the last year."} ${x.url}`),
    you: F.scored.length ? `Your ${F.you} meets ${F.met} of the last ${F.scored.length} published cut-offs.` : "",
    related: !F.list.length && F.related.length ? (F.c.relatedTitle || "Recent draws in similar programs") : "" } : null;
  return { main: panel(main), panels: (r.panels || []).map(panel), draws };
}
let LAST = null;
function emailCardHtml() {
  return `<div class="card em" id="emCard"><span class="eyebrow">Keep a copy</span><h3>Email me my results</h3>
    <p class="note" style="margin-top:4px">Your score, the points breakdown, the requirement checks, your answers and the latest draws, in one email.</p>
    <form id="emF" novalidate><div class="em-row"><input type="email" id="emE" placeholder="you@email.com" aria-label="Email" autocomplete="email" required><button type="submit" class="tbtn">Email my results</button></div>
    <input id="emWeb" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px">
    <label class="em-ck"><input type="checkbox" id="emOk"><span>Send my results to this email. WorkerPool keeps a copy to follow up on your request. <a href="/privacy/#calculator-emails">Privacy</a></span></label>
    <label class="em-ck" id="emAlL"><input type="checkbox" id="emAl"><span>Also email me when there's a new <span id="emAlT">draw</span> (optional)</span></label>
    <p id="emMsg" class="note" role="status"></p></form></div>`;
}
function wireEmail() {
  const f = $("emF"); if (!f) return;
  try { const e = localStorage.getItem("wp_calc_email"); if (e) $("emE").value = e; } catch (x) {}
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("emMsg"), email = $("emE").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = "Enter a valid email address."; return; }
    if (!$("emOk").checked) { msg.textContent = "Tick the box so we can send your results."; return; }
    if (!LAST) { msg.textContent = "Fill in the calculator first."; return; }
    const c = drawCfg(V), btn = f.querySelector("button"); btn.disabled = true; msg.textContent = "Sending…";
    try {
      const j = await (await fetch("/api/calc-email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        email, consent: true, alerts: $("emAl").checked && c && c.alert ? c.alert : null, website: $("emWeb").value,
        calc: SPEC.id, name: txt((document.querySelector("h1") || {}).innerHTML || "") || document.title.split("|")[0].trim(), page: location.pathname, short: SPEC.short || "",
        answers: answersText(), result: resultPayload(LAST) }) })).json();
      if (j.ok) {
        msg.innerHTML = `<b style="color:var(--good,#1f7a52)">Sent.</b> Check ${esc(email)} in a minute (and your spam folder). Change an answer and send again any time.`;
        try { localStorage.setItem("wp_calc_email", email); window.wpaEvent && wpaEvent("Calculator results emailed"); } catch (x) {}
      } else msg.textContent = j.error || "Couldn't send. Please try again.";
    } catch (x) { msg.textContent = "Couldn't send. Please try again."; }
    btn.disabled = false;
  });
}

function render() {
  const s = SPEC;
  const form = s.sections.map((sec, i) => `<section class="panel" data-sec="${i}"><div class="ph"><span class="num">${i + 1}</span><div><h2>${sec.title}</h2>${sec.hint ? `<p>${sec.hint}</p>` : ""}</div></div><div class="grid">${sec.fields.map(fieldHtml).join("")}</div></section>`).join("");
  $("calc").innerHTML = `<div class="cols"><form id="cf" class="form" autocomplete="off" onsubmit="return false">${form}
      <div class="factions"><button type="button" class="tbtn ghost" id="cReset">Clear answers</button><span class="note">Answers stay in this browser only.</span></div></form>
    <aside class="res"><div id="res" aria-live="polite" style="display:contents"></div>${emailCardHtml()}</aside></div>
    <div class="mini" id="mini" hidden><span id="miniT"></span><a href="#cardMain" class="tbtn sm">See result</a></div>`;
  $("cReset").addEventListener("click", () => { try { localStorage.removeItem(KEY); } catch (e) {} location.reload(); });
  $("cf").addEventListener("input", update);
  $("cf").addEventListener("change", update);
  restore();
  wireEmail();
  update();
  loadDraws();
}

function readField(f) {
  if (f.type === "select") return $(f.id).value;
  if (f.type === "yesno") return $(f.id).value === "yes";
  if (f.type === "number") { const x = $(f.id).value; return x === "" ? null : +x; }
  if (f.type === "noc") return $(f.id).value.trim();
  if (f.type === "checks") return [...document.querySelectorAll(`input[data-group="${f.id}"]:checked`)].map((i) => i.value);
  if (f.type === "lang") {
    const t = $(f.id + "_t").value;
    $(f.id + "_s").hidden = t === "none";
    if (t === "none") return null;
    const o = { test: t };
    ABIL.forEach(([k]) => {
      const inp = $(`${f.id}_${k}`), c = toClb(t, k, inp.value);
      inp.max = TESTS[t][3]; inp.step = TESTS[t][2];
      o[k] = c;
      $(`${f.id}_${k}c`).textContent = inp.value === "" ? "" : `${f.nclc || t === "tef" || t === "tcf" ? "NCLC" : "CLB"} ${c || "<4"}`;
    });
    o.min = Math.min(o.L, o.R, o.W, o.S);
    o.any = ABIL.some(([k]) => $(`${f.id}_${k}`).value !== "");
    return o.any ? o : null;
  }
  return null;
}

function allFields() { return SPEC.sections.flatMap((s) => s.fields.map((f) => [s, f])); }

function update() {
  V = {};
  // two passes so show() conditions can depend on fields that come later
  for (let pass = 0; pass < 2; pass++) {
    allFields().forEach(([, f]) => { if (f.type !== "info") V[f.id] = readField(f); });
    SPEC.sections.forEach((sec, i) => {
      const el = document.querySelector(`[data-sec="${i}"]`);
      const on = !sec.show || sec.show(V);
      el.hidden = !on;
      sec.fields.forEach((f) => {
        const fe = document.querySelector(`[data-f="${f.id}"]`);
        const vis = on && (!f.show || f.show(V));
        if (fe) fe.hidden = !vis;
        if (!vis && f.type !== "info") V[f.id] = f.type === "yesno" ? false : f.type === "checks" ? [] : f.type === "lang" ? null : f.type === "number" ? null : (f.off ?? "");
      });
    });
  }
  allFields().forEach(([, f]) => {
    if (f.type === "noc") {
      const c = V[f.id], info = $(f.id + "_info");
      info.textContent = !c ? (f.help || "5-digit NOC 2021 code") : nocOk(c) ? `TEER ${teerOf(c)} · ${BOC[bocOf(c)]}${f.describe ? " · " + f.describe(c) : ""}` : "Enter all 5 digits";
    }
  });
  save();
  let r;
  try { r = SPEC.compute(V, H); } catch (e) { console.error(e); r = { verdict: "Something went wrong working this out. Check your answers.", status: "warn" }; }
  paint(r);
}

function rowsHtml(rows, total, max, label) {
  if (!rows || !rows.length) return "";
  return `<table class="bd"><tbody>${rows.map((x) => `<tr${x[3] ? ' class="h"' : ""}><td>${x[0]}</td><td class="n">${x[1] == null ? "—" : x[1]}${x[2] != null ? `<small>/${x[2]}</small>` : ""}</td></tr>`).join("")}</tbody>${total != null ? `<tfoot><tr><td>${label || "Total"}</td><td class="n">${total}${max ? `<small>/${max}</small>` : ""}</td></tr></tfoot>` : ""}</table>`;
}
function checksHtml(checks) {
  if (!checks || !checks.length) return "";
  return `<div class="streams">${checks.map((c) => `<div class="stream ${c.ok === true ? "ok" : c.ok === false ? "no" : "maybe"}"><div class="sh"><b>${c.name}</b><span class="pill ${c.ok === true ? "good" : c.ok === false ? "bad" : "warn"}">${c.ok === true ? "Meets the basics" : c.ok === false ? "Not yet" : c.label || "Check details"}</span></div>${c.desc ? `<p class="sd">${c.desc}</p>` : ""}<ul>${c.items.map(([ok, t]) => `<li class="${ok === true ? "y" : ok === false ? "x" : "q"}">${t}</li>`).join("")}</ul></div>`).join("")}</div>`;
}
function panelHtml(p, main) {
  const meter = p.total != null && p.max ? `<div class="meter"><i style="width:${Math.max(0, Math.min(100, (p.total / p.max) * 100))}%"></i>${p.mark ? `<b style="left:${Math.min(100, (p.mark / p.max) * 100)}%" title="${esc(p.markLabel || "")}"></b>` : ""}</div>` : "";
  return `<div class="card ${main ? "main" : ""}"${main ? ' id="cardMain"' : ""}>
    ${p.eyebrow ? `<span class="eyebrow">${p.eyebrow}</span>` : ""}
    <div class="rh"><h2>${p.title || p.label || "Your result"}</h2>${p.total != null ? `<div class="score">${p.total}${p.max ? `<small>of ${p.max}</small>` : ""}</div>` : ""}</div>
    ${meter}
    ${p.verdict ? `<p class="verdict ${p.status || ""}">${p.verdict}</p>` : ""}
    ${p.rows && p.rows.length ? `<details class="more"${main ? " open" : ""}><summary>Points breakdown</summary>${rowsHtml(p.rows, p.total, p.max, p.totalLabel)}</details>` : ""}
    ${checksHtml(p.checks)}
    ${p.notes && p.notes.length ? `<ul class="notes">${p.notes.map((n) => `<li>${n}</li>`).join("")}</ul>` : ""}
  </div>`;
}
function paint(r) {
  LAST = r;
  const main = Object.assign({ title: SPEC.resultTitle, eyebrow: SPEC.resultEyebrow, max: r.max ?? SPEC.max }, r);
  const c = drawCfg(V), al = $("emAlL"); if (al) { al.hidden = !(c && c.alert); if ($("emAlT")) $("emAlT").textContent = c ? c.title + " draw" : "draw"; }
  $("res").innerHTML = panelHtml(main, true) + drawsCardHtml(drawFacts(r)) + (r.panels || []).map((p) => panelHtml(p, false)).join("") +
    (SPEC.sources ? `<div class="card src"><h3>Official sources checked</h3><ul>${(typeof SPEC.sources === "function" ? SPEC.sources(V) : SPEC.sources).map(([t, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join("")}</ul>${SPEC.checked ? `<p class="note">Rules checked ${SPEC.checked}. Programs can change without notice.</p>` : ""}</div>` : "");
  const mt = $("miniT");
  if (mt) { mt.innerHTML = r.total != null ? `<b>${r.total}</b>${main.max ? ` / ${main.max}` : ""} · ${esc(SPEC.short || "")}` : esc(r.miniText || SPEC.short || ""); $("mini").hidden = false; }
}

/* ---------------- save / restore (this browser only) ---------------- */
function snapshot() {
  const o = {};
  $("cf").querySelectorAll("input,select").forEach((el) => {
    if (el.type === "checkbox") { (o["#" + el.dataset.group] = o["#" + el.dataset.group] || []); if (el.checked) o["#" + el.dataset.group].push(el.value); }
    else if (el.id) o[el.id] = el.value;
  });
  return o;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(snapshot())); } catch (e) {} }
function restore() {
  let o = null;
  try { o = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
  if (!o) return;
  Object.entries(o).forEach(([k, v]) => {
    if (k[0] === "#") { document.querySelectorAll(`input[data-group="${k.slice(1)}"]`).forEach((c) => (c.checked = v.includes(c.value))); return; }
    const el = $(k); if (el) el.value = v;
  });
}

window.WPCalc = {
  H,
  define(spec) {
    // Headless use (admin Profile scanner): hand the spec over instead of drawing a form.
    if (typeof window.WPCalcHeadless === "function") { window.WPCalcHeadless(spec); return; }
    SPEC = spec; KEY = "wp_calc_" + spec.id;
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render); else render();
  },
};
})();
