// IndexNow: tells Bing (and the other IndexNow search engines) the moment pages on workerpool.ca change,
// instead of waiting for them to re-crawl the sitemap. See https://www.indexnow.org/documentation
// The key is the file <key>.txt in the site root; the search engines read it to check the ping is ours.
//
// Run from the repo root:
//   node scripts/indexnow/submit.mjs all                 every URL in sitemap.xml
//   node scripts/indexnow/submit.mjs changed <from-sha>  only pages touched by commits after <from-sha>
//   node scripts/indexnow/submit.mjs urls /a/ /b/        just these paths
// Only URLs listed in sitemap.xml are ever sent, so private areas (admin, intake, quick...) never are.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const HOST = "workerpool.ca";
const SITE = `https://${HOST}`;
const keyFile = fs.readdirSync(ROOT).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!keyFile) throw new Error("IndexNow key file (<32 hex>.txt) is missing from the repo root");
const KEY = fs.readFileSync(path.join(ROOT, keyFile), "utf8").trim();

const sitemap = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
const LISTED = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
const LISTED_SET = new Set(LISTED);
const under = (prefix) => LISTED.filter((u) => u.startsWith(SITE + prefix));

// Which public URLs a changed file affects.
function urlsFor(file) {
  if (file === "data/draws.json" || /^functions\/(_draws|_draws_pages|_drawstore|_seo)\.js$/.test(file) || file.startsWith("functions/draws/"))
    return [SITE + "/", ...under("/draws/")];
  if (file.startsWith("tools/wages/data/") || file.startsWith("tools/noc-scanner/data/") || file === "tools/noc/noc-2021.json")
    return []; // these rebuild noc/<code>/index.html, which shows up in the diff by itself
  if (file === "index.html") return [SITE + "/"];
  const m = file.match(/^(.*\/)index\.html$/);
  if (m) return [`${SITE}/${m[1]}`];
  if (/\.html$/.test(file)) return [`${SITE}/${file}`];
  return [];
}

const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" });
const [mode = "changed", ...args] = process.argv.slice(2);
let urls;
if (mode === "all") urls = LISTED;
else if (mode === "urls") urls = args.map((p) => (p.startsWith("http") ? p : SITE + p));
else {
  const from = args[0];
  if (!from || /^0+$/.test(from)) { console.log("No starting commit; nothing to send."); process.exit(0); }
  const files = git("diff", "--name-only", from, "HEAD").split("\n").filter(Boolean);
  urls = files.flatMap(urlsFor);
}
urls = [...new Set(urls)].filter((u) => LISTED_SET.has(u));
if (!urls.length) { console.log("No public pages changed; nothing to send."); process.exit(0); }

if (process.env.INDEXNOW_DRY) { console.log(`Dry run: would send ${urls.length} URL(s)`); urls.slice(0, 20).forEach((u) => console.log("  " + u)); process.exit(0); }

// IndexNow takes up to 10,000 URLs per request.
for (let i = 0; i < urls.length; i += 10000) {
  const batch = urls.slice(i, i + 10000);
  let res, body;
  // A new key takes a few minutes to verify; IndexNow answers 403 SiteVerificationNotCompleted until then.
  for (let attempt = 1; attempt <= 12; attempt++) {
    res = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `${SITE}/${keyFile}`, urlList: batch }),
    });
    body = await res.text().catch(() => "");
    if (!(res.status === 403 && body.includes("SiteVerificationNotCompleted")) && res.status !== 429) break;
    console.log(`IndexNow: ${res.status}, key not verified yet or busy; trying again in a minute (${attempt}/12)`);
    await new Promise((r) => setTimeout(r, 60000));
  }
  console.log(`IndexNow: sent ${batch.length} URL(s), answer ${res.status} ${res.statusText} ${body.slice(0, 300)}`);
  if (res.status !== 200 && res.status !== 202) process.exit(1);
}
for (const u of urls.slice(0, 20)) console.log("  " + u);
if (urls.length > 20) console.log(`  ... and ${urls.length - 20} more`);
