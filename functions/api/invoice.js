// Public invoice API used by /invoice/?t=TOKEN
import {
  json, ensureInvoiceTables, getSettings, loadInvoice, publicInvoice, logEvent, notifyAdmin, now,
  amountDueNow, stripe, handleCheckoutSession, money, esc,
} from './_invoice-lib.js';

export async function onRequestGet({ request, env }) {
  await ensureInvoiceTables(env);
  const u = new URL(request.url);
  const inv = await loadInvoice(env, 'token', u.searchParams.get('t') || '');
  if (!inv || inv.status === 'draft') return json({ error: 'Invoice not found' }, 404);
  const settings = await getSettings(env);
  if (!u.searchParams.has('noview')) {
    const first = !inv.viewed_at;
    if (first) await env.DB.prepare(`UPDATE invoices SET viewed_at=? WHERE id=?`).bind(now(), inv.id).run();
    await logEvent(env, inv.id, 'viewed', u.searchParams.get('receipt') ? 'Receipt page' : 'Invoice page', request);
    if (inv.status !== 'paid' && inv.status !== 'void')
      await notifyAdmin(env, settings, inv, 'viewed', first ? '👀 Client opened the invoice page' : '👀 Client is viewing the invoice again', '', request);
  }
  const pays = await env.DB.prepare(`SELECT * FROM inv_payments WHERE invoice_id=? ORDER BY created_at`).bind(inv.id).all();
  return json(publicInvoice(settings, inv, pays.results));
}

export async function onRequestPost({ request, env }) {
  await ensureInvoiceTables(env);
  const b = await request.json().catch(() => ({}));
  const inv = await loadInvoice(env, 'token', b.t || '');
  if (!inv || inv.status === 'draft') return json({ error: 'Invoice not found' }, 404);
  if (inv.status === 'void') return json({ error: 'This invoice has been cancelled' }, 400);
  const settings = await getSettings(env);
  const due = amountDueNow(inv);
  const link = `${settings.base_url}/invoice/?t=${inv.token}`;

  if (b.action === 'stripe') {
    if (!inv.pay_stripe) return json({ error: 'Card payment is not enabled for this invoice' }, 400);
    if (due <= 0) return json({ error: 'Nothing is due on this invoice' }, 400);
    await markStarted(env, inv);
    await logEvent(env, inv.id, 'payment_started', 'Clicked Pay by card (Stripe)', request);
    await notifyAdmin(env, settings, inv, 'pay_started', `💳 Client started card payment (${money(due, inv.currency)})`, '', request, 'pay_started_card');
    if (inv.stripe_link) {
      // Admin's own Stripe Payment Link: tag with invoice id so the webhook can match it
      const sep = inv.stripe_link.includes('?') ? '&' : '?';
      return json({ url: `${inv.stripe_link}${sep}client_reference_id=${encodeURIComponent(inv.id)}${inv.client_email ? '&prefilled_email=' + encodeURIComponent(inv.client_email) : ''}` });
    }
    try {
      const s = await stripe(env, 'checkout/sessions', {
        mode: 'payment',
        line_items: { 0: { quantity: 1, price_data: { currency: (inv.currency || 'CAD').toLowerCase(), unit_amount: due, product_data: { name: `Invoice ${inv.number}`, description: `${inv.client_name} — ${inv.deposit_cents && !inv.paid_cents ? 'deposit' : 'payment'}` } } } },
        customer_email: inv.client_email || undefined,
        client_reference_id: inv.id,
        metadata: { invoice_id: inv.id, invoice_number: inv.number, kind: 'gill_invoice' },
        payment_intent_data: { description: `Invoice ${inv.number}`, metadata: { invoice_id: inv.id, invoice_number: inv.number, kind: 'gill_invoice' } },
        success_url: `${link}&paid=1&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${link}&cancelled=1`,
      });
      return json({ url: s.url });
    } catch (e) {
      await logEvent(env, inv.id, 'stripe_error', e.message);
      return json({ error: 'Card payment is unavailable right now. Please use e-Transfer or contact us.' }, 502);
    }
  }

  if (b.action === 'confirm') {
    // Return from Stripe: double-check the session server-side (works even if the webhook isn't set up).
    if (!b.session_id || !/^cs_/.test(b.session_id)) return json({ error: 'Bad session' }, 400);
    try {
      const s = await stripe(env, 'checkout/sessions/' + b.session_id, null, 'GET');
      if ((s.metadata?.invoice_id || s.client_reference_id) !== inv.id) return json({ error: 'Session does not match invoice' }, 400);
      const r = await handleCheckoutSession(env, s, request);
      return json({ ok: true, paid: s.payment_status === 'paid', recorded: !!r.ok });
    } catch (e) { return json({ error: e.message }, 502); }
  }

  if (b.action === 'etransfer_open') {
    await markStarted(env, inv);
    await logEvent(env, inv.id, 'payment_started', 'Opened Interac e-Transfer instructions', request);
    await notifyAdmin(env, settings, inv, 'pay_started', `🏦 Client opened e-Transfer instructions (${money(due, inv.currency)})`, '', request, 'pay_started_et');
    return json({ ok: true });
  }

  if (b.action === 'etransfer_sent') {
    const note = String(b.note || '').slice(0, 300);
    await env.DB.prepare(`UPDATE invoices SET etransfer_claimed_at=? WHERE id=?`).bind(now(), inv.id).run();
    await logEvent(env, inv.id, 'etransfer_claimed', `Client says e-Transfer sent${b.amount ? ' — $' + b.amount : ''}${note ? ': ' + note : ''}`, request);
    await notifyAdmin(env, settings, inv, 'etransfer_claimed', `🏦 Client says they SENT an e-Transfer`,
      `<p style="font-size:14px">Amount stated: <b>${esc(b.amount ? '$' + b.amount : money(due, inv.currency))}</b>${note ? `<br>Message: ${esc(note)}` : ''}</p>
       <p style="font-size:14px">Check your bank, then click <b>Record payment</b> in admin — the receipt goes to the client automatically.</p>`, request);
    return json({ ok: true });
  }
  return json({ error: 'Unknown action' }, 400);
}

async function markStarted(env, inv) {
  if (!inv.pay_started_at) await env.DB.prepare(`UPDATE invoices SET pay_started_at=? WHERE id=?`).bind(now(), inv.id).run();
}
