/* The job-ad PDF: one branded page (or more) per ad, in the job board's own colours, with its photo, the ad's key facts,
   a map of the work location, every detail of the ad, and the address of the live ad.
   Used for the employer's "Download PDF" (proof of advertising) and, with the change history added, the admin and board-admin exports.

   ctx (all optional, so the PDF still builds offline or in tests):
     loadImage(slug) -> Uint8Array of the board's JPEG photo (built in from assets/boards/pdf/<slug>.jpg), or null
     geocode(city, province) -> {lat, lng} or null
     adUrl(ad) -> the live ad's address
   The map is drawn from bundled province outlines (functions/_canada_map.js), not map tiles. The pin comes from geocode(). */
import { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from "./_vendor/pdf-lib.js";
import { CANADA } from "./_canada_map.js";
import { PORTALS } from "../assets/job-check.js";
import { extras, storedExtras } from "../assets/ad-extras.js";
import { geocodePlace } from "./_geo.js";
import { BOARD_PHOTOS } from "./_board_photos.js";

const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
// Same colours as the boards' pages (assets/job-portal.css: --ink, --tint, --tone).
export const BOARD_THEME = {
  youth: { ink: "#4932a5", tint: "#eeeaff", tone: "#c0b4ff", mark: "Y" },
  newcomer: { ink: "#00675e", tint: "#def6ef", tone: "#85e6d6", mark: "N" },
  aboriginal: { ink: "#8b391a", tint: "#ffefde", tone: "#ffc098", mark: "A" },
  jobsforall: { ink: "#154c93", tint: "#e5f0ff", tone: "#a8cfff", mark: "J" },
};
const FALLBACK_THEME = { ink: "#3f7a72", tint: "#dcebe7", tone: "#a4d3cb", mark: "W" };
const PROV_NAMES = { AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador", NS: "Nova Scotia",
  NT: "Northwest Territories", NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec", SK: "Saskatchewan", YT: "Yukon" };

// Helvetica in a PDF covers Latin-1 only: straighten quotes and dashes, drop what it cannot draw.
export const latin = (s) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...")
  .replace(/•/g, "-").replace(/[^\x0a\x20-\x7e\xa0-\xff]/g, "");
const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : "");
const day = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(+d) ? String(iso).slice(0, 10) : d.toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
};
const wageText = (ad) => {
  if (ad.wage_amount == null || ad.wage_amount === "") return "";
  const n = Number(ad.wage_amount);
  const amt = Number.isFinite(n) ? "$" + n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(ad.wage_amount);
  return amt + (ad.wage_unit ? " / " + ad.wage_unit : "");
};

/* ---- Lambert conformal conic, the usual projection for maps of Canada (standard parallels 49° and 77°) ---- */
const RAD = Math.PI / 180, P1 = 49 * RAD, P2 = 77 * RAD, LAT0 = 63.390675 * RAD, LNG0 = -91.86666 * RAD;
const LN = Math.log(Math.cos(P1) / Math.cos(P2)) / Math.log(Math.tan(Math.PI / 4 + P2 / 2) / Math.tan(Math.PI / 4 + P1 / 2));
const FF = (Math.cos(P1) * Math.pow(Math.tan(Math.PI / 4 + P1 / 2), LN)) / LN;
const R0 = FF / Math.pow(Math.tan(Math.PI / 4 + LAT0 / 2), LN);
export function project(lng, lat) {
  const r = FF / Math.pow(Math.tan(Math.PI / 4 + (lat * RAD) / 2), LN), t = LN * (lng * RAD - LNG0);
  return [r * Math.sin(t), R0 - r * Math.cos(t)]; // y grows northward
}
const PROJ = {};
const projected = (code) => (PROJ[code] ||= CANADA[code].map((ring) => { const out = []; for (let i = 0; i < ring.length; i += 2) out.push(project(ring[i], ring[i + 1])); return out; }));
function bboxOf(code) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of projected(code)) for (const [x, y] of ring) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
const ALL = Object.keys(CANADA);
// Larger cities, drawn small and grey on the map so the pin has something to be near.
const TOWNS = [["Vancouver",49.28,-123.12],["Victoria",48.43,-123.37],["Kelowna",49.89,-119.5],["Kamloops",50.67,-120.33],["Prince George",53.92,-122.75],
  ["Calgary",51.05,-114.07],["Edmonton",53.55,-113.49],["Red Deer",52.27,-113.81],["Lethbridge",49.69,-112.84],["Fort McMurray",56.73,-111.38],["Grande Prairie",55.17,-118.8],
  ["Saskatoon",52.13,-106.67],["Regina",50.45,-104.62],["Winnipeg",49.9,-97.14],["Brandon",49.85,-99.95],["Thunder Bay",48.38,-89.25],["Sudbury",46.49,-80.99],
  ["Toronto",43.65,-79.38],["Ottawa",45.42,-75.7],["London",42.98,-81.25],["Windsor",42.31,-83.04],["Kingston",44.23,-76.49],["Barrie",44.39,-79.69],["Timmins",48.48,-81.33],
  ["Montreal",45.5,-73.57],["Quebec City",46.81,-71.21],["Sherbrooke",45.4,-71.89],["Saguenay",48.43,-71.07],["Fredericton",45.96,-66.64],["Moncton",46.09,-64.78],
  ["Saint John",45.27,-66.06],["Halifax",44.65,-63.57],["Sydney",46.14,-60.19],["Charlottetown",46.24,-63.13],["St. John's",47.56,-52.71],
  ["Whitehorse",60.72,-135.06],["Yellowknife",62.45,-114.37],["Iqaluit",63.75,-68.52]];

/* Draws the map into the box (x, y = bottom-left, in PDF points). Returns nothing; falls back to the province alone when there is no pin. */
function drawMap(page, box, theme, ad, point, fonts) {
  const { x, y, w, h } = box;
  const prov = String(ad.province || "").toUpperCase();
  // View: 700 km around the pin; with no pin, the whole province; with neither, all of Canada.
  let cx, cy, span;
  if (point) { [cx, cy] = project(point.lng, point.lat); span = 0.15; }
  else if (CANADA[prov]) { const [a, b, c, d] = bboxOf(prov); cx = (a + c) / 2; cy = (b + d) / 2; span = Math.max(c - a, (d - b) * w / h) * 1.15; }
  else { cx = 0; cy = 0.02; span = 0.95; }
  const k = w / span; // points per projected unit
  const toPage = (px, py) => [x + w / 2 + (px - cx) * k, y + h / 2 + (py - cy) * k];
  const pathFor = (code) => projected(code).map((ring) => "M" + ring.map(([px, py]) => { const [X, Y] = toPage(px, py); return X.toFixed(1) + " " + (-Y).toFixed(1); }).join("L") + "Z").join(" ");

  page.drawRectangle({ x, y, width: w, height: h, color: hex("#dfe7ea") }); // water and land outside Canada
  page.pushOperators(pushGraphicsState(), rectangle(x, y, w, h), clip(), endPath());
  for (const code of ALL) {
    const home = code === prov;
    page.drawSvgPath(pathFor(code), { x: 0, y: 0, color: home ? hex(theme.tint) : hex("#f7f8f6"), borderColor: home ? hex(theme.ink) : hex("#b9c4c4"), borderWidth: home ? 1.1 : 0.5 });
  }
  const pin = point ? toPage(...project(point.lng, point.lat)) : null;
  // Inset of all of Canada: in the corner that hides the fewest towns (and never the pin).
  const iw = Math.min(96, w * 0.36), ih = iw * 0.62;
  const spots = TOWNS.map(([, lat, lng]) => toPage(...project(lng, lat)));
  let ix = x + 6, iy = y + h - ih - 6, best = Infinity;
  for (const [cx2, cy2] of [[x + 6, y + h - ih - 6], [x + w - iw - 6, y + h - ih - 6], [x + 6, y + 6], [x + w - iw - 6, y + 6]]) {
    const inside = ([px, py], pad) => px > cx2 - pad && px < cx2 + iw + pad && py > cy2 - pad && py < cy2 + ih + pad;
    const cost = spots.filter((p) => inside(p, 4)).length + (pin && inside(pin, 30) ? 100 : 0);
    if (cost < best) { best = cost; ix = cx2; iy = cy2; }
  }
  const taken = [[ix - 4, iy - 4, ix + iw + 4, iy + ih + 4]];
  if (pin) taken.push([pin[0] - 12, pin[1] - 12, pin[0] + 12 + fonts.B.widthOfTextAtSize(latin(ad.city || ""), 10) + 12, pin[1] + 24]);
  const free = (b) => !taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
  for (const [name, lat, lng] of TOWNS) {
    const [tx, ty] = toPage(...project(lng, lat));
    const tw = fonts.F.widthOfTextAtSize(name, 7);
    if (tx < x + 4 || tx + tw + 6 > x + w - 2 || ty < y + 6 || ty > y + h - 8) continue;
    if (String(ad.city || "").trim().toLowerCase() === name.toLowerCase()) continue;
    const box = [tx - 3, ty - 4, tx + tw + 6, ty + 6];
    if (!free(box)) continue;
    taken.push(box);
    page.drawCircle({ x: tx, y: ty, size: 1.8, color: hex("#6b7775") });
    page.drawText(name, { x: tx + 4, y: ty - 2.4, size: 7, font: fonts.F, color: hex("#55625f") });
  }
  if (point) {
    const [px, py] = pin;
    page.drawCircle({ x: px, y: py, size: 13, color: hex(theme.ink), opacity: 0.16 });
    page.drawCircle({ x: px, y: py, size: 6.5, color: hex(theme.ink), borderColor: rgb(1, 1, 1), borderWidth: 2 });
    const label = latin(ad.city || "");
    const lw = fonts.B.widthOfTextAtSize(label, 10);
    const lx = Math.min(px + 11, x + w - lw - 10), ly = py + 8;
    page.drawRectangle({ x: lx - 4, y: ly - 3.5, width: lw + 8, height: 15, color: rgb(1, 1, 1), opacity: 0.92 });
    page.drawText(label, { x: lx, y: ly, size: 10, font: fonts.B, color: hex(theme.ink) });
  }
  page.pushOperators(popGraphicsState());

  // The inset, with the province filled.
  page.drawRectangle({ x: ix, y: iy, width: iw, height: ih, color: rgb(1, 1, 1), borderColor: hex("#b9c4c4"), borderWidth: 0.6 });
  const ik = iw / 0.82, icx = 0.01, icy = 0.035;
  for (const code of ALL) {
    const d = projected(code).map((ring) => "M" + ring.filter((_, i) => i % 3 === 0).map(([px, py]) => (ix + iw / 2 + (px - icx) * ik).toFixed(1) + " " + (-(iy + ih / 2 + (py - icy) * ik)).toFixed(1)).join("L") + "Z").join(" ");
    page.drawSvgPath(d, { x: 0, y: 0, color: code === prov ? hex(theme.ink) : hex("#dfe5e4") });
  }
  page.drawRectangle({ x, y, width: w, height: h, borderColor: hex("#b9c4c4"), borderWidth: 0.8 });
}

export async function adProofPdf(ads, { logsByJob = null, ctx = {} } = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle(ads.length === 1 ? latin(`${ads[0].title || "Job ad"} - ${ads[0].company_name || ""}`) : "Job advertisements");
  doc.setCreator("WorkerPool job network");
  const F = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts = { F, B };
  const W = 612, H = 792, M = 42, INK = hex("#17211f"), GREY = hex("#55625f");
  const photos = {}, points = new Map();
  for (const ad of ads) {
    const slug = ad.portal_slug;
    if (ctx.loadImage && !(slug in photos)) { try { const b = await ctx.loadImage(slug); photos[slug] = b ? await doc.embedJpg(b) : null; } catch { photos[slug] = null; } }
    const key = `${ad.city || ""}|${ad.province || ""}`;
    if (ctx.geocode && ad.city && !points.has(key)) { try { points.set(key, await ctx.geocode(ad.city, ad.province)); } catch { points.set(key, null); } }
  }

  let page, y, theme, board, ad, pageNo = 0;
  const wrap = (text, font, size, width) => {
    const lines = [];
    for (const para of latin(text).split("\n")) {
      let line = "";
      for (let word of para.split(/\s+/).filter(Boolean)) {
        while (font.widthOfTextAtSize(word, size) > width) {
          if (line) { lines.push(line); line = ""; }
          let n = word.length; while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > width) n--;
          lines.push(word.slice(0, n)); word = word.slice(n);
        }
        const t = line ? line + " " + word : word;
        if (font.widthOfTextAtSize(t, size) > width && line) { lines.push(line); line = word; } else line = t;
      }
      lines.push(line);
    }
    return lines;
  };
  const footer = () => {
    const url = latin(ctx.adUrl ? ctx.adUrl(ad) : "");
    page.drawRectangle({ x: 0, y: 0, width: W, height: 4, color: hex(theme.ink) });
    page.drawLine({ start: { x: M, y: 40 }, end: { x: W - M, y: 40 }, thickness: 0.6, color: hex(theme.tone) });
    page.drawText(latin(`${board.name} · ${board.host}`), { x: M, y: 26, size: 8.5, font: B, color: hex(theme.ink) });
    const right = `Ad ID ${ad.id} · Page ${pageNo}`;
    page.drawText(latin(right), { x: W - M - F.widthOfTextAtSize(latin(right), 8), y: 26, size: 8, font: F, color: GREY });
    if (url) page.drawText(url, { x: M, y: 14, size: 7.5, font: F, color: GREY });
  };
  const newPage = (first) => {
    page = doc.addPage([W, H]); pageNo++;
    if (first) return;
    // Continuation pages: a slim band in the board's colour.
    page.drawRectangle({ x: 0, y: H - 30, width: W, height: 30, color: hex(theme.ink) });
    page.drawText(latin(board.name), { x: M, y: H - 20, size: 11, font: B, color: rgb(1, 1, 1) });
    const t = latin(`${ad.title || ""} - continued`);
    page.drawText(t, { x: W - M - F.widthOfTextAtSize(t, 9), y: H - 19, size: 9, font: F, color: hex(theme.tint) });
    y = H - 56;
    footer();
  };
  const need = (h) => { if (y - h < 54) newPage(false); };
  const write = (text, { font = F, size = 10, color = INK, x = M, width = W - 2 * M, lead = 1.38 } = {}) => {
    for (const l of wrap(text, font, size, width)) { need(size * lead); page.drawText(l, { x, y: y - size, size, font, color }); y -= size * lead; }
  };
  const heading = (text) => {
    need(40); y -= 10;
    page.drawRectangle({ x: M, y: y - 14, width: 4, height: 14, color: hex(theme.ink) });
    page.drawText(latin(text), { x: M + 11, y: y - 12, size: 12.5, font: B, color: hex(theme.ink) });
    y -= 22;
  };
  const listOrText = (text) => {
    const lines = latin(text).split("\n").map((s) => s.trim()).filter(Boolean);
    if (lines.length < 2) { write(lines[0] || ""); return; }
    for (const l of lines) {
      const ls = wrap(l, F, 10, W - 2 * M - 14);
      need(10 * 1.38);
      page.drawCircle({ x: M + 4, y: y - 6.5, size: 1.9, color: hex(theme.ink) });
      ls.forEach((t, i) => { if (i) need(10 * 1.38); page.drawText(t, { x: M + 14, y: y - 10, size: 10, font: F, color: INK }); y -= 10 * 1.38; });
      y -= 1.5;
    }
  };

  for (ad of ads) {
    board = PORTALS[ad.portal_slug] || { name: "WorkerPool", host: "workerpool.ca", audience: "" };
    theme = BOARD_THEME[ad.portal_slug] || FALLBACK_THEME;
    pageNo = 0;
    newPage(true);

    /* Header band: board name, address and audience on the board colour, the board's photo on the right. */
    const bandH = 150, photoW = 225;
    page.drawRectangle({ x: 0, y: H - bandH, width: W, height: bandH, color: hex(theme.ink) });
    const photo = photos[ad.portal_slug];
    if (photo) {
      page.drawImage(photo, { x: W - photoW, y: H - bandH, width: photoW, height: bandH });
      page.drawRectangle({ x: W - photoW, y: H - bandH, width: 5, height: bandH, color: hex(theme.tone) });
    }
    const textW = W - (photo ? photoW : 0) - M - 24;
    page.drawCircle({ x: M + 19, y: H - 52, size: 19, color: hex(theme.tone) });
    const mw = B.widthOfTextAtSize(theme.mark, 19);
    page.drawText(theme.mark, { x: M + 19 - mw / 2, y: H - 58.5, size: 19, font: B, color: hex(theme.ink) });
    let nameSize = 27; while (nameSize > 18 && B.widthOfTextAtSize(latin(board.name), nameSize) > textW - 50) nameSize--;
    page.drawText(latin(board.name), { x: M + 50, y: H - 61, size: nameSize, font: B, color: rgb(1, 1, 1) });
    page.drawText(latin(board.host), { x: M + 50, y: H - 80, size: 12, font: B, color: hex(theme.tone) });
    let ay = H - 106;
    for (const l of wrap(board.audience ? "A job board for " + board.audience.replace(/^(Newcomers|Job seekers|Everyone|All)\b/, (m) => m.toLowerCase()) : "", F, 9.5, textW).slice(0, 2)) {
      page.drawText(l, { x: M, y: ay, size: 9.5, font: F, color: hex(theme.tint) }); ay -= 13;
    }
    page.drawText("JOB ADVERTISEMENT", { x: M, y: H - bandH + 14, size: 8.5, font: B, color: hex(theme.tone) });
    footer();
    y = H - bandH - 26;

    /* Title, company, place */
    for (const l of wrap(ad.title || "Untitled job", B, 23, W - 2 * M)) { page.drawText(l, { x: M, y: y - 23, size: 23, font: B, color: hex(theme.ink) }); y -= 27; }
    y -= 2;
    write(ad.company_name || "", { font: B, size: 13 });
    const place = [ad.city, PROV_NAMES[String(ad.province || "").toUpperCase()] || ad.province].filter(Boolean).join(", ");
    if (place) write(place, { size: 11, color: GREY });
    y -= 12;

    /* Key facts (left) and the map (right) */
    const ex = storedExtras(ad);
    const facts = [
      ["Wage", wageText(ad)],
      ["Hours per week", ad.hours_week ? String(ad.hours_week) : ""],
      ["Employment", [cap(ad.employment_type), cap(ad.permanence)].filter(Boolean).join(", ")],
      ["Vacancies", ex.vacancies || ""],
      ["Start date", ex.start_date || ""],
      ["Workplace", ex.workplace || ""],
      ["Language of work", ad.language || ""],
      ["NOC 2021", ad.noc ? ad.noc + (ad.teer !== null && ad.teer !== "" && ad.teer !== undefined ? " · TEER " + ad.teer : "") : ""],
      ["Posted", day(ad.published_at)],
      ["Advertised until", day(ad.ended_at || ad.expires_at)],
    ].filter(([, v]) => v);
    const mapW = 236, mapH = 176, colGap = 16, factsW = W - 2 * M - mapW - colGap;
    const cellW = (factsW - 10) / 2, cellH = 37;
    const rows = Math.ceil(facts.length / 2);
    const top = y;
    const factsH = Math.max(mapH, rows * cellH + 12);
    page.drawRectangle({ x: M, y: top - factsH, width: factsW, height: factsH, color: hex(theme.tint) });
    facts.forEach(([k, v], i) => {
      const cx = M + 10 + (i % 2) * cellW, cy = top - 10 - Math.floor(i / 2) * cellH;
      page.drawText(latin(k).toUpperCase(), { x: cx, y: cy - 8, size: 7.2, font: B, color: GREY });
      let s = latin(v), size = 11; while (size > 8 && B.widthOfTextAtSize(s, size) > cellW - 10) size -= 0.5;
      if (B.widthOfTextAtSize(s, size) > cellW - 10) { while (B.widthOfTextAtSize(s + "...", size) > cellW - 10 && s.length > 3) s = s.slice(0, -1); s += "..."; }
      page.drawText(s, { x: cx, y: cy - 23, size, font: B, color: INK });
    });
    const point = points.get(`${ad.city || ""}|${ad.province || ""}`) || null;
    drawMap(page, { x: W - M - mapW, y: top - mapH, w: mapW, h: mapH }, theme, ad, point, fonts);
    const cap1 = latin(place ? "Work location: " + place : "Work location");
    page.drawText(cap1, { x: W - M - mapW, y: top - mapH - 11, size: 8, font: B, color: GREY });
    if (point) {
      const attr = "Location: (c) OpenStreetMap contributors";
      page.drawText(attr, { x: W - M - F.widthOfTextAtSize(attr, 6.5), y: top - mapH - 20, size: 6.5, font: F, color: GREY });
    }
    y = top - Math.max(factsH, mapH) - 26;

    /* The ad's full text */
    if (ad.duties) { heading("Duties"); listOrText(ad.duties); }
    if (ad.education || ad.experience) {
      heading("Requirements");
      if (ad.education) { write("Education", { font: B, size: 9.5, color: GREY }); write(ad.education); y -= 4; }
      if (ad.experience) { write("Experience", { font: B, size: 9.5, color: GREY }); write(ad.experience); y -= 4; }
      if (ex.licences) { write("Licences and certifications", { font: B, size: 9.5, color: GREY }); write(ex.licences); y -= 4; }
    }
    if (ad.benefits && !/^(n\/?a|none|no)$/i.test(String(ad.benefits).trim())) { heading("Benefits"); listOrText(ad.benefits); }
    const more = extras.filter(([key]) => !["vacancies", "start_date", "workplace", "licences", "logo"].includes(key) && ex[key]);
    if (more.length || ad.locations) {
      heading("More about this job");
      for (const [key, label] of more) { write(label, { font: B, size: 9.5, color: GREY }); write(ex[key]); y -= 4; }
      if (ad.locations) { write("Other work locations", { font: B, size: 9.5, color: GREY }); write(ad.locations); y -= 4; }
    }
    heading("How to apply");
    if (ad.apply_method) write(ad.apply_method);
    const contact = [ad.contact_name, ad.contact_email, ad.contact_phone].filter(Boolean).join(" · ");
    if (contact) write(contact, { font: B });
    if (ad.business_address) { y -= 4; write("Business address", { font: B, size: 9.5, color: GREY }); write(ad.business_address); }
    if (ctx.adUrl) { y -= 4; write("This ad online", { font: B, size: 9.5, color: GREY }); write(ctx.adUrl(ad), { color: hex(theme.ink) }); }
    if (ad.status && ad.status !== "active") { y -= 6; write(`Status: ${cap(ad.status)}${ad.ended_at ? " (ended " + day(ad.ended_at) + ")" : ""}`, { font: B, color: hex("#9a3412") }); }

    /* Admin exports: who changed what */
    if (logsByJob) {
      heading("Change history");
      write(`Poster: ${ad.employer_email || "-"}`, { size: 9, color: GREY });
      const log = logsByJob.get(ad.id) || [];
      if (!log.length) write("No recorded changes. Changes are recorded from December 12, 2026.", { size: 9, color: GREY });
      for (const e of log.slice().reverse()) {
        write(`${e.at.replace("T", " ").slice(0, 19)} UTC · ${e.action} · by ${e.actor || e.actor_kind}`, { font: B, size: 9 });
        for (const c of e.changes) write(`${c.label}: "${String(c.from).slice(0, 300)}" -> "${String(c.to).slice(0, 300)}"`, { size: 8.5, x: M + 10, width: W - 2 * M - 10 });
        y -= 3;
      }
    }
  }
  if (!ads.length) { page = doc.addPage([W, H]); page.drawText("No ads match.", { x: M, y: H - M - 12, size: 12, font: F }); }
  return doc.save();
}

/* ctx for a Worker request: the board photos from the site's own files, the map pin from functions/_geo.js, the live ad's address.
   At most 3 places not yet looked up are looked up per PDF, a second apart (Nominatim's limit); the rest get theirs on a later download. */
export function pdfContext(env, request, { geocodeImpl } = {}) {
  let fresh = 0, last = 0;
  return {
    // Built into the code (functions/_board_photos.js), so the photo is always there.
    async loadImage(slug) {
      if (!BOARD_THEME[slug] || !BOARD_PHOTOS[slug]) return null;
      return Uint8Array.from(atob(BOARD_PHOTOS[slug]), (c) => c.charCodeAt(0));
    },
    async geocode(city, province) {
      const lookup = geocodeImpl || geocodePlace;
      return lookup(env, city, province, {
        fetchImpl: async (u, o) => {
          if (++fresh > 3) throw new Error("later");
          const wait = last + 1100 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          last = Date.now();
          return fetch(u, o);
        },
      });
    },
    adUrl: (ad) => (PORTALS[ad.portal_slug] ? `https://${PORTALS[ad.portal_slug].host}/jobs/${ad.id}` : ""),
  };
}
