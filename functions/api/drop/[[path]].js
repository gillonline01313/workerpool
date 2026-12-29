// Secure drop API (functions/_drop.js explains what is kept). Ids travel in the request body, never in an address.
//   POST peek {id}         → { pass, expires, left }   doesn't open it, so link previews can't use it up
//   POST open {id, auth}   → the encrypted contents, once, already deleted here when they are sent
//   admin (x-admin-key only; partner firms can't use it):
//   POST admin/create?hours=N&pass=0|1   headers x-drop-id and x-drop-auth (SHA-256 of the id and of
//        the proof key); body: encrypted contents → { row, expires, base }. base = where links open: the DROP_ORIGIN variable
//        (a neutral address that shows no company name, see README), or /drop/ on this site when it isn't set
//   GET  admin/list · POST admin/cancel {id: row id} · GET admin/rcics
import { json, readJson, sha256hex } from "../../_lib.js";
import { scopeOf } from "../../_scope.js";
import { rcicList } from "../../_rcic.js";
import { dropTable, endDrop, eraseDrop, sweepDrops, objKey } from "../../_drop.js";

const MAX = 26 * 1024 * 1024, TRIES = 5, HOURS = [1, 24, 72, 168];
const out = (o, s) => { const r = json(o, s); r.headers.set("cache-control", "no-store"); return r; };
const no = (error, s, more) => out({ ok: false, error, ...more }, s);
const GONE = "This link has already been opened, was cancelled or has expired. What it held has been permanently deleted. Ask the sender for a new one.";

export async function onRequest({ request, env, params }) {
  const route = (params.path || []).join("/"), m = request.method, url = new URL(request.url);
  if (!env.DB || !env.RESUMES) return no("Storage not connected.", 503);
  try {
    await dropTable(env);
    if (route.startsWith("admin/")) {
      const sc = await scopeOf(request, env);
      if (!sc || !sc.admin) return no("Wrong admin key.", 401);
      return await admin(request, env, route.slice(6), m, url);
    }
    if (m !== "POST") return no("Not found.", 404);
    const b = await readJson(request, 500);
    if (!b || !/^[A-Za-z0-9_-]{43}$/.test(b.id || "")) return no("This link isn't complete. Check you copied all of it.", 400);
    const id = await sha256hex(b.id);
    const d = await env.DB.prepare(`SELECT * FROM secure_drops WHERE id = ?1`).bind(id).first();
    if (!d || d.state !== "waiting" || d.expires <= new Date().toISOString()) return no(GONE, 410);
    if (route === "peek") return out({ ok: true, pass: !!d.pass, expires: d.expires, left: TRIES - d.tries });
    if (route === "open") {
      if (typeof b.auth !== "string" || (await sha256hex(b.auth)) !== d.auth) {
        await env.DB.prepare(`UPDATE secure_drops SET tries = tries + 1 WHERE id = ?1`).bind(id).run();
        const left = TRIES - (await env.DB.prepare(`SELECT tries FROM secure_drops WHERE id = ?1`).bind(id).first()).tries;
        if (left <= 0) { if (await endDrop(env, id, "locked")) await eraseDrop(env, id); return no("Too many wrong tries. The contents have been permanently deleted. Ask the sender for a new link.", 410); }
        return no(d.pass ? `That passcode isn't right. ${left} ${left === 1 ? "try" : "tries"} left before the contents are deleted.` : "This link isn't complete. Check you copied all of it.", 403, { left });
      }
      if (d.tries >= TRIES) return no(GONE, 410);
      const o = await env.RESUMES.get(objKey(id));
      if (!o) {   // someone else opened it a moment ago, or storage has a problem
        const n = await env.DB.prepare(`SELECT state FROM secure_drops WHERE id = ?1`).bind(id).first();
        return n && n.state === "waiting" ? no("The contents couldn't be read. Try again in a minute.", 503) : no(GONE, 410);
      }
      const body = await o.arrayBuffer();                              // read first, so a storage problem doesn't use up the link
      if (!(await endDrop(env, id, "opened"))) return no(GONE, 410);   // two people at the same moment: only one gets it
      try { await eraseDrop(env, id); } catch (e) { /* sweepDrops tries again within a minute */ }
      return new Response(body, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
    }
    return no("Not found.", 404);
  } catch (e) {
    console.error("drop", route, e && e.message);
    return no("Something went wrong. Try again.", 500);
  }
}

async function admin(request, env, route, m, url) {
  if (route === "create" && m === "POST") {
    const hours = +url.searchParams.get("hours"), auth = request.headers.get("x-drop-auth") || "", id = request.headers.get("x-drop-id") || "";
    if (!HOURS.includes(hours) || !/^[0-9a-f]{64}$/.test(auth) || !/^[0-9a-f]{64}$/.test(id)) return no("Refresh the admin page, then try again.", 400);
    if (+(request.headers.get("content-length") || 0) > MAX) return no("That's over the 25 MB limit.", 413);
    const body = await request.arrayBuffer();
    if (body.byteLength < 33) return no("Nothing to send.", 400);
    if (body.byteLength > MAX) return no("That's over the 25 MB limit.", 413);
    const now = Date.now(), expires = new Date(now + hours * 3600000).toISOString();
    // The line goes in first: if saving the contents fails, the sweep still knows about it.
    await env.DB.prepare(`INSERT INTO secure_drops (id, auth, pass, size, created, expires) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
      .bind(id, auth, url.searchParams.get("pass") === "1" ? 1 : 0, body.byteLength, new Date(now).toISOString(), expires).run();
    try { await env.RESUMES.put(objKey(id), body); } catch (e) { await endDrop(env, id, "cancelled"); throw e; }
    return out({ ok: true, row: id, expires, base: (env.DROP_ORIGIN || url.origin + "/drop").replace(/\/+$/, "") + "/" });
  }
  if (route === "list" && m === "GET") {
    await sweepDrops(env);
    return out({ ok: true, rows: (await env.DB.prepare(`SELECT id, pass, size, created, expires, state, ended FROM secure_drops ORDER BY created DESC LIMIT 200`).all()).results });
  }
  if (route === "cancel" && m === "POST") {
    const b = await readJson(request, 500), id = String((b && b.id) || "");
    if (!(await endDrop(env, id, "cancelled"))) return no("It was already opened, cancelled or expired.", 409);
    await eraseDrop(env, id);
    return out({ ok: true });
  }
  if (route === "rcics" && m === "GET") return out({ ok: true, rows: (await rcicList(env)).map((r) => ({ name: r.name, firm: r.firm || "", licence: r.licence || "" })) });
  return no("Not found.", 404);
}
