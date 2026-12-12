// Host routing for the four job boards. Every other request, including the rest of workerpool.ca, continues as before.
import { dispatchPortal } from "./_jobs.js";

export async function onRequest(context) {
  let action;
  try { action = await dispatchPortal(context); }
  catch { return new Response("This page couldn't be loaded.", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } }); }
  if (!action) return context.next();
  if (action instanceof Response) return action;
  if (action.asset && (context.request.method === "GET" || context.request.method === "HEAD") && context.env && context.env.ASSETS) {
    try {
      const url = new URL(context.request.url);
      url.pathname = action.asset.path;
      const res = await context.env.ASSETS.fetch(new Request(url.toString(), context.request));
      if (res.status !== 404) return res;
      if (!/\.[a-z0-9]+$/i.test(action.asset.path)) {
        url.pathname = action.asset.path.replace(/\/?$/, "/index.html");
        const res2 = await context.env.ASSETS.fetch(new Request(url.toString(), context.request));
        if (res2.status !== 404) return res2;
      }
    } catch { /* fall through to the normal site */ }
  }
  return context.next();
}
