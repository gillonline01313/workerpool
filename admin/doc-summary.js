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

let ROOT = null, KEY = "", AI = null, BUSY = false, M = null, R = null, SESS = [], TICK = 0;

/* ---------------- dates ---------------- */
const TODAY = () => { const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())); };
const isoDay = (d) => d.toISOString().slice(0, 10);
const asDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ""); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null; };
const fmtD = (s) => { const d = asDate(s); return d ? d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : String(s || ""); };
const addY = (d, y) => { const x = new Date(d); x.setUTCFullYear(x.getUTCFullYear() + y); return x; };
const addMo = (d, n) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };
const addD = (d, n) => new Date(d.getTime() + n * 864e5);
const days = (a, b) => Math.round((b - a) / 864e5);
function span(n) {
  n = Math.abs(n);
  if (n < 62) return `${n} day${n === 1 ? "" : "s"}`;
  const mo = Math.floor(n / 30.44);
  if (mo < 24) return `${mo} month${mo === 1 ? "" : "s"}`;
  const y = Math.floor(mo / 12), r = mo % 12;
  return `${y} year${y === 1 ? "" : "s"}${r ? ` ${r} month${r === 1 ? "" : "s"}` : ""}`;
}
function ageAt(dob, at) { const b = asDate(dob); if (!b) return null; let a = at.getUTCFullYear() - b.getUTCFullYear(); const m = at.getUTCMonth() - b.getUTCMonth(); if (m < 0 || (m === 0 && at.getUTCDate() < b.getUTCDate())) a--; return a; }
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function parseDate(s) { // free text → YYYY-MM-DD (day-first for numeric dates)
  s = String(s || "").trim(); let m, y, mo, d;
  const fix = (yy) => (yy < 100 ? (yy > 30 ? 1900 + yy : 2000 + yy) : yy), mon = (w) => MON[String(w).slice(0, 3).toLowerCase()];
  if ((m = s.match(/(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = s.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/))) { [d, mo, y] = [+m[1], +m[2], fix(+m[3])]; if (mo > 12 && d <= 12) [d, mo] = [mo, d]; }
  else if ((m = s.match(/(\d{1,2})(?:st|nd|rd|th)?[\s\-\/.,]*([A-Za-z]{3,9})[\s\-\/.,]*(\d{2,4})/)) && mon(m[2])) [d, mo, y] = [+m[1], mon(m[2]), fix(+m[3])];
  else if ((m = s.match(/([A-Za-z]{3,9})[\s.\-]*(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})/)) && mon(m[1])) [mo, d, y] = [mon(m[1]), +m[2], +m[3]];
  else return null;
  if (!(y > 1900 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/* ---------------- reading the file in this tab (same readers as the Smart Tool) ---------------- */
async function pipe(u, s) { return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(s)).arrayBuffer()); }
function zipRead(buf) {
  const u = new Uint8Array(buf), dv = new DataView(buf); let eo = -1;
  for (let i = u.length - 22; i >= Math.max(0, u.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eo = i; break; }
  if (eo < 0) throw new Error("the file is damaged or password-protected");
  let p = dv.getUint32(eo + 16, true); const n = dv.getUint16(eo + 10, true), out = [];
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("the file is damaged");
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), cs = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u.slice(p + 46, p + 46 + nl));
    if (flags & 1) throw new Error("the file is password-protected");
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    out.push({ name, method, raw: u.subarray(ds, ds + cs) }); p += 46 + nl + xl + cl;
  }
  return out;
}
async function zipText(es, name) { const e = es.find((x) => x.name === name); if (!e) return null; const b = e.method === 8 ? await pipe(e.raw, new DecompressionStream("deflate-raw")) : e.raw; return new TextDecoder().decode(b); }
const XML = (s) => new DOMParser().parseFromString(s, "application/xml");
const WNS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
async function docxText(buf) {
  const es = zipRead(buf), x = await zipText(es, "word/document.xml");
  if (!x) throw new Error("there's no Word document inside this file");
  const doc = XML(x), out = [];
  const para = (p) => { let s = ""; for (const el of p.getElementsByTagNameNS(WNS, "*")) { if (el.localName === "t") s += el.textContent; else if (el.localName === "tab") s += " "; else if (el.localName === "br") s += "\n"; } return s.trim(); };
  const walk = (el) => { for (const c of el.children) {
    if (c.namespaceURI !== WNS) continue;
    if (c.localName === "p") { const t = para(c); if (t) out.push(t); }
    else if (c.localName === "tbl") { for (const tr of [...c.children].filter((r) => r.localName === "tr")) { const cells = [...tr.children].filter((tc) => tc.localName === "tc").map((tc) => [...tc.getElementsByTagNameNS(WNS, "p")].map(para).filter(Boolean).join(" ")); if (cells.some(Boolean)) out.push(cells.join(" | ")); } }
    else if (["sdt", "sdtContent", "body", "customXml", "smartTag"].includes(c.localName)) walk(c);
  } };
  walk(doc.getElementsByTagNameNS(WNS, "body")[0] || doc.documentElement);
  for (const n of es.filter((e) => /^word\/(header|footer)\d*\.xml$/.test(e.name)).map((e) => e.name)) { const t = XML(await zipText(es, n)); const s = [...t.getElementsByTagNameNS(WNS, "t")].map((e) => e.textContent).join(" ").trim(); if (s) out.push(s); }
  return out.join("\n");
}
async function xlsxText(buf) {
  const es = zipRead(buf), ss = [], out = [];
  const sx = await zipText(es, "xl/sharedStrings.xml");
  if (sx) for (const si of XML(sx).getElementsByTagName("si")) ss.push([...si.getElementsByTagName("t")].map((t) => t.textContent).join(""));
  const sheets = es.filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name)).sort((a, b) => +a.name.match(/(\d+)\.xml/)[1] - +b.name.match(/(\d+)\.xml/)[1]);
  for (const s of sheets) {
    const d = XML(await zipText(es, s.name));
    for (const row of d.getElementsByTagName("row")) {
      const cells = [...row.getElementsByTagName("c")].map((c) => { const t = c.getAttribute("t"), v = c.getElementsByTagName("v")[0]; if (t === "s") return ss[+(v && v.textContent)] || ""; if (t === "inlineStr") return [...c.getElementsByTagName("t")].map((x) => x.textContent).join(""); return v ? v.textContent : ""; }).map((x) => String(x).trim());
      if (cells.some(Boolean)) out.push(cells.filter(Boolean).join(" | "));
    }
    out.push("");
  }
  return out.join("\n");
}
const pdfjs = () => (window.__wpPdfjs ||= import("/assets/vendor/pdfjs/pdf.min.js").then((m) => { m.GlobalWorkerOptions.workerSrc = "/assets/vendor/pdfjs/pdf.worker.min.js"; return m; }));
async function pdfRead(buf) {
  const P = await pdfjs(); let doc;
  try { doc = await P.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise; } catch (e) { throw new Error(/password/i.test(e.name + e.message) ? "the PDF is password-protected" : "this isn't a readable PDF"); }
  let text = "";
  for (let i = 1; i <= Math.min(doc.numPages, 30); i++) { const tc = await (await doc.getPage(i)).getTextContent(); text += tc.items.map((it) => (it.str || "") + (it.hasEOL ? "\n" : " ")).join("") + "\n\n"; }
  text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  const images = [];
  // a scanned PDF (little text per page): read the first pages as pictures. Passports and IDs are often scans with a tiny text layer.
  if (text.replace(/\s/g, "").length < 200 * Math.min(doc.numPages, 4)) {
    for (let i = 1; i <= Math.min(doc.numPages, 4); i++) {
      const pg = await doc.getPage(i), v1 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: Math.min(2.2, 1500 / Math.max(v1.width, v1.height)) });
      const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: ctx, viewport: vp }).promise; images.push(c.toDataURL("image/jpeg", 0.8)); c.width = c.height = 0;
    }
  }
  const pages = doc.numPages; try { await doc.destroy(); } catch (e) {}
  return { text, images, pages };
}
async function imageRead(file) {
  let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (e) { bmp = await new Promise((ok, no) => { const u = URL.createObjectURL(file), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => { URL.revokeObjectURL(u); no(new Error("this image can't be opened (iPhone HEIC photos must be shared as JPG)")); }; im.src = u; }); }
  const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height); if (bmp.close) bmp.close();
  const u = c.toDataURL("image/jpeg", 0.86); c.width = c.height = 0; return u;
}
async function openFile(file) {
  const name = file.name || "file", ext = (name.match(/\.([a-z0-9]+)$/i) || [, ""])[1].toLowerCase();
  if (/^image\//.test(file.type) || ["jpg", "jpeg", "png", "webp", "heic"].includes(ext)) return { kind: "Photo / scan", text: "", images: [await imageRead(file)] };
  const buf = await file.arrayBuffer(), head = new Uint8Array(buf.slice(0, 5));
  if (ext === "pdf" || [...head].every((b, i) => b === "%PDF-".charCodeAt(i))) { const r = await pdfRead(buf); return { kind: `${r.images.length ? "Scanned PDF" : "PDF"} (${r.pages} page${r.pages > 1 ? "s" : ""})`, ...r }; }
  if (ext === "docx") return { kind: "Word document", text: await docxText(buf), images: [] };
  if (ext === "xlsx" || ext === "xlsm") return { kind: "Excel sheet", text: await xlsxText(buf), images: [] };
  if (["doc", "xls", "odt", "pages", "rtf"].includes(ext)) throw new Error(`.${ext} files can't be opened here. Save it as .docx, .xlsx or PDF and upload that`);
  return { kind: "Text file", text: new TextDecoder().decode(buf).replace(/\r/g, ""), images: [] };
}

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
    sections, notes: "", r, meta,
  };
}

/* ---------------- export: one block list → text, HTML (Word paste), .docx, PDF ---------------- */
function blocks(m) {
  const b = [{ t: "title", s: m.title }, { t: "sub", s: m.sub }];
  for (const s of m.sections) {
    if (!(s.rows && s.rows.length) && !(s.bullets && s.bullets.length)) continue;
    b.push({ t: "h", s: s.h });
    if (s.rows) b.push({ t: "rows", rows: s.rows.filter((r) => r[0] || r[1]) });
    if (s.bullets) b.push({ t: "ul", items: s.bullets.filter(Boolean) });
  }
  if (m.notes && m.notes.trim()) { b.push({ t: "h", s: "Processor notes" }); m.notes.trim().split(/\n+/).forEach((p) => b.push({ t: "p", s: p })); }
  return b;
}
const letterBlocks = (title, text) => [{ t: "letter", title }].concat(String(text).split("\n").map((s) => ({ t: "p", s })));
function toText(bs) {
  const o = [];
  for (const b of bs) {
    if (b.t === "title") o.push(b.s, "=".repeat(Math.min(70, b.s.length)));
    else if (b.t === "sub") o.push(b.s, "");
    else if (b.t === "h") o.push("", b.s.toUpperCase());
    else if (b.t === "rows") b.rows.forEach((r) => o.push(`${r[0]}: ${r[1]}`));
    else if (b.t === "ul") b.items.forEach((x) => o.push(`• ${x}`));
    else if (b.t === "p") o.push(b.s);
  }
  return o.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
function toHtml(bs) {
  const F = "font-family:Calibri,Arial,sans-serif;", o = [];
  for (const b of bs) {
    if (b.t === "title") o.push(`<h2 style="${F}font-size:16pt;margin:0 0 4pt">${esc(b.s)}</h2>`);
    else if (b.t === "sub") o.push(`<p style="${F}font-size:9pt;color:#666;margin:0 0 10pt">${esc(b.s)}</p>`);
    else if (b.t === "h") o.push(`<h3 style="${F}font-size:12pt;margin:12pt 0 4pt;color:#1f3a5f">${esc(b.s)}</h3>`);
    else if (b.t === "rows") o.push(`<table style="border-collapse:collapse;width:100%;${F}font-size:10.5pt">${b.rows.map((r) => `<tr><td style="border:1px solid #bbb;padding:3pt 6pt;width:32%;vertical-align:top;font-weight:bold;background:#f3f5f8">${esc(r[0])}</td><td style="border:1px solid #bbb;padding:3pt 6pt;vertical-align:top">${esc(r[1])}</td></tr>`).join("")}</table>`);
    else if (b.t === "ul") o.push(`<ul style="${F}font-size:10.5pt;margin:2pt 0 2pt 18pt;padding:0">${b.items.map((x) => `<li style="margin:2pt 0">${esc(x)}</li>`).join("")}</ul>`);
    else if (b.t === "p") o.push(`<p style="${F}font-size:11pt;margin:0 0 ${b.s.trim() ? "6pt" : "0"}">${esc(b.s) || "&nbsp;"}</p>`);
  }
  return o.join("");
}
// --- .docx (Word) ---
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) { // files: [{name, data: Uint8Array}] → Blob (stored, no compression)
  const parts = [], cen = []; let off = 0; const enc = new TextEncoder();
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    cen.push(new Uint8Array(c.buffer), nm); off += 30 + nm.length + f.data.length;
  }
  const size = cen.reduce((t, u) => t + u.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cen, new Uint8Array(e.buffer)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}
const xe = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
function wRun(s, o = {}) { return `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>${o.b ? "<w:b/>" : ""}${o.color ? `<w:color w:val="${o.color}"/>` : ""}<w:sz w:val="${o.sz || 22}"/></w:rPr><w:t xml:space="preserve">${xe(s)}</w:t></w:r>`; }
const wP = (runs, o = {}) => `<w:p><w:pPr><w:spacing w:before="${o.before || 0}" w:after="${o.after ?? 80}"/>${o.ind ? `<w:ind w:left="360" w:hanging="220"/>` : ""}${o.keep ? "<w:keepNext/>" : ""}</w:pPr>${runs}</w:p>`;
function toDocx(bs) {
  const body = [];
  for (const b of bs) {
    if (b.t === "title") body.push(wP(wRun(b.s, { b: 1, sz: 32 }), { after: 60 }));
    else if (b.t === "sub") body.push(wP(wRun(b.s, { sz: 18, color: "666666" }), { after: 200 }));
    else if (b.t === "h") body.push(wP(wRun(b.s, { b: 1, sz: 24, color: "1F3A5F" }), { before: 240, after: 80, keep: 1 }));
    else if (b.t === "rows") {
      const bd = `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((x) => `<w:${x} w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>`).join("")}</w:tblBorders>`;
      body.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/>${bd}<w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="6360"/></w:tblGrid>${b.rows.map((r) => `<w:tr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F3F5F8"/></w:tcPr>${wP(wRun(r[0], { b: 1, sz: 21 }), { after: 20 })}</w:tc><w:tc><w:tcPr><w:tcW w:w="6360" w:type="dxa"/></w:tcPr>${String(r[1]).split("\n").map((l) => wP(wRun(l, { sz: 21 }), { after: 20 })).join("")}</w:tc></w:tr>`).join("")}</w:tbl>`);
      body.push(wP("", { after: 0 }));
    } else if (b.t === "ul") b.items.forEach((x) => body.push(wP(wRun("•\t", { sz: 21 }) + wRun(x, { sz: 21 }), { ind: 1, after: 40 })));
    else if (b.t === "p") body.push(wP(b.s ? wRun(b.s) : "", { after: b.s.trim() ? 120 : 0 }));
  }
  const enc = new TextEncoder();
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${WNS}"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zipStore([
    { name: "[Content_Types].xml", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`) },
    { name: "_rels/.rels", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`) },
    { name: "word/document.xml", data: enc.encode(doc) },
  ]);
}
// --- PDF (pdf-lib, standard Helvetica; characters it can't draw become "?") ---
const pdflib = () => import("/assets/vendor/pdf-lib/pdf-lib.esm.min.js");
async function toPdf(bs) {
  const L = await pdflib(), pdf = await L.PDFDocument.create();
  const F = await pdf.embedFont(L.StandardFonts.Helvetica), FB = await pdf.embedFont(L.StandardFonts.HelveticaBold);
  const W = 612, H = 792, MX = 54, MY = 56, CW = W - 2 * MX; let page, y, lost = false;
  const ok = new Map();
  const safe = (s, f) => [...String(s ?? "").replace(/\t/g, " ").replace(/[​-‍﻿]/g, "")].map((ch) => { const k = (f === FB ? "b" : "r") + ch; if (!ok.has(k)) { try { f.encodeText(ch); ok.set(k, true); } catch (e) { ok.set(k, false); } } if (!ok.get(k)) lost = true; return ok.get(k) ? ch : "?"; }).join("");
  const wrap = (s, f, sz, w) => { const out = []; for (const para of safe(s, f).split("\n")) { let line = ""; for (const word of para.split(/ +/)) { const t = line ? line + " " + word : word; if (f.widthOfTextAtSize(t, sz) <= w) line = t; else { if (line) out.push(line); let wd = word; while (f.widthOfTextAtSize(wd, sz) > w) { let k = wd.length; while (k > 1 && f.widthOfTextAtSize(wd.slice(0, k), sz) > w) k--; out.push(wd.slice(0, k)); wd = wd.slice(k); } line = wd; } } out.push(line); } return out; };
  const newPage = () => { page = pdf.addPage([W, H]); y = H - MY; };
  const need = (h) => { if (y - h < MY) newPage(); };
  const text = (s, x, f, sz, color) => page.drawText(s, { x, y, size: sz, font: f, color: color || L.rgb(0.1, 0.1, 0.12) });
  newPage();
  for (const b of bs) {
    if (b.t === "title") { for (const l of wrap(b.s, FB, 16, CW)) { need(20); y -= 16; text(l, MX, FB, 16); y -= 4; } }
    else if (b.t === "sub") { for (const l of wrap(b.s, F, 8.5, CW)) { need(12); y -= 9; text(l, MX, F, 8.5, L.rgb(0.42, 0.42, 0.45)); y -= 2; } y -= 8; }
    else if (b.t === "h") { need(40); y -= 10; y -= 11.5; text(safe(b.s, FB), MX, FB, 11.5, L.rgb(0.12, 0.23, 0.37)); y -= 6; }
    else if (b.t === "rows") {
      const c1 = Math.round(CW * 0.32), pad = 4, sz = 9.5, lh = 12;
      for (const r of b.rows) {
        const a = wrap(r[0], FB, sz, c1 - 2 * pad), v = wrap(r[1], F, sz, CW - c1 - 2 * pad), h = Math.max(a.length, v.length) * lh + 2 * pad;
        need(h);
        page.drawRectangle({ x: MX, y: y - h, width: c1, height: h, color: L.rgb(0.953, 0.961, 0.973), borderColor: L.rgb(0.73, 0.73, 0.73), borderWidth: 0.5 });
        page.drawRectangle({ x: MX + c1, y: y - h, width: CW - c1, height: h, borderColor: L.rgb(0.73, 0.73, 0.73), borderWidth: 0.5 });
        const y0 = y; a.forEach((l, i) => { y = y0 - pad - (i + 1) * lh + 3; text(l, MX + pad, FB, sz); }); v.forEach((l, i) => { y = y0 - pad - (i + 1) * lh + 3; text(l, MX + c1 + pad, F, sz); });
        y = y0 - h;
      }
      y -= 4;
    } else if (b.t === "ul") { for (const it of b.items) { const ls = wrap(it, F, 9.5, CW - 14); need(ls.length * 12.5 + 2); ls.forEach((l, i) => { y -= 12.5; if (!i) text("•", MX + 2, F, 9.5); text(l, MX + 14, F, 9.5); }); y -= 2; } }
    else if (b.t === "p") { if (!b.s.trim()) { y -= 8; continue; } for (const l of wrap(b.s, F, 11, CW)) { need(15); y -= 14.5; text(l, MX, F, 11); } y -= 3; }
  }
  const n = pdf.getPageCount();
  if (n > 1) pdf.getPages().forEach((p, i) => p.drawText(`Page ${i + 1} of ${n}`, { x: W - MX - 60, y: 30, size: 8, font: F, color: L.rgb(0.5, 0.5, 0.5) }));
  pdf.setProducer("WorkerPool"); pdf.setCreator("WorkerPool");
  return { blob: new Blob([await pdf.save()], { type: "application/pdf" }), lost };
}
function download(blob, name) { const u = URL.createObjectURL(blob), a = document.createElement("a"); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
async function copyRich(bs) {
  const html = toHtml(bs), txt = toText(bs);
  try { await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([txt], { type: "text/plain" }) })]); return true; }
  catch (e) { // older browsers: copy a hidden rendered copy
    const d = document.createElement("div"); d.innerHTML = html; d.style.cssText = "position:fixed;left:-9999px;top:0"; document.body.appendChild(d);
    const r = document.createRange(); r.selectNodeContents(d); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const ok = document.execCommand("copy"); s.removeAllRanges(); d.remove(); return ok;
  }
}
async function copyText(s) { try { await navigator.clipboard.writeText(s); return true; } catch (e) { const t = document.createElement("textarea"); t.value = s; t.style.cssText = "position:fixed;left:-9999px"; document.body.appendChild(t); t.select(); const ok = document.execCommand("copy"); t.remove(); return ok; } }
function printBlocks(bs, title) {
  const f = document.createElement("iframe"); f.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0"; document.body.appendChild(f);
  const d = f.contentDocument; d.open(); d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:letter;margin:0.75in}body{margin:0}</style></head><body>${toHtml(bs)}</body></html>`); d.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 60000); }, 250);
}
const fileBase = (m) => (m.title || "Document summary").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "Document summary";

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
const PH = [["today", "Today's date"], ["client_name", "Person the document is about"], ["doc_label", "What the document is"], ["issuer", "Issued by (name, title, organization)"], ["issuer_name", "Signer's name"], ["issuer_org", "Issuing organization"], ["issue_date", "Date issued"], ["expiry_date", "Valid until"], ["dob_line", "', born <date>' if known"], ["key_details", "Key details as a list"], ["summary", "What the document contains, as a list"], ["missing_items", "IRCC items missing or unclear, as a list"], ["concerns", "Points to watch, as a list"], ["client_status", "All in order / what's missing, in plain words"], ["signer_block", "Your name, title and organization"], ["signer_name", "Your name"], ["signer_title", "Your title"], ["signer_org", "Your organization"]];
const LS_T = "wp_docsum_templates", LS_S = "wp_docsum_signer";
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const allTemplates = () => TEMPLATES.concat(lsGet(LS_T, []).map((t) => ({ ...t, custom: 1 })));
function values(m) {
  const r = m.r, sg = lsGet(LS_S, {}), list = (a) => (a.length ? a.map((x) => `- ${x}`).join("\n") : "- [none]");
  const missing = [];
  const ircc = m.sections.find((s) => s.h === "IRCC check");
  if (ircc) for (const row of ircc.rows) if (row[2] !== "met") missing.push(`${row[0]}${/—/.test(row[1]) ? ` (${row[1].split("—").slice(1).join("—").trim()})` : ""}`);
  const det = m.sections.find((s) => s.h === "Key details"), sum = m.sections.find((s) => s.h === "What the document contains"), con = m.sections.find((s) => s.h === "Points to watch");
  const dates = m.sections.find((s) => s.h === "Dates and validity");
  const issues = missing.concat((dates ? dates.bullets : []).filter((b) => /EXPIRED|under 6 months|fails|don't match|differ|old/i.test(b)));
  const who = r.person.full_name || r.issued_to || "";
  const issuer = [r.issued_by.name, r.issued_by.title, r.issued_by.organization].filter(Boolean).join(", ");
  return {
    today: fmtD(isoDay(TODAY())), client_name: who, doc_label: r.doc_label, issuer, issuer_name: r.issued_by.name || "", issuer_org: r.issued_by.organization || "",
    issue_date: r.issue_date ? fmtD(r.issue_date) : "", expiry_date: r.expiry_date ? fmtD(r.expiry_date) : "", dob_line: r.person.date_of_birth ? `, born ${fmtD(r.person.date_of_birth)}` : "",
    key_details: list((det ? det.rows : []).map((x) => `${x[0]}: ${x[1]}`)),
    summary: list(sum ? sum.bullets : []), missing_items: list(missing), concerns: list((con ? con.bullets : []).concat(missing)),
    client_status: issues.length ? `Before we can use it, please note:\n${list(issues)}` : "Everything we need is in this document. No changes are needed.",
    signer_name: sg.name || "", signer_title: sg.title || "", signer_org: sg.org || "", signer_block: [sg.name, sg.title, sg.org, sg.contact].filter(Boolean).join("\n"),
  };
}
function fill(body, v) { return String(body).replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k) => (k in v ? (v[k] || `[${k.replace(/_/g, " ")}]`) : m)).replace(/\n{3,}/g, "\n\n"); }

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
const css = `
.ds{display:flex;flex-direction:column;gap:16px}
.ds-note{font-size:.82rem;color:var(--muted);margin:0}
.ds-priv{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line);background:var(--accent-soft);border-radius:12px;padding:10px 14px;font-size:.84rem}
.ds-sec{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px}
.ds-sec>h3{font-family:var(--display);font-size:1.02rem;margin:0;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
.ds-drop{border:2px dashed var(--line);border-radius:14px;padding:24px 16px;text-align:center;display:flex;flex-direction:column;gap:8px;align-items:center;background:var(--bg);cursor:pointer}
.ds-drop.on{border-color:var(--accent);background:var(--accent-soft)}
.ds-drop b{font-family:var(--display);font-size:1.1rem}
.ds-file{font-weight:600;color:var(--fg)}
.ds-row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}
.ds-row label{display:flex;flex-direction:column;gap:4px;font-size:.8rem;color:var(--muted);flex:1 1 220px}
.ds-row select,.ds-row input,.ds textarea{font:inherit;font-size:.9rem;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--fg)}
.ds textarea{width:100%;box-sizing:border-box;resize:vertical;min-height:90px;line-height:1.45}
.ds-btn{font:inherit;font-weight:600;font-size:.86rem;padding:9px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer}
.ds-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.ds-btn.s{padding:6px 12px;font-size:.8rem}
.ds-btn[disabled]{opacity:.5;cursor:default}
.ds-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ds-err{color:#b3412e;font-weight:600;font-size:.86rem}
.ds-ok{color:#11603b;font-weight:600;font-size:.84rem}
.ds-hide{display:none!important}
.ds-steps{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
.ds-steps span{font-size:.78rem;border:1px solid var(--line);border-radius:999px;padding:4px 10px;background:var(--surface);color:var(--muted)}
.ds-steps span.on{color:var(--fg);border-color:var(--accent)}.ds-steps span.ok{color:#11603b;border-color:#9fd4b8;background:#eaf7f0}
.ds-sess{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.ds-sess button{font:inherit;font-size:.78rem;border:1px solid var(--line);border-radius:999px;padding:4px 10px;background:var(--surface);color:var(--fg);cursor:pointer;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ds-sess button[aria-pressed=true]{border-color:var(--accent);background:var(--accent-soft)}
.ds-doc{background:#fff;color:#1a1a1f;border:1px solid var(--line);border-radius:10px;padding:22px 26px;font-family:Calibri,Arial,sans-serif;line-height:1.4}
.ds-doc h2{font-size:1.35rem;margin:0 0 2px}
.ds-doc .sub{font-size:.78rem;color:#666;margin:0 0 10px}
.ds-doc h4{font-size:1rem;color:#1f3a5f;margin:16px 0 6px}
.ds-doc table{border-collapse:collapse;width:100%;font-size:.9rem}
.ds-doc th,.ds-doc td{border:1px solid #c9ccd3;padding:5px 8px;text-align:left;vertical-align:top}
.ds-doc th{width:32%;background:#f3f5f8;font-weight:700}
.ds-doc td.x,.ds-doc li .x{border:0;width:22px;padding:0 0 0 4px}
.ds-doc ul{margin:4px 0 4px 20px;padding:0;font-size:.9rem}
.ds-doc li{margin:3px 0}
.ds-doc [contenteditable]{outline:none;border-radius:3px}
.ds-doc [contenteditable]:hover{background:#fffbe6}.ds-doc [contenteditable]:focus{background:#fff6cc}
.ds-doc tr.met td:nth-child(2){color:#11603b}.ds-doc tr.missing td:nth-child(2){color:#b3412e;font-weight:600}.ds-doc tr.unclear td:nth-child(2){color:#8a5a00}
.ds-del{border:0;background:none;color:#aaa;cursor:pointer;font-size:1rem;line-height:1;padding:2px 4px;visibility:hidden}
.ds-doc tr:hover .ds-del,.ds-doc li:hover .ds-del{visibility:visible}.ds-del:hover{color:#b3412e}
.ds-plain{white-space:pre-wrap;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.82rem;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:12px;max-height:420px;overflow:auto;margin:0}
.ds-ph{display:flex;flex-wrap:wrap;gap:6px}
.ds-ph code{font-size:.74rem;border:1px solid var(--line);border-radius:6px;padding:2px 6px;background:var(--bg);cursor:pointer}
.ds-tl{display:flex;flex-direction:column;gap:6px}
.ds-tl div{display:flex;gap:8px;align-items:center;font-size:.86rem;border-bottom:1px solid var(--line);padding:6px 0}
.ds-tl div span{flex:1}
`;
function shell() {
  return `<style>${css}</style>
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
function docHtml(m) {
  const ce = (p, s) => ` contenteditable="true" spellcheck="false" data-p="${p}">${esc(s)}`;
  return `<div class="ds-doc" id="dsDoc"><h2${ce("title", m.title)}</h2><p class="sub"${ce("sub", m.sub)}</p>${m.sections.map((s, i) => `
    <h4${ce(`s.${i}.h`, s.h)}</h4>${s.rows ? `<table>${s.rows.map((r, j) => `<tr class="${r[2] || ""}"><th${ce(`s.${i}.r.${j}.0`, r[0])}</th><td${ce(`s.${i}.r.${j}.1`, r[1])}</td><td class="x"><button class="ds-del" type="button" data-del="${i}.r.${j}" title="Remove this line">×</button></td></tr>`).join("")}</table>` : ""}${s.bullets ? `<ul>${s.bullets.map((b, j) => `<li><span${ce(`s.${i}.b.${j}`, b)}</span> <button class="ds-del" type="button" data-del="${i}.b.${j}" title="Remove this line">×</button></li>`).join("")}</ul>` : ""}`).join("")}</div>`;
}
function draw() {
  const out = ROOT.querySelector("#dsOut"); ROOT.querySelector("#dsSess").innerHTML = sessHtml();
  if (!M) { out.innerHTML = ""; return; }
  const tpls = allTemplates(), sg = lsGet(LS_S, {});
  out.innerHTML = `<section class="ds-sec"><h3>Summary <span class="ds-note" style="font-weight:500">${esc(M.meta.kind)} · click any line to edit it · × removes a line</span></h3>
    <div class="ds-acts"><button type="button" class="ds-btn" data-a="copy">Copy for Word</button><button type="button" class="ds-btn g" data-a="text">Copy plain text</button><button type="button" class="ds-btn g" data-a="docx">Download Word</button><button type="button" class="ds-btn g" data-a="pdf">Download PDF</button><button type="button" class="ds-btn g" data-a="print">Print</button><button type="button" class="ds-btn g" data-a="plain">Show as plain text</button><span class="ds-ok" id="dsMsg"></span></div>
    ${docHtml(M)}
    <pre class="ds-plain ds-hide" id="dsPlain"></pre>
    <label class="ds-note">Your notes (added at the end of the summary)<textarea id="dsNotes" placeholder="Anything to add for the file…">${esc(M.notes)}</textarea></label>
    <p class="ds-note">${esc(M.r.ircc_rule || "")}${M.r.ircc_rule ? " " : ""}The summary is read by AI from the document: check names, numbers and dates against the original before relying on them.</p>
  </section>
  <section class="ds-sec" id="dsLetter"><h3>Letter from a template <span class="ds-note" style="font-weight:500">Filled from this summary · edit before sending</span></h3>
    <div class="ds-row"><label style="flex:2 1 320px">Template<select id="dsTpl">${tpls.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}${t.custom ? " (yours)" : ""}</option>`).join("")}</select></label>
      <label>Your name<input id="dsSgN" value="${esc(sg.name || "")}" placeholder="Signer name"></label><label>Title<input id="dsSgT" value="${esc(sg.title || "")}" placeholder="e.g. File Processing Lead"></label></div>
    <div class="ds-row"><label>Organization<input id="dsSgO" value="${esc(sg.org || "")}" placeholder="e.g. WorkerPool Data Entry"></label><label>Contact line<input id="dsSgC" value="${esc(sg.contact || "")}" placeholder="phone · email (optional)"></label></div>
    <div class="ds-acts"><button type="button" class="ds-btn" id="dsMake">Generate letter</button><button type="button" class="ds-btn g" id="dsManage">Manage templates</button></div>
    <div id="dsLet" class="ds-hide" style="display:flex;flex-direction:column;gap:10px"><textarea id="dsLetText" style="min-height:340px;font-family:Calibri,Arial,sans-serif;font-size:.95rem"></textarea>
      <div class="ds-acts"><button type="button" class="ds-btn" data-l="copy">Copy for Word</button><button type="button" class="ds-btn g" data-l="text">Copy plain text</button><button type="button" class="ds-btn g" data-l="docx">Download Word</button><button type="button" class="ds-btn g" data-l="pdf">Download PDF</button><button type="button" class="ds-btn g" data-l="print">Print</button><span class="ds-ok" id="dsLMsg"></span></div></div>
    <div id="dsMan" class="ds-hide" style="display:flex;flex-direction:column;gap:10px"></div>
  </section>`;
}
function flash(id, s, bad) { const el = ROOT.querySelector(id); if (!el) return; el.className = bad ? "ds-err" : "ds-ok"; el.textContent = s; clearTimeout(el._t); el._t = setTimeout(() => (el.textContent = ""), 3500); }
function setPath(p, v) {
  if (p === "title") M.title = v; else if (p === "sub") M.sub = v;
  else { const a = p.split("."), s = M.sections[+a[1]]; if (a[2] === "h") s.h = v; else if (a[2] === "r") s.rows[+a[3]][+a[4]] = v; else if (a[2] === "b") s.bullets[+a[3]] = v; }
}
async function exp(kind, bs, name, msg) {
  try {
    if (kind === "copy") flash(msg, (await copyRich(bs)) ? "Copied — paste into Word or an email." : "Couldn't copy.", false);
    else if (kind === "text") flash(msg, (await copyText(toText(bs))) ? "Plain text copied." : "Couldn't copy.");
    else if (kind === "docx") { download(toDocx(bs), name + ".docx"); flash(msg, "Word file downloaded."); }
    else if (kind === "pdf") { const r = await toPdf(bs); download(r.blob, name + ".pdf"); flash(msg, r.lost ? "PDF downloaded. Some non-Latin characters show as ? — use Print → Save as PDF for those." : "PDF downloaded.", r.lost); }
    else if (kind === "print") printBlocks(bs, name);
  } catch (e) { console.error(e); flash(msg, "Couldn't do that: " + e.message, true); }
}
function manageHtml() {
  const mine = lsGet(LS_T, []);
  return `<div class="ds-tl">${allTemplates().map((t) => `<div><span>${esc(t.name)}${t.custom ? "" : ' <small class="ds-note">built-in</small>'}</span>${t.custom ? `<button type="button" class="ds-btn g s" data-te="${esc(t.id)}">Edit</button><button type="button" class="ds-btn g s" data-tdel="${esc(t.id)}">Delete</button>` : `<button type="button" class="ds-btn g s" data-tcopy="${esc(t.id)}">Copy to edit</button>`}</div>`).join("")}</div>
    <div class="ds-row"><label style="flex:1 1 100%">Template name<input id="dsTN" maxlength="120" placeholder="e.g. Employer letter request — BC PNP"></label></div>
    <textarea id="dsTB" style="min-height:220px" placeholder="Write the letter. Click a placeholder below to insert it where the cursor is."></textarea>
    <div class="ds-ph">${PH.map(([k, d]) => `<code data-ph="${k}" title="${esc(d)}">{{${k}}}</code>`).join("")}</div>
    <div class="ds-acts"><button type="button" class="ds-btn" id="dsTSave">Save template</button><button type="button" class="ds-btn g" id="dsTClear">Clear</button><span class="ds-ok" id="dsTMsg"></span><span class="ds-note">${mine.length} of your own · saved in this browser only (no client data)</span></div>`;
}
let EDIT_T = null;
function onClick(e) {
  const t = e.target;
  const ss = t.closest("[data-sess]"); if (ss) { const s = SESS.find((x) => x.id === +ss.dataset.sess); if (s) { M = s.m; draw(); } return; }
  if (!M) return;
  const d = t.closest("[data-del]"); if (d) { const [i, k, j] = d.dataset.del.split("."), s = M.sections[+i]; (k === "r" ? s.rows : s.bullets).splice(+j, 1); const y = scrollY; draw(); scrollTo(0, y); return; }
  const a = t.closest("[data-a]");
  if (a) {
    if (a.dataset.a === "plain") { const p = ROOT.querySelector("#dsPlain"), on = p.classList.toggle("ds-hide"); p.textContent = toText(blocks(M)); a.textContent = on ? "Show as plain text" : "Hide plain text"; return; }
    return exp(a.dataset.a, blocks(M), fileBase(M), "#dsMsg");
  }
  const l = t.closest("[data-l]");
  if (l) { const tp = allTemplates().find((x) => x.id === ROOT.querySelector("#dsTpl").value); return exp(l.dataset.l, letterBlocks(tp ? tp.name : "Letter", ROOT.querySelector("#dsLetText").value), ((tp ? tp.name : "Letter").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").slice(0, 60).trim() + " - " + fileBase(M).slice(0, 50)), "#dsLMsg"); }
  if (t.id === "dsMake") { saveSigner(); const tp = allTemplates().find((x) => x.id === ROOT.querySelector("#dsTpl").value); if (!tp) return; const box = ROOT.querySelector("#dsLet"); box.classList.remove("ds-hide"); ROOT.querySelector("#dsLetText").value = fill(tp.body, values(M)); return; }
  if (t.id === "dsManage") { const m = ROOT.querySelector("#dsMan"); if (m.classList.toggle("ds-hide")) return; m.innerHTML = manageHtml(); EDIT_T = null; return; }
  const ph = t.closest("[data-ph]"); if (ph) { const ta = ROOT.querySelector("#dsTB"), s = ta.selectionStart ?? ta.value.length, ins = `{{${ph.dataset.ph}}}`; ta.value = ta.value.slice(0, s) + ins + ta.value.slice(ta.selectionEnd ?? s); ta.focus(); ta.selectionStart = ta.selectionEnd = s + ins.length; return; }
  const te = t.closest("[data-te]"), tc = t.closest("[data-tcopy]"), td = t.closest("[data-tdel]");
  if (te || tc) { const tp = allTemplates().find((x) => x.id === (te || tc).dataset[te ? "te" : "tcopy"]); EDIT_T = te ? tp.id : null; ROOT.querySelector("#dsTN").value = te ? tp.name : tp.name + " (my version)"; ROOT.querySelector("#dsTB").value = tp.body; ROOT.querySelector("#dsTN").focus(); return; }
  if (td) { if (!confirm("Delete this template?")) return; lsSet(LS_T, lsGet(LS_T, []).filter((x) => x.id !== td.dataset.tdel)); refreshTpl(); return; }
  if (t.id === "dsTClear") { EDIT_T = null; ROOT.querySelector("#dsTN").value = ""; ROOT.querySelector("#dsTB").value = ""; return; }
  if (t.id === "dsTSave") {
    const name = ROOT.querySelector("#dsTN").value.trim(), body = ROOT.querySelector("#dsTB").value;
    if (!name || !body.trim()) return flash("#dsTMsg", "Give the template a name and some text.", true);
    const mine = lsGet(LS_T, []);
    if (EDIT_T) { const x = mine.find((y) => y.id === EDIT_T); if (x) { x.name = name; x.body = body; } } else mine.push({ id: "my-" + Date.now().toString(36), name, body });
    lsSet(LS_T, mine); EDIT_T = null; refreshTpl(); flash("#dsTMsg", "Template saved.");
  }
}
function refreshTpl() { const sel = ROOT.querySelector("#dsTpl"), v = sel.value; sel.innerHTML = allTemplates().map((t) => `<option value="${esc(t.id)}">${esc(t.name)}${t.custom ? " (yours)" : ""}</option>`).join(""); if ([...sel.options].some((o) => o.value === v)) sel.value = v; const m = ROOT.querySelector("#dsMan"); if (!m.classList.contains("ds-hide")) m.innerHTML = manageHtml(); }
function saveSigner() { lsSet(LS_S, { name: ROOT.querySelector("#dsSgN").value.trim(), title: ROOT.querySelector("#dsSgT").value.trim(), org: ROOT.querySelector("#dsSgO").value.trim(), contact: ROOT.querySelector("#dsSgC").value.trim() }); }
function onInput(e) {
  const t = e.target;
  if (t.dataset && t.dataset.p && M) { setPath(t.dataset.p, t.innerText.replace(/\n+$/, "").trim()); const p = ROOT.querySelector("#dsPlain"); if (p && !p.classList.contains("ds-hide")) p.textContent = toText(blocks(M)); }
  if (t.id === "dsNotes" && M) M.notes = t.value;
}
function onPaste(e) { // keep pasted text plain inside the summary
  if (!e.target.closest || !e.target.closest("[contenteditable]")) return;
  e.preventDefault(); document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain"));
}
function mount(body) {
  ROOT = document.createElement("div"); ROOT.className = "ds"; ROOT.innerHTML = shell();
  body.innerHTML = ""; body.appendChild(ROOT);
  const drop = ROOT.querySelector("#dsDrop"), file = ROOT.querySelector("#dsFile");
  file.onchange = () => { pick(file.files[0]); file.value = ""; };
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("on"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("on"); }));
  drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files; if (f.length > 1) ROOT.querySelector("#dsErr").textContent = "One document at a time: the first one was picked."; if (f[0]) pick(f[0]); });
  ROOT.querySelector("#dsGo").onclick = go;
  ROOT.addEventListener("click", onClick); ROOT.addEventListener("input", onInput); ROOT.addEventListener("paste", onPaste);
  ROOT.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.closest && e.target.closest(".ds-doc [contenteditable]") && !e.shiftKey) { e.preventDefault(); e.target.blur(); } });
  draw();
}
async function load(key, body) {
  KEY = key;
  if (ROOT && body.contains(ROOT)) return; // the console refreshes tabs every minute: keep what's on screen
  if (ROOT) { body.innerHTML = ""; body.appendChild(ROOT); return; }
  if (AI == null) AI = await fetch("/api/tools/doc-summary", { headers: { "x-admin-key": KEY } }).then((r) => r.json()).then((j) => (j.ok ? !!j.ai : null)).catch(() => null);
  mount(body);
}
function leave() { ROOT = null; M = null; SESS = []; PICK = null; KEY = ""; } // on lock: forget every document
window.WPDocSum = { load, leave, _test: { build, blocks, toText, toHtml, toDocx, toPdf, letterBlocks, mrzTd3, mrzCheck, dateChecks, values, fill, TEMPLATES, parseDate } };
})();
