// WorkerPool Sign API (admin → Sign a document). See functions/_selfsign.js for how a signing works.
//
// Admin (x-admin-key)
//   POST admin/new        raw PDF body (the browser already merged Word / photos / PDFs), headers x-title, x-files (JSON, URI-encoded)
//   GET  admin/list       GET admin/item?id=
//   GET  admin/file?id=&k=original|signed|certificate[&inline=1]
//   POST admin/code       {id, name, email, title}   emails a 6-digit code (10 minutes)
//   POST admin/confirm    {id, code}                 → {sess} (2 hours) and {saved} signature/initials for that email, if any
//   POST admin/sign       {id, sess, fields, sig, init, sig_kind, init_kind, tz, consent, email_copy}
//   GET  admin/saved?email=                       is a signature saved for this email? (no images: those come only with confirm)
//   POST admin/forget     {email}                  deletes the saved signature
//   POST admin/email      {id, to, note}             emails the signed PDF + certificate
//   POST admin/revoke     {id, reason}               signed: marks it revoked (the verify page says so); files kept
//   POST admin/delete     {id}                       drafts (and revoked ones) only
// Public
//   POST verify {sha} or {cert}   (used by /esign/verify/)
import { json, readJson, str, isEmail, randomToken } from "../../_lib.js";
import { PDFDocument } from "../../_vendor/pdf-lib.js";
import { same, now, pageSizes, sha256buf, pngOk, clientIp, clientUa, clientGeo } from "../../_esign.js";
import { ensureSelfSign, docId, certNumber, normCert, otpHash, sessHash, ssLog, ssChain, sealOf, sendCode, sendCopy, stampSigned, buildCertificate,
  ssVerify, safeName, SS_MAX, SS_MAX_FIELDS, SS_TYPES, DATE_FORMATS, CONSENT } from "../../_selfsign.js";

const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
const bad = (error, status = 400) => json({ ok: false, error }, status);
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const ACTOR = "Admin console";

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return bad("Database not connected.", 503);
  if (!env.RESUMES) return bad("File storage (RESUMES) not connected.", 503);
  await ensureSelfSign(env);
  const parts = params.path || [], area = parts[0] || "", route = parts.slice(1).join("/"), m = request.method;
  try {
    if (area === "verify" && m === "POST") {
      const b = await readJson(request, 2000) || {};
      const sha = String(b.sha || "").toLowerCase(), cert = normCert(b.cert);
      if (/^[a-f0-9]{64}$/.test(sha)) return json(await ssVerify(env, { sha }));
      if (cert) return json(await ssVerify(env, { cert }));
      return bad("Upload a PDF or enter a certificate number (WPC-XXXX-XXXX-XXXX).");
    }
    if (area !== "admin") return bad("Not found.", 404);
    if (!isAdmin(request, env)) return bad("Wrong admin key.", 401);
    const R = ROUTES[`${m} ${route}`];
    if (!R) return bad("Not found.", 404);
    return await R(ctx);
  } catch (e) {
    console.error("selfsign", e);
    return bad(String(e && e.message || e).slice(0, 300), 500);
  }
}

const getDoc = (env, id) => env.DB.prepare(`SELECT * FROM selfsign_docs WHERE id = ?1`).bind(String(id || "").slice(0, 40)).first();
function pub(d) {
  return { id: d.id, title: d.title, files: parse(d.file_names, []), pages: d.pages, page_sizes: parse(d.page_sizes, []), status: d.status, orig_size: d.orig_size,
    signer_name: d.signer_name || "", signer_email: d.signer_email || "", signer_title: d.signer_title || "", verified_at: d.verified_at, code_sent_at: d.otp_sent_at,
    signed_at: d.signed_at, cert_no: d.cert_no, signed_sha: d.signed_sha, cert_sha: d.cert_sha, orig_sha: d.orig_sha, revoked_at: d.revoked_at, revoke_reason: d.revoke_reason,
    created: d.created, geo: d.geo, ip: d.ip };
}

const ROUTES = {
  async "POST new"({ request, env }) {
    const len = +request.headers.get("content-length") || 0;
    if (len > SS_MAX) return bad("The document is over 25 MB. Make it smaller (PDF tools → Compress) and try again.");
    const buf = await request.arrayBuffer();
    if (buf.byteLength > SS_MAX) return bad("The document is over 25 MB.");
    const b = new Uint8Array(buf, 0, Math.min(5, buf.byteLength));
    if (!(b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)) return bad("That isn't a PDF.");
    let pdf;
    try { pdf = await PDFDocument.load(buf); } catch (e) { return bad(/encrypt/i.test(String(e && e.message)) ? "This PDF is password-protected. Remove the protection and try again." : "This PDF couldn't be read."); }
    if (pdf.isEncrypted) return bad("This PDF is password-protected. Remove the protection and try again.");
    const pages = pdf.getPageCount();
    if (!pages) return bad("This PDF has no pages.");
    const title = str(decodeURIComponent(request.headers.get("x-title") || ""), 160) || "Document";
    const files = parse(decodeURIComponent(request.headers.get("x-files") || ""), []).filter((x) => typeof x === "string").map((x) => x.slice(0, 160)).slice(0, 30);
    const id = docId(), t = now(), key = `selfsign/${id}/original.pdf`, sha = await sha256buf(buf);
    await env.RESUMES.put(key, buf, { httpMetadata: { contentType: "application/pdf" } });
    await env.DB.prepare(`INSERT INTO selfsign_docs (id, title, file_names, pages, page_sizes, orig_key, orig_sha, orig_size, status, created, updated)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'draft',?9,?9)`).bind(id, title, JSON.stringify(files), pages, JSON.stringify(pageSizes(pdf)), key, sha, buf.byteLength, t).run();
    const d = await getDoc(env, id);
    await ssLog(env, d, { actor: ACTOR, action: "Document uploaded", detail: `${title} · ${pages} page${pages > 1 ? "s" : ""} · SHA-256 ${sha}`, request });
    return json({ ok: true, doc: pub(d) });
  },

  async "GET list"({ env }) {
    const rs = (await env.DB.prepare(`SELECT * FROM selfsign_docs ORDER BY created DESC LIMIT 300`).all()).results;
    // drafts nobody finished are cleaned up after 14 days
    const old = rs.filter((d) => d.status === "draft" && Date.parse(d.created) < Date.now() - 14 * 864e5);
    for (const d of old) await dropDoc(env, d);
    return json({ ok: true, docs: rs.filter((d) => !old.includes(d)).map(pub) });
  },

  async "GET item"({ request, env }) {
    const d = await getDoc(env, new URL(request.url).searchParams.get("id"));
    if (!d) return bad("Not found.", 404);
    const ev = (await env.DB.prepare(`SELECT action, detail, ip, geo, at FROM selfsign_events WHERE doc_id = ?1 ORDER BY id`).bind(d.id).all()).results;
    const chain = await ssChain(env, d.id, d.sealed_hash);
    const seal = d.seal ? d.seal === await sealOf(env, d) : null;
    return json({ ok: true, doc: pub(d), events: ev, chain: chain.ok, seal });
  },

  async "GET file"({ request, env }) {
    const u = new URL(request.url), d = await getDoc(env, u.searchParams.get("id")), k = u.searchParams.get("k");
    if (!d) return bad("Not found.", 404);
    const key = k === "signed" ? d.signed_key : k === "certificate" ? d.cert_key : d.orig_key;
    if (!key) return bad("That file isn't ready.", 404);
    const obj = await env.RESUMES.get(key);
    if (!obj) return bad("The file is missing from storage.", 404);
    const base = safeName(d.title), name = k === "signed" ? `${base} (signed).pdf` : k === "certificate" ? `${base} - certificate ${d.cert_no}.pdf` : `${base}.pdf`;
    return new Response(obj.body, { headers: { "content-type": "application/pdf", "cache-control": "private, no-store", "x-content-type-options": "nosniff",
      "content-disposition": `${u.searchParams.get("inline") ? "inline" : "attachment"}; filename="${name.replace(/["\\\r\n]/g, "")}"` } });
  },

  async "POST code"({ request, env }) {
    const b = await readJson(request, 4000) || {};
    const d = await getDoc(env, b.id);
    if (!d) return bad("Not found.", 404);
    if (d.status !== "draft") return bad("This document is already signed.");
    const name = str(b.name, 120), email = str(b.email, 160).toLowerCase(), title = str(b.title, 120);
    if (name.length < 2) return bad("Enter the signer's full name.");
    if (!isEmail(email)) return bad("Enter a valid email address.");
    if (d.otp_sent_at && Date.now() - Date.parse(d.otp_sent_at) < 30e3) return bad("A code was just sent. Wait 30 seconds before asking for another.");
    if ((d.otp_count || 0) >= 8) return bad("Too many codes for this document. Upload it again to start over.");
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, "0");
    const changed = (d.signer_email || "") !== email || (d.signer_name || "") !== name;
    const t = now(), exp = new Date(Date.now() + 10 * 60e3).toISOString();
    await env.DB.prepare(`UPDATE selfsign_docs SET signer_name = ?1, signer_email = ?2, signer_title = ?3, otp_hash = ?4, otp_expires = ?5, otp_tries = 0, otp_sent_at = ?6,
      otp_count = otp_count + 1${changed ? ", verified_at = NULL, sess_hash = NULL, sess_expires = NULL" : ""}, updated = ?6 WHERE id = ?7`)
      .bind(name, email, title, await otpHash(env, d.id, code), exp, t, d.id).run();
    Object.assign(d, { signer_name: name, signer_email: email, signer_title: title });
    const sent = await sendCode(env, d, code);
    if (!sent) return bad("The code email couldn't be sent. Check the email address (and that RESEND_API_KEY is set), then try again.", 502);
    await ssLog(env, d, { actor: ACTOR, action: "Verification code emailed", detail: `${name} <${email}>`, request });
    return json({ ok: true, sent_to: email });
  },

  async "POST confirm"({ request, env }) {
    const b = await readJson(request, 1000) || {};
    const d = await getDoc(env, b.id);
    if (!d) return bad("Not found.", 404);
    if (d.status !== "draft") return bad("This document is already signed.");
    const code = String(b.code || "").replace(/\D/g, "");
    if (!d.otp_hash || !d.otp_expires) return bad("Ask for a code first.");
    if (Date.parse(d.otp_expires) < Date.now()) return bad("That code has expired. Send a new one.");
    if ((d.otp_tries || 0) >= 5) return bad("Too many wrong tries. Send a new code.");
    if (code.length !== 6 || !same(await otpHash(env, d.id, code), d.otp_hash)) {
      await env.DB.prepare(`UPDATE selfsign_docs SET otp_tries = otp_tries + 1 WHERE id = ?1`).bind(d.id).run();
      await ssLog(env, d, { actor: ACTOR, action: "Wrong verification code entered", detail: d.signer_email, request });
      return bad(`That code isn't right. ${Math.max(0, 4 - (d.otp_tries || 0))} tries left.`);
    }
    const tok = randomToken(), t = now();
    await env.DB.prepare(`UPDATE selfsign_docs SET verified_at = ?1, otp_hash = NULL, otp_expires = NULL, sess_hash = ?2, sess_expires = ?3, updated = ?1 WHERE id = ?4`)
      .bind(t, await sessHash(env, d.id, tok), new Date(Date.now() + 2 * 3600e3).toISOString(), d.id).run();
    await ssLog(env, d, { actor: d.signer_name, action: "Email address verified", detail: `One-time code confirmed for ${d.signer_email}`, request });
    const sv = await env.DB.prepare(`SELECT * FROM selfsign_saved WHERE email = ?1`).bind(d.signer_email).first();
    const saved = sv && (sv.sig_png || sv.init_png) ? { sig: sv.sig_png, init: sv.init_png, sig_kind: sv.sig_kind, init_kind: sv.init_kind, name: sv.name, updated: sv.updated } : null;
    return json({ ok: true, sess: tok, verified_at: t, saved });
  },

  async "POST sign"({ request, env }) {
    const b = await readJson(request, 1500000) || {};
    const d = await getDoc(env, b.id);
    if (!d) return bad("Not found.", 404);
    if (d.status !== "draft") return bad("This document is already signed.");
    if (!d.verified_at || !d.sess_hash || !b.sess || !same(await sessHash(env, d.id, String(b.sess)), d.sess_hash)) return bad("Verify the signer's email before signing.", 403);
    if (Date.parse(d.sess_expires) < Date.now()) return bad("The email verification has expired (2 hours). Send a new code.", 403);
    if (b.consent !== true) return bad("The signer must agree to sign electronically.");
    const sizes = parse(d.page_sizes, []);
    const raw = Array.isArray(b.fields) ? b.fields.slice(0, SS_MAX_FIELDS + 1) : [];
    if (raw.length > SS_MAX_FIELDS) return bad("Too many fields.");
    const num = (v) => Math.max(0, Math.min(1, +v || 0));
    const fields = raw.map((f) => ({ type: String(f.type), page: Math.floor(+f.page), x: num(f.x), y: num(f.y), w: num(f.w), h: num(f.h),
      value: f.type === "checkbox" ? (f.value ? "1" : "0") : str(String(f.value ?? ""), 300), fmt: DATE_FORMATS[f.fmt] ? f.fmt : "long", size: Math.max(6, Math.min(24, +f.size || 11)) }))
      .filter((f) => SS_TYPES.includes(f.type) && f.page >= 0 && f.page < sizes.length && f.w > 0.002 && f.h > 0.002);
    if (!fields.some((f) => f.type === "signature" || f.type === "initials")) return bad("Place at least one signature or initials field.");
    const needSig = fields.some((f) => f.type === "signature"), needInit = fields.some((f) => f.type === "initials");
    if (needSig && !pngOk(b.sig)) return bad("Adopt a signature first.");
    if (needInit && !pngOk(b.init) && !pngOk(b.sig)) return bad("Adopt initials first.");
    const kinds = ["drawn", "typed", "upload"];
    const reused = [b.sig_saved && needSig ? "signature" : "", b.init_saved && needInit ? "initials" : ""].filter(Boolean);
    const tz = (() => { const z = str(b.tz, 60); try { new Intl.DateTimeFormat("en-CA", { timeZone: z }); return z; } catch { return ""; } })() || "America/Regina";
    const t = now();
    Object.assign(d, { signed_at: t, tz, ip: clientIp(request), ua: clientUa(request), geo: clientGeo(request),
      sig_png: needSig ? b.sig : null, init_png: needInit ? (pngOk(b.init) ? b.init : b.sig) : null,
      sig_kind: kinds.includes(b.sig_kind) ? b.sig_kind : "drawn", init_kind: kinds.includes(b.init_kind) ? b.init_kind : "drawn" });
    await ssLog(env, d, { actor: d.signer_name, action: "Agreed to sign electronically", detail: CONSENT, request });
    if (reused.length) await ssLog(env, d, { actor: d.signer_name, action: `Saved ${reused.join(" and ")} reused`, detail: `Adopted at an earlier signing for ${d.signer_email}; offered only after this signing's email verification`, request });
    const cnt = (k) => fields.filter((f) => f.type === k).length;
    await ssLog(env, d, { actor: d.signer_name, action: "Document signed", detail: `${cnt("signature")} signature(s), ${cnt("initials")} initial(s), ${fields.length} field(s) in all, on ${new Set(fields.map((f) => f.page)).size} page(s)`, request });

    // signed PDF (no reference printed on the pages)
    const signedBytes = await stampSigned(env, d, fields);
    const signedSha = await sha256buf(signedBytes);
    let cert = certNumber();
    for (let i = 0; i < 5 && await env.DB.prepare(`SELECT 1 FROM selfsign_docs WHERE cert_no = ?1`).bind(cert).first(); i++) cert = certNumber();
    d.cert_no = cert; d.signed_sha = signedSha;
    await ssLog(env, d, { actor: "WorkerPool", action: "Signed document sealed and certificate issued", detail: `Certificate ${cert} · signed SHA-256 ${signedSha}` });
    d.sealed_hash = d.last_hash;
    const events = (await env.DB.prepare(`SELECT * FROM selfsign_events WHERE doc_id = ?1 ORDER BY id`).bind(d.id).all()).results;
    const certBytes = await buildCertificate(env, d, fields, events, signedSha);
    d.cert_sha = await sha256buf(certBytes);
    d.seal = await sealOf(env, d);
    const sk = `selfsign/${d.id}/signed.pdf`, ck = `selfsign/${d.id}/certificate.pdf`;
    await env.RESUMES.put(sk, signedBytes, { httpMetadata: { contentType: "application/pdf" } });
    await env.RESUMES.put(ck, certBytes, { httpMetadata: { contentType: "application/pdf" } });
    await env.DB.prepare(`UPDATE selfsign_docs SET status = 'signed', signed_at = ?1, tz = ?2, ip = ?3, ua = ?4, geo = ?5, sig_png = ?6, init_png = ?7, sig_kind = ?8, init_kind = ?9,
      fields = ?10, cert_no = ?11, signed_key = ?12, signed_sha = ?13, signed_size = ?14, cert_key = ?15, cert_sha = ?16, seal = ?17, sealed_hash = ?18, sess_hash = NULL, updated = ?1 WHERE id = ?19`)
      .bind(t, tz, d.ip, d.ua, d.geo, d.sig_png, d.init_png, d.sig_kind, d.init_kind, JSON.stringify(fields), cert, sk, signedSha, signedBytes.byteLength, ck, d.cert_sha, d.seal, d.sealed_hash, d.id).run();
    if (b.remember !== false) {
      const old = await env.DB.prepare(`SELECT * FROM selfsign_saved WHERE email = ?1`).bind(d.signer_email).first();
      const sp = d.sig_png || (old && old.sig_png) || null, ip = (needInit && pngOk(b.init) ? b.init : null) || (old && old.init_png) || null;
      const sk = d.sig_png ? d.sig_kind : old && old.sig_kind, ik = needInit && pngOk(b.init) ? d.init_kind : old && old.init_kind;
      await env.DB.prepare(`INSERT INTO selfsign_saved (email, name, sig_png, init_png, sig_kind, init_kind, created, updated, uses) VALUES (?1,?2,?3,?4,?5,?6,?7,?7,1)
        ON CONFLICT(email) DO UPDATE SET name = excluded.name, sig_png = excluded.sig_png, init_png = excluded.init_png, sig_kind = excluded.sig_kind, init_kind = excluded.init_kind, updated = excluded.updated, uses = uses + 1`)
        .bind(d.signer_email, d.signer_name, sp, ip, sk || null, ik || null, t).run();
    }
    let emailed = false;
    if (b.email_copy !== false) {
      emailed = await sendCopy(env, d, d.signer_email, signedBytes, certBytes);
      if (emailed) await ssLog(env, d, { actor: "WorkerPool", action: "Signed copy and certificate emailed", detail: d.signer_email });
    }
    return json({ ok: true, doc: pub(await getDoc(env, d.id)), emailed });
  },

  async "GET saved"({ request, env }) {
    const email = str(new URL(request.url).searchParams.get("email"), 160).toLowerCase();
    if (!isEmail(email)) return json({ ok: true, exists: false });
    const sv = await env.DB.prepare(`SELECT name, sig_png IS NOT NULL AS s, init_png IS NOT NULL AS i, updated, uses FROM selfsign_saved WHERE email = ?1`).bind(email).first();
    return json({ ok: true, exists: !!sv, name: sv && sv.name, has_sig: !!(sv && sv.s), has_init: !!(sv && sv.i), updated: sv && sv.updated, uses: sv && sv.uses });
  },

  async "POST forget"({ request, env }) {
    const b = await readJson(request, 1000) || {};
    const email = str(b.email, 160).toLowerCase();
    if (!isEmail(email)) return bad("Enter a valid email.");
    await env.DB.prepare(`DELETE FROM selfsign_saved WHERE email = ?1`).bind(email).run();
    return json({ ok: true });
  },

  async "POST email"({ request, env }) {
    const b = await readJson(request, 4000) || {};
    const d = await getDoc(env, b.id);
    if (!d || d.status === "draft") return bad("Not signed yet.");
    const list = String(b.to || "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!list.length || list.length > 10 || !list.every(isEmail)) return bad("Enter up to 10 valid email addresses.");
    const [s, c] = await Promise.all([env.RESUMES.get(d.signed_key), env.RESUMES.get(d.cert_key)]);
    if (!s || !c) return bad("The signed files are missing from storage.");
    const sb = new Uint8Array(await s.arrayBuffer()), cb = new Uint8Array(await c.arrayBuffer());
    const note = str(b.note, 600), sent = [];
    for (const to of list) if (await sendCopy(env, d, to, sb, cb, note)) sent.push(to);
    if (sent.length) await ssLog(env, d, { actor: ACTOR, action: "Signed copy and certificate emailed", detail: sent.join(", "), request });
    return sent.length ? json({ ok: true, sent }) : bad("The email couldn't be sent.", 502);
  },

  async "POST revoke"({ request, env }) {
    const b = await readJson(request, 2000) || {};
    const d = await getDoc(env, b.id);
    if (!d || d.status !== "signed") return bad("Only a signed document can be revoked.");
    const reason = str(b.reason, 300);
    if (reason.length < 3) return bad("Give a short reason.");
    const t = now();
    await env.DB.prepare(`UPDATE selfsign_docs SET status = 'revoked', revoked_at = ?1, revoke_reason = ?2, updated = ?1 WHERE id = ?3`).bind(t, reason, d.id).run();
    await ssLog(env, d, { actor: ACTOR, action: "Signature revoked", detail: reason, request });
    return json({ ok: true });
  },

  async "POST delete"({ request, env }) {
    const b = await readJson(request, 1000) || {};
    const d = await getDoc(env, b.id);
    if (!d) return bad("Not found.", 404);
    if (d.status === "signed") return bad("A signed document can't be deleted: revoke it first (the verify page will say it was revoked).");
    await dropDoc(env, d);
    return json({ ok: true });
  },
};

async function dropDoc(env, d) {
  for (const k of [d.orig_key, d.signed_key, d.cert_key]) if (k) await env.RESUMES.delete(k).catch(() => {});
  if (d.status === "draft") {
    await env.DB.batch([env.DB.prepare(`DELETE FROM selfsign_events WHERE doc_id = ?1`).bind(d.id), env.DB.prepare(`DELETE FROM selfsign_docs WHERE id = ?1`).bind(d.id)]);
  } else {
    // revoked: the record stays so the verify page can still say it was revoked; the files are gone
    await env.DB.prepare(`UPDATE selfsign_docs SET orig_key = NULL, signed_key = NULL, cert_key = NULL, sig_png = NULL, init_png = NULL, updated = ?1 WHERE id = ?2`).bind(now(), d.id).run();
  }
}
