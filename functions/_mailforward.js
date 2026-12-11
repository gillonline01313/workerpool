// WorkerPool Mail — Gmail backup copies that failed.
// The "workerpool-mail" Email Worker forwards each incoming email to FORWARD_TO (Gmail). When Gmail answers with an
// error (for example 421 4.7.28 "unusual rate of mail", a temporary rate limit), the Worker reports it here and the
// email is queued. Later the saved copy is re-sent to Gmail through Resend, with its attachments, after a pause so the
// rate limit can clear. Resend itself keeps retrying if Gmail still defers it.
import { ensureMail, now, DOMAIN, esc } from "./_webmail.js";

const FIRST_DELAY_MIN = 20;          // wait before the first re-send
const MAX_TRIES = 6;                 // 20 min, then 40, 80, 160, 320 min between tries
const MAX_ATTACH = 15 * 1024 * 1024; // above this the copy carries a link instead of the files

let ready = false;
async function ensureQueue(env) {
  if (ready) return;
  await ensureMail(env);
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS wm_fwd_queue (id TEXT PRIMARY KEY, msg_id TEXT, to_addr TEXT, status TEXT,
      tries INTEGER DEFAULT 0, next_at TEXT, last_error TEXT, created_at TEXT, done_at TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS wm_fwd_due ON wm_fwd_queue(status, next_at)`),
  ]);
  ready = true;
}
const later = (min) => new Date(Date.now() + min * 60000).toISOString();
const isEmail = (e) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(e || "");

export async function queueForward(env, { id, to, error }) {
  to = String(to || "").trim().toLowerCase();
  if (!id || !isEmail(to) || to.endsWith("@" + DOMAIN)) return { ok: false, error: "bad request" };
  await ensureQueue(env);
  const msg = await env.DB.prepare(`SELECT id FROM wm_messages WHERE id = ?`).bind(id).first();
  if (!msg) return { ok: false, error: "unknown message" };
  await env.DB.prepare(`INSERT OR IGNORE INTO wm_fwd_queue(id,msg_id,to_addr,status,tries,next_at,last_error,created_at) VALUES(?,?,?,'pending',0,?,?,?)`)
    .bind(id + ":" + to, id, to, later(FIRST_DELAY_MIN), String(error || "").slice(0, 500), now()).run();
  return { ok: true };
}

const toB64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

async function resend(env, m, to) {
  if (!env.RESEND_API_KEY) return { ok: false, error: "RESEND_API_KEY is not set" };
  const site = (env.SITE_URL || "https://" + DOMAIN).replace(/\/$/, "");
  const link = `${site}/admin/mail/#inbox/${encodeURIComponent(m.mailbox)}/${encodeURIComponent(m.thread_id)}`;
  let body = {}; try { const o = await env.RESUMES.get(`mail/body/${m.id}.json`); if (o) body = await o.json(); } catch {}
  let atts = []; try { atts = JSON.parse(m.atts_json || "[]"); } catch {}
  const files = [];
  let total = 0, skipped = 0;
  for (const a of atts) {
    if (a.inline) continue;
    if (total + (a.size || 0) > MAX_ATTACH) { skipped++; continue; }
    const o = await env.RESUMES.get(`mail/att/${m.id}/${a.n}`);
    if (!o) { skipped++; continue; }
    const bytes = new Uint8Array(await o.arrayBuffer());
    total += bytes.length;
    files.push({ filename: a.filename || `attachment-${a.n}`, content: toB64(bytes) });
  }
  const who = m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr;
  const note = `Delayed copy of an email to ${m.mailbox} from ${who}, received ${m.date}. Gmail turned down the first copy, so WorkerPool Mail re-sent it.`
    + (skipped ? ` ${skipped} attachment(s) were too large to include; open the email in WorkerPool Mail.` : "");
  const banner = `<div style="font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:13px;background:#fff7e0;border:1px solid #e8c770;border-radius:6px;padding:10px 12px;margin:0 0 14px;color:#3d3420">${esc(note)} <a href="${esc(link)}">Open in WorkerPool Mail</a></div>`;
  const html = banner + (body.html || `<pre style="white-space:pre-wrap;font-family:inherit">${esc(body.text || m.snippet || "")}</pre>`);
  const text = `${note}\nOpen in WorkerPool Mail: ${link}\n\n${body.text || m.snippet || ""}`;
  const addr = ((env.MAIL_FROM || `WorkerPool <noreply@${DOMAIN}>`).match(/<([^>]+)>/) || [, `noreply@${DOMAIN}`])[1];
  const name = `${(m.from_name || m.from_addr || "Unknown").replace(/[<>"@]/g, " ").trim().slice(0, 50)} via WorkerPool Mail`;
  const replyTo = isEmail(m.reply_to) ? m.reply_to : m.from_addr;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ from: `${name} <${addr}>`, to: [to], subject: m.subject || "(no subject)", html, text,
      ...(isEmail(replyTo) && !replyTo.toLowerCase().endsWith("@" + DOMAIN) ? { reply_to: replyTo } : {}),
      ...(files.length ? { attachments: files } : {}) }),
  });
  return r.ok ? { ok: true } : { ok: false, error: r.status + " " + (await r.text()).slice(0, 300) };
}

// Re-sends whatever is due (at most `limit` per call). Safe to call often: it only does what is due.
export async function processForwardQueue(env, limit = 5) {
  await ensureQueue(env);
  const due = (await env.DB.prepare(`SELECT * FROM wm_fwd_queue WHERE status = 'pending' AND next_at <= ? ORDER BY next_at LIMIT ?`).bind(now(), limit).all()).results || [];
  let sent = 0, failed = 0;
  for (const q of due) {
    // claim it first so two ticks running together don't both send it
    const claim = await env.DB.prepare(`UPDATE wm_fwd_queue SET next_at = ? WHERE id = ? AND status = 'pending' AND next_at = ?`).bind(later(10), q.id, q.next_at).run();
    if (!claim.meta || !claim.meta.changes) continue;
    const m = await env.DB.prepare(`SELECT * FROM wm_messages WHERE id = ?`).bind(q.msg_id).first();
    let res;
    if (!m) res = { ok: false, error: "message deleted", final: true };
    else if (m.folder === "spam" || m.folder === "trash") res = { ok: false, error: "message is in " + m.folder, final: true };
    else { try { res = await resend(env, m, q.to_addr); } catch (e) { res = { ok: false, error: String(e && e.message || e) }; } }
    const tries = q.tries + 1;
    if (res.ok) { sent++; await env.DB.prepare(`UPDATE wm_fwd_queue SET status = 'sent', tries = ?, done_at = ? WHERE id = ?`).bind(tries, now(), q.id).run(); }
    else {
      failed++;
      const giveUp = res.final || tries >= MAX_TRIES;
      await env.DB.prepare(`UPDATE wm_fwd_queue SET status = ?, tries = ?, next_at = ?, last_error = ?, done_at = ? WHERE id = ?`)
        .bind(giveUp ? "failed" : "pending", tries, later(FIRST_DELAY_MIN * 2 ** tries), String(res.error).slice(0, 500), giveUp ? now() : null, q.id).run();
    }
  }
  return { due: due.length, sent, failed };
}
