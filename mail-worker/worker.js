// WorkerPool Mail — Email Worker (paste this whole file into a Cloudflare Worker named "workerpool-mail").
// Cloudflare Email Routing hands every email for @workerpool.ca to this Worker, and the same Worker can
// receive the four job-board mailboxes (info@newcomerjobspool.ca, info@youthjobspool.ca,
// info@aboriginaljobspool.ca, info@jobsforallpool.ca). Point each domain's catch-all (or info@ rule)
// at this Worker. The envelope recipient is stored as the mailbox, so admin → Mail can filter by it.
// It saves a copy into WorkerPool Mail and, if you set FORWARD_TO, also forwards a backup copy to your Gmail.
//
// Worker settings → Variables and Secrets:
//   ADMIN_KEY   (Secret)  the same admin key as the website
//   FORWARD_TO  (Text, optional)  e.g. yourname@gmail.com — must be a verified destination in Email Routing
//   SITE_URL    (Text, optional)  default https://workerpool.ca
// Email Routing → Routing rules → Catch-all address → Action "Send to a Worker" → workerpool-mail.
//
// Gmail copies:
// - Partner firm ↔ client messages (c-TOKEN@ / f-TOKEN@workerpool.ca) are routed by the website and never forwarded.
// - Every email to info@ (and any other address) is forwarded.
// - eSign "<name> signed: <document>" notices from noreply@ to admin@ are NOT forwarded: they stay in
//   WorkerPool Mail and come as Telegram alerts. "Completed:" and every other email still are. This keeps bursts of
//   eSign mail from tripping Gmail's rate limit for workerpool.ca (421 4.7.28).
// - If Gmail turns a copy down (e.g. that rate limit), the website queues it and re-sends it later
//   (/api/mail/forward-retry, functions/_mailforward.js), so nothing is silently lost.

const SKIP_FORWARD = [
  { from: "noreply@workerpool.ca", to: "admin@workerpool.ca", subject: /^[^:\r\n]{1,120} signed: /i },
];

export default {
  async email(message, env, ctx) {
    const site = (env.SITE_URL || "https://workerpool.ca").replace(/\/$/, "");
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
    let saved = false, savedId = "", routed = false, error = "";
    for (let attempt = 0; attempt < 3 && !saved; attempt++) {
      try {
        const r = await fetch(site + "/api/mail/inbound", {
          method: "POST",
          headers: { "x-admin-key": env.ADMIN_KEY || "", "x-envelope-to": message.to, "x-envelope-from": message.from, "content-type": "message/rfc822", "user-agent": "WorkerPool Mail worker" },
          body: raw,
        });
        saved = r.ok;
        if (saved) { try { const j = (await r.json()) || {}; savedId = j.id || ""; routed = !!j.routed; } catch {} }
        else error = r.status + " " + (await r.text()).slice(0, 200);
      } catch (e) { error = String(e); }
      if (!saved) await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
    const from = String(message.from || "").toLowerCase(), to = String(message.to || "").toLowerCase();
    const subject = message.headers.get("subject") || "";
    // Only skip when the email is safely saved in WorkerPool Mail.
    // Partner firm ↔ client messages (c-…@ / f-…@) are private to the firm: never forwarded to the admin's Gmail.
    const privateAddr = /^(c|f)-[a-z0-9_-]{20,40}@workerpool\.ca$/i.test(to);   // even if saving failed
    const skip = privateAddr || saved && (routed || SKIP_FORWARD.some((r) => r.from === from && r.to === to && r.subject.test(subject)));
    const backups = skip ? [] : (env.FORWARD_TO || "").split(/[,\s]+/).filter(Boolean);
    for (const dest of backups) {
      try { await message.forward(dest); }
      catch (e) {
        console.error("forward failed", dest, String(e));
        if (savedId) {   // queue a later re-send from the saved copy
          try {
            await fetch(site + "/api/mail/forward-retry", {
              method: "POST",
              headers: { "x-admin-key": env.ADMIN_KEY || "", "content-type": "application/json", "user-agent": "WorkerPool Mail worker" },
              body: JSON.stringify({ id: savedId, to: dest, error: String(e).slice(0, 400) }),
            });
          } catch (e2) { console.error("could not queue re-send", String(e2)); }
        }
      }
    }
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
