import { extras, storedExtras } from "../assets/ad-extras.js";
/* Job network audit trail: every change to an ad, with what changed (field, before, after), when, and who.
   Table jn_job_log (created automatically). Entries are never edited, and they stay after an ad is deleted.
   Who: the poster's account email, "Admin" for the WorkerPool admin console, or the system (payment, promo, expiry).
   Writers take a snapshot of the affected rows before and after the change and call logChanges(). */
import { PDFDocument, StandardFonts, rgb } from "./_vendor/pdf-lib.js";

export const AUDIT_FIELDS = {
  title: "Job title", company_name: "Company", business_address: "Business address", duties: "Duties", employment_type: "Full/part-time",
  permanence: "Permanence", hours_week: "Hours per week", language: "Language", wage_amount: "Wage", wage_unit: "Wage unit", benefits: "Benefits",
  city: "City", province: "Province", locations: "Other locations", contact_name: "Contact name", contact_email: "Contact email", contact_phone: "Contact phone",
  apply_method: "How to apply", education: "Education", experience: "Experience", noc: "NOC", teer: "TEER", stream: "Stream",
  extras_json: "Additional job details",
  duration_days: "Duration (days)", status: "Status", published_at: "Published", expires_at: "Expires", ended_at: "Ended",
};

const ready = new WeakSet();
export async function ensureAudit(env) {
  if (!env.DB || ready.has(env.DB)) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS jn_job_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, job_id TEXT NOT NULL, group_id TEXT,
    portal_slug TEXT, title TEXT, company TEXT, actor_kind TEXT NOT NULL, actor TEXT, action TEXT NOT NULL, changes TEXT)`).run();
  try { await env.DB.prepare(`CREATE INDEX IF NOT EXISTS jn_job_log_job ON jn_job_log (job_id, at)`).run(); } catch { /* exists */ }
  try { await env.DB.prepare(`CREATE INDEX IF NOT EXISTS jn_job_log_group ON jn_job_log (group_id, at)`).run(); } catch { /* exists */ }
  ready.add(env.DB);
}

// Rows keyed by id, for a WHERE clause on jn_jobs.
export async function snapshot(env, where, binds) {
  try {
    const r = await env.DB.prepare(`SELECT * FROM jn_jobs WHERE ${where}`).bind(...binds).all();
    return new Map(((r && r.results) || []).map((x) => [x.id, x]));
  } catch { return new Map(); }
}

const val = (v) => (v === null || v === undefined ? "" : String(v));
export function diff(before, after) {
  const out = [];
  for (const [k, label] of Object.entries(AUDIT_FIELDS)) {
    const a = val(before && before[k]), b = val(after && after[k]);
    if (a !== b) out.push({ field: k, label, from: a.slice(0, 4000), to: b.slice(0, 4000) });
  }
  return out;
}

/* actor: { kind: "poster" | "admin" | "system", who: "email or name" }. action: created, edited, published, ended, removed,
   expired, status, deleted. One entry per ad (board) that changed; nothing is written when nothing changed. */
export async function logChanges(env, before, after, actor, action) {
  try {
    await ensureAudit(env);
    const at = new Date().toISOString();
    const ids = new Set([...before.keys(), ...after.keys()]);
    for (const id of ids) {
      const b = before.get(id), a = after.get(id);
      const row = a || b;
      let act = action, changes;
      if (!b && a) { act = action === "edited" ? "created" : action; changes = diff(null, a).filter((c) => c.to !== ""); }
      else if (b && !a) { act = "deleted"; changes = []; }
      else { changes = diff(b, a); if (!changes.length) continue; }
      await env.DB.prepare(`INSERT INTO jn_job_log (at, job_id, group_id, portal_slug, title, company, actor_kind, actor, action, changes) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`)
        .bind(at, id, row.group_id || null, row.portal_slug || null, row.title || null, row.company_name || null,
          actor.kind, String(actor.who || "").slice(0, 200), act, JSON.stringify(changes)).run();
    }
  } catch (e) { console.warn("audit", e && e.message); /* the change itself already happened */ }
}

// Wraps a change: snapshot, run, snapshot, log.
export async function audited(env, where, binds, actor, action, fn) {
  const before = await snapshot(env, where, binds);
  const result = await fn();
  const after = await snapshot(env, where, binds);
  await logChanges(env, before, after, actor, action);
  return result;
}

export async function queryLog(env, url) {
  await ensureAudit(env);
  const p = url.searchParams, where = [], binds = [];
  const add = (sql, v) => { binds.push(v); where.push(sql.replace("?", "?" + binds.length)); };
  if (p.get("job")) add("job_id = ?", p.get("job"));
  if (p.get("group")) add("group_id = ?", p.get("group"));
  if (p.get("portal")) add("portal_slug = ?", p.get("portal"));
  if (p.get("action")) add("action = ?", p.get("action"));
  if (p.get("actor")) add("actor_kind = ?", p.get("actor"));
  if (p.get("from")) add("at >= ?", p.get("from"));
  if (p.get("to")) add("at <= ?", p.get("to") + "T23:59:59");
  if (p.get("q")) { const q = "%" + p.get("q").replace(/[%_]/g, "") + "%"; binds.push(q); const n = binds.length; where.push(`(title LIKE ?${n} OR company LIKE ?${n} OR actor LIKE ?${n} OR changes LIKE ?${n})`); }
  const r = await env.DB.prepare(`SELECT * FROM jn_job_log ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY at DESC, id DESC LIMIT 2000`).bind(...binds).all();
  return ((r && r.results) || []).map((x) => ({ ...x, changes: (() => { try { return JSON.parse(x.changes || "[]"); } catch { return []; } })() }));
}

export function logCsvRows(entries) {
  const out = [];
  for (const e of entries) {
    if (!e.changes.length) out.push({ at: e.at, board: e.portal_slug, job_id: e.job_id, title: e.title, company: e.company, action: e.action, who: e.actor, actor_kind: e.actor_kind, field: "", before: "", after: "" });
    for (const c of e.changes) out.push({ at: e.at, board: e.portal_slug, job_id: e.job_id, title: e.title, company: e.company, action: e.action, who: e.actor, actor_kind: e.actor_kind, field: c.label, before: c.from, after: c.to });
  }
  return out;
}

/* ---- PDF of one or many ads, each with its full details and change history ---- */
const latin = (s) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...")
  .replace(/[^\x0a\x20-\x7e\xa0-\xff]/g, "");
export async function adsPdf(ads, logsByJob, boardName) {
  const doc = await PDFDocument.create();
  const F = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 48, GREY = rgb(0.35, 0.38, 0.4);
  let page, y;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const wrap = (text, font, size, width) => {
    const lines = [];
    for (const para of latin(text).split("\n")) {
      let line = "";
      for (let word of para.split(/\s+/)) {
        while (font.widthOfTextAtSize(word,size)>width) {
          if (line) { lines.push(line); line=""; }
          const n=Math.max(1,Math.floor(width/(size*1.1)));
          lines.push(word.slice(0,n));
          word=word.slice(n);
        }
        const t = line ? line + " " + word : word;
        if (font.widthOfTextAtSize(t, size) > width && line) { lines.push(line); line = word; } else line = t;
      }
      lines.push(line);
    }
    return lines;
  };
  const write = (text, { font = F, size = 10, color = rgb(0, 0, 0), x = M, width = W - 2 * M, gap = 2 } = {}) => {
    for (const l of wrap(text, font, size, width)) {
      if (y < M + size) newPage();
      page.drawText(l, { x, y: y - size, size, font, color });
      y -= size + gap;
    }
  };
  for (const ad of ads) {
    newPage();
    write(`${boardName(ad.portal_slug)} · Ad ID ${ad.id}`, { size: 8, color: GREY });
    y -= 4;
    write(ad.title || "Untitled", { font: B, size: 16 });
    write(`${ad.company_name || ""} · ${[ad.city, ad.province].filter(Boolean).join(", ")}`, { size: 11, color: GREY });
    y -= 6;
    write(`Status: ${ad.status}   Published: ${(ad.published_at || "-").slice(0, 10)}   Expires: ${(ad.expires_at || "-").slice(0, 10)}${ad.ended_at ? "   Ended: " + ad.ended_at.slice(0, 10) : ""}${logsByJob ? "   Poster: "+(ad.employer_email || "-") : ""}`, { size: 9 });
    y -= 6;
    for (const [k, label] of Object.entries(AUDIT_FIELDS)) {
      if (["title", "status", "published_at", "expires_at", "ended_at"].includes(k) || ad[k] === null || ad[k] === undefined || ad[k] === "") continue;
      if (k === "extras_json") {
        const fields = storedExtras(ad);
        for (const [key,name] of extras) if (fields[key]) write(name + ": " + fields[key]);
        continue;
      }
      write(label, { font: B, size: 9, gap: 1 });
      write(String(ad[k]), { size: 9.5 });
      y -= 3;
    }
    if (!logsByJob) continue;
    const log = logsByJob.get(ad.id) || [];
    y -= 6;
    write(`Change history (${log.length})`, { font: B, size: 12 });
    if (!log.length) write("No recorded changes. Changes are recorded from December 12, 2026.", { size: 9, color: GREY });
    for (const e of log.slice().reverse()) {
      write(`${e.at.replace("T", " ").slice(0, 19)} UTC · ${e.action} · by ${e.actor || e.actor_kind}`, { font: B, size: 9, gap: 1 });
      for (const c of e.changes) write(`${c.label}: "${String(c.from).slice(0, 300)}" -> "${String(c.to).slice(0, 300)}"`, { size: 8.5, x: M + 10, width: W - 2 * M - 10 });
      y -= 3;
    }
  }
  if (!ads.length) { newPage(); write("No ads match.", { size: 12 }); }
  return doc.save();
}
