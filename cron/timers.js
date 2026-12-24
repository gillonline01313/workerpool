// Cloudflare Worker "workerpool-timers", Cron Trigger "* * * * *": every minute asks the site to send the deadline alerts
// that are due (Admin → Important Timelines, functions/_timers.js). It holds no keys and no data.
export default {
  async scheduled(event, env, ctx) {
    const r = await fetch("https://workerpool.ca/api/timers/tick", { method: "POST", headers: { "user-agent": "WorkerPool timers tick" } });
    if (!r.ok) throw new Error("tick answered " + r.status);
  },
  async fetch() { return new Response("Not found", { status: 404 }); },
};
