// Stripe webhook for Gill Online invoices.
// Stripe Dashboard → Developers → Webhooks → Add endpoint: https://workerpool.ca/api/invoice-webhook
// Events: checkout.session.completed, checkout.session.async_payment_succeeded
// Put the signing secret (whsec_...) in Cloudflare as STRIPE_INVOICE_WEBHOOK_SECRET.
import { json, ensureInvoiceTables, verifyStripeSig, handleCheckoutSession } from './_invoice-lib.js';

export async function onRequestPost({ request, env }) {
  const payload = await request.text();
  const ok = await verifyStripeSig(payload, request.headers.get('stripe-signature'), env.STRIPE_INVOICE_WEBHOOK_SECRET);
  if (!ok) return json({ error: 'Bad signature' }, 400);
  const evt = JSON.parse(payload);
  await ensureInvoiceTables(env);
  if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(evt.type)) {
    const r = await handleCheckoutSession(env, evt.data.object, request);
    return json({ received: true, recorded: !!r.ok });
  }
  return json({ received: true, ignored: evt.type });
}
