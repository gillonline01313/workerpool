/* Resume database for each job board.
   A job seeker (accounts are per board) can add a resume profile: headline, the work they want, city, experience, skills,
   a short summary and their resume file. It is shown to employers only after the seeker ticks the consent box, and they can
   hide or delete it any time (deleting the seeker account deletes it too).
   Signed-in posters can search the profiles on a board. Everyone signed in sees the summary (first name and last initial,
   headline, place, experience, skills). Full name, email, phone and the resume file are shown to posters who have a live ad
   or a yearly plan on that board: a reason to post, and it keeps candidates' details with employers who are actually hiring.
   Each full view is logged (jn_profile_views) and the seeker sees how many employers viewed them.
   Tables are created on first use. Files are in R2 (RESUMES) under profiles/<board>/<seeker>/. */
import { PORTALS, PROVINCES, subscriptionCovers } from "../assets/job-check.js";

export const PROFILE_CONSENT_V = 1;
export const profileConsent = (board) => `I agree that WorkerPool shows my resume profile (name, headline, city, experience, skills, summary and resume file) and my email and phone to employers who are signed in to ${board}, so they can contact me about jobs. I can hide or delete my profile at any time.`;

const ready = new WeakSet();
async function ensure(env) {
  if (ready.has(env.DB)) return;
  for (const st of [
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS jn_profiles (seeker_id TEXT PRIMARY KEY, portal_slug TEXT NOT NULL, headline TEXT, desired TEXT,
      city TEXT, province TEXT, years TEXT, skills TEXT, summary TEXT, availability TEXT, work_types TEXT,
      resume_key TEXT, resume_name TEXT, resume_type TEXT, visible INTEGER NOT NULL DEFAULT 0, consent_at TEXT, consent_text TEXT, consent_v INTEGER,
      created TEXT NOT NULL, updated TEXT NOT NULL)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS jn_profiles_board ON jn_profiles (portal_slug, visible, updated)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS jn_profile_views (id INTEGER PRIMARY KEY AUTOINCREMENT, seeker_id TEXT NOT NULL, employer_id TEXT NOT NULL, at TEXT NOT NULL)`),
  ]) await st.run();
  ready.add(env.DB);
}

const s = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const block = (v, n) => String(v ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);
const YEARS = ["Less than 1 year", "1 to 2 years", "3 to 5 years", "6 to 10 years", "More than 10 years"];
const AVAIL = ["Now", "Within 2 weeks", "Within a month", "Later"];
const TYPES = ["Full-time", "Part-time", "Permanent", "Temporary", "Seasonal"];
const shortName = (name) => { const p = String(name || "").trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || "Candidate"; };

export function cleanProfile(b) {
  const prov = String(b.province || "").toUpperCase();
  const types = (Array.isArray(b.work_types) ? b.work_types : String(b.work_types || "").split(",")).map((t) => s(t, 20)).filter((t) => TYPES.includes(t));
  return {
    headline: s(b.headline, 120), desired: s(b.desired, 160), city: s(b.city, 80), province: PROVINCES[prov] ? prov : "",
    years: YEARS.includes(b.years) ? b.years : "", skills: s(b.skills, 400), summary: block(b.summary, 1500),
    availability: AVAIL.includes(b.availability) ? b.availability : "", work_types: types.join(", "),
  };
}

// Has this poster a live ad, or a yearly plan, on the board? (Gives full contact details and the resume file.)
export async function posterHasAccess(env, employerId, slug, activeSubs) {
  const ad = await env.DB.prepare(`SELECT 1 AS y FROM jn_jobs WHERE employer_id = ?1 AND portal_slug = ?2 AND status = 'active' AND expires_at > ?3 LIMIT 1`)
    .bind(employerId, slug, new Date().toISOString()).first();
  if (ad) return true;
  return subscriptionCovers(await activeSubs(env, employerId), [slug]);
}

/* Routes under /api/jobs/:
     GET  seeker/profile            the signed-in seeker's own profile (and how many employers viewed it)
     POST seeker/profile            save it: multipart form (fields, optional "resume" file, "consent"=yes to show it)
     POST seeker/profile/delete     delete it and its file
     GET  resumes?board=&q=&province=&type=&offset=   search a board's visible profiles (signed-in posters)
     GET  resumes/view?id=          one profile; contact details for posters with access
     GET  resumes/file?id=          the resume file, for posters with access
   h: helpers from functions/_jobs.js { getSeeker, getEmployer, activeSubs, resumeCheck, ok, fail, hostSlug } */
export async function resumesRoute(route, method, env, request, url, h) {
  if (!["seeker/profile", "seeker/profile/delete", "resumes", "resumes/view", "resumes/file"].includes(route)) return null;
  await ensure(env);
  const { ok, fail } = h;

  if (route.startsWith("seeker/")) {
    const slug = h.hostSlug(request) || (PORTALS[url.searchParams.get("portal")] ? url.searchParams.get("portal") : "");
    if (!slug) return fail("Choose a job board.");
    const u = await h.getSeeker(request, env, slug);
    if (!u) return fail("Sign in to your job seeker account.", 401);
    const mine = await env.DB.prepare(`SELECT * FROM jn_profiles WHERE seeker_id = ?1`).bind(u.id).first();
    if (route === "seeker/profile" && method === "GET") {
      const views = mine ? (await env.DB.prepare(`SELECT COUNT(DISTINCT employer_id) AS n FROM jn_profile_views WHERE seeker_id = ?1`).bind(u.id).first()).n : 0;
      return ok({ profile: mine ? publicOwn(mine) : null, views, consent: profileConsent(PORTALS[slug].name) });
    }
    if (route === "seeker/profile/delete" && method === "POST") {
      if (mine?.resume_key && env.RESUMES) await env.RESUMES.delete(mine.resume_key).catch(() => {});
      await env.DB.prepare(`DELETE FROM jn_profiles WHERE seeker_id = ?1`).bind(u.id).run();
      await env.DB.prepare(`DELETE FROM jn_profile_views WHERE seeker_id = ?1`).bind(u.id).run();
      return ok({ deleted: true });
    }
    if (route === "seeker/profile" && method === "POST") {
      if (request.headers.has("origin") && request.headers.get("origin") !== url.origin) return fail("Invalid request.", 403);
      let form;
      try { form = await request.formData(); } catch { return fail("The form couldn't be read."); }
      const f = cleanProfile(Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string").map(([k, v]) => [k, k === "work_types" ? form.getAll("work_types") : v])));
      if (!f.headline || !f.desired) return fail("Add a headline and the kind of work you want.");
      const show = form.get("visible") === "yes";
      if (show && form.get("consent") !== "yes") return fail("Tick the consent box to let employers see your profile.");
      const now = new Date().toISOString();
      let file = { key: mine?.resume_key || null, name: mine?.resume_name || null, type: mine?.resume_type || null };
      const upload = form.get("resume");
      if (upload && typeof upload !== "string" && upload.size) {
        const buf = await upload.arrayBuffer();
        const checked = h.resumeCheck(upload.name, buf);
        if (checked.error) return fail(checked.error);
        if (!env.RESUMES) return fail("Resume storage isn't available right now.", 503);
        const key = `profiles/${slug}/${u.id}/${crypto.randomUUID()}.${checked.ext}`;
        await env.RESUMES.put(key, buf, { httpMetadata: { contentType: checked.mime } });
        if (file.key) await env.RESUMES.delete(file.key).catch(() => {});
        file = { key, name: s(upload.name, 120), type: checked.mime };
      }
      if (show && !file.key) return fail("Add your resume file before showing your profile to employers.");
      const consentAt = show ? (mine?.visible && mine?.consent_v === PROFILE_CONSENT_V ? mine.consent_at : now) : mine?.consent_at || null;
      await env.DB.prepare(`INSERT INTO jn_profiles (seeker_id, portal_slug, headline, desired, city, province, years, skills, summary, availability, work_types,
          resume_key, resume_name, resume_type, visible, consent_at, consent_text, consent_v, created, updated)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?19)
        ON CONFLICT(seeker_id) DO UPDATE SET headline=?3, desired=?4, city=?5, province=?6, years=?7, skills=?8, summary=?9, availability=?10, work_types=?11,
          resume_key=?12, resume_name=?13, resume_type=?14, visible=?15, consent_at=?16, consent_text=?17, consent_v=?18, updated=?19`)
        .bind(u.id, slug, f.headline, f.desired, f.city, f.province, f.years, f.skills, f.summary, f.availability, f.work_types,
          file.key, file.name, file.type, show ? 1 : 0, consentAt, show ? profileConsent(PORTALS[slug].name) : mine?.consent_text || null, show ? PROFILE_CONSENT_V : mine?.consent_v || null, now).run();
      return ok({ profile: publicOwn(await env.DB.prepare(`SELECT * FROM jn_profiles WHERE seeker_id = ?1`).bind(u.id).first()) });
    }
    return fail("Not found.", 404);
  }

  // Employer side
  if (method !== "GET") return fail("Not found.", 404);
  const e = await h.getEmployer(request, env);
  if (!e) return fail("Sign in to your poster account to browse resumes.", 401);
  const slug = h.hostSlug(request) || (PORTALS[url.searchParams.get("board")] ? url.searchParams.get("board") : "");
  if (!slug) return fail("Choose a job board.");
  const access = await posterHasAccess(env, e.id, slug, h.activeSubs);

  if (route === "resumes") {
    const where = ["p.portal_slug = ?1", "p.visible = 1"], binds = [slug];
    const q = s(url.searchParams.get("q"), 60).toLowerCase();
    if (q) { binds.push(`%${q}%`); const ph = "?" + binds.length; where.push(`(LOWER(p.headline) LIKE ${ph} OR LOWER(p.desired) LIKE ${ph} OR LOWER(p.skills) LIKE ${ph} OR LOWER(p.summary) LIKE ${ph} OR LOWER(p.city) LIKE ${ph})`); }
    const prov = String(url.searchParams.get("province") || "").toUpperCase();
    if (PROVINCES[prov]) { binds.push(prov); where.push(`p.province = ?${binds.length}`); }
    const type = url.searchParams.get("type");
    if (TYPES.includes(type)) { binds.push(`%${type}%`); where.push(`p.work_types LIKE ?${binds.length}`); }
    const offset = Math.min(2000, Math.max(0, parseInt(url.searchParams.get("offset"), 10) || 0));
    const total = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM jn_profiles p WHERE ${where.join(" AND ")}`).bind(...binds).first()).n;
    const rows = (await env.DB.prepare(`SELECT p.*, k.name FROM jn_profiles p JOIN jn_seekers k ON k.id = p.seeker_id WHERE ${where.join(" AND ")}
      ORDER BY p.updated DESC LIMIT 20 OFFSET ${offset}`).bind(...binds).all()).results || [];
    return ok({ board: slug, access, total, profiles: rows.map((r) => summary(r)) });
  }
  const r = await env.DB.prepare(`SELECT p.*, k.name, k.email, k.phone FROM jn_profiles p JOIN jn_seekers k ON k.id = p.seeker_id WHERE p.seeker_id = ?1 AND p.portal_slug = ?2 AND p.visible = 1`)
    .bind(String(url.searchParams.get("id") || ""), slug).first();
  if (!r) return fail("That profile isn't available any more.", 404);
  if (route === "resumes/view") {
    if (access) await env.DB.prepare(`INSERT INTO jn_profile_views (seeker_id, employer_id, at) VALUES (?1, ?2, ?3)`).bind(r.seeker_id, e.id, new Date().toISOString()).run();
    return ok({ access, profile: { ...summary(r), summary: r.summary || "", ...(access ? { name: r.name, email: r.email, phone: r.phone || "", resume: !!r.resume_key, resume_name: r.resume_name || "" } : {}) },
      ...(access ? {} : { locked: `Contact details and the resume are shown to posters with a live ad or a yearly plan on ${PORTALS[slug].name}.` }) });
  }
  if (route === "resumes/file") {
    if (!access) return fail(`Post an ad on ${PORTALS[slug].name} to download resumes.`, 403);
    if (!r.resume_key || !env.RESUMES) return fail("No resume file.", 404);
    const obj = await env.RESUMES.get(r.resume_key);
    if (!obj) return fail("No resume file.", 404);
    await env.DB.prepare(`INSERT INTO jn_profile_views (seeker_id, employer_id, at) VALUES (?1, ?2, ?3)`).bind(r.seeker_id, e.id, new Date().toISOString()).run();
    const name = String(r.resume_name || "resume").replace(/[^\w.\- ]/g, "_");
    return new Response(obj.body, { headers: { "content-type": r.resume_type || "application/octet-stream", "content-disposition": `attachment; filename="${name}"`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  }
  return null;
}

function summary(r) {
  return { id: r.seeker_id, short_name: shortName(r.name), headline: r.headline || "", desired: r.desired || "", city: r.city || "", province: r.province || "",
    years: r.years || "", skills: r.skills || "", availability: r.availability || "", work_types: r.work_types || "", updated: String(r.updated || "").slice(0, 10) };
}
function publicOwn(r) {
  return { headline: r.headline || "", desired: r.desired || "", city: r.city || "", province: r.province || "", years: r.years || "", skills: r.skills || "",
    summary: r.summary || "", availability: r.availability || "", work_types: r.work_types || "", resume_name: r.resume_name || "", visible: !!r.visible, updated: r.updated };
}

// For seekerDelete in functions/_jobs.js
export async function deleteProfile(env, seekerId) {
  try {
    await ensure(env);
    const p = await env.DB.prepare(`SELECT resume_key FROM jn_profiles WHERE seeker_id = ?1`).bind(seekerId).first();
    if (p?.resume_key && env.RESUMES) await env.RESUMES.delete(p.resume_key).catch(() => {});
    await env.DB.prepare(`DELETE FROM jn_profiles WHERE seeker_id = ?1`).bind(seekerId).run();
    await env.DB.prepare(`DELETE FROM jn_profile_views WHERE seeker_id = ?1`).bind(seekerId).run();
  } catch { /* no profile */ }
}
