/* Client history: the rules behind the alerts and the "smart read" of uploaded documents.
   Used by admin → Client history (admin/history.js) and the server's daily digest (functions/_history.js). */

export const CATEGORIES = [
  ["visitor", "Visitor visa / visitor record", 21], ["study", "Study permit", 28], ["work", "Work permit", 30],
  ["restore", "Restoration of status", 30], ["trp", "Temporary resident permit", 30], ["pr", "Permanent residence", 60],
  ["pnp", "Provincial nominee (PNP)", 30], ["sponsor", "Spousal / family sponsorship", 60], ["citizen", "Citizenship", 60],
  ["lmia", "LMIA", 21], ["jr", "Judicial review", 21], ["other", "Other", 30],
];
export const catLabel = (k) => (CATEGORIES.find((c) => c[0] === k) || [0, k || "Other"])[1];
export const catDays = (k) => (CATEGORIES.find((c) => c[0] === k) || [0, 0, 30])[2];

export const STATUSES = [
  ["submitted", "Submitted"], ["aor", "Received (AOR)"], ["biometrics", "Biometrics requested"], ["medical", "Medical requested"],
  ["docs", "More documents requested"], ["pfl", "Procedural fairness letter"], ["review", "In review"], ["passport", "Passport requested"],
  ["approved", "Approved"], ["refused", "Refused"], ["withdrawn", "Withdrawn"], ["returned", "Returned incomplete"],
];
export const FINAL = new Set(["approved", "refused", "withdrawn", "returned"]);
export const stLabel = (k) => (STATUSES.find((s) => s[0] === k) || [0, k || "Submitted"])[1];

export const DOC_TYPES = [
  "Work permit", "Study permit", "Visitor record", "Visitor visa (TRV)", "Temporary resident permit", "Passport", "PR card",
  "Confirmation of PR (COPR)", "Biometrics letter", "Medical request", "Document request", "Procedural fairness letter",
  "LMIA", "Nomination certificate", "Police certificate", "Medical exam", "Language test", "Other",
];
// Types whose date is a deadline to act on, not an expiry.
export const DEADLINE_TYPES = new Set(["Biometrics letter", "Medical request", "Document request", "Procedural fairness letter"]);
// Things the client must renew to stay in status, so they get the longest warning.
const STATUS_DOCS = new Set(["Work permit", "Study permit", "Visitor record", "Temporary resident permit"]);

const DAY = 864e5;
export const today = (d = new Date()) => new Date(d.toLocaleDateString("en-CA", { timeZone: "America/Edmonton" }) + "T00:00:00Z");
export const days = (date, from) => Math.round((Date.parse(date + "T00:00:00Z") - from.getTime()) / DAY);
export const addDays = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);

/* Every alert for the dashboard and the daily email.
   level: "red" (act now), "amber" (coming up), "blue" (a check-in prompt). */
export function alerts(clients, files, docs, now = today()) {
  const out = [], name = Object.fromEntries(clients.map((c) => [c.id, c.name]));
  // A document is "replaced" once the same client has a newer one of the same type with a later date.
  const newer = (d) => docs.some((o) => o.id !== d.id && o.client_id === d.client_id && o.doc_type === d.doc_type && o.expires && o.expires > d.expires);
  for (const d of docs) {
    if (!d.expires || d.alert_off || !name[d.client_id] || d.kind !== "document") continue;
    if (newer(d)) continue;
    const n = days(d.expires, now), deadline = DEADLINE_TYPES.has(d.doc_type), status = STATUS_DOCS.has(d.doc_type);
    const warn = deadline ? 14 : status ? 120 : d.doc_type === "Passport" ? 180 : 90;
    if (n > warn) continue;
    const what = d.doc_type + (d.label ? ` (${d.label})` : "");
    let text, tip = "";
    if (deadline) text = n < 0 ? `${what}: deadline passed ${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? `${what}: due today` : `${what}: due in ${n} day${n === 1 ? "" : "s"}`;
    else text = n < 0 ? `${what} expired ${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? `${what} expires today` : `${what} expires in ${n} day${n === 1 ? "" : "s"}`;
    if (status && n >= 0) tip = n <= 30 ? "Apply to extend before it expires to keep maintained status." : "Time to plan the extension or next application.";
    if (status && n < 0) tip = -n <= 90 ? "Restoration is possible within 90 days of losing status." : "Past the 90-day restoration window.";
    if (d.doc_type === "Passport") tip = "Permits can't run past the passport's expiry. Renew the passport first.";
    out.push({ kind: "doc", id: d.id, client_id: d.client_id, client: name[d.client_id], level: n <= (deadline ? 3 : 30) ? "red" : "amber", n, date: d.expires, text, tip });
  }
  for (const f of files) {
    if (!name[f.client_id] || FINAL.has(f.status) || !f.submitted) continue;
    const since = -days(f.submitted, now), label = f.title || catLabel(f.category);
    if (f.expected && days(f.expected, now) < 0)
      out.push({ kind: "late", id: f.id, client_id: f.client_id, client: name[f.client_id], level: "amber", n: days(f.expected, now), date: f.expected,
        text: `${label}: past the expected decision date (${-days(f.expected, now)} days)`, tip: "Check the account, then consider a webform or GCMS notes request." });
    if (f.next_check && days(f.next_check, now) <= 0)
      out.push({ kind: "check", id: f.id, client_id: f.client_id, client: name[f.client_id], level: "blue", n: days(f.next_check, now), date: f.next_check,
        text: `${label}: check the status (submitted ${since} day${since === 1 ? "" : "s"} ago, now "${stLabel(f.status)}")`, tip: "" });
  }
  const rank = { red: 0, amber: 1, blue: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || a.n - b.n);
}

/* ---------- smart read: suggestions from the text of an uploaded PDF ---------- */
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  janv: 1, fevr: 2, "févr": 2, mars: 3, avr: 4, mai: 5, juin: 6, juil: 7, "août": 8, aout: 8, oct_: 10, nov_: 11, "déc": 12 };
const iso = (y, m, d) => (y > 1990 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null);
// All dates in a piece of text, in the order they appear.
export function datesIn(s) {
  const out = [], re = /(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})|(\d{1,2})[\s\-]([A-Za-zéû]{3,9})\.?[\s\-,]+(\d{4})|([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/g;
  let m;
  while ((m = re.exec(s))) {
    let v = null;
    if (m[1]) v = iso(+m[1], +m[2], +m[3]);
    else if (m[4]) v = iso(+m[6], MON[m[5].toLowerCase().slice(0, 4)] || MON[m[5].toLowerCase().slice(0, 3)], +m[4]);
    else v = iso(+m[9], MON[m[7].toLowerCase().slice(0, 4)] || MON[m[7].toLowerCase().slice(0, 3)], +m[8]);
    if (v) out.push({ v, at: m.index });
  }
  return out;
}
// The first date that follows one of the labels (within ~80 characters).
function dateAfter(text, labels) {
  const all = datesIn(text);
  for (const l of labels) {
    const re = new RegExp(l, "gi"); let m;
    while ((m = re.exec(text))) { const d = all.find((x) => x.at >= m.index && x.at - m.index < 90); if (d) return d.v; }
  }
  return null;
}
/* Reads IRCC permits, AORs, request letters and decision letters. Returns only what it found, e.g.
   { doc_type, expires, issued, number, app_no, uci, decision, status, deadline, summary } */
export function smartRead(raw) {
  const text = String(raw || "").replace(/\s+/g, " "), low = text.toLowerCase(), r = {};
  if (!text.trim()) return r;
  const has = (...w) => w.some((x) => low.includes(x));
  if (has("work permit", "permis de travail")) r.doc_type = "Work permit";
  if (has("study permit", "permis d'études", "permis d’études")) r.doc_type = "Study permit";
  if (has("visitor record", "fiche du visiteur")) r.doc_type = "Visitor record";
  if (has("temporary resident permit", "permis de séjour temporaire")) r.doc_type = "Temporary resident permit";
  if (has("confirmation of permanent residence", "confirmation de résidence permanente")) r.doc_type = "Confirmation of PR (COPR)";
  if (has("biometric instruction letter", "biometrics instruction", "give your biometrics")) { r.doc_type = "Biometrics letter"; r.status = "biometrics"; }
  if (has("medical instructions", "immigration medical exam") && !r.doc_type) { r.doc_type = "Medical request"; r.status = "medical"; }
  if (has("procedural fairness")) { r.doc_type = "Procedural fairness letter"; r.status = "pfl"; }
  if (has("additional documents", "request for documents", "we need more information", "submit the following documents") && !r.status) { r.doc_type = r.doc_type || "Document request"; r.status = "docs"; }
  if (has("passport request", "submit your passport", "send us your passport")) { r.status = "passport"; r.decision = "approved"; }
  if (has("acknowledgement of receipt", "acknowledgment of receipt", "we have received your application", "confirmation of online application")) r.status = r.status || "aor";
  if (has("has been approved", "is approved", "we approved", "approval letter", "port of entry letter of introduction", "letter of introduction")) { r.decision = "approved"; r.status = "approved"; }
  if (has("has been refused", "is refused", "refusal", "i am not satisfied", "we refused", "your application was refused", "does not meet the requirements")) { r.decision = "refused"; r.status = "refused"; }
  if (has("withdrawn", "withdrawal of your application") && !r.decision) { r.decision = "withdrawn"; r.status = "withdrawn"; }
  if (has("returned", "incomplete application") && has("incomplete") && !r.decision) { r.decision = "returned"; r.status = "returned"; }
  r.expires = dateAfter(text, ["expiry date", "expires on", "date of expiry", "valid until", "expiration", "date d'expiration", "date d’expiration", "expires", "expiry"]) || undefined;
  r.letter_date = dateAfter(text, ["date:", "dated", "date of this letter"]) || undefined;
  r.issued = dateAfter(text, ["date issued", "issue date", "date of issue", "issued on", "date de délivrance"]) || undefined;
  if (r.status && ["biometrics", "medical", "docs", "pfl"].includes(r.status)) {
    // "no later than <date>" wins; otherwise "within N days" counted from the letter's date
    const dl = dateAfter(text, ["no later than", "on or before", "deadline", "due date", "au plus tard"]);
    const w = low.match(/within (\d{1,3}) (?:calendar )?days/), base = dateAfter(text, ["date:", "date of this letter", "dated"]) || (datesIn(text)[0] || {}).v;
    if (dl) r.deadline = dl; else if (w && base) r.deadline = addDays(base, +w[1]); else if (w) r.deadline_days = +w[1];
  }
  const app = text.match(/\b([BEFNSVWX]\d{9})\b/); if (app) r.app_no = app[1];
  const uci = text.match(/(?:UCI|client ID|IUC|numéro de client)\D{0,25}(\d{4}-?\d{4}(?:-?\d{2})?)/i); if (uci) r.uci = uci[1];
  const pn = text.match(/(?:permit|document|permis)\s*(?:number|no\.?|n°).{0,30}?\b([A-Z]\d{9}|[A-Z]{1,2}\d{6,9})\b/i); if (pn) r.number = pn[1];
  const parts = [];
  // a decision letter mentions the permit it's about; it isn't that permit
  if (r.decision && r.decision !== "approved" && ["Work permit", "Study permit", "Visitor record"].includes(r.doc_type)) { r.about = r.doc_type; delete r.doc_type; }
  if (r.doc_type) parts.push(r.doc_type);
  if (r.decision) parts.push(r.decision);
  if (r.expires) parts.push((r.doc_type && DEADLINE_TYPES.has(r.doc_type) ? "date " : "expires ") + r.expires);
  if (r.deadline) parts.push("deadline " + r.deadline);
  if (r.deadline_days) parts.push(`respond within ${r.deadline_days} days`);
  if (r.app_no) parts.push("application " + r.app_no);
  if (r.uci) parts.push("UCI " + r.uci);
  if (r.number) parts.push("no. " + r.number);
  r.summary = parts.join(" · ");
  Object.keys(r).forEach((k) => r[k] === undefined && delete r[k]);
  return r;
}
