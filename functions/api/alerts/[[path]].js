// Admin → Phone alerts (Telegram). All routes need x-admin-key.
//   GET  status            connection, bot, linked chat, which alerts are on
//   POST token {token}     check the BotFather token with getMe and save it (makes a new link code)
//   POST link              find the /start <code> message in the bot's updates and save that chat
//   POST events {events}   switch alerts on or off
//   POST test              send a test message
//   POST disconnect        forget the linked chat (and the saved token)
import { json, readJson, str } from "../../_lib.js";
import { same } from "../../_webmail.js";
import { EVENTS, tgSettings, tgSet, tgApi, tgSend } from "../../_telegram.js";

const bad = (error, status = 400) => json({ ok: false, error }, status);
const mask = (t) => (t ? t.slice(0, 4) + "…" + t.slice(-4) : "");
const code = () => [...crypto.getRandomValues(new Uint8Array(9))].map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");

export async function onRequest({ request, env, params }) {
  if (!env.DB) return bad("Database not connected.", 503);
  if (!env.ADMIN_KEY || !same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY)) return bad("Wrong admin key.", 401);
  const route = (params.path || []).join("/"), m = request.method;
  const b = m === "POST" ? (await readJson(request, 20000)) || {} : {};
  try {
    let s = await tgSettings(env);
    const status = (x) => ({ ok: true, connected: !!(x.token && x.chat), hasToken: !!x.token, tokenFromEnv: x.tokenFromEnv, token: mask(x.token),
      bot: x.bot, chatName: x.chatName, linkUrl: x.bot && x.code ? `https://t.me/${x.bot}?start=${x.code}` : "", code: x.code,
      events: x.events, labels: EVENTS });

    if (route === "status" && m === "GET") {
      if (s.token && !s.bot) { const me = await tgApi(s.token, "getMe"); if (me.ok) { await tgSet(env, "bot_username", me.result.username); s = await tgSettings(env); } }
      if (s.token && !s.code && !s.chat) { await tgSet(env, "link_code", code()); s = await tgSettings(env); }
      return json(status(s));
    }
    if (route === "token" && m === "POST") {
      if (s.tokenFromEnv) return bad("The bot token is set as a Cloudflare variable (TELEGRAM_BOT_TOKEN). Change it there.");
      const token = str(b.token, 120).replace(/\s+/g, "");
      if (!/^\d{5,15}:[A-Za-z0-9_-]{30,}$/.test(token)) return bad("That doesn't look like a bot token. Copy the whole line BotFather sent, like 123456789:AAH…");
      const me = await tgApi(token, "getMe");
      if (!me.ok) return bad("Telegram didn't accept that token. Copy it again from BotFather.");
      await tgApi(token, "deleteWebhook", {});   // getUpdates (used for linking) doesn't work while a webhook is set
      await tgSet(env, "token", token); await tgSet(env, "bot_username", me.result.username);
      await tgSet(env, "link_code", code()); await tgSet(env, "chat_id", null); await tgSet(env, "chat_name", null);
      return json(status(await tgSettings(env)));
    }
    if (route === "link" && m === "POST") {
      if (!s.token) return bad("Save the bot token first.");
      if (!s.code) { await tgSet(env, "link_code", code()); return bad("Open the bot with the link shown, press Start, then try again."); }
      const up = await tgApi(s.token, "getUpdates", { limit: 100, allowed_updates: ["message"] });
      if (!up.ok) return bad("Couldn't read the bot's messages: " + (up.description || "Telegram error"));
      const hit = (up.result || []).map((u) => u.message).filter(Boolean).reverse()
        .find((msg) => msg.chat && msg.chat.type === "private" && String(msg.text || "").trim() === `/start ${s.code}`);
      if (!hit) return bad("No Start message found yet. Open the bot with the link above, press START (or send the code), then press this again.");
      const name = [hit.chat.first_name, hit.chat.last_name].filter(Boolean).join(" ") + (hit.chat.username ? ` (@${hit.chat.username})` : "");
      await tgSet(env, "chat_id", hit.chat.id); await tgSet(env, "chat_name", name); await tgSet(env, "link_code", null);
      const last = up.result[up.result.length - 1]; if (last) await tgApi(s.token, "getUpdates", { offset: last.update_id + 1, limit: 1 });
      s = await tgSettings(env);
      await tgSend(env, "✅ WorkerPool alerts are connected. You'll get a message here when clients start or submit intake forms, upload documents, and when eSign envelopes are signed.", s);
      return json(status(s));
    }
    if (route === "events" && m === "POST") {
      const ev = {}; for (const k of Object.keys(EVENTS)) ev[k] = !!(b.events && b.events[k]);
      await tgSet(env, "events", JSON.stringify(ev));
      return json(status(await tgSettings(env)));
    }
    if (route === "test" && m === "POST") {
      if (!s.token || !s.chat) return bad("Connect Telegram first.");
      const ok = await tgSend(env, "🔔 Test alert from WorkerPool admin. Alerts are working.", s);
      return ok ? json({ ok: true }) : bad("Telegram didn't deliver the test. If you blocked or deleted the bot, connect again.");
    }
    if (route === "disconnect" && m === "POST") {
      for (const k of ["chat_id", "chat_name", "link_code", ...(s.tokenFromEnv ? [] : ["token", "bot_username"])]) await tgSet(env, k, null);
      return json(status(await tgSettings(env)));
    }
    return bad("Not found.", 404);
  } catch (e) {
    console.error("alerts", route, e);
    return bad("Something went wrong. Try again.", 500);
  }
}
