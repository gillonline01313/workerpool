/* Flight search from Telegram: /flight
   Works in the admin bot (admin → Phone alerts) and in the public flight-alerts bot (/api/flights/telegram).
   Runs the same search as the Flight Deal Finder (/tools/flights/) and sends back every option with its price and
   the full booking link. Every link carries the Travelpayouts marker (TP_MARKER) with a sub ID, so bookings made
   from Telegram earn commission and show up separately in Travelpayouts → Statistics (sub ID "tgadmin" or "tgbot").

   Examples:
     /flight YEG DEL 15 Jan
     /flight YEG DEL 2027-01-15 2027-02-10          (second date = return)
     /flight Edmonton to Delhi 15 Jan return 10 Feb
     /flight YYZ-AMD 15/01                           (dd/mm)
     /flight YEG DEL                                  (no date: about 3 weeks out, plus the cheapest days that month) */
import { search, places, bookLink, money, CUR } from "./_flights.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON_RE = "(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const pad = (n) => String(n).padStart(2, "0");
// "today" in Edmonton (close enough for picking dates)
const todayIso = () => new Date(Date.now() - 7 * 3600e3).toISOString().slice(0, 10);
const plusDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

export const USAGE = `✈️ Flight search
/flight FROM TO DATE [RETURN]

Examples:
/flight YEG DEL 15 Jan
/flight YEG DEL 2027-01-15 2027-02-10
/flight Edmonton to Delhi 15 Jan return 10 Feb
/flight YYZ-AMD 15/01  (day/month)
/flight YEG DEL  (no date: cheapest days about 3 weeks out)

Airport codes (YEG) or city names both work. Every link carries the WorkerPool partner code, so bookings made through it are credited.`;

function makeDate(y, m, d, today) {
  m = +m; d = +d;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  let year = y ? (String(y).length === 2 ? 2000 + +y : +y) : +today.slice(0, 4);
  let iso = `${year}-${pad(m)}-${pad(d)}`;
  if (!y && iso < today) iso = `${year + 1}-${pad(m)}-${pad(d)}`;   // "15 Jan" in December means next January
  const t = new Date(iso + "T12:00:00Z");
  return isNaN(t) || t.toISOString().slice(0, 10) !== iso ? null : iso;
}

// Splits "/flight …" text into places and dates. Returns { from, to, dates: [iso…], bad?: "…" }
export function parseFlight(q, today = todayIso()) {
  let s = " " + String(q || "").replace(/\s+/g, " ").trim() + " ";
  const found = [];
  const take = (re, fn) => {
    s = s.replace(re, (m, ...g) => {
      const off = g[g.length - 2];
      const iso = fn(g);
      if (iso === undefined) return m;
      found.push({ off, iso });
      return " ".repeat(m.length);   // same length, so earlier offsets stay right
    });
  };
  const mon = (w) => MONTHS.indexOf(String(w).slice(0, 3).toLowerCase()) + 1;
  take(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (g) => makeDate(g[0], g[1], g[2], today));
  take(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/g, (g) => makeDate(g[2], g[1], g[0], today));
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[ \\-]${MON_RE}(?:,?[ \\-](\\d{4}))?\\b`, "gi"), (g) => makeDate(g[2], mon(g[1]), g[0], today));
  take(new RegExp(`\\b${MON_RE} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b`, "gi"), (g) => makeDate(g[2], mon(g[0]), g[1], today));
  take(/\b(\d{1,2})\/(\d{1,2})\b/g, (g) => makeDate(null, g[1], g[0], today));
  take(/\b(today|tomorrow)\b/gi, (g) => (g[0].toLowerCase() === "today" ? today : plusDays(today, 1)));
  if (found.some((f) => f.iso === null)) return { bad: "One of the dates isn't a real date. Try 15 Jan, 15/01 or 2027-01-15." };
  const dates = found.sort((a, b) => a.off - b.off).map((f) => f.iso);

  s = s.replace(/\b(flights?|from|on|returning|return|ret|back|and|depart(ing)?|leaving|one[- ]?way|round[- ]?trip)\b/gi, " ").replace(/\s+/g, " ").trim();
  let parts = s.split(/\s+to\s+|\s*(?:→|->|>|–|—)\s*/i).map((x) => x.trim()).filter(Boolean);
  if (parts.length !== 2) parts = s.split(/[\s,\/\-]+/).filter(Boolean);
  if (parts.length !== 2) return { bad: "I need where from and where to, e.g. /flight YEG DEL 15 Jan (use “to” for city names with spaces: /flight New York to Delhi 15 Jan)." };
  return { from: parts[0], to: parts[1], dates };
}

async function resolve(term) {
  const t = String(term).trim();
  if (/^[a-z]{3}$/i.test(t)) return { code: t.toUpperCase() };
  const p = (await places(t)).find((x) => x.code);
  return p ? { code: p.code, name: p.city || p.name } : null;
}

// Every link gets the marker with our sub ID (cached search results may have been built for the website).
function tag(env, url, sub) {
  if (!url) return url;
  try {
    const u = new URL(url);
    if (env.TP_MARKER) u.searchParams.set("marker", String(env.TP_MARKER).split(".")[0] + (sub ? "." + sub : ""));
    return u.toString();
  } catch { return url; }
}

const fmtDay = (iso) => { const d = String(iso || "").slice(0, 10); return d ? `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1][0].toUpperCase()}${MONTHS[+d.slice(5, 7) - 1].slice(1)} ${d.slice(0, 4)}` : ""; };
const fmtTime = (s) => (String(s || "").length >= 16 ? String(s).slice(11, 16) : "");
const dur = (m) => (m ? `${Math.floor(m / 60)}h ${m % 60}m` : "");
const stopsTxt = (n) => (n === 0 ? "non-stop" : n == null ? "" : `${n} stop${n === 1 ? "" : "s"}`);
const save = (o) => (o.save > 0 ? ` (save ${money(o.save)})` : "");

// Builds the message text as blocks (each block stays in one Telegram message).
export function formatResults(env, r, sub, extra = {}) {
  const L = (u) => tag(env, u, sub);
  const q = r.q;
  const name = (p, code) => (p && p.city ? `${p.city} (${code})` : code);
  const blocks = [];
  let head = `✈️ ${name(r.places && r.places.from, q.from)} → ${name(r.places && r.places.to, q.to)}\n📅 ${fmtDay(q.depart)}${q.ret ? ` · return ${fmtDay(q.ret)}` : " · one way"}`;
  if (extra.note) head += `\n${extra.note}`;
  if (r.cheapest) {
    const c = r.cheapest;
    const how = c.kind === "self" ? `self-transfer via ${c.viaCity}` : c.kind === "oneways" ? "two one-way tickets" : c.kind === "day" ? `flying ${fmtDay(c.date)}` : c.kind === "nearby" ? `${c.from} → ${c.to}` : stopsTxt(c.stops);
    head += `\n\n💰 Cheapest found: ${money(c.price)} ${r.currency}${how ? ` · ${how}` : ""}`;
  }
  if (r.typical) head += `\n📊 Usual price this month: about ${money(r.typical)}${r.deal > 0 ? ` (this is ${r.deal}% under)` : ""}`;
  head += `\n\n🔎 Live search, all airlines and today's prices:\n${L(r.live)}`;
  blocks.push(head);

  if (r.tickets && r.tickets.length) {
    blocks.push(`🎫 Tickets on ${fmtDay(q.depart)}${q.ret ? " (return)" : ""}`);
    r.tickets.forEach((t, i) => {
      const bits = [t.airline, stopsTxt(t.stops), dur(t.minutes), fmtTime(t.depart) && `dep ${fmtTime(t.depart)}`].filter(Boolean).join(" · ");
      blocks.push(`${i + 1}. ${money(t.price)}${bits ? ` · ${bits}` : ""}${q.ret && t.stopsBack != null ? ` · back ${stopsTxt(t.stopsBack)}` : ""}\n${L(t.book)}`);
    });
  } else blocks.push(`🎫 No saved fares on exactly ${fmtDay(q.depart)} yet. Use the live search link above for today's prices.`);

  if (r.selfTransfer && r.selfTransfer.length) {
    blocks.push("🔀 Self-transfer (separate tickets: collect and re-check bags, at least 3 h between flights, no protection if the first flight is late)");
    r.selfTransfer.forEach((c, i) => {
      let b = `${i + 1}. ${money(c.price)} total via ${c.viaCity} (${c.via}) · layover ${dur(c.layover)}${save(c)}`;
      c.legs.forEach((l, k) => { b += `\n   Leg ${k + 1}: ${l.from} → ${l.to} ${money(l.price)} · ${fmtDay(l.depart)} ${fmtTime(l.depart)}${l.airline ? " · " + l.airline : ""}\n   ${L(l.book)}`; });
      if (c.back) b += `\n   Return: ${c.back.from} → ${c.back.to} ${money(c.back.price)} · ${fmtDay(c.back.depart)}\n   ${L(c.back.book)}`;
      blocks.push(b);
    });
  }

  if (r.twoOneWays) {
    const t = r.twoOneWays;
    let b = `↔️ Two one-way tickets: ${money(t.price)} total${save(t)}`;
    t.legs.forEach((l, k) => { b += `\n${k ? "Back" : "Out"}: ${l.from} → ${l.to} ${money(l.price)} · ${fmtDay(l.depart)}${l.airline ? " · " + l.airline : ""}\n${L(l.book)}`; });
    blocks.push(b);
  }

  if (r.cheapDays && r.cheapDays.length) {
    blocks.push("📅 Cheaper days nearby");
    r.cheapDays.forEach((d) => blocks.push(`• ${fmtDay(d.date)}${d.ret ? ` → back ${fmtDay(d.ret)}` : ""}: ${money(d.price)}${save(d)}\n${L(d.book)}`));
  }

  if (r.nearby && r.nearby.length) {
    blocks.push("📍 Nearby airports");
    r.nearby.forEach((n) => blocks.push(`• ${n.from} → ${n.to} on ${fmtDay(n.date)}${n.ret ? ` → back ${fmtDay(n.ret)}` : ""}: ${money(n.price)}${n.stops != null ? " · " + stopsTxt(n.stops) : ""}${save(n)}\n${L(n.book)}`));
  }

  // Cheapest days in the month (always useful; the main list when no date was given)
  const today = todayIso();
  const month = (r.calendar || []).filter((c) => c.date >= today && c.date !== q.depart).sort((a, b) => a.price - b.price).slice(0, extra.noDate ? 6 : 3);
  if (month.length) {
    blocks.push(`📆 Cheapest days in ${fmtDay(q.depart).split(" ").slice(1).join(" ")}`);
    month.forEach((c) => blocks.push(`• ${fmtDay(c.date)}${c.ret ? ` → back ${fmtDay(c.ret)}` : ""}: ${money(c.price)}${c.stops != null ? " · " + stopsTxt(c.stops) : ""}\n${L(bookLink(env, { from: q.from, to: q.to, depart: c.date, ret: c.ret }))}`));
  }

  let foot = `ℹ️ Prices are fares found in the last 48 hours in ${CUR.toUpperCase()}; the booking page shows the live price.\n🌐 Full results: ${site(env)}/tools/flights/?from=${q.from}&to=${q.to}&depart=${q.depart}${q.ret ? "&ret=" + q.ret : ""}`;
  if (extra.admin) foot += env.TP_MARKER ? `\n✅ Partner code ${String(env.TP_MARKER).split(".")[0]}.${sub} is on every link.` : `\n⚠️ TP_MARKER isn't set in Cloudflare, so these links won't earn commission.`;
  blocks.push(foot);
  return blocks;
}

// Joins blocks into messages under Telegram's 4096-character limit.
export function chunk(blocks, max = 3900) {
  const out = [];
  let cur = "";
  for (const b of blocks) {
    const piece = b.length > max ? b.slice(0, max) : b;
    if (cur && cur.length + 2 + piece.length > max) { out.push(cur); cur = ""; }
    cur = cur ? cur + "\n\n" + piece : piece;
  }
  if (cur) out.push(cur);
  return out;
}

/* Runs one /flight request. send(text) posts a message and returns its id; edit(id, text) changes one.
   sub: Travelpayouts sub ID for these links. admin: show the partner-code line. */
export async function runFlight(env, q, { send, edit, sub, admin }) {
  if (!String(q || "").trim()) { await send(USAGE); return; }
  if (!env.TP_TOKEN) { await send("Flight prices aren't switched on (TP_TOKEN is missing in Cloudflare)."); return; }
  const p = parseFlight(q);
  if (p.bad) { await send(p.bad + "\n\n" + USAGE); return; }
  const today = todayIso();
  let [depart, ret] = p.dates;
  const noDate = !depart;
  if (noDate) depart = plusDays(today, 21);
  if (depart < today) { await send("That departure date has passed. Pick a date from today on."); return; }
  if (depart > plusDays(today, 355)) { await send("Fares are only available up to about a year ahead."); return; }
  if (ret && ret <= depart) { await send("The return date must be after the departure date."); return; }

  const wait = await send(`🔎 Searching ${p.from} → ${p.to}, ${fmtDay(depart)}${ret ? ` to ${fmtDay(ret)}` : ""}… (up to 20 seconds)`);
  const done = async (text) => { if (wait && wait !== true && edit) { const r = await edit(wait, text); if (r && r.ok !== false) return; } await send(text); };
  try {
    const [a, b] = await Promise.all([resolve(p.from), resolve(p.to)]);
    if (!a || !b) { await done(`I couldn't find ${!a ? `“${p.from}”` : `“${p.to}”`}. Try the airport code, e.g. YEG, DEL, YYZ.`); return; }
    if (a.code === b.code) { await done("From and to are the same place."); return; }
    const r = await search(env, { from: a.code, to: b.code, depart, ret: ret || undefined }, { hubs: 8 });
    const msgs = chunk(formatResults(env, r, sub, { admin, noDate, note: noDate ? "(No date given: showing about 3 weeks out, plus the cheapest days that month.)" : "" }));
    await done(msgs[0]);
    for (const m of msgs.slice(1)) await send(m);
  } catch (e) {
    await done(`The price search didn't work: ${e.message || e}. Try again in a minute, or use ${site(env)}/tools/flights/`);
  }
}
