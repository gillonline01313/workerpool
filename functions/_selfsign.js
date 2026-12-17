// WorkerPool Sign (admin → Sign a document): the admin console signs a document itself, in person, without sending it
// by email to anyone.
//
// How a signing works
//   upload (the browser turns Word, photos and PDFs into one PDF) → signer's name and email → a one-time code is
//   emailed and confirmed (no signing without it) → fields are placed (signature, initials, date, name, email, text,
//   checkbox) and the signature is drawn, typed or uploaded → consent → sign.
//   The server stamps the fields onto the original PDF. Unlike eSign envelopes, NO reference number or ID is printed on
//   the document's pages. Proof lives in a separate Certificate of Signature Authenticity with its own certificate
//   number (WPC-XXXX-XXXX-XXXX), the SHA-256 of the original and signed files, the signer's verified email, IP,
//   approximate location, device, times, the audit trail and an electronic seal (HMAC). Anyone can check a copy at
//   /esign/verify/ with the signed PDF (fingerprint match) or the certificate number.
//
// Every action is an event in selfsign_events; each event's hash covers the previous one (hash chain), so editing or
// removing an event is detected. The seal covers the certificate number, both file hashes, the certificate's hash and
// the chain as it stood when the certificate was issued.
//
// Tables are created automatically. Files go to the private RESUMES R2 bucket under selfsign/.
import { PDFDocument, StandardFonts, rgb } from "./_vendor/pdf-lib.js";
import { sha256hex } from "./_lib.js";
import { mapper, fitText, latin, b64bytes, pageSizes, sha256buf, hmac, now, clientIp, clientUa, clientGeo, fmtTime, mail, emailHtml, maskEmail, SITE, TZ } from "./_esign.js";

export const SS_BRAND = "WorkerPool Sign";
export const SS_MAX = 25 * 1024 * 1024;
export const SS_MAX_FIELDS = 400;
export const SS_TYPES = ["signature", "initials", "date", "name", "email", "text", "checkbox"];
export const DATE_FORMATS = { long: "December 17, 2026", short: "Dec 17, 2026", iso: "2026-12-17", dmy: "17/12/2026", mdy: "12/17/2026" };
export const CONSENT = "I agree that the electronic signature and initials I adopt here are the legal equivalent of my handwritten signature and initials on this document, that I am the person named, and that I sign it of my own free will.";

let ready = false;
export async function ensureSelfSign(env) {
  if (ready) return;
  for (const q of [
    `CREATE TABLE IF NOT EXISTS selfsign_docs (id TEXT PRIMARY KEY, title TEXT, file_names TEXT, pages INTEGER DEFAULT 0, page_sizes TEXT,
      orig_key TEXT, orig_sha TEXT, orig_size INTEGER, status TEXT DEFAULT 'draft',
      signer_name TEXT, signer_email TEXT, signer_title TEXT, otp_hash TEXT, otp_expires TEXT, otp_tries INTEGER DEFAULT 0, otp_sent_at TEXT, otp_count INTEGER DEFAULT 0,
      verified_at TEXT, sess_hash TEXT, sess_expires TEXT,
      signed_at TEXT, tz TEXT, ip TEXT, ua TEXT, geo TEXT, sig_kind TEXT, init_kind TEXT, sig_png TEXT, init_png TEXT, fields TEXT,
      cert_no TEXT, signed_key TEXT, signed_sha TEXT, signed_size INTEGER, cert_key TEXT, cert_sha TEXT, seal TEXT, sealed_hash TEXT, last_hash TEXT,
      revoked_at TEXT, revoke_reason TEXT, created TEXT, updated TEXT)`,
    `CREATE INDEX IF NOT EXISTS selfsign_created ON selfsign_docs (created)`,
    `CREATE INDEX IF NOT EXISTS selfsign_signed_sha ON selfsign_docs (signed_sha)`,
    `CREATE INDEX IF NOT EXISTS selfsign_cert_sha ON selfsign_docs (cert_sha)`,
    `CREATE INDEX IF NOT EXISTS selfsign_cert_no ON selfsign_docs (cert_no)`,
    `CREATE TABLE IF NOT EXISTS selfsign_events (id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id TEXT NOT NULL, actor TEXT, action TEXT, detail TEXT,
      ip TEXT, ua TEXT, geo TEXT, at TEXT, hash TEXT)`,
    `CREATE INDEX IF NOT EXISTS selfsign_events_doc ON selfsign_events (doc_id, id)`,
    // signature and initials kept per signer email for next time; only handed out after that email is verified again
    `CREATE TABLE IF NOT EXISTS selfsign_saved (email TEXT PRIMARY KEY, name TEXT, sig_png TEXT, init_png TEXT, sig_kind TEXT, init_kind TEXT, created TEXT, updated TEXT, uses INTEGER DEFAULT 0)`,
  ]) await env.DB.prepare(q).run();
  ready = true;
}

/* ---------------- small helpers ---------------- */
export const docId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 20);
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
export function certNumber() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  const s = [...b].map((x) => ALPHA[x % ALPHA.length]).join("");
  return `WPC-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}
export const normCert = (s) => {
  const t = String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = t.startsWith("WPC") ? t.slice(3) : t;
  return body.length === 12 ? `WPC-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}` : "";
};
export const otpHash = (env, id, code) => hmac(env, `selfsign-otp|${id}|${code}`);
export const sessHash = (env, id, tok) => hmac(env, `selfsign-sess|${id}|${tok}`);

export function fmtDateAs(iso, tz, fmt) {
  const d = new Date(iso), zone = tz || TZ;
  const part = (o) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, ...o }).format(d);
  const y = part({ year: "numeric" }), m = part({ month: "2-digit" }), day = part({ day: "2-digit" });
  if (fmt === "iso") return `${y}-${m}-${day}`;
  if (fmt === "dmy") return `${day}/${m}/${y}`;
  if (fmt === "mdy") return `${m}/${day}/${y}`;
  if (fmt === "short") return new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "short", day: "numeric" }).format(d);
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "long", day: "numeric" }).format(d);
}

/* ---------------- audit trail (hash chain) ---------------- */
export async function ssLog(env, d, { actor = "", action, detail = "", request = null }) {
  const row = await env.DB.prepare(`SELECT hash FROM selfsign_events WHERE doc_id = ?1 ORDER BY id DESC LIMIT 1`).bind(d.id).first();
  const prev = row ? row.hash : "0".repeat(64);
  const at = now(), ip = request ? clientIp(request) : "", ua = request ? clientUa(request) : "", geo = request ? clientGeo(request) : "";
  const hash = await sha256hex([prev, d.id, at, actor, action, detail, ip, ua, geo].join("|"));
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO selfsign_events (doc_id, actor, action, detail, ip, ua, geo, at, hash) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)`)
      .bind(d.id, actor, action, detail, ip, ua, geo, at, hash),
    env.DB.prepare(`UPDATE selfsign_docs SET last_hash = ?1, updated = ?2 WHERE id = ?3`).bind(hash, at, d.id),
  ]);
  d.last_hash = hash;
  return hash;
}
export async function ssChain(env, id, upTo = null) {
  const ev = (await env.DB.prepare(`SELECT * FROM selfsign_events WHERE doc_id = ?1 ORDER BY id`).bind(id).all()).results;
  let prev = "0".repeat(64), sealedSeen = !upTo;
  for (const x of ev) {
    const h = await sha256hex([prev, x.doc_id, x.at, x.actor || "", x.action || "", x.detail || "", x.ip || "", x.ua || "", x.geo || ""].join("|"));
    if (h !== x.hash) return { ok: false, at: x.id, count: ev.length };
    if (upTo && h === upTo) sealedSeen = true;
    prev = h;
  }
  return { ok: sealedSeen, count: ev.length, last: prev };
}
export const sealOf = (env, d) => hmac(env, ["selfsign-seal", d.id, d.cert_no, d.orig_sha, d.signed_sha, d.cert_sha, d.sealed_hash].join("|"));

/* ---------------- emails ---------------- */
export async function sendCode(env, d, code) {
  const text = `Your WorkerPool signing code is ${code}\n\nYou (${d.signer_name}) are about to sign "${d.title}". Enter this code to confirm your email address before signing. It works for 10 minutes.\n\nIf you didn't ask for this, ignore this email: nothing will be signed.`;
  const html = emailHtml({ heading: `Your signing code: ${code}`,
    lines: [`Hello ${escH(d.signer_name)},`, `You are about to sign <b>${escH(d.title)}</b>. Enter this code to confirm your email address before signing:`,
      `<span style="font-size:30px;font-weight:700;letter-spacing:6px;font-family:Consolas,Menlo,monospace">${code}</span>`, "The code works for 10 minutes."],
    foot: ["If you didn't ask for this, ignore this email: nothing will be signed.", "Never share this code with anyone who calls or messages you."] });
  return mail(env, { to: d.signer_email, subject: `${code} is your WorkerPool signing code`, text, html, fromName: "WorkerPool" });
}
const escH = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const toB64 = (bytes) => { let s = ""; const c = 0x8000; for (let i = 0; i < bytes.length; i += c) s += String.fromCharCode(...bytes.subarray(i, i + c)); return btoa(s); };
export const safeName = (t) => (latin(t).replace(/[^\w .()-]/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "document");

export async function sendCopy(env, d, to, signedBytes, certBytes, note = "") {
  const verify = `${SITE(env)}/esign/verify/`;
  const text = `"${d.title}" was signed by ${d.signer_name} on ${fmtTime(d.signed_at, d.tz)}.\n${note ? `\n${note}\n` : ""}\nAttached: the signed document and its Certificate of Signature Authenticity.\n\nCertificate number: ${d.cert_no}\nAnyone can confirm the signed copy is genuine and unchanged at ${verify} (upload the signed PDF or enter the certificate number).`;
  const html = emailHtml({ heading: `Signed: ${d.title}`,
    lines: [`<b>${escH(d.title)}</b> was signed by <b>${escH(d.signer_name)}</b> on ${escH(fmtTime(d.signed_at, d.tz))}.`, ...(note ? [`<i>${escH(note)}</i>`] : []),
      "Attached: the signed document and its Certificate of Signature Authenticity. Keep them together.",
      `Certificate number: <b style="font-family:Consolas,Menlo,monospace">${escH(d.cert_no)}</b>`],
    button: "VERIFY A COPY", link: verify,
    foot: ["Upload the signed PDF or enter the certificate number on the verify page. A match means the file hasn't changed by a single byte since it was signed."] });
  const base = safeName(d.title);
  return mail(env, { to, subject: `Signed: ${d.title}`, text, html, fromName: "WorkerPool",
    attachments: [{ filename: `${base} (signed).pdf`, content: toB64(signedBytes) }, { filename: `${base} - certificate ${d.cert_no}.pdf`, content: toB64(certBytes) }] });
}

/* ---------------- PDF: stamp fields (no ID on the pages) ---------------- */
const INK = rgb(0.07, 0.1, 0.18), GREY = rgb(0.4, 0.42, 0.45), LINE = rgb(0.8, 0.83, 0.85), TEAL = rgb(0.14, 0.32, 0.29), GOLD = rgb(0.91, 0.64, 0.09);

export async function stampSigned(env, d, fields) {
  const orig = await env.RESUMES.get(d.orig_key);
  if (!orig) throw new Error("The original document is missing from storage.");
  const doc = await PDFDocument.load(await orig.arrayBuffer());
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const sig = d.sig_png ? await doc.embedPng(b64bytes(d.sig_png)) : null;
  const ini = d.init_png ? await doc.embedPng(b64bytes(d.init_png)) : null;
  const pages = doc.getPages();
  for (const f of fields) {
    const page = pages[f.page];
    if (!page) continue;
    const m = mapper(page);
    const X = f.x * m.Dw, Y = f.y * m.Dh, w = f.w * m.Dw, h = f.h * m.Dh;
    const line = (x1, y1, x2, y2, t = 0.6) => page.drawLine({ start: m.pt(x1, y1), end: m.pt(x2, y2), thickness: t, color: INK });
    if (f.type === "signature" || f.type === "initials") {
      const im = f.type === "signature" ? sig : ini || sig;
      if (!im) continue;
      const s = Math.min(w / im.width, h / im.height), iw = im.width * s, ih = im.height * s;
      const ix = X + (f.type === "initials" ? (w - iw) / 2 : 0), iy = Y + (h - ih) / 2;
      const a = m.pt(ix, iy + ih);
      page.drawImage(im, { x: a.x, y: a.y, width: iw, height: ih, rotate: m.rot });
      continue;
    }
    if (f.type === "checkbox") {
      const s = Math.min(w, h);
      line(X, Y, X + s, Y); line(X + s, Y, X + s, Y + s); line(X + s, Y + s, X, Y + s); line(X, Y + s, X, Y);
      if (f.value === "1") { line(X + s * 0.18, Y + s * 0.55, X + s * 0.42, Y + s * 0.8, 1.3); line(X + s * 0.42, Y + s * 0.8, X + s * 0.85, Y + s * 0.2, 1.3); }
      continue;
    }
    let val = f.type === "date" ? fmtDateAs(d.signed_at, d.tz, f.fmt) : f.type === "name" ? d.signer_name : f.type === "email" ? d.signer_email : f.value || "";
    val = latin(val);
    if (!val) continue;
    const size = fitText(helv, val, w - 2, Math.min(f.size || 11, h * 0.8));
    const a = m.pt(X + 1, Y + h / 2 + size * 0.35);
    page.drawText(val, { x: a.x, y: a.y, size, font: helv, color: INK, rotate: m.rot });
  }
  // Nothing visible is added. The file's own properties name the producer only.
  doc.setProducer(SS_BRAND); doc.setModificationDate(new Date(d.signed_at));
  if (!doc.getTitle()) doc.setTitle(latin(d.title || "Signed document"));
  return await doc.save();
}

/* ---------------- PDF: Certificate of Signature Authenticity ---------------- */
export async function buildCertificate(env, d, fields, events, signedSha) {
  const doc = await PDFDocument.create();
  const F = { helv: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold), obl: await doc.embedFont(StandardFonts.HelveticaOblique) };
  doc.setTitle(latin(`Certificate of Signature Authenticity ${d.cert_no}`)); doc.setProducer(SS_BRAND); doc.setCreator(SS_BRAND);
  doc.setSubject(latin(`Certificate ${d.cert_no} for "${d.title}"`)); doc.setCreationDate(new Date(d.signed_at));
  const W = 612, H = 792, M = 42;
  let page, y;
  const newPage = () => {
    page = doc.addPage([W, H]);
    page.drawRectangle({ x: 0, y: H - 34, width: W, height: 34, color: TEAL });
    page.drawRectangle({ x: 0, y: H - 37, width: W, height: 3, color: GOLD });
    page.drawText("WorkerPool", { x: M, y: H - 22, size: 12, font: F.bold, color: rgb(1, 1, 1) });
    page.drawText("Certificate of Signature Authenticity", { x: M + 74, y: H - 22, size: 9, font: F.helv, color: rgb(0.85, 0.93, 0.91) });
    const no = `No. ${d.cert_no}`; page.drawText(no, { x: W - M - F.bold.widthOfTextAtSize(no, 9), y: H - 22, size: 9, font: F.bold, color: rgb(1, 1, 1) });
    y = H - 60;
  };
  const need = (h) => { if (y - h < M + 24) newPage(); };
  const wrap = (text, font, size, width) => {
    const out = [];
    for (const para of latin(text).split(/\n/)) {
      let ln = "";
      for (const word of para.split(/\s+/)) {
        if (!word) continue;
        const t = ln ? ln + " " + word : word;
        if (font.widthOfTextAtSize(t, size) > width && ln) { out.push(ln); ln = word; } else ln = t;
        while (font.widthOfTextAtSize(ln, size) > width && ln.length > 8) { let k = ln.length; while (k > 1 && font.widthOfTextAtSize(ln.slice(0, k), size) > width) k--; out.push(ln.slice(0, k)); ln = ln.slice(k); }
      }
      out.push(ln);
    }
    return out;
  };
  const para = (text, { size = 8.5, font = F.helv, x = M, width = W - 2 * M, color = INK, gap = 3 } = {}) => {
    for (const l of wrap(text, font, size, width)) { need(size + 3); page.drawText(l, { x, y: y - size, size, font, color }); y -= size + 3; }
    y -= gap;
  };
  const heading = (t) => { need(52); y -= 8; page.drawText(latin(t), { x: M, y: y - 11, size: 11, font: F.bold, color: TEAL });
    page.drawLine({ start: { x: M, y: y - 15 }, end: { x: W - M, y: y - 15 }, thickness: 0.8, color: TEAL }); y -= 23; };
  const kv = (rows, colW = 160) => {
    for (const [k, v] of rows) {
      const L = wrap(k, F.helv, 8.5, colW - 8), R = wrap(v, F.bold, 8.5, W - 2 * M - colW), n = Math.max(L.length, R.length);
      need(n * 11.5 + 2);
      for (let i = 0; i < n; i++) { if (L[i]) page.drawText(L[i], { x: M, y: y - 8.5, size: 8.5, font: F.helv, color: GREY }); if (R[i]) page.drawText(R[i], { x: M + colW, y: y - 8.5, size: 8.5, font: F.bold, color: INK }); y -= 11.5; }
      y -= 2;
    }
  };
  const tzLabel = d.tz || TZ;
  newPage();
  page.drawText("Certificate of Signature Authenticity", { x: M, y: y - 22, size: 21, font: F.bold, color: INK }); y -= 32;
  para(`This certificate confirms that the document described below was signed electronically through WorkerPool by the person named, after that person proved control of their email address with a one-time code. The signed document carries no reference number on its pages: this certificate, its number and the fingerprints below are the proof that the signatures are genuine. Keep it with the signed document. Times are shown in ${tzLabel}.`, { color: GREY });

  // certificate box
  need(70);
  const bx = M, bw = W - 2 * M, bh = 58, by = y - bh;
  page.drawRectangle({ x: bx, y: by, width: bw, height: bh, borderColor: TEAL, borderWidth: 1.2, color: rgb(0.95, 0.98, 0.97) });
  page.drawText("CERTIFICATE NUMBER", { x: bx + 14, y: by + bh - 16, size: 7.5, font: F.bold, color: GREY });
  page.drawText(d.cert_no, { x: bx + 14, y: by + 14, size: 20, font: F.bold, color: TEAL });
  page.drawText("ISSUED", { x: bx + 300, y: by + bh - 16, size: 7.5, font: F.bold, color: GREY });
  page.drawText(latin(fmtTime(d.signed_at, d.tz)), { x: bx + 300, y: by + 30, size: 9.5, font: F.bold, color: INK });
  page.drawText(latin(`Verify at ${SITE(env).replace(/^https?:\/\//, "")}/esign/verify/`), { x: bx + 300, y: by + 14, size: 8, font: F.helv, color: GREY });
  y = by - 8;

  heading("Document");
  const files = (() => { try { return JSON.parse(d.file_names || "[]"); } catch { return []; } })();
  const cnt = (t) => fields.filter((f) => f.type === t).length;
  kv([
    ["Title", d.title || ""],
    ["File(s) uploaded", files.join(", ") || "Document"],
    ["Pages", String(d.pages)],
    ["Applied", `${cnt("signature")} signature(s), ${cnt("initials")} initial(s), ${cnt("date")} date(s), ${fields.length - cnt("signature") - cnt("initials") - cnt("date")} other field(s)`],
    ["Reference printed on pages", "None (by design). The document is identified by its SHA-256 fingerprint below."],
  ]);

  heading("Signer");
  need(96);
  const top = y;
  page.drawText(latin(d.signer_name), { x: M, y: y - 11, size: 12, font: F.bold, color: INK });
  if (d.signer_title) page.drawText(latin(d.signer_title), { x: M, y: y - 24, size: 8.5, font: F.helv, color: GREY });
  page.drawText(latin(d.signer_email), { x: M, y: y - (d.signer_title ? 36 : 24), size: 8.5, font: F.helv, color: GREY });
  const box = async (png, x, w, h, label) => {
    page.drawRectangle({ x, y: top - h - 2, width: w, height: h, borderColor: LINE, borderWidth: 0.6 });
    if (png) { const im = await doc.embedPng(b64bytes(png)); const s = Math.min((w - 10) / im.width, (h - 8) / im.height);
      page.drawImage(im, { x: x + (w - im.width * s) / 2, y: top - h - 2 + (h - im.height * s) / 2, width: im.width * s, height: im.height * s }); }
    page.drawText(label, { x, y: top - h - 12, size: 7, font: F.helv, color: GREY });
  };
  const kind = (k) => k === "typed" ? "typed, style chosen by signer" : k === "upload" ? "uploaded image of handwritten signature" : "drawn on screen by signer";
  if (d.sig_png) await box(d.sig_png, M + 200, 170, 50, latin(`Signature: ${kind(d.sig_kind)}`));
  if (d.init_png) await box(d.init_png, M + 390, 120, 50, latin(`Initials: ${kind(d.init_kind)}`));
  y = top - 70;
  kv([
    ["Identity check", `One-time code emailed to ${d.signer_email} and entered correctly (${fmtTime(d.verified_at, d.tz)})`],
    ["Signed", fmtTime(d.signed_at, d.tz)],
    ["IP address", d.ip || ""],
    ["Location (approximate)", d.geo || "Not available"],
    ["Device / browser", (d.ua || "").slice(0, 200)],
    ["Signer's agreement", `Accepted at signing: "${CONSENT}"`],
  ]);

  heading("Integrity and verification");
  kv([
    ["Original document SHA-256", d.orig_sha || ""],
    ["Signed document SHA-256", signedSha || ""],
    ["Audit trail hash (SHA-256 chain)", d.sealed_hash || d.last_hash || ""],
    ["Electronic seal", "Issued by WorkerPool over the certificate number, both fingerprints, this certificate and the audit trail. Checked on the verify page."],
    ["How to verify", `Open ${SITE(env)}/esign/verify/ and either upload the signed PDF (it never leaves your device: only its fingerprint is checked) or enter certificate number ${d.cert_no}.`],
  ]);
  para("A fingerprint match means the signed PDF is exactly the file WorkerPool produced when it was signed: not a single byte has changed. Editing, re-saving or printing the file to a new PDF changes its fingerprint. The audit trail is a hash chain: each event's hash includes the one before it, so changing or removing any event is detected.", { size: 7.5, color: GREY });

  heading("Audit trail");
  const cols = [M, M + 118, M + 300];
  need(14);
  ["Time", "Action", "IP address / location"].forEach((t, i) => page.drawText(t, { x: cols[i], y: y - 8, size: 7.5, font: F.bold, color: GREY }));
  y -= 13;
  for (const ev of events) {
    const A = wrap(ev.action + (ev.detail ? ` - ${ev.detail}` : ""), F.bold, 7.5, 176), C = wrap([ev.ip, ev.geo].filter(Boolean).join(" · "), F.helv, 7.5, W - M - cols[2]);
    const n = Math.max(1, A.length, C.length);
    need(n * 10 + 3);
    page.drawText(latin(fmtTime(ev.at, d.tz)), { x: cols[0], y: y - 7.5, size: 7, font: F.helv, color: INK });
    for (let i = 0; i < n; i++) {
      if (A[i]) page.drawText(A[i], { x: cols[1], y: y - 7.5 - i * 10, size: 7.5, font: i ? F.helv : F.bold, color: INK });
      if (C[i]) page.drawText(C[i], { x: cols[2], y: y - 7.5 - i * 10, size: 7.5, font: F.helv, color: GREY });
    }
    y -= n * 10 + 3;
  }
  const all = doc.getPages();
  all.forEach((p, i) => p.drawText(latin(`Certificate ${d.cert_no} · page ${i + 1} of ${all.length} · WorkerPool Canada · workerpool.ca`), { x: M, y: 22, size: 7, font: F.helv, color: GREY }));
  return await doc.save();
}

/* ---------------- public verification ---------------- */
export async function ssVerify(env, { sha, cert }) {
  let d = null, kind = "";
  if (sha) {
    d = await env.DB.prepare(`SELECT * FROM selfsign_docs WHERE signed_sha = ?1 OR cert_sha = ?1 OR (orig_sha = ?1 AND status != 'draft') LIMIT 1`).bind(sha).first();
    if (d) kind = d.signed_sha === sha ? "signed" : d.cert_sha === sha ? "certificate" : "original";
  } else if (cert) {
    d = await env.DB.prepare(`SELECT * FROM selfsign_docs WHERE cert_no = ?1 LIMIT 1`).bind(cert).first();
    if (d) kind = "number";
  }
  if (!d || d.status === "draft") return { ok: true, match: false };
  const chain = await ssChain(env, d.id, d.sealed_hash);
  const sealOk = !!d.seal && d.seal === await sealOf(env, d);
  return { ok: true, match: true, source: "selfsign", kind,
    doc: { cert_no: d.cert_no, title: d.title, pages: d.pages, signed_at: d.signed_at, status: d.status, revoked_at: d.revoked_at, revoke_reason: d.revoke_reason,
      signer: { name: d.signer_name, title: d.signer_title || "", email: maskEmail(d.signer_email), verified_at: d.verified_at } },
    chain: chain.ok, events: chain.count, seal: kind === "original" ? null : sealOk };
}
