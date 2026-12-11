// Receives every email sent to @workerpool.ca from the "workerpool-mail" Email Worker (mail-worker/worker.js).
// The Worker posts the raw message with the ADMIN_KEY so nobody else can inject mail.
import { json, isAdmin, storeInbound } from "../../_webmail.js";

export async function onRequestPost({ request, env, waitUntil }) {
  if (!isAdmin(request, env)) return json({ ok: false, error: "unauthorized" }, 401);
  // Each new email also re-sends any Gmail copies that are due (failed forwards, see _mailforward.js).
  try { const p = import("../../_mailforward.js").then((m) => m.processForwardQueue(env, 3)).catch(() => {}); if (waitUntil) waitUntil(p); } catch {}
  const raw = new Uint8Array(await request.arrayBuffer());
  if (!raw.length) return json({ ok: false, error: "empty" }, 400);
  if (raw.length > 30 * 1024 * 1024) return json({ ok: false, error: "too large" }, 413);
  try {
    const r = await storeInbound(env, raw, request.headers.get("x-envelope-to") || "", request.headers.get("x-envelope-from") || "");
    return json({ ok: true, ...r });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e) }, 500);
  }
}
// GET lets the Worker (and you) check the connection: /api/mail/inbound with the admin key header
export async function onRequestGet({ request, env }) {
  return json({ ok: isAdmin(request, env), service: "WorkerPool Mail inbound" }, isAdmin(request, env) ? 200 : 401);
}
