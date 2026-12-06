/* Admin → XFA editor. Opens dynamic XFA forms (IRCC IMM 5710, IMM 5257, IMM 5645, IMM 5406 …), shows every field as a
   clean web form, lets you edit and validate the answers, and saves the same PDF back with the new answers in it.

   How it works
   - The form's XFA packets are read with pdf-lib. The "template" packet describes the fields (captions, choices,
     required flags, lengths, date / number formats, repeating rows); the "datasets" packet holds the answers.
   - Fields are bound to the answers the way Adobe does it (normal binding by name, explicit "dataRef" bindings,
     repeating subforms by position), so what you edit here is what Adobe shows.
   - Saving writes ONLY a new copy of the datasets packet, appended to the end of the file as an incremental update
     (the same way Adobe Reader saves a filled form). Every byte of the original file stays exactly as it was, so
     IRCC's Reader-extension rights (/Perms /UR3) and any existing signatures stay valid.

   Security
   - Runs entirely in this browser tab. Nothing is uploaded, saved or logged; files are forgotten on Lock or reload.
   - Encrypted forms (IRCC forms are, with an empty open password) are decrypted only in memory; the new answers
     are encrypted with the same method and key on save. Forms that need an open password are refused.
   - Editing never executes the form's own JavaScript: the XML is only parsed as data. The form's scripts run only
     when the user presses "Run IRCC's Validate", and then inside admin/xfa-sandbox.js (opaque-origin iframe,
     CSP default-src 'none', worker with network/storage APIs removed, time limit). The read-only preview uses pdf.js with scripting off and eval disabled, links disabled.
   - XML with a DOCTYPE (entity tricks) is refused; every caption / value is shown as plain text, never as HTML.
   - Size limits stop huge or malicious files from freezing the console.

   Form logic: the show / hide / grey-out / required rules in the form's scripts are READ as data by a small parser
   (section 4b) and applied by the editor; the scripts themselves never run. Anything else (calculated totals, the
   2D barcodes) can't happen here. After saving, open the file in Adobe Acrobat Reader and click the form's own "Validate" button so
   the barcodes are rebuilt from the new answers, then save. */
(function () {
"use strict";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + " MB" : n >= 1e3 ? Math.round(n / 1e3) + " KB" : n + " bytes");
const baseName = (n) => String(n || "form").replace(/\.(pdf|xml)$/i, "").replace(/[\\/:*?"<>|]+/g, "_");
const MAX_FILE = 40e6, MAX_PACKET = 30e6;
let LIB = null;
const pdflib = () => (LIB ||= import("/assets/vendor/pdf-lib/pdf-lib.esm.min.js"));
function saveBlob(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
const latin1 = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
const unlatin1 = (u, a = 0, b = u.length) => { let s = ""; for (let i = a; i < b; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, Math.min(b, i + 0x8000))); return s; };
const concat = (parts) => { const n = parts.reduce((a, p) => a + p.length, 0), o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
const utf8 = (s) => new TextEncoder().encode(s);
const deutf8 = (u) => new TextDecoder("utf-8").decode(u);

/* ================= XML helpers (namespace-agnostic) ================= */
const kids = (el, ln) => { const r = []; for (let c = el && el.firstElementChild; c; c = c.nextElementSibling) if (!ln || c.localName === ln) r.push(c); return r; };
const kid = (el, ln) => { for (let c = el && el.firstElementChild; c; c = c.nextElementSibling) if (c.localName === ln) return c; return null; };
const txt = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
function parseXml(text, what) {
  if (text.length > MAX_PACKET) throw new Error(`the form's ${what} is too large to open safely`);
  if (/<!DOCTYPE/i.test(text.slice(0, 4096)) || /<!ENTITY/i.test(text)) throw new Error(`the form's ${what} contains a DOCTYPE / entity declaration, which is refused for safety`);
  const d = new DOMParser().parseFromString(text, "application/xml");
  if (d.getElementsByTagName("parsererror").length) throw new Error(`the form's ${what} isn't valid XML`);
  return d;
}
const NS_DATA = "http://www.xfa.org/schema/xfa-data/1.0/";
const pretty = (n) => String(n || "").replace(/_/g, " ").replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/\s+/g, " ").trim()
  .split(" ").map((w, i) => (/^[A-Z0-9]+$/.test(w) ? w : i ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(" ");

/* ================= 0. PDF encryption (standard security handler) =================
   IRCC forms are encrypted with an empty open password (the owner password only restricts changes, and allows
   filling the form). The file is decrypted here in memory to read it, and the new answers are encrypted the same
   way when saving, so the saved form keeps exactly the protection it came with. */
const MD5S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const MD5K = (() => { const k = new Int32Array(64); for (let i = 0; i < 64; i++) k[i] = (Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0 | 0; return k; })();
function md5(d) {
  const n = d.length, total = ((n + 8) >> 6 << 6) + 64, b = new Uint8Array(total), dv = new DataView(b.buffer);
  b.set(d); b[n] = 0x80; dv.setUint32(total - 8, (n * 8) >>> 0, true); dv.setUint32(total - 4, Math.floor(n / 536870912), true);
  let a0 = 0x67452301 | 0, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476 | 0;
  const M = new Int32Array(16);
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getInt32(o + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; } else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      F = (F + A + MD5K[i] + M[g]) | 0; A = D; D = C; C = B; B = (B + ((F << MD5S[i]) | (F >>> (32 - MD5S[i])))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const out = new Uint8Array(16), ov = new DataView(out.buffer); ov.setInt32(0, a0, true); ov.setInt32(4, b0, true); ov.setInt32(8, c0, true); ov.setInt32(12, d0, true);
  return out;
}
function rc4(key, data) {
  const s = new Uint8Array(256); for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t; }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) { i = (i + 1) & 255; j = (j + s[i]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t; out[k] = data[k] ^ s[(s[i] + s[j]) & 255]; }
  return out;
}
const subtle = () => { if (!(window.crypto && crypto.subtle)) throw new Error("this browser can't decrypt PDFs (needs a secure https page)"); return crypto.subtle; };
const sha = async (alg, d) => new Uint8Array(await subtle().digest(alg, d));
const aesKey = (k, use) => subtle().importKey("raw", k, { name: "AES-CBC" }, false, [use]);
async function aesEnc(k, iv, d) { return new Uint8Array(await subtle().encrypt({ name: "AES-CBC", iv }, await aesKey(k, "encrypt"), d)); } // PKCS#7 padded
async function aesDec(k, iv, d) { return new Uint8Array(await subtle().decrypt({ name: "AES-CBC", iv }, await aesKey(k, "decrypt"), d)); }
async function aesDecNoPad(k, iv, d) { // WebCrypto always strips padding: add one valid padding block first
  const pad = await aesEnc(k, d.slice(d.length - 16), new Uint8Array(0));
  return aesDec(k, iv, concat([d, pad]));
}
const PADPW = new Uint8Array([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a]);
const same = (a, b, n) => { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; };
async function hash2B(pw, salt, udata) { // ISO 32000-2 algorithm 2.B (AES-256, revision 6)
  let k = await sha("SHA-256", concat([pw, salt, udata])), e = new Uint8Array(0), i = 0;
  while (i < 64 || e[e.length - 1] > i - 32) {
    const one = concat([pw, k, udata]), k1 = new Uint8Array(one.length * 64); for (let j = 0; j < 64; j++) k1.set(one, j * one.length);
    const full = await aesEnc(k.slice(0, 16), k.slice(16, 32), k1); e = full.slice(0, k1.length);
    let s = 0; for (let j = 0; j < 16; j++) s += e[j];
    k = await sha(s % 3 === 0 ? "SHA-256" : s % 3 === 1 ? "SHA-384" : "SHA-512", e);
    i++;
  }
  return k.slice(0, 32);
}
// Reads the /Encrypt dictionary and works out the file key for an empty open password.
async function openCrypt(L, ctx) {
  const N = (n) => L.PDFName.of(n), enc = ctx.lookup(ctx.trailerInfo.Encrypt, L.PDFDict);
  const num = (k, d) => { const v = enc.lookup(N(k)); return v && v.asNumber ? v.asNumber() : d; };
  const bytesOf = (v) => (v && v.asBytes ? v.asBytes() : new Uint8Array(0));
  const filter = String(enc.get(N("Filter")) || "");
  if (filter !== "/Standard") throw new Error("this PDF uses a certificate / custom security handler, so it can't be opened here");
  const V = num("V", 0), R = num("R", 2), P = num("P", -1) | 0, len = num("Length", 40);
  const O = bytesOf(enc.lookup(N("O"))), U = bytesOf(enc.lookup(N("U")));
  const idArr = ctx.trailerInfo.ID ? ctx.lookup(ctx.trailerInfo.ID, L.PDFArray) : null, id0 = idArr ? bytesOf(idArr.lookup(0)) : new Uint8Array(0);
  const encMeta = String(enc.get(N("EncryptMetadata")) || "true") !== "false";
  let stm = V >= 4 ? "" : "V2", str = stm;
  if (V >= 4) {
    const cf = enc.lookup(N("CF"), L.PDFDict), cfm = (name) => { if (name === "/Identity" || !cf) return "None"; const d = cf.lookup(N(name.slice(1)), L.PDFDict); return d ? String(d.get(N("CFM")) || "/None").slice(1) : "None"; };
    stm = cfm(String(enc.get(N("StmF")) || "/Identity")); str = cfm(String(enc.get(N("StrF")) || "/Identity"));
  }
  if (![stm, str].every((m) => ["V2", "AESV2", "AESV3", "None"].includes(m))) throw new Error("this PDF uses an encryption method this tool doesn't support");
  let key;
  if (R >= 5) {
    const UE = bytesOf(enc.lookup(N("UE"))), empty = new Uint8Array(0);
    const check = R === 5 ? await sha("SHA-256", U.slice(32, 40)) : await hash2B(empty, U.slice(32, 40), empty);
    if (!same(check, U, 32)) throw new Error("this PDF needs a password to open. Remove the open password first (open it in Adobe with the password and save a copy without it)");
    const ik = R === 5 ? await sha("SHA-256", U.slice(40, 48)) : await hash2B(empty, U.slice(40, 48), empty);
    key = await aesDecNoPad(ik, new Uint8Array(16), UE);
  } else {
    const n = R === 2 ? 5 : len / 8, pb = new Uint8Array(4); new DataView(pb.buffer).setInt32(0, P, true);
    let h = md5(concat([PADPW, O.slice(0, 32), pb, id0, R >= 4 && !encMeta ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array(0)]));
    if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h.slice(0, n));
    key = h.slice(0, n);
    let ok;
    if (R === 2) ok = same(rc4(key, PADPW), U, 32);
    else { let x = rc4(key, md5(concat([PADPW, id0]))); for (let i = 1; i <= 19; i++) x = rc4(key.map((b) => b ^ i), x); ok = same(x, U, 16); }
    if (!ok) throw new Error("this PDF needs a password to open. Remove the open password first (open it in Adobe with the password and save a copy without it)");
  }
  // Filling form fields is allowed by bit 9 (fill forms), bit 6 (annotations & forms) or bit 4 (modify)
  const canFill = (P & 256) || (P & 32) || (P & 8);
  const objKey = (o, g, aes) => {
    if (stm === "AESV3") return key;
    const ex = new Uint8Array([o & 255, (o >> 8) & 255, (o >> 16) & 255, g & 255, (g >> 8) & 255]);
    return md5(concat([key, ex, aes ? latin1("sAlT") : new Uint8Array(0)])).slice(0, Math.min(key.length + 5, 16));
  };
  return {
    R, V, P, stm, canFill: !!canFill, encMeta,
    async decrypt(o, g, d) {
      if (stm === "None") return d;
      if (stm === "V2") return rc4(objKey(o, g, false), d);
      if (d.length < 32 || d.length % 16) return d.length === 16 ? new Uint8Array(0) : d;
      try { return await aesDec(objKey(o, g, true), d.slice(0, 16), d.slice(16)); } catch (e) { return d; }
    },
    async encrypt(o, g, d) {
      if (stm === "None") return d;
      if (stm === "V2") return rc4(objKey(o, g, false), d);
      const iv = crypto.getRandomValues(new Uint8Array(16));
      return concat([iv, await aesEnc(objKey(o, g, true), iv, d)]);
    },
  };
}
// A copy of the file with every stream decrypted (object numbers unchanged), only for reading with pdf-lib.
// pdf-lib reads objects in file order and doesn't need the byte offsets, so stream lengths may change.
async function decryptedCopy(bytes, cr) {
  const s = unlatin1(bytes), parts = [], hdr = /(\d+)\s+(\d+)\s+obj\b/g;
  let pos = 0, m;
  while ((m = hdr.exec(s))) {
    const o = +m[1], g = +m[2], from = hdr.lastIndex;
    const endobj = s.indexOf("endobj", from); if (endobj < 0) break;
    const sm = /(^|[^d])stream(\r\n|\n|\r)/g; sm.lastIndex = from; const st = sm.exec(s);
    if (!st || st.index > endobj) continue;
    const dictText = s.slice(from, st.index + st[1].length), dataStart = st.index + st[0].length;
    const skip = /\/Type\s*\/XRef\b/.test(dictText) || (!cr.encMeta && /\/Type\s*\/Metadata\b/.test(dictText)) || (/\/Identity\b/.test(dictText) && /\/Crypt\b/.test(dictText));
    const lm = dictText.match(/\/Length\s+(\d+)(?![\d.])(?!\s+\d+\s+R)/);
    let dataEnd = -1;
    if (lm) { const e = dataStart + +lm[1]; if (/^\s*endstream/.test(s.slice(e, e + 30))) dataEnd = e; }
    if (dataEnd < 0) { const e = s.indexOf("endstream", dataStart); if (e < 0) break; dataEnd = e; while (dataEnd > dataStart && (s.charCodeAt(dataEnd - 1) === 10 || s.charCodeAt(dataEnd - 1) === 13)) dataEnd--; }
    if (skip) { hdr.lastIndex = dataEnd; continue; }
    const plain = await cr.decrypt(o, g, bytes.subarray(dataStart, dataEnd));
    const newDict = lm ? dictText.replace(/\/Length\s+\d+(?![\d.])(?!\s+\d+\s+R)/, "/Length " + plain.length) : dictText;
    parts.push(bytes.subarray(pos, from), latin1(newDict), bytes.subarray(st.index + st[1].length, dataStart), plain);
    pos = dataEnd; hdr.lastIndex = dataEnd;
  }
  parts.push(bytes.subarray(pos));
  return concat(parts);
}
// Which XFA packet a stream holds, from its first element (packet names are encrypted strings in encrypted files).
const sniffPacket = (t) => { const m = String(t).replace(/^﻿/, "").match(/^\s*(?:<\?[^>]*\?>\s*|<!--[\s\S]*?-->\s*)*<\s*(?:[\w.-]+:)?([\w.-]+)/); return m ? m[1] : ""; };

/* ================= 1. Reading the PDF ================= */
async function readPdf(bytes) {
  if (bytes.length > MAX_FILE) throw new Error(`this file is ${fmt(bytes.length)}; the limit is ${fmt(MAX_FILE)}`);
  if (!unlatin1(bytes, 0, Math.min(1024, bytes.length)).includes("%PDF")) throw new Error("this isn't a PDF file");
  const L = await pdflib(), N = (n) => L.PDFName.of(n);
  let doc, crypt = null;
  try { doc = await L.PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true }); }
  catch (e) { throw new Error("this isn't a readable PDF (" + (e.message || e) + ")"); }
  if (doc.context.trailerInfo.Encrypt) { // IRCC forms: encrypted, empty open password
    crypt = await openCrypt(L, doc.context);
    if (!crypt.canFill) throw new Error("this PDF's security settings don't allow filling in the form");
    try { doc = await L.PDFDocument.load(await decryptedCopy(bytes, crypt), { updateMetadata: false, ignoreEncryption: true }); }
    catch (e) { throw new Error("this encrypted PDF couldn't be read (" + (e.message || e) + ")"); }
  }
  const ctx = doc.context, cat = doc.catalog;
  const afRaw = cat.get(N("AcroForm")), af = cat.lookupMaybe(N("AcroForm"), L.PDFDict);
  if (!af || !af.get(N("XFA"))) throw new Error(af ? "this is an ordinary fillable PDF (AcroForm), not an XFA form. Open it in any PDF reader to fill it" : "this PDF has no form in it");
  const xfaRaw = af.get(N("XFA")), xfa = ctx.lookup(xfaRaw);
  const decode = (s) => { try { return L.decodePDFRawStream(s).decode(); } catch (e) { throw new Error("a part of the form uses compression this tool can't read"); } };
  const info = {
    L, doc, bytes, crypt, afRaw, af, xfaRaw, packets: [], single: null,
    dynamic: String(cat.get(N("NeedsRendering")) || "") === "true",
    usageRights: false, certified: 0, signed: false,
  };
  const perms = cat.lookupMaybe(N("Perms"), L.PDFDict);
  if (perms) {
    info.usageRights = !!(perms.get(N("UR3")) || perms.get(N("UR")));
    if (perms.get(N("DocMDP"))) { info.certified = 2; try { const sig = perms.lookup(N("DocMDP"), L.PDFDict), refs = sig.lookup(N("Reference"), L.PDFArray), tp = refs.lookup(0, L.PDFDict).lookup(N("TransformParams"), L.PDFDict), p = tp.get(N("P")); if (p) info.certified = p.asNumber(); } catch (e) {} }
  }
  // (pdf-lib's getForm() would strip the XFA from the document, so the field tree is walked by hand)
  const signedIn = (arr, d) => { if (!arr || d > 8) return false; for (let i = 0; i < arr.size(); i++) { const f = arr.lookup(i); if (!(f instanceof L.PDFDict)) continue; if (String(f.get(N("FT"))) === "/Sig" && f.get(N("V"))) return true; if (signedIn(f.lookupMaybe(N("Kids"), L.PDFArray), d + 1)) return true; } return false; };
  try { info.signed = signedIn(af.lookupMaybe(N("Fields"), L.PDFArray), 0); } catch (e) {}
  if (xfa instanceof L.PDFArray) {
    for (let i = 0; i + 1 < xfa.size(); i += 2) {
      const nm = xfa.lookup(i), ref = xfa.get(i + 1), st = ctx.lookup(ref);
      let name = nm && nm.decodeText ? nm.decodeText() : String(nm || "");
      if (!(ref instanceof L.PDFRef) || !(st instanceof L.PDFRawStream)) continue;
      info.packets.push({ name, ref, idx: i, text: null, stream: st });
    }
    const getText = (p) => (p.text ??= deutf8(decode(p.stream)));
    if (crypt) for (const p of info.packets) { const k = sniffPacket(getText(p)); p.name = k === "template" || k === "datasets" ? k : "other:" + k; }
    const tp = info.packets.find((p) => p.name === "template");
    if (!tp) throw new Error("the XFA form has no template part");
    info.templateDoc = parseXml(getText(tp), "template");
    const dp = info.packets.find((p) => p.name === "datasets");
    info.datasetsPacket = dp || null;
    info.datasetsText = dp ? getText(dp) : "";
  } else if (xfa instanceof L.PDFRawStream && xfaRaw instanceof L.PDFRef) {
    const whole = parseXml(deutf8(decode(xfa)), "XFA");
    info.single = { ref: xfaRaw, doc: whole };
    const t = whole.getElementsByTagNameNS("*", "template")[0];
    if (!t) throw new Error("the XFA form has no template part");
    info.templateDoc = t;
    const ds = [...whole.getElementsByTagNameNS("*", "datasets")].find((e) => e.namespaceURI === NS_DATA);
    info.datasetsText = ds ? new XMLSerializer().serializeToString(ds) : "";
  } else throw new Error("this form's XFA data is stored in a way this tool doesn't recognise");
  info.datasetsOrig = info.datasetsText;
  return info;
}

// The datasets DOM we edit. Missing pieces (blank forms) are created.
function openDatasets(text, rootName) {
  const d = text ? parseXml(text, "answers (datasets)") : new DOMParser().parseFromString(`<xfa:datasets xmlns:xfa="${NS_DATA}"><xfa:data/></xfa:datasets>`, "application/xml");
  const root = d.documentElement;
  let data = kids(root).find((e) => e.localName === "data" && e.namespaceURI === NS_DATA);
  if (!data) { data = d.createElementNS(NS_DATA, "xfa:data"); root.insertBefore(data, root.firstChild); }
  let rec = kids(data)[0];
  if (!rec) { rec = d.createElementNS(null, rootName || "form1"); data.appendChild(rec); }
  return { d, data, rec };
}

/* ================= 2. Binding template fields to answers ================= */
// A Slot points at a data node that may not exist yet (parent slot + name + position among same-named siblings).
class Slot {
  constructor(parent, name, index, fixed) { this.parent = parent; this.name = name; this.index = index; this.fixed = fixed || null; }
  get() { if (this.fixed) return this.fixed; const p = this.parent && this.parent.get(); if (!p) return null; return kids(p, this.name)[this.index] || null; }
  ensure() {
    if (this.fixed) return this.fixed;
    const p = this.parent.ensure(); let list = kids(p, this.name);
    while (list.length <= this.index) {
      const el = p.ownerDocument.createElementNS(p.namespaceURI || null, this.name);
      const last = list[list.length - 1];
      if (last) last.after(el); else p.appendChild(el);
      list = kids(p, this.name);
    }
    return list[this.index];
  }
}
const ATTR = (el, a, d) => (el && el.hasAttribute(a) ? el.getAttribute(a) : d);
const UI_TYPES = ["textEdit", "numericEdit", "dateTimeEdit", "choiceList", "checkButton", "button", "signature", "barcode", "imageEdit", "passwordEdit", "defaultUi"];
const HIDDEN = new Set(["hidden", "invisible", "inactive"]);

// XFA prototypes: an element with use="#id" / usehref="#id" (or a SOM path) inherits every attribute and child it
// doesn't set itself from the prototype. IRCC forms define shared choice lists, captions and UI this way.
function expandProtos(template) {
  const t = template.cloneNode(true), all = [...t.getElementsByTagNameNS("*", "*")];
  const byId = new Map(), byName = new Map();
  for (const el of all) { if (el.hasAttribute("id") && !byId.has(el.getAttribute("id"))) byId.set(el.getAttribute("id"), el); }
  for (const pr of t.getElementsByTagNameNS("*", "proto")) for (const el of pr.getElementsByTagNameNS("*", "*")) { const n = el.getAttribute("name"); if (n && !byName.has(n)) byName.set(n, el); }
  const find = (ref) => {
    let r = String(ref || "").trim(), m;
    if ((m = r.match(/#som\((.+)\)\s*$/))) r = m[1];
    else if ((m = r.match(/^[^#]*#([^#.\[\]]+)$/))) return byId.get(m[1]);
    const last = r.split(".").pop().replace(/\[[^\]]*\]$/, "");
    return byId.get(last.replace(/^#/, "")) || byName.get(last.replace(/^#/, ""));
  };
  const done = new Set(), SKIP = new Set(["id", "use", "usehref", "name"]);
  const expand = (el, depth) => {
    if (done.has(el) || depth > 25) return; done.add(el);
    const ref = el.getAttribute("use") || el.getAttribute("usehref");
    const p = ref ? find(ref) : null;
    if (p && p !== el && !p.contains(el)) {
      expand(p, depth + 1);
      for (const a of [...p.attributes]) if (!SKIP.has(a.localName) && !el.hasAttribute(a.name)) el.setAttribute(a.name, a.value);
      const have = new Set(kids(el).map((c) => c.localName));
      for (const c of kids(p)) if (!have.has(c.localName)) el.appendChild(c.cloneNode(true));
    }
    for (const c of kids(el)) expand(c, depth + 1);
  };
  for (const el of all) expand(el, 0);
  return t;
}
function buildModel(tplRoot, ds) {
  const template = expandProtos(tplRoot.localName === "template" ? tplRoot : tplRoot.getElementsByTagNameNS("*", "template")[0]);
  const rootSf = kid(template, "subform");
  if (!rootSf) throw new Error("the form's template has no root subform");
  const M = { fields: [], groups: [], barcodes: 0, scripts: 0, unbound: 0, skipped: 0, root: null };
  const recSlot = new Slot(null, ds.rec.localName, 0, ds.rec), dataSlot = new Slot(null, "data", 0, ds.data);
  const dsSlot = new Slot(null, "datasets", 0, ds.d.documentElement); // IRCC keeps dropdown lists in xfa.datasets.LOVFile
  const used = new Map(); // slot → Map(name → consumed count)
  const consume = (slot, name, n = 1) => { let m = used.get(slot); if (!m) used.set(slot, (m = new Map())); const k = m.get(name) || 0; m.set(name, k + n); return k; };
  const countAt = (slot, name) => { const el = slot.get(); return el ? kids(el, name).length : 0; };
  M.scripts = template.getElementsByTagNameNS("*", "script").length;

  // "$record.A.B[2]", "$.A", "!x", "xfa.datasets.data.A" → { base, steps:[{name, idx}] }
  function resolveRef(ref, ctx) {
    let r = String(ref || "").trim(), base = ctx;
    if (/^\$record\b/.test(r)) { base = recSlot; r = r.replace(/^\$record\.?/, ""); }
    else if (/^(\$data|xfa\.datasets\.data|xfa\.data)\b/.test(r)) { base = dataSlot; r = r.replace(/^(\$data|xfa\.datasets\.data|xfa\.data)\.?/, ""); }
    else if (/^(\$datasets|xfa\.datasets)\b/.test(r)) { base = dsSlot; r = r.replace(/^(\$datasets|xfa\.datasets)\.?/, ""); }
    else if (/^!/.test(r)) { base = dataSlot; r = r.replace(/^!/, ""); }
    else if (/^\$\.?/.test(r)) { r = r.replace(/^\$\.?/, ""); }
    else if (/^\$/.test(r)) return null; // $template, $form, $event… not data
    const steps = r ? r.split(".").map((s) => { const m = s.match(/^([^\[\]]+)(?:\[(\*|\d+)\])?$/); return m ? { name: m[1].replace(/^#/, ""), idx: m[2] === "*" ? "*" : +(m[2] || 0) } : null; }) : [];
    if (steps.some((s) => !s)) return null;
    return { base, steps };
  }
  const chain = (base, steps) => steps.reduce((p, s) => new Slot(p, s.name, s.idx === "*" ? 0 : s.idx), base);

  function caption(el) {
    const cap = kid(el, "caption"), v = cap && kid(cap, "value"), c = v && kids(v)[0];
    return txt(c);
  }
  function assist(el) { const a = kid(el, "assist"); return { tip: txt(kid(a, "toolTip")), speak: txt(kid(a, "speak")) }; }
  function picture(el, where) { const w = kid(el, where); const p = w && kid(w, "picture"); return p ? p.textContent.trim() : ""; }
  function itemsOf(el, ctx) {
    const its = kids(el, "items").filter((it) => kids(it).length); // an empty <items/> is filled by script at run time
    // lists bound to data take precedence over static items, as in Adobe:
    // <bindItems ref="xfa.datasets.LOVFile.LOV.GenderMelList.GenderMel[*]" labelRef="$" valueRef="lic"/>
    const bi = kid(el, "bindItems");
    if (bi && ctx) {
      {
        const r = resolveRef(ATTR(bi, "ref", "").replace(/\[\*\]$/, ""), ctx);
        if (r && r.steps.length) {
          const last = r.steps[r.steps.length - 1], parent = chain(r.base, r.steps.slice(0, -1)).get();
          const nodes = parent ? kids(parent, last.name) : [];
          const pick = (n, k) => { const kk = String(k || "$").trim(); if (kk === "$" || kk === "") return n.textContent; const c = kids(n, kk.replace(/^\$\./, ""))[0] || null; return c ? c.textContent : (n.getAttribute(kk) || ""); };
          if (nodes.length) return { display: nodes.map((n) => pick(n, ATTR(bi, "labelRef", "$"))), save: nodes.map((n) => pick(n, ATTR(bi, "valueRef", ATTR(bi, "labelRef", "$")))) };
        }
      }
    }
    if (!its.length) {
      // lists added by the form's own script: this.addItem("English", "01") — read as text only, never run
      const disp = [], save = [];
      for (const sc of el.getElementsByTagNameNS("*", "script")) {
        const re = /\.addItem\(\s*(["'])((?:\\.|(?!\1).)*)\1\s*(?:,\s*(["'])((?:\\.|(?!\3).)*)\3\s*)?\)/g; let m;
        while ((m = re.exec(sc.textContent)) && disp.length < 2000) { disp.push(m[2].replace(/\\(.)/g, "$1")); save.push((m[4] ?? m[2]).replace(/\\(.)/g, "$1")); }
      }
      return disp.length ? { display: disp, save, fromScript: true } : null;
    }
    const list = (it) => kids(it).map((x) => x.textContent);
    const save = its.find((it) => ATTR(it, "save", "0") === "1");
    const disp = its.find((it) => it !== save) || save;
    return { display: list(disp), save: list(save || disp) };
  }

  function walk(container, ctx, group, cond, st) {
    for (const c of kids(container)) {
      const ln = c.localName;
      if (ln === "subform") { subform(c, ctx, group, cond, st); st.label = ""; }
      else if (ln === "subformSet" || ln === "area") walk(c, ctx, group, cond || HIDDEN.has(ATTR(c, "presence", "")), st);
      else if (ln === "field") field(c, ctx, group, cond, st);
      else if (ln === "exclGroup") excl(c, ctx, group, cond, st);
      else if (ln === "draw") { const v = kid(c, "value"), t = txt(v && kids(v)[0]); if (t && t.length <= 220 && !HIDDEN.has(ATTR(c, "presence", ""))) st.label = t; }
    }
  }
  function newGroup(parent, props) { const g = { kind: "group", id: M.groups.length, items: [], parent: parent || null, ...props }; M.groups.push(g); parent && parent.items.push(g); return g; }

  function subform(c, ctx, group, cond, st) {
    const name = ATTR(c, "name", ""), bind = kid(c, "bind"), match = ATTR(bind, "match", name ? "once" : "none");
    const oc = kid(c, "occur"), min = +ATTR(oc, "min", 1), maxA = +ATTR(oc, "max", 1), max = maxA < 0 ? Infinity : Math.max(maxA, min), initial = +ATTR(oc, "initial", min);
    const cnd = cond || HIDDEN.has(ATTR(c, "presence", ""));
    const firstDraw = kids(c, "draw").map((d) => { const v = kid(d, "value"); return txt(v && kids(v)[0]); }).find((t) => t && t.length <= 90);
    const heading = firstDraw && firstDraw.length >= 3 && firstDraw.length <= 70 && /[A-Z]{3}/.test(firstDraw) && firstDraw === firstDraw.toUpperCase() && !/^\W*\*/.test(firstDraw);
    const title = heading ? firstDraw.replace(/\s+/g, " ") : pretty(name);
    if (match === "none" || match === "global" || !name) { // not bound to data: fields inside bind relative to the parent
      if (!name) { walk(c, ctx, group, cnd, st); return; }
      const g = newGroup(group, { name, title, cond: cnd, tpl: c, path: (group.path ? group.path + "." : "") + name });
      walk(c, ctx, g, cnd, { label: "" });
      return;
    }
    let slots;
    if (match === "dataRef") {
      const r = resolveRef(ATTR(bind, "ref", ""), ctx); if (!r) { M.unbound++; walk(c, ctx, group, cnd, st); return; }
      const last = r.steps[r.steps.length - 1];
      if (last && last.idx === "*") {
        const parent = chain(r.base, r.steps.slice(0, -1)), have = countAt(parent, last.name);
        let n = Math.max(have, initial, min); if (n > max) n = Math.max(have, max === Infinity ? n : max);
        slots = Array.from({ length: n }, (_, i) => new Slot(parent, last.name, i));
        slots.rep = { parent, name: last.name, start: 0, min, max };
      } else slots = [chain(r.base, r.steps)];
    } else if (max <= 1) {
      slots = [new Slot(ctx, name, consume(ctx, name))];
    } else {
      const start = (used.get(ctx) && used.get(ctx).get(name)) || 0, have = Math.max(0, countAt(ctx, name) - start);
      let n = Math.max(have, initial, min); if (max !== Infinity) n = Math.min(Math.max(n, min), Math.max(max, have));
      consume(ctx, name, n);
      slots = Array.from({ length: n }, (_, i) => new Slot(ctx, name, start + i));
      slots.rep = { parent: ctx, name, start, min, max };
    }
    const repeating = !!slots.rep;
    const path = (group.path ? group.path + "." : "") + name;
    const holder = repeating ? newGroup(group, { name, title, cond: cnd, path, repeat: { ...slots.rep, count: slots.length, title } }) : group;
    slots.forEach((s, i) => {
      const g = newGroup(holder, { name, title: repeating ? `${title} — ${i + 1}` : title, cond: cnd, tpl: c, path: path + (repeating ? `[${i}]` : ""), slot: s, inst: repeating ? { i, rep: holder } : null });
      walk(c, s, g, cnd, { label: "" });
    });
  }

  function fieldSlot(c, ctx, name) {
    const bind = kid(c, "bind"), match = ATTR(bind, "match", name ? "once" : "none");
    if (match === "none") return null;
    if (match === "dataRef") { const r = resolveRef(ATTR(bind, "ref", ""), ctx); return r ? chain(r.base, r.steps) : null; }
    if (match === "global") { if (countAt(ctx, name)) return new Slot(ctx, name, 0); return new Slot(recSlot, name, 0); }
    return new Slot(ctx, name, consume(ctx, name));
  }
  function common(c, group, cond, st) {
    const a = assist(c), cap = caption(c), val = kid(c, "validate");
    const msgs = {}; const m = kid(val, "message"); if (m) for (const t of kids(m)) msgs[ATTR(t, "name", "")] = txt(t);
    const access = ATTR(c, "access", "open");
    return {
      label: cap || a.tip || a.speak || "", tip: a.tip, question: "",
      required: ATTR(val, "nullTest", "disabled"), formatTest: ATTR(val, "formatTest", "warning"), msgs,
      validatePic: picture(c, "validate"), formatPic: picture(c, "format"), bindPic: picture(c, "bind"),
      readOnly: access === "readOnly" || access === "protected" || access === "nonInteractive",
      cond: cond || HIDDEN.has(ATTR(c, "presence", "")), group,
    };
  }
  function attachLabel(f, st, name) {
    if (st.label && st.label !== f.group.title && (!f.label || f.label.split(/\s+/).length <= 3)) { if (f.label) f.question = st.label; else f.label = st.label; }
    st.label = "";
    if (!f.label) f.label = pretty(name);
    f.label = f.label.replace(/^\s*\*\s*/, "") || pretty(name);
    if (f.question) f.question = f.question.replace(/^\s*\*\s*/, "");
  }
  function field(c, ctx, group, cond, st) {
    const name = ATTR(c, "name", ""), uiEl = kid(c, "ui");
    const ui = (kids(uiEl).find((e) => UI_TYPES.includes(e.localName)) || {}).localName || "textEdit";
    if (ui === "barcode") { M.barcodes++; return; }
    if (ui === "button" || ui === "signature" || ui === "imageEdit") { M.skipped++; return; }
    const slot = fieldSlot(c, ctx, name);
    if (!slot) { M.unbound++; return; }
    const v = kid(c, "value"), vt = kids(v)[0], uiNode = kid(uiEl, ui);
    const comb = uiNode && kid(uiNode, "comb");
    const f = {
      kind: "field", id: M.fields.length, name, ui, slot, ...common(c, group, cond, st),
      valueType: vt ? vt.localName : "text", def: vt ? vt.textContent : "",
      maxChars: +ATTR(vt, "maxChars", 0) || (comb ? +ATTR(comb, "numberOfCells", 0) : 0) || 0,
      fracDigits: vt && vt.localName === "decimal" ? +ATTR(vt, "fracDigits", 2) : -1, leadDigits: vt && vt.localName === "decimal" ? +ATTR(vt, "leadDigits", -1) : -1,
      multiline: uiNode && ATTR(uiNode, "multiLine", "0") === "1",
      // choiceList: typed answers are allowed only with textEntry="1"; open="multiSelect" allows several choices
      free: !!(uiNode && ui === "choiceList" && (ATTR(uiNode, "textEntry", "0") === "1" || ATTR(uiNode, "open", "") === "multiSelect")),
      items: itemsOf(c, ctx), path: (group.path ? group.path + "." : "") + name,
    };
    if (ui === "choiceList" && (!f.items || !f.items.save.length)) { f.items = null; f.free = true; f.noList = true; } // list built by a script we can't read: allow typing
    if (ui === "checkButton") { const it = f.items ? f.items.save : []; f.on = it[0] ?? "1"; f.off = it[1] ?? "0"; f.neutral = it[2]; }
    if (ui === "dateTimeEdit" && !["date", "time", "dateTime"].includes(f.valueType)) f.valueType = "date";
    attachLabel(f, st, name);
    f.tpl = c;
    M.fields.push(f); group.items.push(f);
  }
  function excl(c, ctx, group, cond, st) {
    const name = ATTR(c, "name", "");
    const slot = fieldSlot(c, ctx, name);
    if (!slot) { M.unbound++; return; }
    const opts = [...c.getElementsByTagNameNS("*", "field")].map((fe) => { const it = itemsOf(fe, ctx); return { el: fe, name: ATTR(fe, "name", ""), label: (caption(fe) || assist(fe).tip || pretty(ATTR(fe, "name", ""))).replace(/^\s*\*\s*/, ""), on: it ? it.save[0] : "1" }; });
    const f = { kind: "field", id: M.fields.length, name, ui: "radio", slot, options: opts, valueType: "text", def: "", maxChars: 0, items: null, path: (group.path ? group.path + "." : "") + name, ...common(c, group, cond, st) };
    attachLabel(f, st, name);
    f.tpl = c;
    M.fields.push(f); group.items.push(f);
  }

  M.root = newGroup(null, { name: ATTR(rootSf, "name", "form1"), title: pretty(ATTR(rootSf, "name", "Form")), path: "", slot: recSlot, tpl: rootSf });
  M.template = template;
  walk(rootSf, recSlot, M.root, false, { label: "" });
  return M;
}

/* ================= 3. Reading / writing values ================= */
function getVal(f) { const el = f.slot.get(); return el ? el.textContent : null; }
function setVal(f, v) {
  const el = f.slot.ensure();
  while (el.firstChild) el.removeChild(el.firstChild);
  for (const a of [...el.attributes]) if (a.localName === "contentType" || a.localName === "nil") el.removeAttributeNode(a);
  if (v !== "") el.appendChild(el.ownerDocument.createTextNode(v));
}

/* ================= 4. Validation (rules stored in the form; the form's scripts are never run) ================= */
function picBody(pic, cat) {
  if (!pic) return "";
  for (const alt of pic.split("|")) { const m = alt.match(new RegExp("^\\s*" + cat + "(?:\\.[a-z]+)?(?:\\([^)]*\\))?\\{(.*)\\}\\s*$", "s")); if (m) return m[1]; }
  return "";
}
function dateOk(v, pat) {
  if (!pat) { // canonical XFA date
    const m = v.match(/^(\d{4})-?(\d{2})-?(\d{2})$/) || v.match(/^(\d{4})-(\d{2})$/) || v.match(/^(\d{4})$/);
    if (!m) return false; return realDate(+m[1], m[2] ? +m[2] : 1, m[3] ? +m[3] : 1);
  }
  const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const toks = pat.match(/'[^']*'|YYYY|YY|MMMM|MMM|MM|M|DD|D|EEE+|./g) || []; let re = "^"; const order = [];
  for (const t of toks) {
    if (t[0] === "'") re += t.slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (t === "YYYY") { re += "(\\d{4})"; order.push("y"); } else if (t === "YY") { re += "(\\d{2})"; order.push("yy"); }
    else if (t === "MMMM") { re += "([A-Za-z]+)"; order.push("mn"); } else if (t === "MMM") { re += "([A-Za-z]{3})"; order.push("mn"); }
    else if (t === "MM") { re += "(\\d{2})"; order.push("m"); } else if (t === "M") { re += "(\\d{1,2})"; order.push("m"); }
    else if (t === "DD") { re += "(\\d{2})"; order.push("d"); } else if (t === "D") { re += "(\\d{1,2})"; order.push("d"); }
    else if (/^E/.test(t)) { re += "[A-Za-z]+"; }
    else re += t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  const m = v.match(new RegExp(re + "$")); if (!m) return false;
  let y = 2000, mo = 1, d = 1;
  order.forEach((k, i) => { const s = m[i + 1]; if (k === "y") y = +s; else if (k === "yy") y = 2000 + +s; else if (k === "m") mo = +s; else if (k === "d") d = +s; else if (k === "mn") mo = MON.indexOf(s.slice(0, 3).toUpperCase()) + 1; });
  return realDate(y, mo, d);
}
const realDate = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate() && y >= 1800 && y <= 2200;
function textPicOk(v, pat) {
  const toks = pat.match(/'[^']*'|./g) || []; let re = "^";
  for (const t of toks) {
    if (t[0] === "'" && t.length > 1) re += t.slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (t === "9") re += "\\d"; else if (t === "A") re += "[A-Za-z]"; else if (t === "X") re += "[\\s\\S]"; else if (t === "O" || t === "0") re += "[A-Za-z0-9]"; else if (t === "t") re += "\\t";
    else re += t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(re + "$").test(v);
}
function checkField(f, raw) {
  const out = [], v = raw == null ? "" : raw, add = (level, msg) => out.push({ level, msg });
  if (v.trim() === "") {
    const req = reqOf(f);
    if (!condOf(f) && !lockedByForm(f) && (req === "error" || req === "warning")) add(req === "error" ? "error" : "warn", f.msgs.nullTest || "Required — this field can't be left empty.");
    return out;
  }
  if (f.maxChars && v.length > f.maxChars) add("error", `Too long: ${v.length} characters, the form allows ${f.maxChars}.`);
  if (f.ui === "choiceList" && f.items && !f.free && !f.items.save.includes(v)) add("error", `“${v}” isn't one of the form's choices.`);
  if (f.ui === "checkButton" && ![f.on, f.off, f.neutral].includes(v)) add("warn", `Stored value “${v}” isn't this checkbox's on/off value (${f.on} / ${f.off}).`);
  if (f.ui === "radio" && !f.options.some((o) => o.on === v)) add("error", `Stored value “${v}” doesn't match any option.`);
  if (f.valueType === "date") { const bp = picBody(f.bindPic, "date"); if (!dateOk(v.trim(), bp)) add("error", `Not a valid date — use ${bp || "YYYY-MM-DD"}${/-30$|-31$|-29$/.test(v) ? " (that day doesn't exist in that month)" : ""}.`); }
  if (["integer", "decimal", "float"].includes(f.valueType) || f.ui === "numericEdit") {
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(v.trim())) add("error", "Must be a number (digits, optional decimal point, no commas or $).");
    else {
      const [ip, fp = ""] = v.trim().replace(/^[+-]/, "").split(".");
      if (f.valueType === "integer" && fp) add("error", "Must be a whole number.");
      if (f.fracDigits >= 0 && fp.length > f.fracDigits) add("error", `At most ${f.fracDigits} decimal places.`);
      if (f.leadDigits > 0 && ip.replace(/^0+(?=\d)/, "").length > f.leadDigits) add("error", `At most ${f.leadDigits} digits before the decimal point.`);
    }
  }
  const tp = picBody(f.validatePic, "text"); if (tp && !textPicOk(v, tp)) add(f.formatTest === "error" ? "error" : "warn", f.msgs.formatTest || `Doesn't match the required pattern ${tp.replace(/9/g, "#")}.`);
  const dp = picBody(f.validatePic, "date"); if (dp && !dateOk(v.trim(), dp) && !dateOk(v.trim(), "")) add(f.formatTest === "error" ? "error" : "warn", f.msgs.formatTest || `Doesn't match the date format ${dp}.`);
  if (/[^\t\n\r\x20-\x7e -ÿ‘’“”–—€ŒœŠšŸŽž]/.test(v)) add("warn", "Has characters outside the Latin alphabet (e.g. emoji, Gurmukhi, Hindi). IRCC forms and barcodes may reject them.");
  if (v !== v.trim()) add("warn", "Starts or ends with a space.");
  return out;
}

/* ================= 4b. Form logic, read as data (the form's JavaScript is never executed) =================
   IRCC forms grey out, require or hide fields from their exit / click / change scripts, e.g.
     if (this.rawValue == "01" || this.rawValue == "03") { util.enableField(DateOfMarriage.somExpression, true); color.markRequired(FamilyName); }
     else { util.enableField(DateOfMarriage.somExpression, false); color.markUnRequired(FamilyName); }
   A tiny parser reads that subset (if/else, comparisons of field values, var, enableField, markRequired /
   markUnRequired, .presence / .access / .mandatory / .rawValue = …) and the editor applies the effects itself.
   Anything else in a script is skipped; a condition it can't work out is not applied at all. */
const UNK = Symbol("unknown");
const RULE_INIT = new Set(["initialize", "ready"]), RULE_VALUE = new Set(["exit", "change", "click"]);
function tokenize(src) {
  const t = [], n = src.length; let i = 0;
  while (i < n) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === " ") { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === "/") return null; // division or a regex literal: not a rule script
    if (c === '"' || c === "'") { let j = i + 1, v = ""; while (j < n && src[j] !== c) { if (src[j] === "\\") { v += src[j + 1] ?? ""; j += 2; } else v += src[j++]; } t.push({ t: "str", v }); i = j + 1; continue; }
    if (/[0-9]/.test(c)) { const m = src.slice(i, i + 40).match(/^\d+(?:\.\d+)?/); t.push({ t: "num", v: +m[0] }); i += m[0].length; continue; }
    if (/[A-Za-z_$]/.test(c)) { const m = src.slice(i, i + 200).match(/^[A-Za-z_$][\w$]*/); t.push({ t: "id", v: m[0] }); i += m[0].length; continue; }
    const op = ["===", "!==", "==", "!=", "<=", ">=", "&&", "||", "++", "--", "+=", "-="].find((o) => src.startsWith(o, i)) || c;
    t.push({ t: "op", v: op }); i += op.length;
  }
  return t;
}
function parseRules(src) {
  const T = tokenize(src); if (!T) return null;
  let p = 0;
  const peek = (v, t) => { const x = T[p]; return x && (v === undefined || x.v === v) && (t === undefined || x.t === t); };
  const eat = (v, t) => { if (!peek(v, t)) throw 0; return T[p++]; };
  const skipBalanced = (open, close) => { let d = 0; do { if (p >= T.length) throw 0; const x = T[p++]; if (x.t === "op" && x.v === open) d++; else if (x.t === "op" && x.v === close) d--; } while (d > 0); };
  const skipStmt = () => { let d = 0; while (p < T.length) { const x = T[p]; if (x.t === "op") { if (x.v === "(" || x.v === "{" || x.v === "[") d++; else if (x.v === ")" || x.v === "}" || x.v === "]") { if (d === 0) return; d--; if (d === 0 && x.v === "}") { p++; return; } } else if (x.v === ";" && d === 0) { p++; return; } } p++; } };
  function path() {
    const segs = [{ id: eat(undefined, "id").v }];
    for (;;) {
      if (peek(".", "op")) { p++; segs.push({ id: eat(undefined, "id").v }); }
      else if (peek("[", "op")) { p++; segs.push({ index: expr() }); eat("]"); }
      else if (peek("(", "op")) { p++; const args = []; while (!peek(")", "op")) { args.push(expr()); if (peek(",", "op")) p++; else break; } eat(")"); segs.push({ call: args }); }
      else return { k: "path", segs };
    }
  }
  function primary() {
    const x = T[p]; if (!x) throw 0;
    if (x.t === "str" || x.t === "num") { p++; return { k: "lit", v: x.v }; }
    if (x.t === "id") {
      if (x.v === "null" || x.v === "undefined") { p++; return { k: "lit", v: null }; }
      if (x.v === "true" || x.v === "false") { p++; return { k: "lit", v: x.v === "true" }; }
      return path();
    }
    if (x.v === "(") { p++; const e = expr(); eat(")"); return e; }
    throw 0;
  }
  function unary() { if (peek("!", "op")) { p++; return { k: "not", a: unary() }; } if (peek("-", "op")) { p++; return { k: "neg", a: unary() }; } return primary(); }
  const binLevel = (next, ops) => () => { let a = next(); while (T[p] && T[p].t === "op" && ops.includes(T[p].v)) { const op = T[p++].v; a = { k: "bin", op, a, b: next() }; } return a; };
  const add = binLevel(unary, ["+", "-"]), rel = binLevel(add, ["<", ">", "<=", ">="]), eq = binLevel(rel, ["==", "!=", "===", "!=="]), and = binLevel(eq, ["&&"]), or = binLevel(and, ["||"]);
  function expr() { return or(); }
  function stmt() {
    const x = T[p];
    if (x.t === "op" && x.v === "{") { p++; const b = []; while (!peek("}", "op")) { if (p >= T.length) throw 0; b.push(stmt()); } p++; return { k: "block", b }; }
    if (x.t === "op" && x.v === ";") { p++; return { k: "skip" }; }
    if (x.t === "id") {
      if (x.v === "if") {
        p++; eat("("); let c; const save = p; try { c = expr(); eat(")"); } catch (e) { p = save - 1; skipBalanced("(", ")"); c = { k: "unknown" }; }
        const then = stmt(); let els = null; if (peek("else", "id")) { p++; els = stmt(); }
        return { k: "if", c, then, els };
      }
      if (x.v === "var" || x.v === "let" || x.v === "const") {
        p++; const name = eat(undefined, "id").v; let value = { k: "unknown" };
        if (peek("=", "op")) { p++; const save = p; try { value = expr(); } catch (e) { p = save; value = { k: "unknown" }; } }
        skipStmt(); return { k: "var", name, value };
      }
      if (x.v === "function") { p++; if (peek(undefined, "id")) p++; skipBalanced("(", ")"); skipBalanced("{", "}"); return { k: "skip", fn: true }; }
      if (["for", "while", "switch", "with"].includes(x.v)) { p++; skipBalanced("(", ")"); if (peek("{", "op")) skipBalanced("{", "}"); else skipStmt(); return { k: "skip", loop: true }; }
      if (x.v === "do") { p++; if (peek("{", "op")) skipBalanced("{", "}"); skipStmt(); return { k: "skip", loop: true }; }
      if (x.v === "try") { p++; const b = stmt(); if (peek("catch", "id")) { p++; skipBalanced("(", ")"); skipBalanced("{", "}"); } if (peek("finally", "id")) { p++; skipBalanced("{", "}"); } return b; }
      if (x.v === "return" || x.v === "break" || x.v === "continue" || x.v === "throw" || x.v === "else") { skipStmt(); return { k: "skip" }; }
      const save = p;
      try {
        const target = path();
        if (peek("=", "op")) { p++; const value = expr(); if (peek(";", "op")) p++; return { k: "assign", target, value }; }
        if (target.segs[target.segs.length - 1].call) { if (peek(";", "op")) p++; return { k: "call", target }; }
        throw 0;
      } catch (e) { p = save; skipStmt(); return { k: "skip" }; }
    }
    p++; skipStmt(); return { k: "skip" };
  }
  try { const out = []; while (p < T.length) out.push(stmt()); return out; } catch (e) { return null; }
}

// Applies every rule to the current answers. Returns Map(node → {access, presence, required, clear}).
function runRules(M, opts = {}) {
  const st = new Map(), S = (n) => { let x = st.get(n); if (!x) st.set(n, (x = {})); return x; };
  const childNamed = (c, name, idx, from) => {
    if (!c || !c.items) return null;
    const hits = c.items.filter((it) => it.name === name);
    let it = hits[typeof idx === "number" ? idx : 0] || null;
    if (it && it.repeat) { const inst = it.items; it = (typeof idx === "number" && inst[idx]) || inst.find((g) => from && isAncestor(g, from)) || inst[0] || null; }
    return it;
  };
  const isAncestor = (a, n) => { for (let x = n; x; x = x.kind === "field" ? x.group : x.parent) if (x === a) return true; return false; };
  const parentOf = (n) => (n.kind === "member" ? n.field : n.kind === "field" ? n.group : n.parent);
  const scope = (from, name, idx) => { for (let c = from.kind === "group" ? from : parentOf(from); c; c = c.parent) { const h = childNamed(c, name, idx, from); if (h) return h; if (c.name === name) return c; } return null; };
  const somNode = (str, self) => {
    const steps = String(str).replace(/^\s*(xfa\.form\.|\$form\.)/, "").split(".").map((x) => { const m = x.match(/^([^\[]+)(?:\[(\d+)\])?$/); return m ? { name: m[1], idx: m[2] != null ? +m[2] : undefined } : null; });
    if (!steps.length || steps.some((x) => !x)) return null;
    let n = scope(self, steps[0].name, steps[0].idx);
    for (const s of steps.slice(1)) { n = n && childNamed(n.kind === "member" ? n.field : n, s.name, s.idx, self); }
    return n;
  };
  const valueOf = (n) => { if (!n) return UNK; if (n.kind === "member") { const v = getVal(n.field); return v === n.on ? v : null; } if (n.kind !== "field") return UNK; const v = getVal(n); return v == null || v === "" ? null : v; };
  const loose = (a, b) => { if (a === b) return true; if (a == null || b == null) return a == null && b == null; const na = typeof a === "number" || typeof a === "boolean", nb = typeof b === "number" || typeof b === "boolean"; if (na || nb) return Number(a) === Number(b); return String(a) === String(b); };
  function evalPath(e, env) {
    const segs = e.segs; let i = 0, cur;
    const first = segs[0].id;
    if (first === "this") cur = env.self;
    else if (first === "xfa" && segs[1] && segs[1].id === "resolveNode" && segs[2] && segs[2].call) { const a = ev(segs[2].call[0], env); if (typeof a !== "string") return UNK; cur = somNode(a, env.self); i = 2; if (!cur) return null; }
    else if (env.vars.has(first) && segs.length === 1) return env.vars.get(first);
    else if (["util", "color", "val", "app", "host", "console", "event", "xfa", "Math", "utilDates", "messages", "validateForm", "LOVUtils", "BC"].includes(first)) return UNK;
    else { const idx = segs[1] && segs[1].index ? ev(segs[1].index, env) : undefined; cur = scope(env.self, first, typeof idx === "number" ? idx : undefined); if (!cur) return null; if (idx !== undefined) i++; }
    for (i++; i < segs.length; i++) {
      const s = segs[i];
      if (s.index) continue;
      if (s.call) return UNK;
      const id = s.id;
      if (id === "parent") { cur = parentOf(cur); if (!cur) return null; continue; }
      if (id === "rawValue" || id === "value" && i === segs.length - 1) return valueOf(cur);
      if (id === "isNull") return valueOf(cur) === UNK ? UNK : valueOf(cur) == null;
      if (id === "somExpression") return { som: cur };
      if (id === "presence" || id === "access" || id === "mandatory") { const x = st.get(cur) || {}; return id === "presence" ? x.presence || (cur.tpl ? ATTR(cur.tpl, "presence", "visible") : "visible") : id === "access" ? x.access || (cur.tpl ? ATTR(cur.tpl, "access", "open") : "open") : x.required || cur.required || "disabled"; }
      if (["length", "formattedValue", "className", "name", "ui", "caption", "border", "font"].includes(id)) return UNK;
      const nx = childNamed(cur.kind === "member" ? cur.field : cur, id, undefined, env.self); if (!nx) return null; cur = nx;
    }
    return cur && typeof cur === "object" && cur.kind ? { node: cur } : cur;
  }
  function ev(e, env) {
    switch (e.k) {
      case "lit": return e.v;
      case "unknown": return UNK;
      case "not": { const a = ev(e.a, env); return a === UNK ? UNK : !truthy(a); }
      case "neg": { const a = ev(e.a, env); return a === UNK ? UNK : -a; }
      case "path": { const r = evalPath(e, env); return r && r.node ? r : r; }
      case "bin": {
        if (e.op === "&&") { const a = ev(e.a, env); if (a !== UNK && !truthy(a)) return a; const b = ev(e.b, env); return a === UNK ? (b !== UNK && !truthy(b) ? b : UNK) : b; }
        if (e.op === "||") { const a = ev(e.a, env); if (a !== UNK && truthy(a)) return a; const b = ev(e.b, env); return a === UNK ? (b !== UNK && truthy(b) ? b : UNK) : b; }
        const a = ev(e.a, env), b = ev(e.b, env); if (a === UNK || b === UNK || (a && a.node) || (b && b.node) || (a && a.som) || (b && b.som)) return UNK;
        switch (e.op) {
          case "==": return loose(a, b); case "!=": return !loose(a, b);
          case "===": return a === b; case "!==": return a !== b;
          case "<": case ">": case "<=": case ">=": { if (a == null || b == null) return UNK; const na = Number(a), nb = Number(b), num = !isNaN(na) && !isNaN(nb); const x = num ? na : String(a), y = num ? nb : String(b); return e.op === "<" ? x < y : e.op === ">" ? x > y : e.op === "<=" ? x <= y : x >= y; }
          case "+": return typeof a === "number" && typeof b === "number" ? a + b : UNK;
          case "-": return typeof a === "number" && typeof b === "number" ? a - b : UNK;
        }
        return UNK;
      }
    }
    return UNK;
  }
  const truthy = (v) => !!v && v !== UNK;
  const targetOf = (v, self) => (v && v.som ? v.som : v && v.node ? v.node : typeof v === "string" ? somNode(v, self) : null);
  const effect = (node, k, val, env) => { if (!node || node.kind === "member") node = node && node.field; if (!node) return; S(node)[k] = val; env.count++; };
  function exec(list, env) {
    for (const x of list) {
      if (x.k === "block") exec(x.b, env);
      else if (x.k === "if") { const c = ev(x.c, env); if (c === UNK) { env.unknown++; continue; } if (truthy(c)) exec([x.then], env); else if (x.els) exec([x.els], env); }
      else if (x.k === "var") env.vars.set(x.name, ev(x.value, env));
      else if (x.k === "call") {
        const segs = x.target.segs, name = segs.filter((s) => s.id).map((s) => s.id).join("."), args = segs[segs.length - 1].call;
        if (/(^|\.)enableField$/.test(name) && args.length >= 2) { const t = targetOf(ev(args[0], env), env.self), on = ev(args[1], env); if (t && typeof on === "boolean") { effect(t, "access", on ? "open" : "readOnly", env); if (!on) effect(t, "clear", true, env); else if (st.get(t)) st.get(t).clear = false; } }
        else if (/(^|\.)markRequired$/.test(name) && args[0]) effect(targetOf(ev(args[0], env), env.self), "required", "error", env);
        else if (/(^|\.)markUnRequired$/.test(name) && args[0]) effect(targetOf(ev(args[0], env), env.self), "required", "disabled", env);
      } else if (x.k === "assign") {
        const segs = x.target.segs, prop = segs[segs.length - 1].id;
        if (!["presence", "access", "mandatory", "rawValue"].includes(prop)) continue;
        const r = evalPath({ k: "path", segs: segs.slice(0, -1) }, env), node = r && r.node ? r.node : null, val = ev(x.value, env);
        if (!node || val === UNK) continue;
        if (prop === "presence" && typeof val === "string") effect(node, "presence", val, env);
        else if (prop === "access" && typeof val === "string") effect(node, "access", val, env);
        else if (prop === "mandatory" && typeof val === "string") effect(node, "required", val, env);
        else if (prop === "rawValue" && (val == null || val === "")) effect(node, "clear", true, env);
      }
    }
  }
  const scriptsOf = (el, kinds) => kids(el, "event").filter((e) => kinds.has(ATTR(e, "activity", "")) && (!e.hasAttribute("ref") || e.getAttribute("ref") === "$")).map((e) => kid(e, "script")).filter((sc) => sc && /javascript/i.test(ATTR(sc, "contentType", "")));
  const parsed = (sc) => (sc.__rules === undefined ? (sc.__rules = parseRules(sc.textContent)) : sc.__rules);
  const stats = { rules: 0, unknown: 0 };
  const run = (sc, self) => { const ast = parsed(sc); if (!ast) return; const env = { self, vars: new Map(), count: 0, unknown: 0 }; exec(ast, env); stats.rules += env.count; stats.unknown += env.unknown; };
  for (const pass of [RULE_INIT, RULE_VALUE]) {
    for (const f of M.fields) {
      if (!f.tpl) continue;
      const has = valueOf(f) != null;
      if (pass === RULE_VALUE && !has) continue; // only answers that were actually given trigger exit/click scripts
      for (const sc of scriptsOf(f.tpl, pass)) run(sc, f);
      if (f.ui === "radio" && f.options) for (const o of f.options) { if (pass === RULE_VALUE && getVal(f) !== o.on) continue; for (const sc of scriptsOf(o.el, pass)) run(sc, { kind: "member", field: f, on: o.on, name: o.name }); }
    }
  }
  M.ruleStats = stats;
  return st;
}
// Effective state of a field after the form's rules: greyed out, hidden, required.
function applyRules(M) {
  const st = runRules(M);
  for (const f of M.fields) {
    let access = null, presence = null, hiddenAbove = false, visibleSet = false;
    for (let n = f; n; n = n.kind === "field" ? n.group : n.parent) {
      const x = st.get(n); if (!x) continue;
      if (access == null && x.access) access = x.access;
      if (x.presence) { if (/hidden|invisible|inactive/.test(x.presence)) hiddenAbove = true; else if (presence == null) { presence = x.presence; visibleSet = true; } }
    }
    const own = st.get(f) || {};
    f.dyn = { locked: access === "readOnly" || access === "protected" || access === "nonInteractive", hidden: hiddenAbove ? true : visibleSet ? false : null, required: own.required || null, clear: !!own.clear };
  }
  return st;
}
const condOf = (f) => (f.dyn && f.dyn.hidden != null ? f.dyn.hidden : f.cond);
const lockedByForm = (f) => !!(f.dyn && f.dyn.locked);
const reqOf = (f) => (f.dyn && f.dyn.required ? f.dyn.required : f.required);

/* ================= 4c. Form tree for the sandboxed script runtime (admin/xfa-sandbox.js) ================= */
// A plain-data copy of the whole form (every subform, field, radio button, draw, script library and event script)
// with the current answers, in the shape the sandbox expects. Nothing in it is live: the sandbox only gets data.
function runtimeTree(M) {
  const byTpl = new Map(); const add = (el, n) => { if (!el) return; let a = byTpl.get(el); if (!a) byTpl.set(el, (a = [])); a.push(n); };
  for (const g of M.groups) add(g.tpl, g); for (const f of M.fields) add(f.tpl, f);
  const evs = (el) => {
    const o = {};
    for (const e of kids(el, "event")) {
      const act = ATTR(e, "activity", ""), ref = ATTR(e, "ref", "$"); if (!act || (ref && !["$", "$host", "$form"].includes(ref))) continue; // $host: preSave / prePrint / docReady
      const sc = kid(e, "script"); if (!sc || !/javascript/i.test(ATTR(sc, "contentType", "")) || ATTR(sc, "runAt", "client") === "server") continue;
      const src = sc.textContent; if (src.trim()) (o[act] ||= []).push(src);
    }
    return o;
  };
  const vars = (el) => {
    const v = kid(el, "variables"); if (!v) return null;
    const out = { scripts: [], texts: [], manifests: [] };
    for (const c of kids(v)) { const n = ATTR(c, "name", ""); if (!n) continue; if (c.localName === "script") { if (/javascript/i.test(ATTR(c, "contentType", ""))) out.scripts.push([n, c.textContent]); } else if (c.localName === "manifest") out.manifests.push([n, kids(c, "ref").map((r) => r.textContent.trim())]); else out.texts.push([n, c.textContent]); }
    return out;
  };
  const mergeVars = (a, b) => (!a ? b : !b ? a : { scripts: a.scripts.concat(b.scripts), texts: a.texts.concat(b.texts), manifests: a.manifests.concat(b.manifests) });
  const capOf = (el) => { const cap = kid(el, "caption"), v = cap && kid(cap, "value"), c = v && kids(v)[0]; return c ? { t: c.textContent.replace(/\s+/g, " ").trim(), ex: c.localName === "exData" } : null; };
  const mand = (el) => { const v = kid(el, "validate"); return ATTR(v, "nullTest", "disabled"); };
  const vmsg = (el) => { const v = kid(el, "validate"), m = kid(v, "message"); if (!m) return null; const o = {}; for (const t of kids(m)) o[ATTR(t, "name", "")] = t.textContent; return o; };
  const base = (el, c, extra) => ({ c, n: ATTR(el, "name", ""), p: ATTR(el, "presence", "visible"), a: ATTR(el, "access", "open"), m: mand(el), msg: vmsg(el), ev: evs(el), vars: vars(el), cap: capOf(el), k: [], ...extra });
  const uiOf = (el) => { const u = kid(el, "ui"); return (kids(u).find((e) => UI_TYPES.includes(e.localName)) || {}).localName || "textEdit"; };
  const val = (f) => { const v = getVal(f); return v == null || v === "" ? null : v; };
  function fieldNode(c, ctx) {
    const f = (byTpl.get(c) || []).find((x) => x.group === ctx);
    const ui = uiOf(c), vt = kids(kid(c, "value"))[0];
    const num = ui === "numericEdit" || (vt && ["integer", "decimal", "float"].includes(vt.localName));
    const n = base(c, "field", { ui, num, fid: f ? f.id : undefined, v: f ? val(f) : (vt && vt.textContent.trim() ? vt.textContent : null) });
    if (f && f.items) n.items = { d: f.items.display, s: f.items.save };
    if (ui === "checkButton") { const it = f && f.on != null ? [f.on, f.off] : (kids(kid(c, "items")).map((x) => x.textContent)); n.on = it[0] ?? "1"; n.off = it[1] ?? "0"; }
    if (f && f.dyn && f.dyn.locked) n.a = "readOnly";
    if (f && f.dyn && f.dyn.required) n.m = f.dyn.required;
    return n;
  }
  function walk(el, tn, ctx) {
    for (const c of kids(el)) {
      const ln = c.localName;
      if (ln === "subform") {
        if (!ATTR(c, "name", "")) { tn.vars = mergeVars(tn.vars, vars(c)); walk(c, tn, ctx); continue; }
        const ms = (byTpl.get(c) || []).filter((g) => g.kind === "group" && (g.parent === ctx || (g.parent && g.parent.repeat && g.parent.parent === ctx)));
        if (!ms.length) { const t = base(c, "subform"); tn.k.push(t); walk(c, t, ctx); continue; }
        for (const g of ms) { const t = base(c, "subform"); tn.k.push(t); walk(c, t, g); }
      } else if (ln === "subformSet" || ln === "area") walk(c, tn, ctx);
      else if (ln === "field") tn.k.push(fieldNode(c, ctx));
      else if (ln === "exclGroup") {
        const f = (byTpl.get(c) || []).find((x) => x.group === ctx);
        const g = base(c, "exclGroup", { fid: f ? f.id : undefined, v: f ? val(f) : null });
        if (f && f.dyn && f.dyn.required) g.m = f.dyn.required;
        for (const fe of c.getElementsByTagNameNS("*", "field")) {
          const o = f && f.options ? f.options.find((x) => x.el === fe) : null;
          g.k.push(base(fe, "field", { ui: "checkButton", member: true, on: o ? o.on : ((kids(kid(fe, "items"))[0] || {}).textContent ?? "1"), off: null }));
        }
        tn.k.push(g);
      } else if (ln === "draw") { const v = kid(c, "value"); tn.k.push(base(c, "draw", { dv: txt(v && kids(v)[0]) })); }
    }
  }
  const rootEl = M.root.tpl, root = base(rootEl, "subform");
  walk(rootEl, root, M.root);
  return root;
}

/* ================= 5. Saving: incremental update, original bytes untouched ================= */
async function deflate(u) {
  if (typeof CompressionStream === "undefined") return null;
  const s = new Blob([u]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
function prevXref(bytes) {
  const tailStart = Math.max(0, bytes.length - 4096), tail = unlatin1(bytes, tailStart);
  const i = tail.lastIndexOf("startxref"); if (i < 0) throw new Error("the file's cross-reference table can't be found (damaged PDF?)");
  const off = +((tail.slice(i + 9).match(/\d+/) || [])[0]); if (!(off > 0 && off < bytes.length)) throw new Error("the file's cross-reference pointer is invalid (damaged PDF?)");
  const head = unlatin1(bytes, off, Math.min(bytes.length, off + 600));
  if (/^\s*xref/.test(head)) {
    const rest = unlatin1(bytes, off), t = rest.indexOf("trailer"), sz = t >= 0 ? rest.slice(t, t + 2000).match(/\/Size\s+(\d+)/) : null;
    return { off, kind: "table", size: sz ? +sz[1] : 0 };
  }
  const sz = head.match(/\/Size\s+(\d+)/);
  return { off, kind: /\/Type\s*\/XRef/.test(head) ? "stream" : "table", size: sz ? +sz[1] : 0 };
}
async function buildStream(num, gen, data, crypt) {
  const z = await deflate(data), packed = z && z.length < data.length ? z : data;
  const body = crypt ? await crypt.encrypt(num, gen, packed) : packed; // same encryption as the rest of the file
  return concat([latin1(`${num} ${gen} obj\n<< /Length ${body.length}${packed === z ? " /Filter /FlateDecode" : ""} >>\nstream\n`), body, latin1("\nendstream\nendobj\n")]);
}
// opts.templateXml: a display-only template (preview / print copy). Never used for the file the user saves.
async function savePdf(info, datasetsXml, opts = {}) {
  const { L, doc, bytes, crypt } = info, ctx = doc.context, N = (n) => L.PDFName.of(n);
  const px = prevXref(bytes);
  let size = Math.max(px.size, ctx.largestObjectNumber + 1);
  const objs = []; // {num, gen, data}
  const dsBytes = utf8(datasetsXml);
  if (info.single) {
    const whole = opts.templateXml ? info.single.doc.cloneNode(true) : info.single.doc, old = [...whole.getElementsByTagNameNS("*", "datasets")].find((e) => e.namespaceURI === NS_DATA);
    const fresh = whole.importNode(parseXml(datasetsXml, "answers").documentElement, true);
    if (old) old.replaceWith(fresh); else { const tpl = whole.getElementsByTagNameNS("*", "template")[0]; tpl.after(fresh); }
    if (opts.templateXml) { const t = whole.getElementsByTagNameNS("*", "template")[0]; if (t) t.replaceWith(whole.importNode(parseXml(opts.templateXml, "template").documentElement, true)); }
    objs.push({ num: info.single.ref.objectNumber, gen: info.single.ref.generationNumber, data: await buildStream(info.single.ref.objectNumber, info.single.ref.generationNumber, utf8(new XMLSerializer().serializeToString(whole)), crypt) });
  } else if (info.datasetsPacket) {
    const r = info.datasetsPacket.ref;
    objs.push({ num: r.objectNumber, gen: r.generationNumber, data: await buildStream(r.objectNumber, r.generationNumber, dsBytes, crypt) });
    const tp = opts.templateXml && info.packets.find((x) => x.name === "template");
    if (tp) objs.push({ num: tp.ref.objectNumber, gen: tp.ref.generationNumber, data: await buildStream(tp.ref.objectNumber, tp.ref.generationNumber, utf8(opts.templateXml), crypt) });
  } else { // blank form without a datasets packet: add one and point the XFA array at it
    if (crypt) throw new Error("this encrypted form has no answers section yet. Open it in Adobe Reader, type anything in one field, save, and open that copy here");
    const num = size++;
    objs.push({ num, gen: 0, data: await buildStream(num, 0, dsBytes) });
    const oldArr = ctx.lookup(info.xfaRaw), arr = L.PDFArray.withContext(ctx);
    const names = []; for (let i = 0; i + 1 < oldArr.size(); i += 2) { const n = oldArr.lookup(i); names.push(n && n.decodeText ? n.decodeText() : ""); }
    let at = names.findIndex((n) => ["xmpmeta", "xfdf", "form", "postamble"].includes(n)); if (at < 0) at = names.length;
    for (let i = 0; i < oldArr.size(); i++) { if (i === at * 2) { arr.push(L.PDFString.of("datasets")); arr.push(L.PDFRef.of(num, 0)); } arr.push(oldArr.get(i)); }
    if (at === names.length) { arr.push(L.PDFString.of("datasets")); arr.push(L.PDFRef.of(num, 0)); }
    const objText = (n, g, o) => latin1(`${n} ${g} obj\n${o.toString()}\nendobj\n`);
    if (info.xfaRaw instanceof L.PDFRef) objs.push({ num: info.xfaRaw.objectNumber, gen: info.xfaRaw.generationNumber, data: objText(info.xfaRaw.objectNumber, info.xfaRaw.generationNumber, arr) });
    else {
      const nd = ctx.obj({}); for (const [k, v] of info.af.entries()) nd.set(k, v); nd.set(N("XFA"), arr);
      if (info.afRaw instanceof L.PDFRef) objs.push({ num: info.afRaw.objectNumber, gen: info.afRaw.generationNumber, data: objText(info.afRaw.objectNumber, info.afRaw.generationNumber, nd) });
      else {
        const root = ctx.trailerInfo.Root, cd = ctx.obj({}); for (const [k, v] of doc.catalog.entries()) cd.set(k, v); cd.set(N("AcroForm"), nd);
        objs.push({ num: root.objectNumber, gen: root.generationNumber, data: objText(root.objectNumber, root.generationNumber, cd) });
      }
    }
  }
  // assemble
  const parts = [bytes]; let pos = bytes.length;
  const last = bytes[bytes.length - 1]; if (last !== 10 && last !== 13) { parts.push(latin1("\n")); pos++; }
  for (const o of objs) { o.off = pos; parts.push(o.data); pos += o.data.length; }
  const T = ctx.trailerInfo, trailerBits = `/Root ${T.Root}${T.Encrypt ? ` /Encrypt ${T.Encrypt}` : ""}${T.Info ? ` /Info ${T.Info}` : ""}${T.ID ? ` /ID ${T.ID}` : ""} /Prev ${px.off}`;
  objs.sort((a, b) => a.num - b.num);
  if (px.kind === "stream") {
    const xnum = size++, rows = [...objs, { num: xnum, gen: 0, off: pos }].sort((a, b) => a.num - b.num);
    const data = new Uint8Array(rows.length * 7);
    rows.forEach((r, i) => { const k = i * 7; data[k] = 1; data[k + 1] = (r.off >>> 24) & 255; data[k + 2] = (r.off >>> 16) & 255; data[k + 3] = (r.off >>> 8) & 255; data[k + 4] = r.off & 255; data[k + 5] = (r.gen >> 8) & 255; data[k + 6] = r.gen & 255; });
    parts.push(latin1(`${xnum} 0 obj\n<< /Type /XRef /Size ${size} /Index [${rows.map((r) => r.num + " 1").join(" ")}] /W [1 4 2] ${trailerBits} /Length ${data.length} >>\nstream\n`), data, latin1(`\nendstream\nendobj\nstartxref\n${pos}\n%%EOF\n`));
  } else {
    let t = "xref\n"; for (const o of objs) t += `${o.num} 1\n${String(o.off).padStart(10, "0")} ${String(o.gen).padStart(5, "0")} n\r\n`;
    t += `trailer\n<< /Size ${size} ${trailerBits} >>\nstartxref\n${pos}\n%%EOF\n`;
    parts.push(latin1(t));
  }
  return concat(parts);
}
// Re-opens the saved file and checks the answers read back exactly, and the original bytes are untouched.
async function verify(orig, out, datasetsXml) {
  for (let i = 0; i < orig.length; i++) if (orig[i] !== out[i]) return "the original part of the file changed";
  try {
    const r = await readPdf(out);
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    if (r.single) { const ds = [...r.single.doc.getElementsByTagNameNS("*", "datasets")].find((e) => e.namespaceURI === NS_DATA); if (!ds || norm(new XMLSerializer().serializeToString(ds)) !== norm(new XMLSerializer().serializeToString(parseXml(datasetsXml, "answers").documentElement))) return "the answers didn't read back the same"; }
    else if (norm(r.datasetsText) !== norm(datasetsXml)) return "the answers didn't read back the same";
  } catch (e) { return "the saved file couldn't be re-opened: " + e.message; }
  return "";
}

/* ================= 6. UI ================= */
let ROOT = null, S = null, gen = 0;
const fresh = () => ({ file: null, busy: "", err: "", view: "edit", q: "", showCond: false, onlyIssues: false, unlock: false, dirty: new Set(), res: null, issues: null, preview: null });
S = fresh();
const $ = (s) => ROOT && ROOT.querySelector(s);

const css = `
.xe{display:flex;flex-direction:column;gap:14px}
.xe *{box-sizing:border-box}
.xe-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px;min-width:0}
.xe-card h3{font-family:var(--display);font-size:1rem;font-weight:600;margin:0}
.xe-priv{display:flex;gap:10px;align-items:flex-start;font-size:.82rem;color:var(--muted);background:var(--accent-soft);border-radius:12px;padding:10px 12px}
.xe-drop{border:2px dashed var(--line);border-radius:14px;padding:26px;text-align:center;color:var(--muted);cursor:pointer;background:var(--bg)}
.xe-drop.on{border-color:var(--accent);background:var(--accent-soft);color:var(--fg)}
.xe-drop b{color:var(--fg)}
.xe-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.xe-b{font:inherit;font-weight:600;font-size:.85rem;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:999px;padding:7px 14px;cursor:pointer}
.xe-b.p{background:var(--accent);border-color:var(--accent);color:var(--surface)}
.xe-b.sm{font-size:.76rem;padding:4px 10px}
.xe-b:disabled{opacity:.5;cursor:default}
.xe-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.xe-bar .nm{font-family:var(--display);font-weight:600;font-size:1rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.xe-badges{display:flex;gap:6px;flex-wrap:wrap}
.xe-bd{font-size:.72rem;font-weight:600;border-radius:999px;padding:3px 9px;background:var(--bg);border:1px solid var(--line);color:var(--muted)}
.xe-bd.ok{background:#e3f2ea;color:#1f5a3b;border-color:transparent}.xe-bd.bad{background:#fbe9e5;color:#7a2a1c;border-color:transparent}.xe-bd.mid{background:#fdf3dc;color:#6d4f0e;border-color:transparent}
.xe-v{display:flex;gap:12px;align-items:flex-start;border-radius:12px;padding:12px 14px;font-size:.88rem;line-height:1.45}
.xe-v.bad{background:#fbe9e5;color:#7a2a1c}.xe-v.ok{background:#e3f2ea;color:#1f5a3b}.xe-v.mid{background:#fdf3dc;color:#6d4f0e}
@media (prefers-color-scheme:dark){.xe-v.bad,.xe-bd.bad{background:#3a2420;color:#f1c1b6}.xe-v.ok,.xe-bd.ok{background:#1d3328;color:#b5e2c8}.xe-v.mid,.xe-bd.mid{background:#352d19;color:#efd79b}}
.xe-tabs{display:flex;gap:6px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:8px}
.xe-tabs button{font:inherit;font-weight:600;font-size:.86rem;border:0;background:none;color:var(--muted);padding:6px 12px;border-radius:999px;cursor:pointer}
.xe-tabs button[aria-pressed="true"]{background:var(--accent-soft);color:var(--fg)}
.xe-tools{display:flex;gap:10px;flex-wrap:wrap;align-items:center;font-size:.82rem}
.xe-tools input[type=search]{font:inherit;font-size:.88rem;padding:7px 11px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg);min-width:220px;flex:1}
.xe-tools label{display:flex;gap:6px;align-items:center;cursor:pointer;color:var(--muted)}
.xe-main{display:grid;grid-template-columns:220px minmax(0,1fr);gap:14px;align-items:start}
@media (max-width:860px){.xe-main{grid-template-columns:1fr}.xe-nav{position:static!important;max-height:none!important}}
.xe-nav{position:sticky;top:10px;max-height:calc(100vh - 40px);overflow:auto;display:flex;flex-direction:column;gap:2px;font-size:.82rem}
.xe-nav a{display:flex;justify-content:space-between;gap:6px;padding:6px 9px;border-radius:8px;color:var(--fg);text-decoration:none}
.xe-nav a:hover{background:var(--bg)}
.xe-nav a.l2{padding-left:20px;color:var(--muted)}
.xe-nav i{font-style:normal;font-size:.7rem;font-weight:700;border-radius:999px;padding:1px 7px;background:#fbe9e5;color:#7a2a1c;align-self:center}
.xe-nav i.w{background:#fdf3dc;color:#6d4f0e}
.xe-g{border:1px solid var(--line);border-radius:12px;background:var(--surface);margin-bottom:10px;min-width:0}
.xe-g .xe-g{background:var(--bg);margin:6px 0}
.xe-g>h4{margin:0;padding:10px 14px;font-family:var(--display);font-size:.92rem;font-weight:600;display:flex;gap:8px;align-items:center;flex-wrap:wrap;cursor:pointer;user-select:none}
.xe-g>h4 small{font-family:var(--body);font-weight:500;color:var(--muted);font-size:.74rem}
.xe-g>h4 .sp{flex:1}
.xe-g.closed>.xe-gb{display:none}
.xe-g.closed>h4::before{content:"▸"}.xe-g:not(.closed)>h4::before{content:"▾"}
.xe-gb{padding:4px 14px 12px;display:flex;flex-direction:column;gap:2px}
.xe-f{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:4px 14px;padding:8px 0;border-top:1px dashed var(--line);align-items:start}
.xe-f:first-child{border-top:0}
@media (max-width:640px){.xe-f{grid-template-columns:1fr}}
.xe-f .lb{font-size:.86rem;font-weight:600;line-height:1.35}
.xe-f .lb .q{display:block;font-weight:500;color:var(--muted);font-size:.78rem;margin-bottom:2px}
.xe-f .lb small{display:block;font-weight:400;color:var(--muted);font-size:.72rem;word-break:break-all;margin-top:2px}
.xe-f .lb em{font-style:normal;color:#b3261e;margin-left:3px}
.xe-f .tag{display:inline-block;font-size:.66rem;font-weight:700;border-radius:999px;padding:1px 7px;margin-left:6px;background:var(--accent-soft);color:var(--fg);vertical-align:1px}
.xe-f input[type=text],.xe-f select,.xe-f textarea{font:inherit;font-size:.9rem;padding:7px 10px;border:1px solid var(--line);border-radius:9px;background:var(--bg);color:var(--fg);width:100%}
.xe-f textarea{min-height:64px;resize:vertical}
.xe-f.ch input,.xe-f.ch select,.xe-f.ch textarea{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}
.xe-f.er input,.xe-f.er select,.xe-f.er textarea,.xe-f.er .rad{border-color:#b3261e}
.xe-f .rad{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:.88rem;border:1px solid transparent;border-radius:9px;padding:4px 2px}
.xe-f .rad label,.xe-f .cb{display:flex;gap:6px;align-items:center;cursor:pointer}
.xe-f .iss{grid-column:1/-1;font-size:.78rem;display:flex;flex-direction:column;gap:2px}
.xe-f .iss span.e{color:#b3261e}.xe-f .iss span.w{color:#8a5a00}
@media (prefers-color-scheme:dark){.xe-f .iss span.e,.xe-f .lb em{color:#f1a99a}.xe-f .iss span.w{color:#efd79b}}
.xe-f .cnt{font-size:.7rem;color:var(--muted);text-align:right;margin-top:2px}
.xe-f.cond .lb{opacity:.75}
.xe-f.off .lb{opacity:.55}.xe-f.off input,.xe-f.off select,.xe-f.off textarea{background:repeating-linear-gradient(-45deg,var(--bg),var(--bg) 6px,var(--line) 6px,var(--line) 7px);color:var(--muted)}
.xe-f.hit{animation:xehit 1.6s}
@keyframes xehit{0%{background:var(--accent-soft)}100%{background:transparent}}
.xe-issues{display:flex;flex-direction:column;gap:4px;max-height:560px;overflow:auto}
.xe-issues button{font:inherit;text-align:left;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:10px;padding:8px 11px;cursor:pointer;display:flex;flex-direction:column;gap:2px;font-size:.84rem}
.xe-issues button small{color:var(--muted);font-size:.74rem}
.xe-issues button b.e{color:#b3261e}.xe-issues button b.w{color:#8a5a00}
.xe-prev{background:#525659;border-radius:12px;padding:14px;overflow:auto;max-height:80vh}
.xe-prev .pt-xpage{margin:0 auto 12px;box-shadow:0 2px 8px rgba(0,0,0,.3);transform-origin:top left}
.xe-prog{font-size:.84rem;color:var(--muted);display:flex;gap:8px;align-items:center}
.xe-prog i{width:14px;height:14px;border-radius:50%;border:2px solid var(--line);border-top-color:var(--accent);animation:xesp .8s linear infinite}
@keyframes xesp{to{transform:rotate(360deg)}}
.xe-empty{color:var(--muted);font-size:.86rem;padding:10px 0}
.xe-bc{background:#fff;border:1px solid var(--line);border-radius:8px;padding:10px;margin:4px 0;overflow:auto}
.xe-bc svg{display:block;max-width:100%;height:auto}
`;

async function openFile(file) {
  const my = ++gen;
  S = { ...fresh(), busy: "Reading the form…" }; render();
  try {
    if (!file || !/\.pdf$/i.test(file.name || "") && file.type !== "application/pdf") throw new Error("choose a PDF form (for example imm5710e.pdf)");
    if (file.size > MAX_FILE) throw new Error(`this file is ${fmt(file.size)}; the limit is ${fmt(MAX_FILE)}`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const info = await readPdf(bytes);
    const tplRootSf = kid(info.templateDoc.localName === "template" ? info.templateDoc : info.templateDoc.documentElement, "subform");
    const ds = openDatasets(info.datasetsText, tplRootSf ? ATTR(tplRootSf, "name", "form1") : "form1");
    const model = buildModel(info.templateDoc.documentElement || info.templateDoc, ds);
    applyRules(model);
    if (my !== gen) return;
    S.file = { name: file.name, size: file.size, info, ds, model, origDs: info.datasetsText };
    S.issues = runValidation(); S.busy = "";
  } catch (e) { if (my !== gen) return; S = { ...fresh(), err: e.message || String(e) }; }
  render();
}
function rebuild() {
  const f = S.file; f.model = buildModel(f.info.templateDoc.documentElement || f.info.templateDoc, f.ds); applyRules(f.model); S.issues = runValidation();
}
function runValidation() {
  const f = S.file; if (!f) return null;
  const list = [], irccOk = f.ircc && f.ircc.pass && !f.ircc.stale;
  for (const fd of f.model.fields) {
    let iss = checkField(fd, getVal(fd));
    // IRCC's own Validate passed: a field required only by the template's flag (not by the form's logic) is a note, not an error
    if (irccOk) iss = iss.map((i) => (i.level === "error" && /^Required/.test(i.msg) && !(fd.dyn && fd.dyn.required) ? { level: "warn", msg: "Marked required in the form's template, but IRCC's Validate didn't require it for these answers." } : i));
    if (iss.length) list.push({ f: fd, iss });
  }
  return list;
}
let IM = null, IMsrc = null;
const issuesOf = (fd) => { if (!S.issues) return []; if (IMsrc !== S.issues) { IM = new Map(S.issues.map((x) => [x.f, x.iss])); IMsrc = S.issues; } return IM.get(fd) || []; };
function counts() { let e = 0, w = 0; for (const x of S.issues || []) for (const i of x.iss) i.level === "error" ? e++ : w++; return { e, w }; }

function fieldHtml(fd) {
  const raw = getVal(fd), v = raw == null ? (fd.def || "") : raw, iss = issuesOf(fd), dis = (fd.readOnly || lockedByForm(fd)) && !S.unlock ? " disabled" : "";
  const cls = ["xe-f", S.file.dirtyIds && S.file.dirtyIds.has(fd.id) ? "ch" : "", iss.some((i) => i.level === "error") ? "er" : "", condOf(fd) ? "cond" : "", lockedByForm(fd) ? "off" : ""].join(" ");
  let input;
  if (fd.ui === "choiceList" && fd.items) {
    const opts = fd.items.display.map((d, i) => [d, fd.items.save[i] ?? d]).filter(([d, sv]) => String(sv).trim() !== "" || String(d).trim() !== "") // IRCC lists start with a blank entry
      .map(([d, sv]) => `<option value="${esc(sv)}"${sv === v ? " selected" : ""}>${esc(d)}</option>`).join("");
    const extra = v && !fd.items.save.includes(v) ? `<option value="${esc(v)}" selected>${esc(v)} (not in list)</option>` : "";
    input = fd.free
      ? `<input type="text" list="xel${fd.id}" data-f="${fd.id}" value="${esc(v)}"${dis}><datalist id="xel${fd.id}">${fd.items.display.map((d, i) => `<option value="${esc(fd.items.save[i] ?? d)}">${esc(d)}</option>`).join("")}</datalist>`
      : `<select data-f="${fd.id}"${dis}><option value=""${v ? "" : " selected"}>— not answered —</option>${opts}${extra}</select>`;
  } else if (fd.ui === "checkButton") {
    input = `<label class="cb"><input type="checkbox" data-f="${fd.id}"${v === fd.on ? " checked" : ""}${dis}> <span>${v === fd.on ? "Ticked" : "Not ticked"}</span></label>`;
  } else if (fd.ui === "radio") {
    input = `<div class="rad">${fd.options.map((o) => `<label><input type="radio" name="xer${fd.id}" data-f="${fd.id}" value="${esc(o.on)}"${o.on === v ? " checked" : ""}${dis}> ${esc(o.label)}</label>`).join("")}${v ? `<button type="button" class="xe-b sm" data-clr="${fd.id}"${dis}>Clear</button>` : ""}</div>`;
  } else if (fd.multiline || (fd.maxChars > 120)) {
    input = `<textarea data-f="${fd.id}"${fd.maxChars ? ` data-max="${fd.maxChars}"` : ""}${dis}>${esc(v)}</textarea>`;
  } else {
    const ph = fd.valueType === "date" || fd.ui === "dateTimeEdit" ? (picBody(fd.bindPic, "date") || "YYYY-MM-DD") : ["integer", "decimal", "float"].includes(fd.valueType) ? "number" : "";
    input = `<input type="text" data-f="${fd.id}" value="${esc(v)}"${ph ? ` placeholder="${esc(ph)}"` : ""}${["integer", "decimal", "float"].includes(fd.valueType) ? ' inputmode="decimal"' : ""} autocomplete="off" spellcheck="false"${dis}>`;
  }
  const req = reqOf(fd) === "error" && !condOf(fd) && !lockedByForm(fd) ? "<em title=\"Required\">*</em>" : "";
  const tags = (lockedByForm(fd) ? '<span class="tag" title="Greyed out by the form for the answers given (as in Adobe)">greyed by form</span>' : "") + (condOf(fd) ? '<span class="tag" title="Hidden until the form\'s own logic shows it in Adobe">conditional</span>' : "") + (fd.readOnly ? '<span class="tag" title="Locked / calculated by the form">locked</span>' : "") + (fd.noList ? '<span class="tag" title="This list is built by the form\'s script in Adobe, so type the exact value">type value</span>' : "") + (fd.items && fd.items.fromScript ? '<span class="tag" title="Choices read from the form\'s script (not run)">list from script</span>' : "");
  const cnt = fd.maxChars && (fd.ui === "textEdit" || fd.multiline) ? `<div class="cnt" data-cnt="${fd.id}">${v.length} / ${fd.maxChars}</div>` : "";
  return `<div class="${cls}" id="xef${fd.id}" data-row="${fd.id}"><div class="lb">${fd.question ? `<span class="q">${esc(fd.question)}</span>` : ""}${esc(fd.label)}${req}${tags}<small title="Field path in the form">${esc(fd.path)}</small></div><div>${input}${cnt}</div><div class="iss" data-iss="${fd.id}">${issHtml(iss)}</div></div>`;
}
const issHtml = (iss) => iss.map((i) => `<span class="${i.level === "error" ? "e" : "w"}">${i.level === "error" ? "✖" : "⚠"} ${esc(i.msg)}</span>`).join("");

function visible(fd) {
  if (condOf(fd) && !S.showCond && !(getVal(fd) || "").trim()) return false;
  if (S.onlyIssues && !issuesOf(fd).length) return false;
  if (S.q) { const q = S.q.toLowerCase(); if (!(`${fd.label} ${fd.question} ${fd.path} ${getVal(fd) || ""}`.toLowerCase().includes(q))) return false; }
  return true;
}
function groupHtml(g, depth) {
  let inner = "", n = 0;
  for (const it of g.items) {
    if (it.kind === "field") { if (visible(it)) { inner += fieldHtml(it); n++; } }
    else { const h = groupHtml(it, depth + 1); if (h.n) { inner += h.html; n += h.n; } }
  }
  if (g.repeat && !S.q && !S.onlyIssues) {
    const r = g.repeat, can = r.count < r.max;
    inner += `<div class="xe-row" style="padding:6px 0"><button type="button" class="xe-b sm" data-add="${g.id}"${can ? "" : " disabled"}>+ Add another ${esc(r.title)}</button><small style="color:var(--muted)">${r.count} on the form${r.max !== Infinity ? ` · max ${r.max}` : ""}</small></div>`;
    n = Math.max(n, 1);
  }
  if (!n) return { html: "", n: 0 };
  if (depth === 0) return { html: inner, n };
  const rm = g.inst && g.inst.rep.repeat.count > g.inst.rep.repeat.min && g.slot.get() && !S.q ? `<button type="button" class="xe-b sm" data-rm="${g.id}">Remove</button>` : "";
  const closed = S.closed && S.closed.has(g.path) ? " closed" : "";
  const c = groupCounts(g);
  return { html: `<section class="xe-g${closed}" id="xeg${g.id}" data-g="${esc(g.path)}"><h4><span>${esc(g.title)}</span>${g.cond ? "<small>conditional</small>" : ""}${c.e ? `<small style="color:#b3261e">${c.e} error${c.e > 1 ? "s" : ""}</small>` : ""}<span class="sp"></span>${rm}</h4><div class="xe-gb">${inner}</div></section>`, n };
}
function groupCounts(g) {
  let e = 0, w = 0;
  const walk = (x) => { for (const it of x.items) { if (it.kind === "field") { for (const i of issuesOf(it)) i.level === "error" ? e++ : w++; } else walk(it); } };
  walk(g); return { e, w };
}
function navHtml(root) {
  const out = [];
  const add = (g, lvl) => { const c = groupCounts(g); out.push(`<a href="#" data-go="${g.id}" class="${lvl > 1 ? "l2" : ""}"><span>${esc(g.title)}</span>${c.e ? `<i>${c.e}</i>` : c.w ? `<i class="w">${c.w}</i>` : ""}</a>`); };
  for (const g of root.items) if (g.kind === "group") { add(g, 1); for (const h of g.items) if (h.kind === "group" && !h.inst) add(h, 2); }
  return out.join("") || '<div class="xe-empty">No sections</div>';
}

function render() {
  if (!ROOT) return;
  const scroll = $(".xe-scroll") ? window.scrollY : null;
  const F = S.file, c = F ? counts() : null;
  const head = `<style>${css}</style>
  <div class="xe-priv"><span>🔒</span><div><b>Confidential.</b> The form is opened only in this browser tab: nothing is uploaded, saved or logged, and it's forgotten when you lock the console or reload. The form's own JavaScript runs only when you press <b>Run IRCC's Validate</b>, and then only inside a sealed sandbox with no network and no access to WorkerPool.</div></div>`;
  if (!F) {
    ROOT.innerHTML = `${head}
    ${S.err ? `<div class="xe-v bad"><div><b>Couldn't open that file</b><br>${esc(S.err)}</div></div>` : ""}
    <div class="xe-card"><h3>XFA form viewer &amp; editor</h3>
      <p style="margin:-4px 0 0;font-size:.84rem;color:var(--muted)">Open an IRCC XFA form (IMM 5710, IMM 5257, IMM 5645, IMM 5406, IMM 1294 …) — blank or already filled — to see every answer, edit it, check it against the form's own rules, and save the same form back with the new answers.</p>
      ${S.busy ? `<div class="xe-prog"><i></i>${esc(S.busy)}</div>` : `<label class="xe-drop" id="xeDrop"><input type="file" id="xeFile" accept="application/pdf,.pdf" hidden><b>Drop the PDF form here</b> or click to choose<br><small>Up to ${fmt(MAX_FILE)}. Stays in this tab.</small></label>`}
    </div>`;
    wire(); return;
  }
  const info = F.info;
  let body = "";
  if (S.view === "edit") {
    const g = groupHtml(F.model.root, 0);
    body = `<div class="xe-tools"><input type="search" id="xeQ" placeholder="Find a field, question or answer…" value="${esc(S.q)}">
      <label><input type="checkbox" id="xeCond"${S.showCond ? " checked" : ""}> Show conditional fields</label>
      <label><input type="checkbox" id="xeOnly"${S.onlyIssues ? " checked" : ""}> Only fields with issues</label>
      <label title="Fields the form locks or calculates itself"><input type="checkbox" id="xeUnlock"${S.unlock ? " checked" : ""}> Unlock locked fields</label>
      <button type="button" class="xe-b sm" id="xeColl">Collapse all</button><button type="button" class="xe-b sm" id="xeExp">Expand all</button></div>
      <div class="xe-main"><nav class="xe-nav">${navHtml(F.model.root)}</nav><div class="xe-scroll">${g.html || '<div class="xe-empty">No fields match.</div>'}</div></div>`;
  } else if (S.view === "issues") {
    const list = S.issues || [];
    body = list.length ? `<p style="margin:0;font-size:.84rem;color:var(--muted)">Checked against the rules stored in the form: required answers, lengths, choices, dates, numbers and patterns. Conditional fields aren't required. Click an item to jump to it.</p>
      <div class="xe-issues">${list.flatMap((x) => x.iss.map((i) => `<button type="button" data-jump="${x.f.id}"><span><b class="${i.level === "error" ? "e" : "w"}">${i.level === "error" ? "✖ Error" : "⚠ Warning"}</b> · ${esc(x.f.label)}</span><small>${esc(i.msg)} — ${esc(x.f.path)}</small></button>`)).join("")}</div>`
      : `<div class="xe-v ok"><div><b>No problems found.</b><br>Every required field the form marks is filled, and all answers match the form's formats and choices.</div></div>`;
    body = irccPanel() + body;
  } else {
    const pv = S.preview, irccOk = F.ircc && F.ircc.pass && !F.ircc.stale;
    body = !info.dynamic && !pv ? `<div class="xe-empty">Preview is available for dynamic XFA forms.</div>` : `<div class="xe-row"><button type="button" class="xe-b" id="xePrevGo">${pv ? "Refresh preview" : "Show preview"}</button>${pv && pv.drawn ? `<button type="button" class="xe-b p" id="xePrint">Print / Save as PDF</button><button type="button" class="xe-b" id="xeImgPdf">Download print-ready PDF</button>` : ""}<small style="color:var(--muted);flex:1;min-width:200px">${pv && pv.drawn ? `Includes the barcode page with ${pv.drawn} barcode${pv.drawn > 1 ? "s" : ""}. <b>Print / Save as PDF</b> keeps everything sharp (choose “Save as PDF”, margins None); the download is a 300 dpi image copy. Both are flat copies for printing: upload the saved fillable form for online applications.` : irccOk ? "Read-only layout with the current answers, including the barcode page." : "Read-only layout of the form with the current answers. Run IRCC's Validate first to include the barcode page."}</small></div><div class="xe-prev" id="xePrev"${pv ? "" : " hidden"}></div>`;
  }
  ROOT.innerHTML = `${head}
  ${S.err ? `<div class="xe-v bad"><div><b>Something went wrong</b><br>${esc(S.err)}</div></div>` : ""}
  <div class="xe-card">
    <div class="xe-bar"><div style="flex:1;min-width:200px"><div class="nm" title="${esc(F.name)}">📄 ${esc(F.name)}</div><small style="color:var(--muted)">${fmt(F.size)}</small></div>
      <button type="button" class="xe-b p" id="xeSave"${S.busy ? " disabled" : ""}>Save edited PDF</button>
      <button type="button" class="xe-b" id="xeExport">Export data (XML)</button>
      <label class="xe-b" style="display:inline-block">Import data<input type="file" id="xeImport" accept=".xml,text/xml,application/xml" hidden></label>
      <button type="button" class="xe-b" id="xeUndo"${F.dirtyIds && F.dirtyIds.size ? "" : " hidden"}>Undo all changes</button>
      <button type="button" class="xe-b" id="xeClose">Close</button></div>
    <div class="xe-badges">${badgesHtml()}</div>
    ${S.busy ? `<div class="xe-prog"><i></i>${esc(S.busy)}</div>` : ""}
    ${S.res ? resHtml() : ""}
  </div>
  <div class="xe-card">
    <div class="xe-tabs"><button type="button" data-v="edit" aria-pressed="${S.view === "edit"}">Edit fields</button><button type="button" data-v="issues" aria-pressed="${S.view === "issues"}">Validation${c.e + c.w ? ` (${c.e + c.w})` : " ✓"}</button><button type="button" data-v="preview" aria-pressed="${S.view === "preview"}">Form preview</button></div>
    ${body}
  </div>`;
  wire();
  if (scroll != null && S.view === "edit") window.scrollTo(0, scroll);
  if (S.view === "preview" && S.preview) mountPreview();
}
function badgesHtml() {
  const F = S.file, info = F.info, c = counts(), dirty = F.dirtyIds ? F.dirtyIds.size : 0;
  return [
    `<span class="xe-bd">${info.dynamic ? "Dynamic XFA" : "XFA form"}</span>`,
    `<span class="xe-bd">${F.model.fields.length} fields</span>`,
    F.model.ruleStats && F.model.ruleStats.rules ? `<span class="xe-bd ok" title="Show / hide / grey-out / required rules read from the form's scripts (never run)">Form logic on</span>` : "",
    info.crypt ? `<span class="xe-bd ok" title="Opened without a password; the saved answers are encrypted the same way (${info.crypt.stm === "AESV3" ? "AES-256" : info.crypt.stm === "AESV2" ? "AES-128" : "RC4"}).">Encrypted · protection kept on save</span>` : "",
    info.usageRights ? `<span class="xe-bd ok" title="Reader-extension rights (/Perms /UR3). Kept valid because saving never rewrites the original bytes.">IRCC usage rights ✓ kept on save</span>` : "",
    info.certified === 1 ? `<span class="xe-bd bad">Certified: no changes allowed</span>` : info.certified ? `<span class="xe-bd mid">Certified document</span>` : "",
    info.signed ? `<span class="xe-bd mid">Has signatures</span>` : "",
    F.model.barcodes ? `<span class="xe-bd mid" title="Rebuilt only by the form's Validate button in Adobe">${F.model.barcodes} barcode${F.model.barcodes > 1 ? "s" : ""}</span>` : "",
    F.ircc && !F.ircc.stale && !F.ircc.failed ? (F.ircc.pass ? `<span class="xe-bd ok">IRCC Validate ✓ passed</span>` : `<span class="xe-bd bad">IRCC Validate ✖</span>`) : "",
    c.e ? `<span class="xe-bd bad">${c.e} error${c.e > 1 ? "s" : ""}</span>` : `<span class="xe-bd ok">No errors</span>`,
    c.w ? `<span class="xe-bd mid">${c.w} warning${c.w > 1 ? "s" : ""}</span>` : "",
    dirty ? `<span class="xe-bd mid">${dirty} change${dirty > 1 ? "s" : ""} not saved</span>` : "",
  ].join("");
}
function resHtml() {
  const r = S.res;
  if (r.err) return `<div class="xe-v bad"><div><b>Not saved</b><br>${esc(r.err)}</div></div>`;
  return `<div class="xe-v ${r.warn ? "mid" : "ok"}"><div><b>${esc(r.title)}</b><br>${r.html}</div></div>`;
}

function markDirty(fd) { const F = S.file; (F.dirtyIds ||= new Set()).add(fd.id); irccStale(); }

/* ---------- PDF417 barcodes: drawn here from the barcode text the form's own script built ----------
   bwip-js (assets/vendor/bwip-js, MIT, loaded only when needed) gives the module grid; it's drawn as vector SVG at the
   form's own module width / row height, fitted into the barcode field. Verified: every barcode decodes back to the
   exact text with an independent reader (zxing) at 300 dpi. */
let BWIP = null;
const loadBwip = () => (BWIP ||= new Promise((res, rej) => {
  if (window.bwipjs && window.bwipjs.raw) return res(window.bwipjs);
  const sc = document.createElement("script"); sc.src = "/assets/vendor/bwip-js/bwip-js-min.js?v=4.11.4"; sc.async = true;
  sc.onload = () => (window.bwipjs && window.bwipjs.raw ? res(window.bwipjs) : rej(new Error("the barcode library didn't load")));
  sc.onerror = () => { BWIP = null; rej(new Error("the barcode library didn't load (check your connection)")); };
  document.head.appendChild(sc);
}));
const toMm = (v, d) => { const m = String(v || "").trim().match(/^([\d.]+)\s*(mm|in|pt|cm)?$/); if (!m) return d; const n = +m[1]; return m[2] === "in" ? n * 25.4 : m[2] === "pt" ? (n * 25.4) / 72 : m[2] === "cm" ? n * 10 : n; };
function barcodeSpec(M, name) {
  for (const f of M.template.getElementsByTagNameNS("*", "field")) {
    if (ATTR(f, "name", "") !== name) continue;
    const bc = kid(kid(f, "ui"), "barcode"); if (!bc) continue;
    return { type: ATTR(bc, "type", "pdf417"), ecc: +ATTR(bc, "errorCorrectionLevel", 5), mw: toMm(ATTR(bc, "moduleWidth", ""), 0.338), mh: toMm(ATTR(bc, "moduleHeight", ""), 0.676), w: toMm(ATTR(f, "w", ""), 95.25), h: toMm(ATTR(f, "h", ""), 50.8) };
  }
  return { type: "pdf417", ecc: 5, mw: 0.338, mh: 0.676, w: 95.25, h: 50.8 };
}
async function barcodeSvg(text, spec) {
  const B = await loadBwip();
  if (!/pdf417/i.test(spec.type)) throw new Error(`this form uses ${spec.type} barcodes; only PDF417 (IRCC's) is drawn here`);
  const maxCols = Math.max(1, Math.min(30, Math.floor((spec.w / spec.mw - 69) / 17)));
  const raw = B.raw("pdf417", String(text), { eclevel: Math.max(0, Math.min(8, spec.ecc | 0)), columns: maxCols, rowmult: 1 })[0];
  const cols = raw.pixx | 0, rows = raw.pixy | 0, px = raw.pixs;
  let mw = spec.mw, rh = spec.mh;
  if (cols * mw > spec.w) { const k = spec.w / (cols * mw); mw *= k; rh *= k; }
  if (rows * rh > spec.h) rh = Math.max(mw * 2, spec.h / rows);
  const k = rh / mw; let d = "";
  for (let y = 0; y < rows; y++) { let x = 0; while (x < cols) { if (px[y * cols + x]) { let e = x; while (e < cols && px[y * cols + e]) e++; d += `M${x} ${(y * k).toFixed(4)}h${e - x}v${k.toFixed(4)}h${x - e}z`; x = e; } else x++; } }
  const W = cols * mw, H = rows * rh;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(3)}mm" height="${H.toFixed(3)}mm" viewBox="0 0 ${cols} ${(rows * k).toFixed(4)}" shape-rendering="crispEdges" role="img" aria-label="PDF417 barcode"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
function drawBarcodesInto(root) {
  const F = S.file, R = F && F.ircc; if (!R || !R.barcodes) return;
  root.querySelectorAll("[data-bc]").forEach((el) => {
    const b = R.barcodes[+el.dataset.bc]; if (!b || el.dataset.done) return; el.dataset.done = "1";
    barcodeSvg(b.value, barcodeSpec(F.model, b.name)).then((svg) => { el.innerHTML = svg; }).catch((e) => { el.innerHTML = `<small style="color:#b3261e">${esc(e.message || e)}</small>`; });
  });
}
// Display-only copy of the template with the form's own presence changes applied (e.g. its barcode page shown)
function displayTemplate(F) {
  const R = F.ircc, src = F.info.templateDoc, t = (src.documentElement || src).cloneNode(true);
  const named = (el, name) => { const out = []; for (const c of kids(el)) { if (ATTR(c, "name", "") === name) out.push(c); else if (["subform", "subformSet", "area"].includes(c.localName) && !ATTR(c, "name", "")) out.push(...named(c, name)); } return out; };
  const root = kid(t.localName === "template" ? t : t.getElementsByTagNameNS("*", "template")[0], "subform");
  for (const [som, val] of R.presence || []) {
    const steps = som.replace(/^xfa\[0\]\.form\[0\]\./, "").split(".").map((x) => x.replace(/\[\d+\]$/, ""));
    let el = root; if (steps[0] !== ATTR(root, "name", "")) continue;
    for (const st of steps.slice(1)) { el = el && named(el, st)[0]; }
    if (el) el.setAttribute("presence", val);
  }
  for (const f of t.getElementsByTagNameNS("*", "field")) { // barcode page still hidden: show the subforms holding the barcodes
    if (!kid(kid(f, "ui"), "barcode")) continue;
    for (let p = f.parentElement; p && p.localName !== "template"; p = p.parentElement) if (/hidden|invisible/.test(ATTR(p, "presence", ""))) p.setAttribute("presence", "visible");
  }
  return new XMLSerializer().serializeToString(t);
}

/* ---------- the form's own Validate button, run in the sandbox (admin/xfa-sandbox.js) ---------- */
const fieldOfKey = (F, k) => (k && k[0] === "f" && /^f\d+$/.test(k) ? F.model.fields[+k.slice(1)] : null);
function applyIrccChanges(F, list, prev) {
  const out = [];
  for (const [k, v] of list) {
    const f = fieldOfKey(F, k); if (!f) continue;
    const old = getVal(f) ?? "", nv = v == null ? "" : String(v);
    if (old === nv) continue;
    if (prev && !prev.has(f.id)) prev.set(f.id, old);
    setVal(f, nv); (F.dirtyIds ||= new Set()).add(f.id); out.push(f);
  }
  return out;
}
// An answer changed after IRCC's Validate ran: undo what Validate recorded (validated flag, date, CRC …), as the
// form itself does when a validated form is edited, so a saved file never claims to be validated when it isn't.
function irccStale() {
  const F = S.file, R = F && F.ircc; if (!R || R.stale || R.applying) return;
  R.stale = true;
  if (R.pass) { for (const [id, old] of R.prev) setVal(F.model.fields[id], old); }
  S.res = R.pass ? { title: "Answers changed after IRCC's Validate", html: "The validated flag, date and barcode data were reset. Run IRCC's Validate again before saving.", warn: true } : S.res;
}
async function runIrccValidate() {
  const F = S.file, my = gen;
  if (!window.WPXfaSandbox) { S.res = { err: "The sandbox module didn't load. Refresh the page." }; render(); return; }
  if (F.ircc && F.ircc.pass && !F.ircc.stale) { F.ircc.applying = true; for (const [id, old] of F.ircc.prev) setVal(F.model.fields[id], old); F.ircc.applying = false; }
  S.busy = "Running the form's own Validate in a sealed sandbox…"; S.res = null; render();
  const R = { at: new Date(), prev: new Map(), applying: true, stale: false };
  try {
    applyRules(F.model);
    const v = await window.WPXfaSandbox.run({ tree: runtimeTree(F.model), mode: "validate" }, { timeout: 60000 });
    if (my !== gen) return;
    if (!v.found) throw new Error("this form has no Validate button script to run");
    const replayed = applyIrccChanges(F, v.replayChanges, null); // what the form's own field scripts do while filling (as in Adobe)
    const recorded = applyIrccChanges(F, v.changes, R.prev);
    const flag = recorded.concat(replayed).find((f) => /validat/i.test(f.name) && /flag/i.test(f.name)) || F.model.fields.find((f) => /ApplicationValidatedFlag/i.test(f.name));
    const fv = flag ? getVal(flag) || "" : "";
    const last = v.focus[v.focus.length - 1];
    R.pass = /^(y|yes|true|1|oui)$/i.test(fv) || (!last && !v.errors.length && v.messages.length > 0 && !/must contain|incorrect|invalid/i.test(v.messages.map((m) => m.text).join(" ")));
    R.messages = v.messages; R.errors = v.errors; R.replayErrors = v.replayErrors; R.focusField = last && last.fid != null ? F.model.fields[last.fid] : null;
    R.recorded = recorded; R.replayed = replayed; R.flag = flag;
    if (R.pass) { // the form's own save step: CRC of the answers + barcode contents (BC.genValue)
      S.busy = "Running the form's save step (CRC and barcodes)…"; render();
      const saveXML = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(F.ds.data);
      const ps = await window.WPXfaSandbox.run({ tree: runtimeTree(F.model), mode: "presave", saveXML }, { timeout: 60000 });
      if (my !== gen) return;
      R.recorded = R.recorded.concat(applyIrccChanges(F, ps.changes, R.prev));
      R.barcodes = ps.barcodes.filter((b) => b.value); R.errors = R.errors.concat(ps.errors);
      R.presence = (v.presence || []).concat(ps.presence || []); S.preview = null; // the next preview shows the barcode page
    }
  } catch (e) { R.failed = e.message || String(e); }
  R.applying = false; F.ircc = R;
  applyRules(F.model); S.issues = runValidation(); S.busy = ""; render();
}
function irccPanel() {
  const F = S.file, R = F.ircc, btn = `<button type="button" class="xe-b p" id="xeIrcc"${S.busy ? " disabled" : ""}>${R ? "Run IRCC's Validate again" : "Run IRCC's Validate"}</button>`;
  const intro = `<div class="xe-row">${btn}<small style="color:var(--muted);flex:1;min-width:220px">Runs the form's <b>own</b> Validate button code (IRCC's checks, flag, date, CRC and barcode data) in a sealed sandbox: no network, no access to WorkerPool or your other data. It identifies itself as WorkerPool, not Adobe.</small></div>`;
  if (!R) return intro;
  let card;
  if (R.failed) card = `<div class="xe-v bad"><div><b>IRCC's Validate couldn't run here</b><br>${esc(R.failed)}</div></div>`;
  else if (R.stale) card = `<div class="xe-v mid"><div><b>Answers changed since IRCC's Validate ran</b><br>Its result was reset. Run it again before saving.</div></div>`;
  else if (R.pass) {
    const rec = R.recorded.filter((f) => !/^(Age|AdultFlag)$/.test(f.name));
    card = `<div class="xe-v ok"><div><b>✓ IRCC's Validate passed</b><br><span style="white-space:pre-wrap">${esc((R.messages[R.messages.length - 1] || {}).text || "Validation completed.").split("\n\n")[0]}</span>`
      + `<br><br>The form's script recorded: ${rec.map((f) => `<b>${esc(f.label)}</b> = ${esc((getVal(f) || "—").slice(0, 40))}`).join(" · ")}`
      + `<br><br>Save the PDF to keep this. When the form is opened (in Adobe, Foxit or at IRCC), its own start-up script shows the barcode page because the validated flag is “Yes”, and the reader draws the barcodes from the answers. It rebuilds them when the form is printed or saved.</div></div>`;
    if (R.barcodes && R.barcodes.length) card += `<div class="xe-card" style="padding:12px 14px;gap:8px"><div class="xe-row"><b style="font-size:.9rem;flex:1">Barcodes (${R.barcodes.length}), drawn from the form's own barcode data</b><button type="button" class="xe-b sm" data-v="preview">See them on the form &amp; print</button></div>${R.barcodes.map((b, i) => `<div><small style="color:var(--muted)">${esc(b.name)}</small><div class="xe-bc" data-bc="${i}"><span class="xe-prog"><i></i>Drawing…</span></div><details><summary style="cursor:pointer;font-size:.76rem;color:var(--muted)">Text inside</summary><pre style="white-space:pre-wrap;word-break:break-all;font-size:.74rem;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px;margin:4px 0 0">${esc(b.value)}</pre></details></div>`).join("")}<small style="color:var(--muted)">PDF417, error-correction level and module sizes from the form's barcode fields. The saved form itself stores the barcode text; Adobe and IRCC draw it the same way.</small></div>`;
  } else {
    const m = R.messages[R.messages.length - 1];
    card = `<div class="xe-v bad"><div><b>✖ IRCC's Validate stopped${R.focusField ? ` at “${esc(R.focusField.label)}”` : ""}</b><br><span style="white-space:pre-wrap">${esc(m ? m.text : "The form didn't validate.")}</span>${R.focusField ? `<br><button type="button" class="xe-b sm" data-jump="${R.focusField.id}" style="margin-top:8px">Go to this field</button>` : ""}<br><small>Like Adobe, IRCC's Validate stops at the first problem. Fix it and run it again; the list below shows everything this editor can check at once.</small></div></div>`;
  }
  const errs = (R.errors || []).length;
  if (errs) card += `<div class="xe-v mid"><div><b>${errs} part${errs > 1 ? "s" : ""} of the form's script couldn't run in the sandbox</b><br><small>${R.errors.slice(0, 4).map((e) => esc(e.where.replace(/xfa\[0\]\.form\[0\]\.|\[0\]/g, "") + ": " + e.error)).join("<br>")}</small><br>The result may differ from Adobe's. Check in Adobe if in doubt.</div></div>`;
  return intro + card;
}
function updateRow(fd) {
  const iss = checkField(fd, getVal(fd));
  S.issues = (S.issues || []).filter((x) => x.f !== fd); if (iss.length) S.issues.push({ f: fd, iss });
  S.issues.sort((a, b) => a.f.id - b.f.id);
  const row = $(`[data-row="${fd.id}"]`); if (!row) return;
  row.classList.add("ch"); row.classList.toggle("er", iss.some((i) => i.level === "error"));
  const box = $(`[data-iss="${fd.id}"]`); if (box) box.innerHTML = issHtml(iss);
  const cnt = $(`[data-cnt="${fd.id}"]`); if (cnt) cnt.textContent = `${(getVal(fd) || "").length} / ${fd.maxChars}`;
  const cb = row.querySelector(".cb span"); if (cb) cb.textContent = getVal(fd) === fd.on ? "Ticked" : "Not ticked";
  // refresh the badges & nav counts without re-rendering the inputs
  const F = S.file, c = counts(), nav = $(".xe-nav"); if (nav) { nav.innerHTML = navHtml(F.model.root); wireNav(); }
  const bd = $(".xe-badges"); if (bd) bd.innerHTML = badgesHtml();
  const un = $("#xeUndo"); if (un) un.hidden = false;
  const tab = ROOT.querySelector('[data-v="issues"]'); if (tab) tab.textContent = `Validation${c.e + c.w ? ` (${c.e + c.w})` : " ✓"}`;
  S.res = null;
}
// Re-applies the form's rules after an answer changes. Fields the form now greys out lose their answer, as in Adobe.
const dynSig = (M) => M.fields.map((f) => (f.dyn ? `${+f.dyn.locked}${f.dyn.hidden == null ? "-" : +f.dyn.hidden}${f.dyn.required || "-"}` : "")).join("");
function afterRules(changed) {
  const F = S.file, M = F.model, before = dynSig(M), wasLocked = new Set(M.fields.filter(lockedByForm));
  applyRules(M);
  const cleared = [];
  for (const f of M.fields) if (f !== changed && lockedByForm(f) && !wasLocked.has(f) && (getVal(f) || "") !== "") { setVal(f, ""); markDirty(f); cleared.push(f.label); }
  if (before === dynSig(M) && !cleared.length) return;
  S.issues = runValidation();
  if (cleared.length) S.res = { title: "The form greyed out some fields", html: `For the answer to “${esc(changed.label)}”, the form switches off ${cleared.map((l) => `“${esc(l)}”`).join(", ")} and clears ${cleared.length > 1 ? "them" : "it"} (Adobe does the same).`, warn: true };
  const y = window.scrollY; render(); window.scrollTo(0, y);
}
function wireNav() {
  ROOT.querySelectorAll("[data-go]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); const g = $(`#xeg${a.dataset.go}`); if (g) { g.classList.remove("closed"); g.scrollIntoView({ behavior: "smooth", block: "start" }); } }));
}
function jumpTo(id) {
  S.view = "edit"; S.q = ""; S.onlyIssues = false;
  const fd = S.file.model.fields[id]; if (fd && condOf(fd)) S.showCond = true;
  if (S.closed) S.closed.clear();
  render();
  const row = $(`#xef${id}`); if (row) { row.scrollIntoView({ behavior: "smooth", block: "center" }); row.classList.add("hit"); const i = row.querySelector("input,select,textarea"); if (i) setTimeout(() => i.focus({ preventScroll: true }), 400); }
}

function wireDrop() {
  const z = $("#xeDrop"), inp = $("#xeFile"); if (!z) return;
  inp.onchange = () => { if (inp.files[0]) openFile(inp.files[0]); };
  z.ondragover = (e) => { e.preventDefault(); z.classList.add("on"); };
  z.ondragleave = () => z.classList.remove("on");
  z.ondrop = (e) => { e.preventDefault(); z.classList.remove("on"); const f = e.dataTransfer.files[0]; if (f) openFile(f); };
}
function wire() {
  wireDrop();
  const F = S.file; if (!F) return;
  ROOT.querySelectorAll("[data-v]").forEach((b) => (b.onclick = () => { S.view = b.dataset.v; render(); }));
  $("#xeClose").onclick = () => { if (F.dirtyIds && F.dirtyIds.size && !window.confirm("Close without saving your changes?")) return; gen++; S = fresh(); render(); };
  const undo = $("#xeUndo"); if (undo) undo.onclick = () => { if (!window.confirm("Throw away every change since the form was opened?")) return; F.ds = openDatasets(F.origDs, F.model.root.name); F.dirtyIds = new Set(); rebuild(); S.res = null; render(); };
  $("#xeSave").onclick = () => doSave();
  $("#xeExport").onclick = () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(F.ds.rec);
    saveBlob(new Blob([xml], { type: "application/xml" }), baseName(F.name) + "-data.xml");
  };
  $("#xeImport").onchange = (e) => importData(e.target.files[0]);
  if (S.view === "edit") {
    const q = $("#xeQ"); let t = null;
    q.oninput = () => { clearTimeout(t); t = setTimeout(() => { S.q = q.value.trim(); const pos = q.selectionStart; render(); const nq = $("#xeQ"); nq.focus(); try { nq.setSelectionRange(pos, pos); } catch (e) {} }, 250); };
    $("#xeCond").onchange = (e) => { S.showCond = e.target.checked; render(); };
    $("#xeOnly").onchange = (e) => { S.onlyIssues = e.target.checked; render(); };
    $("#xeUnlock").onchange = (e) => { S.unlock = e.target.checked; render(); };
    $("#xeColl").onclick = () => { S.closed = new Set(F.model.groups.filter((g) => g.path).map((g) => g.path)); render(); };
    $("#xeExp").onclick = () => { S.closed = new Set(); render(); };
    ROOT.querySelectorAll(".xe-g>h4").forEach((h) => (h.onclick = (e) => { if (e.target.closest("button")) return; const sec = h.parentElement, p = sec.dataset.g; S.closed ||= new Set(); sec.classList.toggle("closed"); sec.classList.contains("closed") ? S.closed.add(p) : S.closed.delete(p); }));
    wireNav();
    ROOT.querySelectorAll("[data-f]").forEach((el) => {
      const fd = F.model.fields[+el.dataset.f]; if (!fd) return;
      const apply = () => {
        let v;
        if (el.type === "checkbox") v = el.checked ? fd.on : fd.off;
        else if (el.type === "radio") { if (!el.checked) return; v = el.value; }
        else v = el.value;
        if ((getVal(fd) ?? "") === v && getVal(fd) != null) return;
        setVal(fd, v); markDirty(fd); updateRow(fd);
        if (instant) afterRules(fd);
      };
      const instant = el.type === "checkbox" || el.type === "radio" || el.tagName === "SELECT";
      el.addEventListener(instant ? "change" : "input", apply);
      if (!instant) el.addEventListener("change", () => afterRules(fd)); // like the form's exit event: when you leave the field
    });
    ROOT.querySelectorAll("[data-clr]").forEach((b) => (b.onclick = () => { const fd = F.model.fields[+b.dataset.clr]; setVal(fd, ""); markDirty(fd); render(); }));
    ROOT.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => {
      const g = F.model.groups[+b.dataset.add], r = g.repeat;
      new Slot(r.parent, r.name, r.start + r.count).ensure();
      // also materialise any earlier instances that only existed because of the form's "initial" count
      for (let i = 0; i < r.count; i++) new Slot(r.parent, r.name, r.start + i).ensure();
      F.dirtyIds ||= new Set(); F.dirtyIds.add("rep" + g.path); irccStale(); rebuild(); render();
    }));
    ROOT.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => {
      const g = F.model.groups[+b.dataset.rm], el = g.slot.get(); if (!el) return;
      if (!window.confirm(`Remove “${g.title}” and its answers?`)) return;
      el.remove(); F.dirtyIds ||= new Set(); F.dirtyIds.add("rep" + g.path); irccStale(); rebuild(); render();
    }));
  }
  if (S.view === "issues") { ROOT.querySelectorAll("[data-jump]").forEach((b) => (b.onclick = () => jumpTo(+b.dataset.jump))); const ir = $("#xeIrcc"); if (ir) ir.onclick = () => runIrccValidate(); }
  if (S.view === "issues") drawBarcodesInto(ROOT);
  if (S.view === "preview") {
    const p = $("#xePrevGo"); if (p) p.onclick = () => buildPreview();
    if (!S.preview && !S.busy && F.ircc && F.ircc.pass && !F.ircc.stale && F.ircc.barcodes && F.ircc.barcodes.length && F.info.dynamic) setTimeout(() => buildPreview(), 0);
    const core = window.WPPdfTools && window.WPPdfTools.core, pv = S.preview, stem = baseName(F.name) + "-print";
    const pr = $("#xePrint"); if (pr && core && pv) pr.onclick = () => {
      core.printPages(pv.r, stem);
      const back = () => { window.removeEventListener("afterprint", back); setTimeout(() => { core.clearPrint(); mountPreview(); }, 50); };
      window.addEventListener("afterprint", back);
    };
    const ip = $("#xeImgPdf"); if (ip && core && pv) ip.onclick = async () => {
      S.busy = "Making the print-ready PDF (300 dpi)…"; render();
      try {
        for (const pg of pv.pages) { pg.el.style.transform = ""; pg.el.style.margin = "0"; }
        const bytes = await core.xfaImagePdf(pv.r, 300, (t) => { const el = $(".xe-prog"); if (el) el.lastChild.textContent = t; });
        saveBlob(new Blob([bytes], { type: "application/pdf" }), stem + ".pdf");
        S.res = { title: `Print-ready PDF downloaded: ${stem}.pdf · ${fmt(bytes.length)}`, html: `${pv.pages.length} pages at 300 dpi, including the barcode page. This is a flat copy for printing and signing. For online applications, upload the saved fillable form instead.`, warn: false };
      } catch (e) { S.res = { err: "Couldn't make the print-ready PDF: " + (e.message || e) }; }
      S.busy = ""; render();
    };
  }
}

async function doSave() {
  const F = S.file, my = gen;
  S.busy = "Saving…"; S.res = null; render();
  try {
    S.issues = runValidation();
    const xml = new XMLSerializer().serializeToString(F.ds.d);
    const out = await savePdf(F.info, xml);
    S.busy = "Checking the saved file…"; render();
    const bad = await verify(F.info.bytes, out, xml);
    if (my !== gen) return;
    if (bad) throw new Error("the saved copy failed its self-check (" + bad + "), so it wasn't downloaded. Your edits are still here.");
    const fname = baseName(F.name) + "-edited.pdf";
    saveBlob(new Blob([out], { type: "application/pdf" }), fname);
    const c = counts();
    S.res = {
      title: `Saved: ${fname} · ${fmt(out.length)}`, warn: c.e > 0,
      html: `Only the answers were added to the end of the file; the original form is byte-for-byte unchanged${F.info.usageRights ? ", so IRCC's Reader usage rights stay valid" : ""}. Self-check passed: the file re-opens and the answers read back exactly.`
        + (c.e ? `<br>⚠️ ${c.e} validation error${c.e > 1 ? "s are" : " is"} still open — see the Validation tab.` : "")
        + (F.ircc && F.ircc.pass && !F.ircc.stale
          ? `<br>✓ Saved as validated by the form's own Validate (run in WorkerPool's sandbox): validated flag, date and CRC are in the answers. Opening it shows the barcode page; the reader draws the barcodes and rebuilds them when it's printed or saved.`
          : `<br><b>Next:</b> run <b>IRCC's Validate</b> on the Validation tab (or click Validate in Adobe), then save.`),
    };
    F.lastSaved = out; F.dirtyIds = new Set();
  } catch (e) { S.res = { err: e.message || String(e) }; }
  S.busy = ""; render();
}

async function importData(file) {
  const F = S.file; if (!file) return;
  try {
    if (file.size > 20e6) throw new Error("that XML file is too large");
    const d = parseXml(await file.text(), "imported data");
    let rec = d.documentElement;
    if (rec.localName === "xdp") rec = [...rec.getElementsByTagNameNS("*", "datasets")][0] || rec;
    if (rec.localName === "datasets") rec = kids(rec).find((e) => e.localName === "data") || rec;
    if (rec.localName === "data" && rec.namespaceURI === NS_DATA) rec = kids(rec)[0];
    if (!rec) throw new Error("no form data found in that XML");
    if (rec.localName !== F.ds.rec.localName && !window.confirm(`This data's top element is “${rec.localName}” but this form expects “${F.ds.rec.localName}”. It may be for a different form. Import anyway?`)) return;
    if (!window.confirm("Replace ALL answers in this form with the imported data?")) return;
    const n = F.ds.d.importNode(rec, true);
    if (n.localName !== F.ds.rec.localName) { const r2 = F.ds.d.createElementNS(F.ds.rec.namespaceURI || null, F.ds.rec.localName); while (n.firstChild) r2.appendChild(n.firstChild); F.ds.rec.replaceWith(r2); F.ds.rec = r2; }
    else { F.ds.rec.replaceWith(n); F.ds.rec = n; }
    irccStale(); if (F.ircc) F.ircc.prev = new Map(); rebuild(); F.dirtyIds = new Set(F.model.fields.filter((x) => (getVal(x) || "") !== "").map((x) => x.id)); S.res = { title: "Data imported", html: `Answers replaced from ${esc(file.name)}. Review the Validation tab, then save.`, warn: false };
  } catch (e) { S.res = { err: "Couldn't import: " + (e.message || e) }; }
  render();
}

async function buildPreview() {
  const F = S.file, my = gen;
  if (!window.WPPdfTools || !window.WPPdfTools.core || !window.WPPdfTools.core.xfaRender) { S.res = { err: "The preview needs the PDF tools module; refresh the page." }; render(); return; }
  S.busy = "Laying out the form…"; render();
  try {
    const xml = new XMLSerializer().serializeToString(F.ds.d);
    const withBc = !!(F.ircc && F.ircc.pass && !F.ircc.stale && F.ircc.barcodes && F.ircc.barcodes.length);
    const bytes = await savePdf(F.info, xml, withBc ? { templateXml: displayTemplate(F) } : {}); // display copy only
    const host = document.createElement("div");
    let r = null; try { r = await window.WPPdfTools.core.xfaRender(bytes, host); } catch (e) {}
    if (my !== gen) return;
    if (!r || !r.pages || !r.pages.length) throw new Error("pdf.js couldn't lay out this form. That only affects the preview: editing, validation and saving are not affected. Check the saved file in Adobe.");
    for (const a of host.querySelectorAll("a")) { a.removeAttribute("href"); a.removeAttribute("target"); }
    // pdf.js releases the form's images (blob: URLs) once laid out: keep copies so print / image PDF still have them
    for (const img of host.querySelectorAll("img")) {
      if (!/^blob:/.test(img.getAttribute("src") || "")) continue;
      try { await img.decode(); const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d").drawImage(img, 0, 0); img.setAttribute("src", c.toDataURL("image/png")); } catch (e) {}
    }
    let drawn = 0;
    if (withBc) {
      for (const b of F.ircc.barcodes) {
        const fe = [...host.querySelectorAll(".xfaField")].find((e) => e.getAttribute("xfaname") === b.name); if (!fe) continue;
        const box = fe.closest(".xfaWrapper") || fe.parentElement;
        const holder = document.createElement("div"); holder.style.cssText = "position:absolute;inset:0;display:flex;align-items:flex-start;justify-content:flex-start;background:#fff";
        holder.innerHTML = await barcodeSvg(b.value, barcodeSpec(F.model, b.name));
        const svg = holder.firstElementChild; svg.style.maxWidth = "100%"; svg.style.maxHeight = "100%";
        box.appendChild(holder); drawn++;
      }
    }
    S.preview = { host, pages: r.pages, r, withBc, drawn };
  } catch (e) { S.res = { err: "Preview failed: " + (e.message || e) }; }
  S.busy = ""; render();
}
function mountPreview() {
  const box = $("#xePrev"); if (!box || !S.preview) return;
  const xcss = (window.WPPdfTools.core && window.WPPdfTools.core.XFA_CSS) || "";
  box.innerHTML = `<style>${xcss}</style>`;
  const fit = () => {
    const avail = box.clientWidth - 28;
    for (const p of S.preview.pages) {
      const k = Math.min(1.4, avail / (p.w * 96 / 72)), wrap = p.wrap || (p.wrap = document.createElement("div"));
      wrap.style.width = p.w * 96 / 72 * k + "px"; wrap.style.height = p.h * 96 / 72 * k + "px"; wrap.style.margin = "0 auto 12px";
      p.el.style.transform = `scale(${k})`; p.el.style.margin = "0";
      if (p.el.parentNode !== wrap) wrap.appendChild(p.el);
      box.appendChild(wrap);
    }
  };
  fit();
}

function mount(body) { ROOT = document.createElement("div"); ROOT.className = "xe"; body.innerHTML = ""; body.appendChild(ROOT); render(); }
async function load(key, body) {
  if (ROOT && body.contains(ROOT)) return; // the console reloads tabs every minute; keep the open form
  if (ROOT) { body.innerHTML = ""; body.appendChild(ROOT); render(); return; }
  mount(body);
}
function leave() { gen++; ROOT = null; S = fresh(); try { window.WPPdfTools && window.WPPdfTools.core.clearPrint(); } catch (e) {} } // on Lock: forget the form

window.WPXfaEditor = { load, leave, core: { runtimeTree, parseRules, runRules, applyRules, md5, rc4, readPdf, openDatasets, buildModel, checkField, getVal, setVal, savePdf, verify, dateOk, textPicOk, Slot } };
})();
