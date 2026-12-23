import { hashPassword, checkPassword, sha256hex, randomToken } from "./_lib.js";

export const adminSchema = [
  "CREATE TABLE IF NOT EXISTS jn_board_admin (slug TEXT PRIMARY KEY, password TEXT NOT NULL, version TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS jn_board_sessions (digest TEXT PRIMARY KEY, slug TEXT, version TEXT, expires INTEGER)",
  "CREATE TABLE IF NOT EXISTS jn_board_attempts (bucket TEXT PRIMARY KEY, attempts INTEGER, expires INTEGER)"
];

export async function setPassword(env, slug, password) {
  if (typeof password !== "string" || password.trim().length < 14 || password.length > 128 || password === env.ADMIN_KEY)
    return "Use a separate password of 14 to 128 characters.";
  const rows = (await env.DB.prepare("SELECT password FROM jn_board_admin WHERE slug != ?").bind(slug).all()).results;
  for (const row of rows) if (await checkPassword(password,row.password)) return "Choose a unique password.";
  await env.DB.prepare("INSERT OR REPLACE INTO jn_board_admin VALUES (?,?,?)")
    .bind(slug,await hashPassword(password),randomToken()).run();
  return "";
}

export async function boardLogin(env, slug, request, password) {
  const now = Date.now();
  const bucket = await sha256hex(slug + ":" + (request.headers.get("cf-connecting-ip") || "local"));
  await env.DB.prepare("DELETE FROM jn_board_attempts WHERE expires <= ?").bind(now).run();
  const attempt = await env.DB.prepare(`INSERT INTO jn_board_attempts VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts`).bind(bucket,now+900000).first();
  if (attempt.attempts > 8) return { limited:true };
  const row = await env.DB.prepare("SELECT * FROM jn_board_admin WHERE slug=?").bind(slug).first();
  if (!row || typeof password !== "string" || password.length > 128 || !await checkPassword(password,row.password)) return {};
  const token = randomToken();
  await env.DB.prepare("DELETE FROM jn_board_attempts WHERE bucket=?").bind(bucket).run();
  await env.DB.prepare("DELETE FROM jn_board_sessions WHERE expires<=?").bind(now).run();
  await env.DB.prepare("INSERT INTO jn_board_sessions VALUES (?,?,?,?)")
    .bind(await sha256hex(token),slug,row.version,now+4*3600000).run();
  return { token };
}

export async function boardSession(env,slug,request,logout) {
  const token = request.headers.get("x-admin-key");
  if (!token) return false;
  const digest = await sha256hex(token);
  if (logout) return env.DB.prepare("DELETE FROM jn_board_sessions WHERE slug=? AND digest=?").bind(slug,digest).run();
  return env.DB.prepare(`SELECT 1 FROM jn_board_sessions JOIN jn_board_admin USING(slug,version)
    WHERE slug=? AND digest=? AND expires>?`).bind(slug,digest,Date.now()).first();
}

// Deny new network operations until they have an explicit board scope.
export async function boardAllowed(env, slug, route, method, url, body) {
  url.searchParams.set("portal",slug);
  if (method === "GET" && ["overview","jobs","applications","analytics","log","inquiries","plans",
    "export/jobs","export/applications","export/log","export/employers","export/seekers","export/orders"].includes(route)) return true;
  const id = method === "GET" ? url.searchParams.get("id") : body.id;
  if (method === "GET" && route === "ads-pdf" && !id) return true;
  if (typeof id !== "string" || !id) return false;
  if (method === "POST" && route === "inquiry-reply")
    return env.DB.prepare("SELECT id FROM portal_inquiries WHERE id=? AND portal=?").bind(id,slug).first();
  if ((method === "GET" && route === "resume") || (method === "POST" && ["application","application/delete"].includes(route)))
    return env.DB.prepare("SELECT id FROM jn_applications WHERE id=? AND portal_slug=?").bind(id,slug).first();
  if ((method === "GET" && ["ad","ads-pdf"].includes(route)) || (method === "POST" && ["job","moderate","placement","job/delete"].includes(route))) {
    delete body.portals;
    return env.DB.prepare("SELECT id FROM jn_jobs WHERE id=? AND portal_slug=?").bind(id,slug).first();
  }
  return false;
}

export function boardAdminPage(board) {
  return new Response(`<!doctype html>
<html lang="en-CA"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${board.name} · Administration</title>
<style>
*{box-sizing:border-box;min-width:0}
:root{--surface:white;--line:#d9e2eb;--fg:#19283b;--muted:#56667a;--accent:#00675e;--bg:#f4f7fa}
body{background:var(--bg);color:var(--fg);font:15px/1.5 system-ui;margin:auto;max-width:1360px;padding:clamp(12px,3vw,38px)}
body[data-board=youth]{--accent:#4933a5}body[data-board=aboriginal]{--accent:#923e1c}body[data-board=jobsforall]{--accent:#154e92}
header,.wpa-seg,.chat-filters,.wpa-kpis{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
header{margin-bottom:24px}header img{border-radius:12px}h1{font-size:clamp(16px,3vw,24px);margin:0 auto 0 0}
button,input,select,textarea{font:inherit;padding:9px 13px;border-radius:10px;border:1px solid var(--line);background:white;color:inherit;max-width:100%}
a,button{color:var(--accent);font-weight:600;cursor:pointer}
button:hover,button[aria-pressed=true],form#login button{color:white;background:var(--accent)}
#login{margin:10vh auto;max-width:415px}#login input,#login button{width:100%;margin:10px 0}
.wpa-card,.wpa-kpi,dialog{background:white;padding:clamp(13px,2vw,24px);border:1px solid var(--line);border-radius:16px;margin-bottom:14px;overflow:auto}
dialog{margin:auto;color:inherit;width:min(95vw,1050px)}dialog::backdrop{background:#13223880}
h3,h2{margin:0 0 10px}.sub,small,.wpa-empty{color:var(--muted)}
.wpa-kpi{flex:1 1 130px}.wpa-kpi>*{display:block}.wpa-kpi b{font-size:25px}
.wpa-tbl{overflow:auto}table{width:100%;border-collapse:collapse;font-size:14px;text-align:left}
td,th{padding:10px;border-bottom:1px solid var(--line);vertical-align:top}th{background:var(--bg)}
.wpa-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}.wide{grid-column:1/-1}
.wpa-row{display:grid;grid-template-columns:45% 1fr auto;gap:9px;align-items:center;margin:6px 0;overflow-wrap:anywhere}
.wpa-row i{display:block;height:9px;background:var(--accent);border-radius:8px}
@media(max-width:720px){.wpa-grid{display:block}form[style*="grid"]{grid-template-columns:1fr!important}}
</style></head>
<body data-board="${board.slug}">
<header><img src="/assets/boards/workerpool.webp" width="42" height="42" alt="WorkerPool"><h1>${board.name}</h1><a href="/">View board</a><button id="exit" hidden>Sign out</button></header>
<form class="wpa-card" id="login"><h2>Board administration</h2>
<input type="hidden" name="username" value="${board.slug}" autocomplete="username">
<label>Admin password<input type="password" name="password" required autocomplete="current-password" maxlength="128"></label>
<button>Sign in</button><div role="alert"></div></form>
<main></main>
<script src="/assets/find.js?v=1"></script>
<script src="/admin/jobs.js?v=11"></script>
<script>
const form=document.querySelector("#login"), exit=document.querySelector("#exit"), main=document.querySelector("main");
form.onsubmit=async event=>{
  event.preventDefault();
  const button=form.querySelector("button");
  button.disabled=true;
  try {
    const response=await fetch("/api/jobs/admin/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:form.elements.password.value})});
    const data=await response.json();
    if(!data.token)throw Error(data.error || "Sign in failed.");
    form.reset();
    form.hidden=true;
    exit.hidden=false;
    exit.onclick=async()=>{
      main.replaceChildren();
      try{await fetch("/api/jobs/admin/logout",{method:"POST",headers:{"x-admin-key":data.token}})}
      finally{location.reload()}
    };
    setTimeout(()=>location.reload(),4*3600000);
    await WPJobs.load(data.token,main);
  }catch(error){form.querySelector("[role=alert]").textContent=error.message}
  finally{button.disabled=false}
};
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});
</script></body></html>
`, {headers:{"content-type":"text/html;charset=utf-8","cache-control":"no-store","x-robots-tag":"noindex","x-frame-options":"DENY"}});
}
