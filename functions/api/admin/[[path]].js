// Admin data API. Every request must carry the ADMIN_KEY secret set in Cloudflare.
import { adminPrivacy } from "../../_scope.js";
import { samePerson, mails } from "../../_cdocs.js";
import { refreshDraws, BATCH, AUTO_SOURCE_IDS } from "../../_drawstore.js";
import { json, readJson, str, sendEmail, ensureSignupLog, chatOpen, chatSchema, CHAT_MSG_SQL, fileName, fileCheck, fileResponse, FILE_MAX } from "../../_lib.js";
import { NEWS_SEED, getMainNews, ensureMainNews, mainNewsHistory, sameHeadline } from "../../_news.js";
import { ensureTable as ensureStudents, STATUSES as STUDENT_STATUSES } from "../../_students.js";
import { ensureStudyTables, matchAll, LEVELS as STUDY_LEVELS, FIELDS as STUDY_FIELDS, slug as studySlug } from "../../_study.js";
import { autoDraws, edits as drawEdits, merge as mergeDraws, FIELDS as DRAW_FIELDS } from "../../_draws.js";
import { audience, GROUPS, FROM, MAX_RECIPIENTS, ensureMailTables, buildMessage, sendBatch, cleanSender, logSend, stripPixel } from "../../_mail.js";
import { TEMPLATES, CARE_TEAM } from "../../_templates.js";
import { chatSourceName } from "../../_portal_channels.js";
import { botSql, ensureVisitBotCols } from "../../_bots.js";
import { ensureCalcEmails } from "../calc-email.js";
import { pushRoute, checkNewDraws } from "../../_admin_push.js";
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
export async function onRequestGet({ request, env, params }) {
  if (!env.ADMIN_KEY || !same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY)) return json({ ok: false, error: "Wrong admin key." }, 401);
  const route = (params.path || []).join("/");
  if (route.startsWith("push-")) { const r = await pushRoute(env, route, {}, "GET"); if (r) return json(r, r.ok ? 200 : 400); }
  const url = new URL(request.url);
  const days = Math.min(3650, Math.max(1, parseInt(url.searchParams.get("days")) || 30));
  const since = new Date(Date.now() - days * 864e5).toISOString();
  if (route === "search") return json(await globalSearch(env, url.searchParams.get("q") || ""));
  if (route === "visits") {
    await ensureVisitBotCols(env);
    // is_bot: cloud servers, crawlers and link previews (see functions/_bots.js). Admin hides them unless "Show bots" is on.
    const r = await env.DB.prepare(`SELECT *, CASE WHEN ${botSql()} THEN 1 ELSE 0 END AS is_bot FROM visits WHERE t >= ?1 ORDER BY t DESC LIMIT 20000`).bind(since).all();
    return json({ ok: true, rows: r.results });
  }
  if (route === "visitor") {   // one visitor's page views, newest first, on workerpool.ca or a job board (a "visitor reading" alert opens it)
    const vid = url.searchParams.get("vid") || "";
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(vid)) return json({ ok: false, error: "That visitor link isn't right." }, 400);
    const get = async (sql) => { try { return (await env.DB.prepare(sql).bind(vid).all()).results; } catch { return []; } };
    const rows = [...await get(`SELECT * FROM visits WHERE vid = ?1 ORDER BY t DESC LIMIT 500`),
      ...(await get(`SELECT * FROM jn_visits WHERE vid = ?1 ORDER BY t DESC LIMIT 500`)).map((x) => ({ ...x, page: `${x.portal} ${x.path || x.page || ""}`.trim() }))];
    return json({ ok: true, rows: rows.sort((a, b) => (a.t < b.t ? 1 : -1)) });
  }
  if (route === "calc-emails") { // "Email me my results" requests from the calculators (functions/api/calc-email.js)
    await ensureCalcEmails(env);
    const r = await env.DB.prepare(`SELECT id, t, email, calc, name, page, total, max, verdict, alerts, country, region, city, sent, payload FROM calc_emails
      WHERE t >= ?1 ORDER BY t DESC LIMIT 5000`).bind(since).all();
    return json({ ok: true, rows: r.results });
  }
  if (route === "questionnaire") {
    // Everyone who started the questionnaire (has an account), how far they got, and their answers so far.
    for (const c of ["progress_at TEXT", "max_step TEXT"]) { try { await env.DB.prepare(`ALTER TABLE users ADD COLUMN ${c}`).run(); } catch {} }
    await ensureSignupLog(env);
    const r = await env.DB.prepare(`SELECT u.id, u.name, u.email, u.phone, u.created, u.step, u.max_step, u.progress_at, u.profile, u.resume_name, u.resume_key,
        (SELECT MAX(s.created) FROM submissions s WHERE s.email = u.email) AS submitted,
        (SELECT l.city || '|' || COALESCE(l.region,'') || '|' || COALESCE(l.country,'') || '|' || COALESCE(l.dev,'') || '|' || COALESCE(l.tz,'') FROM signup_log l WHERE l.user_id = u.id ORDER BY l.t DESC LIMIT 1) AS geo
      FROM users u WHERE COALESCE(u.progress_at, u.created) >= ?1 ORDER BY COALESCE(u.progress_at, u.created) DESC LIMIT 5000`).bind(since).all();
    return json({ ok: true, rows: r.results });
  }
  if (route === "signups") {
    await ensureSignupLog(env);
    const log = await env.DB.prepare(`SELECT * FROM signup_log WHERE t >= ?1 ORDER BY t DESC LIMIT 20000`).bind(since).all();
    // Accounts made before the sign-up log existed (or whose log row failed) still count as sign-ups
    const users = await env.DB.prepare(`SELECT u.id, u.email, u.name, u.phone, u.created, u.profile, f.username FROM users u LEFT JOIN forum_users f ON f.user_id = u.id
      WHERE u.created >= ?1 AND NOT EXISTS (SELECT 1 FROM signup_log l WHERE l.user_id = u.id AND l.outcome = 'success') ORDER BY u.created DESC LIMIT 5000`).bind(since).all()
      .catch(() => env.DB.prepare(`SELECT u.id, u.email, u.name, u.phone, u.created, u.profile, NULL AS username FROM users u
        WHERE u.created >= ?1 AND NOT EXISTS (SELECT 1 FROM signup_log l WHERE l.user_id = u.id AND l.outcome = 'success') ORDER BY u.created DESC LIMIT 5000`).bind(since).all());
    const extra = users.results.map((u) => {
      let src = "Main site"; try { if (JSON.parse(u.profile || "{}").source === "forum") src = "Forum"; } catch {}
      return { id: "u_" + u.id, t: u.created, source: src, outcome: "success", name: u.name, email: u.email, phone: u.phone, username: u.username, user_id: u.id, untracked: 1 };
    });
    return json({ ok: true, rows: log.results.concat(extra).sort((a, b) => (a.t < b.t ? 1 : -1)) });
  }
  if (route === "mail") { // Email tab: everyone who can be emailed, their groups, unsubscribes and past sends
    const { people, unsubs } = await audience(env);
    const sends = (await env.DB.prepare(`${SENT_SQL} ORDER BY c.created DESC LIMIT 100`).all()).results;
    const mine = (await env.DB.prepare(`SELECT id, label, subject, body FROM email_templates ORDER BY label`).all()).results.map((t) => ({ ...t, group: "My templates", custom: 1 }));
    return json({ ok: true, ready: !!env.RESEND_API_KEY, receipts: !!env.RESEND_WEBHOOK_SECRET, from: FROM(env), groups: GROUPS.map(([k, l]) => [k, l]), max: MAX_RECIPIENTS,
      templates: mine.concat(TEMPLATES), team: (env.CARE_TEAM ? env.CARE_TEAM.split(",").map(cleanSender).filter(Boolean) : CARE_TEAM),
      people: people.map((p) => ({ ...p, unsub: unsubs.has(p.email) ? 1 : 0 })), sends });
  }
  if (route === "mail-campaign") { // one send: its details and everyone it went to
    await ensureMailTables(env);
    const cid = url.searchParams.get("id") || "";
    const c = await env.DB.prepare(`SELECT * FROM email_campaigns WHERE id = ?1`).bind(cid).first();
    if (!c) return json({ ok: false, error: "Not found." }, 404);
    const to = (await env.DB.prepare(`SELECT id, to_email, to_name, subject, status, error, created, delivered_at, delayed_at, bounced_at, bounce_detail, complained_at, opened_at, last_open, opens, clicked_at
      FROM email_sent WHERE campaign_id = ?1 ORDER BY id LIMIT 5000`).bind(cid).all()).results;
    return json({ ok: true, row: c, to, receipts: !!env.RESEND_WEBHOOK_SECRET });
  }
  if (route === "mail-message") { // the exact email one person received
    await ensureMailTables(env);
    const m = await env.DB.prepare(`SELECT * FROM email_sent WHERE id = ?1`).bind(parseInt(url.searchParams.get("id")) || 0).first();
    if (!m) return json({ ok: false, error: "Not found." }, 404);
    const events = (await env.DB.prepare(`SELECT t, type, detail FROM email_events WHERE sent_id = ?1 ORDER BY t, id LIMIT 500`).bind(m.id).all()).results;
    delete m.track; m.html = stripPixel(m.html); // viewing it here must not count as the person reading it
    return json({ ok: true, row: m, events, receipts: !!env.RESEND_WEBHOOK_SECRET });
  }
  if (route === "mail-sent") { // search past sends by subject, group, signer or recipient
    await ensureMailTables(env);
    const q = "%" + str(url.searchParams.get("q"), 100).toLowerCase() + "%";
    const r = await env.DB.prepare(`${SENT_SQL} WHERE lower(c.subject) LIKE ?1 OR lower(c.audience) LIKE ?1 OR lower(COALESCE(c.sender, '')) LIKE ?1
      OR EXISTS (SELECT 1 FROM email_sent e WHERE e.campaign_id = c.id AND (lower(e.to_email) LIKE ?1 OR lower(COALESCE(e.to_name, '')) LIKE ?1))
      ORDER BY c.created DESC LIMIT 300`).bind(q).all();
    return json({ ok: true, rows: r.results });
  }
  if (route === "scanner-passes") {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS scan_passes (id TEXT PRIMARY KEY, kind TEXT NOT NULL, created TEXT NOT NULL, expires TEXT NOT NULL, docs_used INTEGER NOT NULL DEFAULT 0, docs_max INTEGER NOT NULL, amount INTEGER, note TEXT)`).run();
    const r = await env.DB.prepare(`SELECT id, kind, created, expires, docs_used, docs_max, amount, note FROM scan_passes ORDER BY created DESC LIMIT 1000`).all();
    return json({ ok: true, rows: r.results });
  }
  if (route === "news-main") { // Immigration news → Main news editor
    const m = await getMainNews(env);
    return json({ ok: true, rows: m ? [{ ...m, history: await mainNewsHistory(env, 100) }] : [{ history: await mainNewsHistory(env, 100) }] });
  }
  if (route === "news") {
    try {
      const r = await env.DB.prepare(`SELECT * FROM news ORDER BY status = 'archived', pinned DESC, created DESC LIMIT 500`).all();
      return json({ ok: true, rows: r.results });
    } catch { return json({ ok: false, error: "Run schema-news.sql in the D1 console first." }, 500); }
  }
  if (route === "forum") {
    try {
      const topics = await env.DB.prepare(`SELECT * FROM forum_topics ORDER BY last_post DESC LIMIT 300`).all();
      const posts = await env.DB.prepare(
        `SELECT p.id, p.topic_id, p.n, p.username, p.body, p.created, p.status, p.removed_at, p.removed_by, t.title, COALESCE(f.banned, 0) AS banned
         FROM forum_posts p JOIN forum_topics t ON t.id = p.topic_id LEFT JOIN forum_users f ON f.user_id = p.user_id ORDER BY p.id DESC LIMIT 300`).all();
      const reports = await env.DB.prepare(
        `SELECT r.id, r.reason, r.created, r.resolved, f.username AS reporter, p.id AS post_id, p.n, p.username, p.body, p.status, p.created AS post_created, t.id AS topic_id, t.title
         FROM forum_reports r JOIN forum_posts p ON p.id = r.post_id JOIN forum_topics t ON t.id = p.topic_id LEFT JOIN forum_users f ON f.user_id = r.user_id
         ORDER BY r.resolved, r.id DESC LIMIT 300`).all();
      const users = await env.DB.prepare(`SELECT COUNT(*) AS n FROM forum_users`).first();
      return json({ ok: true, topics: topics.results, posts: posts.results, reports: reports.results, members: users ? users.n : 0 });
    } catch { return json({ ok: false, error: "Run schema-forum.sql in the D1 console first." }, 500); }
  }
  if (route === "draws") {
    const auto = await autoDraws(request, env), ed = await drawEdits(env);
    await checkNewDraws(env, auto);
    return json({ ok: true, ready: ed !== null, checked: auto.checked, updated: auto.updated, refreshed: auto.refreshed || null, refreshedOnly: auto.refreshedOnly || null,
      canRefresh: true, auto: AUTO_SOURCE_IDS, sources: auto.sources || [], draws: mergeDraws(auto, ed, true) });
  }
  if (route === "draws-refresh") return drawsRefreshStatus();
  if (route === "study") { // Study options catalog: schools (with the ApplyBoard tick) and programs
    await ensureStudyTables(env, request);
    const sc = await env.DB.prepare(`SELECT * FROM study_schools ORDER BY province, name`).all();
    const pr = await env.DB.prepare(`SELECT * FROM study_programs ORDER BY school_id, name`).all();
    return json({ ok: true, schools: sc.results, programs: pr.results, levels: STUDY_LEVELS, fields: STUDY_FIELDS });
  }
  if (route === "study-match") { // ranked options for one Student Pool profile, ApplyBoard schools only
    await ensureStudyTables(env, request); await ensureStudents(env);
    const row = await env.DB.prepare(`SELECT * FROM student_profiles WHERE id = ?1`).bind(str(url.searchParams.get("id"), 64)).first();
    if (!row) return json({ ok: false, error: "Profile not found." }, 404);
    const sc = await env.DB.prepare(`SELECT * FROM study_schools WHERE applyboard = 1`).all();
    const pr = await env.DB.prepare(`SELECT * FROM study_programs WHERE active = 1`).all();
    const r = matchAll(row, pr.results, sc.results);
    return json({ ok: true, facts: r.facts, matches: r.matches.slice(0, 60), total: r.matches.length,
      abSchools: sc.results.length, programsOnAb: r.matches.length, levels: STUDY_LEVELS, fields: STUDY_FIELDS });
  }
  if (route === "forum-views") {
    try {
      const topic = str(url.searchParams.get("topic"), 64);
      const r = await env.DB.prepare(
        `SELECT v.*, t.title, u.name AS acct_name, u.email AS acct_email
         FROM forum_views v LEFT JOIN forum_topics t ON t.id = v.topic_id LEFT JOIN users u ON u.id = v.user_id
         WHERE v.t >= ?1 ${topic ? "AND v.topic_id = ?2" : ""} ORDER BY v.id DESC LIMIT 1000`).bind(...(topic ? [since, topic] : [since])).all();
      return json({ ok: true, rows: r.results });
    } catch { return json({ ok: false, error: "View details need one more table. Run schema-forum-views.sql in the D1 console." }, 500); }
  }
  if (route === "interest") {
    const r = await env.DB.prepare(`SELECT * FROM interest ORDER BY created DESC LIMIT 2000`).all();
    return json({ ok: true, rows: r.results });
  }
  if (route === "submissions") {
    const r = await env.DB.prepare(`SELECT * FROM submissions ORDER BY created DESC LIMIT 2000`).all();
    return json({ ok: true, rows: r.results });
  }
  if (route === "students") { // Student Pool profiles (typed facts only; documents are never kept)
    await ensureStudents(env);
    const r = await env.DB.prepare(`SELECT id, ref, created, updated, name, email, phone, whatsapp, highest, english, plans, profile, status, note, country_seen, docs_consent, shortlist, shortlist_at FROM student_profiles ORDER BY (shortlist_at IS NOT NULL AND status = 'shortlisted') DESC, created DESC LIMIT 3000`).all();
    const d = await env.DB.prepare(`SELECT id, profile_id, kind, name, size, created FROM student_docs ORDER BY created`).all();
    return json({ ok: true, rows: r.results, docs: d.results });
  }
  if (route === "student-doc") {
    await ensureStudents(env);
    const d = await env.DB.prepare(`SELECT * FROM student_docs WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!d || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const obj = await env.RESUMES.get(d.r2_key);
    if (!obj) return json({ ok: false, error: "That file was removed." }, 404);
    return new Response(obj.body, { headers: { "content-type": d.type || "application/octet-stream",
      "content-disposition": `attachment; filename="${String(d.name).replace(/"/g, "")}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  if (route === "assessments") {
    const r = await env.DB.prepare(
      `SELECT a.*, u.name AS acct_name, u.email AS acct_email, u.phone AS acct_phone FROM assessments a JOIN users u ON u.id = a.user_id ORDER BY a.updated DESC LIMIT 2000`
    ).all();
    return json({ ok: true, rows: r.results });
  }
  if (route === "b2b") {
    const apps = await env.DB.prepare(
      `SELECT a.*, u.name AS acct_name, u.email AS acct_email, u.phone AS acct_phone FROM applications a JOIN users u ON u.id = a.user_id ORDER BY COALESCE(a.submitted, a.updated) DESC LIMIT 1000`
    ).all();
    const docs = await env.DB.prepare(`SELECT id, app_id, doc_key, name, size, uploaded FROM app_docs`).all();
    return json({ ok: true, rows: apps.results, docs: docs.results });
  }
  if (route === "b2b-doc") {
    const d = await env.DB.prepare(`SELECT * FROM app_docs WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!d || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const obj = await env.RESUMES.get(d.r2_key);
    if (!obj) return json({ ok: false, error: "That file was removed." }, 404);
    return new Response(obj.body, { headers: {
      "content-type": (obj.httpMetadata && obj.httpMetadata.contentType) || "application/octet-stream",
      "content-disposition": `attachment; filename="${String(d.name).replace(/"/g, "")}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  if (route === "chat") {
    await chatSchema(env);
    const source = (url.searchParams.get("source") || "").toLowerCase();
    const allowed = new Set(["workerpool", "newcomer", "youth", "aboriginal", "jobsforall"]);
    let where = "", binds = [];
    if (source === "workerpool") where = ` WHERE (t.source IS NULL OR t.source = '' OR t.source = 'workerpool')`;
    else if (allowed.has(source)) { where = ` WHERE t.source = ?1`; binds.push(source); }
    else if (source) return json({ ok: false, error: "Unknown chat source." }, 400);
    const stmt = env.DB.prepare(
      `SELECT t.id, t.name, t.email, t.phone, t.page, t.status, t.created, t.updated, t.visitor_seen,
        COALESCE(NULLIF(t.source, ''), 'workerpool') AS source, t.source_host, t.source_url,
        (SELECT COUNT(*) FROM chat_messages m WHERE m.thread_id = t.id AND m.sender = 'visitor' AND m.id > t.admin_read) AS unread,
        (SELECT COALESCE(NULLIF(m.body, ''), '📎 ' || (SELECT f.name FROM chat_files f WHERE f.msg_id = m.id)) FROM chat_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_body,
        (SELECT sender FROM chat_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_sender
       FROM chat_threads t${where} ORDER BY t.updated DESC LIMIT 200`
    );
    const r = await (binds.length ? stmt.bind(...binds) : stmt).all();
    const unread = await env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_threads t WHERE EXISTS (SELECT 1 FROM chat_messages m WHERE m.thread_id = t.id AND m.sender = 'visitor' AND m.id > COALESCE(t.admin_read, 0))`).first();
    const rows = r.results.map((row) => ({ ...row, source_name: chatSourceName(row.source) }));
    return json({ ok: true, open: chatOpen(), unread_total: unread ? unread.n : 0, rows });
  }
  if (route === "chat-thread") {
    await chatSchema(env);
    const tid = url.searchParams.get("id") || "", after = Math.max(0, parseInt(url.searchParams.get("after")) || 0);
    const r = await env.DB.prepare(CHAT_MSG_SQL).bind(tid, after, 500).all();
    if (r.results.length) await env.DB.prepare(`UPDATE chat_threads SET admin_read = MAX(admin_read, ?1) WHERE id = ?2`).bind(r.results[r.results.length - 1].id, tid).run();
    return json({ ok: true, rows: r.results });
  }
  if (route === "chat-file") {
    const f = await env.DB.prepare(`SELECT * FROM chat_files WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!f || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const obj = await env.RESUMES.get(f.r2_key);
    if (!obj) return json({ ok: false, error: "That file was removed." }, 404);
    return fileResponse(obj, f.name, f.type);
  }
  if (route === "resume") {
    const key = url.searchParams.get("key") || "";
    if (!/^resumes\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|docx?)$/.test(key) || !env.RESUMES) return json({ ok: false, error: "Not found." }, 404);
    const obj = await env.RESUMES.get(key);
    if (!obj) return json({ ok: false, error: "That resume was replaced or removed." }, 404);
    const name = ((obj.customMetadata && obj.customMetadata.name) || "resume").replace(/"/g, "");
    return new Response(obj.body, { headers: {
      "content-type": (obj.httpMetadata && obj.httpMetadata.contentType) || "application/octet-stream",
      "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

// Admin actions: reply to or close a live chat.
export async function onRequestPost({ request, env, params }) {
  if (!env.ADMIN_KEY || !same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY)) return json({ ok: false, error: "Wrong admin key." }, 401);
  const route = (params.path || []).join("/");
  if (route === "chat-file") return adminFile(request, env);
  if (route.startsWith("mail-")) return mailAction(env, route, await readJson(request, 400000));
  if (route.startsWith("study-")) return studyAction(env, route, await readJson(request, 600000));
  if (route.startsWith("push-")) { const r = await pushRoute(env, route, (await readJson(request, 20000)) || {}, "POST"); if (r) return json(r, r.ok ? 200 : 400); }
  const b = await readJson(request, 6000);
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  if (route.startsWith("news-")) return newsAction(env, route, b);
  if (route.startsWith("forum-")) return forumAction(env, route, b);
  if (route === "draws-refresh") return drawsRefresh(env, b, request);
  if (route.startsWith("draws-")) return drawsAction(request, env, route, b);
  if (route === "student-status") {
    await ensureStudents(env);
    const status = STUDENT_STATUSES.includes(b.status) ? b.status : null;
    if (!status) return json({ ok: false, error: "Unknown status." }, 400);
    const r = await env.DB.prepare(`UPDATE student_profiles SET status = ?1, note = ?2, updated = ?3 WHERE id = ?4`).bind(status, str(b.note, 2000) || null, new Date().toISOString(), str(b.id, 64)).run();
    return r.meta && r.meta.changes ? json({ ok: true }) : json({ ok: false, error: "Profile not found." }, 404);
  }
  if (route === "student-docs-delete") { // the student withdrew permission: delete every stored document for this profile
    await ensureStudents(env);
    const pid = str(b.id, 64);
    const d = await env.DB.prepare(`SELECT r2_key FROM student_docs WHERE profile_id = ?1`).bind(pid).all();
    if (env.RESUMES) for (const x of d.results) await env.RESUMES.delete(x.r2_key);
    await env.DB.prepare(`DELETE FROM student_docs WHERE profile_id = ?1`).bind(pid).run();
    await env.DB.prepare(`UPDATE student_profiles SET docs_consent = NULL, upload_hash = NULL, upload_exp = NULL, updated = ?1 WHERE id = ?2`).bind(new Date().toISOString(), pid).run();
    return json({ ok: true, deleted: d.results.length });
  }
  const t = await env.DB.prepare(`SELECT * FROM chat_threads WHERE id = ?1`).bind(str(b.id, 64)).first();
  if (!t) return json({ ok: false, error: "Chat not found." }, 404);
  const now = new Date().toISOString();
  if (route === "chat-reply") {
    const body = str(b.body, 2000);
    if (!body) return json({ ok: false, error: "Type a reply first." }, 400);
    const ins = await env.DB.prepare(`INSERT INTO chat_messages (thread_id, sender, body, created) VALUES (?1, 'admin', ?2, ?3)`).bind(t.id, body, now).run();
    await env.DB.prepare(`UPDATE chat_threads SET status = 'open', updated = ?1, admin_read = (SELECT MAX(id) FROM chat_messages WHERE thread_id = ?2) WHERE id = ?2`).bind(now, t.id).run();
    // If the visitor has left the page (no check-in for 2 minutes), send the reply by email too.
    const emailed = await emailIfAway(env, t, body);
    return json({ ok: true, id: ins.meta && ins.meta.last_row_id, emailed });
  }
  if (route === "chat-close") {
    await env.DB.prepare(`UPDATE chat_threads SET status = ?1, updated = ?2 WHERE id = ?3`).bind(b.reopen ? "open" : "closed", now, t.id).run();
    return json({ ok: true });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

const SENT_SQL = `SELECT c.id, c.created, c.subject, c.audience, c.total, c.sent, c.failed, c.skipped, c.error, c.style, c.sender, c.test,
  (SELECT COUNT(*) FROM email_sent e WHERE e.campaign_id = c.id) AS kept,
  (SELECT COUNT(*) FROM email_sent e WHERE e.campaign_id = c.id AND (e.delivered_at IS NOT NULL OR e.opened_at IS NOT NULL)) AS delivered,
  (SELECT COUNT(*) FROM email_sent e WHERE e.campaign_id = c.id AND e.opened_at IS NOT NULL) AS opened,
  (SELECT COUNT(*) FROM email_sent e WHERE e.campaign_id = c.id AND (e.bounced_at IS NOT NULL OR e.complained_at IS NOT NULL)) AS bounced,
  (SELECT e.to_email FROM email_sent e WHERE e.campaign_id = c.id ORDER BY e.id LIMIT 1) AS first_to FROM email_campaigns c`;
// Email tab: send a test, send to the chosen people, or unsubscribe / resubscribe someone by hand.
async function mailAction(env, route, b) {
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  await ensureMailTables(env);
  if (route === "mail-template") { // save, update or delete one of "My templates"
    const tid = str(b.id, 64);
    if (b.delete) { await env.DB.prepare(`DELETE FROM email_templates WHERE id = ?1`).bind(tid).run(); return json({ ok: true }); }
    const label = str(b.label, 100), subject = str(b.subject, 200), body = str(b.body, 20000);
    if (!label || !body) return json({ ok: false, error: "Give the template a name and a message." }, 400);
    const nid = tid || crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO email_templates (id, label, subject, body, updated) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT(id) DO UPDATE SET label = excluded.label, subject = excluded.subject, body = excluded.body, updated = excluded.updated`).bind(nid, label, subject, body, new Date().toISOString()).run();
    return json({ ok: true, id: nid });
  }
  if (route === "mail-unsub") {
    const email = str(b.email, 200).toLowerCase();
    if (!email) return json({ ok: false, error: "Missing email." }, 400);
    if (b.resubscribe) await env.DB.prepare(`DELETE FROM email_unsubs WHERE email = ?1`).bind(email).run();
    else await env.DB.prepare(`INSERT INTO email_unsubs (email, t) VALUES (?1, ?2) ON CONFLICT(email) DO NOTHING`).bind(email, new Date().toISOString()).run();
    return json({ ok: true });
  }
  if (!env.RESEND_API_KEY) return json({ ok: false, error: "RESEND_API_KEY isn't set in Cloudflare, so email can't be sent." }, 503);
  const subject = str(b.subject, 200), body = str(b.body, 50000);
  if (!subject) return json({ ok: false, error: "Add a subject." }, 400);
  if (!body) return json({ ok: false, error: "Write the message first." }, 400);
  const isEmailAddr = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
  if (route === "mail-test") {
    const to = (str(b.to, 200) || env.ADMIN_EMAIL || "").toLowerCase();
    if (!isEmailAddr(to)) return json({ ok: false, error: "Enter an address for the test." }, 400);
    const opts = { style: b.style, sender: b.sender }, who = { email: to, name: str(b.name, 80) || "Test" };
    const msg = await buildMessage(env, who, "[Test] " + subject, body, opts);
    const r = await sendBatch(env, [msg]);
    await logSend(env, { id: crypto.randomUUID(), subject: "[Test] " + subject, body, audience: "Test to " + to, total: 1, sent: r.sent, failed: r.failed, skipped: 0, error: r.error,
      style: opts.style, sender: opts.style === "personal" ? cleanSender(opts.sender) : null, from: msg.from, test: 1 }, [msg], [who], r.results);
    return r.sent ? json({ ok: true, to }) : json({ ok: false, error: "Resend refused the test: " + r.error }, 502);
  }
  if (route === "mail-send") {
    // Only addresses that are on the sign-up lists, plus any typed in by hand. Unsubscribed people are always skipped.
    const { people, unsubs } = await audience(env);
    const known = new Map(people.map((p) => [p.email, p]));
    const want = [...new Set((Array.isArray(b.emails) ? b.emails : []).map((e) => String(e || "").trim().toLowerCase()).filter(isEmailAddr))];
    if (!want.length) return json({ ok: false, error: "Pick at least one person." }, 400);
    if (want.length > MAX_RECIPIENTS) return json({ ok: false, error: `That's ${want.length} people. Send to ${MAX_RECIPIENTS} or fewer at a time.` }, 400);
    const to = want.filter((e) => !unsubs.has(e)).map((e) => known.get(e) || { email: e, name: "" });
    const skipped = want.length - to.length, cid = crypto.randomUUID();
    if (!to.length) return json({ ok: false, error: "Everyone you picked has unsubscribed." }, 400);
    const opts = { style: b.style, sender: b.sender };
    if (opts.style === "personal" && !cleanSender(opts.sender)) return json({ ok: false, error: "Choose who the email is signed by." }, 400);
    const messages = []; for (const p of to) messages.push(await buildMessage(env, p, subject, body, opts));
    const r = await sendBatch(env, messages);
    await logSend(env, { id: cid, subject, body, audience: str(b.label, 300) || "Selected people", total: want.length, sent: r.sent, failed: r.failed, skipped, error: r.error,
      style: opts.style === "personal" ? "personal" : "newsletter", sender: opts.style === "personal" ? cleanSender(opts.sender) : null, from: messages[0] && messages[0].from }, messages, to, r.results);
    return json({ ok: r.sent > 0, id: cid, sent: r.sent, failed: r.failed, skipped, error: r.error ? "Resend said: " + r.error : "" });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

// If the visitor has left the page (no check-in for 2 minutes) and gave an email, send the reply there too.
async function emailIfAway(env, t, text) {
  if (!t.email || (t.visitor_seen && Date.now() - Date.parse(t.visitor_seen) <= 12e4)) return false;
  return sendEmail(env, t.email, "WorkerPool replied to your message",
    `Hi ${String(t.name || "").split(" ")[0] || "there"},\n\n${text}\n\nTo continue, open the chat at ${env.SITE_URL || "https://workerpool.ca"}/#chat on the same device, or email hello@workerpool.ca.\nLive chat hours: 8:00 a.m. to 11:00 p.m. Mountain Time, daily.\n\nWorkerPool`);
}
// Send a file to a visitor in their chat.
async function adminFile(request, env) {
  if (!env.RESUMES) return json({ ok: false, error: "R2 storage (RESUMES binding) isn't connected." }, 503);
  const t = await env.DB.prepare(`SELECT * FROM chat_threads WHERE id = ?1`).bind(request.headers.get("x-thread-id") || "").first();
  if (!t) return json({ ok: false, error: "Chat not found." }, 404);
  if (parseInt(request.headers.get("content-length") || "0") > FILE_MAX) return json({ ok: false, error: "That file is over 10 MB." }, 413);
  const name = fileName(request), buf = await request.arrayBuffer();
  const k = fileCheck(name, buf);
  if (k.error) return json({ ok: false, error: k.error }, 400);
  const now = new Date().toISOString(), fid = crypto.randomUUID(), key = `chat/${t.id}/${fid}.${k.ext}`;
  await env.RESUMES.put(key, buf, { httpMetadata: { contentType: k.type }, customMetadata: { name, thread: t.id, sender: "admin" } });
  const ins = await env.DB.prepare(`INSERT INTO chat_messages (thread_id, sender, body, created) VALUES (?1, 'admin', '', ?2)`).bind(t.id, now).run();
  await env.DB.prepare(`INSERT INTO chat_files (id, thread_id, msg_id, sender, name, size, type, r2_key, created) VALUES (?1, ?2, ?3, 'admin', ?4, ?5, ?6, ?7, ?8)`)
    .bind(fid, t.id, ins.meta.last_row_id, name, buf.byteLength, k.type, key, now).run();
  await env.DB.prepare(`UPDATE chat_threads SET status = 'open', updated = ?1, admin_read = ?2 WHERE id = ?3`).bind(now, ins.meta.last_row_id, t.id).run();
  const emailed = await emailIfAway(env, t, `We sent you a file in the chat: ${name}. Open the chat to download it.`);
  return json({ ok: true, emailed });
}

// Immigration news feed: add, edit, archive, restore, delete, and load starter items.
const NEWS_TAGS = ["hot", "new", "trending", "update"];
async function newsAction(env, route, b) {
  const now = new Date().toISOString();
  if (route === "news-main-save") {
    const title = str(b.title, 200), body = str(b.body, 6000), active = b.active ? 1 : 0;
    const starts = str(b.starts, 10), ends = str(b.ends, 10);
    if (active && !title) return json({ ok: false, error: "Add a headline, or switch the main news off." }, 400);
    for (const d of [starts, ends]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) return json({ ok: false, error: "Use dates like 2026-12-31." }, 400);
    if (starts && ends && ends < starts) return json({ ok: false, error: "The end date is before the start date." }, 400);
    const buttons = [];
    for (const x of Array.isArray(b.buttons) ? b.buttons.slice(0, 3) : []) {
      const label = str(x && x.label, 40), link = str(x && x.link, 400);
      if (!label && !link) continue;
      if (!label || !link) return json({ ok: false, error: "Each button needs a label and a link." }, 400);
      if (!/^(\/(?!\/)|https:\/\/)/.test(link)) return json({ ok: false, error: "Button links must start with / (a page on this site) or https://" }, 400);
      buttons.push({ label, link });
    }
    await ensureMainNews(env);
    // A new headline replaces the old news: the old one goes to the timeline (an edit of the same headline does not)
    const old = await getMainNews(env);
    let published = old && old.published ? old.published : now, moved = false;
    if (old && old.title && title && !sameHeadline(old.title, title)) {
      await env.DB.prepare(`INSERT INTO news_main_history (id, title, body, buttons, shown_from, replaced) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
        .bind(crypto.randomUUID(), old.title, old.body, JSON.stringify(old.buttons || []), old.published || old.updated || null, now).run();
      published = now; moved = true;
    }
    await env.DB.prepare(`INSERT INTO news_main (id, title, body, buttons, starts, ends, active, updated, published) VALUES ('main', ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
      ON CONFLICT(id) DO UPDATE SET title = ?1, body = ?2, buttons = ?3, starts = ?4, ends = ?5, active = ?6, updated = ?7, published = ?8`)
      .bind(title, body, JSON.stringify(buttons), starts || null, ends || null, active, now, published).run();
    return json({ ok: true, updated: now, moved });
  }
  if (route === "news-main-history-save") { // edit one earlier main news (headline, text, buttons, date)
    const id = str(b.id, 64), title = str(b.title, 200), body = str(b.body, 6000), date = str(b.date, 10);
    if (!id || !title) return json({ ok: false, error: "Add a headline." }, 400);
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ ok: false, error: "Use dates like 2026-12-31." }, 400);
    const buttons = [];
    for (const x of Array.isArray(b.buttons) ? b.buttons.slice(0, 3) : []) {
      const label = str(x && x.label, 40), link = str(x && x.link, 400);
      if (!label && !link) continue;
      if (!label || !link) return json({ ok: false, error: "Each button needs a label and a link." }, 400);
      if (!/^(\/(?!\/)|https:\/\/)/.test(link)) return json({ ok: false, error: "Button links must start with / (a page on this site) or https://" }, 400);
      buttons.push({ label, link });
    }
    await ensureMainNews(env);
    await env.DB.prepare(`UPDATE news_main_history SET title = ?1, body = ?2, buttons = ?3, shown_from = COALESCE(?4, shown_from) WHERE id = ?5`)
      .bind(title, body, JSON.stringify(buttons), date ? date + "T12:00:00Z" : null, id).run();
    return json({ ok: true });
  }
  if (route === "news-main-history-delete") { // remove one entry from the timeline
    await ensureMainNews(env);
    await env.DB.prepare(`DELETE FROM news_main_history WHERE id = ?1`).bind(str(b.id, 64)).run();
    return json({ ok: true });
  }
  try {
    if (route === "news-save") {
      const title = str(b.title, 160), link = str(b.link, 400), expires = str(b.expires, 10);
      if (!title) return json({ ok: false, error: "Add a headline." }, 400);
      if (link && !/^(\/|https:\/\/)/.test(link)) return json({ ok: false, error: "Links must start with / (a page on this site) or https://" }, 400);
      if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) return json({ ok: false, error: "Use a date like 2026-12-31." }, 400);
      const tag = NEWS_TAGS.includes(b.tag) ? b.tag : "new", pinned = b.pinned ? 1 : 0, summary = str(b.summary, 400);
      if (b.id) {
        await env.DB.prepare(`UPDATE news SET title = ?1, summary = ?2, tag = ?3, link = ?4, pinned = ?5, expires = ?6, updated = ?7 WHERE id = ?8`)
          .bind(title, summary, tag, link, pinned, expires || null, now, str(b.id, 64)).run();
        return json({ ok: true });
      }
      const nid = crypto.randomUUID();
      await env.DB.prepare(`INSERT INTO news (id, title, summary, tag, link, pinned, status, clicks, expires, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'live', 0, ?7, ?8, ?8)`)
        .bind(nid, title, summary, tag, link, pinned, expires || null, now).run();
      return json({ ok: true, id: nid });
    }
    if (route === "news-status") {
      const archive = !b.restore;
      await env.DB.prepare(`UPDATE news SET status = ?1, archived_at = ?2, updated = ?3 WHERE id = ?4`)
        .bind(archive ? "archived" : "live", archive ? now : null, now, str(b.id, 64)).run();
      return json({ ok: true });
    }
    if (route === "news-delete") {
      await env.DB.prepare(`DELETE FROM news WHERE id = ?1 AND status = 'archived'`).bind(str(b.id, 64)).run();
      return json({ ok: true });
    }
    if (route === "news-seed") {
      // Starter items get staggered times so they keep their intended order.
      let i = 0;
      for (const s of NEWS_SEED) {
        const t = new Date(Date.now() - i++ * 60000).toISOString();
        await env.DB.prepare(`INSERT INTO news (id, title, summary, tag, link, pinned, status, clicks, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'live', 0, ?7, ?7)`)
          .bind(crypto.randomUUID(), s.title, s.summary, s.tag, s.link, s.pinned ? 1 : 0, t).run();
      }
      return json({ ok: true });
    }
  } catch { return json({ ok: false, error: "Couldn't save. Run schema-news.sql in the D1 console first." }, 500); }
  return json({ ok: false, error: "Not found." }, 404);
}

// Forum moderation: pin, lock or hide topics, remove or restore posts, ban members, resolve reports.
async function forumAction(env, route, b) {
  const now = new Date().toISOString();
  try {
    if (route === "forum-topic") {
      const ops = { pin: ["pinned", 1], unpin: ["pinned", 0], lock: ["status", "locked"], unlock: ["status", "open"], hide: ["status", "hidden"], unhide: ["status", "open"] };
      const op = ops[b.op];
      if (!op) return json({ ok: false, error: "Unknown action." }, 400);
      await env.DB.prepare(`UPDATE forum_topics SET ${op[0]} = ?1 WHERE id = ?2`).bind(op[1], str(b.id, 64)).run();
      return json({ ok: true });
    }
    if (route === "forum-post") {
      const pid = parseInt(b.id) || 0;
      if (b.op === "hide") await env.DB.prepare(`UPDATE forum_posts SET status = 'removed', removed_at = ?1, removed_by = 'moderator' WHERE id = ?2`).bind(now, pid).run();
      else if (b.op === "restore") await env.DB.prepare(`UPDATE forum_posts SET status = 'live', removed_at = NULL, removed_by = NULL WHERE id = ?1`).bind(pid).run();
      else return json({ ok: false, error: "Unknown action." }, 400);
      await env.DB.prepare(`UPDATE forum_reports SET resolved = 1 WHERE post_id = ?1`).bind(pid).run();
      return json({ ok: true });
    }
    if (route === "forum-ban") {
      await env.DB.prepare(`UPDATE forum_users SET banned = ?1 WHERE username_lc = ?2`).bind(b.ban ? 1 : 0, str(b.username, 20).toLowerCase()).run();
      return json({ ok: true });
    }
    if (route === "forum-resolve") {
      await env.DB.prepare(`UPDATE forum_reports SET resolved = 1 WHERE id = ?1`).bind(parseInt(b.id) || 0).run();
      return json({ ok: true });
    }
  } catch { return json({ ok: false, error: "Couldn't save. Run schema-forum.sql in the D1 console first." }, 500); }
  return json({ ok: false, error: "Not found." }, 404);
}

// Latest draws: "Refresh now" re-reads official pages right here (functions/_drawstore.js), a few sources per request;
// the dashboard sends the picked sources (or all of them) in batches and shows each result as it comes back.
async function drawsRefresh(env, b, request) {
  const ids = [...new Set((Array.isArray(b.sources) ? b.sources : []).map((x) => String(x).toLowerCase().trim()).filter((x) => /^[a-z0-9-]{1,40}$/.test(x)))];
  if (!ids.length) return json({ ok: true, batch: BATCH, all: AUTO_SOURCE_IDS });
  const r = await refreshDraws(env, request, ids.slice(0, BATCH), { stamp: !!b.final, readBefore: !!b.readBefore });
  return json(r, r.ok ? 200 : 400);
}
async function drawsRefreshStatus() { return json({ ok: true, ready: true, runs: [], batch: BATCH, all: AUTO_SOURCE_IDS }); }

// Study options catalog. Schools and programs come from each college's official website; "applyboard" is the admin's
// own tick for schools they can apply to through their ApplyBoard account. Only ticked schools are ever matched.
const PROG_NUM = ["tuition", "months", "min_percent", "max_gap", "max_backlogs", "ielts", "ielts_band", "pte", "toefl", "duolingo"];
function cleanProgram(p) {
  if (!p || typeof p !== "object") return null;
  const o = { school_id: str(p.school_id, 80), name: str(p.name, 160), level: STUDY_LEVELS[p.level] ? p.level : "", field: STUDY_FIELDS[p.field] ? p.field : "other",
    campus: str(p.campus, 80), intakes: str(p.intakes, 60), min_prior: ["twelfth", "diploma", "bachelors"].includes(p.min_prior) ? p.min_prior : null,
    pgwp: ["yes", "no", "check"].includes(p.pgwp) ? p.pgwp : "check", link: str(p.link, 500), note: str(p.note, 500), active: p.active === false || p.active === 0 || p.active === "0" ? 0 : 1 };
  for (const k of PROG_NUM) { const v = p[k] === "" || p[k] == null ? null : Number(String(p[k]).replace(/[$,\s]/g, "")); o[k] = v == null || isNaN(v) ? null : v; }
  if (o.link && !/^https:\/\//.test(o.link)) o.link = "";
  return o.school_id && o.name && o.level ? o : null;
}
async function studyAction(env, route, b) {
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  await ensureStudyTables(env);
  const now = new Date().toISOString();
  if (route === "study-applyboard") {
    await env.DB.prepare(`UPDATE study_schools SET applyboard = ?1, updated = ?2 WHERE id = ?3`).bind(b.on ? 1 : 0, now, str(b.id, 80)).run();
    return json({ ok: true });
  }
  if (route === "study-school-save") {
    const x = b.school || {}, name = str(x.name, 120);
    if (!name) return json({ ok: false, error: "School name is needed." }, 400);
    const id = str(x.id, 80) || studySlug(name);
    await env.DB.prepare(`INSERT INTO study_schools (id, name, kind, province, city, dli, applyboard, website, note, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, province = excluded.province, city = excluded.city, dli = excluded.dli, applyboard = excluded.applyboard, website = excluded.website, note = excluded.note, updated = excluded.updated`)
      .bind(id, name, str(x.kind, 20) || "college", str(x.province, 4), str(x.city, 60), str(x.dli, 20) || null, x.applyboard ? 1 : 0, /^https:\/\//.test(x.website || "") ? str(x.website, 300) : null, str(x.note, 300) || null, now).run();
    return json({ ok: true, id });
  }
  if (route === "study-school-del") {
    const id = str(b.id, 80);
    await env.DB.batch([env.DB.prepare(`DELETE FROM study_programs WHERE school_id = ?1`).bind(id), env.DB.prepare(`DELETE FROM study_schools WHERE id = ?1`).bind(id)]);
    return json({ ok: true });
  }
  if (route === "study-program-save") {
    const o = cleanProgram(b.program);
    if (!o) return json({ ok: false, error: "School, program name and level are needed." }, 400);
    const id = str(b.program.id, 40) || "p-" + crypto.randomUUID().slice(0, 10);
    o.origin = "admin"; // never overwritten by catalog updates
    const cols = Object.keys(o);
    await env.DB.prepare(`INSERT INTO study_programs (id, ${cols.join(", ")}, updated) VALUES (?1, ${cols.map((_, i) => "?" + (i + 2)).join(", ")}, ?${cols.length + 2})
      ON CONFLICT(id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}, updated = excluded.updated`).bind(id, ...cols.map((c) => o[c]), now).run();
    return json({ ok: true, id });
  }
  if (route === "study-program-del") {
    await env.DB.prepare(`DELETE FROM study_programs WHERE id = ?1`).bind(str(b.id, 40)).run();
    return json({ ok: true });
  }
  if (route === "study-import") { // rows from a pasted spreadsheet (CSV), matched to schools by name; new schools are created unticked
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 2000) : [];
    const schools = (await env.DB.prepare(`SELECT id, name FROM study_schools`).all()).results;
    const find = (n) => { const k = studySlug(n); return schools.find((s) => s.id === k || studySlug(s.name) === k || s.name.toLowerCase() === String(n).toLowerCase()); };
    const stmts = [], bad = [];
    let added = 0, newSchools = 0;
    rows.forEach((r, i) => {
      let s = r.school && find(r.school);
      if (!s && r.school) {
        s = { id: studySlug(r.school), name: str(r.school, 120) }; schools.push(s); newSchools++;
        stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO study_schools (id, name, kind, province, city, applyboard, updated) VALUES (?1, ?2, 'college', ?3, ?4, 0, ?5)`).bind(s.id, s.name, str(r.province, 4), str(r.city || r.campus, 60), now));
      }
      const lv = Object.entries(STUDY_LEVELS).find(([k, l]) => k === String(r.level).toLowerCase() || l.toLowerCase() === String(r.level).toLowerCase() || l.toLowerCase().startsWith(String(r.level).toLowerCase()));
      const fd = Object.entries(STUDY_FIELDS).find(([k, l]) => k === String(r.field).toLowerCase() || l.toLowerCase().startsWith(String(r.field).toLowerCase()));
      const o = cleanProgram({ ...r, school_id: s && s.id, level: lv && lv[0], field: fd ? fd[0] : "other" });
      if (!o) { bad.push(i + 2); return; }
      o.origin = "admin";
      const cols = Object.keys(o), id = "p-" + crypto.randomUUID().slice(0, 10);
      stmts.push(env.DB.prepare(`INSERT INTO study_programs (id, ${cols.join(", ")}, updated) VALUES (?1, ${cols.map((_, j) => "?" + (j + 2)).join(", ")}, ?${cols.length + 2})`).bind(id, ...cols.map((c) => o[c]), now));
      added++;
    });
    for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
    return json({ ok: true, added, newSchools, skipped: bad });
  }
  return json({ ok: false, error: "Unknown action." }, 400);
}

// Latest draws: edit / hide / restore an automatic draw, or add, edit and delete a draw entered by hand.
async function drawsAction(request, env, route, b) {
  const id = str(b.id, 120), now = new Date().toISOString();
  const clean = (d) => {
    const o = {};
    for (const k of DRAW_FIELDS) if (d && d[k] !== undefined) o[k] = k === "pinned" ? !!d[k] : k === "score" ? (d[k] === "" || d[k] == null || isNaN(+d[k]) ? null : Math.round(+d[k])) : str(String(d[k] ?? ""), k === "source" ? 500 : 200);
    if (o.date !== undefined && !/^\d{4}-\d\d-\d\d$/.test(o.date)) return null;
    if (o.source && !/^https:\/\//.test(o.source)) return null;
    return o;
  };
  try {
    if (route === "draws-save") {
      const d = clean(b.draw);
      if (!d || !d.date || !d.stream || !d.program) return json({ ok: false, error: "Date, program and stream are needed (date as YYYY-MM-DD; source link must start with https://)." }, 400);
      if (!id) { // new draw entered by hand
        const nid = "man-" + crypto.randomUUID().slice(0, 8);
        await env.DB.prepare(`INSERT INTO draw_edits (id, kind, data, updated) VALUES (?1, 'add', ?2, ?3)`).bind(nid, JSON.stringify(d), now).run();
        return json({ ok: true, id: nid });
      }
      const ex = await env.DB.prepare(`SELECT kind FROM draw_edits WHERE id = ?1`).bind(id).first();
      const kind = id.startsWith("man-") ? "add" : "edit";
      await env.DB.prepare(`INSERT INTO draw_edits (id, kind, data, updated) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, data = excluded.data, updated = excluded.updated`)
        .bind(id, ex && ex.kind === "hide" && kind === "edit" ? "edit" : kind, JSON.stringify(d), now).run();
      return json({ ok: true, id });
    }
    if (!id) return json({ ok: false, error: "Missing draw." }, 400);
    if (route === "draws-hide") { // automatic draw: hide it (survives future updates); manual draw: deleted for good
      if (id.startsWith("man-")) await env.DB.prepare(`DELETE FROM draw_edits WHERE id = ?1`).bind(id).run();
      else await env.DB.prepare(`INSERT INTO draw_edits (id, kind, data, updated) VALUES (?1, 'hide', '{}', ?2) ON CONFLICT(id) DO UPDATE SET kind = 'hide', updated = excluded.updated`).bind(id, now).run();
      return json({ ok: true });
    }
    if (route === "draws-reset") { // back to exactly what the official page says (undo an edit or a hide)
      if (!id.startsWith("man-")) await env.DB.prepare(`DELETE FROM draw_edits WHERE id = ?1`).bind(id).run();
      return json({ ok: true });
    }
    return json({ ok: false, error: "Unknown action." }, 400);
  } catch { return json({ ok: false, error: "Run schema-draws.sql in the D1 console first." }, 500); }
}


/* ---------- console search (admin/console.js, Ctrl/⌘+K): a name, email or phone across every tab ----------
   Client, signer, RCIC or partner: CRM, Intake forms (and links not started yet), Temporary forms, Final review,
   Card requests, Lead Desk, Chats, eSign, File status, Partners, Client notices, Invoices, Mail, Client history, Student Pool,
   Candidates, Employer interest, B2B, Payroll, Job Network and Live chat. Each hit opens through /admin/#<tab>=<id>. A table that
   doesn't exist yet is skipped. */
export async function globalSearch(env, raw) {
  const q = String(raw).trim().toLowerCase().slice(0, 80);
  if (q.length < 2) return { ok: true, rows: [] };
  // Phase 3: private (paying) partner firms' clients never show in the admin search unless the firm gave access,
  // and partner firms' own CRM contacts and chats never do (functions/_scope.js).
  let deny = new Set(); try { deny = (await adminPrivacy(env)).deny; } catch (e) {}
  const ids = [...deny].filter((x) => /^[A-Za-z0-9-]{8,64}$/.test(x)).map((x) => `'${x}'`).join(",");
  const DENY = (c) => (ids ? `(${c} IS NULL OR ${c} NOT IN (${ids}))` : "1=1");
  // Every word must match, in any order and any of the columns ("grewal manpreet", "manpreet retainer").
  const words = [...new Set(q.split(/\s+/).filter(Boolean))].slice(0, 6), digits = q.replace(/\D/g, "");
  const likes = words.map((w) => "%" + w.slice(0, 40).replace(/[%_\\]/g, (c) => "\\" + c) + "%"), PN = "?" + (words.length + 1);
  const ph = digits.length >= 4 ? "%" + digits + "%" : "~";   // phone numbers match on their digits ("~" matches none)
  const PH = (c) => `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${c},''),' ',''),'-',''),'(',''),')',''),'+','')`;
  const ANY = (...cols) => "(" + words.map((_, i) => "(" + cols.map((c) => `LOWER(COALESCE(${c},'')) LIKE ?${i + 1} ESCAPE '\\'`).join(" OR ") + ")").join(" AND ") + ")";
  const PAYDENY = ids ? `(b.owner_id IS NULL OR b.owner_id NOT IN (${ids.replace(/'([^']+)'/g, "'p:$1'")}))` : "1=1";   // private firms' payroll (as hiddenBiz in functions/api/payroll)
  const day = (t) => (t ? String(t).slice(0, 10) : "");
  const run = async (sql, map) => { // D1 refuses a query given more values than it uses, so the phone value goes only to queries that look at a phone number.
    try { return (await env.DB.prepare(sql).bind(...likes, ...(sql.includes(PN) ? [ph] : [])).all()).results.map(map); } catch (e) { if (!/no such (table|column)/i.test(e.message)) console.log("search:", e.message); return []; } };
  let all = [];
  try { all = (await env.DB.prepare(`SELECT id, name, firm FROM rcic_profiles`).all()).results; } catch (e) {}
  const rcics = all.map((r) => (String(r.name || "") + " " + String(r.firm || "")).toLowerCase()).map((t, i) => (words.every((w) => t.includes(w)) ? all[i] : null)).filter(Boolean);
  const rIds = rcics.map((r) => r.id), rIn = (al) => rIds.length ? `${al ? al + "." : ""}rcic_id IN (${rIds.map((x) => `'${String(x).replace(/'/g, "")}'`).join(",")})` : "0";
  const rName = (id) => (all.find((r) => r.id === id) || {}).name;
  const sets = await Promise.all([
    run(`SELECT id, name, email, phone, service, status, rcic_name, COALESCE(updated, created) AS at FROM crm_contacts
         WHERE COALESCE(partner_id,'') = '' AND (${ANY("name", "email", "referred_by", "rcic_name", "rcic_firm")} OR ${PH("phone")} LIKE ${PN} OR ${PH("whatsapp")} LIKE ${PN}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["crm", r.id, r.email], type: "crm", id: r.id, name: r.name || r.email || r.phone, sub: ["CRM", r.service, r.status, r.rcic_name ? "RCIC " + r.rcic_name : ""].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT i.id, i.form_key, i.status, i.rcic_id, u.name AS uname, u.email,
           TRIM(COALESCE(json_extract(i.data,'$.personal.given_names'),'') || ' ' || COALESCE(json_extract(i.data,'$.personal.family_name'),'')) AS applicant,
           COALESCE(i.submitted, i.updated, i.created) AS at
         FROM intakes i JOIN users u ON u.id = i.user_id
         WHERE ${DENY('i.partner_id')} AND (${ANY("u.name", "u.email")} OR ${PH("u.phone")} LIKE ${PN}
           OR ${ANY("json_extract(i.data,'$.personal.given_names')", "json_extract(i.data,'$.personal.family_name')")}
           OR ${rIn("i")}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["intake", r.id, r.email], type: "intake", id: r.id, name: r.applicant || r.uname, sub: ["Intake form", r.form_key, r.status, r.applicant && r.uname && r.applicant !== r.uname ? "account " + r.uname : "", rName(r.rcic_id) ? "RCIC " + rName(r.rcic_id) : ""].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT v.code, v.label, v.email, v.form_key, v.rcic_id, v.created AS at FROM intake_invites v
         WHERE v.archived = 0 AND v.partner_id IS NULL AND NOT EXISTS (SELECT 1 FROM intakes i WHERE i.invite_code = v.code)
           AND (${ANY("v.label", "v.email")} OR ${rIn("v")}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["invite", r.code, r.email], type: "tool:intake", id: r.code, name: r.label || r.email, sub: ["Intake link sent, not started", r.form_key, rName(r.rcic_id) ? "RCIC " + rName(r.rcic_id) : ""].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, state, rcic_id, json_extract(spec,'$.title') AS title, COALESCE(updated, created) AS at FROM quick_forms
         WHERE ${DENY('partner_id')} AND (${ANY("name", "email")} OR ${PH("phone")} LIKE ${PN} OR ${rIn()}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["quick", r.id, r.email], type: "quick", id: r.id, name: r.name, sub: ["Temporary form", r.title, r.state, rName(r.rcic_id) ? "RCIC " + rName(r.rcic_id) : ""].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, client_name, client_email, title, status, json_extract(rcic,'$.name') AS rc, COALESCE(updated, created) AS at FROM fr_reviews
         WHERE ${DENY('partner_id')} AND (${ANY("client_name", "client_email")} OR ${PH("client_phone")} LIKE ${PN} OR ${ANY("json_extract(rcic,'$.name')", "json_extract(rcic,'$.firm')")}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["review", r.id, r.client_email], type: "review", id: r.id, name: r.client_name, sub: ["Final review", r.title, r.status, r.rc ? "RCIC " + r.rc : ""].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, purpose, created AS at FROM card_requests WHERE ${DENY('partner_id')} AND (${ANY("name", "email")} OR ${PH("phone")} LIKE ${PN}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["cards", r.id, r.email], type: "cards", id: r.id, name: r.name || r.email, sub: ["Card request", r.purpose].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, num, client_name, email, service, status, rcic_name, COALESCE(updated, created) AS at FROM leads
         WHERE ${ANY("client_name", "email", "rcic_name")} OR ${PH("phone")} LIKE ${PN} OR ${PH("whatsapp")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["leads", r.id, r.email], type: "leads", id: r.id, name: r.client_name, sub: ["Lead #" + r.num, r.service, r.status, r.rcic_name ? "RCIC " + r.rcic_name : ""].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, about, created AS at FROM cc_links WHERE COALESCE(partner_id,'') = '' AND (${ANY("name", "email")} OR ${PH("phone")} LIKE ${PN}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["cchat", r.id, r.email], type: "cchat", id: r.id, name: r.name || r.email, sub: ["Chat", r.about].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT e.id, r.id AS rid, e.title, e.status, e.rcic_id, e.orig_names, r.name, r.email, r.role, COALESCE(e.updated, e.created) AS at
         FROM esign_envelopes e LEFT JOIN esign_recipients r ON r.env_id = e.id
         WHERE e.owner = 'admin' AND (${ANY("r.name", "r.email", "e.title", "e.orig_names")} OR ${rIn("e")}) ORDER BY at DESC LIMIT 40`,
      (r) => ({ who: r.rid ? ["esign", r.rid, r.email] : null, type: "esign", id: r.id, name: r.name || r.email || r.title, by: `${r.name || ""} ${r.email || ""}`, sub: [!r.role ? "eSign draft" : r.role === "cc" ? "eSign copy" : "eSign signer", r.title, r.status, rName(r.rcic_id) ? "RCIC " + rName(r.rcic_id) : ""].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, title, app_no, status, req_open, COALESCE(last_update, created) AS at FROM fs_files
         WHERE ${DENY('partner_id')} AND (${ANY("name", "email", "app_no", "title")} OR ${PH("phone")} LIKE ${PN} OR ${rIn()}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["fstatus", r.id, r.email], type: "fstatus", id: r.id, name: r.name || r.email, sub: ["File status", r.title, r.app_no, r.status, r.req_open ? "update requested" : ""].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT s.notice_id AS id, s.name, s.email, s.service, n.subject, s.at FROM cn_sends s JOIN cn_notices n ON n.id = s.notice_id
         WHERE ${ANY("s.name", "s.email", "n.subject")} OR ${PH("s.phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "notices", id: r.id, name: r.name || r.email, sub: ["Notice", r.subject, r.service].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, firm, contact, email, status, created AS at FROM partners WHERE ${ANY("firm", "contact", "email", "licence")} OR ${PH("phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "partners", id: r.id, name: r.firm, sub: ["Partner", r.contact, r.status].filter(Boolean).join(" · "), at: r.at })),
    // Tools whose records open by link (href), or by opening the tool with the name typed in its own search
    // ("tool:<tab>"; view: the sub-tab to open first, fill: false when that search box is about something else)
    run(`SELECT id, number, client_name, client_email, status, COALESCE(updated_at, created_at) AS at FROM invoices
         WHERE ${ANY("client_name", "client_email", "number")} OR ${PH("client_phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["invoice", r.id, r.client_email], type: "invoice", id: r.id, href: "/admin/invoices/#" + r.id, name: r.client_name || r.client_email || r.number, sub: ["Invoice " + r.number, r.status].join(" · "), at: r.at })),
    run(`SELECT thread_id, direction, from_name, from_addr, to_json, subject, folder, date AS at FROM wm_messages
         WHERE folder NOT IN ('trash','spam') AND ${ANY("from_name", "from_addr", "to_json", "cc_json", "subject")} ORDER BY date DESC LIMIT 30`,
      (r) => { let to = {}; try { to = JSON.parse(r.to_json || "[]")[0] || {}; } catch (e) {}
        const who = r.direction === "out" ? to.name || to.email : r.from_name || r.from_addr;
        return { type: "email", id: r.thread_id, href: "/admin/mail/#all//" + encodeURIComponent(r.thread_id), name: who, sub: ["Email " + (r.direction === "out" ? "sent" : "received"), r.subject].filter(Boolean).join(" · "), at: r.at }; }),
    run(`SELECT id, name, email, phone, uci, COALESCE(updated, created) AS at FROM fh_clients WHERE ${ANY("name", "email", "uci")} OR ${PH("phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ who: ["history", r.id, r.email], type: "tool:history", id: r.id, name: r.name, sub: "Client history", at: r.at })),
    run(`SELECT id, ref, name, email, phone, status, COALESCE(updated, created) AS at FROM student_profiles WHERE ${ANY("name", "email", "ref")} OR ${PH("phone")} LIKE ${PN} OR ${PH("whatsapp")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:students", id: r.id, name: r.name || r.email, sub: ["Student Pool", r.ref, r.status].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, status, created AS at FROM submissions WHERE ${ANY("name", "email")} OR ${PH("phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:submissions", id: r.id, name: r.name || r.email, sub: ["Candidate", r.status].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, business, email, type, created AS at FROM interest WHERE ${ANY("business", "email")} OR ${PH("phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:interest", id: r.id, name: r.business || r.email, sub: ["Employer interest", r.type].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT a.id, u.name, u.email, a.app_name, a.status, COALESCE(a.updated, a.created) AS at FROM applications a JOIN users u ON u.id = a.user_id WHERE ${ANY("u.name", "u.email")} OR ${PH("u.phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:b2b", id: r.id, name: r.name || r.email, sub: ["B2B application", r.app_name, r.status].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT p.biz_id || ':' || p.emp_id AS id, p.name, p.email, b.name AS biz, b.updated AS at FROM payroll_people p JOIN payroll_biz b ON b.id = p.biz_id
         WHERE b.deleted IS NULL AND ${PAYDENY} AND ${ANY("p.name", "p.email")} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:payroll", id: r.id, view: "Businesses", fill: false, name: r.name || r.email, sub: ["Payroll employee", r.biz].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT b.id, b.name, b.owner_email, b.updated AS at FROM payroll_biz b WHERE b.deleted IS NULL AND ${PAYDENY} AND ${ANY("b.name", "b.owner_email")} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:payroll", id: r.id, view: "Businesses", fill: false, name: r.name || r.owner_email, sub: "Payroll business", at: r.at })),
    run(`SELECT id, name, email, created AS at FROM jn_employers WHERE ${DENY("partner_id")} AND (${ANY("name", "email")} OR ${PH("phone")} LIKE ${PN}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:jobs", id: "e" + r.id, name: r.name || r.email, sub: "Job Network employer", at: r.at })),
    run(`SELECT a.id, a.name, a.email, j.title, a.status, a.created AS at FROM jn_applications a LEFT JOIN jn_jobs j ON j.id = a.job_id LEFT JOIN jn_employers e ON e.id = j.employer_id WHERE ${DENY("e.partner_id")} AND (${ANY("a.name", "a.email")} OR ${PH("a.phone")} LIKE ${PN}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:jobs", id: "a" + r.id, view: "Applications", name: r.name || r.email, sub: ["Job application", r.title, r.status].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, created AS at FROM jn_seekers WHERE ${ANY("name", "email")} OR ${PH("phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:jobs", id: "s" + r.id, fill: false, name: r.name || r.email, sub: "Job seeker account", at: r.at })),
    run(`SELECT id, name, email, subject, created AS at FROM portal_inquiries WHERE ${ANY("name", "email", "subject")} OR ${PH("phone")} LIKE ${PN} ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:jobs", id: "i" + r.id, fill: false, name: r.name || r.email, sub: ["Job board message", r.subject].filter(Boolean).join(" · "), at: r.at })),
    run(`SELECT id, name, email, status, COALESCE(updated, created) AS at FROM chat_threads WHERE COALESCE(partner_id,'') = '' AND (${ANY("name", "email")} OR ${PH("phone")} LIKE ${PN}) ORDER BY at DESC LIMIT 12`,
      (r) => ({ type: "tool:chat", id: r.id, name: r.name || r.email, sub: ["Live chat", r.status].filter(Boolean).join(" · "), at: r.at })),
  ]);
  // Closest first: a word of the name starts with what was typed (Manpreet before Ramanpreet), then the same counting the
  // details (title, service), then names that contain it, then other matches (email, file name); newest first within each.
  const starts = (x) => { const t = x.toLowerCase().split(/[^\p{L}\p{N}]+/u); return words.every((w) => t.some((y) => y.startsWith(w))); };
  const rank = (r) => (starts(String(r.name)) ? 0 : starts(`${r.name} ${r.sub}`) ? 1 : words.every((w) => String(r.name).toLowerCase().includes(w)) ? 2 : 3);
  const found = sets.flat().filter((r) => r.name).map((r) => ({ ...r, at: day(r.at), rk: rank(r) })).sort((a, b) => a.rk - b.rk || (b.at || "").localeCompare(a.at || ""));
  // one row per record (an envelope has several signers: the closest one). via "title": the person shown isn't who was searched.
  // docs: "Admin info & docs" once per client found, shown after that client's first record (after: "<type>:<id>").
  const seen = new Set(), rows = [], docs = [];
  for (const { rk, by, who, ...r } of found) {
    const k = r.type + ":" + r.id; if (seen.has(k)) continue; seen.add(k);
    if (by !== undefined && !rIds.length && !words.every((w) => by.toLowerCase().includes(w))) r.via = "title";
    rows.push(r);
    if (who && r.via !== "title" && docs.length < 8 && rows.length <= 40) {
      const p = { name: r.name, emails: mails(who[2]), phones: [] }, d = docs.find((x) => samePerson(x.p, p));
      if (d) d.p.emails = mails(d.p.emails, p.emails); else docs.push({ p, ref: who[0] + "_" + who[1], after: k });
    }
  }
  return { ok: true, rows: rows.slice(0, 40), docs: docs.map((d) => ({ ref: d.ref, name: d.p.name, email: d.p.emails[0] || "", after: d.after })), rcics: rcics.map((r) => ({ name: r.name, firm: r.firm })) };
}
