// Automatic payment reminders. Called every 3 hours by .github/workflows/esign.yml.
// Safe to call by anyone: it only sends reminders that are due, and each invoice is spaced by the reminder settings.
import { json, ensureInvoiceTables, getSettings, invoiceEmail, sendEmail, splitCc, logEvent, now } from './_invoice-lib.js';

export async function onRequestPost({ request, env }) {
  await ensureInvoiceTables(env);
  const s = await getSettings(env);
  if (!s.auto_reminders) return json({ ok: true, skipped: 'auto reminders off' });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' });
  const r = await env.DB.prepare(`SELECT * FROM invoices WHERE status IN ('sent','partial') AND paid_cents < total_cents AND client_email<>''`).all();
  let sent = 0;
  for (const inv of r.results) {
    if ((inv.reminders || 0) >= (Number(s.max_reminders) || 4)) continue;
    const daysToDue = Math.round((Date.parse(inv.due_date) - Date.parse(today)) / 864e5);
    const sinceLast = inv.last_reminder_at ? (Date.now() - Date.parse(inv.last_reminder_at)) / 864e5 : Infinity;
    const sinceSent = inv.sent_at ? (Date.now() - Date.parse(inv.sent_at)) / 864e5 : Infinity;
    let go = false;
    if (daysToDue >= 0 && daysToDue <= Number(s.remind_before_days) && !inv.last_reminder_at && sinceSent > 1) go = true;
    if (daysToDue < 0 && sinceLast >= (Number(s.remind_every_days_overdue) || 5) - 0.1) go = true;
    if (!go) continue;
    const em = invoiceEmail(s, inv, 'reminder');
    const res = await sendEmail(env, { from: s.from_email, to: inv.client_email, cc: splitCc(inv.client_cc), reply_to: s.reply_to, ...em });
    if (res.ok) {
      await env.DB.prepare(`UPDATE invoices SET last_reminder_at=?, reminders=COALESCE(reminders,0)+1 WHERE id=?`).bind(now(), inv.id).run();
      await logEvent(env, inv.id, 'reminder_sent', `Automatic reminder to ${inv.client_email}`);
      sent++;
    }
  }
  return json({ ok: true, reminded: sent });
}
