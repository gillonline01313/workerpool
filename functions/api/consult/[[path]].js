/* Public consultation link for one RCIC firm: /consult/<code>.
   The visitor gives their name and phone (email and a question are optional) and gets a private chat + browser call.
   The phone number is filed only in that firm's CRM. */
import { json, readJson, str, isEmail, sha256hex } from "../../_lib.js";
import { ensurePartners } from "../../_partners.js";
import { ensureCrmBridge, upsertContact, ensureChatLink, phoneKey, chatLinkUrl } from "../../_crm_bridge.js";
import { ccAddMsg } from "../../_chat_core.js";

const ago = (ms) => new Date(Date.now() - ms).toISOString();

async function firmByCode(env, code) {
  const c = String(code || "").trim();
  if (c.length < 6 || c.length > 40 || !/^[A-Za-z0-9_-]+$/.test(c)) return null;
  const p = await env.DB.prepare(`SELECT id, firm, contact, city, province, status, consult_code FROM partners WHERE consult_code = ?1`).bind(c).first();
  if (!p || p.status !== "active") return null;
  return p;
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await ensurePartners(env);
  await ensureCrmBridge(env);
  const route = (params.path || []).join("/"), m = request.method, url = new URL(request.url);
  try {
    if (route === "info" && m === "GET") {
      const p = await firmByCode(env, url.searchParams.get("c"));
      if (!p) return json({ ok: false, error: "This consultation link isn't active." }, 404);
      return json({ ok: true, firm: p.firm, contact: p.contact, place: [p.city, p.province].filter(Boolean).join(", ") });
    }
    if (route === "start" && m === "POST") return await start(request, env);
    return json({ ok: false, error: "Not found." }, 404);
  } catch (e) {
    console.error("consult", route, e);
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

async function start(request, env) {
  const b = await readJson(request, 6000);
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  if (b.website) return json({ ok: true });
  const p = await firmByCode(env, b.code);
  if (!p) return json({ ok: false, error: "This consultation link isn't active." }, 404);
  const name = str(b.name, 120), phone = str(b.phone, 40), email = str(b.email, 160).toLowerCase(), query = str(b.query, 4000);
  if (!name) return json({ ok: false, error: "Enter your name." }, 400);
  if (!phoneKey(phone)) return json({ ok: false, error: "Enter a phone number we can reach you on." }, 400);
  if (email && !isEmail(email)) return json({ ok: false, error: "Check your email address." }, 400);
  const ip = await sha256hex("consult:" + (request.headers.get("cf-connecting-ip") || ""));
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM cc_links WHERE origin = ?1 AND created > ?2`).bind(ip, ago(3600e3)).first();
  if (recent && recent.n >= 8) return json({ ok: false, error: "Too many new chats from this connection. Try again later." }, 429);
  const { contact } = await upsertContact(env, { name, phone, email, source: "Consultation", partner_id: p.id });
  const link = await ensureChatLink(env, contact, { origin: ip });
  if (query) await ccAddMsg(env, link, "client", { body: query });
  return json({ ok: true, token: link.token, url: chatLinkUrl(env, link.token), firm: p.firm });
}
