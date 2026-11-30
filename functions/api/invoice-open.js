// 1x1 tracking pixel embedded in invoice emails -> "client opened the email"
import { ensureInvoiceTables, getSettings, loadInvoice, logEvent, notifyAdmin, now } from './_invoice-lib.js';

const GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0));

export async function onRequestGet({ request, env, waitUntil }) {
  const t = new URL(request.url).searchParams.get('t') || '';
  const work = (async () => {
    try {
      await ensureInvoiceTables(env);
      const inv = await loadInvoice(env, 'token', t);
      if (!inv || inv.status === 'draft' || inv.status === 'void') return;
      // Ignore the burst of image fetches right after sending (spam scanners)
      if (inv.sent_at && Date.now() - Date.parse(inv.sent_at) < 15000) return;
      const first = !inv.opened_at;
      if (first) await env.DB.prepare(`UPDATE invoices SET opened_at=? WHERE id=?`).bind(now(), inv.id).run();
      await logEvent(env, inv.id, 'opened', 'Invoice email opened', request);
      if (inv.status !== 'paid') {
        const settings = await getSettings(env);
        await notifyAdmin(env, settings, inv, 'opened', first ? '📬 Client opened your invoice email' : '📬 Client re-opened your invoice email', '', request);
      }
    } catch (e) { /* never break the image */ }
  })();
  if (waitUntil) waitUntil(work); else await work;
  return new Response(GIF, { headers: { 'content-type': 'image/gif', 'cache-control': 'no-store, no-cache, must-revalidate, private', pragma: 'no-cache' } });
}
