// NOC Scanner payments (Stripe Checkout, one payment per scanned NOC).
//   GET  /api/noc-pay/price                 → { cents, label, free }
//   POST /api/noc-pay/checkout              → { noc, geo?, vid? }: Stripe Checkout link at the admin's price
//   GET  /api/noc-pay/claim?session_id=     → after payment: confirms with Stripe, returns the scan token for that NOC
//                                             plus upgrade: { code, label, was } — the NOC payment counts toward the
//                                             Profile Scanner for 30 days (a one-use personal offer, made once per payment)
//   GET  /api/noc-pay/check                 → (headers x-noc-pass or x-admin-key, ?noc=) is this scan unlocked?
import { json, readJson } from "../../_lib.js";
import { stripe, nocPriceCents, money, MIN_CHARGE, priceCents, createOffer, findOffer } from "../../_scanpass.js";
import { nocToken, nocAccess, nocIdFor, NOC_HOURS } from "../../_nocpass.js";
import { logPay } from "../../_payattempts.js";
const vidOf = (b) => (b && typeof b.vid === "string" && /^[a-z0-9]{6,24}$/.test(b.vid) ? b.vid : null);
const okNoc = (n) => /^\d{5}$/.test(String(n || ""));

export async function onRequest({ request, env, params }) {
  const action = (params.path || [])[0] || "";
  const origin = env.SITE_URL || new URL(request.url).origin;
  const u = new URL(request.url);
  if (!env.DB) return json({ ok: false, error: "The database isn't connected." }, 503);
  try {
    if (action === "price" && request.method === "GET") { const c = await nocPriceCents(env); return json({ ok: true, cents: c, label: c ? money(c) : "Free", free: c === 0, hours: NOC_HOURS }); }
    if (action === "check" && request.method === "GET") { const n = u.searchParams.get("noc"); return json({ ok: true, unlocked: okNoc(n) && (await nocAccess(env, request, n)) }); }
    if (action === "checkout" && request.method === "POST") {
      const b = await readJson(request, 2000);
      const noc = String((b && b.noc) || ""), geo = String((b && b.geo) || "").slice(0, 60);
      if (!okNoc(noc)) return json({ ok: false, error: "Pick a 5-digit NOC first." }, 400);
      const cents = await nocPriceCents(env);
      if (cents === 0) return json({ ok: true, free: true });
      if (!env.STRIPE_SECRET_KEY) return json({ ok: false, error: "Payments aren't switched on yet. Please check back soon." }, 503);
      const back = `${origin}/tools/noc-scanner/?noc=${noc}${geo ? "&geo=" + encodeURIComponent(geo) : ""}`;
      const s = await stripe(env, "POST", "checkout/sessions", {
        mode: "payment",
        line_items: { 0: { quantity: 1, price_data: { currency: "cad", unit_amount: Math.max(cents, MIN_CHARGE),
          product_data: { name: `NOC Scanner – NOC ${noc}${geo ? " · " + geo : ""}`, description: `Every program for NOC ${noc}, the latest cut-offs, live Job Bank outlook and recent news · ${NOC_HOURS} hours of rescans for this NOC` } } } },
        success_url: back + "&paid={CHECKOUT_SESSION_ID}",
        cancel_url: back + "&cancelled=1",
        allow_promotion_codes: "true",
        metadata: { product: "noc-scanner", noc, geo, ...(vidOf(b) ? { vid: vidOf(b) } : {}) },
        payment_intent_data: { description: `WorkerPool NOC Scanner – NOC ${noc}`, metadata: { product: "noc-scanner", noc } },
        custom_text: { submit: { message: `One-time payment for NOC ${noc}. Scan it again with any place for ${NOC_HOURS} hours at no extra cost.` } },
        ...(env.STRIPE_TAX === "on" ? { automatic_tax: { enabled: "true" } } : {}),
      });
      await logPay(env, request, { vid: vidOf(b), product: "noc-scanner", step: "checkout", sid: s.id, amount: cents, detail: "NOC " + noc + (geo ? " · " + geo : "") });
      return json({ ok: true, url: s.url });
    }
    if (action === "claim" && request.method === "GET") {
      const sid = u.searchParams.get("session_id") || "";
      if (!/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(sid)) return json({ ok: false, error: "That payment link isn't valid." }, 400);
      if (!env.STRIPE_SECRET_KEY) return json({ ok: false, error: "Payments aren't switched on yet." }, 503);
      const s = await stripe(env, "GET", "checkout/sessions/" + encodeURIComponent(sid));
      const paid = s && s.metadata && s.metadata.product === "noc-scanner" && (s.payment_status === "paid" || s.payment_status === "no_payment_required");
      if (!paid) return json({ ok: false, error: s && s.status === "open" ? "Your payment hasn't finished yet. Please complete checkout." : "We couldn't confirm this payment." }, 402);
      const noc = s.metadata.noc, id = await nocIdFor(s.id), issued = s.created * 1000;
      if (Date.now() - issued > NOC_HOURS * 3600e3) return json({ ok: false, error: `This scan's ${NOC_HOURS} hours have passed. Please pay for a new scan.` }, 410);
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS noc_scans (id TEXT PRIMARY KEY, noc TEXT NOT NULL, geo TEXT, created TEXT NOT NULL, amount INTEGER, email TEXT)`).run();
      const r = await env.DB.prepare(`INSERT OR IGNORE INTO noc_scans (id, noc, geo, created, amount, email) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
        .bind(id, noc, s.metadata.geo || null, new Date(issued).toISOString(), s.amount_total, (s.customer_details && s.customer_details.email) || null).run();
      if (r.meta && r.meta.changes) { // first time this payment is seen
        await logPay(env, request, { vid: s.metadata.vid || null, product: "noc-scanner", step: "paid", sid: s.id, amount: s.amount_total, detail: "NOC " + noc + (s.metadata.geo ? " · " + s.metadata.geo : "") });
        try { const { alert } = await import("../../_telegram.js"); await alert(env, "scanner", `🧭 NOC Scanner paid: ${money(s.amount_total)} · NOC ${noc}${s.metadata.geo ? " · " + s.metadata.geo : ""}${s.customer_details && s.customer_details.email ? ` (${s.customer_details.email})` : ""}`); } catch (e) {}
      }
      let upgrade = null;
      try { upgrade = await upgradeOffer(env, id, noc, s.amount_total || 0); } catch (e) {}
      return json({ ok: true, noc, token: await nocToken(env, id, noc, issued), hours: NOC_HOURS, upgrade });
    }
    return json({ ok: false, error: "Not found." }, 404);
  } catch (e) { return json({ ok: false, error: "Something went wrong. Please try again." }, 500); }
}

/* Upgrade credit: what the buyer paid for the NOC scan comes off the Profile Scanner price for 30 days.
   Made once per NOC payment (remembered in noc_scans.upgrade) through the personal offers used by Telegram /scan,
   so checkout, the struck-through price and the "used" bookkeeping are the scanner's own. */
async function upgradeOffer(env, id, noc, paidCents) {
  try { await env.DB.prepare(`ALTER TABLE noc_scans ADD COLUMN upgrade TEXT`).run(); } catch (e) {} // already there
  const row = await env.DB.prepare(`SELECT upgrade FROM noc_scans WHERE id = ?1`).bind(id).first();
  const price = await priceCents(env);
  if (row && row.upgrade) {
    const f = await findOffer(env, row.upgrade);
    return f.offer ? { code: f.offer.code, cents: f.offer.cents, label: money(f.offer.cents), was: money(price), credit: money(Math.max(0, price - f.offer.cents)), expires: f.offer.expires } : null;
  }
  if (!paidCents || price <= MIN_CHARGE) return null;
  const cents = Math.max(MIN_CHARGE, price - paidCents);
  if (cents >= price) return null;
  const o = await createOffer(env, { cents, note: "NOC Scanner upgrade · NOC " + noc });
  await env.DB.prepare(`UPDATE noc_scans SET upgrade = ?2 WHERE id = ?1`).bind(id, o.code).run();
  return { code: o.code, cents: o.cents, label: money(o.cents), was: money(price), credit: money(price - o.cents), expires: o.expires };
}
