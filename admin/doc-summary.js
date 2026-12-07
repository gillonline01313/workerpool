/* Admin → Doc summary. Upload ONE document (passport, employment letter, bank statement, language test, ECA,
   permit, IRCC letter, marriage certificate … as PDF, scanned PDF, Word, Excel, text or a photo), press
   **Summarise document**, and get its key details and essence the way an IRCC officer would read it:
   what it is, who issued it and when, who it is about, every important number and date, what it contains,
   an IRCC requirements check for that kind of document, date checks (expiry, 2-year test validity, 5-year ECA,
   12-month medical, 90-day restoration window, passport MRZ check digits) and points to watch.

   Every line of the summary can be edited in place. Copy for Word (keeps headings and the table), copy plain
   text, download Word (.docx) or PDF, or print. Below it, **Letter from a template** fills a letter from the
   summary (starter templates here; your own templates are saved in this browser only, never client data).

   Confidential by design: the file is opened in this browser tab. Only its text (or page images for a scan)
   goes to /api/tools/doc-summary, which hands it to Cloudflare Workers AI in memory and stores nothing.
   Summaries live only in this tab and are gone when the console is locked or the tab closed. */
(function () {
"use strict";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const TYPE_OPTS = [["", "Auto-detect"], ["passport", "Passport / travel document"], ["employment_letter", "Employment / reference letter"], ["job_offer", "Job offer / contract"], ["pay_stub", "Pay stub"], ["bank_statement", "Bank statement / proof of funds"], ["language_test", "Language test (IELTS, CELPIP, PTE, TEF, TCF)"], ["eca", "ECA (WES, ICAS, IQAS …)"], ["education", "Degree / diploma / transcript"], ["canadian_permit", "Canadian permit / visa / visitor record"], ["ircc_letter", "IRCC letter (refusal, approval, PFL, request …)"], ["lmia", "LMIA decision"], ["marriage_certificate", "Marriage certificate"], ["birth_certificate", "Birth certificate"], ["police_certificate", "Police certificate"], ["medical", "Medical exam"], ["tax_document", "Tax document (T4, NOA, ITR)"], ["invitation_letter", "Invitation letter"], ["national_id", "National ID"], ["property_or_ties", "Property / business / ties"], ["affidavit", "Affidavit / declaration"], ["other", "Other"]];

let ROOT = null, KEY = "", AI = null, BUSY = false, M = null, SESS = [], TICK = 0;
const K = window.WPSumKit;
const { TODAY, isoDay, asDate, fmtD, addY, addMo, addD, days, span, ageAt, parseDate, openFile, fill, list, section } = K || {};

/* ---------------- passport MRZ (ICAO 9303, TD3) ---------------- */
const mrzVal = (c) => (c === "<" ? 0 : /\d/.test(c) ? +c : c.charCodeAt(0) - 55);
const mrzCheck = (s) => String([...s].reduce((t, c, i) => t + mrzVal(c) * [7, 3, 1][i % 3], 0) % 10);
function mrzTd3(lines) {
  const l2 = (lines || []).find((l, i) => i > 0 && l.length === 44) || (lines || []).find((l) => l.length === 44 && /^[A-Z0-9<]{9}\d[A-Z<]{3}\d{6}/.test(l));
  if (!l2) return null;
  const l1 = (lines || []).find((l) => l !== l2 && /^[PV][A-Z<]/.test(l)) || "";
  const f = { num: l2.slice(0, 9), c1: l2[9], nat: l2.slice(10, 13), dob: l2.slice(13, 19), c2: l2[19], sex: l2[20], exp: l2.slice(21, 27), c3: l2[27], pers: l2.slice(28, 42), c4: l2[42], c5: l2[43] };
  const ok = { number: mrzCheck(f.num) === f.c1, birth: mrzCheck(f.dob) === f.c2, expiry: mrzCheck(f.exp) === f.c3,
    composite: mrzCheck(l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43)) === f.c5 };
  const d6 = (s, future) => { if (!/^\d{6}$/.test(s)) return null; let y = +s.slice(0, 2); const nowY = TODAY().getUTCFullYear() % 100; y = future ? 2000 + y : y > nowY ? 1900 + y : 2000 + y; return `${y}-${s.slice(2, 4)}-${s.slice(4, 6)}`; };
  const nm = l1.slice(5).split("<<");
  return { number: f.num.replace(/</g, ""), nationality: f.nat.replace(/</g, ""), dob: d6(f.dob, false), expiry: d6(f.exp, true), sex: f.sex.replace("<", ""),
    surname: (nm[0] || "").replace(/</g, " ").trim(), given: (nm[1] || "").replace(/</g, " ").trim(), ok };
}

/* ---------------- AI result → editable summary ---------------- */
const yn = (v) => (v === true ? "Yes" : v === false ? "No" : null);
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function findDetail(r, re) { const k = (r.key_details || []).concat(r.reference_numbers || []).find((x) => re.test(x.label)); return k ? k.value : null; }

function dateChecks(r) {
  const T = TODAY(), out = [], t = r.doc_type;
  const exp = asDate(r.expiry_date), iss = asDate(r.issue_date);
  const left = (d) => days(T, d);
  if (r.person.date_of_birth) { const a = ageAt(r.person.date_of_birth, T); if (a != null && a >= 0 && a < 120) out.push(`Age today: ${a} (born ${fmtD(r.person.date_of_birth)}).`); }
  if (iss && iss > T) out.push(`The issue date (${fmtD(r.issue_date)}) is in the future — check it.`);
  if (iss && exp && exp < iss) out.push(`The expiry date is before the issue date — one of them is misread.`);
  if (t === "passport" || t === "national_id") {
    if (exp) {
      const n = left(exp);
      if (n < 0) out.push(`EXPIRED ${span(n)} ago (${fmtD(r.expiry_date)}). A new ${t === "passport" ? "passport" : "ID"} is needed before applying.`);
      else if (n < 183) out.push(`Expires in ${span(n)} (${fmtD(r.expiry_date)}) — under 6 months left. IRCC won't issue a visa or permit beyond the passport's expiry, so renewing first is advisable.`);
      else out.push(`Valid for ${span(n)} more (until ${fmtD(r.expiry_date)}). Any visa or permit will be capped at this date.`);
    }
  } else if (t === "canadian_permit") {
    if (exp) {
      const n = left(exp);
      if (n < 0) { const end = addD(exp, 90); out.push(-n <= 90 ? `Status document EXPIRED ${span(n)} ago (${fmtD(r.expiry_date)}). Restoration is still possible until ${fmtD(isoDay(end))} (90 days after expiry), if no extension was applied for before expiry.` : `Status document EXPIRED ${span(n)} ago (${fmtD(r.expiry_date)}). The 90-day restoration window ended on ${fmtD(isoDay(end))}.`); }
      else out.push(`Valid for ${span(n)} more (until ${fmtD(r.expiry_date)}).${n <= 120 ? " Apply to extend before this date to stay on maintained status." : ""}`);
    }
  } else if (t === "language_test") {
    const td = asDate(r.period.from) || asDate(parseDate(findDetail(r, /test date|date of test|exam date/i))) || iss;
    if (td) { const v = addY(td, 2), n = left(v); out.push(n < 0 ? `Results EXPIRED on ${fmtD(isoDay(v))} (IRCC accepts results for 2 years from the test date, ${fmtD(isoDay(td))}).` : `Results valid for IRCC until ${fmtD(isoDay(v))} (${span(n)} left; 2 years from the test date, ${fmtD(isoDay(td))}).`); }
  } else if (t === "eca") {
    if (iss) { const v = addY(iss, 5), n = left(v); out.push(n < 0 ? `ECA is more than 5 years old (issued ${fmtD(r.issue_date)}) — no longer valid for Express Entry; a new ECA is needed.` : `ECA valid for Express Entry until ${fmtD(isoDay(v))} (${span(n)} left; 5 years from issue).`); }
  } else if (t === "medical") {
    if (iss) { const v = addMo(iss, 12), n = left(v); out.push(n < 0 ? `Medical exam is more than 12 months old (${fmtD(r.issue_date)}) — results have normally expired.` : `Medical results normally valid until ${fmtD(isoDay(v))} (${span(n)} left; 12 months from the exam).`); }
  } else if (exp) {
    const n = left(exp); out.push(n < 0 ? `Expired ${span(n)} ago (${fmtD(r.expiry_date)}).` : `Valid until ${fmtD(r.expiry_date)} (${span(n)} left).`);
  }
  if (iss && iss <= T && !["eca", "medical"].includes(t)) {
    const n = days(iss, T);
    if (t === "employment_letter" && n > 183) out.push(`This letter is ${span(n)} old (dated ${fmtD(r.issue_date)}). If the job details have changed since, ask for a fresh letter.`);
    else if (t === "police_certificate") out.push(`Issued ${span(n)} ago (${fmtD(r.issue_date)}). IRCC can ask for a newer certificate if it is old.`);
    else if (t === "bank_statement" && n > 31) out.push(`Statement is ${span(n)} old — IRCC expects current balances; get an up-to-date statement before submitting.`);
  }
  return out;
}

function mrzChecks(r) {
  if (r.doc_type !== "passport" || !r.mrz.length) return [];
  const z = mrzTd3(r.mrz); if (!z) return ["MRZ lines were read but aren't in the 44-character passport format — compare them with the passport by eye."];
  const out = [], bad = Object.entries(z.ok).filter(([, v]) => !v).map(([k]) => ({ number: "passport number", birth: "date of birth", expiry: "expiry date", composite: "overall (composite)" }[k]));
  out.push(bad.length ? `MRZ check digit fails for: ${bad.join(", ")}. The number may be misread (by the reader or on the scan) — compare with the passport page.` : `MRZ check digits are all valid (passport number, date of birth, expiry).`);
  const pn = findDetail(r, /passport\s*(no|number|#)|document\s*(no|number)/i);
  if (pn && z.number && norm(pn) !== norm(z.number)) out.push(`Passport number printed (${pn}) and in the MRZ (${z.number}) don't match — check which is right.`);
  if (r.expiry_date && z.expiry && r.expiry_date !== z.expiry) out.push(`Expiry date printed (${fmtD(r.expiry_date)}) and in the MRZ (${fmtD(z.expiry)}) differ — check it.`);
  if (r.person.date_of_birth && z.dob && r.person.date_of_birth !== z.dob) out.push(`Date of birth printed (${fmtD(r.person.date_of_birth)}) and in the MRZ (${fmtD(z.dob)}) differ — check it.`);
  return out;
}

function build(r, meta) {
  const ib = r.issued_by, rows = [];
  const issuer = [ib.name, ib.title, ib.organization].filter(Boolean).join(", ");
  const contact = [ib.address, ib.phone, ib.email].filter(Boolean).join(" · ");
  const T = TODAY();
  const add = (l, v) => { if (v != null && String(v).trim()) rows.push([l, String(v)]); };
  add("Document", r.doc_label + (r.language && !/^english$/i.test(r.language) ? ` (in ${r.language})` : ""));
  add("Issued by", issuer);
  add("Issuer contact", contact);
  if (r.issue_date) add("Date issued", fmtD(r.issue_date) + (asDate(r.issue_date) <= T ? ` (${span(days(asDate(r.issue_date), T))} ago)` : ""));
  if (r.expiry_date) { const n = days(T, asDate(r.expiry_date)); add("Valid until", fmtD(r.expiry_date) + (n < 0 ? " — EXPIRED" : ` (${span(n)} left)`)); }
  add("About / issued to", r.person.full_name || r.issued_to);
  if (r.person.full_name && r.issued_to && norm(r.issued_to) !== norm(r.person.full_name)) add("Addressed to", r.issued_to);
  if (r.person.date_of_birth) add("Date of birth", fmtD(r.person.date_of_birth));
  add("Nationality", r.person.nationality);
  add("Sex", r.person.sex);
  if (r.period.from || r.period.to) add("Period covered", `${r.period.from ? fmtD(r.period.from) : "?"} to ${r.period.to === "present" ? "present" : r.period.to ? fmtD(r.period.to) : "?"}`);
  const marks = [["Signed", r.signed], ["Letterhead", r.letterhead], ["Stamp / seal", r.stamp_or_seal]].filter(([, v]) => v != null).map(([l, v]) => `${l}: ${yn(v)}`);
  if (marks.length && !["passport", "national_id", "canadian_permit"].includes(r.doc_type)) add("Signature and letterhead", marks.join(" · "));
  // key details, without repeating what the overview already shows
  const seen = new Set(rows.map((x) => norm(x[1])));
  const det = [];
  for (const k of (r.reference_numbers || []).concat(r.key_details || [])) {
    const v = norm(k.value); if (!v || seen.has(v) || [...seen].some((s) => s.length > 6 && (s.includes(v) && v.length > 6))) continue;
    if (/^(date of (issue|expiry|birth)|issue date|expiry date|dob|date issued|valid until)$/i.test(k.label) && (r.issue_date || r.expiry_date || r.person.date_of_birth)) { const p = parseDate(k.value); if (p && [r.issue_date, r.expiry_date, r.person.date_of_birth].includes(p)) continue; }
    seen.add(v); det.push([k.label, k.value]);
  }
  const ST = { met: "Met", missing: "Missing", unclear: "Unclear" };
  const sections = [
    { h: "Overview", rows },
    { h: "Key details", rows: det },
    { h: "What the document contains", bullets: r.summary.slice() },
    { h: "IRCC check", rows: r.ircc_check.map((c) => [c.item, ST[c.status] + (c.note ? ` — ${c.note}` : ""), c.status]) },
    { h: "Dates and validity", bullets: dateChecks(r).concat(mrzChecks(r)) },
    { h: "Points to watch", bullets: r.concerns.slice() },
  ].filter((s) => (s.rows && s.rows.length) || (s.bullets && s.bullets.length));
  const who = r.person.full_name || r.issued_to;
  return {
    title: `${r.doc_label}${who ? ` — ${who}` : ""}`,
    sub: `Document summary · ${meta.name} · prepared ${fmtD(isoDay(T))}`,
    sections, notes: "", r, meta, kindNote: meta.kind,
    footNote: `${r.ircc_rule ? r.ircc_rule + " " : ""}The summary is read by AI from the document: check names, numbers and dates against the original before relying on them.`,
  };
}

/* ---------------- letter templates ---------------- */
// Built-in starters. Placeholders: see PH below. Your own templates (Manage templates) are kept in this browser.
const TEMPLATES = [
  { id: "cover", name: "Cover note for this document (client file)", body:
`{{today}}

Re: {{doc_label}} — {{client_name}}

Enclosed is the {{doc_label}} of {{client_name}}, issued by {{issuer}} on {{issue_date}}.

Key details:
{{key_details}}

What this document shows:
{{summary}}

{{signer_block}}` },
  { id: "request", name: "Request to issuer for a complete / corrected document", body:
`{{today}}

To: {{issuer}}

Re: {{doc_label}} for {{client_name}}

Thank you for the {{doc_label}} dated {{issue_date}}. It is being used in an application to Immigration, Refugees and Citizenship Canada (IRCC), and IRCC needs the following to be shown clearly in the document:

{{missing_items}}

Could you please issue an updated version that includes these points, on official letterhead, signed and dated, with the signer's name, title and contact details?

Thank you for your help.

{{signer_block}}` },
  { id: "loe", name: "Letter of explanation to IRCC", body:
`{{today}}

Immigration, Refugees and Citizenship Canada

Re: Letter of explanation — {{doc_label}}
Applicant: {{client_name}}{{dob_line}}

Dear Officer,

I am writing to explain the following about the enclosed {{doc_label}}, issued by {{issuer}} on {{issue_date}}:

{{concerns}}

[Write the explanation here: what happened, why, and which supporting documents are enclosed.]

Supporting documents enclosed:
- {{doc_label}}
- [add others]

Sincerely,

{{signer_block}}` },
  { id: "client", name: "Message to client: document received / what's missing", body:
`Hi {{client_name}},

We have received your {{doc_label}} ({{issue_date}}). Thank you.

{{client_status}}

Please send any updated document as a clear PDF scan of every page.

{{signer_name}}
{{signer_org}}` },
];
const PH = [["client_name", "Person the document is about"], ["doc_label", "What the document is"], ["issuer", "Issued by (name, title, organization)"], ["issuer_name", "Signer's name"], ["issuer_org", "Issuing organization"], ["issue_date", "Date issued"], ["expiry_date", "Valid until"], ["dob_line", "', born <date>' if known"], ["key_details", "Key details as a list"], ["summary", "What the document contains, as a list"], ["missing_items", "IRCC items missing or unclear, as a list"], ["concerns", "Points to watch, as a list"], ["client_status", "All in order / what's missing, in plain words"] ];
const LS_T = "wp_docsum_templates";
function values(m) {
  const r = m.r;
  const missing = [];
  const ircc = m.sections.find((s) => s.h === "IRCC check");
  if (ircc) for (const row of ircc.rows) if (row[2] !== "met") missing.push(`${row[0]}${/—/.test(row[1]) ? ` (${row[1].split("—").slice(1).join("—").trim()})` : ""}`);
  const det = m.sections.find((s) => s.h === "Key details"), sum = m.sections.find((s) => s.h === "What the document contains"), con = m.sections.find((s) => s.h === "Points to watch");
  const dates = m.sections.find((s) => s.h === "Dates and validity");
  const issues = missing.concat((dates ? dates.bullets : []).filter((b) => /EXPIRED|under 6 months|fails|don't match|differ|old/i.test(b)));
  const who = r.person.full_name || r.issued_to || "";
  const issuer = [r.issued_by.name, r.issued_by.title, r.issued_by.organization].filter(Boolean).join(", ");
  return {
    client_name: who, doc_label: r.doc_label, issuer, issuer_name: r.issued_by.name || "", issuer_org: r.issued_by.organization || "",
    issue_date: r.issue_date ? fmtD(r.issue_date) : "", expiry_date: r.expiry_date ? fmtD(r.expiry_date) : "", dob_line: r.person.date_of_birth ? `, born ${fmtD(r.person.date_of_birth)}` : "",
    key_details: list((det ? det.rows : []).map((x) => `${x[0]}: ${x[1]}`)),
    summary: list(sum ? sum.bullets : []), missing_items: list(missing), concerns: list((con ? con.bullets : []).concat(missing)),
    client_status: issues.length ? `Before we can use it, please note:\n${list(issues)}` : "Everything we need is in this document. No changes are needed.",
  };
}
const PROFILE = { id: "doc", templates: TEMPLATES, ph: PH, values, lsKey: LS_T };
/* ---------------- server ---------------- */
async function summarise(body) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 110000); let r;
  try { r = await fetch("/api/tools/doc-summary", { method: "POST", headers: { "content-type": "application/json", "x-admin-key": KEY }, body: JSON.stringify(body), signal: ac.signal }); }
  catch (e) { throw new Error(e.name === "AbortError" ? "The AI reader took too long. Try again." : "The AI reader couldn't be reached."); }
  finally { clearTimeout(t); }
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (r.status === 401) throw new Error("The admin key was rejected. Lock and sign in again.");
  if (!r.ok || !j.ok) { const e = new Error(j.message || j.error || "The reader didn't answer (" + r.status + ")"); e.code = j.error; throw e; }
  return j.result;
}

/* ---------------- UI ---------------- */
function shell() {
  return `
  <div class="ds-priv"><span>🔒</span><div><b>Confidential.</b> The file opens in this browser tab. Only its text (or page images for a scan) is sent to Cloudflare Workers AI to be read; nothing is saved, logged or emailed, and summaries are gone when you lock the console or close the tab.${AI === false ? " <b>Workers AI isn't connected right now, so documents can't be summarised.</b>" : ""}</div></div>
  <section class="ds-sec"><h3>Doc summary <span class="ds-note" style="font-weight:500">One document → its key details and essence, checked against IRCC requirements</span></h3>
    <label class="ds-drop" id="dsDrop"><input type="file" id="dsFile" accept=".pdf,.docx,.xlsx,.xlsm,.txt,.csv,.md,.jpg,.jpeg,.png,.webp" hidden>
      <b>Upload a document</b><span class="ds-note">Passport, employment letter, job offer, pay stub, bank statement, IELTS / CELPIP / PTE / TEF / TCF, ECA, degree, permit, IRCC letter, LMIA, marriage or birth certificate … · PDF, scanned PDF, Word (.docx), Excel, text or a photo · drop it here or click</span>
      <span class="ds-file" id="dsName"></span>
      <div class="ds-steps" id="dsSteps"></div></label>
    <div class="ds-row">
      <label>Document type<select id="dsType">${TYPE_OPTS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select></label>
      <label style="flex:2 1 320px">Anything to focus on (optional)<input id="dsFocus" maxlength="400" placeholder="e.g. check the duties match NOC 73400; is the wage stated hourly?"></label>
    </div>
    <div class="ds-acts"><button type="button" class="ds-btn" id="dsGo" disabled>Summarise document</button><span class="ds-err" id="dsErr"></span>
      <div class="ds-sess" id="dsSess" style="margin-left:auto"></div></div>
  </section>
  <div id="dsOut" class="ds"></div>`;
}
const STEPS = ["Opening the file", "Reading and summarising", "Checking dates"];
function steps(n, done) {
  clearInterval(TICK); const el = ROOT.querySelector("#dsSteps"), t0 = Date.now();
  const draw = () => { el.innerHTML = STEPS.map((s, i) => `<span class="${i < n || done ? "ok" : i === n ? "on" : ""}">${i < n || done ? "✓ " : ""}${s}${i === n && !done && Date.now() - t0 > 3000 ? ` · ${Math.round((Date.now() - t0) / 1000)}s` : ""}</span>`).join("") + (n === 1 && !done && Date.now() - t0 > 20000 ? `<span style="border:0">A long or scanned document can take up to a minute…</span>` : ""); };
  draw(); if (!done) TICK = setInterval(() => { if (!ROOT) return clearInterval(TICK); draw(); }, 1000);
}
let PICK = null;
function pick(file) {
  if (!file || BUSY) return; PICK = file;
  ROOT.querySelector("#dsName").textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(file.size < 1048576 ? 2 : 1)} MB`;
  ROOT.querySelector("#dsErr").textContent = ""; ROOT.querySelector("#dsSteps").innerHTML = "";
  ROOT.querySelector("#dsGo").disabled = AI === false;
}
async function go() {
  if (BUSY || !PICK) return; BUSY = true; const btn = ROOT.querySelector("#dsGo"), err = ROOT.querySelector("#dsErr"); btn.disabled = true; err.textContent = "";
  try {
    steps(0); const f = await openFile(PICK);
    if (!f.images.length && !f.text.trim()) throw new Error("there's no readable text in it");
    steps(1);
    const r = await summarise({ text: f.text, images: f.images, today: isoDay(TODAY()), hint: ROOT.querySelector("#dsType").value, focus: ROOT.querySelector("#dsFocus").value.trim() });
    f.images.length = 0;
    steps(2); M = build(r, { name: PICK.name, kind: f.kind });
    SESS.unshift({ id: Date.now(), m: M }); if (SESS.length > 20) SESS.pop();
    steps(3, true); draw();
  } catch (e) { console.error(e); clearInterval(TICK); ROOT.querySelector("#dsSteps").innerHTML = ""; if (e.code === "ai-off") AI = false; err.textContent = "Couldn't summarise that file: " + e.message + "."; }
  BUSY = false; btn.disabled = false;
}
function sessHtml() { return SESS.length > 1 ? `<span class="ds-note">This session:</span>` + SESS.map((s) => `<button type="button" data-sess="${s.id}" aria-pressed="${s.m === M}" title="${esc(s.m.title)}">${esc(s.m.title)}</button>`).join("") : ""; }
function draw() {
  ROOT.querySelector("#dsSess").innerHTML = sessHtml();
  const out = ROOT.querySelector("#dsOut");
  if (!M) { out.innerHTML = ""; return; }
  K.view(out, M, PROFILE);
}
function mount(body) {
  ROOT = document.createElement("div"); ROOT.className = "ds"; ROOT.innerHTML = `<style>${K.css}</style>` + shell();
  body.innerHTML = ""; body.appendChild(ROOT);
  const drop = ROOT.querySelector("#dsDrop"), file = ROOT.querySelector("#dsFile");
  file.onchange = () => { pick(file.files[0]); file.value = ""; };
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("on"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("on"); }));
  drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files; if (f.length > 1) ROOT.querySelector("#dsErr").textContent = "One document at a time: the first one was picked."; if (f[0]) pick(f[0]); });
  ROOT.querySelector("#dsGo").onclick = go;
  ROOT.querySelector("#dsSess").addEventListener("click", (e) => { const ss = e.target.closest("[data-sess]"); if (!ss) return; const s = SESS.find((x) => x.id === +ss.dataset.sess); if (s) { M = s.m; draw(); } });
  draw();
}
async function load(key, body) {
  KEY = key;
  if (ROOT && body.contains(ROOT)) return; // the console refreshes tabs every minute: keep what's on screen
  if (ROOT) { body.innerHTML = ""; body.appendChild(ROOT); return; }
  if (!K) { body.innerHTML = `<div class="wpa-empty">The summary kit didn't load. Refresh the page.</div>`; return; }
  if (AI == null) AI = await fetch("/api/tools/doc-summary", { headers: { "x-admin-key": KEY } }).then((r) => r.json()).then((j) => (j.ok ? !!j.ai : null)).catch(() => null);
  mount(body);
}
function leave() { ROOT = null; M = null; SESS = []; PICK = null; KEY = ""; } // on lock: forget every document
window.WPDocSum = { load, leave, _test: { build, mrzTd3, mrzCheck, dateChecks, values, TEMPLATES } };
})();
