// Who a client email comes from. When an RCIC is chosen for a file (Final review, Intake forms, Temporary forms, eSign),
// the client sees the RCIC and their organization as the sender:
//   From: "Ritesh Vaid | Ruby Immigration · powered by WorkerPool Canada" <the usual sending address>
// (name and organization as saved on the RCIC's profile) and the text ends with the RCIC's sign-off.
// No RCIC chosen: the email goes out as WorkerPool, as before.
// Replies to an RCIC email go to info@workerpool.ca (RCIC_REPLY_TO overrides) and to the RCIC, never the admin's own inbox.
//
// The RCIC is kept in the loop on their files (their email on the RCIC profile; none saved: nothing is sent to them):
//   rcicCopy   a copy of every email a client gets in their name. Private links are left out: they open the client's own
//              page. One-time signing codes are never copied (functions/api/esign sends those without a copy).
//   rcicAlert  every notice about something a client did (status request, form sent, message, signature...). Their reply
//              goes to the client, with WorkerPool copied; WorkerPool can answer from the tool instead.
// sendEmail (functions/_lib.js) does both by itself: asRcic sets opts.rcCopy, noticeFrom (functions/_ptools.js) sets
// opts.rcAlert. Code that calls Resend itself calls them directly.
import { noEmail, hideStandIn } from "./_noemail.js";

let ready = false;
// rcic_profiles is the one list of RCICs (managed in Final review and Intake forms); rcic_id columns on the files that can have one.
export async function rcicTables(env) {
  if (ready) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS rcic_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, licence TEXT, firm TEXT, address TEXT, phone TEXT, email TEXT, updated TEXT)`).run();
  for (const t of ["intakes", "intake_invites", "quick_forms", "esign_envelopes", "card_requests", "cc_links"]) { try { await env.DB.prepare(`ALTER TABLE ${t} ADD COLUMN rcic_id TEXT`).run(); } catch (e) {} }
  ready = true;
}
export async function rcicList(env) { await rcicTables(env); return (await env.DB.prepare(`SELECT * FROM rcic_profiles ORDER BY name`).all()).results; }
export async function rcicGet(env, id) {
  if (!id) return null;
  await rcicTables(env);
  return env.DB.prepare(`SELECT * FROM rcic_profiles WHERE id = ?1`).bind(String(id).slice(0, 40)).first();
}
const clean = (s) => String(s || "").replace(/["<>\\\r\n]/g, "").replace(/\s+/g, " ").trim();
// The sender name shown in the client's inbox.
export function rcicFromName(rc) {
  if (!rc || !clean(rc.name)) return "";
  return `${clean(rc.name)}${clean(rc.firm) ? " | " + clean(rc.firm) : ""} · powered by WorkerPool Canada`.slice(0, 140);
}
// The sign-off added at the end of the email text.
export function rcicSignoff(rc) {
  if (!rc || !clean(rc.name)) return "";
  return `\n\n${clean(rc.name)}, Regulated Canadian Immigration Consultant${clean(rc.licence) ? ` (CICC licence ${clean(rc.licence)})` : ""}${clean(rc.firm) ? `\n${clean(rc.firm)}` : ""}\nPowered by WorkerPool Canada · workerpool.ca`;
}
// For sendEmail(env, to, subject, text, replyTo, opts): { text, opts } with the RCIC as the sender (or unchanged without one).
export async function asRcic(env, rcicId, text, opts = {}) {
  const rc = await rcicGet(env, rcicId).catch(() => null);
  if (!rc) return { rc: null, text, opts };
  // the RCIC's sign-off takes the place of the plain "WorkerPool" one
  return { rc, text: String(text).replace(/\n+WorkerPool\s*$/, "") + rcicSignoff(rc), opts: { ...opts, fromName: rcicFromName(rc), replyTo: rcicReplyTo(env, rc), rcCopy: rc } };
}
// A sender header for code that builds the Resend message itself.
const HUB = (env) => env.RCIC_REPLY_TO || "info@workerpool.ca";
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
export const rcicEmail = (rc) => { const e = String((rc && rc.email) || "").trim(); return /^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/.test(e) ? e : ""; };
// With the RCIC: [WorkerPool, RCIC], so a client's reply reaches both.
export const rcicReplyTo = (env, rc) => { const e = rcicEmail(rc); return e && !same(e, HUB(env)) ? [HUB(env), e] : HUB(env); };

// WorkerPool links that open someone's own page (a token, an id or a query) are not passed on; public pages stay.
export function hideLinks(env, text) {
  let own = "workerpool.ca"; try { own = new URL(env.SITE_URL).hostname; } catch (e) {}
  return String(text).replace(/https?:\/\/[^\s<>"')\]]+/g, (u) => {
    let x; try { x = new URL(u); } catch (e) { return u; }
    const ours = x.hostname === own || /(^|\.)workerpool\.(ca|pages\.dev)$/.test(x.hostname);
    return ours && (x.search || x.hash || (!/^\/(news|blog)\//.test(x.pathname) && /[A-Za-z0-9_-]{16,}/.test(x.pathname))) ? "[private link, sent only to the client]" : u;
  });
}
// The admin console isn't open to the RCIC: drop its links and the sentence that introduces them.
export function withoutAdmin(text) {
  const out = [];
  for (const l of String(text).split("\n")) {
    if (!/\/admin\/|\badmin →/i.test(l)) { out.push(l); continue; }
    if (/^\s*https?:/.test(l) && out.length && /:\s*$/.test(out[out.length - 1])) out.pop();
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
// Resend takes a few emails a second and an RCIC's copy goes right after the client's email: when it says "too many", wait and try again.
export async function resendPost(init) {
  let r;
  if (String(init.body || "").includes("no-email.invalid")) {   // a client with no email (functions/_noemail.js): nothing goes to or names the stand-in
    const m = JSON.parse(init.body), list = (v) => [].concat(v || []).filter((x) => !noEmail(x));
    if (!(m.to = list(m.to)).length) return new Response("{}", { status: 422 });
    if (m.reply_to) { m.reply_to = list(m.reply_to); if (!m.reply_to.length) delete m.reply_to; }
    init = { ...init, body: hideStandIn(JSON.stringify(m), "no email") };
  }
  for (let i = 0; i < 4; i++) { if (i) await new Promise((ok) => setTimeout(ok, 1100)); r = await fetch("https://api.resend.com/emails", init); if (r.status !== 429) break; }
  return r;
}
async function post(env, rc, msg, idem) {
  const base = env.MAIL_FROM || "WorkerPool <noreply@workerpool.ca>", addr = (base.match(/<([^>]+)>/) || [, base])[1];
  try {
    const r = await resendPost({ method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", ...(idem ? { "Idempotency-Key": idem } : {}) },
      body: JSON.stringify({ from: quotedFrom(rcicFromName(rc), addr), to: [rcicEmail(rc)], ...msg }) });
    if (r.ok) { const j = await r.json().catch(() => ({})); return { ok: true, id: j.id || null }; }
    console.error("rcic email refused", r.status);
  } catch (e) { console.error("rcic email", e && e.message); }
  return { ok: false };
}
// Never throws: the client's own email has already gone out. to: one address or several.
export async function rcicCopy(env, rc, { to, subject, text, attachments, sendAt, idem }) {
  const me = rcicEmail(rc), who = [].concat(to || []).filter((t) => t && !same(t, me));
  if (!env.RESEND_API_KEY || !me || !who.length) return { ok: false };
  const body = hideLinks(env, text), hid = body !== String(text);
  return post(env, rc, {
    subject: `Copy: ${subject}`.slice(0, 250), reply_to: HUB(env), ...(sendAt ? { scheduled_at: sendAt } : {}), ...(attachments && attachments.length ? { attachments } : {}),
    text: `Copy for ${clean(rc.name)}: this email went to ${who.join(", ")} in your name.\nIf they reply, the reply comes to you and to WorkerPool. A reply to this copy goes to WorkerPool only, not to the client.${hid ? "\nThe client's private links are left out." : ""}\n\n--------------------\nSubject: ${subject}\n\n${body}`,
  }, idem);
}
// client: the client's address, so the RCIC can answer them by replying.
export async function rcicAlert(env, rc, { client, subject, text }) {
  const me = rcicEmail(rc); if (!env.RESEND_API_KEY || !me) return { ok: false };
  const c = [].concat(client || []).find((x) => !noEmail(x) && rcicEmail({ email: x }) && !same(x, me));
  return post(env, rc, { subject, reply_to: c ? [c, HUB(env)] : HUB(env),
    text: `${hideLinks(env, withoutAdmin(text))}\n\n--------------------\n${c ? `To answer, reply to this email: it goes to ${c}, with WorkerPool copied. If you leave it, WorkerPool can answer from the file.` : "WorkerPool has this too. A reply to this email goes to WorkerPool."}` });
}
export const quotedFrom = (name, addr) => `"${clean(name).slice(0, 140)}" <${addr}>`;
