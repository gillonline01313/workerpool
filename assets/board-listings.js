import { escapeHtml as esc } from "./job-check.js";
// Same module URL as job-portal.js so the browser loads job-check.js once.

export function listingCard(j) {
  const facts = [j.employment_type, j.permanence, j.hours_week && j.hours_week + " hours/week",
    j.noc && "NOC " + j.noc].filter(Boolean);
  return `<a class="jobcard listing" href="/jobs/${encodeURIComponent(j.id)}">
    ${j.promotion ? '<span class="promo">' + esc(j.promotion) + '</span>' : ""}
    <strong>${esc(j.title)}</strong>
    <span class="rate">${j.wage_amount ? "$" + esc(String(j.wage_amount)) + " / " + esc(j.wage_unit) : ""}</span>
    <span>${esc([j.company_name, j.city, j.province].filter(Boolean).join(" · "))}</span>
    <span class="meta">${esc(facts.join(" · "))}</span>
    <span class="view">View job and apply →</span></a>`;
}

export function boardAdIssue(f) {
  const address = String(f.business_address || "").trim();
  if (address.length < 8 || (f.city && address.toLowerCase().startsWith(f.city.toLowerCase()) &&
      !/\d/.test(address.split(",")[0]))) {
    return "Enter the full business address, including the street or mailing address. Check any imported location.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.contact_email || "") &&
      String(f.contact_phone || "").replace(/\D/g,"").length < 10) {
    return "Provide a public hiring email or phone number. The Apply button alone does not give applicants a contact.";
  }
  if (!f.experience?.trim() || /^job posting advertised\b/i.test(f.experience.trim())) {
    return "Replace the imported heading with the actual experience requirement. If none is needed, say so.";
  }
  return "";
}
