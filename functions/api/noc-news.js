// NOC Scanner news: recent articles (last 6 months) about demand or shortages for an occupation in a place.
// GET /api/noc-news?occ=<job title words, | separated>&place=<region or town>
// Reads Google News search results (RSS), keeps items from the last 183 days, newest first, at most 5.
// Cached for 6 hours per query. Article text isn't stored or copied: only the headline, source, date and link.
const MAX_DAYS = 183;
const clean = (s) => String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").trim();
const tag = (xml, t) => (xml.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`, "i")) || [])[1] || "";

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const occ = (u.searchParams.get("occ") || "").split("|").map((s) => s.replace(/["()]/g, "").trim()).filter((s) => s.length > 2).slice(0, 4);
  const place = (u.searchParams.get("place") || "").replace(/["()]/g, "").trim().slice(0, 60);
  if (!occ.length || !place) return json({ ok: false, error: "Need an occupation and a place." }, 400);
  const q = `(${occ.map((o) => `"${o.slice(0, 50)}"`).join(" OR ")}) (shortage OR "in demand" OR hiring OR recruit OR vacancies) "${place}" when:${MAX_DAYS}d`;
  const feed = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-CA&gl=CA&ceid=CA:en`;
  const search = `https://news.google.com/search?q=${encodeURIComponent(q)}&hl=en-CA&gl=CA&ceid=CA:en`;
  const cache = caches.default, key = new Request("https://workerpool.ca/__noc-news?" + new URLSearchParams({ q }).toString());
  const hit = await cache.match(key);
  if (hit) return hit;
  let items = [], error = null;
  try {
    const r = await fetch(feed, { headers: { "user-agent": "Mozilla/5.0 (compatible; WorkerPool NOC Scanner; +https://workerpool.ca)", accept: "application/rss+xml,text/xml" }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const xml = await r.text(), since = Date.now() - MAX_DAYS * 864e5;
    items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((m) => {
      const it = m[1], src = clean(tag(it, "source"));
      let title = clean(tag(it, "title"));
      if (src && title.endsWith(" - " + src)) title = title.slice(0, -(src.length + 3));
      return { title, url: clean(tag(it, "link")), source: src, date: new Date(clean(tag(it, "pubDate"))).toISOString().slice(0, 10) };
    }).filter((x) => x.title && /^https?:\/\//.test(x.url) && Date.parse(x.date) >= since)
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  } catch (e) { error = "News search didn't answer this time."; }
  const res = json({ ok: !error, items, search, error });
  if (!error) { res.headers.set("cache-control", "public, max-age=21600"); await cache.put(key, res.clone()); }
  return res;
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
