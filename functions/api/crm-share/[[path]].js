// Shared CRM logins (see functions/_crmshare.js).
//
// Shared user (page /team-crm/):
//   POST login { username, password } · POST logout · POST password { current, password }
// Admin (x-admin-key):
//   GET  admin/users                                      every shared login (no passwords)
//   POST admin/user { id?, name, username, password?, tag }  add one (password required) or edit one (password optional = keep)
//   POST admin/status { id, status }                      active | paused (paused signs them out everywhere)
//   POST admin/delete { id }
import { json, readJson, str, hashPassword, checkPassword, sha256hex } from "../../_lib.js";
import { ensureShare, createShareSession, shareCookie, shareToken, getShareUser, cleanTag, cleanUsername, MAX_FAILS, LOCK_MIN } from "../../_crmshare.js";

const nowIso = () => new Date().toISOString();
function same(a, b) { if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
const withCookie = (o, cookie, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "set-cookie": cookie } });
const site = (env) => env.SITE_URL || "https://workerpool.ca";

export async function onRequest({ request, env, params }) {
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await ensureShare(env);
  const route = (params.path || []).join("/"), m = request.method;
  try {
    if (route.startsWith("admin/")) {
      if (!isAdmin(request, env)) return json({ ok: false, error: "Wrong admin key." }, 401);
      return await admin(env, route.slice(6), m, request);
    }
    if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
    if (route === "login") return await login(request, env);
    if (route === "logout") {
      const t = shareToken(request);
      if (t) await env.DB.prepare(`DELETE FROM crm_share_sessions WHERE token_hash = ?1`).bind(await sha256hex(t)).run();
      return withCookie({ ok: true }, shareCookie("", 0));
    }
    if (route === "password") {
      const u = await getShareUser(request, env);
      if (!u) return json({ ok: false, error: "Please sign in again.", auth: true }, 401);
      const b = await readJson(request, 2000) || {};
      if (!(await checkPassword(String(b.current || ""), u.pass_hash))) return json({ ok: false, error: "Your current password doesn't match." }, 400);
      const pw = String(b.password || "");
      if (pw.length < 8) return json({ ok: false, error: "Use at least 8 characters for the new password." }, 400);
      await env.DB.prepare(`UPDATE crm_share_users SET pass_hash = ?1 WHERE id = ?2`).bind(await hashPassword(pw), u.id).run();
      return json({ ok: true });
    }
    return json({ ok: false, error: "Not found." }, 404);
  } catch (e) {
    console.error("crm-share", route, e);
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

async function login(request, env) {
  const b = await readJson(request, 2000) || {};
  const bad = () => json({ ok: false, error: "Username or password doesn't match." }, 401);
  const u = await env.DB.prepare(`SELECT * FROM crm_share_users WHERE username = ?1`).bind(cleanUsername(b.username)).first();
  if (!u) return bad();
  const now = new Date();
  if (u.locked_until && u.locked_until > now.toISOString()) return json({ ok: false, error: `Too many attempts. Try again in ${LOCK_MIN} minutes.` }, 429);
  if (!(await checkPassword(String(b.password || ""), u.pass_hash))) {
    const fails = (u.fail_count || 0) + 1;
    await env.DB.prepare(`UPDATE crm_share_users SET fail_count = ?1, locked_until = ?2 WHERE id = ?3`)
      .bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? new Date(now.getTime() + LOCK_MIN * 60000).toISOString() : "", u.id).run();
    return bad();
  }
  if (u.status !== "active") return json({ ok: false, error: "This login is paused. Contact WorkerPool." }, 403);
  await env.DB.prepare(`UPDATE crm_share_users SET fail_count = 0, locked_until = '', last_login = ?1 WHERE id = ?2`).bind(now.toISOString(), u.id).run();
  return withCookie({ ok: true, me: { name: u.name, username: u.username, tag: u.tag } }, await createShareSession(env, u.id));
}

async function admin(env, route, m, request) {
  if (route === "users" && m === "GET") {
    const users = (await env.DB.prepare(`SELECT id, name, username, tag, status, created, last_login FROM crm_share_users ORDER BY created`).all()).results;
    return json({ ok: true, users, link: site(env) + "/team-crm/" });
  }
  if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const b = await readJson(request, 4000) || {};
  if (route === "user") {
    const name = str(b.name, 80), username = cleanUsername(b.username), tag = cleanTag(b.tag), pw = String(b.password || "");
    if (!name) return json({ ok: false, error: "Enter the person's name." }, 400);
    if (username.length < 3) return json({ ok: false, error: "Pick a username of at least 3 letters or numbers." }, 400);
    if (tag.length < 2) return json({ ok: false, error: "Enter the internal-note tag this login can see, e.g. NPIS." }, 400);
    if ((pw || !b.id) && pw.length < 8) return json({ ok: false, error: "Use a password of at least 8 characters." }, 400);
    const taken = await env.DB.prepare(`SELECT id FROM crm_share_users WHERE username = ?1 AND id != ?2`).bind(username, str(b.id, 60)).first();
    if (taken) return json({ ok: false, error: "That username is taken. Pick another." }, 409);
    if (b.id) {
      const u = await env.DB.prepare(`SELECT * FROM crm_share_users WHERE id = ?1`).bind(str(b.id, 60)).first();
      if (!u) return json({ ok: false, error: "Login not found." }, 404);
      await env.DB.prepare(`UPDATE crm_share_users SET name = ?1, username = ?2, tag = ?3${pw ? ", pass_hash = ?5, fail_count = 0, locked_until = ''" : ""} WHERE id = ?4`)
        .bind(...[name, username, tag, u.id, ...(pw ? [await hashPassword(pw)] : [])]).run();
      // a new password or a different tag signs them out everywhere
      if (pw || tag !== u.tag) await env.DB.prepare(`DELETE FROM crm_share_sessions WHERE user_id = ?1`).bind(u.id).run();
      return json({ ok: true, id: u.id });
    }
    const id = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO crm_share_users (id, name, username, pass_hash, tag, status, created) VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6)`)
      .bind(id, name, username, await hashPassword(pw), tag, nowIso()).run();
    return json({ ok: true, id });
  }
  const u = await env.DB.prepare(`SELECT * FROM crm_share_users WHERE id = ?1`).bind(str(b.id, 60)).first();
  if (!u) return json({ ok: false, error: "Login not found." }, 404);
  if (route === "status") {
    const st = b.status === "paused" ? "paused" : "active";
    await env.DB.prepare(`UPDATE crm_share_users SET status = ?1 WHERE id = ?2`).bind(st, u.id).run();
    if (st === "paused") await env.DB.prepare(`DELETE FROM crm_share_sessions WHERE user_id = ?1`).bind(u.id).run();
    return json({ ok: true });
  }
  if (route === "delete") {
    await env.DB.batch([env.DB.prepare(`DELETE FROM crm_share_sessions WHERE user_id = ?1`).bind(u.id), env.DB.prepare(`DELETE FROM crm_share_users WHERE id = ?1`).bind(u.id)]);
    return json({ ok: true });
  }
  return json({ ok: false, error: "Not found." }, 404);
}
