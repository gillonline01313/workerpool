/* Payment receipt for a job-network order (one job ad, or a yearly plan), for the poster to download from their account
   and pass to the employer, for example to be reimbursed. One page, in the board's colours when the order was for one board.
   The seller's name, address, email, phone and GST/HST number come from the invoicing settings (Admin → Invoices → Settings,
   table inv_settings, profile "data"), so they stay in one place. */
import { PDFDocument, StandardFonts, rgb } from "./_vendor/pdf-lib.js";
import { PORTALS, lengthLabel } from "../assets/job-check.js";
import { BOARD_THEME, latin } from "./_ad_pdf.js";

const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const NETWORK = { ink: "#2c5a54", tint: "#dcebe7", tone: "#a4d3cb", mark: "W" };
const cad = (c) => (c < 0 ? "-" : "") + "$" + (Math.abs(Number(c) || 0) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "America/Edmonton" }) : "");
const PROV = { AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador", NS: "Nova Scotia",
  NT: "Northwest Territories", NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec", SK: "Saskatchewan", YT: "Yukon" };

export const receiptNumber = (order) => "JN-" + String(order.id || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase();

export async function sellerInfo(env) {
  let s = {};
  try { const r = await env.DB.prepare(`SELECT v FROM inv_settings WHERE k = 'main'`).first(); s = r ? JSON.parse(r.v) : {}; } catch { /* no invoicing set up */ }
  const prof = (s.profiles && (s.profiles.data || s.profiles[s.default_profile])) || {};
  return {
    name: prof.name || "WorkerPool", email: s.business_email || "info@workerpool.ca", phone: s.business_phone || "",
    address: s.business_address || "", gst: s.gst_number || "", site: "workerpool.ca",
  };
}

/* order: a jn_orders row. employer: {name, email}. ads: the order's jn_jobs rows (one per board), none for a plan.
   sub: the plan's jn_subs row, if any (for its end date). seller: sellerInfo(). */
export async function receiptPdf({ order, employer, ads = [], sub = null, seller }) {
  const doc = await PDFDocument.create();
  const F = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 48, INK = hex("#17211f"), GREY = hex("#55625f"), LINE = hex("#d5dedb");
  const portals = (() => { try { return JSON.parse(order.portals || "[]"); } catch { return []; } })().filter((s) => PORTALS[s]);
  const one = portals.length === 1 ? portals[0] : null;
  const theme = (one && BOARD_THEME[one]) || NETWORK;
  const brand = one ? PORTALS[one].name : "WorkerPool Job Network";
  const brandHost = one ? PORTALS[one].host : "workerpool.ca/job-network";
  const no = receiptNumber(order);
  doc.setTitle(`Receipt ${no} - ${brand}`);
  doc.setCreator("WorkerPool job network");
  const page = doc.addPage([W, H]);
  const text = (t, x, y, size, font = F, color = INK) => page.drawText(latin(t), { x, y, size, font, color });
  const right = (t, xr, y, size, font = F, color = INK) => text(t, xr - font.widthOfTextAtSize(latin(t), size), y, size, font, color);
  const wrap = (t, font, size, width) => {
    const out = []; let line = "";
    for (const w of latin(t).split(/\s+/).filter(Boolean)) { const n = line ? line + " " + w : w; if (font.widthOfTextAtSize(n, size) > width && line) { out.push(line); line = w; } else line = n; }
    if (line) out.push(line);
    return out;
  };

  /* Band */
  page.drawRectangle({ x: 0, y: H - 112, width: W, height: 112, color: hex(theme.ink) });
  page.drawCircle({ x: M + 18, y: H - 50, size: 18, color: hex(theme.tone) });
  text(theme.mark, M + 18 - B.widthOfTextAtSize(theme.mark, 18) / 2, H - 56, 18, B, hex(theme.ink));
  text(brand, M + 46, H - 57, 22, B, rgb(1, 1, 1));
  text(brandHost, M + 46, H - 75, 11, B, hex(theme.tone));
  right("RECEIPT", W - M, H - 55, 24, B, rgb(1, 1, 1));
  right(no, W - M, H - 74, 11, B, hex(theme.tone));
  // PAID mark
  const paidLabel = Number(order.amount_cents) === 0 ? "PAID IN FULL BY PROMOTION" : "PAID";
  const pw = B.widthOfTextAtSize(paidLabel, 10) + 20;
  page.drawRectangle({ x: W - M - pw, y: H - 103, width: pw, height: 18, color: hex("#1f7a4a") });
  text(paidLabel, W - M - pw + 10, H - 97.5, 10, B, rgb(1, 1, 1));

  /* From / To / details */
  let y = H - 146;
  const col = (title, lines, x, w) => {
    let yy = y;
    text(title.toUpperCase(), x, yy, 7.5, B, GREY); yy -= 15;
    lines.filter(Boolean).forEach((l, i) => { for (const p of wrap(l, i ? F : B, i ? 9.5 : 10.5, w)) { text(p, x, yy, i ? 9.5 : 10.5, i ? F : B); yy -= 13.5; } });
    return yy;
  };
  const colW = (W - 2 * M - 40) / 3;
  const y1 = col("From", [seller.name, seller.address, seller.email, seller.phone, seller.gst ? "GST/HST No. " + seller.gst : ""], M, colW);
  const companies = [...new Set(ads.map((a) => a.company_name).filter(Boolean))];
  const y2 = col("Paid by", [employer.name || employer.email, employer.email, companies.length ? "For: " + companies.join(", ") : ""], M + colW + 20, colW);
  const method = Number(order.amount_cents) === 0 ? `Promotional code ${order.promo_code || ""}`.trim() : order.stripe_session ? "Card, through Stripe" : "Online payment";
  const y3 = col("Receipt details", [`Receipt ${no}`, `Date paid: ${day(order.paid_at || order.created)}`, `Payment: ${method}`], M + 2 * (colW + 20), colW);
  y = Math.min(y1, y2, y3) - 22;

  /* Line items */
  page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 22, color: hex(theme.tint) });
  text("DESCRIPTION", M + 10, y + 1, 8, B, hex(theme.ink));
  right("AMOUNT (CAD)", W - M - 10, y + 1, 8, B, hex(theme.ink));
  y -= 26;
  const ad = ads[0];
  const boards = portals.map((s) => PORTALS[s].name);
  let lines;
  if (order.kind === "sub") {
    const scope = boards.length > 1 ? "all 4 boards" : boards[0] || "one board";
    lines = [`Yearly job ad plan: unlimited job ads on ${scope}`,
      `${day(order.paid_at || order.created)} to ${day(sub?.period_end || new Date(Date.parse(order.paid_at || order.created) + 365 * 864e5).toISOString())}`,
      boards.length > 1 ? "Boards: " + boards.join(", ") : ""];
  } else {
    const place = ad ? [ad.city, PROV[String(ad.province || "").toUpperCase()] || ad.province].filter(Boolean).join(", ") : "";
    const pub = ads.map((a) => a.published_at).filter(Boolean).sort()[0];
    const exp = ads.map((a) => a.expires_at).filter(Boolean).sort().slice(-1)[0];
    lines = [ad ? `Job ad: ${ad.title || "Untitled"}${ad.company_name ? " - " + ad.company_name : ""}` : "Job ad",
      place ? "Work location: " + place : "",
      `Posted on ${boards.length === 1 ? boards[0] : boards.length + " boards: " + boards.join(", ")}`,
      ad?.duration_days ? `Runs ${lengthLabel(ad.duration_days)}${pub ? `: ${day(pub)} to ${day(exp)}` : ""}` : "",
      ad?.noc ? `NOC ${ad.noc}${ad.stream ? " · " + (ad.stream === "high" ? "high-wage" : "low-wage") + " LMIA stream" : ""}` : ""];
  }
  const list = order.list_cents != null ? Number(order.list_cents) : Number(order.amount_cents);
  lines.filter(Boolean).forEach((l, i) => {
    for (const p of wrap(l, i ? F : B, i ? 9.5 : 11, W - 2 * M - 120)) { text(p, M + 10, y, i ? 9.5 : 11, i ? F : B, i ? GREY : INK); y -= i ? 13 : 15; }
    if (i === 0) right(cad(list), W - M - 10, y + 15, 11, B);
  });
  y -= 8;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.7, color: LINE });
  y -= 20;

  /* Totals */
  const tx = W - M - 230;
  const row = (label, amount, bold = false, color = INK) => { text(label, tx, y, bold ? 11.5 : 10, bold ? B : F, color); right(amount, W - M - 10, y, bold ? 11.5 : 10, bold ? B : F, color); y -= bold ? 20 : 17; };
  row("Price", cad(list));
  const discount = Number(order.discount_cents) || (list - Number(order.amount_cents));
  if (discount > 0) row(`Discount${order.promo_code ? " (code " + order.promo_code + ")" : ""}`, cad(-discount), false, hex("#1f7a4a"));
  const tax = order.tax_cents != null ? Number(order.tax_cents) : 0;
  row("Subtotal", cad(Number(order.amount_cents)));
  row(tax > 0 ? "GST/HST" : "GST/HST (not charged)", cad(tax));
  page.drawLine({ start: { x: tx, y: y + 10 }, end: { x: W - M, y: y + 10 }, thickness: 0.7, color: LINE });
  y -= 4;
  const total = order.total_cents != null ? Number(order.total_cents) : Number(order.amount_cents) + tax;
  page.drawRectangle({ x: tx - 8, y: y - 8, width: W - M - tx + 8, height: 28, color: hex(theme.tint) });
  row("Total paid (CAD)", cad(total), true, hex(theme.ink));
  y -= 16;

  /* Where the ad is */
  if (order.kind !== "sub" && ads.length) {
    text("THE AD ONLINE", M, y, 7.5, B, GREY); y -= 15;
    for (const a of ads.slice(0, 6)) {
      if (!PORTALS[a.portal_slug]) continue;
      text(`${PORTALS[a.portal_slug].name}:`, M, y, 9, B);
      text(`https://${PORTALS[a.portal_slug].host}/jobs/${a.id}`, M + 118, y, 9, F, hex(theme.ink));
      y -= 13;
    }
    y -= 8;
  }
  for (const p of wrap("This receipt confirms the payment above for job advertising on the WorkerPool job network. Keep it for your records or give it to the employer for reimbursement. Questions: " + seller.email + ".", F, 9, W - 2 * M)) { text(p, M, y, 9, F, GREY); y -= 12.5; }

  /* Footer */
  page.drawRectangle({ x: 0, y: 0, width: W, height: 4, color: hex(theme.ink) });
  page.drawLine({ start: { x: M, y: 40 }, end: { x: W - M, y: 40 }, thickness: 0.6, color: hex(theme.tone) });
  text(`${seller.name} · ${seller.site}`, M, 26, 8.5, B, hex(theme.ink));
  right(`Receipt ${no}`, W - M, 26, 8, F, GREY);
  return doc.save();
}
