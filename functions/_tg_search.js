/* Global search from Telegram (admin → Phone alerts must be connected). Same search as the admin console (Ctrl/⌘+K):
   functions/api/admin globalSearch, so the same tools and the same partner-firm privacy rules.
   /search name, email or phone (also /s), or just send the name with no command.
   CRM contacts and leads open as their Telegram cards; everything else opens in admin (admin key needed).
   Buttons: gs:<offset>:<text> more results · nf:<text> start a client notice for this person (functions/_tg_notices.js) */
const site = (env) => env.SITE_URL || "https://workerpool.ca";
const ICON = { crm: "👤", intake: "📝", "tool:intake": "📨", quick: "🗂", review: "🔎", cards: "💳", leads: "📇", cchat: "💬", esign: "✍️", fstatus: "📁", notices: "📣", partners: "🤝", invoice: "🧾", email: "📧" };
const PAGE = 8;
const bytes = (s) => new TextEncoder().encode(s).length;

async function screen(env, q, from) {
  const { globalSearch } = await import("./api/admin/[[path]].js");
  const { rows, rcics } = await globalSearch(env, q);
  if (!rows.length) return null;
  from = Math.min(Math.max(0, from | 0), rows.length - 1);
  const part = rows.slice(from, from + PAGE);
  const lines = part.map((r, i) => `${from + i + 1}. ${ICON[r.type] || "•"} ${r.name}\n    ${r.sub}${r.at ? ` · ${r.at}` : ""}`);
  const kb = part.map((r, i) => {
    const text = `${from + i + 1}. ${ICON[r.type] || ""} ${r.name} · ${String(r.sub).split(" · ")[0]}`.slice(0, 60);
    if (r.type === "crm") return [{ text, callback_data: `c:${r.id}` }];
    if (r.type === "leads") return [{ text, callback_data: `lc:${r.id}` }];
    return [{ text: text + " ↗", url: r.href ? site(env) + r.href : r.type.startsWith("tool:") ? `${site(env)}/admin/#tab=${r.type.slice(5)}` : `${site(env)}/admin/#${r.type}=${encodeURIComponent(r.id)}` }];
  });
  const nav = [], to = (n, label) => { const d = `gs:${n}:${q}`; if (bytes(d) <= 64) nav.push({ text: label, callback_data: d }); };
  if (from > 0) to(Math.max(0, from - PAGE), "⬅️ Back");
  if (from + PAGE < rows.length) to(from + PAGE, "More ➡️");
  if (nav.length) kb.push(nav);
  if (bytes(`nf:${q}`) <= 64) kb.push([{ text: "📣 Send a client notice", callback_data: `nf:${q}` }]);
  const all = rows.length > PAGE && !nav.length ? "\nType more of the name to narrow it down." : "";
  return { text: `🔍 "${q}": ${rows.length === 40 ? "first 40 results" : `${rows.length} result${rows.length === 1 ? "" : "s"}`}${rows.length > PAGE ? ` (${from + 1}–${from + part.length})` : ""}${rcics && rcics.length ? `\nRCIC: ${rcics.map((r) => [r.name, r.firm].filter(Boolean).join(" | ")).join(", ")}` : ""}\n\n${lines.join("\n")}${all}\n\n↗ opens in admin.`,
    reply_markup: { inline_keyboard: kb } };
}
const tidy = (q) => String(q || "").replace(/\s+/g, " ").trim().slice(0, 80);

// Returns true when something was found (or said). quiet: say nothing when there's no match (a plain message, not a command).
export async function onSearch(env, q, io, quiet) {
  q = tidy(q);
  if (q.length < 2) { if (quiet) return false; await io.say("Send /search followed by a name, email or phone number (or part of one), e.g.\n/search Ekam\n/search 780 555\n\nYou can also just send the name on its own. It looks in the CRM, intake and temporary forms, final reviews, card requests, leads, chats, eSign, file status, client notices and partners."); return true; }
  const s = await screen(env, q, 0);
  if (!s) { if (quiet) return false; await io.say(`Nothing matches "${q}".`); return true; }
  await io.say(quiet ? `${s.text}\n(To answer a client, reply to their message instead.)` : s.text, { reply_markup: s.reply_markup });
  return true;
}
export async function onSearchButton(env, data, cb, io) {
  const m = String(data).match(/^gs:(\d+):([\s\S]+)$/), s = m && await screen(env, m[2], +m[1]);
  await io.answer(cb.id, s ? "" : "Nothing matches any more.");
  if (s && cb.message) await io.edit(cb.message.message_id, s.text, { reply_markup: s.reply_markup });
}
