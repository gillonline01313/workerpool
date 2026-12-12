import { PORTALS } from "../assets/job-check.js";
import { sendEmail, sha256hex } from "./_lib.js";

export const alertSchema = `CREATE TABLE IF NOT EXISTS jn_alerts(
  seeker TEXT PRIMARY KEY, portal TEXT NOT NULL, keyword TEXT, city TEXT,
  token TEXT UNIQUE NOT NULL, cancel_hash TEXT UNIQUE, requested TEXT NOT NULL, confirmed TEXT, cursor TEXT, due TEXT)`;

export async function alertRequest(env, slug, seeker, body, ok, fail, mail=sendEmail) {
  const db = env.DB;
  const now = new Date().toISOString();
  if (body.action === "stop" || body.action === "confirm") {
    if (!(body.action === "stop" ? /^[a-f0-9]{64}$/ : /^[a-f0-9-]{36}$/).test(body.token || "")) return fail("Invalid link.");
    const hash = await sha256hex(body.token);
    if (body.action === "stop") {
      await db.prepare("DELETE FROM jn_alerts WHERE cancel_hash=?1 AND portal=?2").bind(hash,slug).run();
      return ok({message:"This alert has been cancelled."});
    }
    const row = await db.prepare("UPDATE jn_alerts SET confirmed=?1,cursor=?1,due=?2,cancel_hash=?6 WHERE token=?3 AND portal=?4 AND confirmed IS NULL AND requested>?5 RETURNING seeker")
      .bind(now,new Date(Date.now()+86400000).toISOString(),hash,slug,new Date(Date.now()-86400000).toISOString(),await sha256hex(await sha256hex("unsubscribe:"+hash))).first();
    return row ? ok({message:"Daily job alerts confirmed."}) : fail("This link is expired or already used.");
  }
  if (!seeker) return fail("Sign in as a job seeker first.",401);
  const old = await db.prepare("SELECT keyword,city,confirmed,requested FROM jn_alerts WHERE seeker=?1").bind(seeker.id).first();
  const enabled = !!(env.RESEND_API_KEY && env.JOB_ALERT_ADDRESS && env.JOB_ALERT_SECRET);
  if (body.action === "status") return ok({alert:old,enabled});
  if (body.action === "cancel") {
    await db.prepare("DELETE FROM jn_alerts WHERE seeker=?1").bind(seeker.id).run();
    return ok({message:"Alert cancelled."});
  }
  if (!enabled || body.action !== "subscribe" || body.consent !== true) return fail("Alerts require consent and an enabled mail service.");
  const keyword = String(body.keyword || "").trim().slice(0,70);
  const city = String(body.city || "").trim().slice(0,60);
  const portal = PORTALS[slug];
  const token = crypto.randomUUID();
  const hash = await sha256hex(token);
  const saved = await db.prepare(`INSERT INTO jn_alerts(seeker,portal,keyword,city,token,requested) VALUES(?1,?2,?3,?4,?5,?6)
    ON CONFLICT(seeker) DO UPDATE SET keyword=?3,city=?4,token=?5,requested=?6,confirmed=NULL,due=NULL,cursor=NULL
    WHERE requested<?7 AND confirmed IS NULL RETURNING seeker`)
    .bind(seeker.id,slug,keyword,city,hash,now,new Date(Date.now()-3600000).toISOString()).first();
  if (!saved) return fail("An alert already exists. Check your inbox or cancel your existing alert.");
  const sent = await mail(env,seeker.email,"Confirm your job alert on "+portal.name,
    `Confirm within 24 hours to receive daily job matches. If you did not request this, ignore this message.\nhttps://${portal.host}/#confirm=${token}\n\nWorkerPool · ${env.JOB_ALERT_ADDRESS}\n${portal.email}`);
  if (!sent) {
    await db.prepare("DELETE FROM jn_alerts WHERE token=?1").bind(hash).run();
    return fail("Confirmation email could not be sent. Please try later.");
  }
  return ok({message:"Check your email to confirm within 24 hours."});
}

// Called by the scheduler. Claim each digest before sending so concurrent runs cannot duplicate it.
export async function digest(env, mail=sendEmail) {
  if (!env.RESEND_API_KEY || !env.JOB_ALERT_ADDRESS) return 0;
  const db = env.DB;
  const now = new Date().toISOString();
  const due = (await db.prepare(`SELECT a.*,s.email FROM jn_alerts a JOIN jn_seekers s ON s.id=a.seeker AND s.portal_slug=a.portal
    WHERE a.confirmed IS NOT NULL AND a.due<=?1 ORDER BY a.due LIMIT 10`).bind(now).all()).results;
  let count = 0;
  for (const a of due) {
    const claim = await db.prepare("UPDATE jn_alerts SET due=?1 WHERE token=?2 AND due<=?3 RETURNING seeker")
      .bind(new Date(Date.now()+86400000).toISOString(),a.token,now).first();
    if (!claim) continue;
    const portal = PORTALS[a.portal];
    const jobs = (await db.prepare(`SELECT title,company_name,city,id FROM jn_jobs WHERE portal_slug=?1 AND status='active' AND expires_at>?2
      AND published_at>?3 AND published_at<=?2 AND instr(lower(title||' '||company_name||' '||coalesce(noc,'')),lower(?4))>0
      AND instr(lower(coalesce(city,'')),lower(?5))>0 ORDER BY published_at DESC LIMIT 10`).bind(a.portal,now,a.cursor,a.keyword,a.city).all()).results;
    if (jobs.length) {
      const matches = jobs.map(j => [j.title,j.company_name,j.city].join(" · ").replace(/[\r\n]/g," ")+"\nhttps://"+portal.host+"/jobs/"+j.id).join("\n\n");
      const cancel = await sha256hex("unsubscribe:"+a.token);
      const sent = await mail(env,a.email,"New matches on "+portal.name,
        `${matches}\n\nBrowse all openings at https://${portal.host}/\nUnsubscribe https://${portal.host}/#unsubscribe=${cancel}\nWorkerPool · ${env.JOB_ALERT_ADDRESS}\n${portal.email}`);
      if (!sent) continue;
      count++;
    }
    await db.prepare("UPDATE jn_alerts SET cursor=?1 WHERE token=?2").bind(now,a.token).run();
  }
  return count;
}
