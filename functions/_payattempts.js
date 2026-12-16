// Payment attempts: everyone who tried to pay for paid content (the Profile Scanner first, plus every other
// Stripe checkout on the site), for the admin "Payment attempts" tab.
//
// Two sources, joined per visitor:
//  1. pay_events (D1): steps the scanner page reports — saw the price, pressed Unlock, tried a coupon,
//     came back from Stripe cancelled, Google Play sheet opened/cancelled/failed — plus server-side steps
//     (Stripe checkout opened, payment confirmed). Keyed by the same anonymous browser id (wp_vid) as site
//     analytics. No IP address, no email, never any card details.
//  2. Stripe, read live when the admin opens the tab: every Checkout Session in the period, its PaymentIntent
//     and every charge attempt. This is where "typed in card details" comes from: Stripe Checkout creates the
//     PaymentIntent only when the buyer submits the card form, and every declined card is a failed charge.
//     Card brand, last 4 digits, card country and the decline reason come from Stripe as-is (the full card
//     number never reaches WorkerPool). Emails typed at checkout are shown from Stripe, not copied into D1.
import { str } from "./_lib.js";

export const CLIENT_STEPS = new Set(["paywall", "buy", "coupon_ok", "coupon_bad", "cancelled", "checkout_error",
  "play_open", "play_cancel", "play_error", "restore"]);
const ID = /^[a-z0-9]{6,24}$/;

let ready = false;
export async function ensurePayTable(env) {
  if (ready) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS pay_events (id INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT NOT NULL, vid TEXT, product TEXT NOT NULL,
    step TEXT NOT NULL, sid TEXT, amount INTEGER, detail TEXT, dev TEXT, country TEXT, region TEXT, city TEXT, src TEXT)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS pay_events_t ON pay_events (t)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS pay_events_sid ON pay_events (sid)`).run();
  ready = true;
}
const device = (ua) => /iPad|Tablet/i.test(ua) ? "Tablet" : /Mobi|Android|iPhone/i.test(ua) ? "Mobile" : "Desktop";

// Never throws: logging must not stop a payment.
export async function logPay(env, request, { vid, product = "profile-scanner", step, sid = null, amount = null, detail = null, src = null }) {
  try {
    if (!env.DB) return;
    await ensurePayTable(env);
    const cf = (request && request.cf) || {}, ua = (request && request.headers.get("user-agent")) || "";
    await env.DB.prepare(`INSERT INTO pay_events (t, vid, product, step, sid, amount, detail, dev, country, region, city, src) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`)
      .bind(new Date().toISOString(), ID.test(vid || "") ? vid : null, str(product, 40) || "profile-scanner", str(step, 30), sid ? String(sid).slice(0, 200) : null,
        Number.isFinite(+amount) && amount !== null ? Math.round(+amount) : null, detail ? String(detail).slice(0, 200) : null,
        device(ua), str(cf.country, 4) || null, str(cf.region, 60) || null, str(cf.city, 60) || null, src ? str(src, 60) : null).run();
    // admin push (Payment attempts tab): the steps that matter, not every price view
    const head = PUSH_STEPS[step];
    if (head) {
      const { adminEvent } = await import("./_admin_push.js");
      const where = [str(cf.city, 60), str(cf.region, 60), str(cf.country, 4)].filter(Boolean).join(", ");
      await adminEvent(env, "payatt", { title: `${head} · ${PRODUCT_LABEL[product] || product}`,
        body: [Number.isFinite(+amount) && amount !== null ? "$" + (amount / 100).toFixed(2) : "", detail ? String(detail).slice(0, 120) : "", device(ua), where].filter(Boolean).join(" · "),
        group: /paid/.test(step) ? null : { key: `pay:${vid || sid || "x"}:${step}`, minutes: 30 } });
    }
  } catch (e) { console.warn("pay_events log failed", e.message); }
}
const PUSH_STEPS = { buy: "🛒 Pressed Unlock", checkout: "💳 Stripe checkout opened", checkout_error: "⚠️ Checkout error", cancelled: "↩️ Came back from Stripe without paying",
  coupon_bad: "🏷️ Coupon didn't work", play_open: "📱 Google Play payment opened", play_error: "⚠️ Google Play payment failed", paid: "✅ Payment confirmed",
  play_paid: "✅ Google Play payment confirmed", free_coupon: "🎁 Free coupon used" };

const PRODUCT_LABEL = { "profile-scanner": "Profile Scanner", "noc-scanner": "NOC Scanner", esign: "eSign subscription", "partner-credits": "Partner form credits", gill_invoice: "Invoice" };
const productOf = (s) => (s.metadata && (s.metadata.product || s.metadata.kind)) || (s.client_reference_id ? "gill_invoice" : "other");

async function stripeAll(stripe, env, path, params, pages = 6) {
  const out = []; let after = null;
  for (let i = 0; i < pages; i++) {
    const j = await stripe(env, "GET", path, { ...params, limit: 100, ...(after ? { starting_after: after } : {}) });
    out.push(...(j.data || []));
    if (!j.has_more || !j.data || !j.data.length) break;
    after = j.data[j.data.length - 1].id;
  }
  return out;
}

const DECLINE = {
  insufficient_funds: "Not enough money on the card", lost_card: "Card reported lost", stolen_card: "Card reported stolen",
  expired_card: "Card expired", incorrect_cvc: "Wrong CVC", incorrect_number: "Wrong card number", invalid_cvc: "Wrong CVC",
  invalid_expiry_month: "Wrong expiry date", invalid_expiry_year: "Wrong expiry date", incorrect_zip: "Postal code didn't match",
  card_not_supported: "Card doesn't support this purchase", currency_not_supported: "Card doesn't support CAD",
  do_not_honor: "Bank declined (do not honour)", generic_decline: "Bank declined", fraudulent: "Blocked as possible fraud",
  card_velocity_exceeded: "Card limit reached", transaction_not_allowed: "Bank doesn't allow this purchase",
  pickup_card: "Bank declined (pick-up card)", processing_error: "Processing error", authentication_required: "Bank asked for verification",
  highest_risk_level: "Blocked by Stripe Radar (high risk)", elevated_risk_level: "Blocked by Stripe Radar", rule: "Blocked by a Radar rule",
  payment_intent_authentication_failure: "Didn't finish the bank verification (3-D Secure)", card_declined: "Card declined",
};
const reasonText = (code, decline, msg) => DECLINE[decline] || DECLINE[code] || msg || code || "";

// Stripe side: one row per Checkout Session, with every card attempt on it.
export async function stripeAttempts(env, stripe, sinceSec) {
  const sessions = await stripeAll(stripe, env, "checkout/sessions", { created: { gte: sinceSec }, expand: ["data.payment_intent"] });
  const charges = await stripeAll(stripe, env, "charges", { created: { gte: sinceSec - 86400 } });
  const byPi = {};
  for (const c of charges) if (c.payment_intent) (byPi[c.payment_intent] = byPi[c.payment_intent] || []).push(c);
  return sessions.map((s) => {
    const pi = s.payment_intent && typeof s.payment_intent === "object" ? s.payment_intent : null;
    const ch = (pi && byPi[pi.id] || []).sort((a, b) => a.created - b.created);
    const tries = ch.map((c) => {
      const card = (c.payment_method_details && c.payment_method_details.card) || {};
      const w = (c.payment_method_details && c.payment_method_details.type) || "card";
      return { t: new Date(c.created * 1000).toISOString(), ok: c.status === "succeeded", status: c.status,
        wallet: card.wallet && card.wallet.type ? card.wallet.type.replace(/_/g, " ") : (w !== "card" ? w : ""),
        brand: card.brand || "", last4: card.last4 || "", country: card.country || "", funding: card.funding || "",
        reason: c.status === "succeeded" ? "" : reasonText(c.failure_code, c.outcome && c.outcome.reason, c.failure_message || (c.outcome && c.outcome.seller_message)),
        risk: (c.outcome && c.outcome.risk_level) || "", name: (c.billing_details && c.billing_details.name) || "", postal: (c.billing_details && c.billing_details.address && c.billing_details.address.postal_code) || "" };
    });
    const lpe = pi && pi.last_payment_error;
    const paid = s.payment_status === "paid" || s.payment_status === "no_payment_required" || (pi && pi.status === "succeeded");
    const failed = tries.filter((x) => !x.ok).length;
    let outcome;
    if (paid) outcome = failed ? "paid_after_decline" : "paid";
    else if (failed) outcome = "declined";
    else if (pi && (pi.status === "requires_action" || (lpe && lpe.code === "payment_intent_authentication_failure"))) outcome = "verification";
    else if (pi && pi.status === "processing") outcome = "processing";
    // Older Stripe API versions create the PaymentIntent when checkout opens, so a bare PaymentIntent waiting
    // for a card doesn't mean a card was typed in. Only an error or a later status does.
    else if (pi && (lpe || !["requires_payment_method", "canceled"].includes(pi.status))) outcome = "card_entered";
    else if (s.status === "open") outcome = "on_checkout";
    else outcome = "left_checkout";
    if (!tries.length && lpe) {
      const pm = lpe.payment_method && lpe.payment_method.card || {};
      tries.push({ t: null, ok: false, status: "failed", brand: pm.brand || "", last4: pm.last4 || "", country: pm.country || "", funding: pm.funding || "", wallet: "",
        reason: reasonText(lpe.code, lpe.decline_code, lpe.message), risk: "", name: "", postal: "" });
    }
    const cd = s.customer_details || {};
    return { sid: s.id, created: new Date(s.created * 1000).toISOString(), live: !!s.livemode, product: productOf(s), productLabel: PRODUCT_LABEL[productOf(s)] || "Other payment",
      vid: (s.metadata && /^[a-z0-9]{6,24}$/.test(s.metadata.vid || "") && s.metadata.vid) || null,
      amount: s.amount_total, currency: (s.currency || "cad").toUpperCase(), coupon: (s.metadata && s.metadata.coupon) || "", status: s.status, payment_status: s.payment_status,
      email: cd.email || s.customer_email || "", name: cd.name || (tries.find((x) => x.name) || {}).name || "", country: (cd.address && cd.address.country) || "",
      pi: pi ? pi.id : null, piStatus: pi ? pi.status : null, outcome, tries, expires: s.expires_at ? new Date(s.expires_at * 1000).toISOString() : null };
  });
}
