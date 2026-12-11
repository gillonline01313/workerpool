// Gmail backup copies that failed (see functions/_mailforward.js).
// POST with the admin key and { id, to, error }: the "workerpool-mail" Worker queues a failed forward.
// POST with no key (or GET): re-sends whatever is due. It only does what is due, so the scheduled tick
// (.github/workflows/mail-forward.yml) and anyone else can run it safely.
import { json, isAdmin } from "../../_webmail.js";
import { queueForward, processForwardQueue } from "../../_mailforward.js";

export async function onRequestPost({ request, env }) {
  if (request.headers.get("x-admin-key")) {
    if (!isAdmin(request, env)) return json({ ok: false, error: "unauthorized" }, 401);
    let b = {}; try { b = await request.json(); } catch {}
    if (b && b.id) return json(await queueForward(env, b));
  }
  try { return json({ ok: true, ...(await processForwardQueue(env)) }); }
  catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
}
export const onRequestGet = ({ env }) => processForwardQueue(env).then((r) => json({ ok: true, ...r }), (e) => json({ ok: false, error: String(e) }, 500));
