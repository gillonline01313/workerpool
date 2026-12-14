// Canadian LMIA job-network rules shared by the browser and the server.
// Pricing, the four boards, the ESDC wage-stream check, and the 12-field checklist.
// Nothing here reads the network, the database, or the page.

export const PORTAL_ORDER = ["newcomer", "youth", "aboriginal", "jobsforall"];

export const PORTALS = {
  newcomer: {
    slug: "newcomer",
    host: "newcomerjobspool.ca",
    email: "info@newcomerjobspool.ca",
    name: "Newcomer Jobs Pool",
    audience: "Newcomers and immigrants to Canada",
    esdc: "ESDC low-wage LMIA underrepresented group: newcomers and immigrants",
    group: "underrepresented",
    defaultStream: "low",
  },
  youth: {
    slug: "youth",
    host: "youthjobspool.ca",
    email: "info@youthjobspool.ca",
    name: "Youth Jobs Pool",
    audience: "Canadian youth ages 15 to 30",
    esdc: "ESDC low-wage LMIA mandatory youth recruitment group",
    group: "underrepresented",
    defaultStream: "low",
  },
  aboriginal: {
    slug: "aboriginal",
    host: "aboriginaljobspool.ca",
    email: "info@aboriginaljobspool.ca",
    name: "Aboriginal Jobs Pool",
    audience: "Indigenous peoples in Canada (First Nations, Inuit and Métis)",
    esdc: "ESDC low-wage LMIA underrepresented group: Aboriginal peoples",
    group: "underrepresented",
    defaultStream: "low",
  },
  jobsforall: {
    slug: "jobsforall",
    host: "jobsforallpool.ca",
    email: "info@jobsforallpool.ca",
    name: "Jobs For All Pool",
    audience: "Job seekers across Canada",
    esdc: "ESDC high-wage LMIA national-in-scope job board",
    group: "national",
    defaultStream: "high",
  },
};

export const PRICES = { adOne: 999, adAll: 1999, subOne: 15000, subAll: 45000 };
// How long an ad runs. The poster picks one; 1 year unless they choose 6 or 3 months. Even the shortest (13 weeks)
// is longer than the 8 weeks (low-wage) or 4 weeks (high-wage) of consecutive advertising the boards used to run.
export const AD_LENGTHS = [[365, "1 year"], [182, "6 months"], [91, "3 months"]];
export const DEFAULT_AD_DAYS = 365;
export const lengthLabel = (days) => (AD_LENGTHS.find(([d]) => d === Number(days)) || [0, `${Number(days) || DEFAULT_AD_DAYS} days`])[1];

// ESDC hourly wage threshold = provincial/territorial median hourly wage + 20%.
// At or above the threshold the position is high-wage; below it, low-wage.
// Source: canada.ca "Hire a temporary foreign worker in a high-wage or low-wage position",
// figures for LMIAs received on or after July 17, 2026 (page modified 2026-10-07).
export const WAGE_THRESHOLDS = {
  asOf: "2026-07-17",
  source: "https://www.canada.ca/en/employment-social-development/services/foreign-workers/median-wage.html",
  hourly: {
    AB: 37.5, BC: 38.4, MB: 31.33, NB: 31.73, NL: 33.6, NT: 48, NS: 31.96,
    NU: 45, ON: 36.92, PE: 31.2, QC: 36, SK: 34.62, YT: 45.6,
  },
};

// General adult minimum wage in force on 2026-12-12. Same rates as scripts/wages/minimum-wages.json.
export const MINIMUM_WAGES = {
  asOf: "2026-12-12",
  hourly: {
    NL: 16.35, PE: 17.3, NS: 17, NB: 15.9, QC: 16.6, ON: 17.95, MB: 16.4,
    SK: 15.7, AB: 15, BC: 18.25, YT: 18.51, NT: 17.2, NU: 20.17,
  },
};

export const PROVINCES = {
  AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick",
  NL: "Newfoundland and Labrador", NS: "Nova Scotia", NT: "Northwest Territories",
  NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec",
  SK: "Saskatchewan", YT: "Yukon",
};

export const CONSENT_V = 1;
export const CONSENT_TEXT = "I consent to WorkerPool collecting my name, contact details and resume and disclosing them to the employer who posted this job, so they can consider my application. WorkerPool is a job board and data processor. It is not my employer, not a regulated Canadian immigration consultant, and not a law firm. This consent is for the Personal Information Protection and Electronic Documents Act (PIPEDA), Alberta's Personal Information Protection Act, British Columbia's Personal Information Protection Act, and Quebec's Act respecting the protection of personal information in the private sector (Law 25), as each applies. WorkerPool will email me only about this application. I can ask WorkerPool to delete my account and resume. The employer may keep a record that I applied, because that record is part of their recruitment file.";

const PROVINCE_ALIASES = {
  alberta: "AB", "british columbia": "BC", bc: "BC", manitoba: "MB", "new brunswick": "NB",
  "newfoundland and labrador": "NL", newfoundland: "NL", labrador: "NL", "nova scotia": "NS",
  "northwest territories": "NT", nwt: "NT", nunavut: "NU", ontario: "ON",
  "prince edward island": "PE", pei: "PE", quebec: "QC", québec: "QC", saskatchewan: "SK", yukon: "YT",
};

function parseAmount(v) {
  let s = String(v ?? "").trim().replace(/\$/g, "").replace(/\s/g, "");
  if (/,/.test(s) && /\.\d{1,2}$/.test(s)) s = s.replace(/,/g, "");
  else if (/,\d{1,2}$/.test(s) && !/\./.test(s)) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export function provinceCode(value) {
  const raw = String(value || "").trim();
  if (PROVINCES[raw.toUpperCase()]) return raw.toUpperCase();
  return PROVINCE_ALIASES[raw.toLowerCase()] || "";
}

export function money(cents) {
  const n = Number(cents) || 0;
  return "$" + (n / 100).toLocaleString("en-CA", { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 });
}

export function defaultPortals(stream) {
  return stream === "high" ? ["jobsforall"] : PORTAL_ORDER.slice();
}

export function normalizeAdPortals(slugs) {
  const set = [];
  for (const s of slugs || []) if (PORTALS[s] && !set.includes(s)) set.push(s);
  if (!set.length) return { error: "Choose at least one job board." };
  if (set.length === 1) {
    return { portals: set, cents: PRICES.adOne, bundle: false, label: PORTALS[set[0]].name + " only" };
  }
  return { portals: PORTAL_ORDER.slice(), cents: PRICES.adAll, bundle: true, label: "All 4 job boards" };
}

export function subQuote(scope, portal) {
  if (scope === "network") return { cents: PRICES.subAll, scope: "network", portal: null, portals: PORTAL_ORDER.slice(), label: "Unlimited ads on all 4 boards" };
  if (!PORTALS[portal]) return { error: "Choose the board this yearly plan is for." };
  return { cents: PRICES.subOne, scope: "portal", portal, portals: [portal], label: "Unlimited ads on " + PORTALS[portal].name };
}

export function subscriptionCovers(subs, portals, nowIso = new Date().toISOString()) {
  const active = (subs || []).filter((s) => (s.status === "active" || s.status === "trialing") && (!s.period_end || s.period_end > nowIso));
  if (active.some((s) => s.scope === "network")) return true;
  const have = new Set(active.filter((s) => s.scope === "portal" && s.portal_slug).map((s) => s.portal_slug));
  return portals.every((p) => have.has(p));
}

// The ad's length in days: the poster's choice if it is one of AD_LENGTHS, otherwise 1 year. (stream no longer sets it.)
export function durationFor(stream, chosen) {
  const d = parseInt(chosen, 10);
  return AD_LENGTHS.some(([days]) => days === d) ? d : DEFAULT_AD_DAYS;
}

export function cleanJobFields(b) {
  const s = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const block = (v, n) => String(v ?? "").replace(/\r/g, "").trim().slice(0, n);
  const hours = Number(String(b.hours_week ?? "").replace(/[^\d.]/g, ""));
  const wage = parseAmount(b.wage_amount);
  const noc = String(b.noc ?? "").replace(/\D/g, "").slice(0, 5);
  let teer = String(b.teer ?? "").replace(/\D/g, "").slice(0, 1);
  if (!teer && noc.length === 5 && /[0-5]/.test(noc[1])) teer = noc[1];
  const unit = ["hour", "week", "month", "year"].includes(b.wage_unit) ? b.wage_unit : "hour";
  return {
    company_name: s(b.company_name, 160),
    business_address: s(b.business_address, 300),
    title: s(b.title, 160),
    duties: block(b.duties, 8000),
    employment_type: ["full-time", "part-time"].includes(b.employment_type) ? b.employment_type : "",
    permanence: ["permanent", "seasonal", "temporary", "casual", "contract"].includes(b.permanence) ? b.permanence : "",
    hours_week: Number.isFinite(hours) && hours > 0 ? Math.round(hours * 10) / 10 : null,
    language: s(b.language, 240),
    wage_amount: Number.isFinite(wage) && wage > 0 ? Math.round(wage * 100) / 100 : null,
    wage_unit: unit,
    benefits: block(b.benefits, 2000),
    city: s(b.city, 80),
    province: provinceCode(b.province),
    locations: s(b.locations, 400),
    contact_name: s(b.contact_name, 120),
    contact_email: s(b.contact_email, 160).toLowerCase(),
    contact_phone: s(b.contact_phone, 40),
    apply_method: s(b.apply_method, 400),
    education: block(b.education, 2000),
    experience: block(b.experience, 2000),
    noc,
    teer,
    stream: b.stream === "high" ? "high" : "low",
  };
}

export function hourlyWage(fields) {
  const amt = Number(fields.wage_amount);
  if (!Number.isFinite(amt) || amt <= 0) return null;
  const hours = Number(fields.hours_week) > 0 ? Number(fields.hours_week) : 40;
  let hourly = amt;
  if (fields.wage_unit === "week") hourly = amt / hours;
  else if (fields.wage_unit === "month") hourly = (amt * 12) / (hours * 52);
  else if (fields.wage_unit === "year") hourly = amt / (hours * 52);
  else hourly = amt;
  return Math.round(hourly * 100) / 100;
}

export function hourlyCents(fields) {
  const h = hourlyWage(fields);
  return h == null ? null : Math.round(h * 100);
}

function item(id, n, label, status, detail, fix, action) {
  return { id, n, label, status, detail: detail || "", fix: fix || "", ...(action ? { action } : {}) };
}

function worst(parts) {
  if (parts.some((p) => p.status === "missing")) return "missing";
  if (parts.some((p) => p.status === "warning")) return "warning";
  return "pass";
}

function joinBits(parts) {
  return parts.filter(Boolean).join(" ");
}

const NONE = /^(none|n\/a|na|not applicable|no benefits|nil|no|nothing)$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkJob(input, ctx = {}) {
  const f = input && input.company_name !== undefined && input.stream ? cleanJobFields(input) : cleanJobFields(input || {});
  const portals = (ctx.portals || []).filter((s) => PORTALS[s]);
  const items = [];

  items.push(f.company_name.length >= 2
    ? item(1, 1, "Company operating name", "pass", f.company_name, "")
    : item(1, 1, "Company operating name", "missing", "The operating name of the business is empty.", "Enter the name the business operates under, the same name as on the Job Bank ad."));

  if (!f.business_address) {
    items.push(item(2, 2, "Business address", "missing", "The business address is empty.", "Enter the street address, city and province where the business operates."));
  } else if (f.business_address.length < 8 || !(/\d/.test(f.business_address) || /,/.test(f.business_address))) {
    items.push(item(2, 2, "Business address", "warning", "This address looks incomplete.", "Add the street, city and province. A city name alone is not the business address."));
  } else if (f.province && !addressHasProvince(f.business_address, f.province)) {
    items.push(item(2, 2, "Business address", "warning", "The address does not mention " + PROVINCES[f.province] + ".", "Include the province in the business address so it matches the work location."));
  } else items.push(item(2, 2, "Business address", "pass", f.business_address, ""));

  items.push(f.title.length >= 2
    ? item(3, 3, "Job title", "pass", f.title, "")
    : item(3, 3, "Job title", "missing", "The job title is empty.", "Enter the title workers would search for, matching the Job Bank ad."));

  if (!f.duties) items.push(item(4, 4, "Main job duties", "missing", "The duties are empty.", "List the main tasks the person will do. ESDC compares this list with the NOC."));
  else if (f.duties.length < 80) items.push(item(4, 4, "Main job duties", "warning", "The duties are very short (" + f.duties.length + " characters).", "Add the main tasks in enough detail that a job seeker, and ESDC, can see what the work is."));
  else items.push(item(4, 4, "Main job duties", "pass", "Duties are filled in.", ""));

  const termBits = [];
  if (!f.employment_type) termBits.push({ status: "missing", text: "Say whether the job is full-time or part-time." });
  if (!f.permanence) termBits.push({ status: "missing", text: "Say whether it is permanent, seasonal, temporary, casual or a contract." });
  if (!f.hours_week) termBits.push({ status: "missing", text: "Enter the hours per week." });
  else if (f.hours_week > 80) termBits.push({ status: "warning", text: f.hours_week + " hours a week is above a normal full-time week. Check the number." });
  else if (f.employment_type === "full-time" && f.hours_week < 30) termBits.push({ status: "warning", text: "Full-time is usually 30 or more hours a week. This says " + f.hours_week + "." });
  else if (f.employment_type === "part-time" && f.hours_week >= 30) termBits.push({ status: "warning", text: "Part-time with " + f.hours_week + " hours a week is usually called full-time." });
  items.push(item(5, 5, "Terms of employment", worst(termBits.length ? termBits : [{ status: "pass" }]),
    termBits.length ? termBits.map((t) => t.text).join(" ") : [labelType(f.employment_type), f.permanence, f.hours_week + " hours/week"].filter(Boolean).join(", "),
    termBits.some((t) => t.status === "missing") ? "Fill in full-time or part-time, permanent or seasonal, and the hours per week." : (termBits[0] ? "Make the hours and the full-time or part-time label agree." : "")));

  items.push(languageItem(f.language));
  items.push(wageItem(f));

  if (!f.benefits) items.push(item(8, 8, "Benefits package", "warning", "Benefits are blank.", "List the benefits, or write None if there are none. ESDC asks for this even when the answer is none."));
  else if (NONE.test(f.benefits.replace(/\.$/, ""))) items.push(item(8, 8, "Benefits package", "pass", "No benefits offered.", ""));
  else items.push(item(8, 8, "Benefits package", "pass", "Benefits are filled in.", ""));

  const locBits = [];
  if (!f.province) locBits.push({ status: "missing", text: "Choose the province or territory of work." });
  if (!f.city) locBits.push({ status: "warning", text: "The city or town is empty." });
  const others = otherProvinces((f.locations || "") + " " + (f.city || ""), f.province);
  if (others.length) locBits.push({ status: "warning", text: "Other places mentioned: " + others.map((c) => PROVINCES[c]).join(", ") + ". The wage check below uses " + (PROVINCES[f.province] || "the province you chose") + " only." });
  items.push(item(9, 9, "Location of work", worst(locBits.length ? locBits : [{ status: "pass" }]),
    locBits.length ? locBits.map((t) => t.text).join(" ") : [f.city, PROVINCES[f.province]].filter(Boolean).join(", ") + (f.locations ? " · also " + f.locations : ""),
    !f.province ? "Choose the province or territory where the person will work." : (!f.city ? "Add the city or town. If there are several, list them under other locations and check each province's wage threshold." : (others.length ? "Run the wage check for each province of work. ESDC uses the threshold for the province where the work happens." : ""))));

  const contactOk = EMAIL.test(f.contact_email) || (f.contact_phone || "").replace(/\D/g, "").length >= 10 || f.apply_method.length >= 8;
  if (!f.contact_email && !f.contact_phone && !f.apply_method) {
    items.push(item(10, 10, "Contact and how to apply", "missing", "There is no way to apply.", "Add an email, a phone number, or instructions for how to apply. On these boards, job seekers can also apply with a resume."));
  } else if (!contactOk) {
    items.push(item(10, 10, "Contact and how to apply", "warning", "The contact details look incomplete.", "Use a full email, a 10-digit phone number, or clear apply instructions."));
  } else items.push(item(10, 10, "Contact and how to apply", "pass", [f.contact_email, f.contact_phone, f.apply_method].filter(Boolean).join(" · "), ""));

  items.push(requirementsItem(f));
  items.push(nocItem(f));

  if (portals.length) {
    const names = portals.map((s) => PORTALS[s].name).join(", ");
    if (f.stream === "low" && portals.length === 1 && portals[0] === "jobsforall") {
      items.push(item("boards", 0, "Boards for this stream", "warning", "This low-wage ad is only on Jobs For All Pool.", "Low-wage LMIA recruitment is normally advertised for 8 consecutive weeks to the underrepresented groups (youth, newcomers, and Indigenous / Aboriginal peoples) as well as on a general board. Add the other three boards. The $12 bundle includes all four."));
    } else if (f.stream === "high" && !portals.includes("jobsforall")) {
      items.push(item("boards", 0, "Boards for this stream", "warning", "This high-wage ad is not on Jobs For All Pool (" + names + ").", "High-wage LMIA recruitment is national in scope. Include Jobs For All Pool, the national board. You can add the other boards in the same all-boards bundle."));
    } else {
      items.push(item("boards", 0, "Boards for this stream", "pass", (f.stream === "low" ? "Low-wage" : "High-wage") + " on " + names + ".", ""));
    }
  }

  if (ctx.source_text && String(ctx.source_text).trim().length > 40) {
    const blob = String(ctx.source_text).toLowerCase();
    if (f.company_name.length > 3 && !blob.includes(f.company_name.toLowerCase().slice(0, 24))) {
      items.push(item("pdf-company", 0, "PDF cross-check", "warning", "The company name does not appear in the Job Bank text that was uploaded.", "Edit the name so it matches the PDF, or confirm you changed it on purpose."));
    } else if (f.title.length > 3 && !blob.includes(f.title.toLowerCase().slice(0, 24))) {
      items.push(item("pdf-title", 0, "PDF cross-check", "warning", "The job title does not appear in the Job Bank text that was uploaded.", "Edit the title so it matches the PDF, or confirm you changed it on purpose."));
    } else items.push(item("pdf-title", 0, "PDF cross-check", "pass", "The title or company name appears in the uploaded text.", ""));
  }

  const pass = items.filter((i) => i.status === "pass").length;
  const warning = items.filter((i) => i.status === "warning").length;
  const missing = items.filter((i) => i.status === "missing").length;
  const hourly = hourlyWage(f);
  const threshold = f.province ? WAGE_THRESHOLDS.hourly[f.province] : null;
  return {
    ok: missing === 0,
    canPublish: missing === 0,
    items,
    pass, warning, missing,
    hourly,
    threshold,
    suggestedStream: hourly != null && threshold != null ? (Math.round(hourly * 100) >= Math.round(threshold * 100) ? "high" : "low") : null,
    fields: f,
  };
}

function addressHasProvince(address, code) {
  const a = address.toLowerCase();
  if (a.includes(code.toLowerCase())) return true;
  return a.includes(PROVINCES[code].toLowerCase());
}

function labelType(t) {
  return t === "full-time" ? "Full-time" : t === "part-time" ? "Part-time" : "";
}

function languageItem(language) {
  const raw = language || "";
  const t = raw.toLowerCase();
  if (!raw) return item(6, 6, "Language of work", "missing", "The language of work is empty.", "State the language used on the job. English, French, or English or French is the usual answer.");
  const restrictive = [];
  if (/native speaker|mother tongue|no accent|unaccented|without an accent|canadian[- ]born/.test(t)) restrictive.push("Phrases like native speaker, mother tongue or no accent are restrictive and are not a language of work.");
  if (/\b(english|french|anglais|fran[cç]ais)\s+only\b/.test(t) || /only\s+(english|french)/.test(t)) restrictive.push("Saying a language is the only one accepted can exclude the other official language. Keep it only if the job truly cannot be done in the other one.");
  const both = /\b(english|anglais)\b/.test(t) && /\b(french|fran[cç]ais)\b/.test(t) && !/\bor\b|\bou\b|either|and\/or/.test(t);
  if (both || /\bbilingual\b|both official/.test(t)) restrictive.push("Requiring both English and French is restrictive unless the work is genuinely in both. ESDC expects the language to match the job.");
  const otherLang = /\b(mandarin|cantonese|punjabi|hindi|urdu|arabic|spanish|tagalog|korean|japanese|german|italian|portuguese|vietnamese|farsi|persian|russian|ukrainian|polish|tamil|gujarati|creole|chinese)\b/.test(t);
  if (otherLang) restrictive.push("A language other than English or French is listed. That is allowed only when the job cannot be done without it. Otherwise it screens people out.");
  const official = /\b(english|french|anglais|fran[cç]ais)\b/.test(t) || /either official/.test(t);
  if (!official && !otherLang) restrictive.push("This does not clearly say English or French. Name the language of work.");
  if (restrictive.length) return item(6, 6, "Language of work", "warning", raw + " — " + restrictive[0], restrictive.join(" "));
  return item(6, 6, "Language of work", "pass", raw, "");
}

function wageItem(f) {
  if (f.wage_amount == null) return item(7, 7, "Wage", "missing", "The wage is empty.", "Enter the hourly wage, or the weekly, monthly or yearly wage and the matching unit. ESDC uses the hourly wage.");
  const hourly = hourlyWage(f);
  const bits = [];
  if (f.wage_unit === "hour" && f.wage_amount > 250) bits.push({ status: "warning", text: "This hourly wage is unusually high. If it is a yearly salary, change the unit to year." });
  if (f.wage_unit === "year" && f.wage_amount < 20000) bits.push({ status: "warning", text: "This yearly amount is below a full-time minimum-wage year. If you meant an hourly wage, change the unit to hour." });
  if (!f.province) {
    bits.push({ status: "missing", text: "Pick the province before the wage can be compared with the ESDC threshold." });
  } else if (hourly != null) {
    const threshold = WAGE_THRESHOLDS.hourly[f.province];
    const min = MINIMUM_WAGES.hourly[f.province];
    const stream = Math.round(hourly * 100) >= Math.round(threshold * 100) ? "high" : "low";
    const shown = "$" + hourly.toFixed(2) + "/hour";
    if (hourly + 1e-9 < min) bits.push({ status: "warning", text: shown + " is below the general adult minimum wage in " + PROVINCES[f.province] + " ($" + min.toFixed(2) + "/hour)." });
    if (stream !== f.stream) {
      bits.push({
        status: "warning",
        text: shown + " is " + (stream === "high" ? "at or above" : "below") + " the ESDC threshold of $" + threshold.toFixed(2) + "/hour in " + PROVINCES[f.province] + " (median + 20%, LMIAs received on or after " + WAGE_THRESHOLDS.asOf + "). That is the " + (stream === "high" ? "high-wage" : "low-wage") + " stream, but this ad is marked " + (f.stream === "high" ? "high-wage" : "low-wage") + ".",
        action: { field: "stream", value: stream, label: "Switch this ad to the " + (stream === "high" ? "high-wage" : "low-wage") + " stream" },
      });
    } else bits.push({ status: "pass", text: shown + " matches the " + (stream === "high" ? "high-wage" : "low-wage") + " stream in " + PROVINCES[f.province] + " (threshold $" + threshold.toFixed(2) + "/hour)." });
  }
  const status = worst(bits);
  const action = (bits.find((b) => b.action) || {}).action;
  const fix = status === "missing" ? "Enter a wage and a province." : (status === "warning" ? "Use the stream the threshold points to, and do not put the wage below the legal minimum. Offering a higher wage only to change streams can lead to a negative LMIA." : "");
  return item(7, 7, "Wage", status, bits.map((b) => b.text).join(" "), fix, action);
}

function requirementsItem(f) {
  const bits = [];
  if (!f.education) bits.push({ status: "missing", text: "Education requirements are empty." });
  if (!f.experience) bits.push({ status: "missing", text: "Experience requirements are empty. If none is required, write that." });
  const blob = (f.education + " " + f.experience).toLowerCase();
  const teer = f.teer || (f.noc.length === 5 ? f.noc[1] : "");
  if (/canadian (work )?experience|experience in canada|must have .{0,30}canadian/.test(blob)) bits.push({ status: "warning", text: "Requiring Canadian experience can be restrictive when the work does not need it. Say why, or remove it." });
  if (/only graduates|graduates of|must be from|university of|college only/.test(blob)) bits.push({ status: "warning", text: "Limiting education to one school or a narrow credential can be more than the job needs." });
  const degree = /\b(bachelor|master'?s|mba|ph\.?d|doctorate|university degree|undergraduate)\b/.test(blob);
  const diploma = /\b(college diploma|post-secondary diploma|trade certificate|apprenticeship)\b/.test(blob);
  const years = experienceYears(blob);
  if (teer === "5" && (degree || diploma)) bits.push({ status: "warning", text: "NOC TEER 5 usually needs no formal education, only a short demonstration. A diploma or degree requirement may not match the NOC." });
  else if (teer === "4" && degree) bits.push({ status: "warning", text: "NOC TEER 4 usually needs secondary school or a few weeks of training, not a university degree." });
  else if ((teer === "0" || teer === "1") && /\b(no formal|none required|not required|no education)\b/.test(blob)) bits.push({ status: "warning", text: "TEER " + teer + " jobs usually need a degree or other post-secondary education. If this job truly does not, be ready to explain it." });
  if ((teer === "4" || teer === "5") && years != null && years > 2) bits.push({ status: "warning", text: "Asking for more than 2 years of experience is a lot for TEER " + teer + "." });
  if (teer === "5" && years != null && years > 1) bits.push({ status: "warning", text: "TEER 5 jobs rarely need more than a short demonstration. " + years + " years may be more than the NOC supports." });
  if (!bits.length) return item(11, 11, "Education and experience", "pass", "Education and experience are filled in.", "");
  const status = worst(bits);
  return item(11, 11, "Education and experience", status, bits.map((b) => b.text).join(" "),
    status === "missing" ? "State the education and the experience. Write “none” if the job does not need that one." : "Soften any requirement that is stricter than the NOC, or explain why the job needs it.");
}

function experienceYears(blob) {
  const m = blob.match(/\b(\d+)\s*\+?\s*years?\b/);
  if (!m) return null;
  return parseInt(m[1], 10);
}

function nocItem(f) {
  if (!f.noc) return item(12, 12, "NOC 2021 code and TEER", "missing", "The NOC code is empty.", "Enter the 5-digit NOC 2021 unit group. The second digit is the TEER (0 to 5).");
  if (!/^\d{5}$/.test(f.noc) || !/[0-5]/.test(f.noc[1])) return item(12, 12, "NOC 2021 code and TEER", "missing", f.noc + " is not a 5-digit NOC 2021 code.", "Use the 5-digit code. The second digit has to be 0, 1, 2, 3, 4 or 5.");
  const fromCode = f.noc[1];
  if (f.teer && f.teer !== fromCode) {
    return item(12, 12, "NOC 2021 code and TEER", "warning", "NOC " + f.noc + " is TEER " + fromCode + ", but TEER " + f.teer + " was entered.", "Change the TEER to " + fromCode + ", or correct the NOC code.", { field: "teer", value: fromCode, label: "Set TEER to " + fromCode });
  }
  return item(12, 12, "NOC 2021 code and TEER", "pass", "NOC " + f.noc + " · TEER " + fromCode + ".", "");
}

export function otherProvinces(text, main) {
  const found = new Set();
  const blob = " " + String(text || "").toLowerCase() + " ";
  for (const [name, code] of Object.entries(PROVINCES)) {
    if (code === main) continue;
    if (blob.includes(name.toLowerCase())) found.add(code);
  }
  for (const code of Object.keys(PROVINCES)) {
    if (code === main) continue;
    if (new RegExp("\\b" + code.toLowerCase() + "\\b", "i").test(text || "")) found.add(code);
  }
  return [...found];
}

const LABELS = {
  company_name: ["company operating name", "operating name", "employer", "business name", "company", "employeur", "nom de l'entreprise", "raison sociale"],
  title: ["job title", "position title", "title of the position", "titre du poste", "titre d'emploi", "intitul[eé] du poste"],
  business_address: ["business address", "employer address", "adresse de l'entreprise", "adresse de l'employeur"],
  city: ["city", "ville"],
  province: ["province", "territory", "province or territory", "province ou territoire"],
  location: ["location of work", "job location", "work location", "location", "lieu de travail", "lieu"],
  wage: ["wage", "salary", "salaires?", "r[eé]mun[eé]ration", "taux horaire"],
  hours: ["hours per week", "hours\\/week", "heures par semaine", "heures\\/semaine", "number of hours"],
  employment: ["employment type", "type of employment", "terms of employment", "type d'emploi", "genre d'emploi"],
  language: ["language of work", "languages?", "langue de travail", "langues?"],
  education: ["education", "[eé]tudes", "education requirements", "exigences? en mati[eè]re d'[eé]tudes"],
  experience: ["experience", "exp[eé]rience"],
  benefits: ["benefits", "avantages sociaux", "avantages"],
  noc: ["noc code", "noc 2021", "cnp", "national occupational classification", "code noc", "code cnp"],
  duties: ["main duties", "job duties", "responsibilities", "tasks", "fonctions", "t[aâ]ches", "responsabilit[eé]s"],
  apply: ["how to apply", "to apply", "comment postuler", "apply"],
  contact: ["contact", "personne-ressource"],
};

function grabLabel(lines, names) {
  const re = new RegExp("^(?:" + names.join("|") + ")\\s*[:\\-–]\\s*(.+)$", "i");
  for (const line of lines) {
    const m = line.match(re);
    if (m && m[1].trim()) return m[1].trim();
  }
  const alone = new RegExp("^(?:" + names.join("|") + ")\\s*:?$", "i");
  for (let i = 0; i < lines.length - 1; i++) if (alone.test(lines[i]) && lines[i + 1] && !alone.test(lines[i + 1])) return lines[i + 1];
  return "";
}

function sectionAfter(text, names) {
  const re = new RegExp("(?:^|\\n)\\s*(?:" + names.join("|") + ")\\s*[:\\-–]?\\s*\\n([\\s\\S]{0,2500}?)(?=\\n\\s*(?:responsibilities|main duties|tasks|requirements|education|experience|languages?|benefits|how to apply|skills|work conditions|overview|additional information|personal suitability|fonctions|t[aâ]ches|exigences|[eé]tudes|exp[eé]rience|langues?|avantages|comment postuler)\\b|$)", "i");
  const m = text.match(re);
  return m ? m[1].replace(/\n{3,}/g, "\n\n").trim() : "";
}

// Lines a printed Job Bank page adds that are not part of the ad (browser header/footer, page URL, buttons).
const NOISE = [/^\d{1,2}\/\d{1,2}\/\d{2,4},? \d{1,2}:\d{2}\s*[AP]M\b/i, /^https?:\/\//i, /^job bank( employer dashboard.*)?$/i,
  /^(close|edit|copy|cancel|extend)(\s+(close|edit|copy|cancel|extend))*$/i, /^date modified:?$/i, /^\d{4}-\d{2}-\d{2}$/];
const PROV_RE = /\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b/;

/* Job Bank employer dashboard print ("Job posting details - Employer Module"): no "Employer:" or "Salary:" labels.
   The employer is in "Posted on <date> by <name>", the title follows "JOB POSTING ADVERTISED", and the lines under
   "Job details" are location, postal code, work setting, "24.00 hourly / 80 hours per bi-weekly", terms and so on. */
function parseDashboard(lines, fields, notes) {
  const by = lines.map((l) => l.match(/^posted on .+? by (.+)$/i)).find(Boolean);
  if (by && !fields.company_name) fields.company_name = by[1].trim();
  const adv = lines.findIndex((l) => /^job posting advertised$/i.test(l));
  if (adv >= 0 && lines[adv + 1]) fields.title = lines[adv + 1].replace(/\s+verified$/i, "").trim();
  const jd = lines.findIndex((l) => /^job details$/i.test(l));
  if (jd >= 0) {
    const block = lines.slice(jd + 1, jd + 14);
    const locIdx = block.findIndex((l) => PROV_RE.test(l) && /,/.test(l) && l.length < 80);
    if (locIdx >= 0) {
      const loc = block[locIdx].replace(/\s+,/g, ",").trim();
      const post = (block[locIdx + 1] || "").match(/^[A-Z]\d[A-Z]\s?\d[A-Z]\d$/i) ? block[locIdx + 1].toUpperCase() : "";
      fields.city = loc.split(",")[0].trim();
      const pv = loc.match(PROV_RE); if (pv) fields.province = pv[1].toUpperCase();
      if (!fields.business_address) {
        fields.business_address = [loc, post].filter(Boolean).join(" ");
        notes.push("Job Bank shows the work location, so it was used as the business address. Change it if the business is somewhere else.");
      }
    }
    const pay = block.find((l) => /\d.*\b(hourly|annually|yearly|monthly|weekly)\b/i.test(l));
    if (pay) {
      const m = pay.match(/([\d,]+(?:\.\d{1,2})?)\s*(hourly|annually|yearly|monthly|weekly)/i);
      if (m) {
        fields.wage_amount = m[1].replace(/,/g, "");
        fields.wage_unit = { hourly: "hour", annually: "year", yearly: "year", monthly: "month", weekly: "week" }[m[2].toLowerCase()];
      }
      const h = pay.match(/(\d{1,3}(?:\.\d+)?)\s*hours?\s*per\s*(bi-?weekly|week|weekly|month|monthly|day)/i);
      if (h) {
        const n = Number(h[1]), per = h[2].toLowerCase();
        const week = /bi/.test(per) ? n / 2 : /month/.test(per) ? n * 12 / 52 : /day/.test(per) ? n * 5 : n;
        fields.hours_week = String(Math.round(week * 10) / 10);
        if (!/^week/.test(per)) notes.push(`Job Bank lists ${n} hours ${/bi/.test(per) ? "every two weeks" : "per " + per.replace(/ly$/, "")}; that is ${fields.hours_week} hours per week.`);
      }
    }
  }
  const apply = lines.findIndex((l) => /^how to apply$/i.test(l));
  if (apply >= 0 && lines[apply + 1]) fields.apply_method = lines[apply + 1];
  const bens = lines.findIndex((l) => /^benefits$/i.test(l));
  if (bens >= 0) {
    const out = [];
    for (const l of lines.slice(bens + 1, bens + 25)) { if (/^(employment groups|who can apply|how to apply|languages?|education|experience)\b/i.test(l)) break; out.push(l); }
    if (out.length) fields.benefits = out.join("\n");
  }
  const exp = lines.findIndex((l) => /^experience$/i.test(l));
  if (exp >= 0 && lines[exp + 1]) fields.experience = lines[exp + 1];
  const edu = lines.findIndex((l) => /^education$/i.test(l));
  if (edu >= 0 && lines[edu + 1]) fields.education = lines[edu + 1];
  const tasks = lines.findIndex((l) => /^tasks$/i.test(l));
  if (tasks >= 0) {
    const out = [];
    for (const l of lines.slice(tasks + 1)) { if (/^(benefits|employment groups|who can apply|how to apply|work conditions|personal suitability|screening questions)\b/i.test(l)) break; out.push(l); }
    if (out.length) fields.duties = out.join("\n").replace(/([^.\n])\n(?=[a-z])/g, "$1 ");
  }
}

export function parseJobBankText(raw) {
  const text = String(raw || "").replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const lines = text.split(/\n/).map((l) => l.replace(/[\u200b-\u200f\u2060\ufeff\ue000-\uf8ff]/g, "").trim()).filter((l) => l && !NOISE.some((re) => re.test(l)));
  const fields = {};
  const notes = [];
  const dashboard = /employer module|job posting advertised|^posted on .+ by /im.test(text);
  const company = grabLabel(lines, LABELS.company_name);
  const title = grabLabel(lines, LABELS.title);
  if (company) fields.company_name = company;
  if (title) fields.title = title;
  const address = grabLabel(lines, LABELS.business_address);
  if (address) fields.business_address = address;
  const loc = grabLabel(lines, LABELS.location);
  if (loc) {
    const code = provinceFromText(loc);
    if (code) fields.province = code;
    const city = loc.split(",")[0].replace(/\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b/ig, "").trim();
    if (city && city.length < 60) fields.city = city;
    if (!fields.business_address) fields.locations = loc;
  }
  const city = grabLabel(lines, LABELS.city);
  if (city && !fields.city) fields.city = city.split(",")[0];
  const prov = grabLabel(lines, LABELS.province);
  if (prov) { const c = provinceCode(prov) || provinceFromText(prov); if (c) fields.province = c; }
  if (!fields.province) { const c = provinceFromText(text); if (c) fields.province = c; }

  const wageLine = grabLabel(lines, LABELS.wage) || (text.match(/\$\s?\d[\d\s,.]*\s?(?:per|\/|an|a)?\s?(?:hour|hr|year|annum|week|month)/i) || [])[0] || "";
  if (wageLine) {
    const num = wageLine.replace(/(\d)\s(?=\d{3}\b)/g, "$1").match(/\$?\s?(\d{1,3}(?:[,.\s]\d{3})+|\d+(?:[.,]\d{1,2})?)/);
    if (num) fields.wage_amount = num[1].replace(/\s/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", ".");
    const w = wageLine.toLowerCase();
    if (/hour|horaire|\/hr|per hr/.test(w)) fields.wage_unit = "hour";
    else if (/year|annual|annum|annuel|\/yr|per year/.test(w)) fields.wage_unit = "year";
    else if (/month|mensuel/.test(w)) fields.wage_unit = "month";
    else if (/week|hebdo/.test(w)) fields.wage_unit = "week";
  }
  const hoursLine = grabLabel(lines, LABELS.hours) || (text.match(/\b(\d{1,2}(?:\.\d)?)\s*hours?\s*(?:per|a|\/)\s*week/i) || [])[0] || "";
  const hm = String(hoursLine).match(/(\d{1,2}(?:\.\d)?)/);
  if (hm) fields.hours_week = hm[1];
  const emp = (grabLabel(lines, LABELS.employment) + " " + text.slice(0, 1500)).toLowerCase();
  if (/part[- ]time|temps partiel/.test(emp)) fields.employment_type = "part-time";
  else if (/full[- ]time|temps plein/.test(emp)) fields.employment_type = "full-time";
  if (/seasonal|saisonnier/.test(emp)) fields.permanence = "seasonal";
  else if (/permanent/.test(emp)) fields.permanence = "permanent";
  else if (/casual/.test(emp)) fields.permanence = "casual";
  else if (/contract|contrat/.test(emp)) fields.permanence = "contract";
  else if (/temporary|temporaire/.test(emp)) fields.permanence = "temporary";

  const language = grabLabel(lines, LABELS.language);
  if (language) fields.language = language;
  const education = grabLabel(lines, LABELS.education) || sectionAfter(text, LABELS.education);
  if (education) fields.education = education.slice(0, 2000);
  const experience = grabLabel(lines, LABELS.experience) || sectionAfter(text, LABELS.experience);
  if (experience && experience !== education) fields.experience = experience.slice(0, 2000);
  const benefits = grabLabel(lines, LABELS.benefits) || sectionAfter(text, LABELS.benefits);
  if (benefits) fields.benefits = benefits.slice(0, 2000);
  const duties = sectionAfter(text, LABELS.duties);
  if (duties) fields.duties = duties.slice(0, 8000);
  const apply = grabLabel(lines, LABELS.apply) || sectionAfter(text, LABELS.apply);
  if (apply) fields.apply_method = apply.slice(0, 400);
  const nocLine = grabLabel(lines, LABELS.noc) || (text.match(/\bNOC\s*(?:2021)?[:\s#-]*(\d{5})\b/i) || text.match(/\bCNP\s*[:\s#-]*(\d{5})\b/i) || [])[0] || "";
  const noc = String(nocLine).match(/\b(\d{5})\b/);
  if (noc) { fields.noc = noc[1]; fields.teer = noc[1][1]; }
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (email) fields.contact_email = email[0];
  const phone = text.match(/(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/);
  if (phone) fields.contact_phone = phone[0];
  if (dashboard) {
    // Generic label matching above can grab the wrong line on this layout (e.g. "Benefits: ..." summary, "On site"); the dashboard reader wins.
    for (const k of ["company_name", "title", "city", "province", "business_address", "locations", "wage_amount", "wage_unit", "hours_week", "apply_method", "benefits", "experience", "education", "duties"]) {
      if (k in fields && !["company_name"].includes(k)) delete fields[k];
    }
    parseDashboard(lines, fields, notes);
  }
  if (!fields.title && lines[0] && lines[0].length < 120 && !/:/.test(lines[0])) {
    fields.title = lines[0];
    notes.push("The first line was used as the job title. Change it if that is wrong.");
  }
  if (!Object.keys(fields).length) notes.push("No labelled Job Bank fields were found. Type the ad in yourself.");
  return { fields, notes, textLength: text.length };
}

function provinceFromText(text) {
  const blob = " " + String(text || "").toLowerCase() + " ";
  for (const [name, code] of Object.entries({ ...PROVINCE_ALIASES, ...Object.fromEntries(Object.entries(PROVINCES).map(([c, n]) => [n.toLowerCase(), c])) })) {
    if (name.length < 3) continue;
    if (blob.includes(name)) return code;
  }
  const m = String(text || "").match(/\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b/);
  return m ? m[1] : "";
}

export function employmentTypes(fields) {
  const out = [];
  if (fields.employment_type === "full-time") out.push("FULL_TIME");
  if (fields.employment_type === "part-time") out.push("PART_TIME");
  if (fields.permanence === "contract") out.push("CONTRACTOR");
  if (fields.permanence === "temporary" || fields.permanence === "seasonal" || fields.permanence === "casual") out.push("TEMPORARY");
  return out.length ? out : "OTHER";
}

function htmlDescription(fields) {
  const blocks = [
    ["Duties", fields.duties],
    ["Terms", [labelType(fields.employment_type), fields.permanence, fields.hours_week ? fields.hours_week + " hours per week" : ""].filter(Boolean).join(", ")],
    ["Language of work", fields.language],
    ["Wage", fields.wage_amount ? fields.wage_amount + " " + fields.wage_unit + " CAD" : ""],
    ["Benefits", fields.benefits],
    ["Education", fields.education],
    ["Experience", fields.experience],
    ["Location", [fields.city, fields.province && PROVINCES[fields.province], fields.locations].filter(Boolean).join(", ")],
    ["How to apply", "Apply on this job board with your resume. " + [fields.apply_method, fields.contact_email, fields.contact_phone].filter(Boolean).join(" ")],
  ];
  return blocks.filter(([, v]) => v && String(v).trim()).map(([h, v]) => "<p><strong>" + escapeHtml(h) + "</strong><br>" + escapeHtml(v).replace(/\n/g, "<br>") + "</p>").join("");
}

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function dropEmpty(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

export function jobPostingJsonLd(job, portal, pageUrl) {
  const hourly = hourlyWage(job);
  const salary = job.wage_amount ? {
    "@type": "MonetaryAmount",
    currency: "CAD",
    value: dropEmpty({
      "@type": "QuantitativeValue",
      value: job.wage_unit === "hour" ? job.wage_amount : hourly,
      unitText: job.wage_unit === "year" ? "YEAR" : job.wage_unit === "week" ? "WEEK" : job.wage_unit === "month" ? "MONTH" : "HOUR",
    }),
  } : undefined;
  const remote = /remote|telework|work from home|télétravail/i.test((job.locations || "") + " " + (job.city || ""));
  return dropEmpty({
    "@context": "https://schema.org/",
    "@type": "JobPosting",
    title: job.title,
    description: htmlDescription(job),
    datePosted: job.published_at || undefined,
    validThrough: job.expires_at || undefined,
    employmentType: employmentTypes(job),
    hiringOrganization: { "@type": "Organization", name: job.company_name },
    jobLocation: {
      "@type": "Place",
      address: dropEmpty({
        "@type": "PostalAddress",
        streetAddress: job.business_address || undefined,
        addressLocality: job.city || undefined,
        addressRegion: job.province || undefined,
        addressCountry: "CA",
      }),
    },
    ...(remote ? { jobLocationType: "TELECOMMUTE", applicantLocationRequirements: { "@type": "Country", name: "Canada" } } : {}),
    baseSalary: salary,
    identifier: { "@type": "PropertyValue", name: portal.name, value: job.id },
    directApply: true,
    url: pageUrl,
    occupationalCategory: job.noc ? "NOC 2021 " + job.noc : undefined,
  });
}

export function jsonLdScript(obj) {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>`;
}

export function classifyPortalRequest(href) {
  const url = new URL(href);
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  const path = url.pathname || "/";
  const trimmed = path.replace(/\/+$/, "") || "/";
  const portal = Object.values(PORTALS).find((p) => p.host === host);
  if (portal) {
    if (trimmed.startsWith("/api/") || trimmed.startsWith("/assets/") || trimmed.startsWith("/cdn-cgi")) return null;
    if (trimmed === "/sitemap.xml") return { type: "sitemap", slug: portal.slug, custom: true };
    if (trimmed === "/robots.txt") return { type: "robots", slug: portal.slug, custom: true };
    const job = trimmed.match(/^\/jobs\/([A-Za-z0-9_-]{8,80})$/);
    if (job) return { type: "job", slug: portal.slug, id: job[1], custom: true };
    // The board's own domain never shows the /portals/<slug>/ preview path: send it to the clean address.
    const pre = path.match(/^\/portals\/(newcomer|youth|aboriginal|jobsforall)(\/.*)?$/);
    if (pre) return { type: "redirect", slug: portal.slug, location: (pre[2] && pre[2] !== "/index.html" ? pre[2] : "/") + url.search };
    const assetPath = path === "/" ? `/portals/${portal.slug}/index.html` : `/portals/${portal.slug}${path}`;
    return { type: "asset", slug: portal.slug, path: assetPath };
  }
  const prev = trimmed.match(/^\/portals\/(newcomer|youth|aboriginal|jobsforall)(\/.*)?$/);
  if (!prev) return null;
  const rest = (prev[2] || "/").replace(/\/+$/, "") || "/";
  if (rest === "/sitemap.xml") return { type: "sitemap", slug: prev[1], custom: false };
  if (rest === "/robots.txt") return { type: "robots", slug: prev[1], custom: false };
  const job = rest.match(/^\/jobs\/([A-Za-z0-9_-]{8,80})$/);
  if (job) return { type: "job", slug: prev[1], id: job[1], custom: false };
  return null;
}

export function portalFromHost(hostname) {
  const host = String(hostname || "").replace(/^www\./i, "").toLowerCase().split(":")[0];
  return Object.values(PORTALS).find((p) => p.host === host) || null;
}
