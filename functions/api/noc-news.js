// NOC Scanner news: recent articles (last 6 months) about demand or shortages for an occupation in a place.
// GET /api/noc-news?occ=<job title words, | separated>&place=<region or town>
// Reads Google News search results (RSS), keeps items from the last 183 days, newest first, at most 5.
// Cached for 6 hours per query. Article text isn't stored or copied: only the headline, source, date and link.
import { nocAccess, payRequired } from "../_nocpass.js";
const MAX_DAYS = 183;
const clean = (s) => String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").trim();
const tag = (xml, t) => (xml.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`, "i")) || [])[1] || "";

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  { const n = new URL(request.url).searchParams.get("noc") || ""; if (!/^\d{5}$/.test(n) || !(await nocAccess(env, request, n))) return payRequired(); }
  const occ = (u.searchParams.get("occ") || "").split("|").map((s) => s.replace(/["()]/g, "").trim()).filter((s) => s.length > 2).slice(0, 4);
  const place = (u.searchParams.get("place") || "").replace(/["()]/g, "").trim().slice(0, 60);
  if (!occ.length || !place) return json({ ok: false, error: "Need an occupation and a place." }, 400);
  const q = `(${occ.map((o) => `"${o.slice(0, 50)}"`).join(" OR ")}) (shortage OR "in demand" OR hiring OR recruit OR vacancies) "${place}" when:${MAX_DAYS}d`;
  const feed = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-CA&gl=CA&ceid=CA:en`;
  const search = `https://news.google.com/search?q=${encodeURIComponent(q)}&hl=en-CA&gl=CA&ceid=CA:en`;
  const cache = caches.default, key = new Request("https://workerpool.ca/__noc-news?" + new URLSearchParams({ q }).toString());
  const hit = await cache.match(key);
  if (hit) return hit;
  let items = [], error = null, via = null;
  const since = Date.now() - MAX_DAYS * 864e5, tried = [];
  const parse = (xml, bing) => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((m) => {
    const it = m[1], src = clean(tag(it, "source") || tag(it, "News:Source"));
    let title = clean(tag(it, "title")), url = clean(tag(it, "link"));
    if (src && title.endsWith(" - " + src)) title = title.slice(0, -(src.length + 3));
    if (bing) { try { const real = new URL(url).searchParams.get("url"); if (real) url = real; } catch {} }
    const d = new Date(clean(tag(it, "pubDate")));
    const desc = clean(tag(it, "description")).slice(0, 400);
    return { desc, title, url, source: src || (() => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } })(), date: isNaN(d) ? "" : d.toISOString().slice(0, 10) };
  }).filter((x) => x.title && /^https?:\/\//.test(x.url) && x.date && Date.parse(x.date) >= since && relevant(x)).map(({ desc, ...x }) => x);
  // keep only articles that name the occupation and talk about staffing (search engines return loose matches)
  const STOP = new Set(["and", "the", "other", "workers", "occupations", "related", "assistants", "associates", "service", "services", "support"]);
  const words = [...new Set(occ.flatMap((o) => [o.toLowerCase(), ...o.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !STOP.has(w)).map((w) => w.replace(/s$/, ""))]))];
  const DEMAND = /shortage|short.staffed|staffing|understaff|hiring|recruit|vacanc|in demand|in need|need(s|ed)? more|labour gap|workforce|job fair|retention|incentive/i;
  const relevant = (x) => { const t = (x.title + " " + x.desc).toLowerCase(); return words.some((w) => t.includes(w)) && DEMAND.test(t); };
  // 1) Google News  2) Bing News (Google often refuses requests from cloud servers)
  const bq = `(${occ.map((o) => `"${o.slice(0, 50)}"`).join(" OR ")}) (shortage OR hiring OR "in demand") "${place}"`;
  const feeds = [["Google News", feed, false], ["Bing News", `https://www.bing.com/news/search?q=${encodeURIComponent(bq)}&format=rss&setlang=en-CA&cc=CA&qft=interval%3d%228%22`, true]];
  for (const [name, url, bing] of feeds) {
    try {
      const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", accept: "application/rss+xml,text/xml,*/*" }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const got = parse(await r.text(), bing);
      tried.push(name + ": " + got.length);
      if (got.length || name === "Bing News") { items = got.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5); via = name; break; }
    } catch (e) { tried.push(name + ": " + String(e.message).slice(0, 40)); }
  }
  if (!via) error = "News search didn't answer this time.";
  const res = json({ ok: !error, items, search, error, via, tried });
  if (!error) { res.headers.set("cache-control", "public, max-age=21600"); await cache.put(key, res.clone()); }
  return res;
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
