// Tells real visitors from bots and cloud servers, so analytics count people.
// New visits are marked when they arrive (visits.bot = 1 or 0, with the network's ASN in visits.asn).
// Visits saved before this existed have bot = NULL; for those, LEGACY_BOT_SQL uses the known data-centre towns
// (where crawlers and link previewers showed up for a few seconds each) instead.

// Networks that are cloud hosts or crawlers, not home or mobile internet.
// Cloudflare (13335) is left out on purpose: WARP and iCloud Private Relay users come through it.
const DATACENTRE_ASNS = new Set([
  8075, 8068, 8069,          // Microsoft / Azure (Bing, link previews)
  16509, 14618, 7224,        // Amazon AWS
  15169, 396982, 19527,      // Google Cloud and crawlers
  32934, 63293,              // Meta crawlers (link previews)
  14061, 16276, 24940, 63949, 20473, 31898, 51167, 12876, 9009, 60781, 213230, 36352, 46606, 397423, // DigitalOcean, OVH, Hetzner, Linode, Vultr, Oracle, Contabo, Scaleway, M247, Leaseweb, Hetzner Cloud, ColoCrossing, Unified Layer, Tier.Net
  45102, 37963, 132203, 45090, 55990, 136907, // Alibaba, Tencent, Huawei Cloud
  14520, 30083, 62567, 8100, 35916, 40021,    // more VPS and server hosts
]);

const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|scrapy|headless|lighthouse|pagespeed|preview|python-|python\/|curl\/|wget|go-http|okhttp|java\/|axios|node-fetch|httpclient|facebookexternalhit|meta-externalagent|whatsapp|telegrambot|skypeuripreview|embedly|phantomjs|puppeteer|playwright|selenium/i;

export function isBotRequest(request) {
  const cf = request.cf || {};
  if (DATACENTRE_ASNS.has(Number(cf.asn))) return true;
  const ua = request.headers.get("user-agent") || "";
  if (!ua || BOT_UA.test(ua)) return true;
  if (cf.botManagement && typeof cf.botManagement.score === "number" && cf.botManagement.score < 10) return true;
  return false;
}

const LEGACY_TOWNS = ["Moses Lake", "Quincy", "Boardman", "Ashburn", "Prineville", "Council Bluffs", "The Dalles", "Forest City", "Altoona", "Lenoir"];
const townList = LEGACY_TOWNS.map((t) => `'${t}'`).join(",");

// SQL that is true for a bot visit (works on the visits table, with or without a table alias prefix).
export const botSql = (p = "") =>
  `(COALESCE(${p}bot, 0) = 1 OR (${p}bot IS NULL AND ${p}country = 'US' AND ${p}city IN (${townList}) AND COALESCE(${p}dur, 0) < 15))`;
export const humanSql = (p = "") => `NOT ${botSql(p)}`;

// Adds the columns botSql() reads. Only remembered once the visits table exists and has them all.
let colsReady = false;
export async function ensureVisitBotCols(env) {
  if (colsReady) return;
  try {
    const have = new Set(((await env.DB.prepare(`PRAGMA table_info(visits)`).all()).results || []).map((c) => c.name));
    if (!have.size) return; // no visits table yet
    for (const [name, def] of [["bot", "INTEGER"], ["asn", "INTEGER"], ["dur", "INTEGER DEFAULT 0"], ["country", "TEXT"], ["city", "TEXT"]]) {
      if (!have.has(name)) await env.DB.prepare(`ALTER TABLE visits ADD COLUMN ${name} ${def}`).run();
    }
    colsReady = true;
  } catch { /* tried again on the next request */ }
}
