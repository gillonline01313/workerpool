// Command line: collects immigration draws from official government pages and writes data/draws.json.
// On the live site the same reader runs inside Cloudflare (admin "Refresh now" and the scheduled Worker in cron/)
// and keeps its result in D1; data/draws.json is the starting copy shipped with the site.
//   node scripts/draws/fetch.mjs                 every source
//   DRAWS_ONLY=sk,ee node scripts/draws/fetch.mjs only those sources
//   DRAWS_LOCAL=map.json ...                     tests: read pages from local files (url → file)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { IO, runDraws } from "./core.mjs";
import { isOfficial } from "./lib.mjs";

const OUT = new URL("../../data/draws.json", import.meta.url);
const LOCAL = process.env.DRAWS_LOCAL ? JSON.parse(fs.readFileSync(process.env.DRAWS_LOCAL, "utf8")) : null;
if (LOCAL) IO.fetchPage = (url) => (LOCAL[url] ? Promise.resolve(fs.readFileSync(LOCAL[url], "utf8")) : Promise.reject(new Error("no local copy")));
IO.pdfText = async (url) => {
  if (LOCAL) return fs.readFileSync(LOCAL[url] || LOCAL["sk-pdf"], "utf8");
  const file = path.join(os.tmpdir(), "sinp-eoi.pdf");
  let buf;
  try { buf = await IO.getBuffer(url); }
  catch (e) { // certificate problem in Node: let Chrome download the PDF instead
    const b = await chrome(); if (!b) throw e;
    console.log(`     PDF download refused (${e.cause && e.cause.code || e.message}), trying Chrome`);
    const ctx = await b.newContext({ acceptDownloads: true });
    try {
      const p = await ctx.newPage();
      const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 90000 }), p.goto(url, { timeout: 90000 }).catch(() => {})]);
      buf = fs.readFileSync(await dl.path());
    } finally { await ctx.close(); }
  }
  fs.writeFileSync(file, buf);
  return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8", maxBuffer: 20e6 });
};
// Real Chrome (Playwright) for sites that block plain readers, and as a second try when a plain read is refused (403/TLS).
// Installed only on GitHub (see .github/workflows/draws.yml); without it the reader works as before.
let browser = null, chromeTried = false;
async function chrome() {
  if (!chromeTried) { chromeTried = true; try { const { chromium } = await import("playwright"); browser = await chromium.launch(); } catch (e) { console.log("Chrome not available: " + e.message.split("\n")[0]); } }
  return browser;
}
if (!LOCAL) {
  IO.browserPage = async (url) => {
    if (!isOfficial(url)) throw new Error("Not an approved government source: " + url);
    const b = await chrome(); if (!b) throw new Error("Real-browser reader not available");
    const ctx = await b.newContext({ locale: "en-CA", userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" });
    try {
      const p = await ctx.newPage();
      let res;
      for (let i = 1; i <= 3; i++) {
        res = await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => (i === 3 ? Promise.reject(e) : null));
        await p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
        // a bot check on another address (e.g. validate.perfdrive.com) often sends the browser back by itself after a few seconds
        if (!isOfficial(p.url())) await p.waitForURL((u) => isOfficial(String(u)), { timeout: 30000 }).then(() => p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {})).catch(() => {});
        if (!isOfficial(p.url())) { await p.waitForTimeout(3000 * i); continue; }
        const html = await p.content();
        // bot checks ("Just a moment…", "Checking your browser") usually clear by themselves after a few seconds
        if (res && res.status() < 400 && !/just a moment|checking your browser|verify you are human/i.test(html.slice(0, 5000))) break;
        await p.waitForTimeout(5000 * i);
      }
      if (!isOfficial(p.url())) throw new Error("Redirected away from an approved government source: " + p.url());
      const status = res ? res.status() : 0, html = await p.content();
      if (status >= 400 && !/<table/i.test(html)) throw new Error(`HTTP ${status} (in Chrome)`);
      return html;
    } finally { await ctx.close(); }
  };
  const plain = IO.fetchPage;
  IO.fetchPage = async (url) => {
    try { return await plain(url); }
    catch (e) {
      const why = String(e.message) + " " + String(e.cause && (e.cause.code || e.cause.message) || "");
      if (!/HTTP 40[13]|HTTP 429|HTTP 5\d\d|CERT|SIGNATURE|certificate|fetch failed|timeout|aborted/i.test(why) || !(await chrome())) throw e;
      console.log(`     plain read refused (${why.trim()}), trying Chrome: ${url}`);
      return IO.browserPage(url);
    }
  };
}
const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { draws: [], sources: [] };
const only = (process.env.DRAWS_ONLY || "").split(/[\s,]+/).filter(Boolean);
if (only.length) console.log("Refreshing only: " + only.join(", "));
const { out, sources } = await runDraws(old, { only, log: console.log });
fs.mkdirSync(new URL("../../data/", import.meta.url), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
if (browser) await browser.close();
if (!only.length && sources.every((x) => !x.ok)) process.exit(1);
