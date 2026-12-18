// Google Drive connection for the admin, or for a signed-in partner firm (its own Drive; see functions/_gdrive.js).
// The routes below take x-admin-key (WorkerPool's Drive) or the firm's portal sign-in (that firm's Drive).
//   GET  /api/gdrive/status      (x-admin-key) → { ready, connected, email }
//   POST /api/gdrive/start       (x-admin-key) → { url }: Google sign-in page (?folders=1 adds read-only access for whole folders)
//   GET  /api/gdrive/callback    ← Google sends the admin back here
//   POST /api/gdrive/disconnect  (x-admin-key)
//   POST /api/gdrive/picker      (x-admin-key) → { token, apiKey, appId, root }: for the Google Picker (Final review)
import { json } from "../../_lib.js";
import { driveReady, authUrl, checkState, finishAuth, driveStatus, disconnect, pickerConfig, forAccount } from "../../_gdrive.js";
import { scopeOf } from "../../_scope.js";

function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const page = (title, text, ok, back = "/admin/") => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font-family:system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;color:#1b2628"><h2 style="color:${ok ? "#24613d" : "#b42318"}">${title}</h2><p>${text}</p>
<p><a href="${back}" style="color:#3f7a72;font-weight:600">${back === "/admin/" ? "Back to WorkerPool admin" : "Back to your partner portal"}</a></p>${ok ? `<script>try{window.opener&&window.opener.postMessage("gdrive-connected",location.origin)}catch(e){}setTimeout(()=>{try{window.close()}catch(e){}},2500)</script>` : ""}</body>`,
  { status: ok ? 200 : 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
const escH = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function onRequest({ request, env, params }) {
  const route = (params.path || []).join("/"), url = new URL(request.url);
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  if (route === "callback" && request.method === "GET") {
    if (url.searchParams.get("error")) return page("Google Drive not connected", "Google sign-in was cancelled. Nothing changed.", false);
    const k = await checkState(env, url.searchParams.get("state")), back = k && k !== "main" ? "/partners/" : "/admin/";
    if (!k) return page("Link expired", "This sign-in link expired. Press Connect Google Drive again.", false);
    try { const email = await finishAuth(forAccount(env, k), url.searchParams.get("code") || ""); return page("Google Drive connected", `WorkerPool can now save client folders into <b>${escH(email || "your Google Drive")}</b>, inside a folder called "WorkerPool Client Files". It can't see anything else in your Drive. You can close this tab.`, true, back); }
    catch (e) { return page("Google Drive not connected", escH(e.message), false, back); }
  }
  const sc = await scopeOf(request, env);
  if (!sc) return json({ ok: false, error: "Sign in again: your session ended." }, 401);
  env = forAccount(env, sc.admin ? "main" : "p:" + sc.pid);   // the firm's own Drive, never WorkerPool's
  try {
    if (route === "status" && request.method === "GET") return json({ ok: true, ...(await driveStatus(env)) });
    if (route === "start" && request.method === "POST") {
      if (!driveReady(env)) return json({ ok: false, error: "Google Drive isn't set up yet: add GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET in Cloudflare." }, 503);
      return json({ ok: true, url: await authUrl(env, { folders: url.searchParams.get("folders") === "1" }) });
    }
    if (route === "disconnect" && request.method === "POST") { await disconnect(env); return json({ ok: true }); }
    if (route === "picker" && request.method === "POST") {
      if (!driveReady(env)) return json({ ok: false, error: "Google Drive isn't set up yet: add GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET in Cloudflare." }, 503);
      return json({ ok: true, ...(await pickerConfig(env)) });
    }
  } catch (e) { return json({ ok: false, error: String(e.message || e) }, 502); }
  return json({ ok: false, error: "Not found" }, 404);
}
