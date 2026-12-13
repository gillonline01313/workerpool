import { runDueAlerts } from "./_board-alerts.js";
import { boardHome } from "./_board-home.js";
// Host routing for the four job boards. Every other request, including the rest of workerpool.ca, continues as before.
import { dispatchPortal } from "./_jobs.js";

export async function onRequest(context) {
  const response = await route(context);
  if (!response.headers.get("content-type")?.includes("text/html") || typeof HTMLRewriter === "undefined") return response;
  // Remove the retired ticker from every static and generated page, including old NOC pages.
  const headers = new Headers(response.headers);
  for (const key of ["content-length", "content-encoding", "etag", "last-modified"]) headers.delete(key);
  const host = new URL(context.request.url).hostname;
  const publicWorkerPool = /^(www\.)?workerpool\.ca$/.test(host);
  return new HTMLRewriter()
    .on("#hn", { element(element) { element.remove(); } })
    .on('script[src*="/assets/ticker.js"]', { element(element) { element.remove(); } })
    .on("body", { element(element) { if (publicWorkerPool) element.append('<script src="/assets/walkthrough.js?v=2" defer></script>', { html: true }); } })
    .transform(new Response(response.body, { status: response.status, statusText: response.statusText, headers }));
}

async function route(context) {
  if (context.request.method === "POST" && context.env?.JOB_ALERT_ADDRESS && context.waitUntil) {
    const url = new URL(context.request.url);
    if (url.hostname === "workerpool.ca" && ["/api/esign/tick","/api/flights/check"].includes(url.pathname)) {
      context.waitUntil(runDueAlerts(context.env).catch(() => console.error("Job alert queue unavailable")));
    }
  }
  let action;
  try { action = await dispatchPortal(context); }
  catch { return new Response("This page couldn't be loaded.", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } }); }
  if (!action) return context.next();
  if (action instanceof Response) return action;
  if (action.asset && (context.request.method === "GET" || context.request.method === "HEAD") && context.env && context.env.ASSETS) {
    try {
      const url = new URL(context.request.url);
      // Cloudflare answers ".../index.html" and ".../folder" with a redirect to its pretty URL. Passing that redirect
      // on would move the visitor to /portals/<slug>/ on the board's domain, so follow it here and serve the page.
      const get = async (pathname) => {
        url.pathname = pathname;
        let res = await context.env.ASSETS.fetch(new Request(url.toString(), { method: context.request.method, headers: context.request.headers }));
        for (let i = 0; i < 3 && res.status >= 300 && res.status < 400 && res.headers.get("location"); i++) {
          const next = new URL(res.headers.get("location"), url);
          res = await context.env.ASSETS.fetch(new Request(next.toString(), { method: context.request.method, headers: context.request.headers }));
        }
        return res;
      };
      const res = await get(action.asset.path);
      if (res.status < 300) return boardHome(res, context, action.asset.slug);
      if (!/\.[a-z0-9]+$/i.test(action.asset.path)) {
        const res2 = await get(action.asset.path.replace(/\/?$/, "/"));
        if (res2.status < 300) return res2;
      }
    } catch { /* fall through to the normal site */ }
  }
  return context.next();
}
