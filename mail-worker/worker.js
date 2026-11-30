// WorkerPool Mail — Email Worker (paste this whole file into a Cloudflare Worker named "workerpool-mail").
// Cloudflare Email Routing hands every email for @workerpool.ca to this Worker; it saves a copy into
// WorkerPool Mail (admin → Mail) and, if you set FORWARD_TO, also forwards a backup copy to your Gmail.
//
// Worker settings → Variables and Secrets:
//   ADMIN_KEY   (Secret)  the same admin key as the website
//   FORWARD_TO  (Text, optional)  e.g. yourname@gmail.com — must be a verified destination in Email Routing
//   SITE_URL    (Text, optional)  default https://workerpool.ca
// Email Routing → Routing rules → Catch-all address → Action "Send to a Worker" → workerpool-mail.

export default {
  async email(message, env, ctx) {
    const site = (env.SITE_URL || "https://workerpool.ca").replace(/\/$/, "");
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
    let saved = false, error = "";
    for (let attempt = 0; attempt < 3 && !saved; attempt++) {
      try {
        const r = await fetch(site + "/api/mail/inbound", {
          method: "POST",
          headers: { "x-admin-key": env.ADMIN_KEY || "", "x-envelope-to": message.to, "x-envelope-from": message.from, "content-type": "message/rfc822", "user-agent": "WorkerPool Mail worker" },
          body: raw,
        });
        saved = r.ok; if (!saved) error = r.status + " " + (await r.text()).slice(0, 200);
      } catch (e) { error = String(e); }
      if (!saved) await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
    const backups = (env.FORWARD_TO || "").split(/[,\s]+/).filter(Boolean);
    for (const to of backups) { try { await message.forward(to); } catch (e) { console.error("forward failed", to, String(e)); } }
    if (!saved) {
      console.error("WorkerPool Mail: could not save message for", message.to, error);
      // Not stored and no backup copy: bounce it so the sender knows it did not arrive.
      if (!backups.length) message.setReject("Mailbox temporarily unavailable, please resend later");
    }
  },
  async fetch(request, env) {
    const site = (env.SITE_URL || "https://workerpool.ca").replace(/\/$/, "");
    const r = await fetch(site + "/api/mail/inbound", { headers: { "x-admin-key": env.ADMIN_KEY || "" } }).catch(() => null);
    const ok = r && r.ok;
    return new Response(ok ? "WorkerPool Mail worker is connected to the website ✓" : "WorkerPool Mail worker can't reach the website — check ADMIN_KEY matches the site's admin key.", { status: ok ? 200 : 500, headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};
