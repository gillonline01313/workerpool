// Collects immigration draws from official government pages. Shared by:
//   • scripts/draws/fetch.mjs (command line: writes data/draws.json; reads the Saskatchewan PDF with pdftotext)
//   • the admin dashboard's "Refresh now" and the scheduled Cloudflare Worker (cron/), which keep the result in D1.
// Only pages on approved government domains are read (lib.mjs → OFFICIAL_HOSTS). Nothing already collected is ever
// removed automatically: if a page drops an old row, the draw stays. Admin edits live in D1 and are applied on top.
import { get, getBuffer, tables, clean, stripScripts, isoDate, invites, score, col, sha1 } from "./lib.mjs";
// Where a source can be read:
//   default          everywhere (Cloudflare and the GitHub reader)
//   browser: true    only by the GitHub reader, which opens the page in a real Chrome (these sites block plain readers)
//   pdf: true        only by the GitHub reader, which has pdftotext
// Cloudflare skips the GitHub-only sources and keeps their last result; _draws.js merges the two copies source by source.

export const KEEP_DAYS = 745; // a little over 2 years of history
// How pages and the Saskatchewan PDF are read. The command line swaps these for local test files and pdftotext.
export const IO = { fetchPage: (url) => get(url), pdfText: null, getBuffer, browserPage: null };
const fetchPage = (url) => IO.fetchPage(url);

const d = (o) => o; // readability
// ---------- sources ----------
const SOURCES = [
  { id: "ee", jur: "CA", program: "Express Entry", name: "IRCC – Express Entry rounds of invitations",
    url: "https://www.canada.ca/content/dam/ircc/documents/json/ee_rounds_123_en.json",
    page: "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/express-entry/rounds-invitations.html",
    parse: (txt) => JSON.parse(txt).rounds.map((r) => d({
      date: isoDate(r.drawDate), stream: clean(r.drawName), invites: invites(r.drawSize), score: score(r.drawCRS), scoreLabel: "CRS",
      note: r.drawNumber ? "Round #" + r.drawNumber : "",
      link: `https://www.canada.ca/en/immigration-refugees-citizenship/corporate/mandate/policies-operational-instructions-agreements/ministerial-instructions/express-entry-rounds/invitations.html?q=${encodeURIComponent(r.drawNumber)}`,
      key: "ee-" + r.drawNumber })) },

  { id: "bc", jur: "BC", program: "BC PNP", name: "Welcome BC – BC PNP invitations to apply",
    url: "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/invitations-to-apply",
    parse: (html) => {
      const out = [];
      for (const t of tables(html)) {
        const iD = col(t.head, "date"), iN = col(t.head, "invitation"), iS = col(t.head, "minimum score", "score");
        if (iD < 0 || iN < 0) continue;
        const ent = /entrepreneur/i.test(t.ctx);
        const iT = col(t.head, "ita type", "stream"), iF = col(t.head, "selection factor");
        for (const r of t.rows) {
          const stream = [ent ? "Entrepreneur" : "Skills", r[iT], iF >= 0 && r[iF] && !/^points$/i.test(r[iF]) ? r[iF].replace(/\s*\*$/, "") : ""].filter(Boolean).join(" – ");
          out.push({ date: isoDate(r[iD]), stream, invites: invites(r[iN]), score: score(r[iS]) });
        }
      }
      return out;
    } },

  { id: "ab", jur: "AB", program: "AAIP", name: "Alberta.ca – AAIP processing information (draw table)",
    url: "https://www.alberta.ca/aaip-processing-information",
    parse: (html) => {
      const out = [];
      for (const t of tables(html)) {
        const iD = col(t.head, "draw date"), iN = col(t.head, "number of invitations"), iS = col(t.head, "minimum score"), iT = col(t.head, "stream");
        if (iD < 0 || iN < 0) continue;
        for (const r of t.rows) out.push({ date: isoDate(r[iD]), stream: r[iT], invites: invites(r[iN]), score: score(r[iS]) });
      }
      return out;
    } },

  { id: "mb", jur: "MB", program: "MPNP", name: "Immigrate Manitoba – Expression of Interest draws",
    url: "https://immigratemanitoba.com/draws/", parse: parseManitoba },

  { id: "on", jur: "ON", program: "OINP", name: "Ontario.ca – OINP invitations to apply",
    url: "https://www.ontario.ca/page/invitations-apply-oinp",
    parse: (html) => {
      const out = [];
      for (const t of tables(html)) {
        const iD = col(t.head, "date issued"), iN = col(t.head, "number of invitations"), iS = col(t.head, "score"), iNote = col(t.head, "notes");
        if (iD < 0 || iN < 0) continue;
        for (const r of t.rows) {
          const region = ((r[iNote] || "").match(/Targeted draw for (?:the )?([^.]+)/i) || [])[1];
          const kind = /general draw/i.test(r[iNote] || "") ? "general draw" : "";
          out.push({ date: isoDate(r[iD]), stream: [t.ctx.replace(/^Employer Job Offer:\s*/i, ""), region || kind].filter(Boolean).join(" – "), invites: invites(r[iN]), score: score(r[iS]) });
        }
      }
      return out;
    } },

  { id: "nb", jur: "NB", program: "NBPNP / AIP", name: "GNB – New Brunswick invitation and selection rounds",
    url: "https://www.gnb.ca/en/topic/family-home-community/immigration/invitation-selection-rounds.html",
    parse: (html) => {
      const out = [];
      for (const t of tables(html)) {
        const iD = col(t.head, "date of draw");
        if (iD >= 0 && t.head.length > 2) { // the "previous invitations" table
          const iT = col(t.head, "stream"), iP = col(t.head, "pathway"), iN = col(t.head, "invitations issued", "applications selected");
          for (const r of t.rows) out.push({ date: isoDate(r[iD]), stream: [r[iT], r.length === t.head.length ? r[iP] : ""].filter((x) => x && !/^[–—-]$/.test(x)).join(" – "), invites: invites(r[r.length - 1]), note: /\b(to|and)\b/.test(r[iD]) ? "Draw dates: " + r[iD] : "" });
        } else if (/date of draw/i.test(t.head[0] || "")) { // a latest-round card: rows are label → value
          const kv = Object.fromEntries([t.head, ...t.rows].map((r) => [String(r[0] || "").toLowerCase(), r[1] || ""]));
          const n = kv["invitations issued"] || kv["applications selected"] || Object.entries(kv).find(([k]) => /invitations|selected/.test(k))?.[1];
          out.push({ date: isoDate(kv["date of draw"]), stream: [t.ctx, kv["pathways"]].filter((x) => x && !/^[–—-]$/.test(x)).join(" – "), invites: invites(n), note: /\b(to|and)\b/.test(kv["date of draw"]) ? "Draw dates: " + kv["date of draw"] : "" });
        }
      }
      return out;
    } },

  { id: "qc", jur: "QC", program: "Québec PSTQ (Arrima)", name: "Québec.ca – PSTQ invitations in Arrima",
    url: () => `https://www.quebec.ca/en/immigration/permanent/skilled-workers/skilled-worker-selection-program/invitation/${new Date().getFullYear()}`,
    parse: parseQuebec },

  // Saskatchewan publishes International Skilled Worker EOI selections in a PDF linked from the EOI page.
  { id: "sk", jur: "SK", program: "SINP", name: "Saskatchewan.ca – SINP International Skilled Worker EOI selection results (PDF)",
    url: "https://www.saskatchewan.ca/residents/moving-to-saskatchewan/live-in-saskatchewan/by-immigrating/saskatchewan-immigrant-nominee-program/browse-sinp-programs/applicants-international-skilled-workers/international-skilled-worker-eoi-system",
    pdf: true, load: loadSaskatchewanPdf, parse: parseSaskatchewan },

  // These sites block plain automated readers: the GitHub reader opens them in a real Chrome (browser: true).
  { id: "pe", jur: "PE", program: "PEI PNP", name: "PrinceEdwardIsland.ca – EOI draws", browser: true,
    url: "https://www.princeedwardisland.ca/en/information/office-of-immigration/expression-of-interest-draws", parse: parsePEI },
  { id: "nl", jur: "NL", program: "NLPNP", name: "Gov.nl.ca – Invitations to apply updates", browser: true,
    url: "https://www.gov.nl.ca/immigration/invitations-to-apply-updates/", parse: parseNL },
  { id: "yt", jur: "YT", program: "Yukon Nominee Program", name: "Yukon.ca – Yukon Nominee Program intakes (no invitation numbers published)", browser: true, watch: true,
    url: "https://yukon.ca/en/yukon-nominee-program",
    // Official 2026 rounds from Government of Yukon news releases. Yukon doesn't publish how many employers were invited.
    seed: [
      { date: "2026-01-30", stream: "Employer EOI intake – round 1 (January 19 to 30)", note: "Highest-scoring employer expressions of interest invited to apply. Yukon doesn't publish invitation numbers. 2026 allocation: 282 nominations.",
        link: "https://yukon.ca/en/news/yukon-nominee-program-expression-interest-intake-open" },
      { date: "2026-07-17", stream: "Employer EOI intake – round 2 (July 6 to 17)", note: "Highest-scoring employer expressions of interest invited; their applications were due August 26. Yukon doesn't publish invitation numbers.",
        link: "https://yukon.ca/en/yukon-nominee-program" },
    ] },
  { id: "ns", jur: "NS", program: "NSNP", name: "Live in Nova Scotia – Nova Scotia Nominee Program", watch: true,
    url: "https://liveinnovascotia.com/nova-scotia-nominee-program" },
  // ---------- RCIP and FCIP communities (IRCC's list: canada.ca → Rural and Francophone Community Immigration pilots) ----------
  // jur "RCIP" for both pilots; prov = the community's province. "status" is what the official page says when results
  // aren't published as draws (checked on the date given); watched pages flag the admin when they change.
  ...[
    { id: "rcip-pictou", prov: "NS", pilot: "RCIP", program: "RCIP – Pictou County", name: "Pictou County Partnership – RCIP", url: "https://pictoucountypartnership.com/program/rural-community-immigration-pilot-rcip/", watch: true,
      status: "Doesn't publish draw results." },
    { id: "fcip-acadian", prov: "NB", pilot: "FCIP", program: "FCIP – Acadian Peninsula", name: "Inspire Péninsule acadienne – FCIP (French)", url: "https://inspirepeninsuleacadienne.ca/programme-pilote-immigration-communautes-francophones/", watch: true,
      status: "Monthly draws from a points-based pool; results aren't published." },
    { id: "rcip-northbay", prov: "ON", pilot: "RCIP", program: "RCIP – North Bay and Area", name: "North Bay and Area RCIP", url: "https://nbrcip.ca/", browser: true, watch: true,
      status: "Doesn't publish draw results as a table. Check the official page for updates." },
    { id: "rcip-sudbury", prov: "ON", pilot: "RCIP / FCIP", program: "RCIP / FCIP – Sudbury", name: "Invest Sudbury – RCIP and FCIP draws", url: "https://investsudbury.ca/why-sudbury/newcomers/rcip-and-fcip-candidates/", parse: parseSudbury },
    { id: "rcip-timmins", prov: "ON", pilot: "RCIP / FCIP", program: "RCIP / FCIP – Timmins", name: "Timmins EDC – RCIP and FCIP draw statistics (published as an image PDF)", url: "https://timminsedc.com/immigration/", watch: true,
      seed: [["2026-03-24", 86, 78], ["2026-04-20", 85, 73], ["2026-05-20", 84, 67], ["2026-06-17", 83, 68], ["2026-07-16", 82, 70], ["2026-09-08", null, 80], ["2026-10-06", 85, null]].flatMap(([date, r, f]) => [
        r != null && { date, program: "RCIP – Timmins", stream: "Community draw", score: r, scoreLabel: "lowest score", link: "https://timminsedc.com/wp-content/uploads/2026/10/6-RCIP-FCIP-Draw-Statistics.pdf" },
        f != null && { date, program: "FCIP – Timmins", stream: "Community draw", score: f, scoreLabel: "lowest score", link: "https://timminsedc.com/wp-content/uploads/2026/10/6-RCIP-FCIP-Draw-Statistics.pdf" }]).filter(Boolean),
      status: "Draw statistics are posted as a PDF (last updated October 6, 2026)." },
    { id: "rcip-ssm", prov: "ON", pilot: "RCIP", program: "RCIP – Sault Ste. Marie", name: "Welcome to Sault Ste. Marie – RCIP", url: "https://welcometossm.com/rcip/", watch: true,
      status: "August 17–23, 2026 was the last intake for 2026. Results aren't published." },
    { id: "rcip-thunderbay", prov: "ON", pilot: "RCIP", program: "RCIP – Thunder Bay", name: "Thunder Bay CEDC – Immigration (RCIP)", url: "https://gotothunderbay.ca/immigration/", watch: true, checkedStatus: "2026-12-10",
      status: "2026 pilot closed: 487 recommendation certificates issued, meeting the 2026 allocation (highest score 116, average 90.72). Employer onboarding resumes in early 2027." },
    { id: "fcip-superioreast", prov: "ON", pilot: "FCIP", program: "FCIP – Superior East", name: "Superior East CFDC – FCIP", url: "https://superioreastcfdc.ca/superioreastcfdc.ca/index.php/en-ca/fcip", watch: true,
      status: "Doesn't publish draw results." },
    { id: "rcip-steinbach", prov: "MB", pilot: "RCIP", program: "RCIP – Steinbach", name: "Southeast Economic Development (Steinbach) – RCIP", url: "https://southeastmanitoba.com/rcip/", watch: true, checkedStatus: "2026-12-10",
      status: "Monthly intake (1st business day to the 15th, or 7 applications); up to 5 recommendations a month, first come, first served." },
    { id: "rcip-altona", prov: "MB", pilot: "RCIP", program: "RCIP – Altona / Rhineland", name: "Altona-Rhineland Economic Development – RCIP", url: "https://ared-rpga.com/immigration/rcip/", watch: true,
      status: "Doesn't publish draw results." },
    { id: "rcip-brandon", prov: "MB", pilot: "RCIP", program: "RCIP – Brandon", name: "Economic Development Brandon – RCIP", url: "https://economicdevelopmentbrandon.com/rcip/", browser: true, watch: true,
      status: "Doesn't publish draw results. Check the official page for updates." },
    { id: "fcip-stpierre", prov: "MB", pilot: "FCIP", program: "FCIP – St-Pierre-Jolys", name: "Village of St-Pierre-Jolys – FCIP", url: "https://villagestpierrejolys.ca/p/francophone-communities-immigration-pilot-program", watch: true,
      status: "Doesn't publish draw results." },
    { id: "rcip-moosejaw", prov: "SK", pilot: "RCIP", program: "RCIP – Moose Jaw", name: "Moose Jaw & District Chamber – RCIP", url: "https://rcip.mjchamber.com/", watch: true,
      status: "Monthly intakes March to November 2026. 2026 caps reached for NOC 63200 Cooks and 62010 Retail supervisors." },
    { id: "rcip-claresholm", prov: "AB", pilot: "RCIP", program: "RCIP – Claresholm", name: "Town of Claresholm – RCIP", url: "https://claresholm-rcip.ca/", watch: true,
      status: "3 recommendations a month from a points-based pool; intake from the 1st to the second-last Tuesday of each month." },
    { id: "rcip-westkootenay", prov: "BC", pilot: "RCIP", program: "RCIP – West Kootenay", name: "West Kootenay RCIP – updates", url: "https://westkootenayimmigration.ca/updates/", parse: parseWestKootenay,
      status: "September 2026 intake: 367 eligible applications; those scoring 93 or more were reviewed." },
    { id: "rcip-nos", prov: "BC", pilot: "RCIP", program: "RCIP – North Okanagan Shuswap", name: "Community Futures North Okanagan – RCIP intakes", url: "https://rcipnorthokanaganshuswap.com/", parse: parseNOS },
    { id: "rcip-peaceliard", prov: "BC", pilot: "RCIP", program: "RCIP – Peace Liard (Northeast BC)", name: "Northeast BC – RCIP", url: "https://www.nebcimmigration.ca/", watch: true,
      status: "Second 2026 intake ran October 13–20 for 25 extra allocations (employers without a 2026 recommendation)." },
    { id: "fcip-kelowna", prov: "BC", pilot: "FCIP", program: "FCIP – Kelowna", name: "SDÉCB – Francophone Community Immigration Pilot", url: "https://www.sdecb.com/en/pilot-program/", watch: true,
      status: "Doesn't publish draw results." },
  ].map((c) => ({ jur: "RCIP", checkedStatus: "2026-10-27", ...c })),

  // Northwest Territories Nominee Program (Yellowknife): EOI draws are announced in news releases
  { id: "nt", jur: "NT", program: "NWT Nominee Program", name: "ImmigrateNWT.ca – Employer-Driven Stream EOI draws (news releases)", url: "https://www.immigratenwt.ca/newsroom", watch: true,
    seed: [{ date: "2026-03-25", stream: "Employer-Driven Stream – EOI draw (NWT Express Entry 32, Skilled Worker 20, Entry Level/Semi-Skilled 13)", invites: "65", score: 417,
      scoreLabel: "lowest EOI score", note: "295 profiles in the pool; selected scores ranged from 417 to 597.",
      link: "https://www.immigratenwt.ca/newsroom/nwt-nominee-program%E2%80%99s-employer-driven-stream-expression-interest-draw-dates-released" }] },
];

// ---------- page-specific parsers ----------
// PEI: | Invitation Date (11/20/2026) | Business Work Permit Entrepreneur Invitations | Minimum Point Threshold for Business Invitations | Labour & Express Entry Invitations | ...
const mdy = (s) => { const m = String(s || "").match(/\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : isoDate(s); };
function parsePEI(html) {
  const out = [];
  for (const t of tables(html)) {
    const iD = col(t.head, "invitation date", "date"), iB = col(t.head, "business"), iS = col(t.head, "minimum point", "threshold"), iL = col(t.head, "labour");
    if (iD < 0 || (iB < 0 && iL < 0)) continue;
    for (const r of t.rows) {
      const date = mdy(r[iD]); if (!date) continue;
      const attrs = r[col(t.head, "selection attribute")] || "";
      if (iL >= 0 && invites(r[iL]) && invites(r[iL]) !== "0") out.push({ date, stream: "Labour Impact and Express Entry", invites: invites(r[iL]), note: attrs, key: `pe-${date}-labour` });
      if (iB >= 0 && invites(r[iB]) && invites(r[iB]) !== "0") out.push({ date, stream: "Business Work Permit Entrepreneur", invites: invites(r[iB]), score: score(r[iS]), scoreLabel: "minimum points", key: `pe-${date}-business` });
    }
  }
  return out;
}
// Newfoundland and Labrador: | Date Issued | Number of ITAs Issued | Notes ("NLPNP – 26, AIP – 8") |
function parseNL(html) {
  const out = [];
  for (const t of tables(html)) {
    const iD = col(t.head, "date"), iN = col(t.head, "number of itas", "itas issued", "number"), iNote = col(t.head, "note");
    if (iD < 0 || iN < 0) continue;
    for (const r of t.rows) {
      const date = isoDate(r[iD]); if (!date) continue;
      const note = r[iNote] || "", parts = [...note.matchAll(/\b(NLPNP|AIP)\s*[–—:-]\s*([\d,]+)/gi)];
      if (parts.length) for (const [, prog, n] of parts) out.push({ date, program: /aip/i.test(prog) ? "Atlantic Immigration Program (NL)" : "NLPNP", stream: /aip/i.test(prog) ? "AIP invitations to apply" : "NLPNP invitations to apply", invites: invites(n), key: `nl-${date}-${prog.toLowerCase()}` });
      else out.push({ date, stream: "Invitations to apply", invites: invites(r[iN]), note, key: `nl-${date}` });
    }
  }
  return out;
}
const flat = (html) => clean(stripScripts(html).replace(/<[^>]+>/g, " | ")).replace(/(\s*\|\s*)+/g, " | ");
const MON = "January|February|March|April|May|June|July|August|September|October|November|December";
// "February 17-20" → Feb 20; "September 28-October 2" → Oct 2; "June 23-27 2025" → June 27 2025 (the intake's last day)
function rangeEnd(range, year) {
  const y = (range.match(/20\d\d/) || [])[0] || year;
  const parts = range.replace(/\s*20\d\d\s*/, " ").trim().split(/\s*[-–]\s*/);
  const last = parts[parts.length - 1], first = parts[0];
  const m = /^\d{1,2}$/.test(last) ? first.match(new RegExp(`(${MON})`, "i"))[1] + " " + last : last;
  return isoDate(`${m}, ${y}`);
}
// Sudbury: "| 2026 | Draw Date | Intake 1 – February 17-20 | Lowest Score Considered* | 88 | Number of Candidates Recommended | 66 |"
function parseSudbury(html) {
  const t = flat(html), out = [];
  const fcipAt = t.search(/FCIP Draws \| The Sudbury Francophone/i);
  const re = /Intake (\d+)\s*[–-]\s*([^|]+?)\s*\|\s*(?:Lowest Score Considered\*?\s*\|\s*(\d+)\**\s*\|\s*)?Number of Candidates Recommended\s*\|\s*(\d+)/gi;
  let m;
  while ((m = re.exec(t))) {
    const before = t.slice(0, m.index), year = ([...before.matchAll(/\|\s*(20\d\d)\s*\|\s*Draw Date/g)].pop() || [])[1];
    const fcip = fcipAt > 0 && m.index > fcipAt;
    const date = rangeEnd(m[2], year);
    if (!date) continue;
    out.push({ date, program: (fcip ? "FCIP" : "RCIP") + " – Sudbury", stream: `Intake ${m[1]} (${m[2].replace(/\s*20\d\d/, "")})`, invites: invites(m[4]), score: m[3] ? Number(m[3]) : null,
      scoreLabel: m[3] ? "lowest score" : "", note: fcip ? "First in, first out" : "", key: `sudbury-${fcip ? "f" : "r"}-${year}-${m[1]}` });
  }
  return out;
}
// North Okanagan Shuswap: "| One | January 17 to January 25 | Jan 26 to Feb 28 | Thursday, March 5 | 91 |" (meeting date + cut-off)
function parseNOS(html) {
  const t = flat(html), out = [];
  const year = (t.match(/(20\d\d) Schedule/) || [])[1] || String(new Date().getFullYear());
  const i = t.search(/Cut-off score/i); if (i < 0) return out;
  const body = t.slice(i, i + 4000);
  const re = /\|\s*(One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten)\s*\|([\s\S]*?)\|\s*(\d{2,3}|–|-)\s*(?=\|)/g;
  let m;
  while ((m = re.exec(body))) {
    if (!/\d/.test(m[3])) continue; // no cut-off yet: the meeting hasn't happened
    const seg = m[2], wd = seg.search(/(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)/);
    const meet = wd >= 0 ? seg.slice(wd) : seg;
    const dates = [...meet.matchAll(new RegExp(`(${MON}|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\\.? (\\d{1,2})`, "gi"))];
    const d = dates.length ? isoDate(`${dates[dates.length - 1][1]} ${dates[dates.length - 1][2]}, ${year}`) : null;
    if (!d) continue;
    out.push({ date: d, program: "RCIP – North Okanagan Shuswap", stream: `Intake ${m[1].toLowerCase()} – recommendation meeting`, score: Number(m[3]), scoreLabel: "cut-off score", key: `nos-${year}-${m[1].toLowerCase()}` });
  }
  return out;
}
// West Kootenay update posts: "...June 2026 intake received 281 applications ... approved 70 candidates ... lowest score assessed was 91"
function parseWestKootenay(html) {
  const t = flat(html), out = [];
  const re = /(\w+ 20\d\d) intake received (\d+) applications[\s\S]{0,500}?approved (\d+) candidates[\s\S]{0,300}?lowest score assessed was (\d+)/gi;
  let m;
  while ((m = re.exec(t))) {
    const pre = t.slice(Math.max(0, m.index - 300), m.index);
    const ds = [...pre.matchAll(new RegExp(`(${MON}) \\d{1,2}, 20\\d\\d`, "g"))];
    const date = ds.length ? isoDate(ds[ds.length - 1][0]) : null;
    if (!date) continue;
    out.push({ date, program: "RCIP – West Kootenay", stream: `${m[1]} intake (${m[2]} applications)`, invites: invites(m[3]), score: Number(m[4]), scoreLabel: "lowest score", key: `wk-${m[1].toLowerCase().replace(/\s+/g, "-")}` });
  }
  return out;
}
// Saskatchewan: find the "Selection Results" PDF on the EOI page, then turn it into text with pdftotext -layout.
async function loadSaskatchewanPdf(url) {
  const html = await fetchPage(url);
  const m = html.match(/href="(https:\/\/publications\.saskatchewan\.ca[^"]*?\/download)"[^>]*>[^<]*Selection Results/i);
  if (!m) throw new Error("Couldn't find the EOI Selection Results PDF link on the page");
  if (!IO.pdfText) throw new Error("The Saskatchewan results are a PDF; the GitHub reader (8 am, 2 pm, 8 pm) reads it.");
  return IO.pdfText(m[1]);
}
// Rows look like (a date and a category can wrap onto the next line):
//   "  September      Occupations          88             32         Invited Candidates had ..."
//   "   12, 2024      In-Demand                                      Credential Assessments ..."
function parseSaskatchewan(text) {
  const lines = text.split(/\r?\n/), out = [];
  const ROW = /^\s*(\S.*?)\s{2,}(\S.*?)\s{2,}(\d{1,3})\s{2,}([\d,]{1,6})(?:\s{2,}|\s*$)/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(ROW);
    if (!m || /[a-z]/i.test(m[3] + m[4])) continue;
    let dateTxt = m[1], cat = m[2];
    const next = (lines[i + 1] || "").match(/^\s*(\S.*?)(?:\s{2,}(\S.*?))?(?:\s{2,}|\s*$)/);
    if (!isoDate(dateTxt) && next) {
      dateTxt += " " + next[1];
      if (next[2] && !/\d/.test(next[2]) && next[2].length < 30) cat += " " + next[2];
    } else if (next && next[1] && !/\d/.test(next[1]) && next[1].length < 30 && !/^(Invited|Not all|Credential|educated)/i.test(next[1])) cat += " " + next[1];
    const date = isoDate(dateTxt);
    if (!date) continue;
    out.push({ date, stream: "International Skilled Worker – " + cat.replace(/\s+/g, " ").replace(/- /g, "-"), invites: invites(m[4]), score: score(m[3]), scoreLabel: "EOI points" });
  }
  return out;
}
function parseManitoba(html) {
  html = stripScripts(html);
  const out = [];
  for (const a of html.split(/<article\b/i).slice(1)) {
    const num = (a.match(/Expression of Interest Draw #(\d+)/i) || [])[1];
    const link = (a.match(/href="(https:\/\/immigratemanitoba\.com\/\d{4}\/\d\d\/[^"]+)"/) || [])[1];
    const date = isoDate(clean((a.match(/class="published"[^>]*>([\s\S]*?)<\/span>/i) || [])[1] || ""));
    if (!num || !date) continue;
    // Walk the blocks in order: <h4> pathway, a bold-only paragraph = sub-selection, then counts and scores.
    let path = "", sub = "", cur = null;
    const blocks = [...a.matchAll(/<(h[2-5]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
    for (const [, tag, inner] of blocks) {
      const text = clean(inner);
      if (!text) continue;
      if (/^h[3-5]$/i.test(tag)) { path = text; sub = ""; continue; }
      if (/^p$/i.test(tag) && /^\s*<strong>[\s\S]*<\/strong>\s*$/i.test(inner) && text.length < 90) { sub = text; continue; }
      let m = text.match(/Letters of Advice to Apply issued:?\s*([\d,]+)/i);
      if (m) { cur = { date, stream: [path, sub].filter(Boolean).join(" – ") || "EOI draw", invites: invites(m[1]), score: null, note: "Draw #" + num, link, key: `mb-${num}-${out.length}` }; out.push(cur); continue; }
      m = text.match(/Ranking score of lowest-ranked candidate invited:?\s*(\d+)/i);
      if (m && cur && cur.score == null) cur.score = Number(m[1]);
    }
  }
  return out;
}

function parseQuebec(html) {
  const text = clean(stripScripts(html).replace(/<\/(p|li|h\d|div)>/gi, "\n"));
  const out = [];
  const streamAt = [...text.matchAll(/Stream (\d): ([^.]+?)(?= Invitations for| Stream \d:|$)/g)].map((m) => ({ i: m.index, name: `Stream ${m[1]}: ${m[2].trim()}` }));
  const re = /Invitations for ([A-Za-z]+ \d{1,2}, 20\d\d)([\s\S]*?)(?=Invitations for [A-Za-z]+ \d{1,2}, 20\d\d|Stream \d: |$)/g;
  let m;
  while ((m = re.exec(text))) {
    const block = m[2];
    const n = (block.match(/invited ([\d,\s]+?) (?:people|persons|individuals)/i) || [])[1];
    const scores = [...block.matchAll(/score[^.]{0,40}? of (\d{3,4}) points/gi)].map((x) => Number(x[1]));
    const st = streamAt.filter((s) => s.i < m.index).pop();
    out.push({ date: isoDate(m[1]), stream: st ? st.name : "PSTQ invitations", invites: invites(n), score: scores.length ? Math.min(...scores) : null, scoreLabel: scores.length > 1 ? "lowest of several exercises" : "" });
  }
  return out;
}

// ---------- run ----------
const sha = (s) => sha1(s).slice(0, 12);
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const SOURCE_IDS = SOURCES.map((s) => s.id);
// Sources Cloudflare can read itself (no real browser, no PDF reader there). The rest come from the GitHub reader.
export const AUTO_SOURCE_IDS = SOURCES.filter((s) => !s.manual && !s.browser && !s.pdf).map((s) => s.id);
export const GITHUB_SOURCE_IDS = SOURCES.filter((s) => s.browser || s.pdf).map((s) => s.id);

// old: the previous result ({ draws, sources, ... }). only: source ids to re-read (others keep their last result).
// Returns { out, added, changed, sources }.
export async function runDraws(old, { only = [], log = () => {} } = {}) {
  old = old && Array.isArray(old.draws) ? old : { draws: [], sources: [] };
  const ONLY = only.map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  const byId = new Map(old.draws.map((x) => [x.id, x]));
  const now = new Date().toISOString();
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const sources = [];
  let added = 0, changed = 0;
  for (const s of SOURCES) {
    const url = typeof s.url === "function" ? s.url() : s.url;
    const prev = (old.sources || []).find((x) => x.id === s.id) || {};
    if (ONLY.length && !ONLY.includes(s.id) && prev.id) { sources.push(prev); continue; }
    // A GitHub-only source where this reader can't open it (Cloudflare): keep its last result untouched.
    if (((s.browser && !IO.browserPage) || (s.pdf && !IO.pdfText)) && prev.id) { sources.push(prev); continue; }
    const st = { id: s.id, jur: s.jur, program: s.program, name: s.name, url: s.page || url, checked: now, ok: false, found: 0, manual: !!s.manual, watch: !!s.watch,
      ...(s.prov ? { prov: s.prov, pilot: s.pilot } : {}), ...(s.status ? { status: s.status, statusChecked: s.checkedStatus } : {}),
      ...(s.browser || s.pdf ? { reader: "github" } : {}) };
    const addRow = (r) => { // one draw from a parser or a seed
      let key = r.key || `${s.id}-${r.date}-${sha(norm((r.program || "") + r.stream))}`;
      const draw = { id: key, jur: s.jur, program: r.program || s.program, date: r.date, stream: String(r.stream).slice(0, 160), invites: r.invites || null,
        score: r.score ?? null, scoreLabel: r.scoreLabel || "", note: r.note || "", source: r.link || s.page || url, ...(s.prov ? { prov: s.prov } : {}) };
      const was = byId.get(key);
      if (!was) { byId.set(key, { ...draw, first: now }); added++; }
      else if (JSON.stringify({ ...was, first: 0 }) !== JSON.stringify({ ...draw, first: 0 })) { byId.set(key, { ...draw, first: was.first || now }); changed++; }
    };
    for (const r of s.seed || []) if (r.date >= cutoff) addRow(r); // official rounds entered here, with their source
    if (s.manual) {
      st.ok = true; st.note = "This site blocks automated readers. Add its draws by hand in the admin dashboard.";
      st.found = (s.seed || []).length; sources.push(st); log(`man  ${s.id}`); continue;
    }
    try {
      const body = s.load ? await s.load(url) : s.browser && IO.browserPage ? await IO.browserPage(url) : await fetchPage(url);
      if (s.watch) {
        const h = sha(clean(stripScripts(body)).replace(/\d{1,2}:\d\d|©.*$/g, ""));
        st.hash = h; st.changed = prev.hash && prev.hash !== h ? now : prev.changed || null;
        st.ok = true;
      } else {
        const seen = {}, same = new Set();
        const rows = s.parse(body).filter((r) => r.date && r.stream && (r.invites || r.score != null))
          .map((r) => ({ ...r, stream: clean(r.stream) }))
          .filter((r) => { const k = [r.date, norm(r.stream), r.invites, r.score].join("|"); if (same.has(k)) return false; same.add(k); return true; }); // a page listing the same round twice
        const seenKey = {};
        for (const r of rows) {
          if (r.date < cutoff) continue;
          let key = r.key || `${s.id}-${r.date}-${sha(norm(r.stream))}`;
          seenKey[key] = (seenKey[key] || 0) + 1; if (seenKey[key] > 1) key += "-" + seenKey[key];
          addRow({ ...r, key });
        }
        st.ok = rows.length > 0; st.found = rows.length;
        if (rows.length) st.latest = rows.map((r) => r.date).sort().pop();
        if (rows.length && st.latest < cutoff) st.note = `Latest selection on the official page is ${st.latest}, older than the 2 years shown on the site.`;
        if (!rows.length) st.error = "Page loaded but no draws were recognised. The page layout may have changed.";
      }
    } catch (e) {
      // Node's fetch says only "fetch failed"; the real reason (timeout, connection reset, DNS…) is in e.cause
      const why = e.cause && (e.cause.code || e.cause.message);
      st.error = (String(e.message || e) + (why && !String(e.message).includes(why) ? ` (${why})` : "")).slice(0, 200);
      // Problems on the government site's side (bot checks, the site being down) aren't reader errors: the last draws
      // stay on the site and the reader tries again next run. The admin shows these as "waiting", not in red.
      if (/HTTP 40[13]|HTTP 429|Redirected away|perfdrive|captcha|just a moment/i.test(st.error)) { st.waiting = "blocked"; st.error = "The site showed a bot check to our reader this time."; }
      else if (/HTTP 5\d\d|timeout|aborted|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed/i.test(st.error)) { st.waiting = "down"; st.error = "The government site didn't respond properly (" + (st.error.match(/HTTP \d+|timeout|ETIMEDOUT|ECONNRESET/i) || ["no answer"])[0] + ")."; }
    }
    if (!st.ok) st.lastOk = prev.ok ? prev.checked : prev.lastOk || null;
    sources.push(st);
    log(`${st.ok ? "ok  " : "FAIL"} ${s.id.padEnd(16)} ${s.watch ? (st.changed ? "changed " + st.changed : "watching") : st.found + " rows"} ${st.error || ""}`);
  }
  const draws = [...byId.values()].filter((x) => x.date >= cutoff).sort((a, b) => b.date.localeCompare(a.date) || a.program.localeCompare(b.program) || a.stream.localeCompare(b.stream));
  // a partial refresh keeps the order of the full source list
  const order = new Map(SOURCE_IDS.map((id, i) => [id, i]));
  sources.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
  const out = { updated: added || changed ? now : old.updated || now, checked: ONLY.length ? old.checked || now : now,
    ...(ONLY.length ? { refreshed: now, refreshedOnly: ONLY } : {}), draws, sources };
  log(`${draws.length} draws kept · ${added} new · ${changed} updated`);
  return { out, added, changed, sources };
}
