// Admin API for Gill Online invoices.  Auth: x-admin-key header.
import "../../../assets/find.js";   // WPFind: the same matching as the lists in the console
import {
  json, isAdmin, ensureInvoiceTables, getSettings, saveSettings, profileOf, computeTotals, displayStatus,
  logEvent, now, uid, sendEmail, invoiceEmail, receiptEmail, recordPayment, splitCc, loadInvoice, DEFAULT_SETTINGS,
} from '../_invoice-lib.js';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' });
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export async function onRequestGet({ request, env }) {
  if (!isAdmin(request, env)) return json({ error: 'Unauthorized' }, 401);
  await ensureInvoiceTables(env);
  const u = new URL(request.url);
  const settings = await getSettings(env);

  if (u.searchParams.has('settings')) return json({ settings, has: { stripe: !!env.STRIPE_SECRET_KEY, resend: !!env.RESEND_API_KEY, webhook: !!env.STRIPE_INVOICE_WEBHOOK_SECRET } });

  if (u.searchParams.get('id')) {
    const inv = await loadInvoice(env, 'id', u.searchParams.get('id'));
    if (!inv) return json({ error: 'Not found' }, 404);
    const [ev, pays] = await Promise.all([
      env.DB.prepare(`SELECT type,detail,ip,ua,created_at FROM inv_events WHERE invoice_id=? AND type NOT LIKE 'notified:%' ORDER BY id DESC LIMIT 200`).bind(inv.id).all(),
      env.DB.prepare(`SELECT * FROM inv_payments WHERE invoice_id=? ORDER BY created_at`).bind(inv.id).all(),
    ]);
    return json({ invoice: { ...inv, display_status: displayStatus(inv) }, events: ev.results, payments: pays.results, link: `${settings.base_url}/invoice/?t=${inv.token}` });
  }

  if (u.searchParams.has('clients')) {
    const r = await env.DB.prepare(`SELECT client_name,client_email,client_cc,client_phone,client_address,client_province,MAX(created_at) last FROM invoices WHERE client_email<>'' GROUP BY lower(client_email) ORDER BY last DESC LIMIT 500`).all();
    return json({ clients: r.results });
  }

  if (u.searchParams.get('report') === 'tax') {
    const from = u.searchParams.get('from') || '2000-01-01';
    const to = u.searchParams.get('to') || '2999-12-31';
    const profile = u.searchParams.get('profile') || '';
    // Cash basis = payments received in range; accrual = invoices issued in range.
    const issued = await env.DB.prepare(
      `SELECT * FROM invoices WHERE status NOT IN ('draft','void') AND issue_date BETWEEN ? AND ? ${profile ? 'AND profile=?' : ''} ORDER BY issue_date`
    ).bind(...[from, to, profile].filter(Boolean)).all();
    const pays = await env.DB.prepare(
      `SELECT p.*, i.number, i.client_name, i.profile, i.total_cents, i.tax_cents FROM inv_payments p JOIN invoices i ON i.id=p.invoice_id WHERE substr(p.received_at,1,10) BETWEEN ? AND ? ${profile ? 'AND i.profile=?' : ''} ORDER BY p.received_at`
    ).bind(...[from, to, profile].filter(Boolean)).all();
    const byTax = {};
    let sales = 0, tax = 0;
    for (const i of issued.results) {
      sales += i.subtotal_cents - i.discount_cents; tax += i.tax_cents;
      for (const t of JSON.parse(i.taxes_json || '[]')) {
        const k = `${t.name} ${t.rate}%`;
        byTax[k] = (byTax[k] || 0) + t.amount_cents;
      }
    }
    let received = 0, taxReceived = 0;
    for (const p of pays.results) {
      received += p.amount_cents;
      if (p.total_cents) taxReceived += Math.round((p.amount_cents * p.tax_cents) / p.total_cents);
    }
    return json({ from, to, invoices: issued.results.length, sales_cents: sales, tax_cents: tax, by_tax: byTax, received_cents: received, tax_received_cents: taxReceived, payments: pays.results, issued: issued.results.map((i) => ({ number: i.number, issue_date: i.issue_date, client_name: i.client_name, profile: i.profile, subtotal_cents: i.subtotal_cents - i.discount_cents, tax_cents: i.tax_cents, total_cents: i.total_cents, paid_cents: i.paid_cents, taxes: JSON.parse(i.taxes_json || '[]') })) });
  }

  // list + stats
  const status = u.searchParams.get('status') || '';
  const q = (u.searchParams.get('q') || '').trim().toLowerCase();
  const profile = u.searchParams.get('profile') || '';
  const r = await env.DB.prepare(`SELECT id,number,profile,status,client_name,client_email,client_phone,issue_date,due_date,currency,total_cents,paid_cents,deposit_cents,tax_cents,sent_at,opened_at,viewed_at,pay_started_at,etransfer_claimed_at,paid_at,created_at,updated_at FROM invoices ORDER BY created_at DESC LIMIT 2000`).all();
  let rows = r.results.map((i) => ({ ...i, display_status: displayStatus(i) }));
  const t = today(), month = t.slice(0, 7);
  const stats = { outstanding: 0, overdue: 0, overdue_count: 0, paid_month: 0, drafts: 0, tax_month: 0, count: rows.length };
  for (const i of rows) {
    if (i.status === 'draft') { stats.drafts++; continue; }
    if (i.status === 'void') continue;
    const bal = i.total_cents - i.paid_cents;
    if (bal > 0) { stats.outstanding += bal; if (i.due_date && i.due_date < t) { stats.overdue += bal; stats.overdue_count++; } }
    if ((i.issue_date || '').startsWith(month)) stats.tax_month += i.tax_cents;
  }
  const pm = await env.DB.prepare(`SELECT COALESCE(SUM(amount_cents),0) s FROM inv_payments WHERE substr(received_at,1,7)=?`).bind(month).first();
  stats.paid_month = pm.s;
  if (profile) rows = rows.filter((i) => i.profile === profile);
  if (status) rows = rows.filter((i) => (status === 'unpaid' ? !['paid', 'void', 'draft'].includes(i.display_status) : status === 'overdue' ? i.display_status.includes('overdue') : i.display_status === status));
  if (q) rows = rows.filter((i) => globalThis.WPFind(q, i.number, i.client_name, i.client_email, i.client_phone));
  return json({ invoices: rows, stats });
}

export async function onRequestPost({ request, env }) {
  if (!isAdmin(request, env)) return json({ error: 'Unauthorized' }, 401);
  await ensureInvoiceTables(env);
  const b = await request.json().catch(() => ({}));
  const settings = await getSettings(env);
  const act = b.action;

  if (act === 'save_settings') {
    const s = { ...settings, ...b.settings };
    s.profiles = { ...settings.profiles, ...(b.settings?.profiles || {}) };
    await saveSettings(env, s);
    return json({ ok: true, settings: s });
  }
  if (act === 'reset_settings') { await saveSettings(env, DEFAULT_SETTINGS); return json({ ok: true }); }

  if (act === 'save' || act === 'send') {
    const d = b.invoice || {};
    let inv = d.id ? await loadInvoice(env, 'id', d.id) : null;
    if (inv && (inv.status === 'void')) return json({ error: 'Void invoices cannot be edited' }, 400);
    if (inv && inv.paid_cents > 0 && inv.paid_cents >= inv.total_cents) return json({ error: 'Paid invoices cannot be edited. Duplicate it instead.' }, 400);
    const profileKey = settings.profiles[d.profile] ? d.profile : settings.default_profile;
    const T = computeTotals(d);
    if (inv && inv.paid_cents > T.total) return json({ error: 'New total is less than what has already been paid' }, 400);
    if (act === 'send') {
      if (!/.+@.+\..+/.test(d.client_email || '')) return json({ error: 'Client email is required to send' }, 400);
      if (T.total <= 0) return json({ error: 'Invoice total must be more than zero' }, 400);
    }
    const issue = d.issue_date || today();
    const due = d.due_date || addDays(issue, Number(settings.default_due_days) || 7);
    let number = inv?.number;
    if (!inv || (inv.status === 'draft' && inv.profile !== profileKey)) {
      // allocate a number from the chosen business profile's series
      const prof = settings.profiles[profileKey];
      for (let n = Number(prof.next) || 1001; ; n++) {
        const cand = (prof.prefix || '') + n;
        const ex = await env.DB.prepare(`SELECT 1 FROM invoices WHERE number=?`).bind(cand).first();
        if (!ex) { number = cand; prof.next = n + 1; break; }
      }
      await saveSettings(env, settings);
    }
    const f = {
      number, profile: profileKey,
      client_name: (d.client_name || '').trim(), client_email: (d.client_email || '').trim(), client_cc: (d.client_cc || '').trim(),
      client_phone: d.client_phone || '', client_address: d.client_address || '', client_province: d.client_province || '',
      issue_date: issue, due_date: due, currency: d.currency || settings.currency || 'CAD',
      items_json: JSON.stringify(T.lines), discount_type: d.discount_type || '', discount_value: Number(d.discount_value) || 0,
      taxes_json: JSON.stringify(T.taxes), subtotal_cents: T.subtotal, discount_cents: T.discount, tax_cents: T.tax,
      total_cents: T.total, deposit_cents: T.deposit, notes: d.notes || '', terms: d.terms ?? profileOf(settings, profileKey).terms,
      pay_stripe: d.pay_stripe === false ? 0 : 1, pay_etransfer: d.pay_etransfer === false ? 0 : 1, stripe_link: (d.stripe_link || '').trim(),
      updated_at: now(),
    };
    if (!inv) {
      const id = uid(12);
      Object.assign(f, { id, token: uid(24), status: 'draft', paid_cents: 0, created_at: now() });
      const cols = Object.keys(f);
      await env.DB.prepare(`INSERT INTO invoices(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).bind(...cols.map((c) => f[c])).run();
      await logEvent(env, id, 'created', `${number} · ${profileOf(settings, profileKey).tagline}`);
      inv = await loadInvoice(env, 'id', id);
    } else {
      const cols = Object.keys(f);
      await env.DB.prepare(`UPDATE invoices SET ${cols.map((c) => c + '=?').join(',')} WHERE id=?`).bind(...cols.map((c) => f[c]), inv.id).run();
      if (inv.status !== 'draft') await logEvent(env, inv.id, 'edited', 'Invoice updated after sending');
      inv = await loadInvoice(env, 'id', inv.id);
    }
    if (act === 'send') return sendInvoice(env, settings, inv, 'new');
    return json({ ok: true, invoice: inv });
  }

  const inv = b.id ? await loadInvoice(env, 'id', b.id) : null;
  if (!inv) return json({ error: 'Invoice not found' }, 404);

  if (act === 'remind') return sendInvoice(env, settings, inv, 'reminder');

  if (act === 'record_payment') {
    const r = await recordPayment(env, settings, inv, {
      amount_cents: Math.round(Number(b.amount) * 100), method: b.method || 'etransfer',
      reference: b.reference ? 'ref:' + b.reference : null, note: b.note || '', received_at: b.date ? b.date + 'T12:00:00.000Z' : null,
    }, null);
    return json(r, r.ok ? 200 : 400);
  }
  if (act === 'resend_receipt') {
    const pay = await env.DB.prepare(`SELECT * FROM inv_payments WHERE id=? AND invoice_id=?`).bind(b.payment_id, inv.id).first();
    if (!pay) return json({ error: 'Payment not found' }, 404);
    const r = await sendEmail(env, { from: settings.from_email, to: inv.client_email, cc: splitCc(inv.client_cc), reply_to: settings.reply_to, ...receiptEmail(settings, inv, pay) });
    if (!r.ok) return json({ error: r.error }, 502);
    await env.DB.prepare(`UPDATE inv_payments SET receipt_sent_at=? WHERE id=?`).bind(now(), pay.id).run();
    await logEvent(env, inv.id, 'receipt_sent', `${pay.receipt_number} re-sent to ${inv.client_email}`);
    return json({ ok: true });
  }
  if (act === 'delete_payment') {
    const pay = await env.DB.prepare(`SELECT * FROM inv_payments WHERE id=? AND invoice_id=?`).bind(b.payment_id, inv.id).first();
    if (!pay) return json({ error: 'Payment not found' }, 404);
    const paid = Math.max(0, inv.paid_cents - pay.amount_cents);
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM inv_payments WHERE id=?`).bind(pay.id),
      env.DB.prepare(`UPDATE invoices SET paid_cents=?, status=?, paid_at=NULL, updated_at=? WHERE id=?`).bind(paid, paid > 0 ? 'partial' : 'sent', now(), inv.id),
    ]);
    await logEvent(env, inv.id, 'payment_removed', `${pay.receipt_number} removed by admin`);
    return json({ ok: true });
  }
  if (act === 'void') {
    await env.DB.prepare(`UPDATE invoices SET status='void', voided_at=?, updated_at=? WHERE id=?`).bind(now(), now(), inv.id).run();
    await logEvent(env, inv.id, 'voided', b.reason || '');
    return json({ ok: true });
  }
  if (act === 'unvoid') {
    await env.DB.prepare(`UPDATE invoices SET status=?, voided_at=NULL, updated_at=? WHERE id=?`).bind(inv.sent_at ? (inv.paid_cents ? 'partial' : 'sent') : 'draft', now(), inv.id).run();
    await logEvent(env, inv.id, 'restored', '');
    return json({ ok: true });
  }
  if (act === 'delete') {
    if (inv.status !== 'draft') return json({ error: 'Only drafts can be deleted — void sent invoices instead' }, 400);
    await env.DB.batch([env.DB.prepare(`DELETE FROM invoices WHERE id=?`).bind(inv.id), env.DB.prepare(`DELETE FROM inv_events WHERE invoice_id=?`).bind(inv.id)]);
    return json({ ok: true });
  }
  if (act === 'mark_sent') {
    await env.DB.prepare(`UPDATE invoices SET status=CASE WHEN status='draft' THEN 'sent' ELSE status END, sent_at=COALESCE(sent_at,?), updated_at=? WHERE id=?`).bind(now(), now(), inv.id).run();
    await logEvent(env, inv.id, 'marked_sent', 'Marked as sent manually (link shared outside email)');
    return json({ ok: true, link: `${settings.base_url}/invoice/?t=${inv.token}` });
  }
  return json({ error: 'Unknown action' }, 400);
}

async function sendInvoice(env, settings, inv, kind) {
  if (inv.status === 'void') return json({ error: 'Invoice is void' }, 400);
  if (kind === 'reminder' && inv.paid_cents >= inv.total_cents) return json({ error: 'Invoice is already paid' }, 400);
  const em = invoiceEmail(settings, inv, kind);
  const r = await sendEmail(env, { from: settings.from_email, to: inv.client_email, cc: splitCc(inv.client_cc), reply_to: settings.reply_to, ...em });
  if (!r.ok) { await logEvent(env, inv.id, 'email_error', r.error); return json({ error: 'Email failed: ' + r.error }, 502); }
  if (kind === 'reminder') {
    await env.DB.prepare(`UPDATE invoices SET last_reminder_at=?, reminders=COALESCE(reminders,0)+1 WHERE id=?`).bind(now(), inv.id).run();
    await logEvent(env, inv.id, 'reminder_sent', `to ${inv.client_email}`);
  } else {
    await env.DB.prepare(`UPDATE invoices SET status=CASE WHEN status='draft' THEN 'sent' ELSE status END, sent_at=? WHERE id=?`).bind(now(), inv.id).run();
    await logEvent(env, inv.id, 'sent', `Emailed to ${inv.client_email}${inv.client_cc ? ' (cc ' + inv.client_cc + ')' : ''}`);
  }
  return json({ ok: true, email_id: r.id, invoice: await loadInvoice(env, 'id', inv.id) });
}
