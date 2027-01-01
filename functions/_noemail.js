// Clients without an email (WhatsApp & Telegram bot). users.email is unique and required, so their account holds a stand-in
// address made from their phone number. It is never shown, never emailed (json() in _lib.js, resendPost() in _rcic.js) and
// isEmail() refuses it, so nobody can sign up with one. The random part stops a guessed address matching.
const RE = /phone-\d+\.[0-9a-f]+@no-email\.invalid/gi;
export const noEmail = (e) => /@no-email\.invalid$/i.test(String(e || "").trim());
export const realEmail = (e) => (noEmail(e) ? "" : e || "");
export const hideStandIn = (s, to = "") => (s.includes("no-email.invalid") ? s.replace(RE, to) : s);
// Digits with the country code ("" when it isn't a full number). Ten digits alone are a Canadian or US number.
export function phoneKey(p) {
  let d = String(p || "").replace(/\D/g, "").replace(/^00/, ""); if (d.length === 10) d = "1" + d;
  return d.length >= 8 && d.length <= 15 ? d : "";
}
export const standIn = (key) => `phone-${key}.${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}@no-email.invalid`;
// The client's real email, once known: the account moves to it, so emails and "Forgot password" work from then on.
export async function giveEmail(env, userId, email) {
  email = String(email || "").trim().toLowerCase().slice(0, 120);
  if (noEmail(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email doesn't look right." };
  if (await env.DB.prepare(`SELECT 1 FROM users WHERE email = ?1`).bind(email).first()) return { error: "Another account already uses that email." };
  try {
    const r = await env.DB.prepare(`UPDATE users SET email = ?1, profile = CASE WHEN json_valid(profile) THEN json_set(profile, '$.email', ?1) ELSE profile END WHERE id = ?2 AND email LIKE '%@no-email.invalid'`).bind(email, userId).run();
    return r.meta.changes ? { ok: true, email } : { error: "This client already has an email." };
  } catch { return { error: "Another account already uses that email." }; }
}
