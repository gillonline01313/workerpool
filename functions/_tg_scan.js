/* Profile Scanner passes from Telegram (admin → Phone alerts must be connected).
   /scan [name] [free | amount]  e.g. /scan · /scan Ekam · /scan Ekam free · /scan Ekam 4.99
   Without an amount the bot shows buttons: 🎁 Free pass · $2.99 · $4.99 · $7.99 · ✏️ Other amount (reply with it).
   Free  → a comp pass (same as admin's free pass: 30 days, 25 documents), link ?pass=TOKEN: no payment at all.
   Price → a personal offer (scan_offers), link ?offer=CODE: the scanner shows that price and the normal Stripe checkout
           charges it; one use, valid 30 days. The admin gets a Telegram alert when it's paid (switch "Profile Scanner").
   Each result has 📤 Share link and 💬 WhatsApp buttons with a filled-in message.
   Buttons: sc:<id>:free | sc:<id>:<cents> | sc:<id>:ask   (<id> = row in tg_scan_pending holding the name) */
import { PASS, MIN_CHARGE, issue, tokenFor, createOffer, priceCents, money, OFFER_DAYS } from "./_scanpass.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const page = (env) => site(env) + "/tools/profile-scanner/";
const QUICK = [299, 499, 799];

let ready = false;
async function table(env) {
  if (ready) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_scan_pending (id TEXT PRIMARY KEY, name TEXT, created TEXT)`).run();
  ready = true;
}
// "free", "0", "$4.99", "4.99", "5" → cents (0 = free); null when there's no amount; NaN when it's not a valid one
export function amountOf(s) {
  const v = String(s || "").trim().toLowerCase();
  if (!v) return null;
  if (/^(free|comp|0|\$?0(\.0+)?)$/.test(v)) return 0;
  const m = v.match(/^\$?\s*(\d{1,4}(?:\.\d{1,2})?)\s*(cad|\$)?$/);
  return m ? Math.round(parseFloat(m[1]) * 100) : NaN;
}
// The last word is the amount when it looks like one; the rest is the name.
export function parseScan(q) {
  const words = String(q || "").trim().split(/\s+/).filter(Boolean);
  const last = words.length ? amountOf(words[words.length - 1]) : null;
  if (last !== null && !Number.isNaN(last)) return { name: words.slice(0, -1).join(" ").slice(0, 80), cents: last };
  return { name: words.join(" ").slice(0, 80), cents: null };
}
const bad = (c) => c !== 0 && (Number.isNaN(c) || c < MIN_CHARGE || c > 100000);
const BAD_MSG = `Use free (or 0), or an amount from ${money(MIN_CHARGE)} to $1,000, e.g. 4.99`;

// io: { say(text, extra) → message id, map(tgId, kind, ref), edit(messageId, text, extra), answer(callbackId, text) }
export async function onScan(env, q, io) {
  const { name, cents } = parseScan(q);
  if (cents !== null) {
    if (bad(cents)) { await io.say(`⚠️ ${BAD_MSG}`); return; }
    return make(env, io, null, name, cents);
  }
  await table(env);
  await env.DB.prepare(`DELETE FROM tg_scan_pending WHERE created < ?1`).bind(new Date(Date.now() - 7 * 864e5).toISOString()).run();
  const id = [...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare(`INSERT INTO tg_scan_pending (id, name, created) VALUES (?1, ?2, ?3)`).bind(id, name || null, new Date().toISOString()).run();
  const price = await priceCents(env);
  const mid = await io.say(`🔍 Profile Scanner${name ? ` for ${name}` : ""}\nWebsite price ${money(price)} · pass lasts ${PASS.days} days, up to ${PASS.docs} documents.\nSend it free, or at your own price:`, { reply_markup: { inline_keyboard: [
    [{ text: "🎁 Free pass", callback_data: `sc:${id}:free` }],
    QUICK.filter((c) => c < price).map((c) => ({ text: money(c), callback_data: `sc:${id}:${c}` })),
    [{ text: "✏️ Other amount", callback_data: `sc:${id}:ask` }],
  ].filter((r) => r.length) } });
  await io.map(mid, "scan", id);
}

export async function onScanButton(env, data, cb, io) {
  const [, id, what] = String(data || "").split(":");
  const mid = cb.message && cb.message.message_id;
  await table(env);
  const p = await env.DB.prepare(`SELECT * FROM tg_scan_pending WHERE id = ?1`).bind(id).first();
  if (!p) { await io.answer(cb.id, "This expired. Start again with /scan."); return; }
  if (what === "ask") {
    await io.answer(cb.id, "");
    await io.edit(mid, `🔍 Profile Scanner${p.name ? ` for ${p.name}` : ""}\n↩️ Reply to this message with the amount, e.g. 6.50 (or free).`);
    await io.map(mid, "scan", id);
    return;
  }
  const cents = what === "free" ? 0 : parseInt(what);
  if (bad(cents)) { await io.answer(cb.id, BAD_MSG); return; }
  await io.answer(cb.id, cents ? `Pay link for ${money(cents)}` : "Free pass made");
  await env.DB.prepare(`DELETE FROM tg_scan_pending WHERE id = ?1`).bind(id).run();   // one link per picker
  return make(env, io, mid, p.name || "", cents);
}

export async function onScanReply(env, id, text, io, replyTo) {
  await table(env);
  const p = await env.DB.prepare(`SELECT * FROM tg_scan_pending WHERE id = ?1`).bind(id).first();
  if (!p) { await io.say("That was already sent or has expired. Start again with /scan.", replyTo); return; }
  const cents = amountOf(text);
  if (cents === null || bad(cents)) { await io.say(`⚠️ ${BAD_MSG}`, replyTo); return; }
  await env.DB.prepare(`DELETE FROM tg_scan_pending WHERE id = ?1`).bind(id).run();
  return make(env, io, null, p.name || "", cents);
}

async function make(env, io, mid, name, cents) {
  const first = String(name || "").trim().split(/\s+/)[0];
  let link, msg, head;
  if (cents === 0) {
    const pid = "c_" + crypto.randomUUID().replace(/-/g, "").slice(0, 24);
    await issue(env, pid, { kind: "comp", note: `Telegram: ${name || "free pass"}`.slice(0, 120) });
    link = `${page(env)}?pass=${encodeURIComponent(await tokenFor(env, pid))}#scanner`;
    head = `🎁 Free Profile Scanner pass${name ? ` for ${name}` : ""}\n${PASS.days} days · up to ${PASS.docs} documents · no payment`;
    msg = `Hi${first ? " " + first : ""}, here is free access to the WorkerPool Profile Scanner. Upload your passport, language test, education and work documents to see your Express Entry score, strengths and what would raise it. Your documents are never saved. The pass lasts ${PASS.days} days.`;
  } else {
    const o = await createOffer(env, { cents, name, note: "Telegram" });
    link = `${page(env)}?offer=${o.code}#unlock`;
    head = `💳 Profile Scanner pay link${name ? ` for ${name}` : ""}: ${money(cents)} CAD\nOne use · valid ${OFFER_DAYS} days · paid by card through Stripe · you'll get a Telegram alert when it's paid`;
    msg = `Hi${first ? " " + first : ""}, here is your link to the WorkerPool Profile Scanner at a special price of ${money(cents)}. Upload your passport, language test, education and work documents to see your Express Entry score, strengths and what would raise it. Your documents are never saved. The pass lasts ${PASS.days} days.`;
  }
  const rows = [[{ text: "📤 Share link", url: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(msg)}` }],
    [{ text: "💬 Send on WhatsApp", url: `https://wa.me/?text=${encodeURIComponent(msg + "\n" + link)}` }]];
  const text = `${head}\n\n${link}\n\nTap 📤 Share link to send it on Telegram or WhatsApp (message filled in), or long-press the link to copy it.${cents === 0 ? "\nAnyone with this link can use the pass, so send it only to them." : ""}`;
  if (mid) await io.edit(mid, text, { reply_markup: { inline_keyboard: rows } }); else await io.say(text, { reply_markup: { inline_keyboard: rows } });
}
