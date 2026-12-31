// WhatsApp & Telegram bot API (functions/_wabot.js). Admin routes need x-admin-key; hook is Meta's webhook, tg Telegram's.
//   GET  hook     Meta's one-time check of the address (our verify code)
//   POST hook     messages and delivery reports, signed by Meta with the app secret (anything unsigned is refused)
//   POST tg       Telegram's updates, with the secret we gave Telegram (anything else is refused)
//   POST telegram {token}   connects the clients' Telegram bot (not the admin alerts bot) and sets its webhook · {off: true} disconnects it
//   GET  settings · POST settings {token, phone_id, secret}   secrets are saved, never sent back
//   GET  list · forms · badge · chat?id=
//   POST create {form}         approve a Temporary form for WhatsApp → the client's start link
//   POST reply {id, text}      the admin's approved reply · POST suggest {id, direction}   a draft only
//   POST state {id, to}        active | paused · POST seen {id} · POST delete {id}
import { json, readJson, str } from "../../_lib.js";
import { scopeOf } from "../../_scope.js";
import { rcicGet, rcicAlert } from "../../_rcic.js";
import { GRAPH, WINDOW, waTables, waSettings, waSet, waSend, askNext, onMessage, onTelegram, isTg, appOf, suggest } from "../../_wabot.js";
import { tgApi, tgSettings } from "../../_telegram.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
async function signed(secret, raw, header) {
  if (!secret || !header) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return same("sha256=" + hex(await crypto.subtle.sign("HMAC", k, raw)), header);
}
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => { let out = ""; while (out.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && out.length < 8) out += LETTERS[b % 31]; return out; };
// The client's start links (one file code; the first app they open it in is used) and a message ready to send.
const startOf = (s, c) => {
  if (!c.code) return null;
  const wa = s.number && s.token ? `https://wa.me/${s.number}?text=${encodeURIComponent(`Hi, I'm ready to start. My file code is WP-${c.code}`)}` : "", tg = s.tg_bot ? `https://t.me/${s.tg_bot}?start=${c.code}` : "";
  if (!wa && !tg) return null;
  const hi = `Hi ${String(c.name || "").split(/\s+/)[0]}, please `, end = " to send your information and documents. Our assistant will ask for one thing at a time";
  return { link: wa || tg, wa, tg, message: wa && tg ? `${hi}use one of these links${end}.\n\nWhatsApp: ${wa}\n\nTelegram: ${tg}` : `${hi}tap this link${end} on ${wa ? "WhatsApp" : "Telegram"}: ${wa || tg}` };
};

async function process(env, body, s) {
  for (const e of body.entry || []) for (const c of e.changes || []) {
    const v = c.value || {}; if (c.field !== "messages" || !v.metadata || String(v.metadata.phone_number_id) !== s.phone_id) continue;
    for (const m of v.messages || []) { try { await onMessage(env, m, ((v.contacts || [])[0] || {}).profile?.name || "", s); } catch (x) { console.error("wabot message", x && x.stack); } }
    for (const t of v.statuses || []) if (["delivered", "read", "failed"].includes(t.status))
      await env.DB.prepare(`UPDATE wa_msgs SET status = ?1 WHERE wa_id = ?2 AND status != 'read'`).bind(t.status === "failed" ? "failed: " + str(((t.errors || [])[0] || {}).title || "not delivered", 200) : t.status, t.id).run();
  }
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx, route = (params.path || []).join("/"), m = request.method, url = new URL(request.url);
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await waTables(env);
  const s = await waSettings(env);
  if (route === "hook") {
    if (m === "GET") return s.verify && url.searchParams.get("hub.mode") === "subscribe" && same(url.searchParams.get("hub.verify_token") || "", s.verify) ? new Response(url.searchParams.get("hub.challenge") || "", { headers: { "content-type": "text/plain" } }) : new Response("no", { status: 403 });
    const raw = await request.arrayBuffer();
    if (m !== "POST" || !(await signed(s.secret, raw, request.headers.get("x-hub-signature-256")))) return new Response("no", { status: 403 });
    let body; try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response("bad", { status: 400 }); }
    const work = process(env, body, s); if (ctx.waitUntil) ctx.waitUntil(work); else await work;   // answer Meta at once, or it sends the message again
    return new Response("ok");
  }
  if (route === "tg") {
    if (m !== "POST" || !s.tg_hook || !same(request.headers.get("x-telegram-bot-api-secret-token") || "", s.tg_hook)) return new Response("no", { status: 403 });
    try { const u = await readJson(request, 200000); if (u) await onTelegram(env, u, s); } catch (x) { console.error("wabot telegram", x && x.stack); }
    return new Response("ok");
  }
  const sc = await scopeOf(request, env);
  if (!sc || !sc.admin) return json({ ok: false, error: "Wrong admin key." }, 401);
  const one = async (id) => { const c = await env.DB.prepare(`SELECT * FROM wa_chats WHERE id = ?1`).bind(str(id, 60)).first(); if (c) { try { c.st = JSON.parse(c.st || "{}"); } catch { c.st = {}; } } return c; };
  const open = (c) => isTg(c) || !!c.last_in && Date.now() - Date.parse(c.last_in) < WINDOW;

  if (m === "GET") {
    if (route === "badge") return json({ ok: true, n: (await env.DB.prepare(`SELECT COUNT(*) AS n FROM wa_chats WHERE needs > 0`).first()).n });
    if (route === "settings") {
      if (!s.verify) { s.verify = newCode() + newCode(); await waSet(env, "verify", s.verify); }
      return json({ ok: true, ready: !!(s.token && s.phone_id && s.secret && s.number), tg_bot: s.tg_bot, phone_id: s.phone_id, number: s.number, has: { token: !!s.token, secret: !!s.secret }, hook: `${site(env)}/api/wabot/hook`, verify: s.verify });
    }
    if (route === "forms") {
      await env.DB.prepare(`SELECT 1 FROM quick_forms LIMIT 1`).first().catch(() => null);
      const r = await env.DB.prepare(`SELECT id, name, phone, json_extract(spec, '$.title') AS title, progress FROM quick_forms WHERE state = 'open' AND expires > ?1 AND COALESCE(partner_id, '') = '' AND id NOT IN (SELECT form_id FROM wa_chats WHERE form_id IS NOT NULL) ORDER BY created DESC LIMIT 100`).bind(new Date().toISOString()).all().catch(() => ({ results: [] }));
      return json({ ok: true, rows: r.results });
    }
    if (route === "list") {
      const r = await env.DB.prepare(`SELECT c.id, c.form_id, c.name, c.wa, c.code, c.state, c.needs, c.last_in, c.created, c.updated, q.progress, json_extract(q.spec, '$.title') AS title,
        (SELECT text FROM wa_msgs m WHERE m.chat_id = c.id ORDER BY m.at DESC LIMIT 1) AS last FROM wa_chats c LEFT JOIN quick_forms q ON q.id = c.form_id ORDER BY c.needs > 0 DESC, c.updated DESC LIMIT 300`).all();
      return json({ ok: true, rows: r.results.map((c) => ({ ...c, start: startOf(s, c), open: open(c), app: c.wa ? appOf(c) : "" })) });
    }
    if (route === "chat") {
      const c = await one(url.searchParams.get("id")); if (!c) return json({ ok: false, error: "That chat was deleted." }, 404);
      const q = c.form_id ? await env.DB.prepare(`SELECT progress, rcic_id, state, json_extract(spec, '$.title') AS title FROM quick_forms WHERE id = ?1`).bind(c.form_id).first() : null, rc = q ? await rcicGet(env, q.rcic_id) : null;
      const L = (await env.DB.prepare(`SELECT id, dir, who, text, at, status, media IS NOT NULL AS file FROM wa_msgs WHERE chat_id = ?1 ORDER BY at DESC LIMIT 300`).bind(c.id).all()).results.reverse();
      return json({ ok: true, row: { ...c, st: undefined, start: startOf(s, c), open: open(c), app: c.wa ? appOf(c) : "", title: q && q.title, progress: q && q.progress, rcic: rc && rc.name }, msgs: L });
    }
    return json({ ok: false, error: "Not found." }, 404);
  }
  if (m !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const b = (await readJson(request, 20000)) || {};
  if (route === "settings") {
    const token = str(b.token, 600) || s.token, pid = str(b.phone_id, 30) || s.phone_id, secret = str(b.secret, 100) || s.secret;
    if (!token || !/^\d{6,25}$/.test(pid) || !/^[0-9a-f]{32}$/i.test(secret)) return json({ ok: false, error: "Fill in all three: the access token, the phone number ID (digits only) and the app secret (32 characters)." }, 400);
    const r = await fetch(`${GRAPH}/${pid}?fields=display_phone_number,verified_name`, { headers: { Authorization: `Bearer ${token}` } }), j = await r.json().catch(() => ({}));
    if (!r.ok || !j.display_phone_number) return json({ ok: false, error: `Meta didn't accept these: ${str((j.error && j.error.message) || "no answer", 200)}` }, 400);
    for (const [k, v] of [["token", token], ["phone_id", pid], ["secret", secret], ["number", j.display_phone_number.replace(/\D/g, "")]]) await waSet(env, k, v);
    return json({ ok: true, number: j.display_phone_number, name: j.verified_name || "" });
  }
  if (route === "telegram") {
    if (b.off) {
      if (s.tg_token) await tgApi(s.tg_token, "deleteWebhook", {});
      for (const k of ["tg_token", "tg_bot", "tg_hook"]) await waSet(env, k, "");
      return json({ ok: true });
    }
    const token = str(b.token, 200);
    if (!/^\d{6,14}:[\w-]{30,60}$/.test(token)) return json({ ok: false, error: "That doesn't look like a bot token. Copy the whole line BotFather gives you, like 123456789:ABC…" }, 400);
    if (token.split(":")[0] === String((await tgSettings(env)).token || "").split(":")[0]) return json({ ok: false, error: "That's the bot that sends your admin alerts. Make a new bot for clients, so they never reach your admin tools." }, 400);
    const me = await tgApi(token, "getMe", {}); if (!me.ok || !me.result.username) return json({ ok: false, error: `Telegram didn't accept it: ${str(me.description || "no answer", 200)}` }, 400);
    const secret = newCode() + newCode() + newCode();
    for (const [k, v] of [["tg_token", token], ["tg_bot", me.result.username], ["tg_hook", secret]]) await waSet(env, k, v);
    const h = await tgApi(token, "setWebhook", { url: `${site(env)}/api/wabot/tg`, secret_token: secret, allowed_updates: ["message", "callback_query"], max_connections: 10, drop_pending_updates: true });
    if (!h.ok) { for (const k of ["tg_token", "tg_bot", "tg_hook"]) await waSet(env, k, ""); return json({ ok: false, error: `Telegram couldn't connect: ${str(h.description || "no answer", 200)}` }, 502); }
    if (s.tg_token && s.tg_token.split(":")[0] !== token.split(":")[0]) await tgApi(s.tg_token, "deleteWebhook", {});
    await tgApi(token, "setMyCommands", { commands: [{ command: "skip", description: "I don't have this" }, { command: "back", description: "Fix my last answer" }, { command: "done", description: "All pages sent" }, { command: "stop", description: "End the chat" }] });
    return json({ ok: true, bot: me.result.username, name: me.result.first_name || "" });
  }
  if (route === "create") {
    if (!s.number && !s.tg_bot) return json({ ok: false, error: "Connect WhatsApp or Telegram first (Set up)." }, 400);
    const q = await env.DB.prepare(`SELECT id, name, state, partner_id FROM quick_forms WHERE id = ?1`).bind(str(b.form, 60)).first();
    if (!q || q.partner_id || q.state !== "open") return json({ ok: false, error: "That form isn't open." }, 400);
    if (await env.DB.prepare(`SELECT 1 FROM wa_chats WHERE form_id = ?1`).bind(q.id).first()) return json({ ok: false, error: "That form already has a chat." }, 409);
    const c = { id: crypto.randomUUID(), code: newCode(), name: q.name }, now = new Date().toISOString();
    await env.DB.prepare(`INSERT INTO wa_chats (id, form_id, name, code, state, st, created, updated) VALUES (?1, ?2, ?3, ?4, 'ready', '{}', ?5, ?5)`).bind(c.id, q.id, q.name, c.code, now).run();
    return json({ ok: true, id: c.id, start: startOf(s, c) });
  }
  const c = await one(b.id); if (!c) return json({ ok: false, error: "That chat was deleted." }, 404);
  if (route === "suggest") { const r = await suggest(env, c, str(b.direction, 1000)); return r.error ? json({ ok: false, error: r.error }, 503) : json({ ok: true, text: r.text }); }
  if (route === "seen") { await env.DB.prepare(`UPDATE wa_chats SET needs = 0 WHERE id = ?1`).bind(c.id).run(); return json({ ok: true }); }
  if (route === "delete") { await env.DB.batch([env.DB.prepare(`DELETE FROM wa_msgs WHERE chat_id = ?1`).bind(c.id), env.DB.prepare(`DELETE FROM wa_chats WHERE id = ?1`).bind(c.id)]); return json({ ok: true }); }
  if (route === "reply") {
    const text = str(b.text, 4000); if (!text) return json({ ok: false, error: "Write the reply first." }, 400);
    if (/\[CONSULTANT:/i.test(text)) return json({ ok: false, error: "Fill in the parts marked [CONSULTANT: …] first." }, 400);
    if (c.state === "stopped") return json({ ok: false, error: "This client replied STOP, so messages to them are off. Contact them another way." }, 409);
    if (!open(c)) return json({ ok: false, error: "WhatsApp only allows a reply within 24 hours of the client's last message. Email or call them, or ask them to message this number again." }, 409);
    const r = await waSend(env, c, text, { who: "admin", s }); if (!r.ok) return json({ ok: false, error: `${appOf(c)} didn't send it: ${r.error}` }, 502);
    await env.DB.prepare(`UPDATE wa_chats SET needs = 0, updated = ?1 WHERE id = ?2`).bind(new Date().toISOString(), c.id).run();
    const q = c.form_id ? await env.DB.prepare(`SELECT email, rcic_id FROM quick_forms WHERE id = ?1`).bind(c.form_id).first() : null, rc = q ? await rcicGet(env, q.rcic_id) : null;
    if (rc) await rcicAlert(env, rc, { client: q.email, subject: `Copy: ${appOf(c)} reply to ${c.name}`, text: `This reply was sent to ${c.name} on ${appOf(c)} for your file:\n\n${text}` }).catch(() => {});
    return json({ ok: true });
  }
  if (route === "state") {
    const to = b.to === "active" ? "active" : b.to === "paused" ? "paused" : ""; if (!to || !c.form_id || !c.wa) return json({ ok: false, error: "The client hasn't started yet." }, 400);
    if (c.state === "stopped" || c.state === "finished") return json({ ok: false, error: c.state === "stopped" ? "This client replied STOP. Only they can restart, by replying START." : "This client has already sent everything." }, 409);
    if (to === "active" && !open(c)) return json({ ok: false, error: "More than 24 hours since the client's last message, so WhatsApp won't deliver a question now. Ask them to message this number first." }, 409);
    c.state = to; await env.DB.prepare(`UPDATE wa_chats SET state = ?1 WHERE id = ?2`).bind(to, c.id).run();
    if (to === "active") { const r = await askNext(env, c, "", s); if (!r.ok) return json({ ok: false, error: r.error }, 502); }
    return json({ ok: true });
  }
  return json({ ok: false, error: "Not found." }, 404);
}
