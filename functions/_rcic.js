// Who a client email comes from. When an RCIC is chosen for a file (Final review, Intake forms, Temporary forms, eSign),
// the client sees the RCIC and their organization as the sender:
//   From: "Ritesh Vaid | Ruby Immigration · powered by WorkerPool Canada" <the usual sending address>
// (name and organization as saved on the RCIC's profile) and the text ends with the RCIC's sign-off.
// No RCIC chosen: the email goes out as WorkerPool, as before.
// Replies to an RCIC email always go to info@workerpool.ca (RCIC_REPLY_TO overrides), never the admin's own inbox.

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
  return { rc, text: String(text).replace(/\n+WorkerPool\s*$/, "") + rcicSignoff(rc), opts: { ...opts, fromName: rcicFromName(rc), replyTo: rcicReplyTo(env) } };
}
// A sender header for code that builds the Resend message itself.
export const rcicReplyTo = (env) => env.RCIC_REPLY_TO || "info@workerpool.ca";
export const quotedFrom = (name, addr) => `"${clean(name).slice(0, 140)}" <${addr}>`;
