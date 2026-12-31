/* Temporary forms (admin → Temporary forms): the admin types a client's name, ticks only the parts needed
   (personal details, passport, family information, documents…) and gets a link the client opens WITHOUT signing up.
   Every part reuses the questions and documents of the full intake forms (intake-config.js), so wording, conditions
   and IRCC field names stay the same everywhere.

   A temporary form is frozen when it's created: the built sections and documents are stored with it (quick_forms.spec),
   so editing this file never changes a link already sent.

   Block:   { id, label, group, secs: [[formKey, sectionId], …], docs: [[formKey, docKey], …], h: help for the admin }
   A block with no secs is documents only. The admin can untick any single document of a block. */
import { FORMS, ASK_TYPES } from "./intake-config.js";

export const QUICK_GROUPS = ["Identity", "Family", "Education, work and language", "Travel and history", "Status in Canada", "Money", "Other"];

// One-tap picks offered above the list: [label, blocks, documents] (CRM; Temporary forms and Telegram have the same ones).
export const QUICK_PRESETS = [
  ["Passport + personal", ["personal", "passport"], ["passport", "photo"]],
  ["Family information", ["personal", "marital", "family"], ["marriage", "common_law", "divorce"]],
  ["Education + work", ["education", "jobs", "language"], ["education", "eca", "edu_canada", "resume", "job_letter", "payslips", "language"]],
  ["Inside Canada status", ["personal", "passport", "entry", "status"], ["passport", "status_doc", "first_stamp", "prev_permits"]],
];

export const BLOCKS = [
  { id: "personal", group: "Identity", label: "Personal details", h: "Name, other names, sex, date and place of birth, citizenship", secs: [["trv-out", "personal"]], docs: [["trv-out", "name_docs"]] },
  { id: "passport", group: "Identity", label: "Passport and ID details", h: "Passport number and dates, national ID, US green card", secs: [["trv-out", "passport"]], docs: [["trv-out", "passport"], ["trv-out", "old_passports"], ["trv-out", "national_id"]] },
  { id: "photo", group: "Identity", label: "Digital photo", secs: [], docs: [["trv-out", "photo"]] },
  { id: "contact", group: "Identity", label: "Contact details and address", h: "Email, phone, WhatsApp, mailing and home address", secs: [["trv-out", "contact"]], docs: [] },

  { id: "marital", group: "Family", label: "Marital status", h: "Current and previous marriages or common-law relationships", secs: [["trv-out", "marital"]], docs: [["trv-out", "marriage"], ["trv-out", "common_law"], ["trv-out", "divorce"]] },
  { id: "family", group: "Family", label: "Family information (IMM 5707)", h: "Spouse, children, parents, brothers and sisters", secs: [["trv-out", "family"]], docs: [] },

  { id: "education", group: "Education, work and language", label: "Education", h: "Highest level and every post-secondary school, plus 12th-onwards documents, an ECA if available, and Canadian education if applicable", secs: [["trv-out", "education"], ["trv-out", "schools"]], docs: [["wp-ext", "education"], ["wp-ext", "eca"], ["wp-ext", "edu_canada"]] },
  { id: "jobs", group: "Education, work and language", label: "Work history (past 10 years)", h: "Every job or activity, newest first, no gaps", secs: [["trv-out", "jobs"]], docs: [["wp-ext", "resume"], ["trv-out", "job_letter"], ["trv-out", "payslips"], ["wp-ext", "experience"]] },
  { id: "language", group: "Education, work and language", label: "Languages and language test", secs: [["trv-out", "language"]], docs: [["wp-ext", "language"]] },

  { id: "residence", group: "Travel and history", label: "Country of residence (past 5 years)", secs: [["trv-out", "residence"], ["trv-out", "prev_res"]], docs: [["trv-out", "res_status"]] },
  { id: "travel", group: "Travel and history", label: "Travel history", h: "Earlier Canada visits, US/UK/Schengen visas, trips abroad", secs: [["trv-out", "travel"], ["trv-out", "trips"]], docs: [["trv-out", "canada_visas"], ["trv-out", "other_visas"]] },
  { id: "background", group: "Travel and history", label: "Background questions", h: "IRCC's refusals, criminality, health, military and government questions", secs: [["trv-out", "background"], ["trv-out", "military"], ["trv-out", "govpos"], ["trv-out", "memberships"]], docs: [["trv-out", "refusals"], ["trv-out", "court"], ["trv-out", "service"]] },

  { id: "entry", group: "Status in Canada", label: "Entry to Canada and trips out", h: "First and most recent entry, every trip outside Canada since", secs: [["vr-in", "entry"], ["vr-in", "exits"]], docs: [["vr-in", "first_stamp"], ["vr-in", "entry_stamp"]] },
  { id: "status", group: "Status in Canada", label: "Current status and earlier permits", h: "Permit or visitor record held now, earlier permits, maintained status", secs: [["vr-in", "status"], ["vr-in", "permits"]], docs: [["vr-in", "status_doc"], ["vr-in", "prev_permits"], ["vr-in", "maint_proof"], ["vr-in", "visa"], ["vr-in", "ime"]] },

  { id: "money", group: "Money", label: "Financial documents", secs: [], docs: [["trv-out", "bank"], ["trv-out", "itr"], ["trv-out", "assets"], ["trv-out", "property"]] },

  { id: "notes", group: "Other", label: "Anything else (free text)", secs: [["trv-out", "extra"]], docs: [] },
  { id: "otherdocs", group: "Other", label: "Translations and other documents", secs: [], docs: [["trv-out", "translations"], ["trv-out", "other"]] },
];

const sectionOf = (fk, sid) => { const f = FORMS[fk]; const s = f && f.sections.find((x) => x.id === sid); if (!s) throw new Error(`quick-config: no section ${fk}/${sid}`); return s; };
const docOf = (fk, dk) => { const f = FORMS[fk]; const d = f && f.docs.find((x) => x.k === dk); if (!d) throw new Error(`quick-config: no document ${fk}/${dk}`); return d; };

// The admin's picker: each block with its documents resolved (label, help).
export function blockList() {
  return BLOCKS.map((b) => ({ ...b, docList: b.docs.map(([fk, dk]) => { const d = docOf(fk, dk); return { k: dk, l: d.l, h: d.h || "" }; }), secTitles: b.secs.map(([fk, sid]) => sectionOf(fk, sid).title) }));
}

export const CUSTOM_SEC = "x_custom";
const condSecs = (cond) => String(cond || "").split(/[&;]/).map((p) => p.trim()).filter(Boolean).map((p) => (p === "$minor" ? "personal" : p[0] === "@" ? null : p.split(/!=|=/)[0].split(".")[0]));

/* Build the client's form from what the admin picked.
   pick = { blocks: [ids whose questions to ask], docs: [document keys to ask for], questions: [{ l, t, h }], customDocs: [{ l, h }], title }
   Every document picked is required while it shows. A document's condition is kept only when the section it reads is
   in the form (e.g. the marriage certificate follows the marital status answer); otherwise it always shows. */
export function buildSpec(pick) {
  const want = new Set(Array.isArray(pick.blocks) ? pick.blocks : []), wantDocs = new Set(Array.isArray(pick.docs) ? pick.docs : []);
  const sections = [], seen = new Set(), docs = [], dseen = new Set(), parts = [];
  for (const b of BLOCKS) {
    if (!want.has(b.id) || !b.secs.length) continue;
    parts.push(b.label);
    for (const [fk, sid] of b.secs) if (!seen.has(sid)) { seen.add(sid); sections.push(sectionOf(fk, sid)); }
  }
  const qs = (Array.isArray(pick.questions) ? pick.questions : []).slice(0, 30).map((q, i) => ({
    k: "q" + (i + 1), l: String(q.l || "").trim().slice(0, 300), t: ASK_TYPES[q.t] ? q.t : "ta", h: String(q.h || "").trim().slice(0, 300) || undefined, r: q.r === false ? 0 : 1, full: 1,
  })).filter((q) => q.l);
  if (qs.length) { sections.push({ id: CUSTOM_SEC, title: "Other questions", fields: qs }); parts.push(`${qs.length} other question${qs.length === 1 ? "" : "s"}`); }
  for (const b of BLOCKS) for (const [fk, dk] of b.docs) {
    if (!wantDocs.has(dk) || dseen.has(dk)) continue; dseen.add(dk);
    const d = docOf(fk, dk), keepIf = d.if && condSecs(d.if).every((s) => s === null || seen.has(s));
    docs.push({ k: d.k, l: d.l, h: d.h, r: 1, ...(keepIf ? { if: d.if } : {}) });
  }
  const cd = (Array.isArray(pick.customDocs) ? pick.customDocs : []).slice(0, 30).map((d, i) => ({ k: "x_doc" + (i + 1), l: String(d.l || "").trim().slice(0, 200), h: String(d.h || "").trim().slice(0, 300) || undefined, r: 1 })).filter((d) => d.l);
  docs.push(...cd);
  // e.g. "Personal details, Family information + 3 documents", or for documents only "Documents: Passport, Digital photo"
  const short = (d) => d.l.split(/[:(,]/)[0].trim();
  const auto = parts.length ? parts.join(", ") + (docs.length ? ` + ${docs.length} document${docs.length === 1 ? "" : "s"}` : "")
    : "Documents: " + docs.slice(0, 4).map(short).join(", ") + (docs.length > 4 ? ` and ${docs.length - 4} more` : "");
  return { v: 1, title: String(pick.title || "").trim().slice(0, 120) || auto.slice(0, 160), parts, sections, docs };
}

export const QUICK_CONSENT = "I confirm the information I give in this form is true and complete. I give my consent to WorkerPool to use this information and these documents only to prepare my application. I understand that once my file is complete, the WorkerPool team will permanently destroy the documents I uploaded.";
