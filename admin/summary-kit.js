/* Shared kit for the admin summary tabs (Doc summary, Link summary): dates, file readers, the editable summary
   view, exports (copy for Word, plain text, .docx, PDF, print) and the letter-from-a-template section.
   Everything runs in this browser tab. Your own templates and signer details are kept in localStorage
   (never client data); summaries themselves are never stored. */
(function () {
"use strict";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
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
function fill(body, v) { return String(body).replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k) => (k in v ? (v[k] || `[${k.replace(/_/g, " ")}]`) : m)).replace(/\n{3,}/g, "\n\n"); }

/* ---------------- editable summary view + letter section ----------------
   view(out, m, profile): draws model m into the element `out`.
   m = { title, sub, sections: [{ h, rows?: [[label, value, cls?]], bullets?: [] }], notes, kindNote, footNote }
   profile = { id, templates: [{id, name, body}], ph: [[key, help]], values(m) → {key: text}, lsKey } */
const LS_S = "wp_docsum_signer";
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const allTemplates = (pf) => pf.templates.concat(lsGet(pf.lsKey, []).map((t) => ({ ...t, custom: 1 })));
const signer = () => lsGet(LS_S, {});
const signerValues = () => { const sg = signer(); return { today: fmtD(isoDay(TODAY())), signer_name: sg.name || "", signer_title: sg.title || "", signer_org: sg.org || "", signer_block: [sg.name, sg.title, sg.org, sg.contact].filter(Boolean).join("\n") }; };
const SIGNER_PH = [["today", "Today's date"], ["signer_block", "Your name, title, organization and contact"], ["signer_name", "Your name"], ["signer_title", "Your title"], ["signer_org", "Your organization"]];
const fileBase = (m) => (m.title || "Summary").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "Summary";

function docHtml(m) {
  const ce = (p, s) => ` contenteditable="true" spellcheck="false" data-p="${p}">${esc(s)}`;
  return `<div class="ds-doc"><h2${ce("title", m.title)}</h2><p class="sub"${ce("sub", m.sub)}</p>${m.sections.map((s, i) => `
    <h4${ce(`s.${i}.h`, s.h)}</h4>${s.rows ? `<table>${s.rows.map((r, j) => `<tr class="${r[2] || ""}"><th${ce(`s.${i}.r.${j}.0`, r[0])}</th><td${ce(`s.${i}.r.${j}.1`, r[1])}</td><td class="x"><button class="ds-del" type="button" data-del="${i}.r.${j}" title="Remove this line">×</button></td></tr>`).join("")}</table>` : ""}${s.bullets ? `<ul>${s.bullets.map((b, j) => `<li><span${ce(`s.${i}.b.${j}`, b)}</span> <button class="ds-del" type="button" data-del="${i}.b.${j}" title="Remove this line">×</button></li>`).join("")}</ul>` : ""}`).join("")}</div>`;
}
const tplOptions = (pf) => allTemplates(pf).map((t) => `<option value="${esc(t.id)}">${esc(t.name)}${t.custom ? " (yours)" : ""}</option>`).join("");
function viewHtml(m, pf) {
  const sg = signer();
  return `<section class="ds-sec"><h3>Summary <span class="ds-note" style="font-weight:500">${esc(m.kindNote || "")}${m.kindNote ? " · " : ""}click any line to edit it · × removes a line</span></h3>
    <div class="ds-acts"><button type="button" class="ds-btn" data-a="copy">Copy for Word</button><button type="button" class="ds-btn g" data-a="text">Copy plain text</button><button type="button" class="ds-btn g" data-a="docx">Download Word</button><button type="button" class="ds-btn g" data-a="pdf">Download PDF</button><button type="button" class="ds-btn g" data-a="print">Print</button><button type="button" class="ds-btn g" data-a="plain">Show as plain text</button><span class="ds-ok" data-msg="a"></span></div>
    ${docHtml(m)}
    <pre class="ds-plain ds-hide" data-plain></pre>
    <label class="ds-note">Your notes (added at the end of the summary)<textarea data-notes placeholder="Anything to add for the file…">${esc(m.notes || "")}</textarea></label>
    <p class="ds-note">${esc(m.footNote || "")}</p>
  </section>
  <section class="ds-sec"><h3>Letter from a template <span class="ds-note" style="font-weight:500">Filled from this summary · edit before sending</span></h3>
    <div class="ds-row"><label style="flex:2 1 320px">Template<select data-tpl>${tplOptions(pf)}</select></label>
      <label>Your name<input data-sg="name" value="${esc(sg.name || "")}" placeholder="Signer name"></label><label>Title<input data-sg="title" value="${esc(sg.title || "")}" placeholder="e.g. File Processing Lead"></label></div>
    <div class="ds-row"><label>Organization<input data-sg="org" value="${esc(sg.org || "")}" placeholder="e.g. WorkerPool Data Entry"></label><label>Contact line<input data-sg="contact" value="${esc(sg.contact || "")}" placeholder="phone · email (optional)"></label></div>
    <div class="ds-acts"><button type="button" class="ds-btn" data-k="make">Generate letter</button><button type="button" class="ds-btn g" data-k="manage">Manage templates</button></div>
    <div data-let class="ds-hide" style="display:flex;flex-direction:column;gap:10px"><textarea data-lettext style="min-height:340px;font-family:Calibri,Arial,sans-serif;font-size:.95rem"></textarea>
      <div class="ds-acts"><button type="button" class="ds-btn" data-l="copy">Copy for Word</button><button type="button" class="ds-btn g" data-l="text">Copy plain text</button><button type="button" class="ds-btn g" data-l="docx">Download Word</button><button type="button" class="ds-btn g" data-l="pdf">Download PDF</button><button type="button" class="ds-btn g" data-l="print">Print</button><span class="ds-ok" data-msg="l"></span></div></div>
    <div data-man class="ds-hide" style="display:flex;flex-direction:column;gap:10px"></div>
  </section>`;
}
function manageHtml(pf) {
  const mine = lsGet(pf.lsKey, []);
  return `<div class="ds-tl">${allTemplates(pf).map((t) => `<div><span>${esc(t.name)}${t.custom ? "" : ' <small class="ds-note">built-in</small>'}</span>${t.custom ? `<button type="button" class="ds-btn g s" data-te="${esc(t.id)}">Edit</button><button type="button" class="ds-btn g s" data-tdel="${esc(t.id)}">Delete</button>` : `<button type="button" class="ds-btn g s" data-tcopy="${esc(t.id)}">Copy to edit</button>`}</div>`).join("")}</div>
    <div class="ds-row"><label style="flex:1 1 100%">Template name<input data-tn maxlength="120" placeholder="e.g. Employer letter request — BC PNP"></label></div>
    <textarea data-tb style="min-height:220px" placeholder="Write the letter. Click a placeholder below to insert it where the cursor is."></textarea>
    <div class="ds-ph">${pf.ph.concat(SIGNER_PH).map(([k, d]) => `<code data-ph="${k}" title="${esc(d)}">{{${k}}}</code>`).join("")}</div>
    <div class="ds-acts"><button type="button" class="ds-btn" data-k="tsave">Save template</button><button type="button" class="ds-btn g" data-k="tclear">Clear</button><span class="ds-ok" data-msg="t"></span><span class="ds-note">${mine.length} of your own · saved in this browser only (no client data)</span></div>`;
}
function flash(out, k, s, bad) { const el = out.querySelector(`[data-msg="${k}"]`); if (!el) return; el.className = bad ? "ds-err" : "ds-ok"; el.textContent = s; clearTimeout(el._t); el._t = setTimeout(() => (el.textContent = ""), 3500); }
function setPath(m, p, v) {
  if (p === "title") m.title = v; else if (p === "sub") m.sub = v;
  else { const a = p.split("."), s = m.sections[+a[1]]; if (a[2] === "h") s.h = v; else if (a[2] === "r") s.rows[+a[3]][+a[4]] = v; else if (a[2] === "b") s.bullets[+a[3]] = v; }
}
async function exp(out, kind, bs, name, k) {
  try {
    if (kind === "copy") flash(out, k, (await copyRich(bs)) ? "Copied — paste into Word or an email." : "Couldn't copy.");
    else if (kind === "text") flash(out, k, (await copyText(toText(bs))) ? "Plain text copied." : "Couldn't copy.");
    else if (kind === "docx") { download(toDocx(bs), name + ".docx"); flash(out, k, "Word file downloaded."); }
    else if (kind === "pdf") { const r = await toPdf(bs); download(r.blob, name + ".pdf"); flash(out, k, r.lost ? "PDF downloaded. Some non-Latin characters show as ? — use Print → Save as PDF for those." : "PDF downloaded.", r.lost); }
    else if (kind === "print") printBlocks(bs, name);
  } catch (e) { console.error(e); flash(out, k, "Couldn't do that: " + e.message, true); }
}
function view(out, m, pf) {
  out.innerHTML = viewHtml(m, pf); out._v = { m, pf, edit: null };
  if (out._kit) return; out._kit = 1;
  const q = (s) => out.querySelector(s);
  const saveSigner = () => { const o = {}; out.querySelectorAll("[data-sg]").forEach((i) => (o[i.dataset.sg] = i.value.trim())); lsSet(LS_S, o); };
  const refreshTpl = () => { const V = out._v, sel = q("[data-tpl]"), v = sel.value; sel.innerHTML = tplOptions(V.pf); if ([...sel.options].some((o) => o.value === v)) sel.value = v; const man = q("[data-man]"); if (!man.classList.contains("ds-hide")) man.innerHTML = manageHtml(V.pf); };
  const curTpl = () => allTemplates(out._v.pf).find((x) => x.id === q("[data-tpl]").value);
  out.addEventListener("click", (e) => {
    const V = out._v, m = V.m, t = e.target;
    const d = t.closest("[data-del]"); if (d) { const [i, k, j] = d.dataset.del.split("."), s = m.sections[+i]; (k === "r" ? s.rows : s.bullets).splice(+j, 1); const y = scrollY; view(out, m, V.pf); scrollTo(0, y); return; }
    const a = t.closest("[data-a]");
    if (a) { if (a.dataset.a === "plain") { const p = q("[data-plain]"), off = p.classList.toggle("ds-hide"); p.textContent = toText(blocks(m)); a.textContent = off ? "Show as plain text" : "Hide plain text"; return; } return exp(out, a.dataset.a, blocks(m), fileBase(m), "a"); }
    const l = t.closest("[data-l]");
    if (l) { const tp = curTpl(), nm = (tp ? tp.name : "Letter").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").slice(0, 60).trim() + " - " + fileBase(m).slice(0, 50); return exp(out, l.dataset.l, letterBlocks(nm, q("[data-lettext]").value), nm, "l"); }
    const k = t.closest("[data-k]") && t.closest("[data-k]").dataset.k;
    if (k === "make") { saveSigner(); const tp = curTpl(); if (!tp) return; q("[data-let]").classList.remove("ds-hide"); q("[data-lettext]").value = fill(tp.body, { ...V.pf.values(m), ...signerValues() }); return; }
    if (k === "manage") { const man = q("[data-man]"); if (man.classList.toggle("ds-hide")) return; man.innerHTML = manageHtml(V.pf); V.edit = null; return; }
    const ph = t.closest("[data-ph]"); if (ph) { const ta = q("[data-tb]"), s = ta.selectionStart ?? ta.value.length, ins = `{{${ph.dataset.ph}}}`; ta.value = ta.value.slice(0, s) + ins + ta.value.slice(ta.selectionEnd ?? s); ta.focus(); ta.selectionStart = ta.selectionEnd = s + ins.length; return; }
    const te = t.closest("[data-te]"), tc = t.closest("[data-tcopy]"), td = t.closest("[data-tdel]");
    if (te || tc) { const tp = allTemplates(V.pf).find((x) => x.id === (te ? te.dataset.te : tc.dataset.tcopy)); V.edit = te ? tp.id : null; q("[data-tn]").value = te ? tp.name : tp.name + " (my version)"; q("[data-tb]").value = tp.body; q("[data-tn]").focus(); return; }
    if (td) { if (!confirm("Delete this template?")) return; lsSet(V.pf.lsKey, lsGet(V.pf.lsKey, []).filter((x) => x.id !== td.dataset.tdel)); refreshTpl(); return; }
    if (k === "tclear") { V.edit = null; q("[data-tn]").value = ""; q("[data-tb]").value = ""; return; }
    if (k === "tsave") {
      const name = q("[data-tn]").value.trim(), body = q("[data-tb]").value;
      if (!name || !body.trim()) return flash(out, "t", "Give the template a name and some text.", true);
      const mine = lsGet(V.pf.lsKey, []);
      if (V.edit) { const x = mine.find((y) => y.id === V.edit); if (x) { x.name = name; x.body = body; } } else mine.push({ id: "my-" + Date.now().toString(36), name, body });
      lsSet(V.pf.lsKey, mine); V.edit = null; refreshTpl(); flash(out, "t", "Template saved.");
    }
  });
  out.addEventListener("input", (e) => {
    const t = e.target, m = out._v.m;
    if (t.dataset && t.dataset.p) { setPath(m, t.dataset.p, t.innerText.replace(/\n+$/, "").trim()); const p = q("[data-plain]"); if (p && !p.classList.contains("ds-hide")) p.textContent = toText(blocks(m)); }
    if (t.hasAttribute && t.hasAttribute("data-notes")) m.notes = t.value;
  });
  out.addEventListener("paste", (e) => { if (!e.target.closest || !e.target.closest("[contenteditable]")) return; e.preventDefault(); document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain")); });
  out.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && e.target.closest && e.target.closest(".ds-doc [contenteditable]")) { e.preventDefault(); e.target.blur(); } });
}
const list = (a) => (a && a.length ? a.map((x) => `- ${x}`).join("\n") : "- [none]");
const section = (m, h) => m.sections.find((s) => s.h === h);

window.WPSumKit = { esc, css, TODAY, isoDay, asDate, fmtD, addY, addMo, addD, days, span, ageAt, parseDate,
  openFile, pdfRead, blocks, toText, toHtml, toDocx, toPdf, letterBlocks, copyRich, copyText, printBlocks, download, fileBase, fill, list, section, view, lsGet, lsSet };
})();
