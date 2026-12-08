// Gill Online invoicing — shared helpers (Cloudflare Pages Functions, D1, Resend, Stripe)
// Env used: DB (D1), RESEND_API_KEY, STRIPE_SECRET_KEY, STRIPE_INVOICE_WEBHOOK_SECRET (optional),
// ADMIN_KEY (admin console key; falls back to ADMIN_PASSWORD / ADMIN_TOKEN).

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

export function isAdmin(request, env) {
  const want = env.ADMIN_KEY || env.ADMIN_PASSWORD || env.ADMIN_TOKEN;
  const got = request.headers.get('x-admin-key') || '';
  if (!want || !got || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

export const now = () => new Date().toISOString();
export const uid = (n = 18) => {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (cents, cur = 'CAD') =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: cur || 'CAD' }).format((cents || 0) / 100);
export const fmtDate = (d) => {
  if (!d) return '';
  const x = new Date(d.length === 10 ? d + 'T12:00:00' : d);
  return x.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'America/Edmonton' });
};

/* ---------------- schema ---------------- */
let ensured = false;
export async function ensureInvoiceTables(env) {
  if (ensured) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS inv_settings (k TEXT PRIMARY KEY, v TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY, number TEXT UNIQUE, token TEXT UNIQUE, profile TEXT, status TEXT,
      client_name TEXT, client_email TEXT, client_cc TEXT, client_phone TEXT, client_address TEXT, client_province TEXT,
      issue_date TEXT, due_date TEXT, currency TEXT,
      items_json TEXT, discount_type TEXT, discount_value REAL, taxes_json TEXT,
      subtotal_cents INTEGER, discount_cents INTEGER, tax_cents INTEGER, total_cents INTEGER,
      paid_cents INTEGER DEFAULT 0, deposit_cents INTEGER DEFAULT 0,
      notes TEXT, terms TEXT, pay_stripe INTEGER DEFAULT 1, pay_etransfer INTEGER DEFAULT 1, stripe_link TEXT,
      created_at TEXT, updated_at TEXT, sent_at TEXT, opened_at TEXT, viewed_at TEXT, pay_started_at TEXT,
      etransfer_claimed_at TEXT, paid_at TEXT, voided_at TEXT, last_reminder_at TEXT, reminders INTEGER DEFAULT 0)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS inv_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id TEXT, type TEXT, detail TEXT, ip TEXT, ua TEXT, created_at TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS inv_events_inv ON inv_events(invoice_id)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS inv_payments (
      id TEXT PRIMARY KEY, invoice_id TEXT, amount_cents INTEGER, method TEXT, reference TEXT UNIQUE,
      note TEXT, received_at TEXT, receipt_number TEXT, receipt_sent_at TEXT, created_at TEXT)`),
  ]);
  ensured = true;
}

/* ---------------- settings ---------------- */
export const DEFAULT_SETTINGS = {
  base_url: 'https://workerpool.ca',
  from_email: 'Gill Online <billing@workerpool.ca>',
  reply_to: 'info@workerpool.ca',
  notify_email: 'info@workerpool.ca',
  business_email: 'info@workerpool.ca',
  business_phone: '',
  business_address: 'Edmonton, Alberta, Canada',
  gst_number: '',
  etransfer_email: '',
  etransfer_autodeposit: true,
  etransfer_instructions:
    'Send an Interac e-Transfer to the email above. Please put the invoice number in the message field.',
  default_due_days: 7,
  currency: 'CAD',
  auto_reminders: true,
  remind_before_days: 2,
  remind_every_days_overdue: 5,
  max_reminders: 4,
  notify: { opened: true, viewed: true, pay_started: true, etransfer_claimed: true, paid: true },
  default_profile: 'edu',
  profiles: {
    edu: {
      name: 'Gill Online',
      tagline: 'Education Consultation Services',
      prefix: 'GOE-',
      next: 1001,
      accent: '#0f766e',
      terms: 'Payment is due by the due date shown. Consultation fees are for advisory services only and do not guarantee admission or a visa outcome.',
      presets: [
        { desc: 'Education consultation session', rate: 100 },
        { desc: 'College / university program shortlisting', rate: 150 },
        { desc: 'Application assistance (per institution)', rate: 200 },
        { desc: 'Statement of Purpose (SOP) review and editing', rate: 150 },
        { desc: 'Document review and checklist preparation', rate: 100 },
      ],
    },
    data: {
      name: 'Gill Online – WorkerPool',
      tagline: 'Backend Data Processing Services',
      prefix: 'GOD-',
      next: 1001,
      accent: '#1d4ed8',
      terms: 'Payment is due by the due date shown. Data processing services cover data entry, formatting and document organisation only.',
      presets: [
        { desc: 'Application information sheet — data entry', rate: 75 },
        { desc: 'Document organisation and indexing', rate: 50 },
        { desc: 'Form filling (per form)', rate: 40 },
        { desc: 'Hourly data processing', rate: 35 },
      ],
    },
  },
  tax_presets: [
    { name: 'GST', rate: 5 },
    { name: 'HST', rate: 13 },
    { name: 'HST', rate: 14 },
    { name: 'HST', rate: 15 },
    { name: 'Zero-rated', rate: 0 },
  ],
};

function deepMerge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over || {})) out[k] = k in base ? deepMerge(base[k], over[k]) : over[k];
  return out;
}

export async function getSettings(env) {
  await ensureInvoiceTables(env);
  const row = await env.DB.prepare(`SELECT v FROM inv_settings WHERE k='main'`).first();
  let saved = {};
  try { saved = row ? JSON.parse(row.v) : {}; } catch {}
  const s = deepMerge(DEFAULT_SETTINGS, saved);
  // Fall back to the site's existing Cloudflare settings until DG saves his own
  if (!saved.base_url && env.SITE_URL) s.base_url = env.SITE_URL.replace(/\/$/, '');
  if (!saved.notify_email && env.ADMIN_EMAIL) s.notify_email = env.ADMIN_EMAIL;
  if (!saved.from_email && env.MAIL_FROM) {
    const addr = (env.MAIL_FROM.match(/<([^>]+)>/) || [, env.MAIL_FROM])[1];
    if (/@/.test(addr)) s.from_email = `Gill Online <${addr}>`;
  }
  if (!saved.reply_to && (env.REPLY_TO || env.ADMIN_EMAIL)) s.reply_to = env.REPLY_TO || env.ADMIN_EMAIL;
  return s;
}
export async function saveSettings(env, s) {
  await ensureInvoiceTables(env);
  await env.DB.prepare(`INSERT INTO inv_settings(k,v) VALUES('main',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`)
    .bind(JSON.stringify(s)).run();
}
export const profileOf = (settings, key) =>
  settings.profiles[key] || settings.profiles[settings.default_profile] || Object.values(settings.profiles)[0];

/* ---------------- totals ---------------- */
export function computeTotals(inv) {
  const items = (inv.items || []).filter((i) => (i.desc || '').trim() || Number(i.rate));
  let subtotal = 0;
  const lines = items.map((i) => {
    const qty = Number(i.qty) || 0;
    const rate = Number(i.rate) || 0;
    const amount = Math.round(qty * rate * 100);
    subtotal += amount;
    return { desc: String(i.desc || '').slice(0, 300), detail: String(i.detail || '').slice(0, 600), qty, rate, amount_cents: amount };
  });
  let discount = 0;
  const dv = Number(inv.discount_value) || 0;
  if (inv.discount_type === 'pct') discount = Math.round((subtotal * Math.min(dv, 100)) / 100);
  else if (inv.discount_type === 'amt') discount = Math.min(Math.round(dv * 100), subtotal);
  const base = subtotal - discount;
  let taxTotal = 0;
  const taxes = (inv.taxes || []).filter((t) => t && t.name).map((t) => {
    const rate = Number(t.rate) || 0;
    const amount = Math.round((base * rate) / 100);
    taxTotal += amount;
    return { name: String(t.name).slice(0, 40), rate, amount_cents: amount };
  });
  const total = base + taxTotal;
  let deposit = Math.round((Number(inv.deposit) || 0) * 100);
  if (deposit >= total) deposit = 0;
  return { lines, taxes, subtotal, discount, tax: taxTotal, total, deposit };
}

export function amountDueNow(inv) {
  const balance = (inv.total_cents || 0) - (inv.paid_cents || 0);
  if (balance <= 0) return 0;
  if (inv.deposit_cents > 0 && (inv.paid_cents || 0) === 0) return Math.min(inv.deposit_cents, balance);
  return balance;
}

export function displayStatus(inv) {
  if (inv.status === 'void') return 'void';
  if (inv.status === 'draft') return 'draft';
  if ((inv.paid_cents || 0) >= (inv.total_cents || 0) && inv.total_cents > 0) return 'paid';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' });
  if (inv.due_date && inv.due_date < today) return (inv.paid_cents || 0) > 0 ? 'partial-overdue' : 'overdue';
  if ((inv.paid_cents || 0) > 0) return 'partial';
  if (inv.etransfer_claimed_at) return 'e-transfer sent';
  if (inv.pay_started_at) return 'payment started';
  if (inv.viewed_at) return 'viewed';
  if (inv.opened_at) return 'opened';
  return 'sent';
}

/* ---------------- events + notifications ---------------- */
export async function logEvent(env, invoiceId, type, detail = '', request = null) {
  const ip = request?.headers.get('cf-connecting-ip') || '';
  const ua = (request?.headers.get('user-agent') || '').slice(0, 200);
  await env.DB.prepare(`INSERT INTO inv_events(invoice_id,type,detail,ip,ua,created_at) VALUES(?,?,?,?,?,?)`)
    .bind(invoiceId, type, String(detail).slice(0, 500), ip, ua, now()).run();
}

// Throttle: one admin email per invoice per event type per `hours`.
export async function shouldNotify(env, invoiceId, type, hours = 6) {
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  const r = await env.DB.prepare(
    `SELECT COUNT(*) c FROM inv_events WHERE invoice_id=? AND type=? AND created_at>?`
  ).bind(invoiceId, 'notified:' + type, since).first();
  return !r || !r.c;
}

export async function sendEmail(env, { from, to, cc, reply_to, subject, html, text }) {
  if (!env.RESEND_API_KEY) return { ok: false, error: 'RESEND_API_KEY not set' };
  const body = { from, to: Array.isArray(to) ? to : [to], subject, html };
  if (text) body.text = text;
  if (reply_to) body.reply_to = reply_to;
  if (cc && cc.length) body.cc = cc;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  return r.ok ? { ok: true, id: d.id } : { ok: false, error: d.message || 'Email failed (' + r.status + ')' };
}

export async function notifyAdmin(env, settings, inv, type, headline, extraHtml = '', request = null, key = type) {
  try {   // phone alert (admin → Phone alerts), separate from the email setting below
    const { tgInvoice } = await import('../_telegram.js');
    const where = request ? [request.headers.get('cf-ipcity'), request.headers.get('cf-region'), request.headers.get('cf-ipcountry')].filter(Boolean).join(', ') : '';
    await tgInvoice(env, inv, type, headline, where);
  } catch (e) { /* never block invoices */ }
  if (settings.notify && settings.notify[type] === false) return;
  if (!settings.notify_email) return;
  if (type !== 'paid' && !(await shouldNotify(env, inv.id, key))) return;
  const prof = profileOf(settings, inv.profile);
  const where = request ? [request.headers.get('cf-ipcity'), request.headers.get('cf-region'), request.headers.get('cf-ipcountry')].filter(Boolean).join(', ') : '';
  const html = shell(prof, `
    <p style="font-size:16px;margin:0 0 12px"><b>${esc(headline)}</b></p>
    <table style="font-size:14px;border-collapse:collapse">
      <tr><td style="padding:3px 12px 3px 0;color:#64748b">Invoice</td><td>${esc(inv.number)} (${esc(prof.tagline)})</td></tr>
      <tr><td style="padding:3px 12px 3px 0;color:#64748b">Client</td><td>${esc(inv.client_name)} &lt;${esc(inv.client_email)}&gt;</td></tr>
      <tr><td style="padding:3px 12px 3px 0;color:#64748b">Total</td><td>${money(inv.total_cents, inv.currency)} · paid ${money(inv.paid_cents, inv.currency)}</td></tr>
      ${where ? `<tr><td style="padding:3px 12px 3px 0;color:#64748b">Approx. location</td><td>${esc(where)}</td></tr>` : ''}
      <tr><td style="padding:3px 12px 3px 0;color:#64748b">Time</td><td>${new Date().toLocaleString('en-CA', { timeZone: 'America/Edmonton' })} (Edmonton)</td></tr>
    </table>${extraHtml}
    <p style="margin-top:18px"><a href="${esc(settings.base_url)}/admin/invoices/#${esc(inv.id)}" style="color:${prof.accent}">Open in admin →</a></p>`);
  await sendEmail(env, {
    from: settings.from_email,
    to: settings.notify_email,
    subject: `[Invoice ${inv.number}] ${headline}`,
    html,
  });
  await logEvent(env, inv.id, 'notified:' + key, headline);
}

/* ---------------- email templates ---------------- */
export function shell(prof, inner) {
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a">
  <div style="max-width:600px;margin:0 auto;padding:24px 12px">
   <div style="background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0">
    <div style="background:${prof.accent};color:#fff;padding:20px 24px">
      <div style="font-size:22px;font-weight:700;letter-spacing:.2px">${esc(prof.name)}</div>
      <div style="font-size:13px;opacity:.9;margin-top:2px">${esc(prof.tagline)}</div>
    </div>
    <div style="padding:24px">${inner}</div>
   </div>
  </div></body></html>`;
}

function itemsTable(inv) {
  const items = JSON.parse(inv.items_json || '[]');
  const taxes = JSON.parse(inv.taxes_json || '[]');
  const cur = inv.currency;
  const row = (l, r, b) => `<tr><td style="padding:6px 0;${b ? 'font-weight:700;' : 'color:#475569;'}">${l}</td><td style="padding:6px 0;text-align:right;${b ? 'font-weight:700' : ''}">${r}</td></tr>`;
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">
   ${items.map((i) => `<tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9">${esc(i.desc)}${i.qty !== 1 ? ` <span style="color:#64748b">× ${i.qty}</span>` : ''}</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right">${money(i.amount_cents, cur)}</td></tr>`).join('')}
   ${row('Subtotal', money(inv.subtotal_cents, cur))}
   ${inv.discount_cents ? row('Discount', '−' + money(inv.discount_cents, cur)) : ''}
   ${taxes.map((t) => row(`${esc(t.name)} (${t.rate}%)`, money(t.amount_cents, cur))).join('')}
   ${row('Total', money(inv.total_cents, cur), true)}
   ${inv.paid_cents ? row('Paid', '−' + money(inv.paid_cents, cur)) + row('Balance due', money(inv.total_cents - inv.paid_cents, cur), true) : ''}
  </table>`;
}

export function invoiceEmail(settings, inv, kind = 'new') {
  const prof = profileOf(settings, inv.profile);
  const link = `${settings.base_url}/invoice/?t=${inv.token}`;
  const pixel = `${settings.base_url}/api/invoice-open?t=${inv.token}`;
  const due = amountDueNow(inv);
  const first = (inv.client_name || '').split(' ')[0] || 'there';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' });
  const overdue = inv.due_date && inv.due_date < today;
  const intro =
    kind === 'reminder'
      ? overdue
        ? `This is a friendly reminder that invoice <b>${esc(inv.number)}</b> was due on <b>${fmtDate(inv.due_date)}</b> and still shows a balance.`
        : `A friendly reminder that invoice <b>${esc(inv.number)}</b> is due on <b>${fmtDate(inv.due_date)}</b>.`
      : `Thank you for choosing ${esc(prof.name)}. Your invoice <b>${esc(inv.number)}</b> is ready.`;
  const html = shell(prof, `
    <p style="margin:0 0 14px;font-size:15px">Hi ${esc(first)},</p>
    <p style="margin:0 0 18px;font-size:15px;line-height:1.5">${intro}</p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px 18px;margin-bottom:18px">
      <div style="font-size:13px;color:#64748b">${inv.deposit_cents && !inv.paid_cents ? 'Deposit due now' : 'Amount due'}</div>
      <div style="font-size:28px;font-weight:700;margin:2px 0">${money(due, inv.currency)}</div>
      <div style="font-size:13px;color:#64748b">Due ${fmtDate(inv.due_date)} · Invoice ${esc(inv.number)}</div>
    </div>
    ${itemsTable(inv)}
    <div style="text-align:center;margin:26px 0 8px">
      <a href="${link}" style="display:inline-block;background:${prof.accent};color:#fff;text-decoration:none;font-weight:600;padding:13px 28px;border-radius:8px;font-size:15px">View &amp; pay invoice</a>
    </div>
    <p style="text-align:center;font-size:12px;color:#64748b;margin:0 0 18px">Pay by card (Stripe)${inv.pay_etransfer ? ' or Interac e-Transfer' : ''}. You can also download a PDF copy from the link.</p>
    ${inv.notes ? `<p style="font-size:14px;line-height:1.5;border-top:1px solid #f1f5f9;padding-top:14px">${esc(inv.notes).replace(/\n/g, '<br>')}</p>` : ''}
    <p style="font-size:13px;color:#64748b;margin-top:20px">Questions? Just reply to this email.<br>${esc(prof.name)} · ${esc(settings.business_email)}${settings.business_phone ? ' · ' + esc(settings.business_phone) : ''}</p>
    <img src="${pixel}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">`);
  const subject =
    kind === 'reminder'
      ? `${overdue ? 'Overdue: ' : 'Reminder: '}Invoice ${inv.number} from ${prof.name} — ${money(due, inv.currency)}`
      : `Invoice ${inv.number} from ${prof.name} — ${money(due, inv.currency)} due ${fmtDate(inv.due_date)}`;
  const text = `Hi ${first},\n\n${intro.replace(/<[^>]+>/g, '')}\n\nAmount due: ${money(due, inv.currency)}\nDue: ${fmtDate(inv.due_date)}\n\nView and pay: ${link}\n\n${prof.name} — ${prof.tagline}`;
  return { subject, html, text };
}

export function receiptEmail(settings, inv, pay) {
  const prof = profileOf(settings, inv.profile);
  const link = `${settings.base_url}/invoice/?t=${inv.token}&receipt=${encodeURIComponent(pay.receipt_number)}`;
  const balance = inv.total_cents - inv.paid_cents;
  const first = (inv.client_name || '').split(' ')[0] || 'there';
  const html = shell(prof, `
    <p style="margin:0 0 14px;font-size:15px">Hi ${esc(first)},</p>
    <p style="margin:0 0 18px;font-size:15px;line-height:1.5">We've received your payment — thank you! Here is your receipt.</p>
    <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:16px 18px;margin-bottom:18px">
      <div style="font-size:13px;color:#047857;font-weight:600">PAYMENT RECEIVED</div>
      <div style="font-size:28px;font-weight:700;margin:2px 0">${money(pay.amount_cents, inv.currency)}</div>
      <div style="font-size:13px;color:#475569">Receipt ${esc(pay.receipt_number)} · ${fmtDate(pay.received_at)} · ${esc(methodLabel(pay.method))}</div>
    </div>
    ${itemsTable(inv)}
    <p style="font-size:14px;margin-top:16px">${balance > 0 ? `Remaining balance: <b>${money(balance, inv.currency)}</b> (due ${fmtDate(inv.due_date)}).` : '<b>This invoice is paid in full.</b>'}</p>
    <div style="text-align:center;margin:22px 0 8px">
      <a href="${link}" style="display:inline-block;background:${prof.accent};color:#fff;text-decoration:none;font-weight:600;padding:12px 26px;border-radius:8px;font-size:15px">View / download receipt</a>
    </div>
    ${settings.gst_number ? `<p style="font-size:12px;color:#64748b">GST/HST Reg. No. ${esc(settings.gst_number)}</p>` : ''}
    <p style="font-size:13px;color:#64748b;margin-top:16px">${esc(prof.name)} · ${esc(prof.tagline)}<br>${esc(settings.business_email)}</p>`);
  return {
    subject: `Receipt ${pay.receipt_number} — payment received for invoice ${inv.number}`,
    html,
    text: `Hi ${first},\n\nWe've received your payment of ${money(pay.amount_cents, inv.currency)} for invoice ${inv.number}. Receipt: ${pay.receipt_number}.\n\nView or download: ${link}\n\n${prof.name} — ${prof.tagline}`,
  };
}

export const methodLabel = (m) =>
  ({ stripe: 'Card (Stripe)', etransfer: 'Interac e-Transfer', cash: 'Cash', cheque: 'Cheque', bank: 'Bank transfer', other: 'Other' }[m] || m);

/* ---------------- loading + payments ---------------- */
export async function loadInvoice(env, where, val) {
  await ensureInvoiceTables(env);
  return env.DB.prepare(`SELECT * FROM invoices WHERE ${where === 'token' ? 'token' : 'id'}=?`).bind(val).first();
}

export async function recordPayment(env, settings, inv, { amount_cents, method, reference, note, received_at }, request = null) {
  amount_cents = Math.round(Number(amount_cents) || 0);
  if (amount_cents <= 0) return { ok: false, error: 'Amount must be more than zero' };
  if (inv.status === 'void') return { ok: false, error: 'Invoice is void' };
  reference = reference || 'manual-' + uid(8);
  const dup = await env.DB.prepare(`SELECT id FROM inv_payments WHERE reference=?`).bind(reference).first();
  if (dup) return { ok: true, duplicate: true };
  const count = await env.DB.prepare(`SELECT COUNT(*) c FROM inv_payments WHERE invoice_id=?`).bind(inv.id).first();
  const receipt_number = `R-${inv.number}${count.c ? '-' + (count.c + 1) : ''}`;
  const pay = {
    id: uid(12), invoice_id: inv.id, amount_cents, method, reference, note: note || '',
    received_at: received_at || now(), receipt_number,
  };
  const paid = (inv.paid_cents || 0) + amount_cents;
  const full = paid >= inv.total_cents;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO inv_payments(id,invoice_id,amount_cents,method,reference,note,received_at,receipt_number,created_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .bind(pay.id, inv.id, amount_cents, method, reference, pay.note, pay.received_at, receipt_number, now()),
    env.DB.prepare(`UPDATE invoices SET paid_cents=?, status=?, paid_at=COALESCE(?,paid_at), updated_at=? WHERE id=?`)
      .bind(paid, full ? 'paid' : 'partial', full ? now() : null, now(), inv.id),
  ]);
  const fresh = { ...inv, paid_cents: paid, status: full ? 'paid' : 'partial' };
  await logEvent(env, inv.id, 'paid', `${money(amount_cents, inv.currency)} via ${methodLabel(method)} (${receipt_number})`, request);

  // auto receipt
  let receipt = { ok: false };
  if (inv.client_email) {
    const em = receiptEmail(settings, fresh, pay);
    receipt = await sendEmail(env, {
      from: settings.from_email, to: inv.client_email, cc: splitCc(inv.client_cc), reply_to: settings.reply_to, ...em,
    });
    if (receipt.ok) {
      await env.DB.prepare(`UPDATE inv_payments SET receipt_sent_at=? WHERE id=?`).bind(now(), pay.id).run();
      await logEvent(env, inv.id, 'receipt_sent', `${receipt_number} to ${inv.client_email}`);
    } else await logEvent(env, inv.id, 'email_error', 'Receipt: ' + receipt.error);
  }
  await notifyAdmin(env, settings, fresh, 'paid',
    `💰 Payment received: ${money(amount_cents, inv.currency)} via ${methodLabel(method)}`,
    `<p style="font-size:14px">${full ? 'Invoice is now <b>paid in full</b>.' : 'Balance remaining: <b>' + money(inv.total_cents - paid, inv.currency) + '</b>'} Receipt ${esc(receipt_number)} ${receipt.ok ? 'was emailed to the client automatically.' : '<b>could not be emailed</b> — resend from admin.'}</p>`);
  return { ok: true, payment: pay, receipt_sent: !!receipt.ok, invoice: fresh };
}

export const splitCc = (s) => String(s || '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /.+@.+\..+/.test(x));

/* ---------------- Stripe ---------------- */
function form(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v !== null && typeof v === 'object') form(v, key, out);
    else if (v !== undefined) out.push(encodeURIComponent(key) + '=' + encodeURIComponent(v));
  }
  return out.join('&');
}
export async function stripe(env, path, params, method = 'POST') {
  if (!env.STRIPE_SECRET_KEY) throw new Error('Stripe is not configured (STRIPE_SECRET_KEY missing)');
  const r = await fetch('https://api.stripe.com/v1/' + path + (method === 'GET' && params ? '?' + form(params) : ''), {
    method,
    headers: { authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : form(params || {}),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error?.message || 'Stripe error');
  return d;
}

export async function verifyStripeSig(payload, header, secret) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const t = parts.t;
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 600) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return sigs.includes(hex);
}

// Handles a completed Checkout Session (from webhook or return-page confirm).
export async function handleCheckoutSession(env, session, request = null) {
  const invId = session.metadata?.invoice_id || session.client_reference_id;
  if (!invId || session.payment_status !== 'paid') return { ok: false, ignored: true };
  const inv = await loadInvoice(env, 'id', invId);
  if (!inv) return { ok: false, ignored: true };
  const settings = await getSettings(env);
  return recordPayment(env, settings, inv, {
    amount_cents: session.amount_total, method: 'stripe', reference: 'cs:' + session.id,
    note: session.payment_intent ? 'PaymentIntent ' + session.payment_intent : '',
  }, request);
}

/* ---------------- public view ---------------- */
export function publicInvoice(settings, inv, payments) {
  const prof = profileOf(settings, inv.profile);
  return {
    number: inv.number, status: displayStatus(inv), currency: inv.currency,
    issue_date: inv.issue_date, due_date: inv.due_date,
    client: { name: inv.client_name, email: inv.client_email, phone: inv.client_phone, address: inv.client_address },
    items: JSON.parse(inv.items_json || '[]'), taxes: JSON.parse(inv.taxes_json || '[]'),
    discount_cents: inv.discount_cents, subtotal_cents: inv.subtotal_cents, tax_cents: inv.tax_cents,
    total_cents: inv.total_cents, paid_cents: inv.paid_cents, deposit_cents: inv.deposit_cents,
    due_now_cents: inv.status === 'void' ? 0 : amountDueNow(inv),
    notes: inv.notes, terms: inv.terms,
    pay: {
      stripe: !!inv.pay_stripe, etransfer: !!inv.pay_etransfer && !!settings.etransfer_email,
      etransfer_email: inv.pay_etransfer ? settings.etransfer_email : '',
      etransfer_autodeposit: settings.etransfer_autodeposit, etransfer_instructions: settings.etransfer_instructions,
      etransfer_claimed: !!inv.etransfer_claimed_at,
    },
    business: {
      name: prof.name, tagline: prof.tagline, accent: prof.accent, email: settings.business_email,
      phone: settings.business_phone, address: settings.business_address, gst_number: settings.gst_number,
    },
    payments: payments.map((p) => ({ amount_cents: p.amount_cents, method: methodLabel(p.method), received_at: p.received_at, receipt_number: p.receipt_number })),
  };
}
