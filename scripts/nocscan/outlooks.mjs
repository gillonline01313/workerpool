// Builds the NOC Scanner's Job Bank outlook data (tools/noc-scanner/data/outlook/<NOC>.json) from ESDC's
// "3-Year Employment Outlooks" open data (open.canada.ca dataset b0e112e9-cf53-4e79-8838-23cd98debe5b):
// the same star ratings and trend text Job Bank shows, by NOC 2021, province and economic region.
// The newest English "Employment Outlooks - NOC 2021" file (XLSX or CSV) is picked automatically.
// Runs weekly from .github/workflows/nocscan.yml. If the source can't be read, the last good data is kept.
//   node scripts/nocscan/outlooks.mjs            (needs: npm i --no-save xlsx)
//   OUTLOOK_FILE=local.xlsx node ...             tests with a local copy
import fs from "node:fs";
import path from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const OUT = path.join(ROOT, "tools/noc-scanner/data/outlook");
const DATASET = "b0e112e9-cf53-4e79-8838-23cd98debe5b";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 WorkerPoolNOCScanner/1.0 (+https://workerpool.ca)";
const STARS = { "very good": 5, good: 4, moderate: 3, fair: 3, limited: 2, "very limited": 1, undetermined: 0 };
// Province names in the file → our codes (wages meta uses these with ER codes)
const PROV = { "newfoundland and labrador": "NL", "prince edward island": "PE", "nova scotia": "NS", "new brunswick": "NB", quebec: "QC", "québec": "QC", ontario: "ON", manitoba: "MB",
  saskatchewan: "SK", alberta: "AB", "british columbia": "BC", yukon: "YT", "northwest territories": "NT", nunavut: "NU", canada: "CA" };
const PROV_ER = { NL: "ER10", PE: "ER1110", NS: "ER12", NB: "ER13", QC: "ER24", ON: "ER35", MB: "ER46", SK: "ER47", AB: "ER48", BC: "ER59", YT: "ER6010", NT: "ER6110", NU: "ER6210", CA: "ER00" };

async function get(url, tries = 4) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(180000) });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      last = new Error("HTTP " + r.status);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) { last = e; }
    await new Promise((res) => setTimeout(res, 4000 * i));
  }
  throw last;
}

async function newestResource() {
  const pkg = JSON.parse((await get(`https://open.canada.ca/data/api/action/package_show?id=${DATASET}`)).toString("utf8")).result;
  const res = pkg.resources.filter((r) => /noc\s*2021/i.test(r.name || "") && /outlook/i.test(r.name || "") && /^(xlsx|csv)$/i.test(r.format || "")
    && (!(r.language || []).length || (r.language || []).includes("en")) && !/_fr_|french/i.test(r.url + " " + (r.name || "")));
  const year = (r) => Number(((r.name || "") + r.url).match(/(20\d\d)\s*[-–]?\s*(20\d\d)/)?.[1] || 0);
  res.sort((a, b) => year(b) - year(a) || String(b.last_modified || b.created).localeCompare(String(a.last_modified || a.created)) || (/xlsx/i.test(a.format) ? -1 : 1));
  if (!res.length) throw new Error("No NOC 2021 outlook file found in the dataset");
  console.log("Using:", res[0].name, res[0].url);
  return res[0];
}

function rowsFrom(buf, isCsv, XLSX) {
  const wb = isCsv ? XLSX.read(buf.toString("utf8"), { type: "string" }) : XLSX.read(buf, { type: "buffer" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
  const hi = aoa.findIndex((r) => r.some((c) => /noc/i.test(c)) && r.some((c) => /outlook/i.test(c)));
  if (hi < 0) throw new Error("Couldn't find the header row. First rows: " + JSON.stringify(aoa.slice(0, 3)));
  const head = aoa[hi].map((h) => String(h).trim());
  console.log("Columns:", head.join(" | "));
  return { head, rows: aoa.slice(hi + 1) };
}

const pick = (head, ...res) => head.findIndex((h) => res.some((re) => re.test(h)));

async function main() {
  const XLSX = (await import("xlsx")).default || (await import("xlsx"));
  let buf, isCsv, period = "";
  if (process.env.OUTLOOK_FILE) { buf = fs.readFileSync(process.env.OUTLOOK_FILE); isCsv = /\.csv$/i.test(process.env.OUTLOOK_FILE); period = process.env.OUTLOOK_PERIOD || ""; }
  else { const r = await newestResource(); buf = await get(r.url); isCsv = /csv/i.test(r.format); period = ((r.name || "") + r.url).match(/(20\d\d)\s*[-–]?\s*(20\d\d)/)?.slice(1).join("–") || ""; }
  const { head, rows } = rowsFrom(buf, isCsv, XLSX);
  const iNoc = pick(head, /^noc.?(code)?$/i, /noc.*code/i, /^noc/i);
  const iOut = pick(head, /^outlook$/i, /outlook/i);
  const iTr = pick(head, /trend/i, /narrative|description|text/i);
  const iErc = pick(head, /economic region code/i, /region.?code|er.?code/i);
  const iErn = pick(head, /economic region name/i, /^economic region$/i, /region.?name/i);
  const iProv = pick(head, /province|territory|prov/i);
  const iLang = pick(head, /lang/i);
  const iTitle = pick(head, /noc.*title|title/i);
  console.log({ iNoc, iOut, iTr, iErc, iErn, iProv, iLang, iTitle });
  if (iNoc < 0 || iOut < 0) throw new Error("Missing NOC or outlook column");
  const byNoc = {};
  let n = 0;
  for (const r of rows) {
    if (iLang >= 0 && r[iLang] && !/^e/i.test(String(r[iLang]))) continue;
    const noc = String(r[iNoc] || "").replace(/\D/g, "").padStart(5, "0");
    if (!/^\d{5}$/.test(noc) || noc === "00000") continue;
    const outlook = String(r[iOut] || "").trim();
    const stars = STARS[outlook.toLowerCase()] ?? null;
    const provName = String(iProv >= 0 ? r[iProv] : "").trim().toLowerCase();
    const prov = PROV[provName] || (provName.length === 2 ? provName.toUpperCase() : "");
    let er = String(iErc >= 0 ? r[iErc] : "").replace(/\D/g, "");
    let code = er && er.length >= 4 ? "ER" + er : (prov ? PROV_ER[prov] : "");
    const ern = String(iErn >= 0 ? r[iErn] : "").trim();
    if (!er && ern && prov && ern.toLowerCase() === provName) code = PROV_ER[prov];
    if (!code) continue;
    const trend = String(iTr >= 0 ? r[iTr] : "").replace(/\s+/g, " ").trim().slice(0, 900);
    (byNoc[noc] ||= { t: iTitle >= 0 ? String(r[iTitle] || "").trim() : "", r: {} }).r[code] = [stars, outlook, trend, ern || ""];
    n++;
  }
  const nocs = Object.keys(byNoc);
  console.log(`${n} outlook rows for ${nocs.length} NOCs`);
  if (nocs.length < 300) throw new Error("Too few NOCs read; keeping the last good data");
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (/^\d{5}\.json$/.test(f)) fs.unlinkSync(path.join(OUT, f));
  for (const noc of nocs) fs.writeFileSync(path.join(OUT, noc + ".json"), JSON.stringify({ noc, period, ...byNoc[noc] }));
  fs.writeFileSync(path.join(ROOT, "tools/noc-scanner/data/outlook-meta.json"), JSON.stringify({ period, nocs: nocs.length, built: new Date().toISOString(), source: `https://open.canada.ca/data/en/dataset/${DATASET}` }, null, 1));
}
main().catch((e) => { console.error("Outlook build failed:", e.message); process.exit(1); });
