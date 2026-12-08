// Admin → Phone alerts (Telegram). All routes need x-admin-key.
//   GET  status            connection, bot, linked chat, which alerts are on
//   POST token {token}     check the BotFather token with getMe and save it (makes a new link code)
//   POST link              find the /start <code> message in the bot's updates and save that chat
//   POST events {events}   switch alerts on or off
//   POST test              send a test message
//   POST disconnect        forget the linked chat (and the saved token)
//   POST hook              Telegram webhook (no admin key; checked by the secret header Telegram sends): replies → chats
//   GET  link-files / link-doc ?k=c|m&id&exp&sig   chat files opened from a secure alert link (admin key + valid link)
import { json, readJson, str } from "../../_lib.js";
import { same } from "../../_webmail.js";
import { EVENTS, tgSettings, tgSet, tgApi, tgSend, ensureHook, tgHook, checkLink, repairHook, hookInfo } from "../../_telegram.js";
import { fileResponse } from "../../_lib.js";

const bad = (error, status = 400) => json({ ok: false, error }, status);
const mask = (t) => (t ? t.slice(0, 4) + "…" + t.slice(-4) : "");
const code = () => [...crypto.getRandomValues(new Uint8Array(9))].map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");

export async function onRequest({ request, env, params }) {
  if (!env.DB) return bad("Database not connected.", 503);
  if ((params.path || []).join("/") === "hook" && request.method === "POST") {
    try { const ok = await tgHook(env, request); return new Response(ok ? "ok" : "forbidden", { status: ok ? 200 : 403 }); }
    catch (e) { console.error("tg hook", e); return new Response("ok"); }   // a 200 stops Telegram retrying a message that failed once
  }
  if (!env.ADMIN_KEY || !same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY)) return bad("Wrong admin key.", 401);
  const route = (params.path || []).join("/"), m = request.method;
  const b = m === "POST" ? (await readJson(request, 20000)) || {} : {};
  try {
    let s = await tgSettings(env);
    const status = (x) => ({ ok: true, connected: !!(x.token && x.chat), hasToken: !!x.token, tokenFromEnv: x.tokenFromEnv, token: mask(x.token),
      bot: x.bot, chatName: x.chatName, linkUrl: x.bot && x.code ? `https://t.me/${x.bot}?start=${x.code}` : "", code: x.code,
      twoWay: !!x.hook, events: x.events, labels: EVENTS, mailboxes: x.mailboxes });

    if (route === "status" && m === "GET") {
      if (s.token && !s.bot) { const me = await tgApi(s.token, "getMe"); if (me.ok) { await tgSet(env, "bot_username", me.result.username); s = await tgSettings(env); } }
      if (s.token && !s.code && !s.chat) { await tgSet(env, "link_code", code()); s = await tgSettings(env); }
      if (s.token && s.chat && !s.hookCurrent && await ensureHook(env, s)) s = await tgSettings(env);
      // Telegram reports delivery problems; a recent error (or the wrong address) means it's out of step: fix it now.
      let info = s.token && s.chat ? await hookInfo(s) : null;
      const recent = info && info.lastError && Date.now() - Date.parse(info.lastErrorAt) < 6 * 3600e3;
      if (info && s.hook && (recent || !info.url) && await repairHook(env, s, true)) info = { ...(await hookInfo(s)), repaired: true };
      return json({ ...status(s), hookInfo: info });
    }
    if (route === "token" && m === "POST") {
      if (s.tokenFromEnv) return bad("The bot token is set as a Cloudflare variable (TELEGRAM_BOT_TOKEN). Change it there.");
      const token = str(b.token, 120).replace(/\s+/g, "");
      if (!/^\d{5,15}:[A-Za-z0-9_-]{30,}$/.test(token)) return bad("That doesn't look like a bot token. Copy the whole line BotFather sent, like 123456789:AAH…");
      const me = await tgApi(token, "getMe");
      if (!me.ok) return bad("Telegram didn't accept that token. Copy it again from BotFather.");
      await tgApi(token, "deleteWebhook", {});   // getUpdates (used for linking) doesn't work while a webhook is set
      await tgSet(env, "token", token); await tgSet(env, "bot_username", me.result.username); await tgSet(env, "hook_secret", null);
      await tgSet(env, "link_code", code()); await tgSet(env, "chat_id", null); await tgSet(env, "chat_name", null);
      return json(status(await tgSettings(env)));
    }
    if (route === "link" && m === "POST") {
      if (!s.token) return bad("Save the bot token first.");
      if (!s.code) { await tgSet(env, "link_code", code()); return bad("Open the bot with the link shown, press Start, then try again."); }
      if (s.hook) { await tgApi(s.token, "deleteWebhook", {}); await tgSet(env, "hook_secret", null); }   // getUpdates doesn't work while a webhook is set
      const up = await tgApi(s.token, "getUpdates", { limit: 100, allowed_updates: ["message"] });
      if (!up.ok) return bad("Couldn't read the bot's messages: " + (up.description || "Telegram error"));
      const hit = (up.result || []).map((u) => u.message).filter(Boolean).reverse()
        .find((msg) => msg.chat && msg.chat.type === "private" && String(msg.text || "").trim() === `/start ${s.code}`);
      if (!hit) return bad("No Start message found yet. Open the bot with the link above, press START (or send the code), then press this again.");
      const name = [hit.chat.first_name, hit.chat.last_name].filter(Boolean).join(" ") + (hit.chat.username ? ` (@${hit.chat.username})` : "");
      await tgSet(env, "chat_id", hit.chat.id); await tgSet(env, "chat_name", name); await tgSet(env, "link_code", null);
      const last = up.result[up.result.length - 1]; if (last) await tgApi(s.token, "getUpdates", { offset: last.update_id + 1, limit: 1 });
      s = await tgSettings(env);
      await ensureHook(env, s); s = await tgSettings(env);
      await tgSend(env, "✅ WorkerPool alerts are connected. You'll get a message here when clients start or submit intake forms, upload documents, and when eSign envelopes are signed.", s);
      return json(status(s));
    }
    if (route === "events" && m === "POST") {
      const ev = {}; for (const k of Object.keys(EVENTS)) ev[k] = !!(b.events && b.events[k]);
      await tgSet(env, "events", JSON.stringify(ev));
      return json(status(await tgSettings(env)));
    }
    if (route === "repair" && m === "POST") {
      if (!s.token || !s.chat) return bad("Connect Telegram first.");
      if (!s.hook) { await ensureHook(env, s); s = await tgSettings(env); }
      const ok = await repairHook(env, s, true);
      return ok ? json({ ...status(await tgSettings(env)), hookInfo: await hookInfo(s) }) : bad("Telegram didn't accept the repair. Press Disconnect and link the bot again.");
    }
    if (route === "mailboxes" && m === "POST") {
      const list = [...new Set(String(b.list || "").toLowerCase().split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
      const badOne = list.find((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
      if (badOne) return bad(`"${badOne}" isn't an email address.`);
      await tgSet(env, "mail_boxes", list.join(","));
      return json(status(await tgSettings(env)));
    }
    if (route === "test" && m === "POST") {
      if (!s.token || !s.chat) return bad("Connect Telegram first.");
      const ok = await tgSend(env, "🔔 Test alert from WorkerPool admin. Alerts are working.", s);
      return ok ? json({ ok: true }) : bad("Telegram didn't deliver the test. If you blocked or deleted the bot, connect again.");
    }
    if (route === "disconnect" && m === "POST") {
      if (s.token && s.hook) await tgApi(s.token, "deleteWebhook", {});
      for (const k of ["chat_id", "chat_name", "link_code", "hook_secret", ...(s.tokenFromEnv ? [] : ["token", "bot_username"])]) await tgSet(env, k, null);
      return json(status(await tgSettings(env)));
    }
    if ((route === "link-files" || route === "link-doc") && m === "GET") return await chatFile(env, new URL(request.url), route);
    return bad("Not found.", 404);
  } catch (e) {
    console.error("alerts", route, e);
    return bad("Something went wrong. Try again.", 500);
  }
}

// A chat file opened from an alert's secure link: k=c live chat file (chat_files.id), k=m client chat message (cc_msgs.id).
async function chatFile(env, url, route) {
  const k = url.searchParams.get("k"), id = url.searchParams.get("id") || "";
  if (!["c", "m", "q", "f", "l"].includes(k)) return bad("This link isn't valid.", 403);
  const chk = await checkLink(env, k, id, url.searchParams.get("exp"), url.searchParams.get("sig"));
  if (chk === "expired") return bad("This link has expired. Open the chat in admin instead.", 410);
  if (chk !== "ok") return bad("This link isn't valid.", 403);
  if (k === "q" || k === "f" || k === "l") return await formFile(env, url, route, k, id);
  const f = k === "c"
    ? await env.DB.prepare(`SELECT f.id, f.name, f.size, f.type, f.r2_key, f.created AS uploaded, t.name AS who FROM chat_files f LEFT JOIN chat_threads t ON t.id = f.thread_id WHERE f.id = ?1`).bind(id).first()
    : await env.DB.prepare(`SELECT m.id, m.file_name AS name, m.file_size AS size, m.file_type AS type, m.r2_key, m.created AS uploaded, m.kind, l.name AS who FROM cc_msgs m LEFT JOIN cc_links l ON l.id = m.link_id WHERE m.id = ?1 AND m.r2_key IS NOT NULL`).bind(parseInt(id) || 0).first();
  if (!f) return bad("This file was removed.", 404);
  if (route === "link-files") return json({ ok: true, who: f.who || "", form: k === "c" ? "Website chat" : "Client chat", destroyed: false,
    docs: [{ id: String(f.id), name: f.name, size: f.size, type: f.type, uploaded: f.uploaded, label: /^audio\//.test(f.type || "") ? "Voice note" : "File sent in chat" }] });
  if (String(f.id) !== (url.searchParams.get("doc") || "") || !env.RESUMES) return bad("This file was removed.", 404);
  const obj = await env.RESUMES.get(f.r2_key);
  if (!obj) return bad("This file was removed.", 404);
  return fileResponse(obj, f.name, f.type);
}

// Temporary form documents (k=q one document, k=f all documents of one form) and Lead Desk files (k=l).
async function formFile(env, url, route, k, id) {
  let rows, who = "", form = "";
  if (k === "l") {
    const f = await env.DB.prepare(`SELECT f.id, f.name, f.size, f.type, f.r2_key, f.created AS uploaded, f.kind, l.client_name, l.num FROM lead_files f JOIN leads l ON l.id = f.lead_id WHERE f.id = ?1`).bind(id).first();
    if (!f) return bad("This file was removed.", 404);
    rows = [f]; who = f.client_name; form = `Lead Desk · L-${f.num}`;
  } else {
    const formId = k === "f" ? id : ((await env.DB.prepare(`SELECT form_id FROM quick_docs WHERE id = ?1`).bind(id).first()) || {}).form_id;
    const q = formId ? await env.DB.prepare(`SELECT id, name, spec FROM quick_forms WHERE id = ?1`).bind(formId).first() : null;
    if (!q) return bad(k === "f" ? "This form was deleted." : "This document was removed.", 404);
    let spec = {}; try { spec = JSON.parse(q.spec || "{}"); } catch {}
    rows = (await env.DB.prepare(`SELECT id, doc_key, name, size, type, r2_key, uploaded FROM quick_docs WHERE form_id = ?1 ${k === "q" ? "AND id = ?2" : ""} ORDER BY uploaded`).bind(...(k === "q" ? [q.id, id] : [q.id])).all()).results;
    who = q.name || ""; form = spec.title || "Temporary form";
    const label = (dk) => ((spec.docs || []).find((d) => d.k === dk) || {}).l || dk;
    rows = rows.map((r) => ({ ...r, label: label(r.doc_key) }));
  }
  if (route === "link-files") return json({ ok: true, who, form, destroyed: false,
    docs: rows.map((d) => ({ id: String(d.id), name: d.name, size: d.size, type: d.type, uploaded: d.uploaded, label: d.label || (d.kind === "cv" ? "Client's CV" : "File on the lead") })) });
  const d = rows.find((x) => String(x.id) === (url.searchParams.get("doc") || ""));
  if (!d || !env.RESUMES) return bad("This file was removed.", 404);
  const obj = await env.RESUMES.get(d.r2_key);
  if (!obj) return bad("This file was removed.", 404);
  return fileResponse(obj, d.name, d.type);
}
