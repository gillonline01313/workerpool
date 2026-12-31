import { runDueAlerts } from "./_board-alerts.js";
import { boardHome } from "./_board-home.js";
// Host routing for the four job boards. Every other request, including the rest of workerpool.ca, continues as before.
import { dispatchPortal } from "./_jobs.js";
import { fastDb } from "./_dbfast.js";
import { wantsLog, logPortal } from "./_firm_log.js";
import { portalFromHost } from "../assets/job-check.js";

export async function onRequest(context) {
  if (context.env && context.env.DB) context.env.DB = fastDb(context.env.DB);   // table and column checks answered from one query
  const response = await route(context);
  // partner firms' portal: what they did and any error, for admin → Partners → Activity
  if (context.env && context.env.DB && context.waitUntil && wantsLog(context.request)) context.waitUntil(logPortal(context.request, context.env, response.status >= 400 ? response.clone() : response).catch(() => {}));
  if (!response.headers.get("content-type")?.includes("text/html") || typeof HTMLRewriter === "undefined") return response;
  // Remove the retired ticker from every static and generated page, including old NOC pages.
  const headers = new Headers(response.headers);
  for (const key of ["content-length", "content-encoding", "etag", "last-modified"]) headers.delete(key);
  const host = new URL(context.request.url).hostname;
  const publicWorkerPool = /^(www\.)?workerpool\.ca$/.test(host);
  const path = new URL(context.request.url).pathname;
  // A slim "WorkerPool home · My services" bar at the top of every workerpool.ca page except the home page itself and admin
  // A one-time secure link (/drop/) gets no added bar or script: the page is only what the visitor was sent.
  const drop = /^\/drop(\/|$)/.test(path);
  const homeBar = publicWorkerPool && !drop && (response.status < 400 || response.status === 404) && path !== "/" && path !== "/index.html" && !/^\/(admin|api|portals|account)(\/|$)/.test(path);
  return new HTMLRewriter()
    .on("#hn", { element(element) { element.remove(); } })
    .on('script[src*="/assets/ticker.js"]', { element(element) { element.remove(); } })
    .on("body", { element(element) {
      if (homeBar) element.prepend(HOME_BAR, { html: true });
      if (publicWorkerPool && !drop) element.append('<script src="/assets/walkthrough.js?v=3" defer></script>', { html: true });
    } })
    .transform(new Response(response.body, { status: response.status, statusText: response.statusText, headers }));
}

// Inline styles only: some pages (e.g. /card/) allow inline styles but no stylesheet files.
const HOME_BAR = '<nav id="wp-homebar" aria-label="WorkerPool"><style>#wp-homebar{flex:none;display:flex;justify-content:space-between;align-items:center;gap:12px;max-width:1100px;margin:0 auto 10px;padding:8px 2px;font:600 13px/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;border-bottom:1px solid rgba(63,122,114,.18)}#wp-homebar a{color:#3f7a72;text-decoration:none;display:inline-flex;align-items:center;gap:6px;padding:4px 2px}#wp-homebar a:hover{text-decoration:underline}@media (prefers-color-scheme:dark){#wp-homebar a{color:#7fbcb2}}@media print{#wp-homebar{display:none}}</style><a href="/"><svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>WorkerPool home</a><a href="/account/">My services</a></nav>';

async function faviconResponse(context) {
  const url = new URL(context.request.url);
  if (url.pathname !== "/favicon.ico" && url.pathname !== "/favicon-ca.ico") return null;
  if (context.request.method !== "GET" && context.request.method !== "HEAD") return null;
  const portal = portalFromHost(url.hostname);
  const asset = portal || url.pathname === "/favicon-ca.ico" ? "/assets/favicon-ca.ico" : "/favicon.ico";
  if (!context.env?.ASSETS) return null;
  const file = await context.env.ASSETS.fetch(new URL(asset, url.origin));
  if (!file.ok) return null;
  const headers = new Headers(file.headers);
  headers.set("content-type", "image/x-icon");
  headers.set("cache-control", "public, max-age=86400");
  return new Response(context.request.method === "HEAD" ? null : file.body, { status: 200, headers });
}

async function route(context) {
  const icon = await faviconResponse(context);
  if (icon) return icon;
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
