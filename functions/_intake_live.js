// Live status of a client's intake form, and messages from the team to the client.
//   Editing: the client is working on the form right now (activity in the last 5 minutes)
//   Away:    the form is open or was used recently, but nothing for 5 to 30 minutes
//   Filling: not submitted, nothing for more than 30 minutes
// The client's form page (assets/intake-live.js) pings every 10 s while it is visible, saying whether the client typed,
// clicked or scrolled in the last minute. The team writes to the client from Admin → Intake forms: while the client is
// Editing, the message pops up on their form page as a chat; while Away or Filling, it is emailed (and still pops up the
// next time they open the form). When the pop-up is on screen, the message is marked read and the admin sees the time.
import { mailAsFirmOr } from "./_ptools.js";
import { json, str, sendEmail } from "./_lib.js";
import { asRcic } from "./_rcic.js";
import { alert } from "./_telegram.js";

export const AWAY_MS = 5 * 60 * 1000, FILLING_MS = 30 * 60 * 1000;
const WRITE_EVERY_MS = 15 * 1000;   // the activity time is stored at most this often per form
const MAX_LEN = 4000;

let ready = false;
export async function ensureLive(env) {
  if (ready) return;
  try { await env.DB.prepare(`ALTER TABLE intakes ADD COLUMN active_at TEXT`).run(); } catch (e) {}
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS intake_msgs (id TEXT PRIMARY KEY, intake_id TEXT NOT NULL, sender TEXT NOT NULL, body TEXT,
    via TEXT, created TEXT, emailed TEXT, read_at TEXT, admin_read TEXT)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS intake_msgs_intake ON intake_msgs (intake_id, created)`).run();
  await ensureOpens(env);
  ready = true;
}

/* ---------- how often the client opened the form ----------
   opens NULL = a row from before counting (or not set up yet). Forms started before counting get what is known for sure:
   the first opening (their link's first opening, or when they started), the latest sign of them on the form, and a count
   marked opens_est (a minimum: earlier openings weren't recorded). Runs again harmlessly: only touches opens IS NULL. */
const REOPEN_MS = 60 * 1000;   // a refresh within a minute is the same opening
async function ensureOpens(env) {
  for (const c of ["opens INTEGER", "opens_est INTEGER", "first_open TEXT", "last_open TEXT"]) try { await env.DB.prepare(`ALTER TABLE intakes ADD COLUMN ${c}`).run(); } catch (e) {}
  try {
    // made by the team from an earlier file, and never touched by the client
    await env.DB.prepare(`UPDATE intakes SET opens = 0 WHERE opens IS NULL AND copied IS NOT NULL AND invite_code IS NULL AND active_at IS NULL AND submitted IS NULL AND json_extract(copied, '$.at') = created`).run();
    const link = (c) => `(SELECT v.${c} FROM intake_invites v WHERE v.code = intakes.invite_code AND (SELECT COUNT(*) FROM intakes j WHERE j.invite_code = v.code) = 1)`;
    await env.DB.prepare(`UPDATE intakes SET opens_est = 1, first_open = COALESCE(${link("first_open")}, created),
      last_open = MAX(COALESCE(created, ''), COALESCE(active_at, ''), COALESCE(submitted, ''), COALESCE(resubmitted, ''), COALESCE(${link("last_open")}, '')),
      opens = MAX(1, COALESCE(${link("opens")}, 1)) WHERE opens IS NULL`).run();
  } catch (e) { console.error("intake opens", e && e.message); }
}
// The client opened their form (never the admin: only the signed-in owner reaches this). Must not stop the form loading.
export async function countOpen(env, id, now = Date.now()) {
  try {
    const t = new Date(now).toISOString();
    await env.DB.prepare(`UPDATE intakes SET opens = COALESCE(opens, 0) + CASE WHEN last_open > ?2 AND opens > 0 THEN 0 ELSE 1 END, first_open = COALESCE(first_open, ?1), last_open = ?1 WHERE id = ?3`)
      .bind(t, new Date(now - REOPEN_MS).toISOString(), id).run();
  } catch (e) { console.error("intake open count", e && e.message); }
}

// "editing" | "away" | "filling" (only for forms that are not submitted; a submitted form is "submitted")
export function presence(r, now = Date.now()) {
  if (r.status === "submitted") return "submitted";
  const t = Date.parse(r.active_at || "");
  if (!t) return "filling";
  const age = now - t;
  return age < AWAY_MS ? "editing" : age < FILLING_MS ? "away" : "filling";
}

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const msgRow = (x) => ({ id: x.id, from: x.sender, body: x.body, via: x.via, created: x.created, emailed: x.emailed, read_at: x.read_at, admin_read: x.admin_read });
export async function thread(env, intakeId) {
  const r = await env.DB.prepare(`SELECT * FROM intake_msgs WHERE intake_id = ?1 ORDER BY created DESC LIMIT 100`).bind(intakeId).all();
  return r.results.reverse().map(msgRow);
}

/* ---------- client (signed in, owns the form) ---------- */
// POST ping {id, active}: records activity, returns the messages
export async function clientPing(env, a, b) {
  await ensureLive(env);
  const now = Date.now();
  if (b.active && (!a.active_at || now - Date.parse(a.active_at) > WRITE_EVERY_MS)) {
    await env.DB.prepare(`UPDATE intakes SET active_at = ?1 WHERE id = ?2`).bind(new Date(now).toISOString(), a.id).run();
  }
  const msgs = await thread(env, a.id);
  return json({ ok: true, msgs: msgs.map(({ admin_read, ...m }) => m) });
}
// POST msg-read {id}: the pop-up with the team's messages is on the client's screen
export async function clientRead(env, a) {
  await ensureLive(env);
  await env.DB.prepare(`UPDATE intake_msgs SET read_at = ?1 WHERE intake_id = ?2 AND sender = 'admin' AND read_at IS NULL`).bind(new Date().toISOString(), a.id).run();
  return json({ ok: true });
}
// POST msg {id, body}: the client answers in the pop-up
export async function clientReply(env, a, u, b, who, formName) {
  await ensureLive(env);
  const text = str(b.body, MAX_LEN).trim();
  if (!text) return json({ ok: false, error: "Write a message first." }, 400);
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO intake_msgs (id, intake_id, sender, body, via, created) VALUES (?1, ?2, 'client', ?3, 'chat', ?4)`).bind(crypto.randomUUID(), a.id, text, now).run();
  await env.DB.prepare(`UPDATE intakes SET active_at = ?1 WHERE id = ?2`).bind(now, a.id).run();
  if (!(await (await import("./_scope.js")).hiddenFirm(env, a.partner_id))) await alert(env, "intake_msg", `💬 Client replied on their intake form\n${who || u.name} – ${formName}\n\n${text.slice(0, 1500)}\n\n${site(env)}/admin/#intake=${a.id}`);
  return json({ ok: true, msgs: (await thread(env, a.id)).map(({ admin_read, ...m }) => m) });
}

/* ---------- admin ---------- */
export async function adminLive(env, r) {
  await ensureLive(env);
  return json({ ok: true, presence: presence(r), active_at: r.active_at || null, status: r.status, progress: r.progress || 0, updated: r.updated, msgs: await thread(env, r.id) });
}
export async function adminSeen(env, r) {
  await ensureLive(env);
  await env.DB.prepare(`UPDATE intake_msgs SET admin_read = ?1 WHERE intake_id = ?2 AND sender = 'client' AND admin_read IS NULL`).bind(new Date().toISOString(), r.id).run();
  return json({ ok: true });
}
// POST nudge {id, body, via?}: Editing → chat pop-up on their form page; Away / Filling → email (and the pop-up waits
// for their next visit). via "chat" or "email" overrides the choice.
export async function adminNudge(env, r, b, { formName, applicant }) {
  await ensureLive(env);
  const text = str(b.body, MAX_LEN).trim();
  if (!text) return json({ ok: false, error: "Write the message first." }, 400);
  const p = presence(r);
  const via = b.via === "chat" || b.via === "email" ? b.via : p === "editing" ? "chat" : "email";
  const id = crypto.randomUUID(), now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO intake_msgs (id, intake_id, sender, body, via, created) VALUES (?1, ?2, 'admin', ?3, ?4, ?5)`).bind(id, r.id, text, via, now).run();
  let emailed = false;
  if (via === "email") {
    const acct = await env.DB.prepare(`SELECT u.name, u.email, p.firm, p.email AS firm_email FROM users u LEFT JOIN partners p ON p.id = ?2 WHERE u.id = ?1`).bind(r.user_id, r.partner_id || "").first();
    if (acct && acct.email) {
      const first = String(acct.name || "").split(" ")[0] || "there";
      const pct = r.progress || 0;
      const body = `Hi ${first},\n\n${text}\n\nContinue your ${formName} form here${applicant && applicant !== acct.name ? ` (applicant: ${applicant})` : ""}. Sign in with ${acct.email}; your answers so far are saved${pct ? ` (${pct}% done)` : ""}:\n${site(env)}/intake/?o=${encodeURIComponent(r.id)}\n\nYou can also reply to this email.\n\n${acct.firm ? `WorkerPool (secure intake for ${acct.firm})` : "WorkerPool"}`;
      const x = await asRcic(env, r.partner_id ? null : r.rcic_id, body);
      emailed = await mailAsFirmOr(env, r.partner_id, { to: acct.email, name: acct.name, subject: `Reminder: your ${formName} form`, text: body, ref_type: "intake", ref_id: r.id },
        () => sendEmail(env, acct.email, `Reminder: your ${formName} form`, x.text, acct.firm_email || undefined, x.opts));
      if (emailed) await env.DB.prepare(`UPDATE intake_msgs SET emailed = ?1 WHERE id = ?2`).bind(new Date().toISOString(), id).run();
    }
    if (!emailed) return json({ ok: true, via, emailed: false, presence: p, warn: "The email couldn't be sent. The message will still pop up the next time the client opens the form.", msgs: await thread(env, r.id) });
  }
  return json({ ok: true, via, emailed, presence: p, msgs: await thread(env, r.id) });
}
