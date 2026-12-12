// Shared by the posting form and the public job pages. Empty values are omitted.
export const extras = [
  ["vacancies", "Number of vacancies", "number", 6],
  ["start_date", "Expected start date", "date", 10],
  ["bank_number", "Job Bank posting number", "text", 40],
  ["workplace", "Workplace type", "select", 12],
  ["schedule", "Work schedule and shifts", "text", 400],
  ["overtime", "Overtime compensation", "text", 400],
  ["incentives", "Pay increases, bonuses and performance pay", "text", 600],
  ["eligibility", "Employment eligibility", "text", 500],
  ["licences", "Required licences and certifications", "text", 500],
  ["deadline", "Application deadline", "date", 10],
  ["logo", "Employer logo URL", "url", 1000],
  ["website", "Employer website", "url", 1000],
];
const modes = ["On-site", "Hybrid", "Remote"];

export function extraInputs() {
  return extras.map(([key,label,type,max]) => {
    const id = "extra-" + key;
    const attrs = type === "number" ? 'min="1" max="999999" step="1"' :
      type === "url" ? 'placeholder="https://…"' : "";
    const control = type === "select"
      ? `<select id="${id}"><option value="">Choose if applicable</option>${modes.map(m => "<option>" + m + "</option>").join("")}</select>`
      : `<input id="${id}" type="${type}" maxlength="${max}" ${attrs}>`;
    return `<label>${label}${control}</label>`;
  }).join("");
}

export function cleanExtras(input) {
  const out = {};
  for (const [key,label,type,max] of extras) {
    const value = String(input?.[key] ?? "").trim();
    if (!value) continue;
    if (value.length > max) throw Error(label + " is too long.");
    if (type === "number" && !/^[1-9]\d{0,5}$/.test(value)) throw Error("Use a positive whole number for vacancies.");
    if (type === "select" && !modes.includes(value)) throw Error("Choose a workplace type.");
    if (type === "date") {
      const d = new Date(value);
      if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(+d) || d.toISOString().slice(0,10) !== value)
        throw Error("Enter a valid date for " + label.toLowerCase() + ".");
    }
    if (type === "url") {
      let url;
      try { url = new URL(value); } catch {}
      if (!url || url.protocol !== "https:" || url.username || url.password)
        throw Error("Use an HTTPS link for " + label.toLowerCase() + ".");
    }
    out[key] = value;
  }
  return out;
}

export function storedExtras(row) {
  try { return cleanExtras(JSON.parse(row?.extras_json || "{}")); } catch { return {}; }
}

export function extraDetails(data, esc) {
  const rows = extras.filter(([key]) => data[key]).map(([key,label,type]) => {
    const value = esc(data[key]);
    if (key === "logo") return `<p><a href="${value}" rel="nofollow noopener noreferrer"><img src="${value}" alt="Employer logo" referrerpolicy="no-referrer" loading="lazy" style="max-width:150px;max-height:80px"></a></p>`;
    const display = key === "website" ? `<a href="${value}" rel="nofollow noopener noreferrer">${value}</a>` :
      type === "date" ? `<time datetime="${value}">${value}</time>` : value;
    return `<p><strong>${label}</strong> ${display}</p>`;
  });
  return rows.length ? `<section style="overflow-wrap:anywhere"><h2>Additional job details</h2>${rows.join("")}</section>` : "";
}
