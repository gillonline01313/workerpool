// Admin → Admin info & docs (admin/client-docs.js): drafts prepared for a client, documents received by WhatsApp, email…,
// screenshots and notes. WorkerPool admin only (x-admin-key); a private partner firm's clients stay hidden (_scope.js).
//   POST open {ref}                    → { client, docs, drive }   ref: "<type>_<record id>" (functions/_cdocs.js)
//   GET  list                          → clients with something saved, and how much still waits
//   GET  badge                         → { n }: files not in Google Drive yet
//   POST upload?client=&kind=          body: the file, x-file-name
//   POST note {client, kind, title, text}
//   GET  file?doc=                     a file that is still waiting
//   POST send {doc}                    → copies it to the client's Drive folder, checks it arrived, then removes it here
//   POST remove {doc}                  waiting: deletes the file; sent: takes it off the list (the Drive file stays)
import { json, readJson, str } from "../../_lib.js";
import { scopeOf, own, denySql, logAccess } from "../../_scope.js";
import { driveStatus, driveFile, upload as driveUpload } from "../../_gdrive.js";
import { cdocsTables, personOf, clientFor, adminFolder } from "../../_cdocs.js";

export const MAX = 40 * 1024 * 1024;
export const KINDS = { draft: "Draft", received: "Received", info: "Info" };
const TYPES = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif", tif: "image/tiff", tiff: "image/tiff",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", odt: "application/vnd.oasis.opendocument.text", rtf: "application/rtf", txt: "text/plain", csv: "text/csv", eml: "message/rfc822", zip: "application/zip",
  mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
const clean = (s) => String(s || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);
const pub = (d) => ({ id: d.id, kind: d.kind, name: d.name, type: d.type, size: d.size, created: d.created, sent_at: d.sent_at, link: d.drive_link || "" });

export async function onRequest({ request, env, params }) {
  const route = (params.path || []).join("/"), url = new URL(request.url), m = request.method;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  const sc = await scopeOf(request, env);
  if (!sc || !sc.admin) return json({ ok: false, error: "Wrong admin key." }, 401);
  const NF = () => json({ ok: false, error: "Not found." }, 404);
  try {
    await cdocsTables(env);
    const client = async (id) => { const c = await env.DB.prepare(`SELECT * FROM admin_clients WHERE id = ?1`).bind(str(id, 60)).first(); return c && own(sc, c) ? c : null; };
    const docOf = async (id) => { const d = await env.DB.prepare(`SELECT * FROM admin_client_docs WHERE id = ?1`).bind(str(id, 60)).first(), c = d && (await client(d.client_id)); return c ? { d, c } : null; };
    const put = async (c, kind, name, type, buf) => {
      if (!env.RESUMES) throw new Error("File storage isn't connected.");
      const d = { id: crypto.randomUUID(), kind: Object.hasOwn(KINDS, kind) ? kind : "received", name, type, size: buf.byteLength, created: new Date().toISOString() }, key = `cdocs/${c.id}/${d.id}`;
      await env.RESUMES.put(key, buf, { httpMetadata: { contentType: type } });
      await env.DB.prepare(`INSERT INTO admin_client_docs (id, client_id, kind, name, type, size, r2_key, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`).bind(d.id, c.id, d.kind, d.name, d.type, d.size, key, d.created).run();
      return json({ ok: true, doc: pub(d) });
    };

    if (route === "badge" && m === "GET") {
      const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM admin_client_docs d JOIN admin_clients c ON c.id = d.client_id WHERE d.drive_id IS NULL${denySql(sc, "c.partner_id")}`).first();
      return json({ ok: true, n: r.n });
    }
    if (route === "list" && m === "GET") {
      const rows = (await env.DB.prepare(`SELECT c.id, c.name, c.emails, c.folder_link, COUNT(d.id) AS total, SUM(CASE WHEN d.drive_id IS NULL THEN 1 ELSE 0 END) AS waiting, MAX(d.created) AS at
        FROM admin_clients c JOIN admin_client_docs d ON d.client_id = c.id WHERE 1=1${denySql(sc, "c.partner_id")} GROUP BY c.id ORDER BY waiting > 0 DESC, at DESC LIMIT 300`).all()).results;
      return json({ ok: true, rows });
    }
    if (route === "file" && m === "GET") {
      const x = await docOf(url.searchParams.get("doc")); if (!x || !x.d.r2_key || !env.RESUMES) return NF();
      const o = await env.RESUMES.get(x.d.r2_key); if (!o) return NF();
      return new Response(o.body, { headers: { "content-type": x.d.type, "content-disposition": "attachment", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
    }
    if (m !== "POST") return NF();
    if (route === "upload") {
      const c = await client(url.searchParams.get("client")); if (!c) return NF();
      let raw = ""; try { raw = decodeURIComponent(request.headers.get("x-file-name") || ""); } catch (e) {}
      const name = clean(raw), ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase();
      if (!Object.hasOwn(TYPES, ext)) return json({ ok: false, error: "That file type isn't accepted. Use a PDF, photo, Word, Excel, text, audio, video or ZIP file." }, 400);
      if (+(request.headers.get("content-length") || 0) > MAX) return json({ ok: false, error: "That file is over 40 MB." }, 413);
      const buf = await request.arrayBuffer();
      if (!buf.byteLength) return json({ ok: false, error: "That file is empty." }, 400);
      if (buf.byteLength > MAX) return json({ ok: false, error: "That file is over 40 MB." }, 413);
      return await put(c, url.searchParams.get("kind"), name, TYPES[ext], buf);
    }
    const b = (await readJson(request, 60000)) || {};
    if (route === "open") {
      const [, type, id] = str(b.ref, 90).match(/^([a-z]+)_([\w-]{1,64})$/) || [];
      let c = null;
      if (type === "c") c = await client(id);
      else if (type) { const p = await personOf(env, type, id); if (p && p.name && own(sc, p)) c = await clientFor(env, p); }
      if (!c) return json({ ok: false, error: "That client couldn't be found." }, 404);
      if (c.partner_id) await logAccess(env, sc, "cdocs/open", c.id, c.partner_id);
      const docs = (await env.DB.prepare(`SELECT * FROM admin_client_docs WHERE client_id = ?1 ORDER BY created DESC`).bind(c.id).all()).results;
      return json({ ok: true, client: { id: c.id, name: c.name, emails: c.emails, phones: c.phones, folder_link: c.folder_link || "", folder_name: c.folder_name || "" }, docs: docs.map(pub), drive: await driveStatus(env) });
    }
    if (route === "note") {
      const c = await client(b.client); if (!c) return NF();
      const text = String(b.text || "").trim().slice(0, 20000); if (!text) return json({ ok: false, error: "Write the note first." }, 400);
      const at = new Date().toLocaleString("sv-SE", { timeZone: "America/Regina" }).slice(0, 16), title = clean(b.title).slice(0, 80) || "Note";
      return await put(c, b.kind || "info", `${title} - ${at.replace(":", "h")}.txt`, "text/plain", new TextEncoder().encode(`${title}\nClient: ${c.name}\nSaved: ${at}\n\n${text}\n`).buffer);
    }
    if (route === "send") {
      const x = await docOf(b.doc); if (!x) return NF();
      const { d, c } = x, now = new Date().toISOString();
      const back = (r) => json({ ok: true, doc: pub(r), folder_link: c.folder_link, folder_name: c.folder_name });
      if (d.drive_id) return back(d);
      // one window at a time: a double press must not put the file in Drive twice
      const got = await env.DB.prepare(`UPDATE admin_client_docs SET sending = ?1 WHERE id = ?2 AND drive_id IS NULL AND (sending IS NULL OR sending < ?3)`).bind(now, d.id, new Date(Date.now() - 180000).toISOString()).run();
      if (!got.meta.changes) return json({ ok: false, error: "This file is already being sent. Try again in a few minutes." }, 409);
      try {
        const o = await env.RESUMES.get(d.r2_key); if (!o) throw new Error(`${d.name} is no longer in storage.`);
        const id = await driveUpload(env, await adminFolder(env, c), `${KINDS[d.kind] || "Received"} - ${d.name}`, d.type, await o.arrayBuffer());
        const f = await driveFile(env, id);
        if (!f || +f.size !== d.size) throw new Error("Google Drive didn't confirm the whole file, so it was kept here. Send it again.");
        const link = f.webViewLink || `https://drive.google.com/file/d/${id}/view`;
        await env.DB.prepare(`UPDATE admin_client_docs SET drive_id = ?1, drive_link = ?2, sent_at = ?3, sending = NULL WHERE id = ?4`).bind(id, link, now, d.id).run();
        try { await env.RESUMES.delete(d.r2_key); await env.DB.prepare(`UPDATE admin_client_docs SET r2_key = NULL WHERE id = ?1`).bind(d.id).run(); } catch (e) { console.log("cdocs: copy not removed", d.id, e.message); }
        return back({ ...d, drive_id: id, drive_link: link, sent_at: now });
      } catch (e) {
        await env.DB.prepare(`UPDATE admin_client_docs SET sending = NULL WHERE id = ?1`).bind(d.id).run();
        throw e;
      }
    }
    if (route === "remove") {
      const x = await docOf(b.doc); if (!x) return NF();
      if (x.d.r2_key && env.RESUMES) await env.RESUMES.delete(x.d.r2_key);
      await env.DB.prepare(`DELETE FROM admin_client_docs WHERE id = ?1`).bind(x.d.id).run();
      return json({ ok: true });
    }
  } catch (e) { return json({ ok: false, error: String(e.message || e).slice(0, 300) }, 502); }
  return NF();
}
