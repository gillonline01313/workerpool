import { posterForm } from "./poster-auth.js";
import { extras, extraInputs, cleanExtras } from "./ad-extras.js";
// Job board UI for the four portals and for workerpool.ca/job-network.
import {
  PORTALS, PORTAL_ORDER, PRICES, PROVINCES, CONSENT_TEXT, checkJob, parseJobBankText,
  money, subscriptionCovers, AD_LENGTHS, DEFAULT_AD_DAYS,
} from "./job-check.js?v=3";

const MODE = document.body.dataset.mode || "portal";
const SLUG = document.body.dataset.portal || "";
// Preview paths exist only on workerpool.ca. On a board's own domain, links are always /jobs/<id>.
const ON_BOARD = Object.values(PORTALS).some((p) => location.hostname.replace(/^www\./, "") === p.host);
const PREVIEW = !ON_BOARD && location.pathname.startsWith("/portals/");
const RETURN_PATH = MODE === "network" ? "/job-network/" : (PREVIEW ? `/portals/${SLUG}/` : "/");
const HOME = MODE === "network" ? "/job-network/" : (PREVIEW ? `/portals/${SLUG}/` : "/");
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let employer = null;
let subs = [];
let groupId = "";
let editing = null; // { group, portals } while changing an ad that is already saved or live
let sourceText = "";
let seeker = null;
let pricing = null;
let firm = null; // a partner firm's poster account (opened from the partner portal): ads are billed to the firm, not by card

function firmPays() {
  if (!firm) return "";
  if (firm.how === "free") return "Complimentary for your firm: no charge.";
  if (firm.how === "plan") return "Included in your firm's monthly job ads plan.";
  if (firm.how === "credit") return `Uses 1 of your firm's ${firm.credits} job ad credit${firm.credits === 1 ? "" : "s"}.`;
  return "Your firm has no job ad credits left. Buy credits or the monthly plan in your partner portal (Credits & billing). You can still save the ad.";
}

function priceOf(key) {
  const live = pricing && pricing.prices && pricing.prices[key];
  if (live == null) return PRICES[key];
  return live;
}

function planIdFor(portals) {
  return MODE !== "network" || portals.length <= 1 ? "ad_one" : "ad_all";
}

function promoCode() {
  const el = document.getElementById("promoCode");
  return el ? el.value.trim() : "";
}

function themeInit() {
  const b = $("#theme");
  if (!b) return;
  b.onclick = () => {
    const cur = document.documentElement.getAttribute("data-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("jn-theme", next); } catch { /* private mode */ }
    b.setAttribute("aria-pressed", next === "dark" ? "true" : "false");
  };
}

async function api(path, opts = {}) {
  const headers = { ...(SLUG ? { "x-portal": SLUG } : {}), ...(opts.headers || {}) };
  let body;
  if (opts.json) { headers["content-type"] = "application/json"; body = JSON.stringify(opts.json); }
  else if (opts.body) body = opts.body;
  const res = await fetch(path, { method: opts.method || "GET", headers, body, credentials: "same-origin" });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.ok === false) {
    const err = new Error(j.error || "Request failed");
    err.check = j.check;
    err.status = res.status;
    throw err;
  }
  return j;
}

function provOptions(selected) {
  return `<option value="">Province or territory</option>` + Object.entries(PROVINCES).map(([c, n]) => `<option value="${c}"${c === selected ? " selected" : ""}>${esc(n)}</option>`).join("");
}

function readFields() {
  const g = (id) => { const el = document.getElementById(id); return el ? el.value : ""; };
  return {
    extras: Object.fromEntries(extras.map(([key]) => [key, g("extra-" + key)])),
    company_name: g("f-company"), business_address: g("f-address"), title: g("f-title"), duties: g("f-duties"),
    employment_type: g("f-type"), permanence: g("f-perm"), hours_week: g("f-hours"), language: g("f-language"),
    wage_amount: g("f-wage"), wage_unit: g("f-unit"), benefits: g("f-benefits"), city: g("f-city"), province: g("f-province"),
    locations: g("f-locations"), contact_name: g("f-cname"), contact_email: g("f-cemail"), contact_phone: g("f-cphone"),
    apply_method: g("f-apply"), education: g("f-edu"), experience: g("f-exp"), noc: g("f-noc"), teer: g("f-teer"), stream: g("f-stream"),
    duration_days: g("f-length") || String(DEFAULT_AD_DAYS),
  };
}

const FIELD_IDS = { company_name: "f-company", business_address: "f-address", title: "f-title", duties: "f-duties", employment_type: "f-type",
  permanence: "f-perm", hours_week: "f-hours", language: "f-language", wage_amount: "f-wage", wage_unit: "f-unit", benefits: "f-benefits",
  city: "f-city", province: "f-province", locations: "f-locations", contact_name: "f-cname", contact_email: "f-cemail", contact_phone: "f-cphone",
  apply_method: "f-apply", education: "f-edu", experience: "f-exp", noc: "f-noc", teer: "f-teer", stream: "f-stream" };
function fillAdFields(f) {
  const panel = $("#extraPanel");
  panel.open = !!Object.keys(f.extras || {}).length;
  for (const [key] of extras) $("#extra-" + key).value = f.extras?.[key] || "";
  for (const [k, id] of Object.entries(FIELD_IDS)) { const el = document.getElementById(id); if (el && f[k] != null) el.value = f[k]; }
}

function chosenPortals() {
  if (MODE !== "network") return [SLUG];
  const spread = document.querySelector('input[name="spread"]:checked');
  if (spread && spread.value === "one") return [$("#oneBoard").value];
  return PORTAL_ORDER.slice();
}

function paintCheck(check) {
  const ul = $("#check");
  if (!ul || !check) return;
  ul.innerHTML = check.items.map((it) => `<li class="${it.status}">
    <span class="pill">${it.status}</span>
    <div><b>${it.n ? it.n + ". " : ""}${esc(it.label)}</b>
      <p class="meta">${esc(it.detail)}</p>
      ${it.fix ? `<p class="fix">${esc(it.fix)}</p>` : ""}
      ${it.action ? `<button type="button" class="ghost" data-set="${esc(it.action.field)}" data-val="${esc(it.action.value)}">${esc(it.action.label)}</button>` : ""}
    </div></li>`).join("");
  const sum = $("#checkSum");
  if (sum) sum.textContent = `${check.pass} pass · ${check.warning} warning · ${check.missing} missing`;
  ul.querySelectorAll("[data-set]").forEach((btn) => btn.onclick = () => {
    const el = document.getElementById("f-" + (btn.dataset.set === "stream" ? "stream" : btn.dataset.set === "teer" ? "teer" : btn.dataset.set));
    const map = { stream: "f-stream", teer: "f-teer" };
    const node = document.getElementById(map[btn.dataset.set] || "");
    if (node) node.value = btn.dataset.val;
    if (btn.dataset.set === "stream") applyStreamDefaults();
    refreshCheck();
  });
}

function refreshCheck() {
  const portals = chosenPortals();
  paintCheck(checkJob(readFields(), { portals, source_text: sourceText }));
  const price = $("#priceNow");
  if (!price) return;
  const covered = employer && subscriptionCovers(subs, portals.length > 1 ? PORTAL_ORDER : portals);
  if (firm) { price.textContent = firmPays(); if ($("#firmPays")) $("#firmPays").textContent = "Billing: " + firmPays(); return; }
  if (covered) price.textContent = "Included in your yearly plan";
  else if (MODE !== "network" || portals.length <= 1) price.textContent = money(priceOf("adOne")) + " to publish on this board";
  else price.textContent = money(priceOf("adAll")) + " — all 4 boards";
  schedulePromo();
}

function applyStreamDefaults() {
  if (MODE !== "network") return;
  const stream = $("#f-stream").value;
  const all = document.querySelector('input[name="spread"][value="all"]');
  const one = document.querySelector('input[name="spread"][value="one"]');
  if (stream === "high") { if (one) one.checked = true; if ($("#oneBoard")) $("#oneBoard").value = "jobsforall"; }
  else if (all) all.checked = true;
}

function fillFields(fields) {
  const map = {
    company_name: "f-company", business_address: "f-address", title: "f-title", duties: "f-duties",
    employment_type: "f-type", permanence: "f-perm", hours_week: "f-hours", language: "f-language",
    wage_amount: "f-wage", wage_unit: "f-unit", benefits: "f-benefits", city: "f-city", province: "f-province",
    locations: "f-locations", contact_email: "f-cemail", contact_phone: "f-cphone", apply_method: "f-apply",
    education: "f-edu", experience: "f-exp", noc: "f-noc", teer: "f-teer",
  };
  for (const [k, id] of Object.entries(map)) if (fields[k] != null && fields[k] !== "" && document.getElementById(id)) document.getElementById(id).value = fields[k];
  refreshCheck();
}

// Job Bank titles are NOC 2021 example titles ("early childhood educator (ECE)" -> 42202), so an exact match is reliable.
let nocData = null;
async function guessNoc(title) {
  const t = String(title || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!t) return null;
  nocData = nocData || await fetch("/tools/noc/noc-2021.json").then((r) => r.json());
  const norm = (x) => String(x || "").toLowerCase().replace(/\s+/g, " ").trim();
  for (const g of nocData) if (norm(g.t) === t || (g.ex || []).some((e) => norm(e) === t)) return g;
  const bare = t.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  for (const g of nocData) if ((g.ex || []).some((e) => norm(e).replace(/\s*\([^)]*\)\s*/g, " ").trim() === bare)) return g;
  return null;
}

async function readPdf(file) {
  const pdfjs = await import("/assets/vendor/pdfjs/pdf.min.js");
  pdfjs.GlobalWorkerOptions.workerSrc = "/assets/vendor/pdfjs/pdf.worker.min.js";
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, wasmUrl: location.origin + "/assets/vendor/pdfjs/wasm/", cMapUrl: location.origin + "/assets/vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: location.origin + "/assets/vendor/pdfjs/standard_fonts/" }).promise;
  let text = "";
  for (let i = 1; i <= Math.min(doc.numPages, 12); i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    text += tc.items.map((it) => (it.str || "") + (it.hasEOL ? "\n" : " ")).join("") + "\n";
  }
  try { await doc.destroy(); } catch { /* already closed */ }
  return text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

// "Open my account on …": one click signs the poster in on another of the five sites (functions/_jobs.js employerGo / employerClaim).
function otherSitesHtml() {
  if (!employer || firm) return "";
  const here = MODE === "network" ? "network" : SLUG;
  const sites = [["network", "WorkerPool job network"], ...PORTAL_ORDER.map((s) => [s, PORTALS[s].name])].filter(([k]) => k !== here);
  return `<div class="wide othersites"><p class="meta">Your account works on WorkerPool and all four boards. Open it on another site, already signed in:</p>
    <p class="row">${sites.map(([k, name]) => `<a class="ghost" href="/api/jobs/employer/go?to=${encodeURIComponent(k)}" data-track="Open account on ${esc(name)}">${esc(name)}</a>`).join("")}</p></div>`;
}

function deskHtml() {
  const boards = MODE === "network" ? `<fieldset class="wide boards"><legend>Where it runs</legend>
    <label><input type="radio" name="spread" value="all" checked> <span><b>All 4 boards${firm ? "" : " — " + money(priceOf("adAll"))}</b><br><span class="meta">Youth, Newcomers, Indigenous / Aboriginal, and Jobs For All. This is the low-wage default.</span></span></label>
    <label><input type="radio" name="spread" value="one"> <span><b>One board${firm ? "" : " — " + money(priceOf("adOne"))}</b><br><span class="meta">High-wage default is Jobs For All Pool only. You can pick a different board.</span></span></label>
    <label>Board, if you chose one<select id="oneBoard">${PORTAL_ORDER.map((s) => `<option value="${s}"${s === "jobsforall" ? " selected" : ""}>${esc(PORTALS[s].name)}</option>`).join("")}</select></label>
  </fieldset>` : `<p class="fine wide">This ad is posted on ${esc(PORTALS[SLUG].name)} only. To run it on all 4 boards, use <a href="https://workerpool.ca/job-network/">workerpool.ca/job-network</a>.</p>`;
  return `<h2>${MODE === "network" ? "Post one ad across the boards" : "Post a job"}</h2>
    <p class="meta">One poster account can post for more than one company. We don't ask whether you are an employer or a representative.</p>
    <div id="authSlot"></div>
    ${otherSitesHtml()}
    <div id="composer" hidden>
      <div class="drop wide" id="drop"><b>Job Bank PDF</b>
        <p class="meta">Drop the PDF here or choose a file. We read the text in your browser and fill the form. You can also type the ad with no PDF.</p>
        <input id="pdf" type="file" accept="application/pdf,.pdf">
        <p id="pdfMsg" class="msg"></p>
      </div>
      <form id="ad" class="form-grid">
        <label>LMIA stream<select id="f-stream"><option value="low">Low-wage</option><option value="high">High-wage</option></select></label>
        <label>How long the ad runs<select id="f-length">${AD_LENGTHS.map(([d, label]) => `<option value="${d}"${d === DEFAULT_AD_DAYS ? " selected" : ""}>${label}</option>`).join("")}</select></label>
        <p class="meta" id="priceNow"></p>
        ${boards}
        <label>Company operating name<input id="f-company" required></label>
        <label>Business address<input id="f-address" required></label>
        <label class="wide">Job title<input id="f-title" required></label>
        <label class="wide">Main duties<textarea id="f-duties" rows="5" required></textarea></label>
        <label>Full-time or part-time<select id="f-type"><option value="">Choose</option><option>full-time</option><option>part-time</option></select></label>
        <label>Permanent, seasonal or other<select id="f-perm"><option value="">Choose</option><option>permanent</option><option>seasonal</option><option>temporary</option><option>casual</option><option>contract</option></select></label>
        <label>Hours per week<input id="f-hours" inputmode="decimal"></label>
        <label>Language of work<input id="f-language" placeholder="English, French, or English or French"></label>
        <label>Wage<input id="f-wage" inputmode="decimal"></label>
        <label>Wage unit<select id="f-unit"><option value="hour">per hour</option><option value="week">per week</option><option value="month">per month</option><option value="year">per year</option></select></label>
        <label class="wide">Benefits <span class="meta">write None if there are none</span><textarea id="f-benefits" rows="2"></textarea></label>
        <label>City<input id="f-city"></label>
        <label>Province or territory<select id="f-province">${provOptions("")}</select></label>
        <label class="wide">Other work locations <span class="meta">optional</span><input id="f-locations"></label>
        <label>Contact name<input id="f-cname"></label>
        <label>Contact email${ON_BOARD ? " (public email or phone required)" : ""}<input id="f-cemail" type="email"></label>
        <label>Contact phone<input id="f-cphone"></label>
        <label>How to apply <span class="meta">as well as applying on this board</span><input id="f-apply"></label>
        <label class="wide">Education<textarea id="f-edu" rows="2"></textarea></label>
        <label class="wide">Experience<textarea id="f-exp" rows="2"></textarea></label>
        <label>NOC 2021 code<input id="f-noc" inputmode="numeric" maxlength="5"></label>
        <label>TEER<input id="f-teer" inputmode="numeric" maxlength="1"></label>
        <details id="extraPanel" class="wide">
          <summary style="cursor:pointer;font-weight:700">Additional job details (optional)</summary>
          <p class="meta">Skip any or all fields. Completed details appear on every selected board. Use public HTTPS links for the website and logo image. The deadline is for applicants and does not change the ad duration.</p>
          <div class="form-grid">${extraInputs()}</div>
        </details>
        <div class="wide"><h3>ESDC checklist</h3><p class="meta" id="checkSum"></p><ul class="check" id="check"></ul>
          <label class="row"><input type="checkbox" id="ack"> I have read the warnings. Warnings do not make a posting compliant. Missing items have to be filled in before payment.</label>
        </div>
        ${firm ? `<p class="wide meta" id="firmPays"></p>` : ""}
        <div class="wide" id="promoBox"${firm ? " hidden" : ""}>
          <p class="meta" id="promoBanner"></p>
          <label>Promo code <span class="meta">optional</span><input id="promoCode" autocomplete="off" placeholder="Code"></label>
          <p class="meta" id="promoPreview"></p>
        </div>
        <div class="wide row"><button class="btn" type="submit" id="saveBtn">${firm ? "Save and publish" : "Save and continue to payment"}</button><button class="ghost" type="button" id="serverCheck">Run the check on the server</button></div>
        <p class="wide msg" id="adMsg" role="status"></p>
      </form>
      <div id="mine"></div>
      <div id="resumesBox"></div>
      <div id="plan"></div>
    </div>`;
}

function planHtml() {
  if (firm) return "";
  const network = MODE === "network";
  const haveNet = subscriptionCovers(subs, PORTAL_ORDER);
  const haveOne = SLUG && subscriptionCovers(subs, [SLUG]);
  return `<h3>Yearly unlimited</h3>
    <p class="meta">${haveNet ? "Your account has the all-boards plan." : haveOne ? "Your account has a plan for this board." : "No yearly plan on this account yet. Pay per ad, or buy a plan."}</p>
    <div class="row">
      ${network ? `<button type="button" class="ghost" id="subAll">${money(priceOf("subAll"))} / year · all 4 boards</button>` : ""}
      <button type="button" class="ghost" id="subOne">${money(priceOf("subOne"))} / year · ${esc(network ? "one board you pick" : PORTALS[SLUG].name)}</button>
      ${network ? `<select id="subPortal">${PORTAL_ORDER.map((s) => `<option value="${s}">${esc(PORTALS[s].name)}</option>`).join("")}</select>` : ""}
    </div>`;
}

async function loadMine() {
  const box = $("#mine");
  if (!box || !employer) return;
  const j = await api("/api/jobs/mine");
  subs = j.subs || subs;
  // Receipts: one per paid order (an ad on one or more boards, or a yearly plan), to keep or give to the employer.
  const orders = j.orders || [];
  const receiptFor = (group) => orders.find((o) => o.kind === "ad" && o.group_id === group);
  const receiptLink = (o) => `<a class="ghost" download href="/api/jobs/receipt.pdf?order=${encodeURIComponent(o.id)}">Receipt</a>`;
  const payments = orders.length ? `<h3>Payments and receipts</h3>
    <p class="meta">Download a receipt to keep, or to give to the employer for reimbursement.</p>
    <table class="plain"><thead><tr><th>Date</th><th>For</th><th>Paid</th><th></th></tr></thead><tbody>
    ${orders.map((o) => { const ad = o.group_id && j.jobs.find((x) => x.group_id === o.group_id);
      const what = o.kind === "sub" ? "Yearly plan" : "Job ad" + (ad ? ": " + ad.title : "");
      return `<tr><td>${esc((o.paid_at || "").slice(0, 10))}<br><span class="meta">${esc(o.number)}</span></td><td>${esc(what)}</td>
        <td>${esc(money(o.total_cents))}${o.promo_code ? `<br><span class="meta">code ${esc(o.promo_code)}</span>` : ""}</td><td>${receiptLink(o)}</td></tr>`; }).join("")}
    </tbody></table>` : "";
  if (!j.jobs.length) { box.innerHTML = `<h3>Your ads</h3><p class="meta">No ads yet.</p>` + payments; return; }
  box.innerHTML = `<h3>Your ads</h3>
    ${MODE === "network" ? '<p><a class="btn" download href="/api/jobs/postings.pdf">Download all ads in one PDF</a></p>' : ""}
    <table class="plain"><thead><tr><th>Job</th><th>Board</th><th>Status</th><th>Applicants</th><th></th></tr></thead><tbody>
    ${j.jobs.map((job) => `<tr><td><b>${esc(job.title || "Untitled")}</b><br><span class="meta">${esc(job.company_name || "")}</span></td>
      <td>${esc(PORTALS[job.portal_slug] ? PORTALS[job.portal_slug].name : job.portal_slug)}</td>
      <td>${esc(job.status)}${job.expires_at && job.status === "active" ? `<br><span class="meta">until ${esc(job.expires_at.slice(0, 10))}</span>` : ""}</td>
      <td>${job.applicants} applications<br><span class="meta">${job.views || 0} views · ${job.visitors || 0} browsers<br>${job.views ? (job.applicants*100/job.views).toFixed(1)+"% applications per view" : "No view data"}</span></td>
      <td class="row"><button type="button" class="ghost" data-edit="${esc(job.group_id)}">Edit</button><button type="button" class="ghost" data-apps="${esc(job.id)}">Applicants</button>
        ${MODE === "network" && job.group_id && j.jobs.some(copy=>copy.group_id===job.group_id && copy.id!==job.id) ? `<a class="ghost" download href="/api/jobs/postings.pdf?group=${encodeURIComponent(job.group_id)}">All boards PDF</a>` : ""}
        <a class="ghost" download href="/api/jobs/postings.pdf?id=${encodeURIComponent(job.id)}">Download PDF</a>
        <a class="ghost" href="/api/jobs/certificate?group=${encodeURIComponent(job.group_id)}" target="_blank" rel="noopener">Record</a>
        ${receiptFor(job.group_id) ? receiptLink(receiptFor(job.group_id)) : ""}
        ${job.status === "active" ? `<button type="button" class="ghost" data-end="${esc(job.id)}">End ad</button>` : ""}</td></tr>
      <tr hidden id="apps-${esc(job.id)}"><td colspan="5"></td></tr>`).join("")}
  </tbody></table>${payments}`;
  box.querySelectorAll("[data-apps]").forEach((b) => b.onclick = () => showApps(b.dataset.apps));
  box.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => startEdit(b.dataset.edit).catch((e) => { $("#adMsg").textContent = e.message; }));
  box.querySelectorAll("[data-end]").forEach((b) => b.onclick = async () => {
    if (!confirm("End this ad now? The recruitment record will show that it ended early.")) return;
    await api("/api/jobs/end", { method: "POST", json: { id: b.dataset.end } });
    await loadMine();
  });
}

async function showApps(id) {
  const row = document.getElementById("apps-" + id);
  if (!row) return;
  row.hidden = false;
  const j = await api("/api/jobs/applicants?job=" + encodeURIComponent(id));
  const list = j.applicants.length ? `<ul>${j.applicants.map((a) => `<li>${esc(a.created)} — ${esc(a.name)} · ${esc(a.email)} ${esc(a.phone || "")}
    ${a.resume_name ? `· <a href="/api/jobs/resume?id=${encodeURIComponent(a.id)}">${esc(a.resume_name)}</a>` : ""}</li>`).join("")}</ul>` : "<p>No applications yet.</p>";
  row.querySelector("td").innerHTML = list + `<p><a href="/api/jobs/certificate?job=${encodeURIComponent(id)}" target="_blank" rel="noopener">Download this board's recruitment record</a></p>`;
}

function showPosterAccount() {
  const account = $("#posterAccount");
  if (!account || !employer) return;
  $("#posterName").textContent = employer.name || "";
  $("#posterEmail").textContent = employer.email;
  account.hidden = false;
  const logout = $("#posterLogout");
  logout.onclick = async () => {
    logout.disabled = true;
    $("#logoutError").textContent = "";
    try {
      const result = await api("/api/jobs/employer/logout", { method: "POST" });
      if (!result.ok) throw new Error();
      account.hidden = true;
      $("#desk").replaceChildren();
      location.replace(firm ? "/partners/" : "/job-network/");
    } catch {
      $("#logoutError").textContent = "Couldn’t log out. Please try again.";
      logout.disabled = false;
    }
  };
}

if (MODE === "network") {
  window.addEventListener("pageshow", event => {
    if (event.persisted) location.reload();
  });
}

function wireDesk() {
  showPosterAccount();
  const root = $("#desk");
  if (!root) return;
  root.hidden = false;
  const state = employer ? "in" : "out";
  if (root.dataset.built === state) return;
  root.dataset.built = state;
  root.innerHTML = deskHtml();
  if (!employer) {
    posterForm($("#authSlot"), location.hash === "#signup", async account => {
      employer = account;
      try { subs = (await api("/api/jobs/employer/me")).subs || []; } catch { subs = []; }
      wireDesk();
    });
    return;
  }
  $("#composer").hidden = false;
  if (MODE === "network") $("#f-stream").value = "low";
  else $("#f-stream").value = PORTALS[SLUG].defaultStream;
  if (MODE === "network" && $("#f-stream").value === "high") applyStreamDefaults();
  $("#f-stream").onchange = () => { applyStreamDefaults(); refreshCheck(); };
  document.querySelectorAll('input[name="spread"], #oneBoard').forEach((b) => b.onchange = () => refreshCheck());
  $("#ad").addEventListener("input", () => refreshCheck());
  const promo = $("#promoCode");
  if (promo) promo.addEventListener("input", () => schedulePromo());
  $("#f-noc").addEventListener("change", () => {
    const noc = $("#f-noc").value.replace(/\D/g, "");
    if (noc.length === 5) $("#f-teer").value = noc[1];
    refreshCheck();
  });
  $("#pdf").onchange = async () => {
    const file = $("#pdf").files && $("#pdf").files[0];
    const msg = $("#pdfMsg");
    if (!file) return;
    msg.textContent = "Reading the PDF…";
    try {
      sourceText = await readPdf(file);
      const local = parseJobBankText(sourceText);
      fillFields(local.fields);
      const server = await api("/api/jobs/parse", { method: "POST", json: { text: sourceText, portals: chosenPortals() } });
      fillFields(server.fields);
      paintCheck(server.check);
      const notes = (server.notes || []).slice();
      if (!$("#f-noc").value) {
        const g = await guessNoc($("#f-title").value).catch(() => null);
        if (g) { $("#f-noc").value = g.c; $("#f-teer").value = g.c[1]; notes.push(`NOC ${g.c} (${g.t}) was matched from the job title. Check it against the Job Bank ad.`); refreshCheck(); }
        else notes.push("The PDF has no NOC code and the title didn't match one. Enter the 5-digit NOC from your LMIA or Job Bank ad.");
      }
      msg.textContent = notes.length ? notes.join(" ") : "Fields filled from the PDF. Check every line before you pay.";
    } catch (e) {
      msg.textContent = e.message || "We couldn't read that PDF. Type the fields in.";
    }
  };
  $("#serverCheck").onclick = async () => {
    try {
      const j = await api("/api/jobs/check", { method: "POST", json: { fields: readFields(), portals: chosenPortals(), source_text: sourceText } });
      paintCheck(j.check);
      $("#adMsg").textContent = j.check.canPublish ? "The server check found no missing items." : "The server check still has missing items.";
    } catch (e) { $("#adMsg").textContent = e.message; }
  };
  $("#ad").onsubmit = (e) => { e.preventDefault(); publish(); };
  $("#plan").innerHTML = planHtml();
  const subOne = $("#subOne");
  if (subOne) subOne.onclick = () => subscribe(MODE === "network" ? "portal" : "portal", MODE === "network" ? $("#subPortal").value : SLUG);
  const subAll = $("#subAll");
  if (subAll) subAll.onclick = () => subscribe("network", "");
  refreshCheck();
  loadMine().catch((e) => { $("#mine").innerHTML = `<p>${esc(e.message)}</p>`; });
  resumesPanel();
}

async function startEdit(group) {
  const j = await api("/api/jobs/ad?group=" + encodeURIComponent(group));
  fillAdFields(j.fields);
  if (j.stream && $("#f-stream")) $("#f-stream").value = j.stream;
  if ($("#f-length")) { $("#f-length").value = String(AD_LENGTHS.some(([d]) => d === j.duration_days) ? j.duration_days : DEFAULT_AD_DAYS); $("#f-length").disabled = j.portals.some((p) => p.status === "active" || p.status === "expired"); }
  groupId = j.group_id;
  const live = j.portals.some((p) => p.status === "active" || p.status === "expired");
  editing = { group: j.group_id, live };
  const names = j.portals.map((p) => PORTALS[p.slug] ? PORTALS[p.slug].name : p.slug).join(", ");
  let bar = $("#editBar");
  if (!bar) { bar = document.createElement("p"); bar.id = "editBar"; bar.style.cssText = "grid-column:1/-1;margin:0 0 6px;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,currentColor 8%,transparent)"; $("#ad").prepend(bar); }
  bar.innerHTML = `<b>Editing your ad.</b> ${live ? "Saving updates it right away on" : "Changes apply to"} ${esc(names)}. ${live ? "No new charge, and the posting dates stay the same." : ""} <button type="button" class="ghost" id="editCancel">Stop editing</button>`;
  $("#editCancel").onclick = stopEdit;
  const btn = $("#ad").querySelector('button[type="submit"]');
  if (btn) { btn.dataset.label = btn.dataset.label || btn.textContent; if (live) btn.textContent = "Save changes"; }
  refreshCheck && refreshCheck();
  $("#ad").scrollIntoView({ behavior: "smooth" });
}
async function saveEdit(msg) {
  const local = checkJob(readFields(), { portals: PORTAL_ORDER, source_text: sourceText });
  paintCheck(local);
  if (!local.canPublish) { msg.textContent = "Fill in every missing item before saving."; return; }
  msg.textContent = "Saving…";
  try {
    const saved = await api("/api/jobs/save", { method: "POST", json: { edit: true, group_id: editing.group, fields: readFields(), source_text: sourceText, acknowledgeWarnings: !!($("#ack") && $("#ack").checked) } });
    paintCheck(saved.check);
    stopEdit();
    msg.textContent = "Changes saved. The ad is updated on every board it's on.";
    await loadMine();
  } catch (e) { if (e.check) paintCheck(e.check); msg.textContent = e.message; }
}
function stopEdit() {
  editing = null; groupId = "";
  const bar = $("#editBar"); if (bar) bar.remove();
  const btn = $("#ad").querySelector('button[type="submit"]');
  if (btn && btn.dataset.label) btn.textContent = btn.dataset.label;
  $("#ad").reset();
  if ($("#f-length")) $("#f-length").disabled = false;
}

async function publish() {
  const msg = $("#adMsg");
  try { cleanExtras(readFields().extras); }
  catch (e) { $("#extraPanel").open = true; msg.textContent = e.message; return; }
  if (ON_BOARD) {
    const { boardAdIssue } = await import("./board-listings.js?v=2");
    const issue = boardAdIssue(readFields());
    if (issue) { msg.textContent = issue; return; }
  }
  if (editing && editing.live) return saveEdit(msg);
  msg.textContent = "Saving…";
  const local = checkJob(readFields(), { portals: chosenPortals(), source_text: sourceText });
  paintCheck(local);
  if (!local.canPublish) { msg.textContent = "Fill in every missing item before payment."; return; }
  if (local.warning && !$("#ack").checked) { msg.textContent = "Tick the box once you have read the warnings."; return; }
  try {
    const saved = await api("/api/jobs/save", { method: "POST", json: { edit: !!editing, group_id: groupId, portals: chosenPortals(), fields: readFields(), source_text: sourceText, acknowledgeWarnings: $("#ack").checked, return_path: RETURN_PATH } });
    groupId = saved.group_id;
    paintCheck(saved.check);
    if (saved.notice) msg.textContent = saved.notice;
    if (!saved.check.canPublish) { msg.textContent = "The server still needs the missing items."; return; }
    const pay = await api("/api/jobs/checkout", { method: "POST", json: { group_id: groupId, acknowledgeWarnings: $("#ack").checked, return_path: RETURN_PATH, promo_code: promoCode() } });
    if (pay.url) { location.href = pay.url; return; }
    if (pay.via === "partner") {
      msg.textContent = "Published. It's live on the boards you chose, billed to your firm.";
      try { firm = (await api("/api/jobs/employer/me")).partner || firm; } catch { /* keep the old figures */ }
      refreshCheck();
      const g = groupId;
      await loadMine();
      await showPublished(g, "Published and billed to your firm.");
      return;
    }
    msg.textContent = pay.free ? "Published with the promotional offer. No card charge." : (pay.published ? "Published. It is live on the boards included in your plan." : "Saved.");
    const published = groupId;
    await loadMine();
    if (pay.published || pay.free) await showPublished(published, pay.free ? "Published with your promotional code. No card charge." : "Published under your yearly plan.");
  } catch (e) {
    if (e.check) paintCheck(e.check);
    msg.textContent = e.message;
  }
}

async function subscribe(scope, portal) {
  try {
    const j = await api("/api/jobs/subscribe", { method: "POST", json: { scope, portal, return_path: RETURN_PATH, promo_code: promoCode() } });
    if (j.url) location.href = j.url;
  } catch (e) { $("#adMsg").textContent = e.message; }
}

function jobHref(id) {
  return HOME.replace(/\/$/, "") + "/jobs/" + id;
}

let searchVersion = 0;
async function search(ev, offset = 0) {
  const version = ++searchVersion;
  if (ev) ev.preventDefault();
  const box = $("#results");
  const count = $("#count");
  if (!box) return;
  const q = new URLSearchParams(new FormData($("#find")));
  q.set("portal", SLUG);
  if (ON_BOARD) q.set("offset", String(offset));
  try {
    const j = await api("/api/jobs/list?" + q.toString());
    if (version !== searchVersion) return;
    if (ON_BOARD) {
      const { listingCard } = await import("./board-listings.js?v=2");
      if (version !== searchVersion) return;
      const end = offset + j.jobs.length;
      count.textContent = j.total ? (offset + 1) + "–" + end + " of " + j.total + (j.total === 1 ? " job" : " jobs") : "No matching jobs";
      box.innerHTML = j.jobs.map(listingCard).join("") || "<p>Try a nearby city or clear your filters to see all openings.</p>";
      for (const [label, next] of [["Previous jobs", offset - 20], ["Next jobs", offset + 20]]) {
        if (next < 0 || next >= j.total || next > 2000) continue;
        const button = document.createElement("button");
        button.className = "btn";
        button.textContent = label;
        button.onclick = () => search(null, next);
        box.append(button);
      }
      if (ev || offset) count.scrollIntoView({block:"center"});
      return;
    }
    if (count) count.textContent = j.total === 1 ? "1 live job" : j.total + " live jobs";
    box.innerHTML = j.jobs.length ? j.jobs.map((job) => `<a class="jobcard" href="${esc(jobHref(job.id))}"><b>${esc(job.title)}</b>
      <div class="meta">${esc(job.company_name)} · ${esc([job.city, job.province].filter(Boolean).join(", "))} · ${esc(job.wage_amount ? "$" + job.wage_amount + "/" + job.wage_unit : "")} · NOC ${esc(job.noc || "—")}</div></a>`).join("")
      : `<p>No live jobs match. Ads appear here after an employer publishes one.</p>`;
  } catch (e) {
    if (version !== searchVersion) return;
    if (ON_BOARD && box.querySelector(".listing")) {
      count.textContent = "Could not refresh. Showing previous results.";
      return;
    }
    box.innerHTML = `<p>${esc(e.message)}</p>`;
  }
}

// Sign in asks only for email and password. Create account adds name and phone.
let seekerMode = "in";
function openSeeker(mode) {
  const d = $("#seekerDlg");
  if (!d) return;
  seekerMode = mode === "up" ? "up" : "in";
  const up = seekerMode === "up";
  if (!d.open) d.showModal();
  d.querySelector("[data-mode]").textContent = up ? "Create a job seeker account" : "Job seeker sign in";
  d.querySelectorAll("[data-up]").forEach((el) => { el.hidden = !up; });
  if ($("#s-up")) $("#s-up").hidden = true; // older page copies: the switch link below replaces this button
  $("#s-go").textContent = up ? "Create account" : "Sign in";
  $("#s-pass").autocomplete = up ? "new-password" : "current-password";
  if ($("#s-forgot")) $("#s-forgot").hidden = up;
  $("#s-msg").textContent = "";
  const pending = location.hash.startsWith("#apply=") ? location.hash.slice(7) : "";
  const sw = $("#s-switch");
  if (sw) {
    sw.innerHTML = (up ? `Already have an account? <a href="#" data-sw="in">Sign in</a>` : `New here? <a href="#" data-sw="up">Create an account</a>`)
      + (pending ? ` · or <a href="#" data-sw="quick">quick apply without an account</a>` : "");
    sw.querySelectorAll("[data-sw]").forEach((a) => a.onclick = (e) => {
      e.preventDefault();
      if (a.dataset.sw === "quick") { d.close(); openQuick(pending); } else openSeeker(a.dataset.sw);
    });
  }
  (up ? $("#s-name") : $("#s-email")).focus();
}

async function seekerAuth(create) {
  const msg = $("#s-msg");
  msg.textContent = "Working…";
  try {
    const j = await api(create ? "/api/jobs/seeker/signup" : "/api/jobs/seeker/login", { method: "POST", json: { portal: SLUG, name: create ? $("#s-name").value : "", phone: create && $("#s-phone") ? $("#s-phone").value : "", email: $("#s-email").value, password: $("#s-pass").value } });
    seeker = j.seeker;
    syncResumeButton();
    syncChat();
    prefillContact();
    msg.textContent = "Signed in.";
    $("#seekerDlg").close();
    const id = location.hash.startsWith("#apply=") ? location.hash.slice(7) : "";
    if (id) openApply(id);
  } catch (e) { msg.textContent = e.message; }
}

// Quick apply: no account, just a CV and an email (POST /api/jobs/quick-apply)
function openQuick(id) {
  const d = $("#quickDlg");
  if (!d) { openApply(id); return; }
  if (seeker) { openApply(id); return; } // signed in already: the normal form has their details
  $("#quickJob").value = id;
  $("#q-consent").textContent = CONSENT_TEXT;
  $("#q-box").checked = false;
  $("#q-msg").textContent = "";
  const title = [...document.querySelectorAll(`a[href$="${CSS.escape(id)}"] b, a[href*="${CSS.escape(id)}"] b`)].map((b) => b.textContent)[0];
  $("#q-job").textContent = title ? "Applying for: " + title : "";
  try { const e = localStorage.getItem("wp_quick_email"); if (e && !$("#q-email").value) $("#q-email").value = e; } catch {}
  if (!d.open) d.showModal();
}
async function sendQuick(ev) {
  ev.preventDefault();
  const msg = $("#q-msg"), file = $("#q-file").files[0], email = $("#q-email").value.trim();
  if (!file) { msg.textContent = "Attach your CV."; return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = "Enter your email so the employer can reply."; return; }
  if (!$("#q-box").checked) { msg.textContent = "Tick the consent box. It can't be pre-selected."; return; }
  const fd = new FormData();
  fd.set("portal", SLUG); fd.set("job_id", $("#quickJob").value); fd.set("consent", "yes");
  fd.set("email", email); fd.set("name", $("#q-name").value); fd.set("phone", $("#q-phone").value); fd.set("website", $("#q-web").value);
  fd.set("resume", file);
  const btn = ev.target.querySelector('button[type="submit"]'); btn.disabled = true; msg.textContent = "Sending…";
  try {
    const r = await fetch("/api/jobs/quick-apply", { method: "POST", body: fd, credentials: "include" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(j.error || "Couldn't send. Please try again.");
    try { localStorage.setItem("wp_quick_email", email); window.wpaEvent && wpaEvent("Quick apply sent"); } catch {}
    ev.target.reset();
    msg.innerHTML = `<b>Application sent.</b> The employer has your CV. A receipt is on its way to ${esc(email)}.`;
    if (location.hash.startsWith("#quick=")) history.replaceState(null, "", location.pathname + location.search);
  } catch (e) { msg.textContent = e.message; }
  btn.disabled = false;
}

function openApply(id) {
  if (!seeker) { location.hash = "apply=" + id; openSeeker("in"); return; }
  const d = $("#applyDlg");
  $("#applyJob").value = id;
  $("#consentText").textContent = CONSENT_TEXT;
  $("#c-box").checked = false;
  d.showModal();
}

async function sendApplication(ev) {
  ev.preventDefault();
  const msg = $("#a-msg");
  if (!$("#c-box").checked) { msg.textContent = "Tick the consent box. It can't be pre-selected."; return; }
  const file = $("#a-file").files[0];
  if (!file) { msg.textContent = "Attach your resume."; return; }
  const fd = new FormData();
  fd.set("portal", SLUG);
  fd.set("job_id", $("#applyJob").value);
  fd.set("consent", "yes");
  fd.set("note", $("#a-note").value);
  fd.set("phone", $("#a-phone").value);
  fd.set("resume", file);
  msg.textContent = "Sending…";
  const res = await fetch("/api/jobs/apply", { method: "POST", body: fd, headers: SLUG ? { "x-portal": SLUG } : {} });
  const j = await res.json().catch(() => ({}));
  msg.textContent = j.ok ? "Application sent. The employer can download your resume." : (j.error || "Couldn't send.");
}

function syncChat() {
  if (MODE !== "portal" || !window.wpChat || !PORTALS[SLUG]) return;
  const person = seeker || {};
  window.wpChat.setContext({
    label: PORTALS[SLUG].name,
    brand: PORTALS[SLUG].name,
    source: SLUG,
    theme: "red",
    name: person.name || "",
    email: person.email || "",
    phone: person.phone || "",
  });
}
function prefillContact() {
  if (!seeker) return;
  const name = $("#c-name"), email = $("#c-email"), phone = $("#c-phone");
  if (name && !name.value) name.value = seeker.name || "";
  if (email && !email.value) email.value = seeker.email || "";
  if (phone && !phone.value && seeker.phone) phone.value = seeker.phone;
}
function wireContact() {
  const form = $("#contactForm");
  if (!form || form.dataset.wired) return;
  form.dataset.wired = "1";
  form.onsubmit = async (e) => {
    e.preventDefault();
    const msg = $("#contactMsg");
    if (msg) msg.textContent = "Sending…";
    try {
      await api("/api/jobs/contact", { method: "POST", json: {
        portal: SLUG,
        name: $("#c-name").value,
        email: $("#c-email").value,
        phone: $("#c-phone").value,
        subject: $("#c-subject").value,
        message: $("#c-message").value,
        page: location.href,
        website: (form.querySelector("[name=website]") || {}).value || "",
      }});
      if (msg) msg.textContent = "Sent. We'll reply by email.";
      form.reset();
      prefillContact();
    } catch (err) { if (msg) msg.textContent = err.message; }
  };
}

let promoTimer = 0;
function schedulePromo() { clearTimeout(promoTimer); promoTimer = setTimeout(runPromoPreview, 200); }
async function runPromoPreview() {
  const box = $("#promoPreview");
  if (!box) return;
  const portals = chosenPortals();
  const plan = planIdFor(portals);
  try {
    const j = await api("/api/jobs/promo", { method: "POST", json: { plan_id: plan, code: promoCode() } });
    if (!j.discount_cents) box.textContent = money(j.list_cents) + " before tax";
    else box.textContent = money(j.list_cents) + " − " + money(j.discount_cents) + " = " + money(j.final_cents) + (j.free ? " · no card charge" : "") + (j.promo && j.promo.label ? " · " + j.promo.label : "");
  } catch (e) { box.textContent = e.message; }
}
function paintStaticPrices() {
  document.querySelectorAll("[data-live]").forEach((el) => {
    const cents = priceOf(el.getAttribute("data-live"));
    if (cents == null) { el.textContent = "Unavailable"; return; }
    el.textContent = money(cents);
  });
  const host = document.querySelector(".prices");
  if (!host) return;
  let banner = document.getElementById("sitePromo");
  const autos = ((pricing && pricing.promos) || []).filter((p) => p.auto);
  if (!banner && autos.length) {
    banner = document.createElement("div");
    banner.id = "sitePromo";
    banner.className = "promo";
    host.insertAdjacentElement("afterend", banner);
  }
  if (banner) {
    banner.hidden = !autos.length;
    banner.innerHTML = autos.map((p) => `<b>${esc(p.label || p.code || "Offer")}</b> — ${esc(p.description || (p.kind === "percent" ? p.amount + "% off" : money(p.amount) + " off"))}`).join("<br>");
  }
}
async function loadPricing() {
  try { pricing = await api("/api/jobs/pricing"); } catch { pricing = null; }
  paintStaticPrices();
}

/* ---- forgot password: email a one-use link that comes back here as #reset=TOKEN&k=emp|seek ---- */
async function forgot(kind, email, msg) {
  email = String(email || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = "Type your email above first, then tap Forgot password."; return; }
  msg.textContent = "Sending…";
  try {
    await api(kind === "emp" ? "/api/jobs/employer/forgot" : "/api/jobs/seeker/forgot", { method: "POST", json: { email, portal: SLUG, return_path: location.pathname } });
    msg.textContent = `If ${email} has an account, a reset link is on its way. Check your inbox and spam folder. The link works for 1 hour.`;
  } catch (e) { msg.textContent = e.message; }
}
function resetFromLink() {
  const m = location.hash.match(/^#reset=([A-Za-z0-9_-]+)&k=(emp|seek)$/);
  if (!m) return false;
  const [, token, kind] = m;
  const d = document.createElement("dialog");
  d.innerHTML = `<form class="auth" method="dialog"><h3>Set a new password</h3>
    <p class="meta">${kind === "emp" ? "For your poster account. It works on workerpool.ca and all 4 job boards." : "For your job seeker account on this board."}</p>
    <label>New password <span class="meta">at least 8 characters</span><input type="password" id="r-pass" autocomplete="new-password" minlength="8" required></label>
    <div class="row"><button class="btn" type="submit" id="r-go">Save and sign in</button><button class="ghost" type="button" id="r-close">Close</button></div>
    <p class="msg" id="r-msg"></p></form>`;
  document.body.appendChild(d);
  const close = () => { d.close(); history.replaceState(null, "", location.pathname + location.search); };
  d.querySelector("#r-close").onclick = close;
  d.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const msg = d.querySelector("#r-msg");
    msg.textContent = "Saving…";
    try {
      const j = await api(kind === "emp" ? "/api/jobs/employer/reset" : "/api/jobs/seeker/reset", { method: "POST", json: { token, password: d.querySelector("#r-pass").value } });
      if (j.employer) { employer = j.employer; try { subs = (await api("/api/jobs/employer/me")).subs || []; } catch { /* ok */ } wireDesk(); }
      if (j.seeker) { seeker = j.seeker; syncChat(); prefillContact(); }
      msg.textContent = "Password saved. You're signed in.";
      setTimeout(close, 1200);
    } catch (err) { msg.textContent = err.message; }
  };
  d.showModal();
  return true;
}

async function boot() {
  themeInit();
  await loadPricing();
  const paid = new URLSearchParams(location.search).get("paid");
  if (MODE === "portal") {
    $("#find") && $("#find").addEventListener("submit", search);
    if (ON_BOARD) $("#find")?.addEventListener("reset", () => setTimeout(() => search(), 0));
    search();
    $("#seekerIn") && ($("#seekerIn").onclick = () => openSeeker("in"));
    $("#seekerUp") && ($("#seekerUp").onclick = () => openSeeker("up"));
    $("#s-go") && ($("#s-go").onclick = (e) => { e.preventDefault(); seekerAuth(seekerMode === "up"); });
    $("#s-up") && ($("#s-up").onclick = () => openSeeker("up"));
    if ($("#s-go") && !$("#s-forgot")) {
      const f = document.createElement("button"); f.type = "button"; f.className = "ghost"; f.id = "s-forgot"; f.textContent = "Forgot password?";
      $("#s-go").after(f); f.onclick = () => forgot("seek", $("#s-email").value, $("#s-msg"));
    }
    $("#applyForm") && ($("#applyForm").onsubmit = sendApplication);
    $("#quickForm") && ($("#quickForm").onsubmit = sendQuick);
    $("#q-signin") && ($("#q-signin").onclick = (e) => { e.preventDefault(); const id = $("#quickJob").value; $("#quickDlg").close(); location.hash = "apply=" + id; openSeeker("in"); });
    try { const me = await api("/api/jobs/seeker/me?portal=" + SLUG); seeker = me.seeker; } catch { /* stay signed out */ }
    syncResumeButton();
    syncChat();
    prefillContact();
    wireContact();
    if (location.hash.startsWith("#quick=")) openQuick(location.hash.slice(7));
    else if (location.hash.startsWith("#apply=")) {
      const id = location.hash.slice(7);
      if (seeker) openApply(id);
      else openSeeker("in");
    }
  }
  try {
    const me = await api("/api/jobs/employer/me");
    employer = me.employer;
    subs = me.subs || [];
    firm = me.partner || null;
    if (firm && MODE === "network") firmLayout();
  } catch { /* database may be unavailable in a static preview */ }
  if (paid && employer) {
    try {
      const j = await api("/api/jobs/paid?session_id=" + encodeURIComponent(paid));
      const note = $("#paidNote");
      if (note) note.hidden = false, note.textContent = j.kind === "sub" ? "Yearly plan is active." : "Payment received. The ad is live for the length you chose.";
      if (j.kind !== "sub" && j.group_id) await showPublished(j.group_id, "Payment received.");
    } catch (e) {
      const note = $("#paidNote");
      if (note) note.hidden = false, note.textContent = e.message;
    }
  }
  const post = $("#openPost");
  if (post) post.onclick = () => { wireDesk(); $("#desk").scrollIntoView({ behavior: "smooth" }); };
  if (MODE === "network" || location.hash === "#post") wireDesk();
  if (MODE === "network" && !firm && ["#signin","#signup","#desk"].includes(location.hash)) $("#desk").scrollIntoView();
  resetFromLink();
}

// Opened from the partner portal: a way back, and no card prices (the firm's own billing applies).
function firmLayout() {
  document.querySelectorAll(".hero, main > .grid").forEach((n) => n.hidden = true);
  const bar = document.createElement("div");
  bar.className = "wrap";
  bar.innerHTML = `<p class="warnbox" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between">
    <span><b>${esc(firm.firm)}</b> · Job ads on all 4 job boards. ${esc(firmPays())}</span>
    <a class="ghost" href="/partners/">← Back to the Integrated File Management System</a></p>`;
  document.querySelector("main").before(bar);
}

boot();


/* ---------------- Resume database (functions/_resumes.js) ---------------- */
const YEARS_OPTS = ["Less than 1 year", "1 to 2 years", "3 to 5 years", "6 to 10 years", "More than 10 years"];
const AVAIL_OPTS = ["Now", "Within 2 weeks", "Within a month", "Later"];
const TYPE_OPTS = ["Full-time", "Part-time", "Permanent", "Temporary", "Seasonal"];
// Layout for the resume form and the resume search (the board stylesheets don't cover these).
(() => {
  const st = document.createElement("style");
  st.textContent = `#resumesBox form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}
#resumesBox form input,#resumesBox form select,#resumeDlg select{font:inherit;padding:10px 12px;border-radius:10px;border:1px solid var(--line,#c9d3d1);background:var(--surface,#fff);color:inherit;min-width:0;max-width:100%}
#resumesBox form input{flex:1 1 200px}
#resumesBox .rcard{display:flex;flex-direction:column;gap:4px;align-items:flex-start;text-align:left}
#resumesBox .rcard>span,#resumesBox .rcard>strong{display:block}
#resumesBox .rcard button{margin-top:6px}
#resumesBox .rcard>div{width:100%;border-top:1px solid var(--line,#d5dedb);margin-top:8px;padding-top:8px}
#resumeDlg .two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#resumeDlg .two label{display:flex;flex-direction:column;gap:4px}
#resumeDlg .two select{width:100%}
#resumeDlg fieldset{border:1px solid var(--line,#d5dedb);border-radius:12px;padding:8px 12px;display:flex;flex-wrap:wrap;gap:6px 16px}
#resumeDlg fieldset label{display:inline-flex;flex-direction:row;align-items:center;gap:6px;font-weight:500;margin:0;white-space:nowrap;width:auto}
#resumeDlg fieldset input,#resumeDlg .consent input{width:auto;min-width:0;flex:none;margin:0}
#resumeDlg .consent{display:flex;flex-direction:row;gap:10px;align-items:flex-start;margin:8px 0}
#resumeDlg .consent label{display:block;font-weight:400;font-size:.92rem;line-height:1.45}
#resumeDlg .consent input{margin-top:4px}`;
  document.head.appendChild(st);
})();
const opts = (list, sel, blank) => (blank ? `<option value="">${blank}</option>` : "") + list.map((v) => `<option${v === sel ? " selected" : ""}>${esc(v)}</option>`).join("");

// Job seekers: a "My resume" button once signed in, opening the profile form.
function syncResumeButton() {
  if (MODE === "network" || !SLUG) return;
  let b = $("#myResume");
  if (!b && $("#seekerIn")) { b = document.createElement("button"); b.type = "button"; b.className = "ghost"; b.id = "myResume"; b.textContent = "My resume"; $("#seekerIn").after(b); b.onclick = openResumeForm; }
  if (b) b.hidden = !seeker;
}
async function openResumeForm() {
  let d = $("#resumeDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "resumeDlg";
    document.body.appendChild(d);
  }
  d.innerHTML = `<form class="auth" id="resumeForm"><h3>My resume profile</h3><p class="meta">Loading…</p></form>`;
  d.showModal();
  let j;
  try { j = await api(`/api/jobs/seeker/profile?portal=${encodeURIComponent(SLUG)}`); }
  catch (e) { d.querySelector("p").textContent = e.message; return; }
  const p = j.profile || {};
  const types = String(p.work_types || "").split(", ");
  d.innerHTML = `<form class="auth" id="resumeForm" style="max-width:560px">
    <h3>My resume profile</h3>
    <p class="meta">Employers on ${esc(PORTALS[SLUG].name)} can find you and contact you about jobs, once you choose to show your profile. ${j.views ? `<b>${j.views} employer${j.views === 1 ? " has" : "s have"} viewed your profile.</b>` : ""}</p>
    <label>Headline<input name="headline" maxlength="120" required value="${esc(p.headline || "")}" placeholder="e.g. Line cook with 3 years in busy kitchens"></label>
    <label>Work you want<input name="desired" maxlength="160" required value="${esc(p.desired || "")}" placeholder="e.g. Cook, kitchen helper, food counter attendant"></label>
    <div class="two"><label>City<input name="city" maxlength="80" value="${esc(p.city || "")}"></label><label>Province<select name="province">${provOptions(p.province || "")}</select></label></div>
    <div class="two"><label>Experience<select name="years">${opts(YEARS_OPTS, p.years, "Choose…")}</select></label><label>Available<select name="availability">${opts(AVAIL_OPTS, p.availability, "Choose…")}</select></label></div>
    <fieldset><legend>Job types</legend>${TYPE_OPTS.map((t) => `<label><input type="checkbox" name="work_types" value="${t}"${types.includes(t) ? " checked" : ""}> ${t}</label>`).join("")}</fieldset>
    <label>Skills <span class="meta">comma separated</span><input name="skills" maxlength="400" value="${esc(p.skills || "")}" placeholder="e.g. Food safe certified, grill, prep, inventory"></label>
    <label>About you <span class="meta">optional</span><textarea name="summary" rows="4" maxlength="1500">${esc(p.summary || "")}</textarea></label>
    <label>Resume, PDF, DOC or DOCX, up to 5 MB ${p.resume_name ? `<span class="meta">now: ${esc(p.resume_name)}</span>` : ""}<input name="resume" type="file" accept=".pdf,.doc,.docx,application/pdf"></label>
    <div class="consent"><input type="checkbox" id="rVisible" name="visible" value="yes"${p.visible ? " checked" : ""}><label for="rVisible">${esc(j.consent)}</label></div>
    <div class="row"><button class="btn" type="submit">Save</button>${j.profile ? '<button class="ghost" type="button" id="resumeDelete">Delete profile</button>' : ""}<button class="ghost" type="button" id="resumeClose">Close</button></div>
    <p class="msg" id="resumeMsg" role="status">${j.profile ? (p.visible ? "Your profile is visible to employers on this board." : "Your profile is hidden. Tick the box above to show it to employers.") : ""}</p>
  </form>`;
  $("#resumeClose").onclick = () => d.close();
  if ($("#resumeDelete")) $("#resumeDelete").onclick = async () => {
    if (!confirm("Delete your resume profile and file? Employers won't see it any more.")) return;
    try { await api(`/api/jobs/seeker/profile/delete?portal=${encodeURIComponent(SLUG)}`, { method: "POST" }); d.close(); } catch (e) { $("#resumeMsg").textContent = e.message; }
  };
  $("#resumeForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    if (fd.get("visible") === "yes") fd.set("consent", "yes");
    const file = fd.get("resume"); if (file && !file.size) fd.delete("resume");
    $("#resumeMsg").textContent = "Saving…";
    try {
      const r = await api(`/api/jobs/seeker/profile?portal=${encodeURIComponent(SLUG)}`, { method: "POST", body: fd });
      $("#resumeMsg").textContent = r.profile.visible ? "Saved. Employers on this board can now find your profile." : "Saved. Your profile is hidden from employers.";
    } catch (e) { $("#resumeMsg").textContent = e.message; }
  };
}

// Posters: search the resume database on a board.
let resumeBoard = "";
function resumesPanel() {
  const box = $("#resumesBox");
  if (!box || !employer) return;
  resumeBoard = MODE === "network" ? (resumeBoard || PORTAL_ORDER[0]) : SLUG;
  box.innerHTML = `<h3>Browse resumes</h3>
    <p class="meta">Job seekers who chose to show their profile to employers. Contact details and resume files are shown when you have a live ad or a yearly plan on that board.</p>
    <form id="resumeSearch" role="search">
      ${MODE === "network" ? `<select id="rBoard" aria-label="Board">${PORTAL_ORDER.map((s) => `<option value="${s}"${s === resumeBoard ? " selected" : ""}>${esc(PORTALS[s].name)}</option>`).join("")}</select>` : ""}
      <input id="rQ" type="search" placeholder="Job, skill or city" aria-label="Search resumes">
      <select id="rProv" aria-label="Province">${provOptions("")}</select>
      <select id="rType" aria-label="Job type">${opts(TYPE_OPTS, "", "Any job type")}</select>
      <button class="btn" type="submit">Search</button>
    </form>
    <div id="resumeResults"></div>`;
  $("#resumeSearch").onsubmit = (ev) => { ev.preventDefault(); searchResumes(); };
  if ($("#rBoard")) $("#rBoard").onchange = () => { resumeBoard = $("#rBoard").value; searchResumes(); };
  searchResumes();
}
async function searchResumes() {
  const out = $("#resumeResults");
  if (!out) return;
  out.innerHTML = `<p class="meta">Searching…</p>`;
  const q = new URLSearchParams({ board: resumeBoard, q: $("#rQ").value.trim(), province: $("#rProv").value, type: $("#rType").value });
  try {
    const j = await api("/api/jobs/resumes?" + q);
    out.innerHTML = (j.access ? "" : `<p class="warnbox">You can see summaries. Post an ad on ${esc(PORTALS[j.board].name)} (or get a yearly plan) to see contact details and download resumes.</p>`) +
      (j.profiles.length ? `<p class="meta">${j.total} profile${j.total === 1 ? "" : "s"}</p><div class="cards">${j.profiles.map((p) => `<article class="jobcard rcard">
        <strong>${esc(p.headline)}</strong><span>${esc(p.short_name)} · ${esc([p.city, p.province].filter(Boolean).join(", "))}</span>
        <span class="meta">Wants: ${esc(p.desired)}${p.years ? " · " + esc(p.years) : ""}${p.availability ? " · available " + esc(p.availability.toLowerCase()) : ""}</span>
        ${p.skills ? `<span class="meta">Skills: ${esc(p.skills)}</span>` : ""}
        <button type="button" class="ghost" data-profile="${esc(p.id)}">View profile</button><div hidden id="prof-${esc(p.id)}"></div></article>`).join("")}</div>`
        : `<p>No profiles match yet. Job seekers are adding them as they join ${esc(PORTALS[j.board].name)}.</p>`);
    out.querySelectorAll("[data-profile]").forEach((b) => b.onclick = () => viewProfile(b.dataset.profile));
  } catch (e) { out.innerHTML = `<p>${esc(e.message)}</p>`; }
}
async function viewProfile(id) {
  const box = document.getElementById("prof-" + id);
  if (!box) return;
  box.hidden = false; box.innerHTML = `<p class="meta">Loading…</p>`;
  try {
    const j = await api(`/api/jobs/resumes/view?board=${encodeURIComponent(resumeBoard)}&id=${encodeURIComponent(id)}`);
    const p = j.profile;
    box.innerHTML = `${p.summary ? `<p>${esc(p.summary)}</p>` : ""}${p.work_types ? `<p class="meta">Job types: ${esc(p.work_types)}</p>` : ""}
      ${j.access ? `<p><b>${esc(p.name)}</b> · <a href="mailto:${esc(p.email)}">${esc(p.email)}</a>${p.phone ? " · " + esc(p.phone) : ""}</p>
        ${p.resume ? `<p><a class="btn" href="/api/jobs/resumes/file?board=${encodeURIComponent(resumeBoard)}&id=${encodeURIComponent(id)}">Download resume</a></p>` : ""}`
        : `<p class="meta">${esc(j.locked)}</p>`}`;
  } catch (e) { box.innerHTML = `<p>${esc(e.message)}</p>`; }
}


/* ---------------- "Your ad is live" pop-up, right after publishing (card payment, promo code or yearly plan) ---------------- */
const BOARD_INK = { youth: "#4932a5", newcomer: "#00675e", aboriginal: "#8b391a", jobsforall: "#154c93" };
async function showPublished(group, how) {
  if (!group) return;
  let j;
  try { j = await api("/api/jobs/mine"); } catch { return; }
  const ads = (j.jobs || []).filter((x) => x.group_id === group && x.status === "active")
    .sort((a, b) => PORTAL_ORDER.indexOf(a.portal_slug) - PORTAL_ORDER.indexOf(b.portal_slug));
  if (!ads.length) return;
  const first = ads[0];
  const order = (j.orders || []).find((o) => o.group_id === group);
  const until = (first.expires_at || "").slice(0, 10);
  const untilText = until ? new Date(until + "T12:00:00Z").toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" }) : "";
  const boardName = (a) => (PORTALS[a.portal_slug] ? PORTALS[a.portal_slug].name : a.portal_slug);
  const headline = ads.length === 4 ? "Your ad is live on all 4 job boards" : ads.length === 1 ? `Your ad is live on ${boardName(ads[0])}` : `Your ad is live on ${ads.length} job boards`;
  if (!document.getElementById("pubStyle")) {
    const st = document.createElement("style"); st.id = "pubStyle";
    st.textContent = `#pubDlg{border:0;border-radius:22px;padding:0;max-width:min(620px,94vw);width:100%;box-shadow:0 30px 80px rgba(0,0,0,.35);color:inherit;background:var(--surface,#fff)}
#pubDlg::backdrop{background:rgba(10,20,20,.55)}
#pubDlg .pub-top{padding:26px 26px 18px;text-align:center;background:var(--accent-soft,#e6f2f0);border-radius:22px 22px 0 0}
#pubDlg .pub-tick{width:58px;height:58px;border-radius:50%;background:#1f7a4a;color:#fff;display:inline-flex;align-items:center;justify-content:center;margin-bottom:10px}
#pubDlg h2{margin:0 0 6px;font-size:1.45rem;line-height:1.25}
#pubDlg .pub-sub{margin:0;color:var(--muted,#55625f);font-size:.95rem}
#pubDlg .pub-body{padding:18px 22px 22px;display:flex;flex-direction:column;gap:12px}
#pubDlg .pub-ad{margin:0;font-size:.95rem}
#pubDlg .pub-ad b{font-size:1.05rem}
#pubDlg .pub-board{border:1px solid var(--line,#d5dedb);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
#pubDlg .pub-name{display:flex;align-items:center;gap:8px;font-weight:700}
#pubDlg .pub-dot{width:12px;height:12px;border-radius:50%;flex:none}
#pubDlg .pub-url{font-size:.85rem;overflow-wrap:anywhere;color:var(--muted,#55625f)}
#pubDlg .pub-row{display:flex;flex-wrap:wrap;gap:8px}
#pubDlg .pub-row a,#pubDlg .pub-row button{font:inherit;font-size:.9rem;font-weight:600;padding:9px 14px;border-radius:999px;border:1px solid var(--accent,#3f7a72);background:transparent;color:inherit;text-decoration:none;cursor:pointer;min-height:40px}
#pubDlg .pub-row .pri{background:var(--accent,#3f7a72);border-color:var(--accent,#3f7a72);color:var(--accent-fg,#fff)}
#pubDlg .pub-all{border-top:1px solid var(--line,#d5dedb);padding-top:12px}`;
    document.head.appendChild(st);
  }
  let d = document.getElementById("pubDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "pubDlg"; d.setAttribute("aria-labelledby", "pubTitle");
    document.body.appendChild(d);
    d.addEventListener("click", (ev) => { if (ev.target === d) d.close(); });
  }
  const url = (a) => (a.urls && a.urls.primary) || jobHref(a.id);
  const allLinks = ads.map((a) => boardName(a) + ": " + url(a)).join("\n");
  d.innerHTML = `<div class="pub-top"><span class="pub-tick"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg></span>
      <h2 id="pubTitle">${esc(headline)}</h2><p class="pub-sub">${esc(how || "")}${untilText ? ` It runs until ${esc(untilText)}.` : ""}</p></div>
    <div class="pub-body">
      <p class="pub-ad"><b>${esc(first.title || "")}</b><br>${esc([first.company_name, [first.city, first.province].filter(Boolean).join(", ")].filter(Boolean).join(" · "))}</p>
      ${ads.map((a) => `<div class="pub-board"><span class="pub-name"><span class="pub-dot" style="background:${BOARD_INK[a.portal_slug] || "#3f7a72"}"></span>${esc(boardName(a))}</span>
        <span class="pub-url">${esc(url(a))}</span>
        <span class="pub-row"><a class="pri" href="${esc(url(a))}" target="_blank" rel="noopener">View ad</a><a href="/api/jobs/postings.pdf?id=${encodeURIComponent(a.id)}" download>Save as PDF</a><button type="button" data-copy="${esc(url(a))}">Copy link</button></span></div>`).join("")}
      <div class="pub-all pub-row">
        ${ads.length > 1 ? `<a class="pri" href="/api/jobs/postings.pdf?group=${encodeURIComponent(group)}" download>All boards in one PDF</a><button type="button" data-copy="${esc(allLinks)}">Copy all links</button>` : ""}
        ${order ? `<a href="/api/jobs/receipt.pdf?order=${encodeURIComponent(order.id)}" download>Receipt</a>` : ""}
        <a href="/api/jobs/certificate?group=${encodeURIComponent(group)}" target="_blank" rel="noopener">Recruitment record</a>
      </div>
      <div class="pub-row" style="justify-content:flex-end"><button type="button" id="pubClose" class="pri">Done</button></div>
    </div>`;
  d.querySelectorAll("[data-copy]").forEach((b) => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); const t = b.textContent; b.textContent = "Copied"; setTimeout(() => (b.textContent = t), 1500); }
    catch { prompt("Copy this:", b.dataset.copy); }
  });
  d.querySelector("#pubClose").onclick = () => d.close();
  if (!d.open) d.showModal();
}
