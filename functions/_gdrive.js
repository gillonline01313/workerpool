// Google Drive for the admin AND for each partner firm: every account connects its own Google Drive once
// (row "main" = WorkerPool admin, "p:<firm id>" = a partner firm; forAccount() picks one). (OAuth, scope drive.file: WorkerPool
// can only see and change the files and folders it creates itself, nothing else in the Drive).
// Used by Intake forms → "Send to Google Drive", which copies a client's answers and documents into
// "WorkerPool Client Files/<client> - <form> - <date>" so Claude (connected to the same Drive) can build the file.
//
// Setup (one time): a Google Cloud OAuth client of type "Web application" with redirect URI
//   https://workerpool.ca/api/gdrive/callback
// and the Cloudflare secrets GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET.
const SCOPE = "https://www.googleapis.com/auth/drive.file openid email";
// Optional, asked only when the admin first adds a whole folder in Final review: read-only access so WorkerPool can
// list and read the files inside a folder picked in the Google Picker (drive.file alone gives the folder, not its files).
const READ_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
export const ROOT_NAME = "WorkerPool Client Files";
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const redirect = (env) => (env.SITE_URL || "https://workerpool.ca") + "/api/gdrive/callback";
// Which connected Drive a call uses: env.__gdk ("main" by default). forAccount(env, k) gives an env for account k.
const kOf = (env) => (env && env.__gdk) || "main";
export const forAccount = (env, k) => { const e = Object.create(env); e.__gdk = k || "main"; return e; };
export const driveReady = (env) => !!(env.GDRIVE_CLIENT_ID && env.GDRIVE_CLIENT_SECRET);

async function sign(env, s) {
  const k = await crypto.subtle.importKey("raw", enc.encode("gdrive|" + (env.ADMIN_KEY || "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(s))).slice(0, 40);
}
export async function ensureDriveTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS gdrive_auth (k TEXT PRIMARY KEY, refresh TEXT, email TEXT, root_id TEXT, connected TEXT)`).run();
  try { await env.DB.prepare(`ALTER TABLE gdrive_auth ADD COLUMN scopes TEXT`).run(); } catch (e) { /* already there */ }
}
export async function authUrl(env, opts = {}) {
  const exp = Date.now() + 15 * 60000, k = kOf(env), state = `${exp}.${k}.${await sign(env, "state|" + exp + "|" + k)}`;
  const q = new URLSearchParams({ client_id: env.GDRIVE_CLIENT_ID, redirect_uri: redirect(env), response_type: "code", scope: opts.folders ? SCOPE + " " + READ_SCOPE : SCOPE,
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + q;
}
// The account the sign-in was for, or null when the state is wrong or expired.
export async function checkState(env, state) {
  const [exp, k, sig] = String(state || "").split(".");
  return !!exp && !!k && +exp > Date.now() && sig === (await sign(env, "state|" + exp + "|" + k)) ? k : null;
}
async function token(env, body) {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GDRIVE_CLIENT_ID, client_secret: env.GDRIVE_CLIENT_SECRET, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error("Google: " + [j.error, j.error_description].filter(Boolean).join(" – ") || r.status); e.code = j.error || ""; throw e; }
  return j;
}
export async function finishAuth(env, code) {
  let j;
  try { j = await token(env, { code, grant_type: "authorization_code", redirect_uri: redirect(env) }); }
  catch (e) {
    // The same sign-in link opened twice (browser preload, refresh): Google refuses the second use. If the first worked, say so.
    if (e.code === "invalid_grant") {
      await ensureDriveTable(env);
      const r = await env.DB.prepare(`SELECT email, connected FROM gdrive_auth WHERE k = ?1 AND refresh IS NOT NULL`).bind(kOf(env)).first();
      if (r && Date.now() - Date.parse(r.connected) < 10 * 60000) return r.email;
      throw new Error("Google said this sign-in code was already used or has expired (invalid_grant). Go back to the admin and press Connect Google Drive once more, then finish signing in within a few minutes.");
    }
    if (e.code === "invalid_client" || e.code === "unauthorized_client") throw new Error("Google didn't accept the Client ID or Client secret (" + e.code + "). Check GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET in Cloudflare (no spaces), redeploy, and connect again.");
    if (e.code === "redirect_uri_mismatch") throw new Error("The redirect URI in Google Cloud must be exactly https://workerpool.ca/api/gdrive/callback (redirect_uri_mismatch).");
    throw e;
  }
  if (!j.refresh_token) throw new Error("Google didn't give a lasting sign-in. Remove WorkerPool from your Google account's third-party access and connect again.");
  let email = "";
  try { email = JSON.parse(atob(j.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email || ""; } catch (e) {}
  await ensureDriveTable(env);
  // Same Google account connecting again (e.g. adding folder access): keep the existing "WorkerPool Client Files" folder.
  await env.DB.prepare(`INSERT INTO gdrive_auth (k, refresh, email, root_id, connected, scopes) VALUES (?5, ?1, ?2, NULL, ?3, ?4)
    ON CONFLICT(k) DO UPDATE SET refresh = excluded.refresh, root_id = CASE WHEN gdrive_auth.email = excluded.email THEN gdrive_auth.root_id ELSE NULL END,
    email = excluded.email, connected = excluded.connected, scopes = excluded.scopes`).bind(j.refresh_token, email, new Date().toISOString(), j.scope || "", kOf(env)).run();
  caches.delete(kOf(env)); cached = null;
  return email;
}
export async function driveStatus(env) {
  await ensureDriveTable(env);
  const r = await env.DB.prepare(`SELECT email, connected FROM gdrive_auth WHERE k = ?1 AND refresh IS NOT NULL`).bind(kOf(env)).first();
  return { ready: driveReady(env), connected: !!r, email: r ? r.email : "", since: r ? r.connected : null };
}
export async function disconnect(env) {
  await ensureDriveTable(env);
  const r = await env.DB.prepare(`SELECT refresh FROM gdrive_auth WHERE k = ?1`).bind(kOf(env)).first();
  if (r && r.refresh) await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(r.refresh), { method: "POST" }).catch(() => {});
  await env.DB.prepare(`DELETE FROM gdrive_auth WHERE k = ?1`).bind(kOf(env)).run();
  caches.delete(kOf(env)); cached = null;
}
const caches = new Map();   // one access token per connected account
let cached = null;
async function access(env) {
  cached = caches.get(kOf(env)) || null;
  if (cached && cached.exp > Date.now() + 60000) return cached.t;
  await ensureDriveTable(env);
  const r = await env.DB.prepare(`SELECT refresh FROM gdrive_auth WHERE k = ?1`).bind(kOf(env)).first();
  if (!r || !r.refresh) throw new Error(kOf(env) === "main" ? "Google Drive isn't connected. Connect it at the top of Intake forms." : "Your firm's Google Drive isn't connected. Connect it under Account.");
  let j;
  try { j = await token(env, { refresh_token: r.refresh, grant_type: "refresh_token" }); }
  catch (e) { throw new Error(/invalid_grant/i.test(e.message) ? "The Google Drive sign-in expired or was removed. Connect Google Drive again." : e.message); }
  cached = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, scope: j.scope || "" };
  caches.set(kOf(env), cached);
  return cached.t;
}
async function api(env, method, path, body, extraHeaders) {
  const r = await fetch("https://www.googleapis.com/drive/v3/" + path, { method,
    headers: { Authorization: "Bearer " + (await access(env)), ...(body ? { "content-type": "application/json" } : {}), ...(extraHeaders || {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Google Drive: " + ((j.error && j.error.message) || r.status));
  return j;
}
const FOLDER = "application/vnd.google-apps.folder";
// For Final review → "Add from Google Drive": a short-lived access token for the Google Picker in the admin's browser.
// With the drive.file scope, WorkerPool can read only the files the admin picks (plus the folders it made itself).
// GDRIVE_API_KEY: a browser API key with the Google Picker API enabled. GDRIVE_APP_ID: the Cloud project number
// (taken from the start of GDRIVE_CLIENT_ID when not set).
export async function pickerConfig(env) {
  const appId = env.GDRIVE_APP_ID || (String(env.GDRIVE_CLIENT_ID || "").match(/^(\d+)-/) || [])[1] || "";
  const token = await access(env);
  let root = "";
  try { const r = await env.DB.prepare(`SELECT root_id FROM gdrive_auth WHERE k = ?1`).bind(kOf(env)).first(); root = (r && r.root_id) || ""; } catch (e) {}
  const folders = !!(cached && cached.scope.split(/\s+/).some((x) => x === READ_SCOPE || x === "https://www.googleapis.com/auth/drive"));
  return { token, apiKey: env.GDRIVE_API_KEY || "", appId, root, folders, expires: cached ? cached.exp : Date.now() + 3000000 };
}
export async function rootFolder(env) {
  await ensureDriveTable(env);
  const r = await env.DB.prepare(`SELECT root_id FROM gdrive_auth WHERE k = ?1`).bind(kOf(env)).first();
  if (r && r.root_id) {
    try { const f = await api(env, "GET", `files/${r.root_id}?fields=id,trashed`); if (!f.trashed) return r.root_id; } catch (e) {}
  }
  const f = await api(env, "POST", "files?fields=id", { name: ROOT_NAME, mimeType: FOLDER });
  await env.DB.prepare(`UPDATE gdrive_auth SET root_id = ?1 WHERE k = ?2`).bind(f.id, kOf(env)).run();
  return f.id;
}
export const makeFolder = (env, name, parent) => api(env, "POST", "files?fields=id,webViewLink", { name, mimeType: FOLDER, parents: [parent] });
export async function folderAlive(env, id) {
  try { const f = await api(env, "GET", `files/${encodeURIComponent(id)}?fields=id,trashed,webViewLink`); return f.trashed ? null : f; } catch (e) { return null; }
}
// One file or folder, or null when it's gone (or was never WorkerPool's). Any other problem (sign-in expired, Google busy)
// is an error, so nothing is made twice because of a hiccup.
export async function driveFile(env, id) {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,size,trashed,webViewLink`, { headers: { Authorization: "Bearer " + (await access(env)) } });
  if (r.status === 404) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Google Drive: " + ((j.error && j.error.message) || r.status));
  return j;
}
// Resumable upload: works for any size, two requests per file.
export async function upload(env, parent, name, type, bytes) {
  const start = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", { method: "POST",
    headers: { Authorization: "Bearer " + (await access(env)), "content-type": "application/json; charset=UTF-8", "x-upload-content-type": type || "application/octet-stream" },
    body: JSON.stringify({ name, parents: [parent] }) });
  if (!start.ok) { const j = await start.json().catch(() => ({})); throw new Error("Google Drive: " + ((j.error && j.error.message) || start.status)); }
  const put = await fetch(start.headers.get("location"), { method: "PUT", headers: { "content-type": type || "application/octet-stream" }, body: bytes });
  const j = await put.json().catch(() => ({}));
  if (!put.ok) throw new Error("Google Drive upload: " + ((j.error && j.error.message) || put.status));
  return j.id;
}
