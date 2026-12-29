/* Client intake forms: the catalog shown in admin → Intake forms, and each form's questions and document list.
   Used by the client page (/intake/), the admin tab and the server (to check required answers and documents).

   Field:   { k: key, l: label, t: type, r: 1 if required, o: [options], if: condition, h: help text, full: 1 for full width }
   Types:   t text · ta long text · d date · s select · yn Yes/No · e email · p phone · n number · c country · cb tick box
   Section: { id, title, intro, if, fields, rep: { min, max, add } }   (rep = the client can add rows, e.g. jobs)
   Document:{ k, l, r: 1 if required, if: condition, h: help text }   (every document takes one or more files)
   Condition: "section.key=A|B" (equals one of), "section.key!=A|B", "section.key" (answered), "!section.key" (not answered yet), "@key=A" (same row of a
   repeatable section), "$minor" (applicant under 18 from date of birth). Join with "&" for AND and ";" for OR
   (";" binds tighter: "a=1;b=1&c=1" means (a or b) and c). A tick box (cb) reads as "true" when ticked.

   Optional: form.people [{ k, l, if }] groups the client page by person; each section and document then has who: k
   (who "" = before the groups).

   To add a form: add it to FORMS below and set ready: 1 on its catalog entry. Never change a form key that has intakes.

   Versions: every intake stores the form version it was started on (form_v). Intakes from before versions existed
   (form_v empty) use the frozen copy in intake-forms-v1.js, and form_v 2 intakes use intake-forms-v2.js (their questions
   were reorganized since). Every intake on form_v 3 or later uses this file.
   RULE (owner's decision, December 18, 2026): a change to a form also reaches forms clients have already started.
   Don't freeze new versions. Keep question and document keys stable when editing, so saved answers and uploads stay
   attached; rename a key only with an upgrade step like upgradeIntake(). Always look a form up with formOf(intake),
   never FORMS[key] directly. */

import { FORMS as FORMS_V1 } from "./intake-forms-v1.js";
import { FORMS as FORMS_V2 } from "./intake-forms-v2.js";

const YN = ["Yes", "No"];
export const COUNTRIES = ["Afghanistan","Albania","Algeria","Andorra","Angola","Antigua and Barbuda","Argentina","Armenia","Australia","Austria","Azerbaijan","Bahamas","Bahrain","Bangladesh","Barbados","Belarus","Belgium","Belize","Benin","Bhutan","Bolivia","Bosnia and Herzegovina","Botswana","Brazil","Brunei","Bulgaria","Burkina Faso","Burundi","Cabo Verde","Cambodia","Cameroon","Canada","Central African Republic","Chad","Chile","China","Colombia","Comoros","Congo (Democratic Republic)","Congo (Republic)","Costa Rica","Côte d'Ivoire","Croatia","Cuba","Cyprus","Czechia","Denmark","Djibouti","Dominica","Dominican Republic","Ecuador","Egypt","El Salvador","Equatorial Guinea","Eritrea","Estonia","Eswatini","Ethiopia","Fiji","Finland","France","Gabon","Gambia","Georgia","Germany","Ghana","Greece","Grenada","Guatemala","Guinea","Guinea-Bissau","Guyana","Haiti","Honduras","Hong Kong SAR","Hungary","Iceland","India","Indonesia","Iran","Iraq","Ireland","Israel","Italy","Jamaica","Japan","Jordan","Kazakhstan","Kenya","Kiribati","Korea (North)","Korea (South)","Kosovo","Kuwait","Kyrgyzstan","Laos","Latvia","Lebanon","Lesotho","Liberia","Libya","Liechtenstein","Lithuania","Luxembourg","Macao SAR","Madagascar","Malawi","Malaysia","Maldives","Mali","Malta","Marshall Islands","Mauritania","Mauritius","Mexico","Micronesia","Moldova","Monaco","Mongolia","Montenegro","Morocco","Mozambique","Myanmar","Namibia","Nauru","Nepal","Netherlands","New Zealand","Nicaragua","Niger","Nigeria","North Macedonia","Norway","Oman","Pakistan","Palau","Palestinian Authority","Panama","Papua New Guinea","Paraguay","Peru","Philippines","Poland","Portugal","Qatar","Romania","Russia","Rwanda","Saint Kitts and Nevis","Saint Lucia","Saint Vincent and the Grenadines","Samoa","San Marino","Sao Tome and Principe","Saudi Arabia","Senegal","Serbia","Seychelles","Sierra Leone","Singapore","Slovakia","Slovenia","Solomon Islands","Somalia","South Africa","South Sudan","Spain","Sri Lanka","Sudan","Suriname","Sweden","Switzerland","Syria","Taiwan","Tajikistan","Tanzania","Thailand","Timor-Leste","Togo","Tonga","Trinidad and Tobago","Tunisia","Türkiye","Turkmenistan","Tuvalu","Uganda","Ukraine","United Arab Emirates","United Kingdom","United States","Uruguay","Uzbekistan","Vanuatu","Vatican City","Venezuela","Vietnam","Yemen","Zambia","Zimbabwe","Stateless"];

/* ---------- catalog (admin → Intake forms) ---------- */
export const CATALOG = [
  { key: "assess", label: "Profile assessment", groups: [
    { key: "start", label: "Start here: understand the client before choosing a program", forms: [
      { key: "profile-basic", name: "Basic profile assessment (applicant, spouse, children and other applicants)", ready: 1 },
    ]},
  ]},
  { key: "temporary", label: "Temporary residence applications", groups: [
    { key: "outside", label: "Outside Canada", forms: [
      { key: "trv-out", name: "Visitor visa (TRV)", ready: 1 },
      { key: "supervisa-out", name: "Parent and grandparent super visa", ready: 1 },
      { key: "eta", name: "Electronic travel authorization (eTA)", ready: 1 },
      { key: "transit-out", name: "Transit visa", ready: 1 },
      { key: "sp-out", name: "Study permit", ready: 1 },
      { key: "wp-lmia-out", name: "Work permit – LMIA-based", ready: 1 },
      { key: "wp-exempt-out", name: "Work permit – LMIA-exempt (employer-specific)", ready: 1 },
      { key: "c11-out", name: "Work permit – C11 business owner (entrepreneur / self-employed)", ready: 1 },
      { key: "c16-out", name: "Work permit – C16 Francophone Mobility", ready: 1 },
      { key: "sowp-out", name: "Spousal open work permit", ready: 1 },
      { key: "iec-out", name: "International Experience Canada (IEC)", ready: 1 },
      { key: "trp-out", name: "Temporary resident permit (TRP)", ready: 1 },
    ]},
    { key: "inside", label: "Inside Canada", forms: [
      { key: "vr-in", name: "Visitor record (extend stay as a visitor)", ready: 1 },
      { key: "trv-in", name: "Visitor visa (TRV) from inside Canada", ready: 1 },
      { key: "sp-ext", name: "Study permit extension", ready: 1 },
      { key: "wp-ext", name: "Work permit extension or new employer", ready: 1 },
      { key: "wp-renew", name: "Work permit extension (regular)", ready: 1 },
      { key: "c11-in", name: "Work permit – C11 business owner (inside Canada)", ready: 1 },
      { key: "c16-in", name: "Work permit – C16 Francophone Mobility (inside Canada)", ready: 1 },
      { key: "pgwp", name: "Post-graduation work permit (PGWP)", ready: 1 },
      { key: "sowp-in", name: "Spousal open work permit (inside Canada)", ready: 1 },
      { key: "bowp", name: "Bridging open work permit (BOWP)", ready: 1 },
      { key: "vowp", name: "Open work permit for vulnerable workers", ready: 1 },
      { key: "restore", name: "Restoration of status", ready: 1 },
      { key: "restore-wp", name: "Restoration of worker status with work permit", ready: 1 },
      { key: "trp-in", name: "Temporary resident permit (inside Canada)", ready: 1 },
    ]},
  ]},
  { key: "permanent", label: "Permanent residence applications", groups: [
    { key: "economic", label: "Economic", forms: [
      { key: "ee-profile", name: "Express Entry – profile creation", ready: 1 },
      { key: "ee", name: "Express Entry (CEC, FSW, FST, PNP)", ready: 1 },
      { key: "bcpnp-skills", name: "BC PNP – Skills Immigration (Skilled Worker, Health Authority)", ready: 1 },
      { key: "pnp", name: "Provincial Nominee Program (PNP) – after nomination", ready: 1 },
      { key: "rcip", name: "Rural Community Immigration Pilot (RCIP)", ready: 1 },
      { key: "fcip", name: "Francophone Community Immigration Pilot (FCIP)", ready: 1 },
      { key: "aip", name: "Atlantic Immigration Program (AIP)", ready: 1 },
      { key: "caregiver", name: "Home care worker pilots (closed by IRCC)" },
    ]},
    { key: "family", label: "Family sponsorship", forms: [
      { key: "spousal", name: "Spousal, common-law or conjugal partner sponsorship", ready: 1 },
      { key: "pgp", name: "Parents and grandparents sponsorship", ready: 1 },
      { key: "dependent", name: "Dependent child sponsorship", ready: 1 },
    ]},
    { key: "humanitarian", label: "Humanitarian", forms: [
      { key: "hc", name: "Humanitarian and compassionate (H&C)", ready: 1 },
    ]},
  ]},
  { key: "alberta-pnp", label: "Alberta PNP", groups: [
    { key: "aaip-workers", label: "Alberta Advantage Immigration Program (AAIP) – worker streams", forms: [
      { key: "aaip-worker", name: "Worker EOI and application (Opportunity, Express Entry, Health Care, Rural Renewal, Tourism)", ready: 1 },
    ]},
  ]},
  { key: "citizenship", label: "Citizenship applications", groups: [
    { key: "grant", label: "Grant of citizenship (permanent residents)", forms: [
      { key: "cit-adult", name: "Citizenship – adult (18 and over)", ready: 1 },
      { key: "cit-minor", name: "Citizenship – minor (under 18)", ready: 1 },
    ]},
  ]},
];
export function catalogEntry(key) {
  for (const c of CATALOG) for (const g of c.groups) { const f = g.forms.find((x) => x.key === key); if (f) return { cat: c, group: g, form: f }; }
  return null;
}

/* ---------- reusable field sets ---------- */
const D_TRANSLATE = { k: "translations", l: "Certified English or French translations of any document in another language, with the translator's declaration", h: "IRCC needs a translation of every document not in English or French, plus a copy of the original." };
const ADDRESS = (p, req) => [
  { k: p + "_apt", l: "Apartment / unit number", t: "t" },
  { k: p + "_street_no", l: "House / street number", t: "t", r: req },
  { k: p + "_street", l: "Street name, area or village", t: "t", r: req },
  { k: p + "_city", l: "City or town", t: "t", r: req },
  { k: p + "_district", l: "District", t: "t" },
  { k: p + "_province", l: "Province or state", t: "t", r: req },
  { k: p + "_postal", l: "Postal / PIN code", t: "t", r: req },
  { k: p + "_country", l: "Country", t: "c", r: req },
];

/* ---------- Visitor visa (TRV) – applying from outside Canada ----------
   Follows IRCC's Application for Visitor Visa (IMM 5257) and Schedule 1 (IMM 5257B), the Family Information form
   (IMM 5707 / IMM 5645) and the online visitor visa document checklist. Documents cover what the client can prove on
   paper; questions cover everything the forms ask that a document doesn't show. */
const TRV_OUT = {
  key: "trv-out",
  name: "Visitor visa (TRV) – outside Canada",
  intro: "This form collects everything needed to prepare a Canadian visitor visa application (IMM 5257, Schedule 1 and the Family Information form) and the supporting documents. Answer every question truthfully and completely. Wrong or missing information can lead to a refusal or a finding of misrepresentation, which can bar entry to Canada for 5 years.",
  sections: [
    { id: "about", title: "About this application", fields: [
      { k: "for_whom", l: "Who are you filling this form for?", t: "s", r: 1, o: ["Myself", "My spouse or partner", "My child", "My parent", "Another family member", "Someone else"] },
      { k: "filler_name", l: "Your full name (the person filling this form)", t: "t", r: 1, if: "about.for_whom!=Myself" },
      { k: "filler_rel", l: "Your relationship to the applicant", t: "t", r: 1, if: "about.for_whom!=Myself" },
      { k: "visa_type", l: "Type of visa requested", t: "s", r: 1, o: ["Visitor visa", "Transit visa"] },
      { k: "together", l: "Are other family members applying with this person (in a separate application)?", t: "yn", r: 1 },
      { k: "together_names", l: "Names and relationship of family members applying together", t: "ta", r: 1, if: "about.together=Yes", full: 1 },
      { k: "has_uci", l: "Does the applicant have a UCI (client ID) from an earlier Canadian application?", t: "yn", r: 1, h: "An 8 or 10 digit number on earlier Canadian visas, permits, refusal letters or IRCC letters." },
      { k: "uci", l: "UCI number", t: "t", r: 1, if: "about.has_uci=Yes" },
      { k: "service_lang", l: "Language for IRCC to contact the applicant", t: "s", r: 1, o: ["English", "French"] },
      { k: "prev_rep", l: "Did an agent, consultant or lawyer prepare any earlier Canadian application for the applicant?", t: "yn", r: 1, full: 1, h: "We compare earlier applications with this one so the answers match. Any difference can look like misrepresentation." },
      { k: "prev_rep_details", l: "Who, which application and year, and do you have a copy of what was sent?", t: "ta", r: 1, if: "about.prev_rep=Yes", full: 1 },
      { k: "source", l: "How did you hear about us?", t: "t" },
    ]},
    { id: "personal", title: "Personal details", intro: "Exactly as written on the passport.", fields: [
      { k: "family_name", l: "Family name (surname)", t: "t", r: 1, h: "If the passport has no surname, write all names here and leave Given names blank." },
      { k: "given_names", l: "Given names", t: "t" },
      { k: "other_names_yn", l: "Has the applicant ever used any other name (birth name, maiden name, nickname, spelling change)?", t: "yn", r: 1 },
      { k: "other_names", l: "All other names used", t: "t", r: 1, if: "personal.other_names_yn=Yes", full: 1 },
      { k: "sex", l: "Sex", t: "s", r: 1, o: ["Female", "Male", "Another gender (X)"] },
      { k: "dob", l: "Date of birth", t: "d", r: 1 },
      { k: "birth_city", l: "City or town of birth", t: "t", r: 1 },
      { k: "birth_country", l: "Country of birth", t: "c", r: 1 },
      { k: "citizenship", l: "Country of citizenship", t: "c", r: 1 },
      { k: "dual_yn", l: "Is the applicant a citizen of any other country?", t: "yn", r: 1 },
      { k: "dual", l: "Other citizenship(s)", t: "t", r: 1, if: "personal.dual_yn=Yes" },
      { k: "height", l: "Height (cm)", t: "n", h: "Asked if biometrics or a visa counterfoil needs it." },
      { k: "eye", l: "Eye colour", t: "s", o: ["Black", "Brown", "Hazel", "Blue", "Green", "Grey", "Other"] },
    ]},
    { id: "residence", title: "Country of residence", fields: [
      { k: "country", l: "Current country of residence", t: "c", r: 1 },
      { k: "status", l: "Status in that country", t: "s", r: 1, o: ["Citizen", "Permanent resident", "Worker", "Student", "Visitor", "Protected person", "Refugee claimant", "Other"] },
      { k: "status_other", l: "Describe the status", t: "t", r: 1, if: "residence.status=Other" },
      { k: "from", l: "Living there since", t: "d", r: 1, if: "residence.status!=Citizen" },
      { k: "to", l: "Status valid until", t: "d", r: 1, if: "residence.status=Worker|Student|Visitor|Refugee claimant" },
      { k: "applying_from", l: "Is the applicant applying from the country where they live now?", t: "yn", r: 1 },
      { k: "applying_country", l: "Country they are applying from", t: "c", r: 1, if: "residence.applying_from=No" },
      { k: "applying_status", l: "Status in that country", t: "s", r: 1, if: "residence.applying_from=No", o: ["Citizen", "Permanent resident", "Worker", "Student", "Visitor", "Other"] },
      { k: "applying_to", l: "Allowed to stay there until", t: "d", if: "residence.applying_from=No" },
      { k: "prev_yn", l: "In the past 5 years, did the applicant live for more than 6 months in any country other than their country of citizenship or current residence?", t: "yn", r: 1, full: 1 },
    ]},
    { id: "prev_res", title: "Previous countries of residence (past 5 years)", if: "residence.prev_yn=Yes", rep: { min: 1, max: 6, add: "Add a country" }, fields: [
      { k: "country", l: "Country", t: "c", r: 1 },
      { k: "status", l: "Status", t: "s", r: 1, o: ["Citizen", "Permanent resident", "Worker", "Student", "Visitor", "Protected person", "Other"] },
      { k: "from", l: "From", t: "d", r: 1 },
      { k: "to", l: "To", t: "d", r: 1 },
    ]},
    { id: "marital", title: "Marital status", fields: [
      { k: "status", l: "Current marital status", t: "s", r: 1, o: ["Single", "Married", "Common-law", "Legally separated", "Divorced", "Widowed", "Annulled marriage"], h: "Common-law means living together in a marriage-like relationship for at least 12 months in a row." },
      { k: "date", l: "Date of marriage, or date you started living together", t: "d", r: 1, if: "marital.status=Married|Common-law" },
      { k: "spouse_family", l: "Spouse or partner's family name", t: "t", r: 1, if: "marital.status=Married|Common-law|Legally separated" },
      { k: "spouse_given", l: "Spouse or partner's given names", t: "t", if: "marital.status=Married|Common-law|Legally separated" },
      { k: "spouse_coming", l: "Is the spouse or partner travelling to Canada too?", t: "yn", r: 1, if: "marital.status=Married|Common-law" },
      { k: "prev_yn", l: "Has the applicant ever been married or in a common-law relationship before?", t: "yn", r: 1 },
      { k: "prev_family", l: "Previous spouse's family name", t: "t", r: 1, if: "marital.prev_yn=Yes" },
      { k: "prev_given", l: "Previous spouse's given names", t: "t", if: "marital.prev_yn=Yes" },
      { k: "prev_dob", l: "Previous spouse's date of birth", t: "d", r: 1, if: "marital.prev_yn=Yes" },
      { k: "prev_type", l: "Type of relationship", t: "s", r: 1, o: ["Married", "Common-law"], if: "marital.prev_yn=Yes" },
      { k: "prev_from", l: "Relationship from", t: "d", r: 1, if: "marital.prev_yn=Yes" },
      { k: "prev_to", l: "Relationship to", t: "d", r: 1, if: "marital.prev_yn=Yes" },
    ]},
    { id: "language", title: "Languages", fields: [
      { k: "native", l: "Native language (first language learned at home)", t: "t", r: 1 },
      { k: "comm", l: "Can communicate in", t: "s", r: 1, o: ["English", "French", "Both", "Neither"] },
      { k: "ease", l: "Most at ease in", t: "s", r: 1, o: ["English", "French"], if: "language.comm=Both" },
      { k: "test_yn", l: "Has the applicant taken an English or French test (IELTS, CELPIP, PTE, TEF, TCF)?", t: "yn", r: 1 },
      { k: "test", l: "Test name, date and overall score", t: "t", if: "language.test_yn=Yes" },
    ]},
    { id: "passport", title: "Passport and identity documents", fields: [
      { k: "number", l: "Passport number", t: "t", r: 1 },
      { k: "country", l: "Country of issue", t: "c", r: 1 },
      { k: "issue", l: "Issue date", t: "d", r: 1 },
      { k: "expiry", l: "Expiry date", t: "d", r: 1, h: "A visa can't be issued past this date. Renew first if it expires within about 6 months." },
      { k: "place", l: "Place of issue", t: "t" },
      { k: "old_yn", l: "Does the applicant have older passports (with past visas or travel stamps)?", t: "yn", r: 1 },
      { k: "nid_yn", l: "Does the applicant have a national identity document (e.g. Aadhaar, CNIC, national ID card)?", t: "yn", r: 1 },
      { k: "nid_no", l: "National ID number", t: "t", r: 1, if: "passport.nid_yn=Yes" },
      { k: "nid_country", l: "Country of issue", t: "c", r: 1, if: "passport.nid_yn=Yes" },
      { k: "nid_issue", l: "Issue date", t: "d", if: "passport.nid_yn=Yes" },
      { k: "nid_expiry", l: "Expiry date (if any)", t: "d", if: "passport.nid_yn=Yes" },
      { k: "uspr_yn", l: "Is the applicant a lawful permanent resident of the United States (green card)?", t: "yn", r: 1 },
      { k: "uspr_no", l: "US green card number", t: "t", r: 1, if: "passport.uspr_yn=Yes" },
      { k: "uspr_expiry", l: "Green card expiry date", t: "d", r: 1, if: "passport.uspr_yn=Yes" },
    ]},
    { id: "contact", title: "Contact details", fields: [
      { k: "email", l: "Email address", t: "e", r: 1, h: "IRCC sends letters here. Use an email you check often." },
      { k: "phone_type", l: "Main phone type", t: "s", r: 1, o: ["Cellular", "Residence", "Business", "Other"] },
      { k: "phone", l: "Main phone number (with country code)", t: "p", r: 1, h: "Example: +91 98765 43210" },
      { k: "alt_phone", l: "Other phone number", t: "p" },
      { k: "whatsapp", l: "WhatsApp number, if different", t: "p" },
      { k: "best_time", l: "Best time to call you", t: "t" },
      { k: "mail_h", l: "Mailing address", t: "h" },
      ...ADDRESS("mail", 1),
      { k: "same", l: "Is the home (residential) address the same as the mailing address?", t: "yn", r: 1, full: 1 },
      ...ADDRESS("res", 1).map((f) => ({ ...f, if: "contact.same=No", l: "Home: " + f.l })),
    ]},
    { id: "visit", title: "Details of the visit", fields: [
      { k: "purpose", l: "Main purpose of the visit", t: "s", r: 1, o: ["Family visit", "Tourism", "Business", "Attend a wedding, convocation or other event", "Medical treatment", "Short-term study (under 6 months)", "Transit", "Other"] },
      { k: "purpose_other", l: "Describe the purpose", t: "t", r: 1, if: "visit.purpose=Other" },
      { k: "details", l: "Explain the visit in your own words: why you are going, what you will do, and why the timing works", t: "ta", r: 1, full: 1 },
      { k: "event", l: "Event name, place and date", t: "t", r: 1, if: "visit.purpose=Attend a wedding, convocation or other event" },
      { k: "arrive", l: "Planned arrival date", t: "d", r: 1 },
      { k: "leave", l: "Planned departure date", t: "d", r: 1 },
      { k: "cities", l: "Cities or provinces you will visit", t: "t", r: 1 },
      { k: "stay_type", l: "Where will you stay?", t: "s", r: 1, o: ["With the person I'm visiting", "Hotel or rental", "With other friends or family", "Other"] },
      { k: "stay_address", l: "Address where you will stay", t: "ta", r: 1, full: 1 },
      { k: "funds", l: "Money available for the trip (CAD)", t: "n", r: 1, h: "The total you can spend on this visit, in Canadian dollars." },
      { k: "payer", l: "Who is paying for the trip?", t: "s", r: 1, o: ["Myself", "My spouse or partner", "My parent(s)", "My child(ren)", "The person I'm visiting in Canada", "My employer or business", "Other"] },
      { k: "payer_details", l: "Name and relationship of the person or company paying", t: "t", r: 1, if: "visit.payer!=Myself" },
      { k: "tickets", l: "Have you booked flights?", t: "s", r: 1, o: ["No, not yet", "Reservation only (not paid)", "Yes, paid"], h: "IRCC advises not to buy non-refundable tickets until the visa is approved." },
      { k: "companions_yn", l: "Is anyone travelling with you (even if they already have a visa or are Canadian)?", t: "yn", r: 1 },
      { k: "companions", l: "Names and relationship of people travelling with you", t: "ta", r: 1, if: "visit.companions_yn=Yes", full: 1 },
      { k: "host_yn", l: "Will you visit or stay with anyone in Canada (family, friends, business contact)?", t: "yn", r: 1, full: 1 },
      { k: "medical_exam", l: "Will the stay be longer than 6 months, or will you work in health care, child care or a school?", t: "yn", r: 1, h: "If yes, a medical exam may be needed." },
    ]},
    { id: "hosts", title: "People or organizations you will visit in Canada", if: "visit.host_yn=Yes", rep: { min: 1, max: 3, add: "Add another person" }, fields: [
      { k: "name", l: "Full name (or company name)", t: "t", r: 1 },
      { k: "relation", l: "Relationship to you", t: "s", r: 1, o: ["Son", "Daughter", "Brother", "Sister", "Parent", "Spouse or partner", "Cousin", "Uncle or aunt", "Nephew or niece", "Other relative", "Friend", "Business contact", "Other"] },
      { k: "status", l: "Their status in Canada", t: "s", r: 1, o: ["Canadian citizen", "Permanent resident", "Work permit", "Study permit", "Visitor", "Don't know", "Company or organization"] },
      { k: "dob", l: "Their date of birth", t: "d", if: "@status!=Company or organization" },
      { k: "address", l: "Their full address in Canada", t: "ta", r: 1, full: 1 },
      { k: "phone", l: "Phone", t: "p", r: 1 },
      { k: "email", l: "Email", t: "e" },
      { k: "occupation", l: "Their occupation and employer", t: "t", if: "@status!=Company or organization" },
      { k: "household", l: "People living in their home", t: "n", if: "@status!=Company or organization" },
      { k: "letter", l: "Will they give you an invitation letter?", t: "yn", r: 1 },
      { k: "paying", l: "Are they paying for any part of your trip?", t: "yn", r: 1 },
    ]},
    { id: "education", title: "Education", fields: [
      { k: "highest", l: "Highest level of education completed", t: "s", r: 1, o: ["None", "Primary school", "Secondary (10th)", "Higher secondary (12th)", "Trade or apprenticeship", "Diploma or certificate", "Bachelor's degree", "Post-graduate diploma", "Master's degree", "PhD"] },
      { k: "post_yn", l: "Has the applicant studied after secondary school (college, university, trade school)?", t: "yn", r: 1 },
    ]},
    { id: "schools", title: "Post-secondary education", if: "education.post_yn=Yes", rep: { min: 1, max: 6, add: "Add a school" }, fields: [
      { k: "school", l: "School, college or university", t: "t", r: 1 },
      { k: "field", l: "Field of study / program", t: "t", r: 1 },
      { k: "credential", l: "Credential earned", t: "t" },
      { k: "from", l: "From", t: "d", r: 1 },
      { k: "to", l: "To", t: "d", r: 1 },
      { k: "city", l: "City", t: "t", r: 1 },
      { k: "province", l: "Province or state", t: "t" },
      { k: "country", l: "Country", t: "c", r: 1 },
    ]},
    { id: "work", title: "Current activity", fields: [
      { k: "current", l: "What does the applicant do now?", t: "s", r: 1, o: ["Employed", "Self-employed or business owner", "Farmer or agriculturist", "Student", "Retired", "Homemaker", "Unemployed", "Other"] },
      { k: "current_other", l: "Describe", t: "t", r: 1, if: "work.current=Other" },
      { k: "income", l: "Monthly income (with currency)", t: "t", if: "work.current=Employed|Self-employed or business owner|Farmer or agriculturist|Retired" },
      { k: "leave", l: "Has the employer approved leave for this trip?", t: "s", r: 1, o: ["Yes", "Not yet", "Not applicable"], if: "work.current=Employed" },
      { k: "business", l: "Business name, type, registration number and years in operation", t: "ta", r: 1, if: "work.current=Self-employed or business owner", full: 1 },
      { k: "land", l: "Land owned (acres or hectares), location and crops", t: "ta", r: 1, if: "work.current=Farmer or agriculturist", full: 1 },
      { k: "who_runs", l: "Who will run the business, farm or job duties while you are away?", t: "t", if: "work.current=Self-employed or business owner|Farmer or agriculturist" },
    ]},
    { id: "jobs", title: "Employment and activity history (past 10 years)", intro: "List everything from today back 10 years, newest first, with no gaps: jobs, business, farming, studies, homemaking, unemployment or retirement.", rep: { min: 1, max: 15, add: "Add another period" }, fields: [
      { k: "from", l: "From", t: "d", r: 1 },
      { k: "to", l: "To (leave blank if current)", t: "d" },
      { k: "title", l: "Occupation, job title or activity", t: "t", r: 1 },
      { k: "employer", l: "Company, employer, school or 'self'", t: "t", r: 1 },
      { k: "city", l: "City", t: "t", r: 1 },
      { k: "province", l: "Province or state", t: "t" },
      { k: "country", l: "Country", t: "c", r: 1 },
      { k: "duties", l: "Main duties", t: "ta", full: 1 },
    ]},
    { id: "ties", title: "Ties to home country", intro: "IRCC must be satisfied the applicant will leave Canada at the end of the visit. Tell us what brings you back.", fields: [
      { k: "family_back", l: "Family members who will stay in your home country while you travel", t: "ta", r: 1, full: 1 },
      { k: "property_yn", l: "Do you or your spouse own a house, land or other property?", t: "yn", r: 1 },
      { k: "property", l: "Describe the property and its approximate value", t: "ta", r: 1, if: "ties.property_yn=Yes", full: 1 },
      { k: "assets", l: "Savings, fixed deposits, investments or pension (approximate total with currency)", t: "t" },
      { k: "deposits", l: "Any large deposit into your bank account in the last 6 months? Where did it come from?", t: "ta", full: 1, h: "Officers check where the money came from. A sale of crops, land, a loan or a gift is fine if it is explained and documented." },
      { k: "return_reason", l: "Why will you return home after the visit?", t: "ta", r: 1, full: 1 },
    ]},
    { id: "travel", title: "Travel history", fields: [
      { k: "canada_yn", l: "Has the applicant visited Canada before?", t: "yn", r: 1 },
      { k: "canada", l: "Dates of each visit, type of visa, and whether they left on time", t: "ta", r: 1, if: "travel.canada_yn=Yes", full: 1 },
      { k: "visas_yn", l: "Does the applicant hold, or ever hold, a visa for the US, UK, Schengen, Australia or New Zealand?", t: "yn", r: 1, full: 1 },
      { k: "visas", l: "Which visas, with issue and expiry dates", t: "ta", r: 1, if: "travel.visas_yn=Yes", full: 1 },
      { k: "abroad_yn", l: "Has the applicant travelled outside their home country in the past 10 years?", t: "yn", r: 1, full: 1 },
      { k: "bio_yn", l: "Has the applicant given biometrics (fingerprints and photo) for a Canadian application in the past 10 years?", t: "yn", r: 1, full: 1 },
      { k: "bio_date", l: "Date biometrics were given", t: "d", if: "travel.bio_yn=Yes" },
    ]},
    { id: "trips", title: "Trips outside your home country (past 10 years)", if: "travel.abroad_yn=Yes", rep: { min: 1, max: 30, add: "Add a trip" }, fields: [
      { k: "country", l: "Country visited", t: "c", r: 1 },
      { k: "city", l: "City", t: "t" },
      { k: "purpose", l: "Purpose", t: "s", r: 1, o: ["Tourism", "Family visit", "Business", "Study", "Work", "Religious", "Medical", "Transit", "Other"] },
      { k: "from", l: "From", t: "d", r: 1 },
      { k: "to", l: "To", t: "d", r: 1 },
    ]},
    { id: "family", title: "Family information", intro: "For the Family Information form (IMM 5707). Add the spouse or partner, every child (including adult, adopted and step-children), both parents and every brother and sister (including half and step). Include family members who are not travelling and those who have died.", rep: { min: 2, max: 25, add: "Add a family member" }, fields: [
      { k: "relation", l: "Relationship to applicant", t: "s", r: 1, o: ["Spouse or common-law partner", "Mother", "Father", "Son", "Daughter", "Step-son", "Step-daughter", "Adopted son", "Adopted daughter", "Brother", "Sister", "Half-brother", "Half-sister", "Step-brother", "Step-sister"] },
      { k: "family_name", l: "Family name", t: "t", r: 1 },
      { k: "given_names", l: "Given names", t: "t", r: 1 },
      { k: "dob", l: "Date of birth", t: "d", r: 1 },
      { k: "birth_country", l: "Country of birth", t: "c", r: 1 },
      { k: "marital", l: "Marital status", t: "s", r: 1, o: ["Single", "Married", "Common-law", "Legally separated", "Divorced", "Widowed", "Annulled marriage"] },
      { k: "deceased", l: "Has this person died?", t: "yn", r: 1 },
      { k: "death", l: "Date and city of death", t: "t", r: 1, if: "@deceased=Yes" },
      { k: "address", l: "Present address (city and country is enough)", t: "t", r: 1, if: "@deceased=No" },
      { k: "occupation", l: "Present occupation", t: "t", r: 1, if: "@deceased=No" },
      { k: "coming", l: "Coming to Canada with the applicant?", t: "yn", r: 1, if: "@deceased=No" },
    ]},
    { id: "background", title: "Background questions", intro: "These are IRCC's own questions. Answer Yes if it applies to you in any country, even if it happened long ago or the matter was closed.", fields: [
      { k: "tb", l: "In the past two years, were you or a family member ever diagnosed with tuberculosis, or have you been in close contact with someone with tuberculosis?", t: "yn", r: 1, full: 1 },
      { k: "health_details", l: "Give details", t: "ta", r: 1, if: "background.tb=Yes", full: 1 },
      { k: "disorder", l: "Do you have any physical or mental disorder that would require social or health services, other than medication, during your stay in Canada?", t: "yn", r: 1, full: 1 },
      { k: "disorder_details", l: "Give details of the disorder", t: "ta", r: 1, if: "background.disorder=Yes", full: 1 },
      { k: "overstay", l: "Have you ever stayed beyond the time you were allowed, studied without permission, or worked without permission in Canada?", t: "yn", r: 1, full: 1 },
      { k: "overstay_details", l: "Give details", t: "ta", r: 1, if: "background.overstay=Yes", full: 1 },
      { k: "refused", l: "Have you ever been refused a visa or permit, denied entry, or ordered to leave Canada or any other country?", t: "yn", r: 1, full: 1, h: "Include refusals by the US, UK, Schengen, Australia and every other country." },
      { k: "refused_details", l: "For each refusal: country, type of visa, month and year, and the reason given", t: "ta", r: 1, if: "background.refused=Yes", full: 1 },
      { k: "applied", l: "Have you ever applied to enter or stay in Canada before (visa, permit, PR, eTA)?", t: "yn", r: 1, full: 1 },
      { k: "asylum", l: "Have you ever made a refugee or asylum claim in Canada or any other country?", t: "yn", r: 1, full: 1 },
      { k: "asylum_details", l: "Country, year, outcome and file number", t: "ta", r: 1, if: "background.asylum=Yes", full: 1 },
      { k: "applied_details", l: "Type of application, year, result and application or UCI number", t: "ta", r: 1, if: "background.applied=Yes", full: 1 },
      { k: "crime", l: "Have you ever committed, been arrested for, been charged with or convicted of any criminal offence in any country?", t: "yn", r: 1, full: 1, h: "Include traffic offences like drunk driving. Answer Yes even if pardoned or discharged." },
      { k: "crime_details", l: "Give details: offence, date, country and outcome", t: "ta", r: 1, if: "background.crime=Yes", full: 1 },
      { k: "military", l: "Did you ever serve in any military, militia or civil defence unit, or in a security organization or police force (including national service, reserve or volunteer units)?", t: "yn", r: 1, full: 1 },
      { k: "orgs", l: "Are you, or have you ever been, a member of or associated with any political party, or any group that used or supported violence to reach a political or religious goal, or that was associated with criminal activity?", t: "yn", r: 1, full: 1 },
      { k: "illtreat", l: "Have you ever witnessed or taken part in the ill treatment of prisoners or civilians, looting, or the desecration of religious buildings?", t: "yn", r: 1, full: 1 },
      { k: "illtreat_details", l: "Give details", t: "ta", r: 1, if: "background.illtreat=Yes", full: 1 },
      { k: "gov", l: "Have you ever held a government position (civil servant, judge, police officer, mayor, member of a legislature, employee of a security organization, school or hospital administrator)?", t: "yn", r: 1, full: 1 },
      { k: "medical12", l: "Have you had an immigration medical exam with an IRCC panel physician in the past 12 months?", t: "yn", r: 1, full: 1 },
    ]},
    { id: "military", title: "Military, police and security service", if: "background.military=Yes", intro: "For Schedule 1. List every period of service, including compulsory national service.", rep: { min: 1, max: 8, add: "Add a period of service" }, fields: [
      { k: "country", l: "Country", t: "c", r: 1 },
      { k: "branch", l: "Branch, unit and unit number", t: "t", r: 1 },
      { k: "rank", l: "Rank(s)", t: "t", r: 1 },
      { k: "from", l: "From", t: "d", r: 1 },
      { k: "to", l: "To", t: "d", r: 1 },
      { k: "duties", l: "Duties, places of service and reason for leaving", t: "ta", r: 1, full: 1 },
      { k: "combat", l: "Were you in any active combat?", t: "yn", r: 1 },
    ]},
    { id: "govpos", title: "Government positions", if: "background.gov=Yes", rep: { min: 1, max: 8, add: "Add a position" }, fields: [
      { k: "country", l: "Country and jurisdiction (national, state, city)", t: "t", r: 1 },
      { k: "dept", l: "Department or branch", t: "t", r: 1 },
      { k: "position", l: "Position or activity", t: "t", r: 1 },
      { k: "from", l: "From", t: "d", r: 1 },
      { k: "to", l: "To", t: "d" },
    ]},
    { id: "memberships", title: "Political, social and other organizations", if: "background.orgs=Yes", rep: { min: 1, max: 8, add: "Add an organization" }, fields: [
      { k: "name", l: "Organization name", t: "t", r: 1 },
      { k: "type", l: "Type of organization", t: "t", r: 1 },
      { k: "role", l: "Your role or activities", t: "t", r: 1 },
      { k: "city_country", l: "City and country", t: "t", r: 1 },
      { k: "from", l: "From", t: "d", r: 1 },
      { k: "to", l: "To", t: "d" },
    ]},
    { id: "extra", title: "Anything else", fields: [
      { k: "notes", l: "Anything else the processing team should know (medical needs, special circumstances, questions for us)", t: "ta", full: 1 },
    ]},
    { id: "declare", title: "Declaration", fields: [
      { k: "true", l: "I confirm the information in this form is true, complete and correct. I understand that giving false or incomplete information to IRCC is misrepresentation.", t: "cb", r: 1, full: 1 },
      { k: "consent", l: "I agree that WorkerPool may store this information and these documents securely to prepare the application, and share them only with the person or licensed representative handling my file.", t: "cb", r: 1, full: 1 },
      { k: "name", l: "Full name of the person completing this form", t: "t", r: 1 },
      { k: "date", l: "Date", t: "d", r: 1 },
    ]},
  ],
  docs: [
    { k: "passport", l: "Passport: bio page and every page with a stamp, visa or marking", r: 1, h: "Scan in colour. A single PDF is best." },
    { k: "photo", l: "Digital photo", r: 1, h: "Recent (last 6 months), plain white or light background, face and shoulders centred, no glasses, JPG or PNG." },
    { k: "old_passports", l: "Older passports (pages with visas and stamps)", r: 1, if: "passport.old_yn=Yes" },
    { k: "national_id", l: "National identity card (front and back)", r: 1, if: "passport.nid_yn=Yes" },
    { k: "res_status", l: "Proof of legal status in the country of residence (residence card, permit or visa)", r: 1, if: "residence.status!=Citizen" },
    { k: "applying_status", l: "Proof of legal status in the country you are applying from", r: 1, if: "residence.applying_from=No" },
    { k: "bank", l: "Bank statements for the last 6 months", r: 1, h: "IRCC asks for at least 6 months of account history with balances. Show the account holder's name and the bank's details. Explain any large recent deposits in the notes." },
    { k: "itr", l: "Income tax returns (ITR) for the last 2 to 3 years", h: "Strongly recommended for employed, self-employed and business applicants." },
    { k: "assets", l: "Fixed deposits, investments, pension or other savings", if: "ties.assets" },
    { k: "property", l: "Property documents (house or land ownership papers, jamabandi/fard, valuation report)", r: 1, if: "ties.property_yn=Yes" },
    { k: "job_letter", l: "Employment letter: job title, joining date, salary and approved leave dates", r: 1, if: "work.current=Employed", h: "On company letterhead, signed, with contact details." },
    { k: "payslips", l: "Pay slips for the last 3 months", r: 1, if: "work.current=Employed" },
    { k: "business", l: "Business registration, GST/tax registration and business bank statements", r: 1, if: "work.current=Self-employed or business owner" },
    { k: "farm", l: "Land records (fard / jamabandi / 7-12 extract) and crop sale receipts", r: 1, if: "work.current=Farmer or agriculturist" },
    { k: "pension", l: "Retirement or pension proof", r: 1, if: "work.current=Retired" },
    { k: "student", l: "Enrolment letter and leave or no-objection letter from the school", r: 1, if: "work.current=Student" },
    { k: "sponsor_funds", l: "Financial documents of the person paying (bank statements, ITR, job letter) and proof of relationship", r: 1, if: "visit.payer!=Myself&visit.payer!=The person I'm visiting in Canada" },
    { k: "invitation", l: "Invitation letter from the person you will visit in Canada", r: 1, if: "visit.host_yn=Yes", h: "Their name, address, phone, status in Canada, relationship to you, purpose and dates of visit, where you will stay and who pays." },
    { k: "host_status", l: "Host's status in Canada (Canadian passport or citizenship card, PR card or COPR, or work/study permit)", r: 1, if: "visit.host_yn=Yes" },
    { k: "host_funds", l: "Host's financial documents (employment letter, recent pay stubs, latest Notice of Assessment or T4)", r: 1, if: "visit.payer=The person I'm visiting in Canada", h: "Recommended for any host, required when the host pays." },
    { k: "relation_proof", l: "Proof of relationship to the host (birth certificates, marriage certificate)", if: "visit.host_yn=Yes&visit.purpose=Family visit" },
    { k: "event", l: "Event proof (wedding card, convocation letter, event registration)", r: 1, if: "visit.purpose=Attend a wedding, convocation or other event" },
    { k: "business_invite", l: "Invitation from the Canadian company and a letter from your employer about the business trip", r: 1, if: "visit.purpose=Business" },
    { k: "medical_docs", l: "Letter from the Canadian doctor or hospital, and proof of how treatment will be paid", r: 1, if: "visit.purpose=Medical treatment" },
    { k: "study_docs", l: "Acceptance letter for the short course and proof of fees paid", r: 1, if: "visit.purpose=Short-term study (under 6 months)" },
    { k: "itinerary", l: "Travel plan: flight reservation, hotel booking or day-by-day itinerary", h: "Reservations are enough; don't buy non-refundable tickets before approval." },
    { k: "marriage", l: "Marriage certificate", r: 1, if: "marital.status=Married" },
    { k: "common_law", l: "Statutory Declaration of Common-law Union (IMM 5409) and proof of living together", r: 1, if: "marital.status=Common-law", h: "We can prepare IMM 5409 for signature if you don't have it." },
    { k: "divorce", l: "Divorce decree, separation agreement or death certificate", if: "marital.status=Divorced|Legally separated|Widowed|Annulled marriage" },
    { k: "canada_visas", l: "Previous Canadian visas, permits or eTA", r: 1, if: "travel.canada_yn=Yes" },
    { k: "other_visas", l: "US, UK, Schengen, Australia or New Zealand visas (copies)", r: 1, if: "travel.visas_yn=Yes" },
    { k: "refusals", l: "Previous refusal letters (any country)", r: 1, if: "background.refused=Yes", h: "Include the GCMS notes or reasons if you have them." },
    { k: "court", l: "Court records, police reports or certificates for any criminal matter", r: 1, if: "background.crime=Yes" },
    { k: "service", l: "Military or police service records or discharge papers", if: "background.military=Yes" },
    { k: "medical_exam", l: "Immigration medical exam receipt (IMM 1017 / eMedical), if already done", if: "background.medical12=Yes" },
    { k: "birth_cert", l: "Birth certificate naming both parents", r: 1, if: "$minor" },
    { k: "consent_letter", l: "Consent letter from both parents (or the parent not travelling), with a copy of their ID", r: 1, if: "$minor", h: "Needed when a child travels alone or with only one parent." },
    { k: "custody", l: "Custody order or death certificate of a parent, if applicable", if: "$minor" },
    { k: "asylum_docs", l: "Decision or letters for the refugee or asylum claim", r: 1, if: "background.asylum=Yes" },
    { k: "name_docs", l: "Proof of any other name used (affidavit, gazette notice, marriage certificate)", if: "personal.other_names_yn=Yes" },
    { k: "prev_apps", l: "Copies of earlier Canadian applications (forms, letters and the submission confirmation)", if: "about.prev_rep=Yes|background.applied=Yes", h: "Especially anything an agent prepared. We check the old answers match the new ones." },
    D_TRANSLATE,
    { k: "other", l: "Any other supporting documents (family photos, letters, previous cover letters)" },
  ],
};


/* =====================================================================================================
   INSIDE CANADA (temporary residence). Built on IRCC's in-Canada forms: IMM 5708 (visitor record, TRP,
   restoration as a visitor), IMM 5709 (study permit), IMM 5710 (work permit), IMM 5257 (visitor visa from inside
   Canada) and IMM 5707 (family information). Shared sections are reused from the TRV form above so the same
   questions read the same way everywhere; each form adds its own sections and document list.
   ===================================================================================================== */
const ref = (id) => TRV_OUT.sections.find((s) => s.id === id);
const TAIL = ["education", "schools", "jobs", "family", "background", "military", "govpos", "memberships"].map(ref);
const END = [ref("extra"), ref("declare")];

const ABOUT_IN = (extra = []) => ({ id: "about", title: "About this application", fields: [
  { k: "for_whom", l: "Who are you filling this form for?", t: "s", r: 1, o: ["Myself", "My spouse or partner", "My child", "My parent", "Another family member", "Someone else"] },
  { k: "filler_name", l: "Your full name (the person filling this form)", t: "t", r: 1, if: "about.for_whom!=Myself" },
  { k: "filler_rel", l: "Your relationship to the applicant", t: "t", r: 1, if: "about.for_whom!=Myself" },
  ...extra,
  { k: "together", l: "Are other family members applying at the same time (spouse, children)?", t: "yn", r: 1 },
  { k: "together_names", l: "Names, relationship and what each one is applying for", t: "ta", r: 1, if: "about.together=Yes", full: 1 },
  { k: "has_uci", l: "Does the applicant have a UCI (client ID)?", t: "yn", r: 1, h: "The 8 or 10 digit number on your Canadian permit, visitor record, visa or IRCC letters." },
  { k: "uci", l: "UCI number", t: "t", r: 1, if: "about.has_uci=Yes" },
  { k: "service_lang", l: "Language for IRCC to contact the applicant", t: "s", r: 1, o: ["English", "French"] },
  { k: "bio_yn", l: "Has the applicant given fingerprints and photo (biometrics) for a Canadian application in the last 10 years?", t: "yn", r: 1, full: 1, h: "Biometrics stay valid for 10 years, so they may not need to be given again." },
  { k: "bio_date", l: "Date biometrics were given", t: "d", if: "about.bio_yn=Yes" },
  { k: "prev_rep", l: "Did an agent, consultant or lawyer prepare any earlier Canadian application for the applicant?", t: "yn", r: 1, full: 1, h: "We compare earlier applications with this one so the answers match. Any difference can look like misrepresentation." },
  { k: "prev_rep_details", l: "Who, which application and year, and do you have a copy of what was sent?", t: "ta", r: 1, if: "about.prev_rep=Yes", full: 1 },
  { k: "source", l: "How did you hear about us?", t: "t" },
]});

const CONTACT_IN = { id: "contact", title: "Contact details", fields: [
  { k: "email", l: "Email address", t: "e", r: 1, h: "IRCC sends letters here. Use an email you check often." },
  { k: "phone", l: "Canadian phone number", t: "p", r: 1, h: "Example: +1 604 555 0123" },
  { k: "alt_phone", l: "Other phone number (home country or WhatsApp)", t: "p" },
  { k: "best_time", l: "Best time to call you", t: "t" },
  { k: "mail_h", l: "Mailing address in Canada", t: "h" },
  ...ADDRESS("mail", 1),
  { k: "same", l: "Is the home (residential) address the same as the mailing address?", t: "yn", r: 1, full: 1 },
  ...ADDRESS("res", 1).map((f) => ({ ...f, if: "contact.same=No", l: "Home: " + f.l })),
  { k: "since", l: "Living at this address since", t: "d", r: 1 },
  { k: "home_addr", l: "Address in your home country (if you still have one)", t: "ta", full: 1 },
]};

/* First and most recent entry to Canada (IMM 5708 / 5709 / 5710 "Coming into Canada"). Its own section so it is
   never missed. Older answers kept these keys under "status"; upgradeIntake() below moves them here. */
const ENTRY_STATUS = ["Visitor", "Student", "Worker", "Temporary resident permit holder", "Refugee claimant", "Other"];
const ENTRY_DOC = ["Work permit", "Study permit", "Visitor record", "Temporary resident permit", "Passport stamp only", "No stamp or document"];
const ENTRY_VIA = ["Visitor visa (TRV)", "eTA", "No visa or eTA needed (e.g. US citizen or green card)", "Other"];
const ENTRY_IN = { id: "entry", title: "Entry to Canada: first and most recent", intro: "Check the stamps in your passport, your boarding passes and the permits you were given at the airport or border.", fields: [
  { k: "first_h", l: "First entry to Canada", t: "h" },
  { k: "first_entry", l: "Date you first entered Canada", t: "d", r: 1 },
  { k: "first_place", l: "Place of first entry (airport or land border)", t: "t", r: 1, h: "Example: Vancouver International Airport (YVR), or Peace Arch land border." },
  { k: "first_purpose", l: "Purpose of that first entry", t: "s", r: 1, o: ["Visit", "Study", "Work", "Join family", "Other"] },
  { k: "first_purpose_other", l: "Describe the purpose", t: "t", r: 1, if: "entry.first_purpose=Other" },
  { k: "first_via", l: "Travelled in on", t: "s", r: 1, o: ENTRY_VIA },
  { k: "first_status", l: "Status given at the border on that first entry", t: "s", r: 1, o: ENTRY_STATUS },
  { k: "first_doc", l: "Document given at the border on that first entry", t: "s", r: 1, o: ENTRY_DOC },
  { k: "first_doc_no", l: "Number of that document", t: "t", if: "entry.first_doc=Work permit|Study permit|Visitor record|Temporary resident permit" },
  { k: "first_with", l: "Who travelled with you (names and relationship), if anyone", t: "t", full: 1 },
  { k: "exits_yn", l: "Have you left Canada and come back since you first arrived?", t: "yn", r: 1, full: 1, h: "Even a short trip to the US counts." },
  { k: "last_h", l: "Most recent entry to Canada", t: "h", if: "entry.exits_yn=Yes" },
  { k: "last_entry", l: "Date of your most recent entry", t: "d", r: 1, if: "entry.exits_yn=Yes" },
  { k: "last_place", l: "Place of most recent entry (airport or land border)", t: "t", r: 1, if: "entry.exits_yn=Yes" },
  { k: "last_purpose", l: "Purpose of your most recent entry", t: "s", r: 1, if: "entry.exits_yn=Yes", o: ["Visit", "Study", "Work", "Returning to my job or studies", "Join family", "Other"] },
  { k: "last_purpose_other", l: "Describe the purpose", t: "t", r: 1, if: "entry.last_purpose=Other" },
  { k: "last_via", l: "Travelled in on", t: "s", r: 1, if: "entry.exits_yn=Yes", o: ENTRY_VIA },
  { k: "last_status", l: "Status given at the border on your most recent entry", t: "s", r: 1, if: "entry.exits_yn=Yes", o: ENTRY_STATUS },
  { k: "last_doc", l: "Document given at the border on your most recent entry", t: "s", r: 1, if: "entry.exits_yn=Yes", o: [...ENTRY_DOC, "Same permit I already had"] },
  { k: "last_issue", l: "Anything unusual at the border on that entry (secondary inspection, refused entry, permit changed)?", t: "yn", r: 1, if: "entry.exits_yn=Yes", full: 1 },
  { k: "last_issue_details", l: "Give details", t: "ta", r: 1, if: "entry.last_issue=Yes", full: 1 },
]};

const STATUS_IN = (title = "Your status in Canada now") => ({ id: "status", title, intro: "Copy these from the permit or visitor record you hold now, and from the stamp in your passport.", fields: [
  { k: "current", l: "Current status in Canada", t: "s", r: 1, o: ["Visitor", "Worker", "Student", "Temporary resident permit holder", "Maintained status (waiting on an extension I applied for)", "Status has expired", "Other"] },
  { k: "current_other", l: "Describe your status", t: "t", r: 1, if: "status.current=Other" },
  { k: "doc_type", l: "Document you hold now", t: "s", r: 1, o: ["Work permit", "Study permit", "Visitor record", "Temporary resident permit", "Passport entry stamp only", "No stamp or document"] },
  { k: "doc_no", l: "Document number", t: "t", r: 1, if: "status.doc_type=Work permit|Study permit|Visitor record|Temporary resident permit", h: "Top right of the document, one letter and 9 digits, e.g. U123456789." },
  { k: "doc_issue", l: "Issue date", t: "d", r: 1, if: "status.doc_type=Work permit|Study permit|Visitor record|Temporary resident permit" },
  { k: "doc_expiry", l: "Expiry date (the date you must leave by)", t: "d", r: 1, h: "For a stamp only, this is usually 6 months after the entry date." },
  { k: "conditions", l: "Conditions printed on the document (employer, school, 'not authorized to work', etc.)", t: "ta", if: "status.doc_type=Work permit|Study permit|Visitor record|Temporary resident permit", full: 1 },
  { k: "maintained", l: "Have you already sent IRCC an application to extend or change your status that hasn't been decided yet?", t: "yn", r: 1, full: 1 },
  { k: "maint_app", l: "Type of that application, application number and date submitted", t: "t", r: 1, if: "status.maintained=Yes", full: 1 },
  { k: "visa_yn", l: "Is there a Canadian visitor visa (counterfoil sticker) in your passport?", t: "yn", r: 1 },
  { k: "visa_expiry", l: "Visitor visa expiry date", t: "d", r: 1, if: "status.visa_yn=Yes" },
  { k: "prev_yn", l: "Have you held any other Canadian permit or visitor record before the one you hold now?", t: "yn", r: 1, full: 1 },
  { k: "ime_yn", l: "Have you had an immigration medical exam (IME) for Canada in the last 5 years?", t: "yn", r: 1, full: 1, h: "Under a public policy running to October 5, 2029, many people in Canada with an earlier low-risk exam don't need a new one." },
  { k: "ime_date", l: "Date of that exam and the UCI or IME number on it", t: "t", if: "status.ime_yn=Yes", full: 1 },
]});
const PERMITS = { id: "permits", title: "Earlier Canadian permits and visitor records", if: "status.prev_yn=Yes", rep: { min: 1, max: 12, add: "Add a permit" }, fields: [
  { k: "type", l: "Type", t: "s", r: 1, o: ["Work permit", "Study permit", "Visitor record", "Temporary resident permit", "Co-op work permit", "Post-graduation work permit", "Open work permit"] },
  { k: "number", l: "Document number", t: "t" },
  { k: "from", l: "Valid from", t: "d", r: 1 },
  { k: "to", l: "Valid to", t: "d", r: 1 },
  { k: "where", l: "Employer or school named on it (if any)", t: "t" },
]};
const EXITS = { id: "exits", title: "Trips outside Canada since you first arrived", if: "entry.exits_yn=Yes", rep: { min: 1, max: 30, add: "Add a trip" }, fields: [
  { k: "country", l: "Country", t: "c", r: 1 },
  { k: "from", l: "Left Canada on", t: "d", r: 1 },
  { k: "to", l: "Returned on", t: "d", r: 1 },
  { k: "purpose", l: "Purpose", t: "t" },
]};
const IN_HEAD = (extra) => [ABOUT_IN(extra), ref("personal"), ENTRY_IN, EXITS, STATUS_IN(), PERMITS, ref("marital"), ref("language"), ref("passport"), CONTACT_IN];

const D_ID = [
  { k: "passport", l: "Passport: bio page and every page with a stamp, visa or marking", r: 1, h: "Scan in colour. A single PDF is best." },
  { k: "photo", l: "Digital photo", r: 1, h: "Recent (last 6 months), plain white or light background, face and shoulders centred, no glasses, JPG or PNG." },
  { k: "old_passports", l: "Older passports (pages with visas and stamps)", if: "passport.old_yn=Yes" },
  { k: "national_id", l: "National identity card (front and back)", if: "passport.nid_yn=Yes" },
];
const D_IME = { k: "ime", l: "Earlier immigration medical exam: IMM 1017 or eMedical information sheet, and any IRCC letter about the results", if: "status.ime_yn=Yes" };
const D_STATUS = [
  { k: "status_doc", l: "Your current permit or visitor record (both sides if it has two)", r: 1, if: "status.doc_type=Work permit|Study permit|Visitor record|Temporary resident permit" },
  { k: "first_stamp", l: "Passport page with your first Canadian entry stamp, and the permit or visitor record you were given that day", h: "Add your boarding pass or e-ticket if the stamp is missing or hard to read." },
  { k: "entry_stamp", l: "Passport page with your most recent Canadian entry stamp (if CBSA stamped it)", if: "entry.exits_yn=Yes" },
  { k: "prev_permits", l: "Earlier Canadian permits and visitor records", r: 1, if: "status.prev_yn=Yes" },
  { k: "maint_proof", l: "Proof of the application still in process (IRCC submission confirmation or AOR)", r: 1, if: "status.maintained=Yes" },
  { k: "visa", l: "Canadian visitor visa (counterfoil page)", if: "status.visa_yn=Yes" },
  D_IME,
];
const D_FAMILY = [
  { k: "marriage", l: "Marriage certificate", r: 1, if: "marital.status=Married" },
  { k: "common_law", l: "Statutory Declaration of Common-law Union (IMM 5409) and proof of living together", r: 1, if: "marital.status=Common-law", h: "We can prepare IMM 5409 for signature if you don't have it." },
  { k: "divorce", l: "Divorce decree, separation agreement or death certificate", if: "marital.status=Divorced|Legally separated|Widowed|Annulled marriage" },
];
const D_BACK = [
  { k: "refusals", l: "Previous refusal letters (any country)", r: 1, if: "background.refused=Yes", h: "Include the GCMS notes or reasons if you have them." },
  { k: "court", l: "Court records, police reports or certificates for any criminal matter", r: 1, if: "background.crime=Yes" },
  { k: "service", l: "Military or police service records or discharge papers", if: "background.military=Yes" },
  { k: "medical_exam", l: "Immigration medical exam receipt (IMM 1017 / eMedical), if already done", if: "background.medical12=Yes" },
  { k: "birth_cert", l: "Birth certificate naming both parents", r: 1, if: "$minor" },
  { k: "consent_letter", l: "Consent letter from both parents or legal guardians, with a copy of their ID", r: 1, if: "$minor" },
  { k: "custodian", l: "Custodianship declaration (IMM 5646), if the minor is studying in Canada without a parent", if: "$minor" },
];
const D_MONEY = [
  { k: "bank", l: "Bank statements for the last 4 months (Canadian and home-country accounts)", r: 1, h: "Show the account holder's name and the balance. Explain any large recent deposits in the notes." },
];
const D_OTHER = [D_TRANSLATE, { k: "other", l: "Any other supporting documents (letters, previous cover letters, anything you think helps)" }];
const docsOf = (...lists) => lists.flat();
/* Education uploads on every work permit. Foreign study from 12th / Grade 12, an ECA, and Canadian credentials
   are three separate slots. The first keeps the key "education" so files already saved on that slot stay attached.
   ECA and Canadian study are optional ("if available" / "if applicable"). */
const EDU_12_L = "Education documents (12th / Grade 12 onwards): mark sheets and certificates, diplomas, degrees and transcripts";
const EDU_12_H = "From higher secondary (12th / Grade 12) onward. Include mark sheets, passing certificates, diplomas, degrees and transcripts.";
const EDU_ECA = { k: "eca", l: "ECA (Educational Credential Assessment) report, if available", h: "Optional. Upload it if you have one (WES, IQAS, ICAS, CES or another designated organization)." };
const EDU_CA = { k: "edu_canada", l: "Canadian education documents, if applicable", h: "Separate from education outside Canada. Canadian diploma or degree, official transcripts and completion letter, if you studied in Canada." };
const eduSlot = (education) => [{ ...education, l: EDU_12_L, h: education.h || EDU_12_H }, { ...EDU_ECA }, { ...EDU_CA }];
const EDU_ASK = eduSlot({ k: "education" });

const HOSTS_IN = { id: "hosts", title: "People you live with or are visiting in Canada", if: "visit.host_yn=Yes", rep: { min: 1, max: 4, add: "Add another person" }, fields: [
  { k: "name", l: "Full name", t: "t", r: 1 },
  { k: "relation", l: "Relationship to you", t: "s", r: 1, o: ["Son", "Daughter", "Brother", "Sister", "Parent", "Spouse or partner", "Cousin", "Uncle or aunt", "Nephew or niece", "Other relative", "Friend", "Other"] },
  { k: "status", l: "Their status in Canada", t: "s", r: 1, o: ["Canadian citizen", "Permanent resident", "Work permit", "Study permit", "Visitor", "Don't know"] },
  { k: "address", l: "Their address in Canada", t: "ta", r: 1, full: 1 },
  { k: "phone", l: "Phone", t: "p", r: 1 },
  { k: "occupation", l: "Their occupation and employer", t: "t" },
  { k: "support", l: "Are they supporting you financially during the extension?", t: "yn", r: 1 },
]};

/* ---------- Visitor record (IMM 5708) ---------- */
const VR_IN = {
  key: "vr-in",
  name: "Visitor record – extend stay in Canada",
  intro: "This form collects everything needed to apply for a visitor record to extend your stay in Canada as a visitor (IMM 5708 and the Family Information form) and the supporting documents. Apply before your current status expires. Answer every question truthfully and completely: wrong or missing information can lead to a refusal or a finding of misrepresentation.",
  sections: [
    ...IN_HEAD(),
    { id: "visit", title: "Why you want to stay longer", fields: [
      { k: "reason", l: "Main reason for the extension", t: "s", r: 1, o: ["Visiting family or friends", "Tourism", "Waiting for a decision on another application (PR, work or study permit)", "My work or study permit is ending and I want to stay as a visitor", "Super visa holder staying longer", "Medical treatment or recovery", "Caring for a family member", "Attending an event (wedding, birth, convocation)", "Business", "Other"] },
      { k: "permit_end", l: "Which permit is ending, and what will you do while you are a visitor?", t: "ta", r: 1, if: "visit.reason=My work or study permit is ending and I want to stay as a visitor", full: 1, h: "A visitor can't work or study (except short courses). Tell us your plan and when you will leave or what you are waiting for." },
      { k: "reason_other", l: "Describe the reason", t: "t", r: 1, if: "visit.reason=Other" },
      { k: "details", l: "Explain in your own words why you need more time, what you will do during it and why you will leave at the end", t: "ta", r: 1, full: 1 },
      { k: "pending_app", l: "Which application are you waiting on? Type, application number and date submitted", t: "t", r: 1, if: "visit.reason=Waiting for a decision on another application (PR, work or study permit)", full: 1 },
      { k: "until", l: "Stay requested until", t: "d", r: 1 },
      { k: "done", l: "What have you done in Canada since you arrived?", t: "ta", r: 1, full: 1 },
      { k: "worked", l: "Have you worked or studied in Canada without a permit?", t: "yn", r: 1 },
      { k: "worked_details", l: "Give details", t: "ta", r: 1, if: "visit.worked=Yes", full: 1 },
      { k: "funds", l: "Money available for the extra time (CAD)", t: "n", r: 1 },
      { k: "payer", l: "Who is paying for your stay?", t: "s", r: 1, o: ["Myself", "My spouse or partner", "My child(ren) in Canada", "Another family member or friend in Canada", "Family at home", "Other"] },
      { k: "payer_details", l: "Name and relationship of the person paying", t: "t", r: 1, if: "visit.payer!=Myself" },
      { k: "ticket", l: "Do you have a return ticket?", t: "s", r: 1, o: ["Yes, booked", "Reservation only", "Not yet"] },
      { k: "host_yn", l: "Are you living with or visiting someone in Canada?", t: "yn", r: 1 },
      { k: "ties", l: "What brings you back home (family, job, property, business)?", t: "ta", r: 1, full: 1 },
      { k: "insurance", l: "Do you have health insurance for the extra time?", t: "yn", r: 1 },
      { k: "insurance_details", l: "Insurer, policy number and coverage dates", t: "t", if: "visit.insurance=Yes", full: 1 },
      { k: "prev_ext", l: "Have you extended your stay in Canada as a visitor before?", t: "yn", r: 1 },
      { k: "prev_ext_details", l: "Dates of each earlier extension", t: "t", r: 1, if: "visit.prev_ext=Yes", full: 1 },
    ]},
    HOSTS_IN,
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, D_MONEY, [
    { k: "letter", l: "Your letter explaining why you need to stay longer and when you will leave", h: "We can write this from your answers if you don't have one." },
    { k: "sponsor_funds", l: "Financial documents of the person paying (bank statements, job letter, Notice of Assessment) and proof of relationship", r: 1, if: "visit.payer!=Myself" },
    { k: "host_letter", l: "Letter from the person you live with in Canada (support, address, relationship)", r: 1, if: "visit.host_yn=Yes" },
    { k: "host_status", l: "Host's status in Canada (Canadian passport or citizenship card, PR card, or permit)", r: 1, if: "visit.host_yn=Yes" },
    { k: "pending_proof", l: "Proof of the application you are waiting on (acknowledgment of receipt or submission confirmation)", r: 1, if: "visit.reason=Waiting for a decision on another application (PR, work or study permit)" },
    { k: "medical", l: "Doctor's letter about the treatment or recovery, and proof of how it is paid", r: 1, if: "visit.reason=Medical treatment or recovery" },
    { k: "care", l: "Medical letter for the family member you are caring for", r: 1, if: "visit.reason=Caring for a family member" },
    { k: "event", l: "Event proof (wedding card, due date letter, convocation letter)", r: 1, if: "visit.reason=Attending an event (wedding, birth, convocation)" },
    { k: "ticket", l: "Return ticket or reservation", if: "visit.ticket!=Not yet" },
    { k: "insurance", l: "Health insurance policy", if: "visit.insurance=Yes" },
    { k: "ties_docs", l: "Proof of ties at home (job leave letter, property papers, business documents)" },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Visitor visa from inside Canada (IMM 5257) ---------- */
const TRV_IN = {
  key: "trv-in",
  name: "Visitor visa (TRV) from inside Canada",
  intro: "For workers, students and their families in Canada who need a new visitor visa to travel and come back. This form collects everything for the visitor visa application (IMM 5257 and the Family Information form) and the supporting documents. Answer every question truthfully and completely.",
  sections: [
    ...IN_HEAD([{ k: "entries", l: "Type of visa wanted", t: "s", r: 1, o: ["Multiple entry", "Single entry"] }]),
    { id: "trip", title: "Your travel plans", fields: [
      { k: "why", l: "Why do you need a new visitor visa?", t: "s", r: 1, o: ["Old visa expired, I want to travel and return", "Old visa was for one entry only", "I never had a visa (entered as a student or worker from a visa-exempt route)", "Passport renewed and visa was in the old one", "Other"] },
      { k: "why_other", l: "Explain", t: "t", r: 1, if: "trip.why=Other" },
      { k: "plan_yn", l: "Do you have a trip planned?", t: "yn", r: 1 },
      { k: "dest", l: "Where are you going and why?", t: "t", r: 1, if: "trip.plan_yn=Yes", full: 1 },
      { k: "leave", l: "Planned departure from Canada", t: "d", if: "trip.plan_yn=Yes" },
      { k: "back", l: "Planned return to Canada", t: "d", if: "trip.plan_yn=Yes" },
      { k: "doing", l: "What you are doing in Canada now (job title and employer, or program and school)", t: "t", r: 1, full: 1 },
      { k: "funds", l: "Money available (CAD)", t: "n", r: 1 },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, D_MONEY, [
    { k: "job_letter", l: "Letter from your employer confirming your job, salary and approved leave", r: 1, if: "status.current=Worker" },
    { k: "payslips", l: "Pay stubs for the last 3 months", r: 1, if: "status.current=Worker" },
    { k: "enrolment", l: "Enrolment letter from your school and latest transcript", r: 1, if: "status.current=Student" },
    { k: "itinerary", l: "Travel plan or flight reservation", if: "trip.plan_yn=Yes" },
    { k: "spouse_status", l: "Spouse or parent's permit and job or enrolment letter (if you are here as a family member)", if: "status.current=Visitor|Other" },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Study permit extension (IMM 5709) ---------- */
const SP_EXT = {
  key: "sp-ext",
  name: "Study permit extension (inside Canada)",
  intro: "This form collects everything needed to extend your study permit or change your school or program from inside Canada (IMM 5709 and the Family Information form) and the supporting documents. Apply at least 30 days before your permit expires. Answer every question truthfully and completely.",
  sections: [
    ...IN_HEAD(),
    { id: "study", title: "School and program", fields: [
      { k: "change", l: "What are you applying for?", t: "s", r: 1, o: ["More time in the same program", "New program at the same school", "New school", "Moving from high school to college or university"] },
      { k: "school", l: "School name", t: "t", r: 1 },
      { k: "dli", l: "DLI number", t: "t", r: 1, h: "Starts with O, e.g. O19395677498. It's on your letter of acceptance." },
      { k: "student_id", l: "Student ID number", t: "t", r: 1 },
      { k: "campus", l: "Campus city and province", t: "t", r: 1 },
      { k: "program", l: "Program name", t: "t", r: 1 },
      { k: "level", l: "Level of study", t: "s", r: 1, o: ["Secondary (high school)", "Certificate or diploma", "Bachelor's degree", "Post-graduate certificate or diploma", "Master's degree", "PhD", "Language school", "Other"] },
      { k: "field", l: "Field of study", t: "t", r: 1 },
      { k: "start", l: "Program start date", t: "d", r: 1 },
      { k: "end", l: "Expected completion date", t: "d", r: 1 },
      { k: "tuition", l: "Tuition for the first year (CAD)", t: "n", r: 1 },
      { k: "paid", l: "Tuition already paid (CAD)", t: "n" },
      { k: "pal", l: "Do you have a provincial or territorial attestation letter (PAL/TAL) for this application?", t: "s", r: 1, o: ["Yes", "Not needed – same school and same level of study", "Not needed – master's or PhD at a public school", "No", "Not sure"], h: "An extension at the same school and level, and (since January 1, 2026) a master's or PhD at a public school, don't need one. Changing school or level usually does. We will confirm for you." },
      { k: "quebec", l: "Is the school in Quebec?", t: "yn", r: 1 },
      { k: "caq", l: "CAQ number and expiry date", t: "t", r: 1, if: "study.quebec=Yes" },
      { k: "reason", l: "Why do you need more time, or why are you changing school or program?", t: "ta", r: 1, full: 1 },
      { k: "updated_ircc", l: "If you already changed school, did you update the school in your IRCC account?", t: "s", r: 1, if: "study.change=New school|Moving from high school to college or university", o: ["Yes", "No", "Not started at the new school yet"] },
    ]},
    { id: "history", title: "Your studies in Canada so far", fields: [
      { k: "fulltime", l: "Have you studied full time in every regular term?", t: "yn", r: 1 },
      { k: "gaps", l: "Explain any term you were part time, on leave, or not enrolled, with dates", t: "ta", r: 1, if: "history.fulltime=No", full: 1 },
      { k: "standing", l: "Are you in good academic standing?", t: "s", r: 1, o: ["Yes", "On academic probation", "Not sure"] },
      { k: "failed", l: "Have you failed or repeated any course?", t: "yn", r: 1 },
      { k: "work_off", l: "Have you worked off campus?", t: "yn", r: 1 },
      { k: "work_hours", l: "Employer(s) and average weekly hours during class terms", t: "ta", r: 1, if: "history.work_off=Yes", full: 1, h: "Off-campus work during class terms is limited (24 hours a week since late 2024). Tell us honestly; we will advise you." },
      { k: "coop", l: "Does your program include a required co-op, practicum or internship?", t: "yn", r: 1, h: "Since April 1, 2026, most post-secondary students don't need a separate co-op work permit for required placements." },
      { k: "leave", l: "Have you taken a break or authorized leave from studies?", t: "yn", r: 1 },
      { k: "leave_details", l: "Dates and reason, and did you work during it?", t: "ta", r: 1, if: "history.leave=Yes", full: 1 },
    ]},
    { id: "money", title: "How you will pay", fields: [
      { k: "funds", l: "Money available for tuition and living costs for the next year (CAD)", t: "n", r: 1, h: "Outside Quebec, IRCC asks for at least $23,448 for one person for a year (from September 1, 2026), plus tuition, and more for each family member. We will check the current amount." },
      { k: "source", l: "Where does this money come from?", t: "ta", r: 1, full: 1, h: "Savings from work, parents' income, a loan, a scholarship. Officers check both the amount and where it came from." },
      { k: "payer", l: "Who is paying?", t: "s", r: 1, o: ["Myself (savings and part-time job)", "My parents", "My spouse", "Education loan", "Scholarship", "Other"] },
      { k: "payer_details", l: "Name and relationship of the sponsor or lender", t: "t", r: 1, if: "money.payer!=Myself (savings and part-time job)" },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "loa", l: "Letter of acceptance for the new program or school", r: 1, if: "study.change!=More time in the same program" },
    { k: "pal", l: "Provincial or territorial attestation letter (PAL/TAL)", r: 1, if: "study.pal=Yes" },
    { k: "enrolment", l: "Current enrolment letter showing expected completion date", r: 1 },
    { k: "leave_letter", l: "School letter confirming the dates of any break or leave", if: "history.leave=Yes" },
    { k: "transcripts", l: "Transcripts for every term studied in Canada", r: 1 },
    { k: "language", l: "Language test result (IELTS, TEF, TCF, PTE, CELPIP, TOEFL or Duolingo)", r: 1, h: "Upload the full score report showing every band, not only the overall score. If you don't have a result, you can still submit the form without it." },
    { k: "tuition_receipt", l: "Tuition fee receipts", r: 1 },
    { k: "caq", l: "Quebec acceptance certificate (CAQ)", r: 1, if: "study.quebec=Yes" },
    { k: "gap_letter", l: "Letter from your school confirming any leave, part-time term or schedule change", if: "history.fulltime=No" },
    { k: "bank", l: "Bank statements for the last 4 months", r: 1 },
    { k: "sponsor", l: "Sponsor's financial documents and proof of relationship (or loan sanction letter)", r: 1, if: "money.payer!=Myself (savings and part-time job)" },
    { k: "pay_stubs", l: "Pay stubs or T4 from your off-campus job", if: "history.work_off=Yes" },
    { k: "explanation", l: "Your letter explaining the extension or the change", h: "We can write this from your answers." },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Work permit extension or new employer (IMM 5710) ---------- */
const JOB = (id, title) => ({ id, title, fields: [
  { k: "basis", l: "What is the new work permit based on?", t: "s", r: 1, o: ["LMIA", "LMIA applied for, decision pending", "LMIA-exempt job offer (employer portal offer number)", "Provincial nomination (employer-specific)", "Open work permit", "Not sure"] },
  { k: "lmia_file", l: "LMIA application file number and date the employer applied", t: "t", r: 1, if: `${id}.basis=LMIA applied for, decision pending`, full: 1, h: "If you are in Canada with a valid permit, IRCC can hold your work permit application while the LMIA is decided." },
  { k: "same_employer", l: "Is it the same employer as your current permit?", t: "yn", r: 1 },
  { k: "lmia_no", l: "LMIA number", t: "t", r: 1, if: `${id}.basis=LMIA`, h: "The 7 to 9 digit number on the positive LMIA letter." },
  { k: "offer_no", l: "Offer of employment number", t: "t", r: 1, if: `${id}.basis=LMIA-exempt job offer (employer portal offer number)`, h: "Starts with A followed by 7 digits. The employer gets it from the IRCC Employer Portal." },
  { k: "exempt_code", l: "Exemption code, if you know it (e.g. C10, C16, A75)", t: "t", if: `${id}.basis=LMIA-exempt job offer (employer portal offer number)|Provincial nomination (employer-specific)` },
  { k: "employer", l: "Employer's legal business name", t: "t", r: 1, if: `${id}.basis!=Open work permit` },
  { k: "emp_address", l: "Employer's address", t: "ta", r: 1, if: `${id}.basis!=Open work permit`, full: 1 },
  { k: "emp_contact", l: "Contact person, phone and email at the employer", t: "t", r: 1, if: `${id}.basis!=Open work permit`, full: 1 },
  { k: "work_address", l: "Work location, if different", t: "t", if: `${id}.basis!=Open work permit` },
  { k: "job_title", l: "Job title", t: "t", r: 1, if: `${id}.basis!=Open work permit` },
  { k: "noc", l: "NOC code", t: "t", if: `${id}.basis!=Open work permit`, h: "5 digits, e.g. 62020. It's on the LMIA or offer." },
  { k: "wage", l: "Wage (per hour, or per year)", t: "t", r: 1, if: `${id}.basis!=Open work permit` },
  { k: "hours", l: "Hours per week", t: "n", r: 1, if: `${id}.basis!=Open work permit` },
  { k: "start", l: "Start date (or date the new permit should start)", t: "d", r: 1 },
  { k: "duration", l: "Length of permit requested", t: "t", r: 1, h: "For example 2 years, or until the LMIA end date." },
  { k: "duties", l: "Main duties", t: "ta", if: `${id}.basis!=Open work permit`, full: 1 },
  { k: "province", l: "Province of work", t: "s", r: 1, o: ["Alberta", "British Columbia", "Manitoba", "New Brunswick", "Newfoundland and Labrador", "Nova Scotia", "Ontario", "Prince Edward Island", "Quebec", "Saskatchewan", "Northwest Territories", "Nunavut", "Yukon"] },
  { k: "caq", l: "CAQ number (Quebec jobs)", t: "t", if: `${id}.province=Quebec` },
  { k: "licence", l: "Does the job need a licence or certificate (e.g. Red Seal, nursing, driving class)?", t: "yn", r: 1 },
  { k: "licence_details", l: "Licence or certificate, number and expiry", t: "t", r: 1, if: `${id}.licence=Yes` },
]});
const WP_EXT = {
  key: "wp-ext",
  name: "Work permit extension or new employer (inside Canada)",
  intro: "This form collects everything needed to extend your work permit or change employers from inside Canada (IMM 5710 and the Family Information form) and the supporting documents. Apply before your current permit expires so you keep maintained status. Answer every question truthfully and completely.",
  sections: [
    ...IN_HEAD(),
    { id: "now", title: "Your current job", fields: [
      { k: "working", l: "Are you working now?", t: "yn", r: 1 },
      { k: "employer", l: "Current employer", t: "t", r: 1, if: "now.working=Yes" },
      { k: "title", l: "Job title", t: "t", r: 1, if: "now.working=Yes" },
      { k: "since", l: "Working there since", t: "d", r: 1, if: "now.working=Yes" },
      { k: "wage", l: "Current wage", t: "t", if: "now.working=Yes" },
      { k: "matches", l: "Has your work always matched the conditions on your permit (employer, job, location)?", t: "yn", r: 1, full: 1 },
      { k: "matches_details", l: "Explain what was different", t: "ta", r: 1, if: "now.matches=No", full: 1 },
      { k: "pr_yn", l: "Have you applied for permanent residence or a provincial nomination?", t: "yn", r: 1 },
      { k: "pr_details", l: "Program, application or file number, and stage", t: "t", r: 1, if: "now.pr_yn=Yes", full: 1 },
    ]},
    JOB("job", "The new work permit"),
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "lmia", l: "Positive LMIA letter and Annex A", r: 1, if: "job.basis=LMIA" },
    { k: "lmia_pending", l: "Proof the employer applied for the LMIA (Service Canada acknowledgment)", r: 1, if: "job.basis=LMIA applied for, decision pending" },
    { k: "offer", l: "Signed job offer or employment contract", r: 1, if: "job.basis!=Open work permit" },
    { k: "offer_confirm", l: "Employer Portal offer of employment confirmation (shows the A-number and fee paid)", r: 1, if: "job.basis=LMIA-exempt job offer (employer portal offer number)" },
    { k: "nomination", l: "Provincial nomination letter and work permit support letter", r: 1, if: "job.basis=Provincial nomination (employer-specific)" },
    { k: "caq", l: "Quebec acceptance certificate (CAQ)", r: 1, if: "job.province=Quebec" },
    { k: "resume", l: "Resume (CV)", r: 1 },
    ...eduSlot({ k: "education", r: 1 }),
    { k: "experience", l: "Experience letters for the kind of work in the new job", h: "On letterhead with job title, dates, hours, duties and salary." },
    { k: "licence", l: "Licence or certificate for the job", r: 1, if: "job.licence=Yes" },
    { k: "language", l: "English or French test results", if: "language.test_yn=Yes" },
    { k: "pay", l: "Recent pay stubs and T4s from your Canadian jobs", if: "now.working=Yes" },
    { k: "pr_proof", l: "PR or nomination acknowledgment letter", if: "now.pr_yn=Yes" },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Post-graduation work permit (IMM 5710) ---------- */
const PGWP = {
  key: "pgwp",
  name: "Post-graduation work permit (PGWP)",
  intro: "This form collects everything needed to apply for a post-graduation work permit (IMM 5710 and the Family Information form) and the supporting documents. Apply within 180 days of the date your school confirmed you completed your program. Answer every question truthfully and completely.",
  sections: [
    ...IN_HEAD(),
    { id: "program", title: "The program you completed", fields: [
      { k: "school", l: "School name", t: "t", r: 1 },
      { k: "dli", l: "DLI number", t: "t", r: 1 },
      { k: "campus", l: "Campus city and province", t: "t", r: 1 },
      { k: "program", l: "Program name", t: "t", r: 1 },
      { k: "credential", l: "Credential earned", t: "s", r: 1, o: ["Certificate", "Diploma", "Advanced diploma", "Post-graduate certificate or diploma", "Bachelor's degree", "Master's degree", "PhD", "Other"] },
      { k: "cip", l: "CIP code of the program, if you know it", t: "t", h: "Some college programs must be in an eligible field of study. Your school can give you the CIP code." },
      { k: "start", l: "Program start date", t: "d", r: 1 },
      { k: "end", l: "Date you finished classes", t: "d", r: 1 },
      { k: "length", l: "Program length (months)", t: "n", r: 1 },
      { k: "completion", l: "Date of the completion letter or final transcript (whichever came first)", t: "d", r: 1, h: "The 180-day deadline starts on this date." },
      { k: "fulltime", l: "Did you study full time in every regular term?", t: "yn", r: 1 },
      { k: "gaps", l: "Explain any part-time term, leave or break, with dates", t: "ta", r: 1, if: "program.fulltime=No", full: 1 },
      { k: "online", l: "Did you study any part of the program online from outside Canada?", t: "yn", r: 1 },
      { k: "online_details", l: "Which terms and dates", t: "t", r: 1, if: "program.online=Yes" },
      { k: "other_programs", l: "Did you complete any other program in Canada before this one?", t: "yn", r: 1 },
      { k: "other_details", l: "School, program, dates and credential", t: "ta", r: 1, if: "program.other_programs=Yes", full: 1 },
      { k: "sp_valid", l: "Was your study permit valid on the day you will apply (or are you on maintained status)?", t: "s", r: 1, o: ["Yes, valid", "Maintained status", "No, it expired"], full: 1 },
      { k: "pgwp_before", l: "Have you ever had a post-graduation work permit before?", t: "yn", r: 1, h: "A PGWP is given only once." },
      { k: "sp_first", l: "When did you first apply for the study permit for this program?", t: "s", r: 1, o: ["Before November 1, 2024", "On or after November 1, 2024"], h: "Non-degree programs (certificates, diplomas) started with a study permit applied for on or after November 1, 2024 must be in an eligible field of study." },
      { k: "licensed", l: "Was the program delivered by a private college under a licence from a public college (curriculum licensing)?", t: "s", r: 1, o: ["No", "Yes", "Not sure"], full: 1, h: "Programs like this are generally not eligible for a PGWP. Your school can confirm." },
      { k: "off_campus", l: "Did you work off campus during your studies?", t: "yn", r: 1 },
      { k: "over_hours", l: "Did you ever work off campus more than the allowed hours during a class term (24 hours a week since November 8, 2024; 20 before)?", t: "s", r: 1, if: "program.off_campus=Yes", o: ["No", "Yes", "Not sure"], full: 1, h: "Tell us honestly. Working over the limit can make you ineligible; we will review it with you." },
      { k: "where", l: "Where will you apply from?", t: "s", r: 1, o: ["Inside Canada", "Outside Canada"], h: "PGWP can't be applied for at the border (flagpoling) any more." },
      { k: "lang_test", l: "Have you taken an English or French test for this application?", t: "s", r: 1, o: ["Yes", "Booked", "No"], h: "IRCC requires a language test for most PGWP applications made since November 2024 (CLB 7 for degree programs, CLB 5 for college programs)." },
      { k: "lang_result", l: "Test, date and scores (listening, reading, writing, speaking)", t: "t", r: 1, if: "program.lang_test=Yes", full: 1, h: "The result must be less than 2 years old when you apply. CLB 7 for university degrees, CLB 5 for college programs, in all four skills." },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "completion", l: "Official completion letter from the school", r: 1 },
    { k: "transcript", l: "Final official transcript", r: 1 },
    ...EDU_ASK,
    { k: "lang_test", l: "English or French test result (IELTS, CELPIP, PTE Core, TEF, TCF)", r: 1, if: "program.lang_test=Yes" },
    { k: "online_letter", l: "School letter showing terms studied online", if: "program.online=Yes" },
    { k: "gap_letter", l: "School letter about any leave or part-time term", if: "program.fulltime=No" },
    { k: "other_programs", l: "Completion letters and transcripts for earlier programs in Canada", if: "program.other_programs=Yes" },
    { k: "work_records", l: "Pay stubs or T4s from off-campus jobs during your studies", if: "program.off_campus=Yes" },
    { k: "fos_proof", l: "School letter or page showing the program's CIP code", if: "program.sp_first=On or after November 1, 2024" },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Spousal open work permit inside Canada (IMM 5710) ---------- */
const SOWP_IN = {
  key: "sowp-in",
  name: "Spousal open work permit (inside Canada)",
  intro: "For the spouse or common-law partner of a worker or student in Canada. This form collects everything needed for the open work permit application (IMM 5710 and the Family Information form) and the supporting documents. Eligibility depends on your partner's job or program, so answer the partner questions carefully.",
  sections: [
    ...IN_HEAD(),
    { id: "partner", title: "Your spouse or partner in Canada", fields: [
      { k: "family_name", l: "Partner's family name", t: "t", r: 1 },
      { k: "given_names", l: "Partner's given names", t: "t", r: 1 },
      { k: "dob", l: "Partner's date of birth", t: "d", r: 1 },
      { k: "uci", l: "Partner's UCI number", t: "t" },
      { k: "status", l: "Partner's status in Canada", t: "s", r: 1, o: ["Worker", "Student", "Permanent residence applicant with a work permit", "Worker on a provincial or pilot PR pathway (not applied yet)", "Other"] },
      { k: "permit_no", l: "Partner's permit number", t: "t", r: 1 },
      { k: "permit_expiry", l: "Partner's permit expiry date", t: "d", r: 1 },
      { k: "employer", l: "Partner's employer", t: "t", r: 1, if: "partner.status=Worker|Permanent residence applicant with a work permit|Worker on a provincial or pilot PR pathway (not applied yet)" },
      { k: "job_title", l: "Partner's job title", t: "t", r: 1, if: "partner.status=Worker|Permanent residence applicant with a work permit|Worker on a provincial or pilot PR pathway (not applied yet)" },
      { k: "noc", l: "Partner's NOC code and TEER", t: "t", r: 1, if: "partner.status=Worker|Permanent residence applicant with a work permit|Worker on a provincial or pilot PR pathway (not applied yet)", h: "For most workers the job must be TEER 0 or 1, or a listed TEER 2 or 3 occupation, and their permit must be valid at least 16 months after IRCC receives your application." },
      { k: "wp_type", l: "Partner's work permit type", t: "s", r: 1, if: "partner.status=Worker|Permanent residence applicant with a work permit|Worker on a provincial or pilot PR pathway (not applied yet)", o: ["LMIA-based", "LMIA-exempt employer-specific", "Post-graduation work permit (PGWP)", "Spousal open work permit", "Other open work permit (BOWP, etc.)", "Not sure"], h: "A partner who holds a spousal open work permit can't be the basis for yours." },
      { k: "months_left", l: "Will the partner's permit still be valid at least 16 months after you apply?", t: "s", r: 1, if: "partner.status=Worker", o: ["Yes", "No", "Not sure"], h: "6 months is enough if the partner has applied for PR, or is on an eligible PR pathway." },
      { k: "sip", l: "Is the partner working for a BC employer under a provincial support (SIP) agreement?", t: "yn", if: "partner.status=Worker", h: "Since March 23, 2026, spouses of these workers can apply at any TEER level." },
      { k: "qc_health", l: "Was the partner recruited by Quebec as a health professional (NOC 31301, 32103 or 32120)?", t: "yn", if: "partner.status=Worker" },
      { k: "school", l: "Partner's school and program", t: "t", r: 1, if: "partner.status=Student", full: 1 },
      { k: "level", l: "Partner's level of study", t: "s", r: 1, if: "partner.status=Student", o: ["Master's (16 months or longer)", "Master's (under 16 months)", "PhD", "Professional degree (medicine, law, dentistry, nursing, pharmacy, engineering, education, etc.)", "College or bachelor's", "Other"], h: "Since January 21, 2025: PhD, master's of 16 months or longer, and certain professional programs only." },
      { k: "pr_pathway", l: "Which PR pathway, and is the partner's job in TEER 4 or 5?", t: "t", r: 1, if: "partner.status=Worker on a provincial or pilot PR pathway (not applied yet)", full: 1 },
      { k: "prog_end", l: "Partner's program end date", t: "d", r: 1, if: "partner.status=Student" },
      { k: "pr_app", l: "Partner's PR or nomination program and file number", t: "t", r: 1, if: "partner.status=Permanent residence applicant with a work permit" },
      { k: "in_canada", l: "Is your partner living in Canada now?", t: "yn", r: 1 },
    ]},
    { id: "relation", title: "Your relationship", fields: [
      { k: "met", l: "When and where did you first meet?", t: "t", r: 1, full: 1 },
      { k: "together_since", l: "Living together since", t: "d", r: 1 },
      { k: "same_address", l: "Do you live at the same address in Canada?", t: "yn", r: 1 },
      { k: "why_apart", l: "Explain why you live apart", t: "ta", r: 1, if: "relation.same_address=No", full: 1 },
      { k: "children", l: "Do you have children together?", t: "yn", r: 1 },
      { k: "kids_apply", l: "Are any children applying for a study or visitor permit with this application?", t: "yn", r: 1, if: "relation.children=Yes" },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "marriage_proof", l: "Marriage certificate, or IMM 5409 with proof of 12 months living together", r: 1 },
    { k: "partner_passport", l: "Partner's passport bio page", r: 1 },
    { k: "partner_permit", l: "Partner's work or study permit", r: 1 },
    { k: "partner_job", l: "Partner's employment letter (job title, NOC, wage, start date) and 3 recent pay stubs", r: 1, if: "partner.status=Worker|Permanent residence applicant with a work permit|Worker on a provincial or pilot PR pathway (not applied yet)" },
    { k: "partner_lmia", l: "Partner's LMIA or offer of employment confirmation", if: "partner.status=Worker|Permanent residence applicant with a work permit|Worker on a provincial or pilot PR pathway (not applied yet)" },
    { k: "partner_sip", l: "Provincial letter of support naming the SIP agreement", r: 1, if: "partner.sip=Yes" },
    { k: "partner_qc", l: "Partner's Quebec letter of selection", r: 1, if: "partner.qc_health=Yes" },
    { k: "partner_pathway", l: "Proof of the partner's PR pathway (program letter, employer endorsement)", r: 1, if: "partner.status=Worker on a provincial or pilot PR pathway (not applied yet)" },
    { k: "partner_school", l: "Partner's enrolment letter and transcript", r: 1, if: "partner.status=Student" },
    { k: "partner_pr", l: "Partner's PR or nomination acknowledgment letter", r: 1, if: "partner.status=Permanent residence applicant with a work permit" },
    { k: "together_proof", l: "Proof you live together (lease, joint bills or bank account, ID with the same address)", r: 1 },
    { k: "photos", l: "Photos of you together (wedding and everyday life)" },
    ...EDU_ASK,
  ], D_FAMILY.filter((d) => d.k === "divorce"), D_BACK, D_OTHER),
};

/* ---------- Bridging open work permit (IMM 5710) ---------- */
const BOWP = {
  key: "bowp",
  name: "Bridging open work permit (BOWP)",
  intro: "For workers in Canada who have applied for permanent residence and whose work permit is about to expire. This form collects everything for the bridging open work permit application (IMM 5710) and the supporting documents. Apply before your current work permit expires.",
  sections: [
    ...IN_HEAD(),
    { id: "pr", title: "Your permanent residence application", fields: [
      { k: "program", l: "PR program", t: "s", r: 1, o: ["Express Entry – Canadian Experience Class", "Express Entry – Federal Skilled Worker", "Express Entry – Federal Skilled Trades", "Provincial Nominee Program (PNP)", "Agri-Food Pilot", "Home care worker pathway", "Quebec skilled worker", "Other"] },
      { k: "program_other", l: "Describe", t: "t", r: 1, if: "pr.program=Other" },
      { k: "app_no", l: "PR application number", t: "t", r: 1 },
      { k: "submitted", l: "Date the PR application was submitted", t: "d", r: 1 },
      { k: "aor", l: "Date of the acknowledgment of receipt (AOR) letter", t: "d", r: 1, h: "For Express Entry and PNP, the PR application must have passed the completeness check." },
      { k: "province", l: "Province that nominated you", t: "t", r: 1, if: "pr.program=Provincial Nominee Program (PNP)" },
      { k: "nom_date", l: "Nomination date and certificate number", t: "t", r: 1, if: "pr.program=Provincial Nominee Program (PNP)" },
      { k: "nom_employer", l: "Is the nomination tied to an employer?", t: "yn", r: 1, if: "pr.program=Provincial Nominee Program (PNP)" },
      { k: "nom_expired", l: "Has the nomination certificate expired?", t: "s", r: 1, if: "pr.program=Provincial Nominee Program (PNP)", o: ["No", "Yes", "Not sure"], h: "A temporary measure (to December 31, 2026) lets officers confirm a pending PR application even if the nomination has expired." },
      { k: "nom_restrict", l: "Does the nomination limit you to an employer, job or region?", t: "t", if: "pr.program=Provincial Nominee Program (PNP)", full: 1 },
      { k: "employer", l: "Current employer and job title", t: "t", r: 1, full: 1 },
      { k: "living_prov", l: "Province you live and work in", t: "t", r: 1 },
      { k: "family_owp", l: "Will your spouse or partner apply for an open work permit with you?", t: "yn", r: 1 },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "aor", l: "PR acknowledgment of receipt (AOR) letter", r: 1 },
    { k: "pr_confirm", l: "PR application submission confirmation", r: 1 },
    { k: "nomination", l: "Provincial nomination certificate", r: 1, if: "pr.program=Provincial Nominee Program (PNP)" },
    { k: "nom_employer", l: "Employment letter from the nominating employer", r: 1, if: "pr.nom_employer=Yes" },
    { k: "csq", l: "Quebec selection certificate (CSQ)", r: 1, if: "pr.program=Quebec skilled worker" },
    { k: "pay", l: "Recent pay stubs", r: 1 },
    ...EDU_ASK,
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Open work permit for vulnerable workers (IMM 5710) ----------
   Questions are kept factual and optional where they can be; the client can explain in their own words. */
const VOWP = {
  key: "vowp",
  name: "Open work permit for vulnerable workers",
  intro: "For workers on an employer-specific work permit who are experiencing abuse, or are at risk of abuse, in their job. This form is private: only the person handling your file sees it. Share what you are comfortable sharing; we will help you with the rest. If you are in danger right now, call 911.",
  sections: [
    ...IN_HEAD(),
    { id: "safety", title: "Staying safe while we contact you", fields: [
      { k: "safe_phone", l: "Is it safe for us to call you at the number you gave?", t: "yn", r: 1 },
      { k: "safe_contact", l: "Safest way and time to reach you", t: "t", r: 1, full: 1 },
      { k: "safe_email", l: "Is the email address you gave private (your employer can't see it)?", t: "yn", r: 1 },
      { k: "housing", l: "Do you live in housing provided by the employer?", t: "yn", r: 1 },
    ]},
    { id: "job", title: "The employer named on your permit", fields: [
      { k: "permit_type", l: "Type of work permit you hold", t: "s", r: 1, o: ["Employer-specific, LMIA-based (including seasonal agricultural)", "Employer-specific, LMIA-exempt", "Open work permit", "Waiting on a renewal I applied for", "Not sure"], h: "This permit is for workers on an employer-specific permit (or waiting on its renewal). If yours is open, tell us anyway and we will advise." },
      { k: "employer", l: "Employer name", t: "t", r: 1 },
      { k: "address", l: "Work address", t: "ta", r: 1, full: 1 },
      { k: "title", l: "Your job title", t: "t", r: 1 },
      { k: "start", l: "Date you started", t: "d", r: 1 },
      { k: "still", l: "Are you still working there?", t: "yn", r: 1 },
      { k: "left", l: "Date you stopped working there", t: "d", r: 1, if: "job.still=No" },
    ]},
    { id: "situation", title: "What is happening", intro: "Tick what applies. You don't need proof to apply, but anything you have helps.", fields: [
      { k: "physical", l: "Physical abuse or threats of harm", t: "yn", r: 1 },
      { k: "sexual", l: "Sexual abuse or harassment", t: "yn", r: 1 },
      { k: "psych", l: "Psychological abuse (threats, intimidation, control, threats about your status)", t: "yn", r: 1, full: 1 },
      { k: "financial", l: "Financial abuse (unpaid wages, illegal fees or deductions, taking your money)", t: "yn", r: 1, full: 1 },
      { k: "reprisal", l: "Punishment for complaining about your job", t: "yn", r: 1 },
      { k: "documents", l: "Has the employer kept your passport or other documents?", t: "yn", r: 1 },
      { k: "story", l: "In your own words, what has happened and when", t: "ta", r: 1, full: 1 },
      { k: "reported", l: "Have you reported this to anyone (police, employment standards, a support organization, a doctor)?", t: "yn", r: 1, full: 1 },
      { k: "reported_details", l: "Who, and when", t: "ta", r: 1, if: "situation.reported=Yes", full: 1 },
      { k: "family_owp", l: "Are family members in Canada with you who also need a permit?", t: "yn", r: 1 },
      { k: "family_names", l: "Their names, relationship and current status", t: "ta", r: 1, if: "situation.family_owp=Yes", full: 1 },
      { k: "inspection", l: "If approved, would you be willing for IRCC to contact you about inspecting the employer?", t: "s", o: ["Yes", "No", "I want to talk about it first"], h: "Optional. Your answer doesn't affect the decision." },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "statement", l: "Your Letter of Explanation (IMM 0017) or written statement", h: "Optional. We can prepare the IMM 0017 from your answers for you to sign." },
    { k: "evidence", l: "Anything that supports what happened: messages, photos, pay records, bank deposits, medical notes", h: "Optional. Share only what is safe to upload." },
    { k: "support_letter", l: "Letter from a support organization, social worker, doctor or counsellor", if: "situation.reported=Yes" },
    { k: "reports", l: "Police report or employment standards complaint", if: "situation.reported=Yes" },
    { k: "pay", l: "Pay stubs, contract or job offer from the employer" },
    ...EDU_ASK,
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Restoration of status (IMM 5708 / 5709 / 5710) ---------- */
const RESTORE = {
  key: "restore",
  name: "Restoration of status",
  intro: "If your visitor, student or worker status expired in the last 90 days, you may be able to apply to restore it. This form collects everything needed for the restoration application and the supporting documents. Do not work or study while your status is expired. Answer every question truthfully and completely.",
  sections: [
    ...IN_HEAD(),
    { id: "lost", title: "How your status expired", fields: [
      { k: "had", l: "Status you had", t: "s", r: 1, o: ["Visitor", "Student", "Worker"] },
      { k: "expired_on", l: "Date your status expired (or the date of a refusal letter)", t: "d", r: 1, h: "Restoration must be applied for within 90 days of this date." },
      { k: "why", l: "Why did it expire?", t: "s", r: 1, o: ["Extension application was refused", "I didn't apply in time", "Application was returned as incomplete", "Other"] },
      { k: "refusal_date", l: "Date of the refusal or return letter", t: "d", r: 1, if: "lost.why=Extension application was refused|Application was returned as incomplete" },
      { k: "explain", l: "Explain what happened in your own words", t: "ta", r: 1, full: 1 },
      { k: "since", l: "Have you worked or studied since your status expired?", t: "yn", r: 1 },
      { k: "since_details", l: "Give details (where and dates)", t: "ta", r: 1, if: "lost.since=Yes", full: 1 },
      { k: "left_canada", l: "Have you left Canada since your status expired?", t: "yn", r: 1, full: 1, h: "You must stay in Canada until IRCC decides a restoration application." },
      { k: "trp", l: "Was your last status a temporary resident permit (TRP)?", t: "yn", r: 1, h: "TRP holders can't restore status; we will look at other options." },
      { k: "kept", l: "Before it expired, did you follow every condition on your permit (employer, school, no work)?", t: "yn", r: 1, full: 1 },
      { k: "kept_details", l: "Explain", t: "ta", r: 1, if: "lost.kept=No", full: 1 },
    ]},
    { id: "restore_to", title: "What you want to restore to", fields: [
      { k: "to", l: "Restore status as a", t: "s", r: 1, o: ["Visitor", "Student", "Worker"], h: "Since May 2026, a former worker or student can restore as a visitor even without a new job or school." },
      { k: "reason", l: "Why do you need to stay, and until when?", t: "ta", r: 1, full: 1 },
      { k: "until", l: "Stay requested until", t: "d", r: 1 },
      { k: "school", l: "School, DLI number and program", t: "t", r: 1, if: "restore_to.to=Student", full: 1 },
      { k: "prog_dates", l: "Program start and end dates", t: "t", r: 1, if: "restore_to.to=Student" },
      { k: "pal", l: "Do you have a PAL/TAL?", t: "s", r: 1, if: "restore_to.to=Student", o: ["Yes", "No", "Not sure"] },
      { k: "wp_basis", l: "Work permit based on", t: "s", r: 1, if: "restore_to.to=Worker", o: ["LMIA", "LMIA-exempt job offer", "Open work permit (spousal, PGWP, BOWP)", "Not sure"] },
      { k: "employer", l: "Employer, job title and LMIA or offer number", t: "t", r: 1, if: "restore_to.to=Worker&restore_to.wp_basis!=Open work permit (spousal, PGWP, BOWP)", full: 1 },
      { k: "funds", l: "Money available (CAD)", t: "n", r: 1 },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, D_MONEY, [
    { k: "refusal", l: "Refusal or return letter", r: 1, if: "lost.why=Extension application was refused|Application was returned as incomplete" },
    { k: "expired_doc", l: "The permit or visitor record that expired", r: 1 },
    { k: "explanation", l: "Your letter explaining why the status expired and why it should be restored", h: "We can write this from your answers." },
    { k: "loa", l: "Letter of acceptance or enrolment letter", r: 1, if: "restore_to.to=Student" },
    { k: "pal", l: "Provincial or territorial attestation letter (PAL/TAL)", r: 1, if: "restore_to.pal=Yes" },
    { k: "transcripts", l: "Transcripts and tuition receipts", if: "restore_to.to=Student" },
    { k: "lmia", l: "LMIA, offer of employment confirmation or job offer", r: 1, if: "restore_to.to=Worker&restore_to.wp_basis!=Open work permit (spousal, PGWP, BOWP)" },
    { k: "owp_basis", l: "Documents for the open work permit (spouse's permit and job letter, completion letter, or PR AOR)", r: 1, if: "restore_to.wp_basis=Open work permit (spousal, PGWP, BOWP)" },
    { k: "host", l: "Letter and status proof of the person you live with in Canada", if: "restore_to.to=Visitor" },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Work permit extension – regular, same basis (IMM 5710) ---------- */
const WP_RENEW = {
  key: "wp-renew",
  name: "Work permit extension (regular)",
  intro: "This form collects everything needed to extend your current work permit from inside Canada (IMM 5710 and the Family Information form) and the supporting documents. Use it when you are staying with the same employer, or extending an open work permit. Apply before your current permit expires so you keep maintained status and can keep working under the same conditions while IRCC decides. Answer every question truthfully and completely.",
  sections: [
    ...IN_HEAD(),
    { id: "now", title: "Your current job", fields: [
      { k: "permit_kind", l: "Type of work permit you hold now", t: "s", r: 1, o: ["Employer-specific (LMIA)", "Employer-specific (LMIA-exempt, e.g. C10, C16, A75)", "Employer-specific (provincial nominee support)", "Spousal open work permit", "Post-graduation work permit (PGWP)", "Bridging open work permit (BOWP)", "Other open work permit", "Not sure"] },
      { k: "working", l: "Are you working now?", t: "yn", r: 1 },
      { k: "employer", l: "Current employer (legal business name)", t: "t", r: 1, if: "now.working=Yes" },
      { k: "title", l: "Job title", t: "t", r: 1, if: "now.working=Yes" },
      { k: "noc", l: "NOC code, if you know it", t: "t", if: "now.working=Yes" },
      { k: "since", l: "Working there since", t: "d", r: 1, if: "now.working=Yes" },
      { k: "wage", l: "Current wage (per hour or per year)", t: "t", r: 1, if: "now.working=Yes" },
      { k: "hours", l: "Hours per week", t: "n", if: "now.working=Yes" },
      { k: "location", l: "City and province where you work", t: "t", r: 1, if: "now.working=Yes" },
      { k: "matches", l: "Has your work always matched the conditions on your permit (employer, job, location, wage)?", t: "yn", r: 1, full: 1 },
      { k: "matches_details", l: "Explain what was different", t: "ta", r: 1, if: "now.matches=No", full: 1 },
      { k: "gaps", l: "Have you had any period without work while on this permit?", t: "yn", r: 1 },
      { k: "gaps_details", l: "Dates and reason", t: "ta", r: 1, if: "now.gaps=Yes", full: 1 },
      { k: "pr_yn", l: "Have you applied for permanent residence or a provincial nomination?", t: "yn", r: 1 },
      { k: "pr_details", l: "Program, application or file number, and stage", t: "t", r: 1, if: "now.pr_yn=Yes", full: 1 },
    ]},
    { id: "ext", title: "The extension", fields: [
      { k: "basis", l: "What is the extension based on?", t: "s", r: 1, o: ["New LMIA from the same employer", "New LMIA-exempt offer from the same employer (employer portal offer number)", "Provincial nomination or work permit support letter", "Spouse or partner's permit or study (spousal open work permit)", "PR application in process (bridging)", "Other", "Not sure"] },
      { k: "basis_other", l: "Describe the basis", t: "t", r: 1, if: "ext.basis=Other", full: 1 },
      { k: "lmia_no", l: "LMIA number", t: "t", r: 1, if: "ext.basis=New LMIA from the same employer", h: "The 7 to 9 digit number on the positive LMIA letter." },
      { k: "lmia_end", l: "LMIA employment end date", t: "d", if: "ext.basis=New LMIA from the same employer" },
      { k: "offer_no", l: "Offer of employment number", t: "t", r: 1, if: "ext.basis=New LMIA-exempt offer from the same employer (employer portal offer number)", h: "Starts with A followed by 7 digits. The employer gets it from the IRCC Employer Portal." },
      { k: "exempt_code", l: "Exemption code, if you know it (e.g. C10, C16, A75)", t: "t", if: "ext.basis=New LMIA-exempt offer from the same employer (employer portal offer number)|Provincial nomination or work permit support letter" },
      { k: "pnp_file", l: "Province and nomination or file number", t: "t", r: 1, if: "ext.basis=Provincial nomination or work permit support letter", full: 1 },
      { k: "spouse_name", l: "Spouse or partner's full name", t: "t", r: 1, if: "ext.basis=Spouse or partner's permit or study (spousal open work permit)" },
      { k: "spouse_status", l: "Spouse or partner's permit type, number and expiry", t: "t", r: 1, if: "ext.basis=Spouse or partner's permit or study (spousal open work permit)", full: 1 },
      { k: "spouse_job", l: "Spouse or partner's job title, employer and NOC (or school and program)", t: "t", r: 1, if: "ext.basis=Spouse or partner's permit or study (spousal open work permit)", full: 1 },
      { k: "changes", l: "Will anything change in the job (title, duties, wage, hours, location)?", t: "yn", r: 1, if: "now.working=Yes", full: 1 },
      { k: "changes_details", l: "What will change", t: "ta", r: 1, if: "ext.changes=Yes", full: 1 },
      { k: "start", l: "Date the extended permit should start", t: "d", h: "Usually the day after your current permit expires." },
      { k: "duration", l: "Length of extension requested", t: "t", r: 1, h: "For example 2 years, or until the LMIA end date." },
      { k: "licence", l: "Does the job need a licence or certificate (e.g. Red Seal, nursing, driving class)?", t: "yn", r: 1 },
      { k: "licence_details", l: "Licence or certificate, number and expiry", t: "t", r: 1, if: "ext.licence=Yes" },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "lmia", l: "Positive LMIA letter and Annex A", r: 1, if: "ext.basis=New LMIA from the same employer" },
    { k: "offer_confirm", l: "Employer Portal offer of employment confirmation (shows the A-number and fee paid)", r: 1, if: "ext.basis=New LMIA-exempt offer from the same employer (employer portal offer number)" },
    { k: "offer", l: "Signed job offer or employment contract for the extension period", r: 1, if: "ext.basis=New LMIA from the same employer|New LMIA-exempt offer from the same employer (employer portal offer number)|Provincial nomination or work permit support letter" },
    { k: "nomination", l: "Provincial nomination letter and work permit support letter", r: 1, if: "ext.basis=Provincial nomination or work permit support letter" },
    { k: "spouse_docs", l: "Spouse or partner's permit, job letter and 3 recent pay stubs (or enrolment letter)", r: 1, if: "ext.basis=Spouse or partner's permit or study (spousal open work permit)" },
    { k: "pr_aor", l: "PR acknowledgment of receipt (AOR) or completeness check letter", r: 1, if: "ext.basis=PR application in process (bridging)" },
    { k: "emp_letter", l: "Current employment letter (job title, start date, wage, hours, duties)", r: 1, if: "now.working=Yes", h: "On company letterhead, signed, dated in the last 30 days." },
    { k: "pay", l: "Recent pay stubs (last 3 months) and T4s for every year on this permit", r: 1, if: "now.working=Yes" },
    { k: "resume", l: "Resume (CV)", r: 1 },
    ...EDU_ASK,
    { k: "licence", l: "Licence or certificate for the job", r: 1, if: "ext.licence=Yes" },
    { k: "language", l: "English or French test results", if: "language.test_yn=Yes" },
    { k: "pr_proof", l: "PR or nomination acknowledgment letter", if: "now.pr_yn=Yes" },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Restoration of worker status with a new work permit (IMM 5710) ---------- */
const RESTORE_WP = {
  key: "restore-wp",
  name: "Restoration of worker status with work permit",
  intro: "If your work permit expired in the last 90 days (or your extension was refused), you may be able to restore your status as a worker and get a new work permit in the same application (IMM 5710 and the Family Information form). This form collects everything needed and the supporting documents. Do not work while your status is expired, even for the same employer, until IRCC restores your status and issues the new permit. Answer every question truthfully and completely.",
  sections: [
    ...IN_HEAD(),
    { id: "lost", title: "How your worker status expired", fields: [
      { k: "last_permit", l: "Type of the work permit that expired", t: "s", r: 1, o: ["Employer-specific (LMIA)", "Employer-specific (LMIA-exempt, e.g. C10, C16, A75)", "Employer-specific (provincial nominee support)", "Spousal open work permit", "Post-graduation work permit (PGWP)", "Bridging open work permit (BOWP)", "Other open work permit", "Not sure"] },
      { k: "last_no", l: "Number of the permit that expired", t: "t", r: 1, h: "Top right of the permit, e.g. U123456789." },
      { k: "last_employer", l: "Employer named on that permit (if any)", t: "t" },
      { k: "expired_on", l: "Date your work permit expired (or the date of the refusal letter)", t: "d", r: 1, h: "Restoration must be applied for within 90 days of this date." },
      { k: "why", l: "Why did it expire?", t: "s", r: 1, o: ["Extension application was refused", "Application was returned as incomplete", "I didn't apply in time", "LMIA or job offer wasn't ready in time", "Other"] },
      { k: "refused_app", l: "Application number and the reason given in the refusal or return letter", t: "ta", r: 1, if: "lost.why=Extension application was refused|Application was returned as incomplete", full: 1 },
      { k: "refusal_date", l: "Date of the refusal or return letter", t: "d", r: 1, if: "lost.why=Extension application was refused|Application was returned as incomplete" },
      { k: "explain", l: "Explain what happened in your own words", t: "ta", r: 1, full: 1, h: "Dates, what you applied for, and why it didn't go through. We use this for the explanation letter." },
      { k: "stopped_on", l: "Last day you worked", t: "d", r: 1 },
      { k: "worked_after", l: "Have you worked at all since your status expired (or since the refusal)?", t: "yn", r: 1, full: 1 },
      { k: "worked_details", l: "Where, dates and hours", t: "ta", r: 1, if: "lost.worked_after=Yes", full: 1 },
      { k: "kept", l: "While your permit was valid, did your work always match its conditions (employer, job, location)?", t: "yn", r: 1, full: 1 },
      { k: "kept_details", l: "Explain what was different", t: "ta", r: 1, if: "lost.kept=No", full: 1 },
      { k: "left_canada", l: "Have you left Canada since your status expired?", t: "yn", r: 1, full: 1, h: "You must stay in Canada until IRCC decides a restoration application." },
      { k: "earlier_restore", l: "Have you applied for restoration of status before?", t: "yn", r: 1 },
      { k: "earlier_details", l: "When, and what was the result?", t: "t", r: 1, if: "lost.earlier_restore=Yes", full: 1 },
    ]},
    JOB("job", "The new work permit"),
    { id: "support", title: "Supporting yourself while you wait", intro: "You cannot work until your status is restored, so IRCC wants to see how you will pay your living costs.", fields: [
      { k: "funds", l: "Money available to you now (CAD)", t: "n", r: 1 },
      { k: "monthly", l: "Your monthly living costs (rent, food, bills) in CAD", t: "n", r: 1 },
      { k: "helper_yn", l: "Is someone else supporting you (spouse, relative, friend)?", t: "yn", r: 1 },
      { k: "helper", l: "Their name, relationship, status in Canada and how they help", t: "ta", r: 1, if: "support.helper_yn=Yes", full: 1 },
    ]},
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "expired_doc", l: "The work permit that expired", r: 1 },
    { k: "refusal", l: "Refusal or return letter", r: 1, if: "lost.why=Extension application was refused|Application was returned as incomplete" },
    { k: "refused_app", l: "Copy of the refused or returned application (forms and submission confirmation)", if: "lost.why=Extension application was refused|Application was returned as incomplete" },
    { k: "explanation", l: "Your letter explaining why your status expired and why it should be restored", h: "We can write this from your answers." },
    { k: "lmia", l: "Positive LMIA letter and Annex A", r: 1, if: "job.basis=LMIA" },
    { k: "lmia_pending", l: "Proof the employer applied for the LMIA (Service Canada acknowledgment)", r: 1, if: "job.basis=LMIA applied for, decision pending" },
    { k: "offer_confirm", l: "Employer Portal offer of employment confirmation (shows the A-number and fee paid)", r: 1, if: "job.basis=LMIA-exempt job offer (employer portal offer number)" },
    { k: "nomination", l: "Provincial nomination letter and work permit support letter", r: 1, if: "job.basis=Provincial nomination (employer-specific)" },
    { k: "offer", l: "Signed job offer or employment contract", r: 1, if: "job.basis!=Open work permit" },
    { k: "owp_basis", l: "Documents for the open work permit (spouse's permit and job letter, PR AOR, or graduation letter)", r: 1, if: "job.basis=Open work permit" },
    { k: "caq", l: "Quebec acceptance certificate (CAQ)", r: 1, if: "job.province=Quebec" },
    { k: "resume", l: "Resume (CV)", r: 1 },
    ...EDU_ASK,
    { k: "experience", l: "Experience letters for the kind of work in the new job", if: "job.basis!=Open work permit", h: "On letterhead with job title, dates, hours, duties and salary." },
    { k: "licence", l: "Licence or certificate for the job", r: 1, if: "job.licence=Yes" },
    { k: "pay", l: "Pay stubs and T4s from your Canadian jobs (shows you worked within your permit)", r: 1 },
    { k: "roe", l: "Record of Employment (ROE) or a letter from your last employer confirming your last day of work" },
    { k: "language", l: "English or French test results", if: "language.test_yn=Yes" },
  ], D_MONEY, [
    { k: "helper", l: "Supporter's letter, status proof and bank statement", r: 1, if: "support.helper_yn=Yes" },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Temporary resident permit (TRP): shared module for inside and outside Canada ----------
   A TRP is discretionary. The officer weighs the NEED for the person to be in Canada against the RISK to Canadians,
   so the form collects (1) every ground of inadmissibility in full, (2) each offence with its complete sentence,
   (3) evidence of rehabilitation, (4) a specific, time-bound need, and (5) references and ties that lower the risk.
   Inside Canada it also covers the TRPs for victims of family violence and of human trafficking (IMM 5708 + request
   letter). Outside Canada it goes with IMM 5257 and Schedule 1, or is requested at a port of entry. */
const G_CRIM = "Criminal record (including impaired driving)";
const G_MED = "Medical reasons";
const G_IMM_OUT = "Previous overstay or work without permission";
const G_IMM_IN = "Out of status more than 90 days (can't restore)";
const G_MIS = "Misrepresentation finding";
const G_REM = "Previous removal or deportation";
const G_FV = "Victim of family violence (my status depended on an abusive spouse or partner)";
const G_TIP = "Victim of human trafficking";
const C_CRIM = `inadm.ground=${G_CRIM};inadm.x_crim=true`;
const C_MED = `inadm.ground=${G_MED};inadm.x_med=true`;
const C_IMM = `inadm.ground=${G_IMM_OUT}|${G_IMM_IN};inadm.x_imm=true`;
const C_MIS = `inadm.ground=${G_MIS};inadm.x_mis=true`;
const C_REM = `inadm.ground=${G_REM};inadm.x_rem=true`;
const C_HIST = [C_IMM, C_MIS, C_REM].join(";");
const C_SAFE = `inadm.ground=${G_FV}|${G_TIP}`;
const C_TOLD = "inadm.learned=Refused a visa or permit|Refused entry at the Canadian border|Told by an IRCC or CBSA officer";

const TRP_INADM = (inside) => { const also = "inadm.also_yn=Yes"; return { id: "inadm", title: "Why you need a TRP",
  intro: "Tell us everything, even things that happened long ago, were dismissed or were cleared. IRCC and CBSA share records with many countries, and leaving something out can be treated as misrepresentation, which brings a 5-year ban.", fields: [
  { k: "ground", l: inside ? "Main reason you can't stay or extend the usual way" : "Main reason you are inadmissible to Canada", t: "s", r: 1, full: 1,
    o: inside ? [G_CRIM, G_MED, G_IMM_IN, G_MIS, G_REM, G_FV, G_TIP, "Other"] : [G_CRIM, G_MED, G_IMM_OUT, G_MIS, G_REM, "Other"] },
  { k: "ground_other", l: "Describe", t: "t", r: 1, if: "inadm.ground=Other", full: 1 },
  { k: "also_yn", l: "Does any other reason also apply?", t: "yn", r: 1, h: "For example, a criminal record and an earlier overstay.", if: `inadm.ground!=${G_FV}|${G_TIP}` },
  { k: "x_crim", l: "Criminal record or charges (any country)", t: "cb", if: also },
  { k: "x_med", l: "Medical condition", t: "cb", if: also },
  { k: "x_imm", l: inside ? "Overstay, or work or study without permission" : "Previous overstay or work without permission", t: "cb", if: also },
  { k: "x_mis", l: "Misrepresentation finding", t: "cb", if: also },
  { k: "x_rem", l: "Removal order or deportation", t: "cb", if: also },
  { k: "x_other", l: "Something else (explain in the box below)", t: "cb", if: also },
  { k: "details", l: "In your own words: what happened, when and where", t: "ta", r: 1, full: 1, if: `inadm.ground!=${G_FV}|${G_TIP}` },
  { k: "learned", l: "How did you find out you may be inadmissible?", t: "s", r: 1, full: 1, if: `inadm.ground!=${G_FV}|${G_TIP}`,
    o: ["Refused a visa or permit", "Refused entry at the Canadian border", "Told by an IRCC or CBSA officer", "Advised by a lawyer or consultant", "I haven't applied yet – I think I may be"] },
  { k: "learned_date", l: "Date of that refusal or decision", t: "d", r: 1, if: C_TOLD },
  { k: "since_entry", l: inside ? "Have you left Canada and come back since this issue began?" : "Have you entered Canada since this issue began (offence, refusal or removal)?", t: "yn", r: 1, full: 1, if: `inadm.ground!=${G_FV}|${G_TIP}` },
  { k: "since_entry_details", l: "Dates, and did you tell the border officer about the issue?", t: "ta", r: 1, if: "inadm.since_entry=Yes", full: 1 },
  { k: "crim_h", l: "Criminal record summary", t: "h", if: C_CRIM },
  { k: "offence_date", l: "Date of the most recent offence", t: "d", r: 1, if: C_CRIM },
  { k: "sentence_done", l: "Date the last part of any sentence ended (jail, probation, fines paid, licence suspension)", t: "d", r: 1, if: C_CRIM, full: 1, h: "Criminal rehabilitation is possible 5 years after this date. A TRP is often the only option before then." },
  { k: "rehab", l: "Have you applied for criminal rehabilitation?", t: "s", if: C_CRIM, o: ["Yes", "No", "Not yet eligible (under 5 years since sentence ended)"] },
  { k: "rehab_details", l: "Date applied, application number and result", t: "t", r: 1, if: "inadm.rehab=Yes" },
  ...(inside ? [{ k: "out_since", l: "Date your status ended", t: "d", r: 1, if: C_IMM }] : []),
  { k: "removal_date", l: "Date of the removal order or deportation, and the country", t: "t", r: 1, if: C_REM },
  { k: "arc", l: "Have you applied for an Authorization to Return to Canada (ARC)?", t: "yn", if: C_REM, h: "Needed after a deportation order, or an exclusion order in its first year (2 years for misrepresentation)." },
  { k: "prev_h", l: "Earlier requests", t: "h" },
  { k: "prev_trp", l: "Have you had a TRP before?", t: "yn", r: 1 },
  { k: "prev_trp_details", l: "Dates, permit numbers and the reason for each", t: "t", r: 1, if: "inadm.prev_trp=Yes", full: 1 },
  { k: "prev_trp_ok", l: "Did you follow every condition of that TRP and leave (or extend) on time?", t: "yn", r: 1, if: "inadm.prev_trp=Yes" },
  { k: "trp_refused", l: "Has a TRP, criminal rehabilitation or ARC request ever been refused?", t: "yn", r: 1, full: 1 },
  { k: "trp_refused_details", l: "What was refused, when, and the reason given", t: "ta", r: 1, if: "inadm.trp_refused=Yes", full: 1 },
  { k: "pr_app", l: "Is there a PR, H&C, sponsorship or other application in process for you?", t: "yn", r: 1, full: 1 },
  { k: "pr_app_details", l: "Type, file number and stage", t: "t", r: 1, if: "inadm.pr_app=Yes", full: 1 },
]}; };

const TRP_OFFENCES = { id: "offences", title: "Every arrest, charge and conviction", if: C_CRIM,
  intro: "One entry for each charge, in any country, newest first. Include charges that were dismissed, withdrawn, pardoned, expunged or sealed, and youth matters. Copy the wording from your court papers where you can.",
  rep: { min: 1, max: 12, add: "Add another charge" }, fields: [
  { k: "country", l: "Country", t: "c", r: 1 },
  { k: "region", l: "State, province or region", t: "t" },
  { k: "city", l: "City or town", t: "t" },
  { k: "date", l: "Date of the offence", t: "d", r: 1 },
  { k: "charge", l: "Charge, exactly as written on the court record", t: "t", r: 1, full: 1, h: "Example: Driving under the influence, California Vehicle Code 23152(a)." },
  { k: "impaired", l: "Did it involve alcohol, drugs or driving?", t: "yn", r: 1 },
  { k: "bac", l: "Blood alcohol reading, if known", t: "t", if: "@impaired=Yes" },
  { k: "harm", l: "Was anyone hurt, or was property damaged?", t: "yn", r: 1 },
  { k: "harm_details", l: "Describe", t: "ta", r: 1, if: "@harm=Yes", full: 1 },
  { k: "outcome", l: "Outcome", t: "s", r: 1, full: 1, o: ["Convicted (found guilty or pleaded guilty)", "Discharge, deferred judgment or diversion", "Charge withdrawn, dismissed or stayed", "Acquitted (found not guilty)", "Still pending", "Youth (juvenile) matter", "Don't know"] },
  { k: "outcome_date", l: "Date of conviction or final court decision", t: "d", r: 1, if: "@outcome!=Still pending|Don't know" },
  { k: "court", l: "Court name and case or docket number", t: "t" },
  { k: "jail", l: "Jail or custody (length and dates)", t: "t" },
  { k: "fine", l: "Fine amount and date fully paid", t: "t" },
  { k: "probation", l: "Probation (from and to dates)", t: "t" },
  { k: "licence", l: "Driving licence suspension (from and to dates)", t: "t", if: "@impaired=Yes" },
  { k: "other_orders", l: "Other orders (community service, DUI classes, ignition interlock, restitution)", t: "t", full: 1 },
  { k: "done", l: "Date every part of this sentence was completed", t: "d", r: 1, if: "@outcome=Convicted (found guilty or pleaded guilty)|Discharge, deferred judgment or diversion" },
  { k: "cleared", l: "Has this record been cleared?", t: "s", r: 1, o: ["No", "Pardon or record suspension", "Expunged, set aside or dismissed after sentence", "Sealed", "Don't know"] },
  { k: "story", l: "What happened, in your own words", t: "ta", r: 1, full: 1 },
]};

const TRP_REHAB = { id: "rehab_ev", title: "What has changed since", if: C_CRIM,
  intro: "The officer must be satisfied you are unlikely to offend again. Specific, provable changes carry the most weight.", fields: [
  { k: "view", l: "How do you see the offence today, and what have you learned from it?", t: "ta", r: 1, full: 1 },
  { k: "changes", l: "What have you changed in your life since then?", t: "ta", r: 1, full: 1, h: "Stable work, family responsibilities, sobriety, counselling, who you spend time with, community involvement." },
  { k: "programs_yn", l: "Have you completed any course, treatment or counselling (alcohol education, addiction treatment, anger management)?", t: "yn", r: 1, full: 1 },
  { k: "programs", l: "Program names, providers and completion dates", t: "ta", r: 1, if: "rehab_ev.programs_yn=Yes", full: 1 },
  { k: "substance", l: "If alcohol or drugs were involved, how do you manage that now?", t: "ta", full: 1 },
  { k: "since_yn", l: "Any arrest, charge, ticket or police contact since your last offence?", t: "yn", r: 1, full: 1 },
  { k: "since_details", l: "Give details", t: "ta", r: 1, if: "rehab_ev.since_yn=Yes", full: 1 },
  { k: "licence_now", l: "Is your driving licence valid today?", t: "s", o: ["Yes", "No – still suspended", "I don't drive", "Never had one"] },
  { k: "community", l: "Volunteer, religious or community involvement", t: "ta", full: 1 },
]};

const TRP_MED = { id: "med", title: "Medical condition", if: C_MED,
  intro: "Usually this means a condition found in an immigration medical exam that could endanger public health or need costly care in Canada.", fields: [
  { k: "condition", l: "Condition or diagnosis", t: "t", r: 1, full: 1 },
  { k: "since", l: "Diagnosed on", t: "d" },
  { k: "doctor", l: "Treating doctor or clinic (name, city, phone)", t: "t", full: 1 },
  { k: "treatment", l: "Current treatment and medicines", t: "ta", r: 1, full: 1 },
  { k: "state", l: "How is the condition now?", t: "s", r: 1, o: ["Stable or controlled", "Improving", "Getting worse", "Not sure"] },
  { k: "hospital_yn", l: "Any hospital stays in the past 5 years?", t: "yn", r: 1 },
  { k: "hospital", l: "Dates and reasons", t: "ta", r: 1, if: "med.hospital_yn=Yes", full: 1 },
  { k: "contagious", l: "Has a doctor said it can spread to other people?", t: "s", r: 1, o: ["No", "Yes", "It did, but treatment is complete", "Not sure"] },
  { k: "ime", l: "Was it found in a medical exam for Canadian immigration?", t: "yn", r: 1 },
  { k: "ime_date", l: "Date of that exam and the panel physician", t: "t", if: "med.ime=Yes" },
  { k: "care_canada", l: "Will you need medical care or treatment while in Canada?", t: "yn", r: 1, full: 1 },
  { k: "care_details", l: "What care, where, and the expected cost", t: "ta", r: 1, if: "med.care_canada=Yes", full: 1 },
  { k: "pay", l: "Who will pay for any medical care in Canada?", t: "s", r: 1, o: ["Private medical or travel insurance", "Me or my family", "My employer", "No care needed during the stay", "Other"] },
  { k: "insurance", l: "Insurer, policy number and coverage amount", t: "t", if: "med.pay=Private medical or travel insurance", full: 1 },
]};

const TRP_IMMHIST = { id: "immhist", title: "Immigration history in detail", if: C_HIST, fields: [
  { k: "ov_h", l: "Overstay, or work or study without permission", t: "h", if: C_IMM },
  { k: "ov_country", l: "Country", t: "c", r: 1, if: C_IMM },
  { k: "ov_from", l: "Date status ended (or unauthorized work or study began)", t: "d", r: 1, if: C_IMM },
  { k: "ov_to", l: "Date it ended (left, or got status again)", t: "d", if: C_IMM, h: "Leave blank if it is still going on." },
  { k: "ov_why", l: "Why did it happen?", t: "ta", r: 1, if: C_IMM, full: 1 },
  { k: "ov_work", l: "Did you work or study without permission?", t: "yn", r: 1, if: C_IMM },
  { k: "ov_work_details", l: "Employer or school, dates and job", t: "ta", r: 1, if: "immhist.ov_work=Yes", full: 1 },
  { k: "ov_restore", l: "Did you apply for restoration or any other status? What happened?", t: "t", if: C_IMM, full: 1 },
  { k: "mis_h", l: "Misrepresentation", t: "h", if: C_MIS },
  { k: "mis_date", l: "Date of the misrepresentation decision (date on the letter)", t: "d", r: 1, if: C_MIS, h: "The 5-year ban runs from this date." },
  { k: "mis_app", l: "Application it was found on (type and number)", t: "t", r: 1, if: C_MIS },
  { k: "mis_what", l: "What did IRCC say was false or missing, and what is the truth?", t: "ta", r: 1, if: C_MIS, full: 1 },
  { k: "mis_by", l: "Was the false information or document supplied by someone else (agent, employer, school)?", t: "yn", r: 1, if: C_MIS, full: 1 },
  { k: "mis_by_details", l: "Who, and what you knew at the time", t: "ta", r: 1, if: "immhist.mis_by=Yes", full: 1 },
  { k: "mis_challenge", l: "Was the decision challenged (reconsideration or Federal Court)? Result?", t: "t", if: C_MIS, full: 1 },
  { k: "rem_h", l: "Removal order", t: "h", if: C_REM },
  { k: "rem_type", l: "Type of removal order", t: "s", r: 1, if: C_REM, o: ["Departure order", "Exclusion order", "Deportation order", "Don't know"] },
  { k: "rem_reason", l: "Reason on the removal order", t: "t", r: 1, if: C_REM, full: 1 },
  { k: "rem_left", l: "Date you actually left Canada", t: "d", r: 1, if: C_REM },
  { k: "rem_cbsa", l: "Did you confirm your departure with CBSA (Certificate of Departure)?", t: "s", r: 1, if: C_REM, o: ["Yes", "No", "Don't know"] },
  { k: "rem_paid", l: "Did the Canadian government pay for your removal?", t: "s", r: 1, if: C_REM, o: ["Yes", "No", "Don't know"], h: "If yes, that cost usually has to be repaid before you can return." },
]};

const TRP_SAFETY = { id: "safety", title: "Your safety", if: C_SAFE,
  intro: "You don't have to write the details here. We can talk by phone at a time that is safe for you. If you are in danger now, call 911.", fields: [
  { k: "safe_now", l: "Are you living somewhere safe now?", t: "yn", r: 1 },
  { k: "contact", l: "Safest way and time to contact you", t: "t", r: 1, full: 1, h: "Tell us if we must not leave voice messages or write to a certain email." },
  { k: "fv_status", l: "Status in Canada of the person who harmed you", t: "s", r: 1, if: `inadm.ground=${G_FV}`, o: ["Canadian citizen", "Permanent resident", "Temporary resident (worker or student)", "Don't know"] },
  { k: "fv_basis", l: "Was your status in Canada based on your relationship with them?", t: "s", r: 1, if: `inadm.ground=${G_FV}`, full: 1, o: ["Yes – spousal open work permit", "Yes – visitor or other permit as their spouse or partner", "Yes – I was being sponsored by them", "No", "Not sure"] },
  { k: "fv_left", l: "Date you left the relationship (if you have)", t: "d", if: `inadm.ground=${G_FV}` },
  { k: "summary", l: "Anything you want us to know now (optional)", t: "ta", full: 1 },
  { k: "help_yn", l: "Are you getting help from police, a shelter, a doctor, a counsellor or a support agency?", t: "yn", r: 1, full: 1 },
  { k: "help_who", l: "Who helps you, and may we contact them?", t: "t", r: 1, if: "safety.help_yn=Yes", full: 1 },
  { k: "children", l: "Are any of your children with you in Canada?", t: "yn", r: 1 },
  { k: "children_details", l: "Their names, ages and status", t: "ta", r: 1, if: "safety.children=Yes", full: 1 },
]};

const TRP_REFS = { id: "refs", title: "Character references and supporters",
  intro: "People who will write a support letter: employers, community or religious leaders, family and friends. The strongest letters are signed and dated, on letterhead where possible, say how long the writer has known you, and show they know about the issue.",
  rep: { min: 0, max: 8, add: "Add a reference" }, fields: [
  { k: "name", l: "Full name", t: "t", r: 1 },
  { k: "relation", l: "Relationship to you", t: "t", r: 1 },
  { k: "occupation", l: "Their occupation and employer", t: "t" },
  { k: "years", l: "Years they have known you", t: "n" },
  { k: "phone", l: "Phone", t: "p" },
  { k: "email", l: "Email", t: "e" },
  { k: "where", l: "Where they live", t: "s", o: ["In Canada – citizen or PR", "In Canada – temporary resident", "Outside Canada"] },
  { k: "aware", l: "Do they know about the issue?", t: "yn", r: 1 },
]};

const TRP_NEED_IN = { id: "need", title: "Why you need to stay in Canada",
  intro: "The officer weighs your need to stay against any risk. Be specific: names, dates, what depends on you being here.", fields: [
  { k: "purpose", l: "Main reason you need to stay", t: "s", r: 1, full: 1, o: ["Family in Canada (spouse, children, parents)", "Waiting for a PR, H&C or sponsorship decision", "Medical treatment", "Work", "Study", "Safety or protection", "Other"] },
  { k: "purpose_other", l: "Describe", t: "t", r: 1, if: "need.purpose=Other", full: 1 },
  { k: "reasons", l: "Why should you be allowed to stay? Give specifics", t: "ta", r: 1, full: 1 },
  { k: "hardship", l: "What would happen to you and your family if you had to leave Canada now?", t: "ta", r: 1, full: 1 },
  { k: "establish", l: "Your life in Canada: how long here, work, home, community", t: "ta", r: 1, full: 1 },
  { k: "until", l: "Stay requested until", t: "d", r: 1 },
  { k: "until_why", l: "Why that length of time?", t: "t", full: 1 },
  { k: "permit_need", l: "Will you also need a work or study permit?", t: "s", r: 1, o: ["Work permit", "Study permit", "Both", "Neither"], h: "These are applied for separately, usually together with the TRP request." },
  { k: "funds", l: "Money available to support yourself (CAD)", t: "n", r: 1 },
  { k: "income", l: "Monthly household income in Canada (CAD)", t: "n" },
]};

const TRP_FAMILY_CA = { id: "canada_family", title: "Family in Canada",
  intro: "Your spouse or partner, children, parents, brothers and sisters living in Canada. Children's interests carry real weight, so include each child.",
  rep: { min: 0, max: 12, add: "Add a family member" }, fields: [
  { k: "name", l: "Full name", t: "t", r: 1 },
  { k: "relation", l: "Relationship to you", t: "s", r: 1, o: ["Spouse or partner", "Son", "Daughter", "Mother", "Father", "Brother", "Sister", "Other relative"] },
  { k: "dob", l: "Date of birth", t: "d" },
  { k: "status", l: "Their status in Canada", t: "s", r: 1, o: ["Canadian citizen", "Permanent resident", "Work permit", "Study permit", "Visitor", "No status", "Don't know"] },
  { k: "city", l: "City", t: "t" },
  { k: "lives_with", l: "Do you live with them?", t: "yn", r: 1 },
  { k: "depends", l: "Do they depend on you (money, care, schooling)?", t: "yn", r: 1 },
  { k: "depends_details", l: "How", t: "t", r: 1, if: "@depends=Yes", full: 1 },
]};

const D_TRP = (inside) => [
  { k: "explanation", l: "Your personal statement: what happened, what has changed, and why you need to be in Canada", h: "We draft it from your answers for you to check and sign." },
  { k: "court_docs", l: "Court records for every charge: charge document, final judgment and sentence", r: 1, if: C_CRIM, h: "Ask the court clerk for a certified copy of the full file. Include dismissed and cleared charges." },
  { k: "sentence_proof", l: "Proof every part of each sentence was completed: fine receipts, probation completion, release papers", r: 1, if: C_CRIM },
  { k: inside ? "police_certs" : "police", l: "Police certificates from every country you lived in for 6 months or more since age 18", r: 1, if: C_CRIM, h: "Upload any you already have. We will tell you which ones IRCC needs." },
  { k: "fbi", l: "FBI Identity History Summary, and state record checks for each US state where you were charged", if: C_CRIM },
  { k: "driving", l: "Driving record (driver's abstract) and proof your licence was reinstated", if: C_CRIM, h: "For impaired driving or other driving offences." },
  { k: "pardon", l: "Pardon, record suspension, expungement or sealing order", if: C_CRIM },
  { k: "rehab_file", l: "Earlier criminal rehabilitation application or decision", r: 1, if: "inadm.rehab=Yes" },
  { k: "programs", l: "Certificates from treatment, counselling or education programs", r: 1, if: "rehab_ev.programs_yn=Yes" },
  { k: "medical", l: "Medical reports, treatment plan and a letter from your doctor on your current condition", r: 1, if: C_MED },
  { k: "med_insurance", l: "Medical insurance policy covering the whole stay", r: 1, if: "med.pay=Private medical or travel insurance" },
  { k: "ircc_letters", l: "IRCC or CBSA letters: refusals, removal orders, misrepresentation decisions (with GCMS notes if you have them)", r: 1, if: `${C_HIST};${C_TOLD}` },
  { k: "departure", l: "Proof you left Canada: Certificate of Departure, boarding pass or entry stamp in the next country", if: C_REM },
  { k: "prev_trp_docs", l: "Earlier TRPs", r: 1, if: "inadm.prev_trp=Yes" },
  { k: "trp_refusal", l: "Refusal letter for the earlier TRP, rehabilitation or ARC request", r: 1, if: "inadm.trp_refused=Yes" },
  { k: "support", l: "Character reference and support letters (signed, dated, with the writer's contact details)", h: "From the people listed under Character references." },
];

/* ---------- Temporary resident permit inside Canada (IMM 5708 + TRP request) ---------- */
const TRP_IN = {
  key: "trp-in",
  name: "Temporary resident permit (inside Canada)",
  intro: "A temporary resident permit (TRP) lets a person who is inadmissible, or who can no longer restore their status, stay in Canada when there is a strong reason. It also protects people whose status depended on an abusive partner, and victims of human trafficking. The officer weighs your need to stay against any risk to Canadians, so this form asks for the full story, proof that things have changed, and the people and reasons that tie you to Canada. Answer every question truthfully and completely.",
  sections: [
    ...IN_HEAD(),
    TRP_INADM(true), TRP_OFFENCES, TRP_REHAB, TRP_MED, TRP_IMMHIST, TRP_SAFETY,
    TRP_NEED_IN, TRP_FAMILY_CA, TRP_REFS,
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, D_TRP(true), D_MONEY, [
    { k: "family_proof", l: "Proof of family in Canada: birth and marriage certificates, and their status (passport, PR card or permit)" },
    { k: "children_school", l: "Children's school or daycare letters, and anything showing how they depend on you" },
    { k: "work_proof", l: "Job offer or employment letter and recent pay stubs, if you are asking to work" },
    { k: "tax", l: "Canadian tax returns or notices of assessment (last 2 years), if you filed" },
    { k: "pr_proof", l: "Proof of the PR, H&C or other application in process (acknowledgement of receipt)", r: 1, if: "inadm.pr_app=Yes" },
    { k: "safety_docs", l: "Any evidence you feel safe sharing: police report, protection order, letters from a shelter, doctor, counsellor or support worker", if: C_SAFE, h: "Optional. Share only what is safe. We will talk about what else may help." },
    { k: "relationship", l: "Proof of your relationship and of your status that depended on it (permit, sponsorship letters)", if: `inadm.ground=${G_FV}` },
  ], D_FAMILY, D_BACK, D_OTHER),
};

/* =====================================================================================================
   OUTSIDE CANADA (temporary residence). Built on IRCC's overseas forms: IMM 5257 (visitor, super visa, transit, TRP),
   IMM 1294 (study permit), IMM 1295 (work permit), the eTA online form, IEC profile questions and IMM 5707 (family
   information). Shared sections are reused from the TRV form; each form adds its own questions and documents.
   ===================================================================================================== */
const tdoc = (...keys) => keys.map((k) => TRV_OUT.docs.find((d) => d.k === k));
const ABOUT_OUT = (extra = []) => {
  const a = ABOUT_IN(extra);
  return { ...a, fields: a.fields.filter((f) => f.k !== "bio_yn" && f.k !== "bio_date").map((f) => f.k === "has_uci" ? { ...f, l: "Does the applicant have a UCI (client ID) from an earlier Canadian application?", h: "An 8 or 10 digit number on earlier Canadian visas, permits, refusal letters or IRCC letters." } : f) };
};
const OUT_HEAD = (extra) => [ABOUT_OUT(extra), ref("personal"), ref("residence"), ref("prev_res"), ref("marital"), ref("language"), ref("passport"), ref("contact")];
const OUT_TAIL = ["education", "schools", "jobs", "travel", "trips", "family", "background", "military", "govpos", "memberships"].map(ref);
const D_OUT = [...D_ID, ...tdoc("res_status", "applying_status")];
const D_TRAVEL = tdoc("canada_visas", "other_visas");
const D_WORK = tdoc("itr", "job_letter", "payslips", "business", "farm", "pension", "student");
const D_POLICE = { k: "police", l: "Police certificates from every country you lived in for 6 months or more since age 18", h: "Upload any you already have. We will tell you which ones IRCC needs." };
const PROVINCES = ["Alberta", "British Columbia", "Manitoba", "New Brunswick", "Newfoundland and Labrador", "Nova Scotia", "Ontario", "Prince Edward Island", "Quebec", "Saskatchewan", "Northwest Territories", "Nunavut", "Yukon"];

/* ---------- Parent and grandparent super visa (IMM 5257) ---------- */
const SUPERVISA_OUT = {
  key: "supervisa-out",
  name: "Parent and grandparent super visa",
  intro: "For parents and grandparents of Canadian citizens and permanent residents. The super visa allows stays of up to 5 years at a time. This form collects everything needed for the application (IMM 5257, Schedule 1 and the Family Information form) and the supporting documents, including your child's or grandchild's documents. Answer every question truthfully and completely.",
  sections: [
    ...OUT_HEAD(),
    { id: "visit", title: "Details of the visit", fields: [
      { k: "arrive", l: "Planned arrival date", t: "d", r: 1 },
      { k: "length", l: "How long do you plan to stay?", t: "t", r: 1 },
      { k: "details", l: "Why are you visiting and what will you do in Canada?", t: "ta", r: 1, full: 1 },
      { k: "spouse_too", l: "Is your spouse or partner applying for a super visa too?", t: "yn", r: 1 },
      { k: "insurance", l: "Have you bought Canadian medical insurance for the super visa?", t: "s", r: 1, o: ["Yes, bought", "Quote only", "Not yet"], h: "Required: at least $100,000 coverage for at least 1 year from the date of entry, from a Canadian company or an approved foreign insurer. Paid in full or in instalments with a deposit." },
      { k: "insurer", l: "Insurance company, policy number and coverage", t: "t", if: "visit.insurance=Yes, bought", full: 1 },
      { k: "ime", l: "Have you done the immigration medical exam?", t: "s", r: 1, o: ["Yes", "Booked", "Not yet"], h: "A medical exam with an IRCC panel physician is required for the super visa." },
    ]},
    { id: "host", title: "Your child or grandchild in Canada", intro: "The person inviting you must be your child or grandchild, a Canadian citizen or permanent resident, and meet the minimum income for their family size.", fields: [
      { k: "family_name", l: "Their family name", t: "t", r: 1 },
      { k: "given_names", l: "Their given names", t: "t", r: 1 },
      { k: "relation", l: "Relationship to you", t: "s", r: 1, o: ["Son", "Daughter", "Grandson", "Granddaughter"] },
      { k: "dob", l: "Their date of birth", t: "d", r: 1 },
      { k: "status", l: "Their status", t: "s", r: 1, o: ["Canadian citizen", "Permanent resident", "Registered Indian"] },
      { k: "address", l: "Their full address in Canada", t: "ta", r: 1, full: 1 },
      { k: "phone", l: "Phone", t: "p", r: 1 },
      { k: "email", l: "Email", t: "e", r: 1 },
      { k: "occupation", l: "Their job title and employer", t: "t", r: 1 },
      { k: "income", l: "Their total income on the latest Notice of Assessment (CAD)", t: "n", r: 1 },
      { k: "income_prev", l: "Their total income for the tax year before that (CAD)", t: "n", r: 1, h: "Since March 31, 2026, the minimum income can be met in either of the two tax years before the application." },
      { k: "spouse_income", l: "Their spouse's income, if combining (CAD)", t: "n" },
      { k: "own_income_yn", l: "Do you (the parent or grandparent) have your own yearly income, such as a pension, rent or business?", t: "yn", r: 1, full: 1, h: "If your child's household meets a minimum share of the requirement, your own income can now be added to make up the rest." },
      { k: "own_income", l: "Your yearly income, its source and currency", t: "t", r: 1, if: "host.own_income_yn=Yes", full: 1 },
      { k: "household", l: "Number of people in their household, including you and your spouse if coming", t: "n", r: 1 },
      { k: "cosigner", l: "Is their spouse or partner co-signing the letter of support?", t: "yn", r: 1 },
    ]},
    ref("work"), ref("ties"),
    ...OUT_TAIL, ...END,
  ],
  docs: docsOf(D_OUT, [
    { k: "invitation", l: "Signed letter of invitation from your child or grandchild, promising financial support for your whole stay", r: 1, h: "We can draft it. It lists everyone in their household." },
    { k: "host_status", l: "Their proof of status (Canadian passport, citizenship certificate or PR card)", r: 1 },
    { k: "host_noa", l: "Their Notices of Assessment (and T4 or T1) from CRA for the last two tax years", r: 1 },
    { k: "own_income", l: "Proof of your own income (pension statements, rent agreements, business or tax returns for the last two years)", r: 1, if: "host.own_income_yn=Yes" },
    { k: "host_job", l: "Their employment letter and recent pay stubs", r: 1 },
    { k: "cosigner_docs", l: "Co-signing spouse's status proof, Notice of Assessment and marriage certificate", r: 1, if: "host.cosigner=Yes" },
    { k: "relation_proof", l: "Proof you are their parent or grandparent (their birth certificate naming you; for grandchildren, the parent's too)", r: 1 },
    { k: "insurance", l: "Medical insurance policy and proof of payment", r: 1, if: "visit.insurance=Yes, bought" },
    { k: "ime", l: "Medical exam confirmation (IMM 1017 or eMedical information sheet)", r: 1, if: "visit.ime=Yes" },
    { k: "bank", l: "Your bank statements for the last 4 to 6 months", r: 1 },
    { k: "property", l: "Property documents", r: 1, if: "ties.property_yn=Yes" },
  ], D_WORK, D_TRAVEL, D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Electronic travel authorization (eTA) ---------- */
const ETA = {
  key: "eta",
  name: "Electronic travel authorization (eTA)",
  intro: "For citizens of visa-exempt countries (and some visa-required travellers who held a Canadian visa in the last 10 years or have a valid US visa) flying to or through Canada. This short form collects everything the online eTA application asks. Answer every question truthfully.",
  sections: [
    ABOUT_OUT(),
    ref("personal"),
    { id: "residence", title: "Where you live", fields: [
      { k: "country", l: "Current country of residence", t: "c", r: 1 },
      { k: "status", l: "Status in that country", t: "s", r: 1, o: ["Citizen", "Permanent resident", "Worker", "Student", "Visitor", "Other"] },
    ]},
    { id: "marital", title: "Marital status", fields: [
      { k: "status", l: "Current marital status", t: "s", r: 1, o: ["Single", "Married", "Common-law", "Legally separated", "Divorced", "Widowed", "Annulled marriage"] },
    ]},
    ref("passport"),
    { id: "eta", title: "Job and trip", fields: [
      { k: "occupation", l: "Occupation", t: "t", r: 1 },
      { k: "job_title", l: "Job title", t: "t" },
      { k: "employer", l: "Employer or school", t: "t" },
      { k: "job_city", l: "City and country of the job", t: "t" },
      { k: "since", l: "Working or studying there since", t: "d" },
      { k: "purpose", l: "Purpose of the trip", t: "s", r: 1, o: ["Tourism", "Visiting family or friends", "Business", "Transit", "Study (under 6 months)", "Work (with a work permit)", "Other"] },
      { k: "travel_known", l: "Do you know when you will travel?", t: "yn", r: 1 },
      { k: "travel_date", l: "Travel date and time (and time zone)", t: "t", r: 1, if: "eta.travel_known=Yes" },
      { k: "visa_10y", l: "Have you held a Canadian visitor visa in the past 10 years?", t: "yn", r: 1, h: "Only matters for passports from some visa-required countries." },
      { k: "us_visa", l: "Do you hold a valid US non-immigrant visa?", t: "yn", r: 1 },
      { k: "us_visa_no", l: "US visa number and expiry date", t: "t", r: 1, if: "eta.us_visa=Yes" },
    ]},
    { id: "background", title: "Background questions", fields: [
      { k: "refused", l: "Have you ever been refused a visa or permit, denied entry, or ordered to leave Canada or any other country?", t: "yn", r: 1, full: 1 },
      { k: "refused_details", l: "Country, year and reason for each", t: "ta", r: 1, if: "background.refused=Yes", full: 1 },
      { k: "crime", l: "Have you ever committed, been arrested for, been charged with or convicted of any criminal offence in any country?", t: "yn", r: 1, full: 1, h: "Include drunk or impaired driving." },
      { k: "crime_details", l: "Offence, date, country and outcome", t: "ta", r: 1, if: "background.crime=Yes", full: 1 },
      { k: "tb", l: "In the past two years, were you diagnosed with tuberculosis or in close contact with someone who had it?", t: "yn", r: 1, full: 1 },
      { k: "condition", l: "Do you have any of these: untreated syphilis, untreated drug or alcohol addiction, or an untreated mental health condition with psychosis?", t: "yn", r: 1, full: 1 },
      { k: "details", l: "Anything else you want to explain", t: "ta", full: 1 },
    ]},
    ref("contact"),
    ...END,
  ],
  docs: [
    { k: "passport", l: "Passport bio page", r: 1, h: "The eTA is linked to this passport. Travel with the same one." },
    { k: "uspr", l: "US green card (front and back)", r: 1, if: "passport.uspr_yn=Yes" },
    { k: "us_visa", l: "US visa page", if: "eta.us_visa=Yes" },
    { k: "refusals", l: "Refusal letters", if: "background.refused=Yes" },
    { k: "court", l: "Court records for any criminal matter", r: 1, if: "background.crime=Yes" },
    ...D_OTHER,
  ],
};

/* ---------- Transit visa (IMM 5257) ---------- */
const TRANSIT_OUT = {
  key: "transit-out",
  name: "Transit visa",
  intro: "For travellers from visa-required countries who will change flights in Canada for 48 hours or less on the way to another country. This form collects everything needed for the transit visa application (IMM 5257 and the Family Information form) and the supporting documents.",
  sections: [
    ...OUT_HEAD(),
    { id: "transit", title: "Your journey", fields: [
      { k: "final", l: "Final destination country", t: "c", r: 1 },
      { k: "purpose", l: "Purpose of the trip to that country", t: "t", r: 1 },
      { k: "dest_visa", l: "Do you have a visa or permit for the destination country (if needed)?", t: "s", r: 1, o: ["Yes", "Not needed", "Applied, waiting"] },
      { k: "airport", l: "Canadian airport(s) you will pass through", t: "t", r: 1 },
      { k: "arrive", l: "Arrival in Canada (date and time)", t: "t", r: 1 },
      { k: "depart", l: "Departure from Canada (date and time)", t: "t", r: 1, h: "Must be within 48 hours of arrival." },
      { k: "airline", l: "Airline and flight numbers", t: "t", r: 1 },
      { k: "leave_airport", l: "Will you need to leave the airport (change airports, overnight hotel)?", t: "yn", r: 1 },
      { k: "funds", l: "Money available for the trip (CAD)", t: "n", r: 1 },
    ]},
    ref("work"),
    ...["jobs", "travel", "trips", "family", "background", "military", "govpos", "memberships"].map(ref), ...END,
  ],
  docs: docsOf(D_OUT, [
    { k: "itinerary", l: "Flight itinerary or e-ticket for the whole journey", r: 1 },
    { k: "dest_visa", l: "Visa or permit for the destination country", r: 1, if: "transit.dest_visa=Yes" },
    { k: "dest_pending", l: "Proof you applied for the destination country visa", if: "transit.dest_visa=Applied, waiting" },
    { k: "purpose_proof", l: "Proof of the purpose at the destination (invitation, job, school or business letter)" },
    { k: "bank", l: "Bank statements for the last 3 months", r: 1 },
  ], D_WORK, D_TRAVEL, D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Study permit (IMM 1294) ---------- */
const SP_OUT = {
  key: "sp-out",
  name: "Study permit – outside Canada",
  intro: "This form collects everything needed for a Canadian study permit application from outside Canada (IMM 1294 and the Family Information form) and the supporting documents. Answer every question truthfully and completely. Wrong or missing information can lead to a refusal or a finding of misrepresentation.",
  sections: [
    ...OUT_HEAD(),
    { id: "study", title: "School and program in Canada", fields: [
      { k: "school", l: "School name", t: "t", r: 1 },
      { k: "dli", l: "DLI number", t: "t", r: 1, h: "Starts with O, e.g. O19395677498. It's on your letter of acceptance." },
      { k: "loa_id", l: "Student ID or LOA reference number", t: "t", r: 1 },
      { k: "campus", l: "Campus city", t: "t", r: 1 },
      { k: "province", l: "Province", t: "s", r: 1, o: PROVINCES },
      { k: "program", l: "Program name", t: "t", r: 1 },
      { k: "level", l: "Level of study", t: "s", r: 1, o: ["Primary or secondary school", "Certificate or diploma", "Bachelor's degree", "Post-graduate certificate or diploma", "Master's degree", "PhD", "Language school", "Other"] },
      { k: "field", l: "Field of study", t: "t", r: 1 },
      { k: "start", l: "Program start date", t: "d", r: 1 },
      { k: "end", l: "Program end date", t: "d", r: 1 },
      { k: "tuition", l: "Tuition for the first year (CAD)", t: "n", r: 1 },
      { k: "paid", l: "Tuition already paid (CAD)", t: "n", r: 1 },
      { k: "pal", l: "Do you have a provincial or territorial attestation letter (PAL/TAL)?", t: "s", r: 1, o: ["Yes", "Not needed (master's or PhD at a public school, school-age, exchange or other exempt)", "Not yet"], h: "Most college and bachelor's applicants need one; without it IRCC returns the application. Master's and PhD students at public schools don't need one since January 1, 2026." },
      { k: "public", l: "Is the school public or private?", t: "s", r: 1, o: ["Public", "Private", "Not sure"] },
      { k: "caq", l: "CAQ number and expiry (Quebec schools)", t: "t", r: 1, if: "study.province=Quebec" },
      { k: "coop", l: "Does the program include a co-op or internship?", t: "yn", r: 1 },
    ]},
    { id: "plan", title: "Your study plan", intro: "IRCC must be satisfied the program makes sense for you and that you will leave Canada at the end of your stay.", fields: [
      { k: "why_program", l: "Why this program, and how does it connect to your past studies or work?", t: "ta", r: 1, full: 1 },
      { k: "why_canada", l: "Why study in Canada rather than in your home country?", t: "ta", r: 1, full: 1 },
      { k: "career", l: "What job do you plan to do after you finish, and where?", t: "ta", r: 1, full: 1 },
      { k: "gap_yn", l: "Is there any gap in your education or work since finishing school?", t: "yn", r: 1 },
      { k: "gap", l: "Explain every gap, with dates", t: "ta", r: 1, if: "plan.gap_yn=Yes", full: 1 },
      { k: "test", l: "English or French test", t: "s", r: 1, o: ["IELTS Academic", "IELTS General", "PTE Academic", "TOEFL iBT", "Duolingo", "CELPIP", "TEF or TCF", "None (school waived it)"] },
      { k: "score", l: "Overall score and each band", t: "t", r: 1, if: "plan.test!=None (school waived it)" },
    ]},
    { id: "money", title: "How you will pay", fields: [
      { k: "funds", l: "Total money available for the first year, excluding tuition already paid (CAD)", t: "n", r: 1, h: "Outside Quebec, IRCC asks for first-year tuition plus at least $23,448 for one person (from September 1, 2026), and more for each family member. Quebec has its own amounts. We will check the current figure." },
      { k: "source", l: "Where did the money come from? Explain any large recent deposit", t: "ta", r: 1, full: 1, h: "Officers now look closely at both the amount and its source (salary savings, farm income, sale of property, loan). Unexplained deposits are a common refusal reason." },
      { k: "gic", l: "Have you bought a GIC (Guaranteed Investment Certificate) from a Canadian bank?", t: "yn", r: 1 },
      { k: "gic_details", l: "Bank and amount", t: "t", r: 1, if: "money.gic=Yes" },
      { k: "payer", l: "Who is paying?", t: "s", r: 1, o: ["Myself", "My parents", "My spouse", "Other family member", "Education loan", "Scholarship", "Employer"] },
      { k: "payer_details", l: "Name, relationship, occupation and annual income of the sponsor", t: "ta", r: 1, if: "money.payer=My parents|My spouse|Other family member|Employer", full: 1 },
      { k: "loan_details", l: "Bank, loan amount and sanction date", t: "t", r: 1, if: "money.payer=Education loan" },
      { k: "family_come", l: "Will your spouse or children come with you?", t: "yn", r: 1, h: "Spouses of most college and bachelor's students can no longer get an open work permit." },
      { k: "family_come_details", l: "Who, and what each will apply for (visitor, study permit, work permit)", t: "t", r: 1, if: "money.family_come=Yes", full: 1 },
      { k: "family_canada", l: "Do you have family in Canada?", t: "yn", r: 1 },
      { k: "family_canada_details", l: "Name, relationship, city and status", t: "t", r: 1, if: "money.family_canada=Yes" },
    ]},
    ...["education", "schools", "jobs", "travel", "trips", "family", "background", "military", "govpos", "memberships"].map(ref), ...END,
  ],
  docs: docsOf(D_OUT, [
    { k: "loa", l: "Letter of acceptance", r: 1 },
    { k: "pal", l: "Provincial or territorial attestation letter (PAL/TAL)", r: 1, if: "study.pal=Yes" },
    { k: "caq", l: "Quebec acceptance certificate (CAQ)", r: 1, if: "study.province=Quebec" },
    { k: "tuition", l: "Tuition fee receipt", r: 1 },
    { k: "gic", l: "GIC certificate", r: 1, if: "money.gic=Yes" },
    { k: "bank", l: "Bank statements (yours and your sponsor's) for the last 4 to 6 months", r: 1 },
    { k: "sponsor", l: "Sponsor's income proof (ITR for 3 years, job letter or business papers) and proof of relationship", r: 1, if: "money.payer=My parents|My spouse|Other family member|Employer" },
    { k: "loan", l: "Education loan sanction letter", r: 1, if: "money.payer=Education loan" },
    { k: "scholarship", l: "Scholarship letter", r: 1, if: "money.payer=Scholarship" },
    { k: "marks", l: "Mark sheets and certificates: 10th, 12th, and every diploma or degree", r: 1 },
    { k: "language", l: "Language test result (IELTS, TEF, TCF, PTE, CELPIP, TOEFL or Duolingo)", r: 1, if: "plan.test=;plan.test!=None (school waived it)", h: "Upload the full score report showing every band, not only the overall score." },
    { k: "sop", l: "Statement of purpose (study plan)", h: "We can write it from your answers." },
    { k: "resume", l: "Resume (CV)" },
    { k: "experience", l: "Experience letters for jobs listed in your history" },
    { k: "gap_proof", l: "Proof for any education gap (job letters, course certificates, medical records)", if: "plan.gap_yn=Yes" },
    { k: "source_proof", l: "Proof of where the funds came from (salary slips, land or crop sale deeds, loan disbursement, gift deed)", r: 1 },
    { k: "family_docs", l: "Marriage certificate and children's birth certificates", r: 1, if: "money.family_come=Yes" },
    { k: "property", l: "Family property or asset documents" },
  ], D_TRAVEL, D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Work permits from outside Canada (IMM 1295) ---------- */
const JOB_OUT = (exempt) => ({ id: "job", title: "The job in Canada", fields: [
  ...(exempt ? [
    { k: "category", l: "LMIA exemption category", t: "s", r: 1, o: ["Francophone Mobility (C16)", "Intra-company transfer (C12)", "CUSMA or other free trade professional (T23, T24 and others)", "Significant benefit (C10)", "Reciprocal employment (C20, C21)", "Provincial nomination support (T13)", "Other", "Not sure"] },
    { k: "category_other", l: "Category or exemption code", t: "t", r: 1, if: "job.category=Other" },
    { k: "offer_no", l: "Offer of employment number", t: "t", r: 1, h: "Starts with A followed by 7 digits. The employer gets it from the IRCC Employer Portal." },
  ] : [
    { k: "lmia_no", l: "LMIA number", t: "t", r: 1, h: "The 7 to 9 digit number on the positive LMIA letter." },
    { k: "lmia_date", l: "LMIA approval date", t: "d", r: 1 },
    { k: "stream", l: "LMIA stream", t: "s", r: 1, o: ["High-wage", "Low-wage", "Agricultural", "Seasonal Agricultural Worker Program", "Global Talent Stream", "In-home caregiver", "Permanent residence only", "Not sure"] },
  ]),
  { k: "employer", l: "Employer's legal business name", t: "t", r: 1 },
  { k: "emp_address", l: "Employer's address", t: "ta", r: 1, full: 1 },
  { k: "emp_contact", l: "Contact person, phone and email", t: "t", r: 1, full: 1 },
  { k: "work_address", l: "Work location, if different", t: "t" },
  { k: "province", l: "Province of work", t: "s", r: 1, o: PROVINCES },
  { k: "job_title", l: "Job title", t: "t", r: 1 },
  { k: "noc", l: "NOC code", t: "t", r: 1, h: "5 digits, e.g. 72106. It's on the LMIA or offer." },
  { k: "wage", l: "Wage (per hour or per year)", t: "t", r: 1 },
  { k: "hours", l: "Hours per week", t: "n", r: 1 },
  { k: "start", l: "Expected start date", t: "d", r: 1 },
  { k: "duration", l: "Length of the job or permit requested", t: "t", r: 1 },
  { k: "duties", l: "Main duties", t: "ta", r: 1, full: 1 },
  { k: "how_found", l: "How did you find this job?", t: "t", r: 1 },
  { k: "recruiter", l: "Did a recruiter or agency help you get this job?", t: "yn", r: 1 },
  { k: "recruiter_details", l: "Recruiter's name, company and licence number (if the province licenses recruiters)", t: "t", r: 1, if: "job.recruiter=Yes", full: 1 },
  { k: "fee", l: "Did you or anyone pay money to get this job offer?", t: "yn", r: 1, h: "Employers and recruiters may not charge workers for a job. Tell us honestly." },
  { k: "fee_details", l: "Who was paid, how much and when", t: "t", r: 1, if: "job.fee=Yes", full: 1 },
]});
const QUAL = { id: "qual", title: "Your qualifications for the job", fields: [
  { k: "exp_years", l: "Years of experience in this kind of work", t: "n", r: 1 },
  { k: "exp_where", l: "Where you got that experience", t: "t", r: 1, full: 1 },
  { k: "edu_match", l: "Does your education match the job requirements?", t: "s", r: 1, o: ["Yes", "Partly", "No", "The job doesn't require any"] },
  { k: "licence", l: "Does the job need a licence or certificate in Canada (Red Seal, nursing, driving class, etc.)?", t: "yn", r: 1, full: 1 },
  { k: "licence_details", l: "Which one, and the status of yours", t: "t", r: 1, if: "qual.licence=Yes", full: 1 },
  { k: "lang_req", l: "Language level the job needs, and yours", t: "t" },
  { k: "family_come", l: "Will your spouse or children come with you?", t: "yn", r: 1, h: "Spouses of workers in most TEER 2 to 5 jobs can no longer get an open work permit. We will check your case." },
  { k: "sensitive_job", l: "Will the job involve health care, child care, elder care or primary or secondary schools?", t: "yn", r: 1, full: 1, h: "These jobs need an immigration medical exam before you apply." },
  { k: "ime", l: "Have you done the immigration medical exam?", t: "s", r: 1, if: "qual.sensitive_job=Yes", o: ["Yes", "Booked", "Not yet"] },
]};
const WP_DOCS = (exempt) => docsOf(D_OUT, exempt ? [
  { k: "offer_confirm", l: "Employer Portal offer of employment confirmation (shows the A-number and fee paid)", r: 1 },
  { k: "contract", l: "Signed job offer or employment contract", r: 1 },
  { k: "category_proof", l: "Documents for the exemption category (company relationship letter, French test, free trade degree, etc.)" },
  { k: "language_fr", l: "French test result (TEF or TCF)", r: 1, if: "job.category=Francophone Mobility (C16)", h: "Francophone Mobility needs NCLC 5 or higher in speaking and listening." },
] : [
  { k: "lmia", l: "Positive LMIA letter and Annex A", r: 1 },
  { k: "contract", l: "Signed job offer or employment contract", r: 1 },
], [
  { k: "caq", l: "Quebec acceptance certificate (CAQ)", r: 1, if: "job.province=Quebec" },
  { k: "resume", l: "Resume (CV)", r: 1 },
  ...eduSlot({ k: "education", r: 1 }),
  { k: "experience", l: "Experience letters: job title, dates, hours, duties and salary, on letterhead", r: 1 },
  { k: "pay_proof", l: "Proof of past pay (salary slips, bank credits or tax returns)" },
  { k: "licence", l: "Licence or certificate for the job", r: 1, if: "qual.licence=Yes" },
  { k: "language", l: "English or French test results", if: "language.test_yn=Yes" },
  { k: "ime", l: "Immigration medical exam confirmation (IMM 1017 or eMedical information sheet)", r: 1, if: "qual.ime=Yes" },
  { k: "recruiter_docs", l: "Recruitment agreement and any receipts", if: "job.recruiter=Yes" },
  D_POLICE,
], D_TRAVEL, D_FAMILY, D_BACK, D_OTHER);
const WP_INTRO = (what) => `This form collects everything needed for an ${what} work permit application from outside Canada (IMM 1295 and the Family Information form) and the supporting documents. Answer every question truthfully and completely. Wrong or missing information can lead to a refusal or a finding of misrepresentation.`;
const WP_LMIA_OUT = {
  key: "wp-lmia-out", name: "Work permit – LMIA-based (outside Canada)", intro: WP_INTRO("LMIA-based"),
  sections: [...OUT_HEAD(), JOB_OUT(0), QUAL, ...OUT_TAIL, ...END],
  docs: WP_DOCS(0),
};
const WP_EXEMPT_OUT = {
  key: "wp-exempt-out", name: "Work permit – LMIA-exempt (outside Canada)", intro: WP_INTRO("LMIA-exempt employer-specific"),
  sections: [...OUT_HEAD(), JOB_OUT(1), QUAL, ...OUT_TAIL, ...END],
  docs: WP_DOCS(1),
};

/* ---------- Spousal open work permit from outside Canada (IMM 1295) ---------- */
const SOWP_OUT = {
  key: "sowp-out",
  name: "Spousal open work permit (outside Canada)",
  intro: "For the spouse or common-law partner of a worker or student in Canada, applying from outside Canada. This form collects everything for the open work permit application (IMM 1295 and the Family Information form) and the supporting documents. Eligibility depends on your partner's job or program, so answer the partner questions carefully.",
  sections: [
    ...OUT_HEAD(),
    SOWP_IN.sections.find((s) => s.id === "partner"),
    { id: "relation", title: "Your relationship", fields: [
      { k: "met", l: "When and where did you first meet?", t: "t", r: 1, full: 1 },
      { k: "wedding", l: "Date and place of marriage (or date you started living together)", t: "t", r: 1, full: 1 },
      { k: "arranged", l: "Was it an arranged marriage?", t: "yn", r: 1 },
      { k: "together_time", l: "Periods you have lived together, with dates", t: "ta", r: 1, full: 1 },
      { k: "contact", l: "How do you keep in touch while apart?", t: "t", r: 1 },
      { k: "visits", l: "Has your partner visited you since moving to Canada?", t: "yn", r: 1 },
      { k: "visit_dates", l: "Dates of the visits", t: "t", r: 1, if: "relation.visits=Yes" },
      { k: "children", l: "Do you have children together?", t: "yn", r: 1 },
      { k: "kids_apply", l: "Are any children applying with you?", t: "yn", r: 1, if: "relation.children=Yes" },
      { k: "where_live", l: "Where will you live in Canada?", t: "t", r: 1 },
    ]},
    ref("work"),
    ...OUT_TAIL, ...END,
  ],
  docs: docsOf(D_OUT, [
    { k: "marriage_proof", l: "Marriage certificate, or IMM 5409 with proof of 12 months living together", r: 1 },
    { k: "wedding", l: "Wedding photos, invitation card and marriage registration" },
    { k: "partner_passport", l: "Partner's passport bio page", r: 1 },
    { k: "partner_permit", l: "Partner's work or study permit", r: 1 },
    { k: "partner_job", l: "Partner's employment letter (job title, NOC, wage, start date) and 3 recent pay stubs", r: 1, if: "partner.status=Worker|Permanent residence applicant with a work permit|Worker on a provincial or pilot PR pathway (not applied yet)" },
    { k: "partner_lmia", l: "Partner's LMIA or offer of employment confirmation", if: "partner.status=Worker|Permanent residence applicant with a work permit|Worker on a provincial or pilot PR pathway (not applied yet)" },
    { k: "partner_sip", l: "Provincial letter of support naming the SIP agreement", r: 1, if: "partner.sip=Yes" },
    { k: "partner_qc", l: "Partner's Quebec letter of selection", r: 1, if: "partner.qc_health=Yes" },
    { k: "partner_pathway", l: "Proof of the partner's PR pathway (program letter, employer endorsement)", r: 1, if: "partner.status=Worker on a provincial or pilot PR pathway (not applied yet)" },
    { k: "partner_school", l: "Partner's enrolment letter, transcript and tuition receipt", r: 1, if: "partner.status=Student" },
    { k: "partner_pr", l: "Partner's PR or nomination acknowledgment letter", r: 1, if: "partner.status=Permanent residence applicant with a work permit" },
    { k: "contact_proof", l: "Proof of ongoing contact (call logs, chats, money transfers, visits)" },
    { k: "partner_funds", l: "Partner's bank statements and lease in Canada" },
    { k: "bank", l: "Your bank statements for the last 4 months" },
    ...EDU_ASK,
  ], D_WORK.filter((d) => d.k !== "student"), D_TRAVEL, D_FAMILY.filter((d) => d.k === "divorce"), D_BACK, D_OTHER),
};

/* ---------- International Experience Canada (IEC) ---------- */
const IEC_OUT = {
  key: "iec-out",
  name: "International Experience Canada (IEC)",
  intro: "For young people from countries with a youth mobility agreement with Canada (Working Holiday, Young Professionals and International Co-op). This form collects everything for the IEC profile and the work permit application after an invitation, plus the supporting documents.",
  sections: [
    ...OUT_HEAD(),
    { id: "iec", title: "Your IEC application", fields: [
      { k: "category", l: "IEC category", t: "s", r: 1, o: ["Working Holiday", "Young Professionals", "International Co-op (internship)", "Not sure"] },
      { k: "stage", l: "Where are you in the process?", t: "s", r: 1, o: ["No profile yet", "Profile in the pool", "Invited (ITA received)", "Application submitted"] },
      { k: "ita_date", l: "Date of the invitation (ITA)", t: "d", r: 1, if: "iec.stage=Invited (ITA received)|Application submitted", h: "You have 10 days to accept and 20 days after that to submit." },
      { k: "rco", l: "Are you applying through a recognized organization (RO)?", t: "yn", r: 1 },
      { k: "rco_name", l: "Recognized organization name", t: "t", r: 1, if: "iec.rco=Yes" },
      { k: "prev_iec", l: "Have you taken part in IEC before?", t: "yn", r: 1 },
      { k: "prev_iec_details", l: "Category and years", t: "t", r: 1, if: "iec.prev_iec=Yes" },
      { k: "funds", l: "Money you will have when you arrive (CAD)", t: "n", r: 1, h: "IEC asks for at least CAD 2,500 to cover initial expenses." },
      { k: "insurance", l: "Will you buy health insurance for your whole stay before you travel?", t: "yn", r: 1, h: "Required at the border. The permit is only issued for as long as the insurance covers, so buy it for the full stay." },
      { k: "residence_pc", l: "Country you live in now (for the police certificate)", t: "c", r: 1, h: "That certificate must be issued within 6 months before IRCC receives your work permit application." },
      { k: "employer", l: "Employer name and address in Canada", t: "ta", r: 1, if: "iec.category=Young Professionals|International Co-op (internship)", full: 1 },
      { k: "offer_no", l: "Offer of employment number (A followed by 7 digits)", t: "t", r: 1, if: "iec.category=Young Professionals|International Co-op (internship)" },
      { k: "job_title", l: "Job title and NOC", t: "t", r: 1, if: "iec.category=Young Professionals|International Co-op (internship)" },
      { k: "school_home", l: "Your school at home and why the internship is part of your program", t: "ta", r: 1, if: "iec.category=International Co-op (internship)", full: 1 },
      { k: "plans", l: "What do you plan to do in Canada?", t: "ta", full: 1 },
    ]},
    ...OUT_TAIL, ...END,
  ],
  docs: docsOf(D_OUT, [
    { k: "resume", l: "Resume (CV)", r: 1 },
    { ...D_POLICE, r: 1, h: "Required for IEC: from every country you lived in for 6 months or more since age 18. The one for your current country must be issued within 6 months of applying. US citizens and PRs who only lived in the US don't need one." },
    { k: "insurance_doc", l: "Health insurance policy for the whole stay (bring it to the border too)", if: "iec.insurance=Yes" },
    { k: "funds", l: "Bank statement showing the funds", r: 1 },
    { k: "offer", l: "Job offer or contract", r: 1, if: "iec.category=Young Professionals|International Co-op (internship)" },
    { k: "offer_confirm", l: "Offer of employment confirmation from the Employer Portal", r: 1, if: "iec.category=Young Professionals|International Co-op (internship)" },
    { k: "school_letter", l: "Letter from your school confirming the internship is part of your program", r: 1, if: "iec.category=International Co-op (internship)" },
    ...EDU_ASK,
    { k: "ro_letter", l: "Recognized organization letter", r: 1, if: "iec.rco=Yes" },
    { k: "ita", l: "Invitation (ITA) or IEC profile printout", if: "iec.stage!=No profile yet" },
  ], D_TRAVEL, D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- Temporary resident permit from outside Canada (IMM 5257 + Schedule 1 + TRP request) ----------
   Uses the shared TRP module above (inadmissibility, offences, rehabilitation, medical, immigration history,
   references). The need for the trip must be specific and time-bound, and the risk managed by a fixed plan. */
const TRP_OUT = {
  key: "trp-out",
  name: "Temporary resident permit (outside Canada)",
  intro: "A temporary resident permit (TRP) lets a person who is inadmissible to Canada (for example, for a criminal record, impaired driving or a past immigration issue) come to Canada for a specific, strong reason. The officer weighs why you need to come against any risk to Canadians, so this form asks for the full story, proof that things have changed, a clear plan for the trip and what brings you home. Answer every question truthfully and completely.",
  sections: [
    ...OUT_HEAD(),
    TRP_INADM(false), TRP_OFFENCES, TRP_REHAB, TRP_MED, TRP_IMMHIST,
    { id: "visit", title: "Why you need to come to Canada",
      intro: "A TRP is granted for a need, not a wish. Explain what is happening, who it involves, why it must be now and why you must be there in person.", fields: [
      { k: "route", l: "Where will the TRP be requested?", t: "s", r: 1, full: 1, o: ["With an online application to IRCC (needed for visa-required countries)", "At a Canadian port of entry (visa-exempt travellers only, e.g. US citizens)", "Not sure – advise me"], h: "A port-of-entry request is decided on the spot, with no guarantee. Applying ahead is safer when the trip matters." },
      { k: "purpose", l: "Purpose of the trip", t: "s", r: 1, o: ["Business", "Family event (wedding, funeral, birth)", "Visiting family", "Medical", "Work", "Tourism", "Other"] },
      { k: "purpose_other", l: "Describe", t: "t", r: 1, if: "visit.purpose=Other" },
      { k: "reasons", l: "Why must you travel to Canada? Give specifics: who, what, where", t: "ta", r: 1, full: 1 },
      { k: "why_now", l: "Why can't it wait (for example, until you can apply for criminal rehabilitation)?", t: "ta", r: 1, full: 1 },
      { k: "alternatives", l: "Why can't it be done without you coming (video call, someone else going, meeting in another country)?", t: "ta", r: 1, full: 1 },
      { k: "benefit", l: "Who in Canada benefits from your visit, and how (contracts, jobs, family support, caring for someone)?", t: "ta", full: 1 },
      { k: "refused_impact", l: "What happens if the TRP is refused?", t: "ta", full: 1 },
      { k: "host", l: "Person or company you will visit: name, relationship, phone and their status in Canada", t: "ta", full: 1 },
      { k: "arrive", l: "Planned arrival date", t: "d", r: 1 },
      { k: "leave", l: "Planned departure date", t: "d", r: 1 },
      { k: "entries", l: "Entries needed", t: "s", r: 1, o: ["One entry for this trip", "Multiple entries – I need to come back several times"] },
      { k: "entries_why", l: "Why multiple entries? How often, how long each time, and over what period?", t: "ta", r: 1, if: "visit.entries=Multiple entries – I need to come back several times", full: 1 },
      { k: "entry", l: "Port of entry (airport or border crossing)", t: "t", r: 1 },
      { k: "stay_address", l: "Where you will stay", t: "ta", r: 1, full: 1 },
      { k: "itinerary", l: "Plan for each day in Canada", t: "ta", full: 1 },
      { k: "with_whom", l: "Who is travelling with you (names and relationship)?", t: "t", full: 1 },
      { k: "drive", l: "Will you drive in Canada?", t: "yn", r: 1, if: C_CRIM },
      { k: "ticket", l: "Return or onward ticket", t: "s", r: 1, o: ["Booked", "Will book once approved", "No"] },
      { k: "funds", l: "Money available for the trip (CAD)", t: "n", r: 1 },
      { k: "payer", l: "Who is paying for the trip?", t: "s", r: 1, o: ["Me", "My employer", "My family", "The person or company inviting me", "Other"] },
    ]},
    TRP_REFS,
    ref("work"), ref("ties"),
    ...OUT_TAIL, ...END,
  ],
  docs: docsOf(D_OUT, D_TRP(false), [
    { k: "purpose_proof", l: "Proof of the reason for travel (invitation, event card, business letter, medical appointment)", r: 1 },
    { k: "host_letter", l: "Letter from the person or company in Canada explaining why you are needed in person, with their status proof", h: "For business: on letterhead, naming the contract or meeting and what is at stake." },
    { k: "tickets", l: "Flight booking or itinerary", if: "visit.ticket=Booked" },
    { k: "bank", l: "Bank statements for the last 4 months", r: 1 },
    { k: "property", l: "Property documents", if: "ties.property_yn=Yes" },
    { k: "pr_proof", l: "Proof of the PR or other application in process", r: 1, if: "inadm.pr_app=Yes" },
  ], D_WORK, D_TRAVEL, D_FAMILY, D_BACK, D_OTHER),
};

/* =====================================================================================================
   CITIZENSHIP. Grant of Canadian citizenship for permanent residents: adults 18+ (CIT 0002) and minors under 18
   (CIT 0003). Physical presence follows IRCC's rule: 1,095 days in Canada in the 5 years before signing, where each
   day as a temporary resident or protected person before PR counts as half a day (up to 365 days). Language proof is
   asked only for ages 18 to 54; the citizenship test is for ages 18 to 54 too.
   ===================================================================================================== */
const CIT_ABOUT = (minor) => ({ id: "about", title: "About this application", fields: [
  { k: "for_whom", l: "Who are you filling this form for?", t: "s", r: 1, o: minor ? ["My child", "A child in my legal care"] : ["Myself", "My spouse or partner", "My parent", "Another family member", "Someone else"] },
  { k: "filler_name", l: "Your full name (the person filling this form)", t: "t", r: 1, if: minor ? "" : "about.for_whom!=Myself" },
  { k: "filler_rel", l: "Your relationship to the applicant", t: "t", r: 1, if: minor ? "" : "about.for_whom!=Myself" },
  { k: "method", l: "How will the application be sent?", t: "s", r: 1, o: ["Online (IRCC citizenship portal)", "Paper application by mail", "Not sure – advise me"] },
  { k: "together", l: "Are other family members applying for citizenship at the same time?", t: "yn", r: 1 },
  { k: "together_names", l: "Names and relationship of each family member applying", t: "ta", r: 1, if: "about.together=Yes", full: 1 },
  { k: "uci", l: "UCI (client ID) number", t: "t", r: 1, h: "On the PR card (ID No.) and on the Confirmation of Permanent Residence (COPR)." },
  { k: "applied_before", l: "Has the applicant applied for Canadian citizenship before?", t: "yn", r: 1 },
  { k: "applied_details", l: "Year, application number and result", t: "t", r: 1, if: "about.applied_before=Yes", full: 1 },
  { k: "service_lang", l: "Language for IRCC to contact the applicant", t: "s", r: 1, o: ["English", "French"] },
  { k: "source", l: "How did you hear about us?", t: "t" },
]});
const CIT_PERSONAL = { id: "personal", title: "Personal details", intro: "Exactly as written on the permanent resident card or COPR, unless the name was legally changed since.", fields: [
  { k: "family_name", l: "Family name (surname)", t: "t", r: 1 },
  { k: "given_names", l: "Given names", t: "t" },
  { k: "name_change", l: "Has the name changed since becoming a permanent resident (marriage, divorce, legal change)?", t: "yn", r: 1, full: 1 },
  { k: "name_on_pr", l: "Name as it appears on the PR card or COPR", t: "t", r: 1, if: "personal.name_change=Yes" },
  { k: "cert_name", l: "Name to print on the citizenship certificate, if different from above", t: "t", h: "It must match a legal identity document." },
  { k: "other_names_yn", l: "Has the applicant ever used any other name (birth name, maiden name, nickname, spelling change)?", t: "yn", r: 1 },
  { k: "other_names", l: "All other names used", t: "t", r: 1, if: "personal.other_names_yn=Yes", full: 1 },
  { k: "sex", l: "Sex (as on the PR document)", t: "s", r: 1, o: ["Female", "Male", "Another gender (X)"] },
  { k: "dob", l: "Date of birth", t: "d", r: 1 },
  { k: "birth_city", l: "City or town of birth", t: "t", r: 1 },
  { k: "birth_country", l: "Country of birth", t: "c", r: 1 },
  { k: "citizenship", l: "Current country of citizenship", t: "c", r: 1 },
  { k: "dual_yn", l: "Is the applicant a citizen of any other country?", t: "yn", r: 1 },
  { k: "dual", l: "Other citizenship(s)", t: "t", r: 1, if: "personal.dual_yn=Yes" },
  { k: "height", l: "Height (cm)", t: "n", r: 1 },
  { k: "eye", l: "Eye colour", t: "s", r: 1, o: ["Black", "Brown", "Hazel", "Blue", "Green", "Grey", "Other"] },
  { k: "marital", l: "Marital status", t: "s", r: 1, o: ["Single", "Married", "Common-law", "Separated", "Divorced", "Widowed"] },
]};
const CIT_PR = { id: "pr", title: "Permanent resident status", intro: "Copy these from the Confirmation of Permanent Residence (COPR / IMM 5292 / IMM 5688), Record of Landing (IMM 1000) and PR card.", fields: [
  { k: "pr_date", l: "Date the applicant became a permanent resident", t: "d", r: 1 },
  { k: "pr_place", l: "Where PR was granted (city, airport or IRCC office)", t: "t", r: 1 },
  { k: "pr_doc", l: "PR document held", t: "s", r: 1, o: ["COPR (IMM 5292 / IMM 5688)", "Record of Landing (IMM 1000)", "Only the PR card"] },
  { k: "pr_category", l: "Immigration category (e.g. Express Entry CEC, PNP, spouse, refugee)", t: "t" },
  { k: "card_yn", l: "Does the applicant have a PR card?", t: "yn", r: 1 },
  { k: "card_no", l: "PR card number", t: "t", if: "pr.card_yn=Yes" },
  { k: "card_expiry", l: "PR card expiry date", t: "d", if: "pr.card_yn=Yes", h: "An expired card is OK for citizenship; the applicant must still have PR status." },
  { k: "pre_pr_yn", l: "Did the applicant live in Canada as a visitor, student, worker or protected person before becoming a PR (within the last 5 years)?", t: "yn", r: 1, full: 1, h: "Each such day counts as half a day toward citizenship, up to 365 days." },
  { k: "pre_pr_from", l: "Temporary status in Canada from", t: "d", r: 1, if: "pr.pre_pr_yn=Yes" },
  { k: "pre_pr_to", l: "Temporary status in Canada to (day before PR)", t: "d", r: 1, if: "pr.pre_pr_yn=Yes" },
  { k: "pre_pr_type", l: "Type of status (e.g. work permit, study permit, protected person)", t: "t", r: 1, if: "pr.pre_pr_yn=Yes" },
  { k: "prtd", l: "Has the applicant ever been reported for not meeting PR residency, or held a travel document (PRTD) application?", t: "yn", r: 1, full: 1 },
  { k: "prtd_details", l: "Give details", t: "ta", r: 1, if: "pr.prtd=Yes", full: 1 },
  { k: "conditions", l: "Were any conditions put on the PR status (e.g. conditional PR for spouses)?", t: "yn", r: 1, full: 1 },
  { k: "conditions_details", l: "Give details", t: "ta", r: 1, if: "pr.conditions=Yes", full: 1 },
]};
const CIT_ENTRY = { id: "entry", title: "Entry to Canada: first and most recent", intro: "Check the passport stamps, the COPR and any permits or visitor records the applicant was given at the border.", fields: [
  { k: "first_h", l: "First entry to Canada", t: "h" },
  { k: "first_entry", l: "Date the applicant first entered Canada", t: "d", r: 1, h: "The very first time, even if it was a visit years before becoming a PR." },
  { k: "first_place", l: "Place of first entry (airport or land border)", t: "t", r: 1 },
  { k: "first_status", l: "Status on that first entry", t: "s", r: 1, o: ["Landed as a permanent resident", "Visitor", "Student", "Worker", "Refugee claimant or protected person", "Other"] },
  { k: "first_status_other", l: "Describe the status", t: "t", r: 1, if: "entry.first_status=Other" },
  { k: "last_h", l: "Most recent entry to Canada", t: "h" },
  { k: "last_entry", l: "Date of the most recent entry", t: "d", r: 1, h: "Same as the first entry if the applicant has never left Canada." },
  { k: "last_place", l: "Place of most recent entry", t: "t", r: 1 },
]};
const CIT_PRESENCE = { id: "presence", title: "Physical presence in Canada", intro: "The applicant needs at least 1,095 days in Canada in the 5 years before signing the application. We will run IRCC's physical presence calculator from your answers and the trips you list below.", fields: [
  { k: "sign_date", l: "Planned date to sign and submit the application", t: "d", r: 1 },
  { k: "calc_done", l: "Have you already used IRCC's online physical presence calculator?", t: "yn", r: 1 },
  { k: "calc_days", l: "Days in Canada it showed (eligibility total)", t: "n", r: 1, if: "presence.calc_done=Yes" },
  { k: "absent_yn", l: "Has the applicant left Canada even for one day in the last 5 years (including day trips to the US)?", t: "yn", r: 1, full: 1 },
  { k: "caf", l: "Is the applicant (or their spouse) a member of the Canadian Armed Forces, or a federal / provincial Crown servant posted outside Canada?", t: "yn", r: 1, full: 1, h: "Time abroad in these roles may count as time in Canada." },
  { k: "caf_details", l: "Give details: role, posting and dates", t: "ta", r: 1, if: "presence.caf=Yes", full: 1 },
  { k: "in_canada", l: "Will the applicant be in Canada when the application is sent?", t: "yn", r: 1 },
]};
const CIT_ABSENCES = { id: "absences", title: "Every trip outside Canada (last 5 years)", if: "presence.absent_yn=Yes", intro: "List every absence, newest first, including short trips and cross-border shopping. Match the passport stamps and the CBSA / US travel history.", rep: { min: 1, max: 60, add: "Add a trip" }, fields: [
  { k: "from", l: "Left Canada on", t: "d", r: 1 },
  { k: "to", l: "Returned to Canada on", t: "d", r: 1 },
  { k: "country", l: "Destination country", t: "c", r: 1 },
  { k: "reason", l: "Reason", t: "s", r: 1, o: ["Vacation", "Visiting family", "Work or business", "Study", "Medical", "Family emergency", "Other"] },
  { k: "notes", l: "Notes", t: "t" },
]};
const CIT_ADDRESSES = { id: "addresses", title: "Addresses (last 5 years)", intro: "Every address from today back 5 years, newest first, with no gaps — inside and outside Canada.", rep: { min: 1, max: 20, add: "Add an address" }, fields: [
  { k: "from", l: "From", t: "d", r: 1 },
  { k: "to", l: "To (leave blank if current)", t: "d" },
  { k: "address", l: "Street address and unit", t: "t", r: 1, full: 1 },
  { k: "city", l: "City or town", t: "t", r: 1 },
  { k: "province", l: "Province or state", t: "t", r: 1 },
  { k: "postal", l: "Postal code", t: "t" },
  { k: "country", l: "Country", t: "c", r: 1 },
]};
const CIT_ACTIVITY = { id: "activity", title: "Work and education history (last 5 years)", intro: "Everything from today back 5 years, newest first, with no gaps: jobs, self-employment, studies, homemaking, unemployment, retirement or volunteering.", rep: { min: 1, max: 25, add: "Add another period" }, fields: [
  { k: "from", l: "From", t: "d", r: 1 },
  { k: "to", l: "To (leave blank if current)", t: "d" },
  { k: "type", l: "Activity", t: "s", r: 1, o: ["Employed", "Self-employed", "Studying", "Unemployed", "Homemaker", "Retired", "Volunteer", "Other"] },
  { k: "title", l: "Job title or program of study", t: "t" },
  { k: "org", l: "Employer, business or school name", t: "t" },
  { k: "city", l: "City", t: "t", r: 1 },
  { k: "country", l: "Country", t: "c", r: 1 },
]};
const CIT_TAX = { id: "tax", title: "Income taxes", intro: "An adult must have filed Canadian income taxes for at least 3 years in the 5-year period, if required to under the Income Tax Act.", fields: [
  { k: "sin", l: "Social Insurance Number (SIN)", t: "t", r: 1, h: "Collected only to fill the application; shown to the processing team only." },
  { k: "years", l: "Tax years filed in the last 5 years (e.g. 2021, 2022, 2023, 2024, 2025)", t: "t", r: 1, full: 1 },
  { k: "not_filed", l: "Is there any year in the last 5 years you did not file?", t: "yn", r: 1 },
  { k: "not_filed_why", l: "Which years and why (e.g. no income, not required, outside Canada)", t: "ta", r: 1, if: "tax.not_filed=Yes", full: 1 },
  { k: "cra_consent", l: "Do you agree that IRCC may check your tax filing with the Canada Revenue Agency (asked on the IRCC form)?", t: "yn", r: 1, full: 1 },
]};
const CIT_LANG = { id: "language", title: "Language proof (ages 18 to 54)", intro: "Applicants aged 18 to 54 on the signing date must show English or French at CLB / NCLC level 4 or higher in speaking and listening. Skip if 55 or older.", fields: [
  { k: "age_band", l: "Will the applicant be 18 to 54 on the signing date?", t: "yn", r: 1 },
  { k: "proof", l: "Language proof the applicant will give", t: "s", r: 1, if: "language.age_band=Yes", o: ["CELPIP General or CELPIP General LS", "IELTS General Training", "PTE Core", "TEF Canada / TCF Canada", "Diploma or degree studied in English or French (in Canada or abroad)", "LINC / CLIC certificate at CLB 4 or higher", "Earlier IRCC language proof (e.g. from PR application)", "Don't have proof yet"] },
  { k: "test_date", l: "Test date", t: "d", if: "language.proof=CELPIP General or CELPIP General LS|IELTS General Training|PTE Core|TEF Canada / TCF Canada" },
  { k: "scores", l: "Speaking and listening scores", t: "t", if: "language.proof=CELPIP General or CELPIP General LS|IELTS General Training|PTE Core|TEF Canada / TCF Canada" },
  { k: "school", l: "School, program and years studied", t: "t", if: "language.proof=Diploma or degree studied in English or French (in Canada or abroad)", full: 1 },
  { k: "test_lang", l: "Language for the citizenship test and interview", t: "s", r: 1, if: "language.age_band=Yes", o: ["English", "French"] },
  { k: "test_online", l: "Can the applicant take the test online (computer with webcam, quiet private room, stable internet)?", t: "s", r: 1, if: "language.age_band=Yes", o: ["Yes", "No – needs an in-person test", "Not sure"], h: "The test is online by default: 45 minutes, 20 questions, up to 3 attempts." },
]};
const CIT_PROHIB = { id: "prohib", title: "Prohibitions and background", intro: "These are IRCC's own questions. Answer Yes if it applies in any country, even if the matter was closed or pardoned. A wrong answer can lead to refusal or a 5-year bar.", fields: [
  { k: "charged_now", l: "Is the applicant now charged with, on trial for, or appealing an offence in Canada or outside Canada?", t: "yn", r: 1, full: 1 },
  { k: "charged_now_details", l: "Give details: what, where, when and the outcome", t: "ta", r: 1, if: "prohib.charged_now=Yes", full: 1 },
  { k: "convicted4", l: "In the last 4 years, was the applicant convicted of an offence in Canada or outside Canada (including traffic offences such as impaired driving)?", t: "yn", r: 1, full: 1 },
  { k: "convicted4_details", l: "Give details: what, where, when and the outcome", t: "ta", r: 1, if: "prohib.convicted4=Yes", full: 1 },
  { k: "sentence", l: "Is the applicant now serving a sentence, on probation or on parole, in Canada or outside Canada?", t: "yn", r: 1, full: 1 },
  { k: "sentence_details", l: "Give details: what, where, when and the outcome", t: "ta", r: 1, if: "prohib.sentence=Yes", full: 1 },
  { k: "prison", l: "Has the applicant been in prison, on probation or on parole in the last 4 years?", t: "yn", r: 1, full: 1 },
  { k: "prison_details", l: "Give details: what, where, when and the outcome", t: "ta", r: 1, if: "prohib.prison=Yes", full: 1 },
  { k: "removal", l: "Is the applicant under a removal order (asked by Canadian officials to leave Canada)?", t: "yn", r: 1, full: 1 },
  { k: "removal_details", l: "Give details: what, where, when and the outcome", t: "ta", r: 1, if: "prohib.removal=Yes", full: 1 },
  { k: "inadmiss", l: "Is the applicant the subject of an inadmissibility report, or under investigation for war crimes, crimes against humanity, security or organized crime?", t: "yn", r: 1, full: 1 },
  { k: "inadmiss_details", l: "Give details: what, where, when and the outcome", t: "ta", r: 1, if: "prohib.inadmiss=Yes", full: 1 },
  { k: "revoked", l: "Has the applicant's Canadian citizenship ever been revoked, or been refused because of misrepresentation in the last 5 years?", t: "yn", r: 1, full: 1 },
  { k: "revoked_details", l: "Give details: what, where, when and the outcome", t: "ta", r: 1, if: "prohib.revoked=Yes", full: 1 },
  { k: "lived_abroad", l: "Since age 18, has the applicant lived 183 days or more in a row in another country in the last 4 years?", t: "yn", r: 1, full: 1, h: "Police certificates may be needed from those countries." },
  { k: "abroad_countries", l: "Which countries and dates", t: "ta", r: 1, if: "prohib.lived_abroad=Yes", full: 1 },
]};
const CIT_EXTRA = { id: "cit_extra", title: "Test, ceremony and other choices", fields: [
  { k: "accommodation", l: "Does the applicant need any accommodation for the test, interview or ceremony (disability, medical, hearing, vision)?", t: "yn", r: 1, full: 1 },
  { k: "accommodation_details", l: "What is needed", t: "ta", r: 1, if: "cit_extra.accommodation=Yes", full: 1 },
  { k: "oath", l: "Preference at the ceremony", t: "s", r: 1, o: ["Swear the oath", "Make a solemn affirmation", "No preference"] },
  { k: "virtual", l: "Ceremony format preferred", t: "s", r: 1, o: ["Virtual (online)", "In person", "Either"] },
  { k: "elections", l: "Do you agree to IRCC sharing your name, address, sex and date of birth with Elections Canada to add you to the National Register of Electors (adults only)?", t: "yn", r: 1, full: 1 },
]};
const CIT_CONTACT = { ...CONTACT_IN, fields: CONTACT_IN.fields.filter((f) => f.k !== "home_addr") };
const CIT_END = [ref("extra"), ref("declare")];

const D_CIT_ID = [
  { k: "pr_doc", l: "Confirmation of Permanent Residence (COPR) or Record of Landing (IMM 1000), both sides", r: 1, if: "pr.pr_doc=COPR (IMM 5292 / IMM 5688)|Record of Landing (IMM 1000)" },
  { k: "pr_card", l: "PR card, front and back", r: 1, if: "pr.card_yn=Yes" },
  { k: "passports", l: "Every passport and travel document held in the last 5 years: bio page and every page with a stamp or visa", r: 1, h: "Include expired passports. IRCC checks the stamps against the trips you listed." },
  { k: "ids", l: "Two pieces of personal ID, one with a photo (driver's licence, provincial health card, provincial ID)", r: 1, h: "Must show the applicant's name and date of birth." },
  { k: "photo", l: "Citizenship photos", r: 1, h: "Digital photo for online applications; two printed citizenship-spec photos for paper. We will check the specs." },
  { k: "name_proof", l: "Legal name change documents (marriage certificate, divorce decree, name change certificate)", r: 1, if: "personal.name_change=Yes" },
  { k: "pre_pr", l: "Permits or visitor records for the time in Canada before PR", r: 1, if: "pr.pre_pr_yn=Yes" },
  { k: "calculator", l: "Physical presence calculator printout, if you already have one", if: "presence.calc_done=Yes" },
  { k: "travel_history", l: "Travel history records (CBSA / US CBP I-94 travel history), if you have them", if: "presence.absent_yn=Yes" },
  { k: "caf_proof", l: "Proof of Canadian Armed Forces or Crown service abroad", r: 1, if: "presence.caf=Yes" },
];
const D_CIT_BACK = [
  { k: "court", l: "Court records, charges, sentence and proof the sentence was completed", r: 1, if: "prohib.charged_now=Yes" },
  { k: "court4", l: "Court records for any conviction in the last 4 years", r: 1, if: "prohib.convicted4=Yes" },
  { k: "probation", l: "Probation or parole papers", r: 1, if: "prohib.sentence=Yes" },
  { k: "removal_docs", l: "Removal order or CBSA / IRCC letters", r: 1, if: "prohib.removal=Yes" },
  { ...D_POLICE, l: "Police certificates from every country lived in 183+ days in a row in the last 4 years", if: "prohib.lived_abroad=Yes" },
];

/* ---------- Citizenship – adult (18+), CIT 0002 ---------- */
const CIT_ADULT = {
  key: "cit-adult",
  name: "Canadian citizenship – adult (18 and over)",
  intro: "This form collects everything needed to prepare an application for Canadian citizenship for an adult permanent resident (CIT 0002) and the supporting documents: PR status, physical presence (1,095 days in the last 5 years), addresses, work and education, taxes, language proof and IRCC's prohibition questions. Answer truthfully and completely. Wrong or missing information can lead to refusal or a finding of misrepresentation.",
  sections: [CIT_ABOUT(false), CIT_PERSONAL, CIT_PR, CIT_ENTRY, CIT_PRESENCE, CIT_ABSENCES, CIT_CONTACT, CIT_ADDRESSES, CIT_ACTIVITY, CIT_TAX, CIT_LANG, CIT_PROHIB, CIT_EXTRA, ...CIT_END],
  docs: docsOf(D_CIT_ID, [
    { k: "lang_proof", l: "Language proof: test result, diploma / transcript, or LINC / CLIC certificate", r: 1, if: "language.age_band=Yes&language.proof!=Don't have proof yet" },
    { k: "noa", l: "Notices of Assessment (NOA) from CRA for the years filed", h: "Not required by IRCC, but helps us check the tax years." },
  ], D_CIT_BACK, D_OTHER),
};

/* ---------- Citizenship – minor (under 18), CIT 0003 ---------- */
const CIT_MINOR = {
  key: "cit-minor",
  name: "Canadian citizenship – minor (under 18)",
  intro: "This form collects what is needed to apply for Canadian citizenship for a child under 18 who is a permanent resident (CIT 0003). A parent or legal guardian fills it. The child doesn't need 1,095 days, language proof or the test, but a parent must be a Canadian citizen or apply at the same time.",
  sections: [
    CIT_ABOUT(true), CIT_PERSONAL, CIT_PR, CIT_ENTRY,
    { id: "parents", title: "Parents and guardians", fields: [
      { k: "p1_name", l: "Parent 1 full name", t: "t", r: 1 },
      { k: "p1_status", l: "Parent 1 status", t: "s", r: 1, o: ["Canadian citizen", "Applying for citizenship at the same time", "Permanent resident (not applying)", "Not in Canada / other"] },
      { k: "p1_uci", l: "Parent 1 UCI or citizenship certificate number", t: "t" },
      { k: "p2_name", l: "Parent 2 full name", t: "t" },
      { k: "p2_status", l: "Parent 2 status", t: "s", o: ["Canadian citizen", "Applying for citizenship at the same time", "Permanent resident (not applying)", "Not in Canada / other", "Deceased"] },
      { k: "p2_uci", l: "Parent 2 UCI or citizenship certificate number", t: "t" },
      { k: "guardian_yn", l: "Is the person applying for the child a legal guardian rather than a parent?", t: "yn", r: 1, full: 1 },
      { k: "custody_yn", l: "Is there a custody order or agreement for the child?", t: "yn", r: 1 },
    ]},
    { id: "presence", title: "Time in Canada", fields: [
      { k: "absent_yn", l: "Has the child left Canada in the last 5 years?", t: "yn", r: 1, full: 1 },
      { k: "in_canada", l: "Will the child be in Canada when the application is sent?", t: "yn", r: 1 },
    ]},
    CIT_ABSENCES, CIT_CONTACT, CIT_ADDRESSES,
    { ...CIT_PROHIB, fields: CIT_PROHIB.fields.filter((f) => !/^lived_abroad|^abroad_countries/.test(f.k)) },
    { id: "cit_extra", title: "Ceremony", intro: "Children 14 and over take the oath at the ceremony.", fields: CIT_EXTRA.fields.filter((f) => /^accommodation|^virtual/.test(f.k)) },
    ...CIT_END,
  ],
  docs: docsOf(D_CIT_ID.filter((d) => !["calculator", "caf_proof"].includes(d.k)).map((d) => d.k === "ids" ? { ...d, l: "One piece of the child's ID (health card, school record or birth certificate)" } : d), [
    { k: "birth_cert", l: "Child's birth certificate naming the parents", r: 1 },
    { k: "parent_cit", l: "Proof the parent is a Canadian citizen (citizenship certificate or Canadian passport), unless applying together", r: 1, if: "parents.p1_status=Canadian citizen" },
    { k: "guardian", l: "Proof of legal guardianship", r: 1, if: "parents.guardian_yn=Yes" },
    { k: "custody", l: "Custody order or agreement", r: 1, if: "parents.custody_yn=Yes" },
  ], D_CIT_BACK.filter((d) => d.k !== "police"), D_OTHER),
};

/* ---------- C11: business owners seeking only temporary residence [R205(a) – C11] ----------
   Follows IRCC's program delivery instructions "Business owners seeking only temporary residence – [R205(a) – C11]"
   (updated May 27, 2025): the owner controls at least 51% of the business; the work is temporary (normally no more
   than 18 months) with a plan to leave; support funds of at least LICO for the family size for 18 months, kept
   separate from the business funds, whose provenance must be shown; and the work brings a significant economic,
   social or cultural benefit to Canadians or permanent residents (business plan with concrete start-up steps,
   location, product, finances, marketing, customers, jobs at median wage or higher, the owner's own skills).
   The owner (as employer) submits the offer in the IRCC Employer Portal under "C11 – Business Owner – Temporary
   Purpose" and pays the $230 employer compliance fee before the work permit application (R303.1). Self-employed
   owners use the NOC of their real duties; entrepreneurs who hire non-family staff use NOC 88888 "Entrepreneur".
   Owners who want permanent residence belong under C60 (provincial business candidates) instead, and C11 work
   does not count as Canadian Experience Class experience. Inside Canada the form adds who-may-apply-in-Canada
   (R199) and current status; outside Canada it adds the port-of-entry option for visa-exempt travellers. */
const C11_STAGE = ["Start a new business in Canada", "Buy an existing Canadian business", "Run a Canadian business I already own", "Open a Canadian branch or subsidiary of my business abroad"];
const C11_NEW = "biz.stage=Start a new business in Canada";
const C11_BUY = "biz.stage=Buy an existing Canadian business";
const C11_OWNED = "biz.stage=Run a Canadian business I already own|Buy an existing Canadian business";
const C11_BIZ = { id: "biz", title: "The business in Canada", intro: "Tell us about the business you will own and run. IRCC looks at where it is, what it sells, and why Canadians in that area need it.", fields: [
  { k: "stage", l: "What will you do?", t: "s", r: 1, full: 1, o: C11_STAGE },
  { k: "legal_name", l: "Legal name of the Canadian business", t: "t", r: 1, h: "If it isn't registered yet, write the name you plan to register." },
  { k: "op_name", l: "Operating (trade) name, if different", t: "t" },
  { k: "structure", l: "Business structure", t: "s", r: 1, o: ["Sole proprietorship", "Partnership", "Provincial corporation", "Federal corporation", "Not registered yet", "Not sure"] },
  { k: "reg_no", l: "Incorporation or registration number and date", t: "t", if: "biz.structure=Sole proprietorship|Partnership|Provincial corporation|Federal corporation" },
  { k: "bn", l: "CRA business number (BN), if it has one", t: "t", if: "biz.structure=Sole proprietorship|Partnership|Provincial corporation|Federal corporation", h: "9 digits. Also give the GST/HST account if registered." },
  { k: "addr_h", l: "Where the business will operate", t: "h" },
  { k: "address", l: "Business address (or the area you are looking at)", t: "ta", r: 1, full: 1 },
  { k: "city", l: "City or town", t: "t", r: 1 },
  { k: "province", l: "Province or territory", t: "s", r: 1, o: PROVINCES, h: "Quebec-destined self-employed or entrepreneurs with a Quebec selection certificate (CSQ) go under C60, not C11." },
  { k: "area", l: "Type of area", t: "s", r: 1, o: ["Large city", "Small city or town", "Rural or remote area", "Seasonal or resort area"] },
  { k: "premises", l: "Business premises", t: "s", r: 1, o: ["Lease signed", "Lease being negotiated", "Buying the property", "Already owned", "Home-based", "Not found yet"] },
  { k: "premises_details", l: "Address, landlord or seller, and monthly rent or price", t: "t", if: "biz.premises=Lease signed|Lease being negotiated|Buying the property|Already owned", full: 1 },
  { k: "what_h", l: "What the business does", t: "h" },
  { k: "industry", l: "Industry or sector", t: "t", r: 1, h: "For example: trucking, restaurant, IT services, tourism, farming, construction, retail." },
  { k: "description", l: "Describe the business: what it sells or does, and to whom", t: "ta", r: 1, full: 1 },
  { k: "website", l: "Website or social media pages, if any", t: "t" },
  { k: "season", l: "Does the business run all year or only in a season?", t: "s", r: 1, o: ["Seasonal", "Year-round"], h: "Seasonal businesses (lodges, guiding, tree planting) are easier to show as temporary. Year-round businesses need a clear exit plan." },
  { k: "season_months", l: "Which months does it operate?", t: "t", r: 1, if: "biz.season=Seasonal" },
  { k: "franchise", l: "Is it a franchise?", t: "yn", r: 1 },
  { k: "franchise_name", l: "Franchise brand, franchisor, and how many outlets of the same brand are within 25 km", t: "t", r: 1, if: "biz.franchise=Yes", full: 1, h: "IRCC may accept the only franchise in a town but not one of many in a small radius." },
  { k: "buy_h", l: "Buying or already running a business", t: "h", if: C11_OWNED },
  { k: "since", l: "Date you bought it (or will take possession)", t: "d", r: 1, if: C11_OWNED },
  { k: "price", l: "Purchase price (CAD)", t: "n", r: 1, if: C11_BUY },
  { k: "seller", l: "Seller's name and why they are selling", t: "t", if: C11_BUY, full: 1 },
  { k: "staff_now", l: "Number of employees the business has now", t: "n", if: C11_OWNED },
  { k: "revenue", l: "Annual sales of the business in the last full year (CAD)", t: "n", if: C11_OWNED },
  { k: "licence", l: "Does the business or the work need a licence or permit (municipal business licence, liquor, food safety, trucking authority, trade certificate)?", t: "yn", r: 1, full: 1 },
  { k: "licence_details", l: "Which licences, and the status of each (held, applied, still to apply)", t: "ta", r: 1, if: "biz.licence=Yes", full: 1 },
]};
const C11_OWNERS = { id: "owners", title: "Ownership", intro: "IRCC considers a C11 permit only if you control at least 51% of the business. Partial owners with less than 51% must apply as employees instead.", fields: [
  { k: "pct", l: "Your share of the business (%)", t: "n", r: 1, h: "Must be 51% or more." },
  { k: "how", l: "How you hold it", t: "s", r: 1, o: ["Shares in my own name", "Through a company I own abroad", "As sole proprietor", "As a partner", "Not set up yet"] },
  { k: "others_yn", l: "Does anyone else own part of the business?", t: "yn", r: 1 },
  { k: "others", l: "Each other owner: name, % owned, relationship to you, and status in Canada (citizen, PR, worker, outside Canada)", t: "ta", r: 1, if: "owners.others_yn=Yes", full: 1 },
  { k: "control", l: "Who makes the day-to-day decisions and signs for the business?", t: "t", r: 1, full: 1 },
  { k: "foreign_co", l: "Is the Canadian business connected to a business you own abroad?", t: "yn", r: 1 },
  { k: "foreign_co_details", l: "Name, country, your share, and how the two businesses are connected", t: "ta", r: 1, if: "owners.foreign_co=Yes", full: 1 },
]};
const C11_ROLE = { id: "role", title: "Your work in the business", intro: "IRCC treats self-employed owners (working alone or with family) differently from entrepreneurs who hire staff.", fields: [
  { k: "hire", l: "Will the business hire employees who are not your family members?", t: "yn", r: 1, full: 1, h: "Yes = entrepreneur (NOC 88888, job title 'Entrepreneur'). No = self-employed (NOC of the work you will actually do)." },
  { k: "occupation", l: "The work you will do yourself (job title)", t: "t", r: 1, if: "role.hire=No", h: "For example: long-haul truck driver, hair stylist, welder, software developer." },
  { k: "noc", l: "NOC code for that work, if you know it", t: "t", if: "role.hire=No", h: "5 digits. We will confirm it." },
  { k: "duties", l: "Your main duties in the business", t: "ta", r: 1, full: 1, h: "Running, hiring, buying, sales, and any hands-on work you will do yourself." },
  { k: "hours", l: "Hours per week you will work in the business", t: "n", r: 1 },
  { k: "pay", l: "What you will pay yourself (per month or per year, CAD), if anything", t: "t" },
  { k: "start", l: "Date you want to start working in Canada", t: "d", r: 1 },
  { k: "months", l: "Length of permit you want (months)", t: "n", r: 1, h: "IRCC normally gives no more than 18 months. A longer offer needs a definite plan to hand over the business." },
  { k: "portal_yn", l: "Has the offer of employment already been submitted in the IRCC Employer Portal?", t: "yn", r: 1, full: 1, h: "As owner you are also the employer. The offer uses exemption code 'C11 – Business Owner – Temporary Purpose' and the $230 employer compliance fee must be paid before you apply. We can do this with you." },
  { k: "offer_no", l: "Offer of employment number (A followed by 7 digits)", t: "t", r: 1, if: "role.portal_yn=Yes" },
  { k: "fee_paid", l: "Has the $230 employer compliance fee been paid?", t: "yn", r: 1, if: "role.portal_yn=Yes" },
  { k: "portal_acct", l: "Does the business have an IRCC Employer Portal account?", t: "s", r: 1, if: "role.portal_yn=No", o: ["Yes", "No", "Not sure"] },
]};
const C11_STAFF = { id: "staff", title: "Jobs for Canadians", if: "role.hire=Yes", intro: "IRCC asks whether the number of jobs is significant for the area and whether wages are at the median or higher.", fields: [
  { k: "jobs_now", l: "Canadian citizens or permanent residents employed now", t: "n" },
  { k: "jobs_6", l: "Total jobs for Canadians or PRs within 6 months", t: "n", r: 1 },
  { k: "jobs_18", l: "Total jobs for Canadians or PRs within 18 months", t: "n", r: 1 },
  { k: "positions", l: "Positions, wage per hour and hours for each", t: "ta", r: 1, full: 1, h: "For example: 2 cooks at $19.50/h, 40 h/week; 1 cashier at $17.85/h, 30 h/week." },
  { k: "median", l: "Will every wage be at or above the median wage for that job in the area (Job Bank)?", t: "yn", r: 1, full: 1 },
  { k: "foreign_staff", l: "Will the business hire any temporary foreign workers?", t: "yn", r: 1 },
  { k: "foreign_staff_details", l: "How many, which jobs, and LMIA or other basis", t: "t", r: 1, if: "staff.foreign_staff=Yes", full: 1 },
]};
const C11_FUNDS = { id: "funds", title: "Money: support funds and business funds", intro: "IRCC wants two separate amounts: (1) support funds to live on, at least the low-income cut-off (LICO) for your family size for 18 months (or your stay, if shorter), free of debts; and (2) business funds to set up and run the business, with proof of where the money came from.", fields: [
  { k: "family_size", l: "Family size coming to Canada, including you", t: "n", r: 1 },
  { k: "sup_h", l: "Support funds (for living costs)", t: "h" },
  { k: "support", l: "Support funds available (CAD)", t: "n", r: 1 },
  { k: "support_where", l: "Where these funds are held (bank, country, account type)", t: "t", r: 1, full: 1, h: "Cash in a bank, fixed deposits, stocks or bonds payable to you, bank drafts, or wages from your existing business." },
  { k: "support_free", l: "Are these funds free of loans, debts or other claims?", t: "yn", r: 1 },
  { k: "bus_h", l: "Business funds (separate from support funds)", t: "h" },
  { k: "startup_cost", l: "Total cost to start or buy and run the business for the first year (CAD)", t: "n", r: 1 },
  { k: "invest", l: "Business funds you will invest (CAD)", t: "n", r: 1 },
  { k: "invested", l: "Amount already spent or transferred to the Canadian business (CAD)", t: "n" },
  { k: "source", l: "Where the business funds came from", t: "ta", r: 1, full: 1, h: "Savings from salary or business, sale of property or land, loan, gift from family, investor. IRCC needs proof of provenance for every source." },
  { k: "loan_yn", l: "Is any part of the money borrowed?", t: "yn", r: 1 },
  { k: "loan", l: "Lender, amount, interest, repayment terms and security", t: "ta", r: 1, if: "funds.loan_yn=Yes", full: 1 },
  { k: "gift_yn", l: "Is any part a gift from a family member?", t: "yn", r: 1 },
  { k: "gift", l: "Who gave it, how much, and their source of money", t: "t", r: 1, if: "funds.gift_yn=Yes", full: 1 },
  { k: "cdn_account", l: "Does the business have a Canadian business bank account?", t: "yn", r: 1 },
  { k: "self_fund", l: "Can the business pay its costs from your funds until it earns money, or does it need sales from day one?", t: "s", r: 1, full: 1, o: ["My funds cover all costs for the first year", "My funds cover the first few months", "It needs sales from the start", "Not sure"] },
]};
const C11_PLAN = { id: "plan", title: "Business plan and benefit to Canada", intro: "IRCC must be satisfied the business brings a significant economic, social or cultural benefit to Canadians or permanent residents. A market study alone isn't enough: show the concrete steps to get started.", fields: [
  { k: "has_plan", l: "Do you have a written business plan?", t: "s", r: 1, o: ["Yes, ready", "Draft only", "No – please prepare it from my answers"] },
  { k: "need", l: "Why do people in this area need this business? What is missing or hard to get locally today?", t: "ta", r: 1, full: 1, h: "IRCC's example: a store in a crowded big-city market may not qualify; one in a rural area 20 km from the nearest grocery store may." },
  { k: "competition", l: "Similar businesses nearby (names and distance)", t: "ta", r: 1, full: 1 },
  { k: "customers", l: "Who your customers will be, and how many you expect in the first year", t: "ta", r: 1, full: 1 },
  { k: "contracts", l: "Do you have any signed contracts, purchase orders, letters of intent or supplier agreements?", t: "yn", r: 1, full: 1 },
  { k: "contracts_details", l: "List them (party, what, value)", t: "ta", r: 1, if: "plan.contracts=Yes", full: 1 },
  { k: "product", l: "Products or supplies: made in Canada or imported? Any import costs or duties?", t: "ta", full: 1 },
  { k: "marketing", l: "How you will find customers (marketing, cost, any marketing contracts)", t: "ta", r: 1, full: 1 },
  { k: "steps", l: "Steps already taken to set up the business (registration, lease, equipment, licences, bank account, visits)", t: "ta", r: 1, full: 1 },
  { k: "next", l: "Steps still to do in the first 3 months after you arrive, with dates", t: "ta", r: 1, full: 1 },
  { k: "sales_y1", l: "Expected sales in the first 12 months (CAD)", t: "n" },
  { k: "benefit", l: "Other benefits to Canada (exports, new technology, training Canadians, regional or remote development, keeping jobs that would otherwise be lost)", t: "ta", full: 1 },
  { k: "visit_yn", l: "Have you visited Canada to research or set up the business (exploratory visit)?", t: "yn", r: 1 },
  { k: "visit_details", l: "Dates, places and people or organizations you met", t: "ta", r: 1, if: "plan.visit_yn=Yes", full: 1 },
]};
const C11_BG = { id: "bizbg", title: "Your business background", intro: "IRCC checks whether you have the skills, experience and language to set up and run this business.", fields: [
  { k: "own_yn", l: "Do you own or have you owned a business before?", t: "yn", r: 1 },
  { k: "own", l: "Each business: name, country, industry, your share, years, staff and yearly sales", t: "ta", r: 1, if: "bizbg.own_yn=Yes", full: 1 },
  { k: "continue", l: "Will that business keep running while you are in Canada? Who will manage it?", t: "ta", if: "bizbg.own_yn=Yes", full: 1 },
  { k: "industry_years", l: "Years of experience in this industry", t: "n", r: 1 },
  { k: "industry_exp", l: "Where and how you gained that experience", t: "ta", r: 1, full: 1 },
  { k: "edu_rel", l: "Does your education or training relate to the business?", t: "s", r: 1, o: ["Yes", "Partly", "No"] },
  { k: "training", l: "Other training (food safety, workplace hazard, trade certificates, driving licence class)", t: "t", full: 1 },
  { k: "english", l: "Your English or French level for running the business", t: "s", r: 1, o: ["Fluent", "Good", "Basic", "Very little"] },
]};
const C11_TEMP = { id: "temp", title: "Temporary stay and your plan to leave", intro: "C11 is only for owners who want a temporary stay. IRCC must be satisfied you will leave Canada at the end of the permit.", fields: [
  { k: "exit", l: "What happens to the business when your permit ends?", t: "s", r: 1, full: 1, o: ["I hire a manager and return home", "I sell the business", "Seasonal: I come back only for the season each year", "The business ends (a project or contract)", "Other"] },
  { k: "exit_details", l: "Describe the exit plan: who takes over, by when, and how you will run it from abroad", t: "ta", r: 1, full: 1 },
  { k: "ties", l: "Your ties outside Canada (home, property, family staying back, business or job to return to)", t: "ta", r: 1, full: 1 },
  { k: "pr_plan", l: "Do you plan to apply for permanent residence in Canada?", t: "s", r: 1, full: 1, o: ["No", "Yes, through a provincial entrepreneur program", "Yes, another way", "Not sure"], h: "Be honest. Owners seeking permanent residence are assessed under C60 (provincially supported business candidates) instead of C11, and C11 work does not count for the Canadian Experience Class." },
  { k: "pr_details", l: "Which program and how far along you are (registration, invitation, nomination, file number)", t: "ta", r: 1, if: "temp.pr_plan=Yes, through a provincial entrepreneur program|Yes, another way", full: 1 },
  { k: "prev_c11", l: "Have you held a C11 or other business owner work permit before?", t: "yn", r: 1 },
  { k: "prev_c11_details", l: "Dates of each permit, and time spent outside Canada between them", t: "ta", r: 1, if: "temp.prev_c11=Yes", full: 1, h: "Repeated permits with no break can be refused as de facto residence." },
]};
const C11_FAMILY = { id: "famcome", title: "Family coming with you", fields: [
  { k: "spouse", l: "Will your spouse or common-law partner come to Canada?", t: "yn", r: 1, if: "marital.status=Married|Common-law" },
  { k: "spouse_plan", l: "What will your spouse or partner do in Canada?", t: "s", r: 1, if: "famcome.spouse=Yes", o: ["Visit only", "Work (open work permit, if eligible)", "Work in the business", "Study", "Not decided"], h: "Spousal open work permits now depend on the principal's occupation and permit length. We will check eligibility." },
  { k: "kids", l: "Will any of your children come with you?", t: "yn", r: 1 },
  { k: "kids_details", l: "Each child: name, age, and school grade they will join", t: "ta", r: 1, if: "famcome.kids=Yes", full: 1 },
]};
const C11_SECTIONS = [C11_BIZ, C11_OWNERS, C11_ROLE, C11_STAFF, C11_FUNDS, C11_PLAN, C11_BG, C11_TEMP, C11_FAMILY];
/* Complete document checklist. Business documents first (the C11 case), then identity, status and background. */
const D_C11 = [
  { k: "offer_confirm", l: "Employer Portal offer of employment confirmation, code C11 – Business Owner – Temporary Purpose (shows the A-number)", r: 1, if: "role.portal_yn=Yes", h: "If it isn't submitted yet, we prepare it with you and add it later." },
  { k: "fee_receipt", l: "Receipt for the $230 employer compliance fee", r: 1, if: "role.fee_paid=Yes" },
  { k: "business_plan", l: "Business plan (with start-up steps, location, product, costs, marketing, customers, hiring and 18-month cash flow)", r: 1, if: "plan.has_plan=Yes, ready|Draft only", h: "If you don't have one, we prepare it from your answers." },
  { k: "registration", l: "Business registration: articles or certificate of incorporation, or provincial registration for a sole proprietorship or partnership", r: 1, if: "biz.structure=Sole proprietorship|Partnership|Provincial corporation|Federal corporation" },
  { k: "ownership", l: "Proof of ownership: share register or share certificates, shareholders' or partnership agreement, showing your 51% or more", r: 1, if: "biz.structure=Partnership|Provincial corporation|Federal corporation" },
  { k: "cra", l: "CRA business number confirmation and GST/HST registration", if: "biz.structure=Sole proprietorship|Partnership|Provincial corporation|Federal corporation" },
  { k: "foreign_co", l: "Documents of the related business abroad (registration, shareholding, letter about the Canadian branch)", r: 1, if: "owners.foreign_co=Yes" },
  { k: "purchase", l: "Purchase agreement (or signed letter of intent) for the business, with the price and closing date", r: 1, if: C11_BUY },
  { k: "target_fin", l: "Financial statements and tax returns of the business being bought or already owned (last 3 years)", r: 1, if: C11_OWNED },
  { k: "valuation", l: "Business valuation or broker report", if: C11_BUY },
  { k: "lease", l: "Lease, offer to lease, or property purchase papers for the business premises", r: 1, if: "biz.premises=Lease signed|Lease being negotiated|Buying the property|Already owned" },
  { k: "franchise", l: "Franchise agreement or franchisor approval letter, and franchise disclosure document", r: 1, if: "biz.franchise=Yes" },
  { k: "licences", l: "Business licences and permits (municipal licence, liquor, food, trucking authority, etc.) or the applications for them", if: "biz.licence=Yes" },
  { k: "support_funds", l: "Proof of support funds: bank statements for the last 6 months, fixed deposits, investments, in your name", r: 1, h: "At least LICO for your family size for 18 months, separate from the business funds." },
  { k: "business_funds", l: "Proof of business funds: business or personal bank statements, investment certificates", r: 1 },
  { k: "provenance", l: "Proof of where the business funds came from: salary or business income records, sale deed of property, gift deed with the giver's bank statement, loan sanction letter", r: 1 },
  { k: "loan", l: "Loan agreement or sanction letter, and repayment schedule", r: 1, if: "funds.loan_yn=Yes" },
  { k: "gift", l: "Gift deed or letter, relationship proof, and the giver's bank statements and income proof", r: 1, if: "funds.gift_yn=Yes" },
  { k: "transfers", l: "Proof of money already sent or spent on the Canadian business (wire receipts, invoices, receipts)", if: "funds.cdn_account=Yes" },
  { k: "cdn_bank", l: "Canadian business bank account statement or account opening letter", if: "funds.cdn_account=Yes" },
  { k: "contracts", l: "Signed contracts, purchase orders, letters of intent, supplier or customer agreements", r: 1, if: "plan.contracts=Yes" },
  { k: "market", l: "Market research, quotes for equipment and fit-out, and letters of support from the local community or municipality" },
  { k: "hiring", l: "Hiring plan: job descriptions with wages, job ads, or contracts of staff already hired", if: "role.hire=Yes" },
  { k: "payroll", l: "Payroll records, T4 summary or ROE showing current Canadian employees", if: "staff.jobs_now" },
  { k: "visit", l: "Proof of the exploratory visit (travel stamps, meeting notes, emails with brokers, landlords, municipality)", if: "plan.visit_yn=Yes" },
  { k: "own_biz", l: "Your business abroad: registration, tax or GST/VAT returns and financial statements for the last 3 years, and business bank statements", r: 1, if: "bizbg.own_yn=Yes" },
  { k: "itr", l: "Your personal income tax returns for the last 3 years", r: 1 },
  { k: "resume", l: "Resume (CV) showing your business and industry experience", r: 1 },
  ...eduSlot({ k: "education", r: 1 }),
  { k: "experience", l: "Experience letters for work in the same industry (title, dates, duties, salary, on letterhead)" },
  { k: "training", l: "Training and trade certificates, driving licence or other qualifications for the work" },
  { k: "language", l: "English or French test results", if: "language.test_yn=Yes" },
  { k: "exit_plan", l: "Exit or transition plan letter (who will manage or buy the business, and when)", h: "We can draft it from your answers." },
  { k: "ties", l: "Proof of ties outside Canada: property papers, family documents, letter from your business or employer abroad confirming your return", r: 1 },
  { k: "prev_c11", l: "Earlier business owner work permits and proof of time spent outside Canada between them", r: 1, if: "temp.prev_c11=Yes" },
  { k: "pr_docs", l: "Provincial entrepreneur registration, invitation or nomination letters", if: "temp.pr_plan=Yes, through a provincial entrepreneur program" },
  { k: "kids_docs", l: "Children's birth certificates naming both parents, passports, and school records", r: 1, if: "famcome.kids=Yes" },
];
const C11_INTRO = (where) => `For business owners (entrepreneurs or self-employed) who want to run their own business in Canada for a temporary period without an LMIA, under exemption code C11 [R205(a)]. This form collects everything for the work permit application ${where} and the supporting documents IRCC expects: ownership of at least 51%, support funds separate from business funds, a business plan showing a significant benefit to Canadians, and a plan to leave Canada when the permit ends (normally 18 months at most). Answer every question truthfully and completely. Wrong or missing information can lead to a refusal or a finding of misrepresentation.`;
const C11_OUT = {
  key: "c11-out",
  name: "Work permit – C11 business owner (outside Canada)",
  intro: C11_INTRO("from outside Canada (IMM 1295 and the Family Information form)"),
  sections: [
    ...OUT_HEAD([
      { k: "route", l: "How will the application be made?", t: "s", r: 1, full: 1, o: ["Online to IRCC (needed for visa-required countries)", "At a Canadian port of entry (visa-exempt travellers only, e.g. US citizens)", "Not sure – advise me"], h: "IRCC encourages even visa-exempt owners to apply online because C11 cases are complex." },
    ]),
    ...C11_SECTIONS,
    ...OUT_TAIL, ...END,
  ],
  docs: docsOf(D_OUT, D_C11, [
    D_POLICE,
    { k: "ime", l: "Immigration medical exam confirmation (IMM 1017 or eMedical information sheet), if done", if: "background.medical12=Yes", h: "Needed if you lived 6 months or more in the last year in a country where IRCC requires a medical exam." },
  ], D_TRAVEL, D_FAMILY, D_BACK, D_OTHER),
};
const C11_ELIG = { id: "elig", title: "Applying from inside Canada", intro: "Most people must apply for a C11 permit from outside Canada. Visitors can no longer apply for a work permit from inside Canada. You can apply from inside if one of these applies to you (IRPR 199).", fields: [
  { k: "basis", l: "Why can you apply from inside Canada?", t: "s", r: 1, full: 1, o: ["I hold a valid work permit", "I hold a valid study permit", "I'm on maintained status (applied to extend before my permit expired)", "My spouse, partner or parent holds a valid work or study permit", "I hold a temporary resident permit valid for 6 months or more", "I'm extending a C11 permit I already hold", "I'm a visitor", "Other", "Not sure"] },
  { k: "basis_other", l: "Explain", t: "ta", r: 1, if: "elig.basis=Other", full: 1 },
  { k: "visitor_note", l: "As a visitor you will most likely need to apply from outside Canada. Continue anyway and we will advise you; your answers carry over.", t: "h", if: "elig.basis=I'm a visitor|Not sure" },
  { k: "family_permit", l: "Family member's name, relationship, permit type, number and expiry", t: "t", r: 1, if: "elig.basis=My spouse, partner or parent holds a valid work or study permit", full: 1 },
  { k: "working", l: "Are you working in Canada now?", t: "yn", r: 1 },
  { k: "employer", l: "Current employer, job title and since when", t: "t", r: 1, if: "elig.working=Yes", full: 1 },
  { k: "matches", l: "Has your work or study always matched the conditions on your permit?", t: "yn", r: 1, full: 1 },
  { k: "matches_details", l: "Explain what was different", t: "ta", r: 1, if: "elig.matches=No", full: 1 },
  { k: "worked_biz", l: "Have you already worked in the business you own (beyond setting it up) without a permit that allows it?", t: "yn", r: 1, full: 1, h: "Running your own business needs a permit that allows it. Tell us honestly so we can advise you." },
  { k: "worked_biz_details", l: "What you did and when", t: "ta", r: 1, if: "elig.worked_biz=Yes", full: 1 },
]};
const C11_EXT = { id: "c11ext", title: "Extending your C11 permit", if: "elig.basis=I'm extending a C11 permit I already hold", intro: "IRCC must see that the last period brought significant benefits, that the next period will too, and that you still plan to leave.", fields: [
  { k: "done", l: "What the business achieved on your current permit (jobs created, sales, investments, milestones)", t: "ta", r: 1, full: 1 },
  { k: "why_more", l: "Why you need more time (delays, illness, unable to find a manager, etc.)", t: "ta", r: 1, full: 1 },
  { k: "efforts", l: "What you did to carry out the business plan and the exit plan", t: "ta", r: 1, full: 1 },
  { k: "outside", l: "Time you spent outside Canada during the current permit", t: "t", full: 1 },
]};
const C11_IN = {
  key: "c11-in",
  name: "Work permit – C11 business owner (inside Canada)",
  intro: C11_INTRO("from inside Canada (IMM 5710 and the Family Information form)") + " Apply before your current status expires.",
  sections: [
    ...IN_HEAD(),
    C11_ELIG, C11_EXT,
    ...C11_SECTIONS,
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "family_permit", l: "Your spouse, partner or parent's permit and proof of relationship", r: 1, if: "elig.basis=My spouse, partner or parent holds a valid work or study permit" },
    { k: "pay", l: "Recent pay stubs and T4s from your Canadian jobs", if: "elig.working=Yes" },
    { k: "c11_results", l: "Proof of what the business achieved on the current permit: financial statements, payroll, T4 summary, tax filings", r: 1, if: "elig.basis=I'm extending a C11 permit I already hold" },
  ], D_C11, D_FAMILY, D_BACK, D_OTHER),
};

/* ---------- C16: Francophone Mobility (Mobilité francophone) [R205(c) – C16] ----------
   Follows IRCC's program delivery instructions "Francophone mobility – [R205(c) – C16] – Canadian interests –
   International Mobility Program" and the applicant pages "Francophone Mobility work permit: Check if you can apply"
   (modified 2026-04-20) and "How to apply" (modified 2026-04-21). For applications on or after June 15, 2023:
   general work permit requirements (R200); destined to live and work in a province or territory outside Quebec;
   French speaking and listening at CLB / NCLC 5 or higher (TEF Canada or TCF Canada speaking and listening results,
   a transcript or official completion letter from a French-language college or university program, or other proof of
   education in French; reading and writing aren't needed); a job offer in any TEER 0 to 5 occupation except primary
   agriculture jobs in TEER 4 or 5. The language of work doesn't have to be French. The employer submits the offer in
   the IRCC Employer Portal under code C16 (Mobilité Francophone), pays the $230 employer compliance fee and gives the
   worker the offer of employment number (A + 7 digits). Applying from inside Canada follows R199 (visitors no longer
   can). Spouses get an open work permit only in the occupations IRCC lists for C41. */
const C16_PROVINCES = PROVINCES.filter((p) => p !== "Quebec");
const C16_PROOF = ["TEF Canada", "TCF Canada", "French-language college or university program (transcript or completion letter)", "Other education in French (school taught in French)", "Not tested yet"];
const C16_TEST = "french.proof=TEF Canada|TCF Canada";
const C16_EDU = "french.proof=French-language college or university program (transcript or completion letter)|Other education in French (school taught in French)";
const C16_NCLC = ["NCLC 10 or higher", "NCLC 9", "NCLC 8", "NCLC 7", "NCLC 6", "NCLC 5", "NCLC 4 or lower", "Not sure"];
const C16_FRENCH = { id: "french", title: "Your French (speaking and listening)", intro: "Francophone Mobility needs French speaking and listening at NCLC level 5 or higher. Reading and writing are not assessed. The job itself does not have to be in French. Copy the scores exactly from the test report.", fields: [
  { k: "proof", l: "How will you prove your French?", t: "s", r: 1, full: 1, o: C16_PROOF, h: "A TEF Canada or TCF Canada result is the clearest proof. Education in French is also accepted. Other tests (DELF, DALF, TEF for studies) are not on IRCC's list." },
  { k: "book_note", l: "Book a TEF Canada or TCF Canada test, speaking and listening at least. Continue the form; we will add the results when you have them.", t: "h", if: "french.proof=Not tested yet" },
  { k: "booked", l: "Test booked for (date and centre), if booked", t: "t", if: "french.proof=Not tested yet", full: 1 },
  { k: "test_h", l: "Test result", t: "h", if: C16_TEST },
  { k: "test_date", l: "Test date", t: "d", r: 1, if: C16_TEST, h: "IRCC treats results as valid for 2 years from the test date." },
  { k: "test_no", l: "Candidate or registration number on the report", t: "t", r: 1, if: C16_TEST },
  { k: "test_centre", l: "Test centre and city", t: "t", if: C16_TEST },
  { k: "listen", l: "Listening (compréhension de l'oral) score", t: "n", r: 1, if: C16_TEST },
  { k: "speak", l: "Speaking (expression orale) score", t: "n", r: 1, if: C16_TEST },
  { k: "read", l: "Reading score (if taken)", t: "n", if: C16_TEST },
  { k: "write", l: "Writing score (if taken)", t: "n", if: C16_TEST },
  { k: "listen_nclc", l: "Listening level (NCLC)", t: "s", r: 1, if: C16_TEST, o: C16_NCLC, h: "Leave 'Not sure' and we will convert the score." },
  { k: "speak_nclc", l: "Speaking level (NCLC)", t: "s", r: 1, if: C16_TEST, o: C16_NCLC },
  { k: "edu_h", l: "Education in French", t: "h", if: C16_EDU },
  { k: "edu_school", l: "School, college or university, and city / country", t: "t", r: 1, if: C16_EDU, full: 1 },
  { k: "edu_program", l: "Program or level of study", t: "t", r: 1, if: C16_EDU },
  { k: "edu_from", l: "From", t: "d", r: 1, if: C16_EDU },
  { k: "edu_to", l: "To (or expected)", t: "d", r: 1, if: C16_EDU },
  { k: "edu_completed", l: "Did you complete the program?", t: "yn", r: 1, if: C16_EDU },
  { k: "edu_letter", l: "Can the school give a letter confirming teaching was in French?", t: "s", r: 1, if: C16_EDU, o: ["Yes, I have it", "Yes, I can ask for it", "No", "Not sure"], full: 1 },
  { k: "first_lang", l: "Is French your first language, or an official language of your country?", t: "yn", r: 1, full: 1 },
  { k: "where_learned", l: "Where and how you learned French, and how you use it now", t: "ta", r: 1, full: 1, h: "Officers can test French at an interview or at the border. Answer in your own words." },
  { k: "other_c16", l: "Has anyone (you or another person) used a French test result or certificate for you that you did not take yourself?", t: "yn", r: 1, full: 1, h: "Tell us honestly. A false language document is misrepresentation and can bar you for 5 years." },
]};
const C16_JOB = { id: "job", title: "The job offer", intro: "Your employer must submit the offer in the IRCC Employer Portal under code C16 – Mobilité Francophone, pay the $230 employer compliance fee and give you the offer of employment number. Copy the details from the signed offer.", fields: [
  { k: "portal_yn", l: "Has the employer already submitted the offer in the IRCC Employer Portal?", t: "s", r: 1, full: 1, o: ["Yes, I have the offer number", "Not yet", "Not sure"], h: "You can't apply until you have the offer number. We can guide your employer through it." },
  { k: "offer_no", l: "Offer of employment number", t: "t", r: 1, if: "job.portal_yn=Yes, I have the offer number", h: "A followed by 7 digits, e.g. A1234567." },
  { k: "code_ok", l: "Does the offer use code C16 – Mobilité Francophone?", t: "s", r: 1, if: "job.portal_yn=Yes, I have the offer number", o: ["Yes", "No, another code", "Not sure"] },
  { k: "fee_paid", l: "Has the employer paid the $230 compliance fee?", t: "s", r: 1, if: "job.portal_yn=Yes, I have the offer number", o: ["Yes", "No", "Not sure"] },
  { k: "emp_h", l: "Employer", t: "h" },
  { k: "employer", l: "Employer's legal business name", t: "t", r: 1 },
  { k: "trade_name", l: "Operating (trade) name, if different", t: "t" },
  { k: "cra_bn", l: "Employer's CRA business number (9 digits), if you know it", t: "t" },
  { k: "emp_address", l: "Employer's business address", t: "ta", r: 1, full: 1 },
  { k: "emp_contact", l: "Contact person, title, phone and email", t: "t", r: 1, full: 1 },
  { k: "emp_since", l: "Year the business started", t: "n" },
  { k: "emp_staff", l: "Number of employees", t: "n" },
  { k: "emp_rel", l: "Are you related to the owner or a shareholder, or do you (or family) own any part of the business?", t: "yn", r: 1, full: 1, h: "Owners of 51% or more apply under C11, not C16." },
  { k: "emp_rel_details", l: "Explain the relationship or ownership", t: "t", r: 1, if: "job.emp_rel=Yes", full: 1 },
  { k: "job_h", l: "Job", t: "h" },
  { k: "job_title", l: "Job title", t: "t", r: 1 },
  { k: "noc", l: "NOC 2021 code", t: "t", r: 1, h: "5 digits, e.g. 65201. It's on the Employer Portal offer." },
  { k: "teer", l: "TEER category", t: "s", r: 1, o: ["TEER 0", "TEER 1", "TEER 2", "TEER 3", "TEER 4", "TEER 5", "Not sure"], h: "The 2nd digit of the NOC code." },
  { k: "prim_ag", l: "Is it a primary agriculture job (farm, greenhouse, nursery, livestock, harvesting)?", t: "yn", r: 1, full: 1 },
  { k: "ag_note", l: "Primary agriculture jobs in TEER 4 or 5 are not eligible for Francophone Mobility. Continue anyway and we will advise you on other options.", t: "h", if: "job.prim_ag=Yes&job.teer=TEER 4|TEER 5" },
  { k: "province", l: "Province or territory of work", t: "s", r: 1, o: C16_PROVINCES, h: "Jobs in Quebec are not eligible for C16." },
  { k: "city", l: "City or town of work", t: "t", r: 1 },
  { k: "work_address", l: "Work address, if different from the business address", t: "t", full: 1 },
  { k: "live_outside_qc", l: "Will you live outside Quebec too?", t: "yn", r: 1, h: "C16 workers must live and work outside Quebec." },
  { k: "wage", l: "Wage (per hour or per year)", t: "t", r: 1 },
  { k: "hours", l: "Hours per week", t: "n", r: 1 },
  { k: "overtime", l: "Overtime rate and benefits (vacation, health plan)", t: "t", full: 1 },
  { k: "start", l: "Start date", t: "d", r: 1 },
  { k: "end", l: "End date on the offer (or permit length requested)", t: "t", r: 1, h: "C16 permits can be issued for the length of the job offer, up to the passport expiry." },
  { k: "duties", l: "Main duties", t: "ta", r: 1, full: 1 },
  { k: "work_lang", l: "Language(s) used at work", t: "s", r: 1, o: ["English", "French", "English and French", "Other"] },
  { k: "how_found", l: "How did you find this job?", t: "t", r: 1, full: 1 },
  { k: "interview", l: "Were you interviewed for the job? When and how?", t: "t", full: 1 },
  { k: "recruiter", l: "Did a recruiter or agency help you get this job?", t: "yn", r: 1 },
  { k: "recruiter_details", l: "Recruiter's name, company and licence number (if the province licenses recruiters)", t: "t", r: 1, if: "job.recruiter=Yes", full: 1 },
  { k: "fee", l: "Did you or anyone pay money to get this job offer?", t: "yn", r: 1, h: "Employers and recruiters may not charge workers for a job. Tell us honestly." },
  { k: "fee_details", l: "Who was paid, how much and when", t: "t", r: 1, if: "job.fee=Yes", full: 1 },
]};
const C16_QUAL = { ...QUAL, fields: QUAL.fields.filter((f) => f.k !== "family_come") };
const C16_STAY = { id: "stay", title: "Settling in and your plans", intro: "Every work permit applicant must satisfy the officer that they can support themselves until the first pay and will leave Canada if their status ends (R200).", fields: [
  { k: "funds", l: "Money you will have available to settle in Canada (CAD)", t: "n", r: 1, h: "Enough for travel, a first month's rent and living costs until the first pay." },
  { k: "housing", l: "Where will you live? (arranged, with family or friends, looking)", t: "t", r: 1, full: 1 },
  { k: "family_ca", l: "Do you have family in Canada?", t: "yn", r: 1 },
  { k: "family_ca_details", l: "Who, where, and their status in Canada", t: "t", r: 1, if: "stay.family_ca=Yes", full: 1 },
  { k: "ties", l: "Your ties outside Canada (family, property, job or business to return to)", t: "ta", r: 1, full: 1 },
  { k: "pr_plan", l: "Do you plan to apply for permanent residence later?", t: "s", r: 1, o: ["No", "Yes, through Express Entry (French-language category)", "Yes, through a provincial or Francophone community program", "Not sure"], full: 1, h: "Planning PR is allowed (dual intent). Be honest; it must match your other answers." },
  { k: "prev_c16", l: "Have you held a Francophone Mobility (C16) permit before?", t: "yn", r: 1 },
  { k: "prev_c16_details", l: "Permit number, employer and dates", t: "t", r: 1, if: "stay.prev_c16=Yes", full: 1 },
  { k: "family_come", l: "Will your spouse or children come with you or apply for permits?", t: "yn", r: 1, full: 1, h: "A spouse can get an open work permit only if your job is TEER 0 or 1, or one of the TEER 2 or 3 jobs IRCC lists. Children can come as visitors or students. We will check your case." },
  { k: "family_come_details", l: "Names, relationship and what each will apply for", t: "ta", r: 1, if: "stay.family_come=Yes", full: 1 },
]};
const C16_INTRO = (where) => `For French-speaking workers with a job offer outside Quebec, who can get an employer-specific work permit without an LMIA under Francophone Mobility, code C16 [R205(c)]. This form collects everything for the work permit application ${where} and the supporting documents IRCC expects: French speaking and listening at NCLC 5 or higher, an Employer Portal offer under C16 with the compliance fee paid, a job in TEER 0 to 5 (not primary agriculture in TEER 4 or 5) in a province or territory other than Quebec, and the general work permit requirements. Answer every question truthfully and completely. Wrong or missing information can lead to a refusal or a finding of misrepresentation.`;
/* Complete document checklist: the C16 case first (offer, French, job fit), then identity, status and background. */
const D_C16 = [
  { k: "offer_confirm", l: "Employer Portal offer of employment confirmation, code C16 – Mobilité Francophone (shows the A-number and the $230 compliance fee paid)", r: 1, if: "job.portal_yn=Yes, I have the offer number", h: "If it isn't submitted yet, we add it when your employer sends it." },
  { k: "contract", l: "Signed job offer letter or employment contract (title, NOC duties, wage, hours, start and end date, work location)", r: 1 },
  { k: "fr_test", l: "TEF Canada or TCF Canada result report showing listening and speaking (NCLC 5 or higher)", r: 1, if: C16_TEST, h: "Upload the full report. Results must be less than 2 years old when IRCC receives the application." },
  { k: "fr_edu", l: "Transcript or official completion letter of the French-language college or university program", r: 1, if: "french.proof=French-language college or university program (transcript or completion letter)" },
  { k: "fr_school", l: "Certificates, transcripts and a school letter confirming the language of instruction was French", r: 1, if: "french.proof=Other education in French (school taught in French)" },
  { k: "fr_extra", l: "Any other proof of French (diplomas, work in French, earlier French tests)", h: "Helpful extra proof. It doesn't replace the test result or education documents." },
  { k: "emp_docs", l: "Employer documents, if the employer shares them: business licence, registration, CRA business number letter, recent T4 summary or financial statements", h: "Helps show the offer is genuine. Optional." },
  { k: "resume", l: "Resume (CV) showing experience for this job", r: 1 },
  ...eduSlot({ k: "education", r: 1 }),
  { k: "experience", l: "Experience letters for similar work: job title, dates, hours, duties and salary, on letterhead", r: 1, h: "IRCC must be satisfied you can do the job (R200(3)(a))." },
  { k: "pay_proof", l: "Proof of past pay for that experience (salary slips, bank credits or tax returns)" },
  { k: "licence", l: "Licence or certificate needed for the job in Canada (Red Seal, nursing, driving class, food safe, etc.)", r: 1, if: "qual.licence=Yes" },
  { k: "language", l: "English test results (IELTS, CELPIP, PTE), if the job needs English", if: "language.test_yn=Yes" },
  { k: "ime_job", l: "Immigration medical exam confirmation for this job (IMM 1017 or eMedical information sheet)", r: 1, if: "qual.ime=Yes" },
  { k: "recruiter_docs", l: "Recruitment agreement and any receipts", if: "job.recruiter=Yes" },
  { k: "funds", l: "Proof of settlement funds: bank statements for the last 4 to 6 months", r: 1 },
  { k: "ties", l: "Proof of ties outside Canada (property papers, family documents, employer leave letter)" },
  { k: "prev_c16", l: "Earlier Francophone Mobility (C16) permits", r: 1, if: "stay.prev_c16=Yes" },
];
const C16_OUT = {
  key: "c16-out",
  name: "Work permit – C16 Francophone Mobility (outside Canada)",
  intro: C16_INTRO("from outside Canada (IMM 1295 and the Family Information form)"),
  sections: [
    ...OUT_HEAD([
      { k: "route", l: "How will the application be made?", t: "s", r: 1, full: 1, o: ["Online to IRCC", "At a Canadian port of entry (US citizens, US permanent residents, and residents of St. Pierre and Miquelon only)", "Not sure – advise me"], h: "If approved online, IRCC sends a letter of introduction. The permit itself is issued at the border." },
    ]),
    C16_FRENCH, C16_JOB, C16_QUAL, C16_STAY,
    ...OUT_TAIL, ...END,
  ],
  docs: docsOf(D_OUT, D_C16, [
    D_POLICE,
  ], D_TRAVEL, D_FAMILY, D_BACK, D_OTHER),
};
const C16_ELIG = { id: "elig", title: "Applying from inside Canada", intro: "Visitors can no longer apply for a work permit from inside Canada. You can apply from inside if one of these applies to you (IRPR 199). If none applies, use the outside Canada form.", fields: [
  { k: "basis", l: "Why can you apply from inside Canada?", t: "s", r: 1, full: 1, o: ["I hold a valid work permit", "I hold a valid study permit", "I'm on maintained status (applied to extend before my permit expired)", "My spouse, partner or parent holds a valid work or study permit", "I hold a temporary resident permit valid for 6 months or more", "I'm restoring my worker status (permit expired less than 90 days ago)", "I'm a visitor", "Other", "Not sure"] },
  { k: "basis_other", l: "Explain", t: "ta", r: 1, if: "elig.basis=Other", full: 1 },
  { k: "visitor_note", l: "As a visitor you will most likely need to apply from outside Canada (online, as an outside-Canada application). Continue anyway and we will advise you; your answers carry over.", t: "h", if: "elig.basis=I'm a visitor|Not sure" },
  { k: "restore_note", l: "Restoration must be applied for within 90 days of losing status, with the restoration fee, and you can't work until it is approved.", t: "h", if: "elig.basis=I'm restoring my worker status (permit expired less than 90 days ago)" },
  { k: "family_permit", l: "Family member's name, relationship, permit type, number and expiry", t: "t", r: 1, if: "elig.basis=My spouse, partner or parent holds a valid work or study permit", full: 1 },
  { k: "same_emp", l: "Is the C16 offer from the employer you work for now?", t: "s", r: 1, o: ["Yes, same employer, extending", "No, new employer", "I'm not working now"] },
  { k: "working", l: "Are you working in Canada now?", t: "yn", r: 1 },
  { k: "employer", l: "Current employer, job title and since when", t: "t", r: 1, if: "elig.working=Yes", full: 1 },
  { k: "matches", l: "Has your work or study always matched the conditions on your permit (employer, job, location, hours)?", t: "yn", r: 1, full: 1 },
  { k: "matches_details", l: "Explain what was different", t: "ta", r: 1, if: "elig.matches=No", full: 1 },
  { k: "start_new", l: "New employer: you can't start the new job until the new permit is approved (unless IRCC gives interim authorization). Have you already started?", t: "yn", r: 1, if: "elig.same_emp=No, new employer", full: 1 },
  { k: "stay_len", l: "How long do you plan to stay in Canada?", t: "s", r: 1, o: ["Temporarily, more than 6 months", "Temporarily, less than 6 months"], h: "IRCC asks this in the online application. Choose based on the job offer." },
  { k: "pr_yn", l: "Have you applied for permanent residence or a provincial nomination?", t: "yn", r: 1 },
  { k: "pr_details", l: "Program, application or file number, and stage", t: "t", r: 1, if: "elig.pr_yn=Yes", full: 1 },
]};
const C16_IN = {
  key: "c16-in",
  name: "Work permit – C16 Francophone Mobility (inside Canada)",
  intro: C16_INTRO("from inside Canada (IMM 5710 and the Family Information form)") + " Apply before your current status expires.",
  sections: [
    ...IN_HEAD(),
    C16_ELIG,
    C16_FRENCH, C16_JOB, C16_QUAL, C16_STAY,
    ...TAIL, ...END,
  ],
  docs: docsOf(D_ID, D_STATUS, [
    { k: "family_permit", l: "Your spouse, partner or parent's permit and proof of relationship", r: 1, if: "elig.basis=My spouse, partner or parent holds a valid work or study permit" },
    { k: "pay", l: "Recent pay stubs (last 3 months) and T4s from your Canadian jobs", r: 1, if: "elig.working=Yes" },
    { k: "roe", l: "Record of employment (ROE) or reference letter from your current or last Canadian employer", if: "elig.same_emp=No, new employer" },
    { k: "pr_proof", l: "PR or nomination acknowledgment letter", if: "elig.pr_yn=Yes" },
  ], D_C16, D_FAMILY, D_BACK, D_OTHER),
};

/* =====================================================================================================
   BC PNP SKILLS IMMIGRATION. British Columbia Provincial Nominee Program, Skills Immigration category (with or without
   the Express Entry BC option). Follows the Skills Immigration Program Guide in effect from May 28, 2026: the streams
   left are Skilled Worker and Health Authority (Entry Level and Semi-Skilled is closed; International Graduate and
   International Post-Graduate are closed), plus the time-limited Temporary Rural / Remote Health Support initiative.
   Key rules reflected in the questions: a full-time, indeterminate job offer from an eligible B.C. employer (with the
   guide's exceptions for teachers and professors); at least 2 years of directly related full-time experience for
   Skilled Worker; work on a study permit generally doesn't count except paid co-op; occupations no longer accepted
   since June 13, 2026; IELTS One Skill Retake not accepted; one active BC PNP registration or application at a time;
   employers that give immigration advice can't support applications; the wage must meet the minimum income for the
   family size; applicants must report changes within 15 days. The Skills Immigration Registration System (SIRS)
   scores wage, area of employment, experience, education and language, so those are asked in detail.
   ===================================================================================================== */
const BC_STREAM = ["Skilled Worker", "Health Authority", "Temporary Rural / Remote Health Support initiative", "Not sure – advise me"];
const BC_STAGE = ["Not registered yet", "Registered, waiting for an invitation", "Invited to apply", "Application submitted to BC PNP", "Nominated – preparing the PR application to IRCC"];
const BC_INVITED = "about.stage=Invited to apply|Application submitted to BC PNP|Nominated – preparing the PR application to IRCC";
const BC_REG = `about.stage!=Not registered yet`;
const BC_IN = "about.where=Inside Canada";
const BC_OUT = "about.where=Outside Canada";
const BC_EE = "about.eebc=Yes";
const BC_DISTRICTS = ["Metro Vancouver", "Fraser Valley", "Capital (Victoria area)", "Central Okanagan (Kelowna area)", "North Okanagan", "Okanagan-Similkameen", "Thompson-Nicola", "Columbia-Shuswap", "Central Kootenay", "East Kootenay", "Kootenay Boundary", "Cariboo", "Fraser-Fort George (Prince George area)", "Bulkley-Nechako", "Kitimat-Stikine", "North Coast", "Peace River", "Northern Rockies", "Squamish-Lillooet", "Sunshine Coast", "qathet", "Nanaimo", "Cowichan Valley", "Comox Valley", "Strathcona", "Alberni-Clayoquot", "Mount Waddington", "Central Coast", "Stikine region", "Not sure"];
const BC_HA = ["Fraser Health", "Interior Health", "Island Health", "Northern Health", "Vancouver Coastal Health", "Provincial Health Services Authority", "Providence Health Care", "First Nations Health Authority", "Other or not sure"];

const BC_ABOUT = { id: "about", title: "About this application", fields: [
  { k: "for_whom", l: "Who are you filling this form for?", t: "s", r: 1, o: ["Myself", "My spouse or partner", "My child", "Another family member", "Someone else"] },
  { k: "filler_name", l: "Your full name (the person filling this form)", t: "t", r: 1, if: "about.for_whom!=Myself" },
  { k: "filler_rel", l: "Your relationship to the applicant", t: "t", r: 1, if: "about.for_whom!=Myself" },
  { k: "stream", l: "BC PNP Skills Immigration stream", t: "s", r: 1, o: BC_STREAM, h: "Skilled Worker: a skilled job (TEER 0 to 3) with any eligible B.C. employer. Health Authority: a job with a B.C. public health authority. The Rural / Remote Health Support initiative is time-limited; we will confirm it is still open." },
  { k: "eebc", l: "Do you want the Express Entry BC (EEBC) option?", t: "s", r: 1, o: ["Yes", "No", "Not sure – advise me"], h: "EEBC needs a valid federal Express Entry profile. The nomination then adds 600 CRS points and IRCC processes the PR faster." },
  { k: "ee_profile", l: "Express Entry profile number", t: "t", r: 1, if: BC_EE },
  { k: "ee_jsvc", l: "Job seeker validation code", t: "t", r: 1, if: BC_EE },
  { k: "ee_expiry", l: "Express Entry profile expiry date", t: "d", r: 1, if: BC_EE, h: "The profile must stay valid until BC PNP nominates you." },
  { k: "ee_program", l: "Federal program(s) the profile qualifies for", t: "s", if: BC_EE, o: ["Canadian Experience Class", "Federal Skilled Worker", "Federal Skilled Trades", "More than one", "Not sure"] },
  { k: "ee_crs", l: "Current CRS score", t: "n", if: BC_EE },
  { k: "stage", l: "Where are you in the BC PNP process?", t: "s", r: 1, o: BC_STAGE },
  { k: "bcpnp_no", l: "BC PNP file number (BCS…)", t: "t", r: 1, if: BC_REG },
  { k: "reg_date", l: "Registration date", t: "d", if: BC_REG },
  { k: "score", l: "Registration score (SIRS points)", t: "n", if: BC_REG },
  { k: "ita_date", l: "Date of the invitation to apply", t: "d", r: 1, if: BC_INVITED, h: "You have 30 calendar days from the invitation to submit a complete application. Tell us the date right away." },
  { k: "submit_date", l: "Date the application was submitted to BC PNP", t: "d", r: 1, if: "about.stage=Application submitted to BC PNP|Nominated – preparing the PR application to IRCC" },
  { k: "nom_date", l: "Nomination date", t: "d", r: 1, if: "about.stage=Nominated – preparing the PR application to IRCC" },
  { k: "other_active", l: "Does the applicant have any other active BC PNP registration or application (including Entrepreneur Immigration)?", t: "yn", r: 1, full: 1, h: "BC PNP allows only one active registration or application at a time." },
  { k: "other_active_details", l: "File number, stream and stage", t: "t", r: 1, if: "about.other_active=Yes", full: 1 },
  { k: "where", l: "Where is the applicant living now?", t: "s", r: 1, o: ["Inside Canada", "Outside Canada"] },
  { k: "has_uci", l: "Does the applicant have a UCI (client ID)?", t: "yn", r: 1, h: "The 8 or 10 digit number on Canadian permits, visas, visitor records or IRCC letters." },
  { k: "uci", l: "UCI number", t: "t", r: 1, if: "about.has_uci=Yes" },
  { k: "service_lang", l: "Language for IRCC and BC PNP to contact the applicant", t: "s", r: 1, o: ["English", "French"] },
  { k: "prev_rep", l: "Did an agent, consultant or lawyer prepare any earlier Canadian or BC PNP application for the applicant?", t: "yn", r: 1, full: 1, h: "We compare earlier applications with this one so the answers match. Any difference can look like misrepresentation." },
  { k: "prev_rep_details", l: "Who, which application and year, and do you have a copy of what was sent?", t: "ta", r: 1, if: "about.prev_rep=Yes", full: 1 },
  { k: "source", l: "How did you hear about us?", t: "t" },
]};

const BC_LANG = { id: "language", title: "Languages and language test", intro: "BC PNP needs an approved test taken in the last 2 years (on the date you register and the date you apply). IELTS One Skill Retake results are not accepted. Copy the scores exactly from the test report.", fields: [
  { k: "native", l: "Native language (first language learned at home)", t: "t", r: 1 },
  { k: "comm", l: "Can communicate in", t: "s", r: 1, o: ["English", "French", "Both", "Neither"] },
  { k: "test_yn", l: "Has the applicant taken an approved language test?", t: "s", r: 1, o: ["Yes", "Booked", "Not yet"] },
  { k: "test", l: "Test", t: "s", r: 1, if: "language.test_yn=Yes|Booked", o: ["IELTS General Training", "CELPIP General", "PTE Core", "TEF Canada", "TCF Canada"] },
  { k: "test_date", l: "Test date", t: "d", r: 1, if: "language.test_yn=Yes|Booked" },
  { k: "trf", l: "Test report / registration number (TRF, certificate or candidate number)", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "listening", l: "Listening score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "reading", l: "Reading score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "writing", l: "Writing score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "speaking", l: "Speaking score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "retake", l: "Is any score from an IELTS One Skill Retake?", t: "yn", r: 1, if: "language.test=IELTS General Training" },
  { k: "second_yn", l: "Has the applicant taken a test in the other official language too?", t: "yn", if: "language.test_yn=Yes" },
  { k: "second", l: "Second test: name, date and the four scores", t: "t", r: 1, if: "language.second_yn=Yes", full: 1 },
]};

const BC_JOB = { id: "job", title: "The B.C. job offer", intro: "The job offer must be full-time (at least 30 hours a week, all year) and indeterminate (no end date), with a B.C. employer, in a job that qualifies for the stream. Copy the details from the signed job offer letter.", fields: [
  { k: "employer", l: "Employer's legal business name", t: "t", r: 1 },
  { k: "operating", l: "Operating name, if different", t: "t" },
  { k: "health_auth", l: "Which public health authority?", t: "s", r: 1, if: "about.stream=Health Authority|Temporary Rural / Remote Health Support initiative", o: BC_HA },
  { k: "job_title", l: "Job title", t: "t", r: 1 },
  { k: "noc", l: "NOC 2021 code (5 digits)", t: "t", r: 1, h: "Example: 72310 for carpenters. If you aren't sure, leave your best guess; we will check it against the duties. Since June 13, 2026 BC PNP doesn't accept some occupations (for example administrative assistants and officers, retail and food service supervisors, real estate agents, religious workers)." },
  { k: "teer", l: "TEER level", t: "s", o: ["TEER 0", "TEER 1", "TEER 2", "TEER 3", "TEER 4", "TEER 5", "Not sure"] },
  { k: "priority", l: "Does the job fall in a B.C. priority area?", t: "s", r: 1, o: ["Care – health care, child care, education or veterinary", "Build – construction trades", "Innovate – high economic impact (including technology)", "None of these", "Not sure"] },
  { k: "work_city", l: "City or town where the work is done", t: "t", r: 1 },
  { k: "work_addr", l: "Full work address", t: "ta", r: 1, full: 1 },
  { k: "district", l: "Regional district of the work location", t: "s", r: 1, o: BC_DISTRICTS, h: "BC PNP gives more points for jobs outside Metro Vancouver." },
  { k: "wage", l: "Wage", t: "t", r: 1, h: "Write it as it is on the offer, e.g. $32.50 per hour or $78,000 per year. BC PNP may refuse an application if the wage looks inflated." },
  { k: "hours", l: "Hours per week", t: "n", r: 1 },
  { k: "full_time", l: "Is the job full-time and all year (not seasonal)?", t: "yn", r: 1 },
  { k: "indeterminate", l: "Is the offer indeterminate (no end date)?", t: "s", r: 1, o: ["Yes", "No – fixed term", "Not sure"], h: "Fixed-term offers are allowed only for some teachers and university professors and lecturers." },
  { k: "term", l: "End date and reason for the fixed term", t: "t", r: 1, if: "job.indeterminate=No – fixed term" },
  { k: "offer_date", l: "Date the job offer was signed", t: "d", r: 1 },
  { k: "start", l: "Start date (or the date you started)", t: "d", r: 1 },
  { k: "working_now", l: "Is the applicant already working in this job?", t: "yn", r: 1 },
  { k: "working_since", l: "Working in this job since", t: "d", r: 1, if: "job.working_now=Yes" },
  { k: "same_as_permit", l: "Does the work match the work permit (same employer, job and location)?", t: "yn", r: 1, if: "job.working_now=Yes" },
  { k: "duties", l: "Main duties of the job", t: "ta", r: 1, full: 1, h: "The duties decide the NOC. List the real day-to-day tasks." },
  { k: "supervisor", l: "Who will supervise you (name and title)?", t: "t" },
  { k: "licence", l: "Does the job need a licence, registration or certificate in B.C.?", t: "yn", r: 1, full: 1, h: "For example a health regulatory college registration (BCCNM and others), the B.C. Care Aide Registry, an ECE certificate or a SkilledTradesBC certificate." },
  { k: "licence_details", l: "Which one, number, and status (held / applied / not started)", t: "t", r: 1, if: "job.licence=Yes", full: 1 },
  { k: "recruiter", l: "Did a recruiter, agent or anyone else help you get this job?", t: "yn", r: 1 },
  { k: "recruiter_details", l: "Name, company and licence number (B.C. licenses foreign worker recruiters)", t: "t", r: 1, if: "job.recruiter=Yes", full: 1 },
  { k: "fee", l: "Did you or anyone pay money to get this job offer or BC PNP support?", t: "yn", r: 1, full: 1, h: "Employers and recruiters may not charge workers for a job. BC PNP refuses applications where this happened. Tell us honestly." },
  { k: "fee_details", l: "Who was paid, how much and when", t: "t", r: 1, if: "job.fee=Yes", full: 1 },
]};

const BC_EMP = { id: "emp", title: "The employer", intro: "BC PNP checks that the employer is established in B.C., in good standing and can pay the wage. Your employer fills its own part in the BC PNP portal; these answers help us prepare it.", fields: [
  { k: "contact", l: "Employer contact for the application (name, title, phone, email)", t: "ta", r: 1, full: 1, h: "Usually the owner or HR manager who will sign the employer declaration." },
  { k: "addr", l: "Employer's head office address", t: "ta", r: 1, full: 1 },
  { k: "website", l: "Employer website", t: "t" },
  { k: "type", l: "Type of business", t: "t", r: 1, h: "What the business does, e.g. residential construction, long-term care home, restaurant." },
  { k: "years", l: "Years the business has operated in B.C.", t: "n", r: 1 },
  { k: "staff", l: "Number of full-time employees in B.C. (not counting family members of the owner)", t: "n", r: 1, h: "BC PNP has a minimum number of full-time staff for most employers; it is lower outside Metro Vancouver." },
  { k: "related", l: "Is the applicant related to the owner, or an owner or shareholder of the business?", t: "yn", r: 1, full: 1 },
  { k: "related_details", l: "Explain the relationship or ownership", t: "t", r: 1, if: "emp.related=Yes", full: 1 },
  { k: "imm_services", l: "Does the employer give immigration advice or services (e.g. it is a consultancy or law firm)?", t: "yn", r: 1, full: 1, h: "Such employers generally can't support BC PNP applications." },
  { k: "lmia", l: "Does the employer hold an LMIA for this job?", t: "yn", r: 1 },
  { k: "lmia_no", l: "LMIA number", t: "t", if: "emp.lmia=Yes" },
  { k: "prev_support", l: "Has the employer supported BC PNP applications before?", t: "s", o: ["Yes", "No", "Not sure"] },
]};

const BC_EXP_SUM = { id: "exp_sum", title: "Work experience summary", intro: "BC PNP gives points for directly related experience: work with the same main duties as the B.C. job, paid, at least 30 hours a week (part-time is pro-rated). Experience on a study permit generally doesn't count, except a paid co-op placement.", fields: [
  { k: "years", l: "Total years of directly related experience (anywhere)", t: "s", r: 1, o: ["None", "Less than 1 year", "1 to under 2 years", "2 to under 3 years", "3 to under 4 years", "4 to under 5 years", "5 years or more"], h: "Skilled Worker needs at least 2 years, unless the job is with a health authority or another exception applies." },
  { k: "canada", l: "Has the applicant worked in Canada in this occupation?", t: "yn", r: 1 },
  { k: "canada_years", l: "Years of directly related experience in Canada", t: "t", r: 1, if: "exp_sum.canada=Yes" },
  { k: "bc_now", l: "Is the applicant working now, full-time, for the B.C. employer making the offer?", t: "yn", r: 1, full: 1 },
]};
const BC_EXP = { id: "exp", title: "Directly related jobs", intro: "List every job that matches the B.C. job, newest first. We need these to draft the experience letters and score your registration.", rep: { min: 1, max: 12, add: "Add a job" }, fields: [
  { k: "employer", l: "Employer", t: "t", r: 1 },
  { k: "title", l: "Job title", t: "t", r: 1 },
  { k: "noc", l: "NOC code (if known)", t: "t" },
  { k: "city", l: "City", t: "t", r: 1 },
  { k: "country", l: "Country", t: "c", r: 1 },
  { k: "from", l: "From", t: "d", r: 1 },
  { k: "to", l: "To (leave blank if current)", t: "d" },
  { k: "hours", l: "Hours per week", t: "n", r: 1 },
  { k: "paid", l: "Was the work paid?", t: "yn", r: 1 },
  { k: "status", l: "Status while doing this job (if in Canada)", t: "s", if: "@country=Canada", o: ["Work permit", "Study permit – paid co-op placement", "Study permit – off-campus or on-campus work", "Permanent resident", "Other"] },
  { k: "wage", l: "Wage", t: "t" },
  { k: "duties", l: "Main duties", t: "ta", r: 1, full: 1 },
  { k: "letter", l: "Can you get a reference letter from this employer?", t: "s", r: 1, o: ["Yes, I have it", "Yes, I can ask", "No – explain in notes"] },
]};

const BC_EDU = { id: "education", title: "Education", fields: [
  { k: "highest", l: "Highest level of education completed", t: "s", r: 1, o: ["Secondary (10th / 12th) or less", "Trade certificate or apprenticeship", "Diploma or certificate (non-trades)", "Associate degree", "Bachelor's degree", "Post-graduate diploma or certificate", "Master's degree", "Doctorate (PhD)"] },
  { k: "post_yn", l: "Has the applicant studied after secondary school?", t: "yn", r: 1 },
  { k: "canada_yn", l: "Was any post-secondary credential completed in Canada?", t: "s", r: 1, if: "education.post_yn=Yes", o: ["Yes – in B.C.", "Yes – elsewhere in Canada", "No"], h: "BC PNP gives extra points for post-secondary education completed in B.C. or Canada." },
  { k: "eca", l: "Educational credential assessment (ECA) for education outside Canada", t: "s", if: "education.post_yn=Yes", o: ["Have one", "Applied, waiting", "Don't have one", "Not needed (all studies in Canada)"], h: "Needed for Express Entry points on foreign studies." },
  { k: "eca_details", l: "ECA organization (WES, ICAS, IQAS etc.), reference number, date and result", t: "t", r: 1, if: "education.eca=Have one", full: 1 },
  { k: "designation", l: "Does the applicant hold a B.C. professional designation or trade certificate linked to the job (e.g. SkilledTradesBC Red Seal, BCCNM registration, ECE certificate)?", t: "yn", r: 1, full: 1 },
  { k: "designation_details", l: "Designation, number and date issued", t: "t", r: 1, if: "education.designation=Yes", full: 1 },
]};

const BC_ADDR = { id: "addresses", title: "Addresses (last 10 years)", intro: "For the IRCC PR forms (Schedule A). Every address from today back 10 years, or since age 18 if later, newest first, with no gaps.", rep: { min: 1, max: 20, add: "Add an address" }, fields: [
  { k: "from", l: "From", t: "d", r: 1 },
  { k: "to", l: "To (leave blank if current)", t: "d" },
  { k: "address", l: "Street address", t: "t", r: 1, full: 1 },
  { k: "city", l: "City or town", t: "t", r: 1 },
  { k: "province", l: "Province or state", t: "t" },
  { k: "country", l: "Country", t: "c", r: 1 },
]};

const BC_FAMSIZE = { id: "famsize", title: "Family coming with you and minimum income", intro: "Your B.C. wage must meet BC PNP's minimum income for your family size (higher in Metro Vancouver). Family size counts you, your spouse or partner and every dependent child, even those not coming.", fields: [
  { k: "size", l: "Family size (you + spouse or partner + dependent children)", t: "n", r: 1 },
  { k: "spouse_incl", l: "Will the spouse or partner be included in the PR application?", t: "s", r: 1, if: "marital.status=Married|Common-law", o: ["Yes", "No", "Not sure"] },
  { k: "spouse_where", l: "Where is the spouse or partner now, and their status?", t: "t", r: 1, if: "marital.status=Married|Common-law", full: 1 },
  { k: "kids", l: "Number of dependent children (under 22 and not married)", t: "n", r: 1 },
  { k: "other_income", l: "Will any other family income support the household in B.C. (spouse's job, etc.)?", t: "t", full: 1 },
]};

const BC_HIST = { id: "bchist", title: "Earlier BC PNP and PR applications", fields: [
  { k: "bc_before", l: "Has the applicant registered or applied with BC PNP before?", t: "yn", r: 1 },
  { k: "bc_before_details", l: "File numbers, stream, year and outcome (withdrawn, refused, expired, nominated)", t: "ta", r: 1, if: "bchist.bc_before=Yes", full: 1 },
  { k: "pnp_other", l: "Has the applicant applied to any other province's nominee program or a federal PR program?", t: "yn", r: 1, full: 1 },
  { k: "pnp_other_details", l: "Which program, year and outcome", t: "ta", r: 1, if: "bchist.pnp_other=Yes", full: 1 },
  { k: "bc_intent", l: "Does the applicant intend to live in B.C. after becoming a permanent resident?", t: "yn", r: 1, full: 1 },
  { k: "changes", l: "Do you expect any change soon: new job, new employer, layoff, permit expiring, marriage or baby?", t: "ta", full: 1, h: "After applying, you must tell BC PNP about changes within 15 days." },
]};

const BC_TAIL = [{ ...ref("family"), intro: "For IRCC's Additional Family Information form (IMM 5406). Add the spouse or partner, every child (including adult, adopted and step-children), both parents and every brother and sister (including half and step). Include family members who are not coming and those who have died." }, ...["background", "military", "govpos", "memberships"].map(ref)];

const D_BC = [
  ...D_ID,
  { k: "status_doc", l: "Current Canadian permit (work or study permit, or visitor record)", r: 1, if: `${BC_IN}&status.doc_type=Work permit|Study permit|Visitor record|Temporary resident permit` },
  { k: "prev_permits", l: "Earlier Canadian permits and visitor records", r: 1, if: `${BC_IN}&status.prev_yn=Yes` },
  { k: "maint_proof", l: "Proof of the application still in process (IRCC submission confirmation or AOR)", r: 1, if: `${BC_IN}&status.maintained=Yes` },
  { k: "res_status", l: "Proof of legal status in the country of residence (residence card, permit or visa)", r: 1, if: `${BC_OUT}&residence.status!=Citizen` },
  { k: "language", l: "Language test result (full test report)", r: 1, if: "language.test_yn=Yes" },
  { k: "language2", l: "Second language test result", if: "language.second_yn=Yes" },
  { k: "resume", l: "Resume (CV)", r: 1 },
  { k: "offer", l: "Signed job offer letter", r: 1, h: "On company letterhead, signed by the employer and you: job title, duties, wage, hours, full-time, indeterminate (no end date), start date and work location." },
  { k: "job_desc", l: "Detailed job description", h: "If the offer letter doesn't list the duties." },
  { k: "ha_offer", l: "Health authority offer letter or confirmation of employment", r: 1, if: "about.stream=Health Authority|Temporary Rural / Remote Health Support initiative" },
  { k: "licence", l: "B.C. licence, registration or certificate for the job (or proof you applied)", r: 1, if: "job.licence=Yes" },
  { k: "trade_cert", l: "SkilledTradesBC certificate matching the job", r: 1, if: "job.priority=Build – construction trades" },
  { k: "emp_docs", l: "Employer documents: B.C. business registration or incorporation, business licence, and latest T4 Summary or payroll register", h: "Helps us check the employer meets BC PNP's rules. The employer may prefer to send these to us directly." },
  { k: "lmia", l: "LMIA letter", if: "emp.lmia=Yes" },
  { k: "exp_letters", l: "Reference letters for every directly related job", r: 1, h: "On letterhead, signed by a supervisor or HR: job title, dates, hours per week, duties, wage and contact details." },
  { k: "pay", l: "Pay stubs, T4s or Notices of Assessment for Canadian work", if: "exp_sum.canada=Yes" },
  { k: "pay_abroad", l: "Proof of pay for foreign work (salary slips, bank credits or tax returns)" },
  { k: "education", l: "Education certificates (degrees, diplomas) and transcripts", r: 1, if: "education.post_yn=Yes" },
  { k: "school12", l: "Secondary school certificate (10th / 12th)", r: 1 },
  { k: "eca", l: "Educational credential assessment (ECA) report", r: 1, if: "education.eca=Have one" },
  { k: "designation", l: "Professional designation or trade certificate", r: 1, if: "education.designation=Yes" },
  { k: "ee_profile", l: "Express Entry profile summary page (profile number, job seeker validation code, expiry)", r: 1, if: BC_EE },
  { k: "bc_letters", l: "BC PNP registration confirmation, invitation to apply or nomination letter", r: 1, if: BC_REG },
  { k: "bc_prev", l: "Letters from earlier BC PNP files (refusal, withdrawal, expiry)", if: "bchist.bc_before=Yes" },
  { k: "marriage", l: "Marriage certificate", r: 1, if: "marital.status=Married" },
  { k: "common_law", l: "Statutory Declaration of Common-law Union (IMM 5409) and proof of living together", r: 1, if: "marital.status=Common-law", h: "We can prepare IMM 5409 for signature if you don't have it." },
  { k: "divorce", l: "Divorce decree, separation agreement or death certificate", if: "marital.status=Divorced|Legally separated|Widowed|Annulled marriage" },
  { k: "kids_birth", l: "Birth certificates of dependent children naming both parents", r: 1, if: "famsize.kids&famsize.kids!=0" },
  { k: "spouse_docs", l: "Spouse or partner's passport, status document and language test (if any)", if: "famsize.spouse_incl=Yes" },
  ...D_BACK.filter((d) => !["birth_cert", "consent_letter", "custodian"].includes(d.k)),
  D_POLICE,
  ...D_OTHER,
];

const BCPNP_SKILLS = {
  key: "bcpnp-skills",
  name: "BC PNP – Skills Immigration (Skilled Worker / Health Authority)",
  intro: "This form collects everything needed to register and apply under the British Columbia Provincial Nominee Program, Skills Immigration (Skilled Worker or Health Authority stream, with or without the Express Entry BC option), and to prepare the permanent residence application after nomination. BC PNP scores your registration on your wage, where in B.C. you will work, your experience, education and language, so answer those questions carefully. Answer every question truthfully and completely. Wrong or missing information can lead to refusal, a two-year ban from BC PNP, or a finding of misrepresentation by IRCC.",
  sections: [
    BC_ABOUT, ref("personal"),
    { ...ref("residence"), if: BC_OUT }, { ...ref("prev_res"), if: `residence.prev_yn=Yes&${BC_OUT}` },
    { ...ENTRY_IN, if: BC_IN }, { ...EXITS, if: `entry.exits_yn=Yes&${BC_IN}` },
    { ...STATUS_IN(), if: BC_IN, intro: "BC PNP needs you to hold valid status (or maintained status) in Canada. Copy these from the permit you hold now." }, { ...PERMITS, if: `status.prev_yn=Yes&${BC_IN}` },
    ref("marital"), BC_LANG, ref("passport"), ref("contact"),
    BC_JOB, BC_EMP, BC_EXP_SUM, BC_EXP, BC_EDU, ref("schools"),
    ref("jobs"), BC_ADDR, BC_FAMSIZE, BC_HIST, ref("travel"), ref("trips"),
    ...BC_TAIL, ...END,
  ],
  docs: D_BC,
};

/* ---------- Alberta Advantage Immigration Program (AAIP) – worker streams: Worker Expression of Interest and application ----------
   Follows alberta.ca "How to apply to AAIP worker streams" (Worker EOI: $135 since April 7, 2026, valid 1 year from payment,
   one EOI at a time, 15 days to accept an invitation, 30 days to submit the application, $1,500 application fee),
   the Worker Stream EOI points grid (education, language, work experience, age, Alberta relative, Alberta job offer,
   rural / tourism / law enforcement factor, job location, regulated occupation) and the AAIP Worker Streams Document
   Checklist dated January 28, 2026. Checked December 18, 2026. */
const AB_STREAM = ["Alberta Opportunity Stream", "Alberta Express Entry Stream", "Dedicated Health Care Pathway", "Rural Renewal Stream", "Tourism and Hospitality Stream", "Not sure – advise me"];
const AB_STAGE = ["Not submitted a Worker EOI yet", "Worker EOI submitted – in the pool", "Selected (invited to apply) – application not created yet", "Application draft created – not submitted yet", "Application submitted to AAIP", "Nominated – preparing the IRCC application"];
const AB_EOI = "about.stage!=Not submitted a Worker EOI yet";
const AB_INVITED = "about.stage=Selected (invited to apply) – application not created yet|Application draft created – not submitted yet|Application submitted to AAIP|Nominated – preparing the IRCC application";
const AB_APP = "about.stage=Application draft created – not submitted yet|Application submitted to AAIP|Nominated – preparing the IRCC application";
const AB_EE = "about.stream=Alberta Express Entry Stream";
const AB_RR = "about.stream=Rural Renewal Stream";
const AB_TH = "about.stream=Tourism and Hospitality Stream";
const AB_IN_AB = "about.where=Inside Canada – in Alberta";
const AB_IN = "about.where=Inside Canada – in Alberta|Inside Canada – another province or territory";
const AB_OUT = "about.where=Outside Canada";
const AB_CLB = ["CLB 10 or higher", "CLB 9", "CLB 8", "CLB 7", "CLB 6", "CLB 5", "CLB 4", "Below CLB 4", "Not sure"];

const AB_ABOUT = { id: "about", title: "About this application", intro: "AAIP worker streams work in two steps: first a Worker Expression of Interest (WEOI) in the AAIP portal, then, only if Alberta selects you, a full application. Tell us where you are now so we prepare the right things.", fields: [
  { k: "for_whom", l: "Who are you filling this form for?", t: "s", r: 1, o: ["Myself", "My spouse or partner", "My child", "Another family member", "Someone else"] },
  { k: "filler_name", l: "Your full name (the person filling this form)", t: "t", r: 1, if: "about.for_whom!=Myself" },
  { k: "filler_rel", l: "Your relationship to the applicant", t: "t", r: 1, if: "about.for_whom!=Myself" },
  { k: "stream", l: "AAIP worker stream", t: "s", r: 1, o: AB_STREAM, h: "Alberta Opportunity: living and working in Alberta with an Alberta job offer. Alberta Express Entry: needs a federal Express Entry profile. Dedicated Health Care Pathway: health care workers with an Alberta job offer. Rural Renewal: a job offer and endorsement from a designated rural community. Tourism and Hospitality: a job with an eligible tourism or hospitality employer. Alberta decides which stream to invite you to." },
  { k: "ee_pathway", l: "Alberta Express Entry pathway", t: "s", if: AB_EE, o: ["Alberta Accelerated Tech Pathway", "Dedicated Health Care Pathway (with Express Entry)", "Law Enforcement Pathway", "Priority sectors / general draws", "Not sure"] },
  { k: "ee_profile", l: "Express Entry profile number", t: "t", r: 1, if: AB_EE },
  { k: "ee_jsvc", l: "Job seeker validation code", t: "t", r: 1, if: AB_EE },
  { k: "ee_expiry", l: "Express Entry profile expiry date", t: "d", r: 1, if: AB_EE, h: "The profile must stay valid. AAIP may ask for a new profile with a CRS of 300 or more." },
  { k: "ee_crs", l: "Current CRS score", t: "n", if: AB_EE },
  { k: "ee_spouse", l: "Does the Express Entry profile claim points for a spouse or partner's language or education?", t: "yn", if: AB_EE, h: "If yes, AAIP also needs the spouse or partner's language test and ECA." },
  { k: "stage", l: "Where are you in the AAIP process?", t: "s", r: 1, o: AB_STAGE },
  { k: "weoi_no", l: "Worker EOI number", t: "t", r: 1, if: AB_EOI },
  { k: "weoi_date", l: "Date the Worker EOI was submitted", t: "d", r: 1, if: AB_EOI },
  { k: "weoi_paid", l: "Date the $135 Worker EOI fee was paid", t: "d", if: AB_EOI, h: "EOIs created since April 7, 2026 stay in the pool for 1 year from the payment date." },
  { k: "weoi_score", l: "Worker EOI score shown in the portal", t: "n", if: AB_EOI },
  { k: "ita_date", l: "Date of the invitation (selection) email", t: "d", r: 1, if: AB_INVITED, h: "You have 15 days to accept and create the application draft, then 30 days from the draft to submit and pay. Tell us the date right away." },
  { k: "ita_stream", l: "Stream or pathway named in the invitation", t: "t", r: 1, if: AB_INVITED },
  { k: "draft_date", l: "Date the application draft was created", t: "d", r: 1, if: AB_APP },
  { k: "app_no", l: "AAIP application number", t: "t", r: 1, if: "about.stage=Application submitted to AAIP|Nominated – preparing the IRCC application" },
  { k: "submit_date", l: "Date the application was submitted and the $1,500 fee paid", t: "d", r: 1, if: "about.stage=Application submitted to AAIP|Nominated – preparing the IRCC application" },
  { k: "nom_date", l: "Nomination date", t: "d", r: 1, if: "about.stage=Nominated – preparing the IRCC application" },
  { k: "other_active", l: "Does the applicant have any other AAIP Worker EOI, Entrepreneur EOI, or draft or active AAIP application?", t: "yn", r: 1, full: 1, h: "AAIP allows only one at a time." },
  { k: "other_active_details", l: "Which one, its number and status", t: "t", r: 1, if: "about.other_active=Yes", full: 1 },
  { k: "where", l: "Where is the applicant living now?", t: "s", r: 1, o: ["Inside Canada – in Alberta", "Inside Canada – another province or territory", "Outside Canada"] },
  { k: "has_uci", l: "Does the applicant have a UCI (client ID)?", t: "yn", r: 1, h: "The 8 or 10 digit number on Canadian permits, visas, visitor records or IRCC letters." },
  { k: "uci", l: "UCI number", t: "t", r: 1, if: "about.has_uci=Yes" },
  { k: "service_lang", l: "Language for IRCC and AAIP to contact the applicant", t: "s", r: 1, o: ["English", "French"] },
  { k: "ab_account", l: "Does the applicant have an Alberta.ca account for the AAIP portal?", t: "s", r: 1, o: ["Yes", "No", "Not sure"], h: "Invitations go to the email on the Alberta.ca account. Don't share the account password with anyone, including us; we work through the Use of Representative form." },
  { k: "prev_rep", l: "Did an agent, consultant or lawyer prepare any earlier Canadian or AAIP application for the applicant?", t: "yn", r: 1, full: 1, h: "We compare earlier applications with this one so the answers match. Any difference can look like misrepresentation." },
  { k: "prev_rep_details", l: "Who, which application and year, and do you have a copy of what was sent?", t: "ta", r: 1, if: "about.prev_rep=Yes", full: 1 },
  { k: "source", l: "How did you hear about us?", t: "t" },
]};

const AB_LANG = { id: "language", title: "Languages and language test", intro: "AAIP needs one valid result from an approved test, less than 2 years old when you apply, meeting the minimum in a single test. IELTS One Skill Retake results are not accepted. Your lowest score of the four sets your EOI language points. Copy the scores exactly from the test report.", fields: [
  { k: "native", l: "Native language (first language learned at home)", t: "t", r: 1 },
  { k: "comm", l: "Can communicate in", t: "s", r: 1, o: ["English", "French", "Both", "Neither"] },
  { k: "test_yn", l: "Has the applicant taken an approved language test?", t: "s", r: 1, o: ["Yes", "Booked", "Not yet"], h: "English: CELPIP-General, IELTS General Training or PTE Core. French: TEF Canada or TCF Canada." },
  { k: "test", l: "Test", t: "s", r: 1, if: "language.test_yn=Yes|Booked", o: ["CELPIP General", "IELTS General Training", "PTE Core", "TEF Canada", "TCF Canada"] },
  { k: "test_date", l: "Test date", t: "d", r: 1, if: "language.test_yn=Yes|Booked" },
  { k: "trf", l: "Test report / registration number", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "listening", l: "Listening score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "reading", l: "Reading score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "writing", l: "Writing score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "speaking", l: "Speaking score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "clb", l: "Lowest CLB / NCLC level of the four", t: "s", if: "language.test_yn=Yes", o: AB_CLB, h: "Most occupations need at least CLB 5 (TEER 0 to 3) or CLB 4 (TEER 4 and 5); nurse aides (NOC 33102) need CLB 7. We'll check yours." },
  { k: "retake", l: "Is any score from an IELTS One Skill Retake?", t: "yn", r: 1, if: "language.test=IELTS General Training" },
  { k: "second_yn", l: "Has the applicant also taken a test in the other official language (English and French)?", t: "yn", if: "language.test_yn=Yes", h: "CLB / NCLC 4 or higher in both English and French earns extra EOI points." },
  { k: "second", l: "Second test: name, date and the four scores", t: "t", r: 1, if: "language.second_yn=Yes", full: 1 },
]};

const AB_JOB = { id: "job", title: "The Alberta job offer", intro: "AAIP checks the offer letter or contract closely. It must be current, on company letterhead, and list the job title, duration, pay, hours per week, work location, the real daily duties and minimum qualifications, with a company contact using a business email, signed by you and a manager who can hire. Duties copied from the NOC description can delay the file.", fields: [
  { k: "has_offer", l: "Does the applicant have a full-time Alberta job offer?", t: "s", r: 1, o: ["Yes – signed", "Yes – verbal or not signed yet", "No"], h: "Most worker streams need one. A permanent, full-time Alberta offer earns EOI points." },
  { k: "employer", l: "Employer's legal business name", t: "t", r: 1, if: "job.has_offer!=No" },
  { k: "operating", l: "Operating name, if different", t: "t", if: "job.has_offer!=No" },
  { k: "job_title", l: "Job title", t: "t", r: 1, if: "job.has_offer!=No" },
  { k: "noc", l: "NOC 2021 code of the job (5 digits)", t: "t", r: 1, if: "job.has_offer!=No", h: "Asked in the EOI. If you aren't sure, give your best guess; we check it against the duties. Some occupations can't apply under the Alberta Opportunity Stream (for example home child care providers and home support workers)." },
  { k: "teer", l: "TEER level", t: "s", if: "job.has_offer!=No", o: ["TEER 0", "TEER 1", "TEER 2", "TEER 3", "TEER 4", "TEER 5", "Not sure"] },
  { k: "naics", l: "Employer's industry: NAICS 2022 code (4 digits), if known", t: "t", if: "job.has_offer!=No", h: "Asked in the EOI. Your employer's accountant can tell you; otherwise describe the business below and we'll find it." },
  { k: "work_city", l: "City or town where the work is done", t: "t", r: 1, if: "job.has_offer!=No" },
  { k: "work_addr", l: "Full work address", t: "ta", r: 1, if: "job.has_offer!=No", full: 1 },
  { k: "location", l: "Where is the job?", t: "s", r: 1, if: "job.has_offer!=No", o: ["Calgary area (Calgary CMA)", "Edmonton area (Edmonton CMA)", "A Rural Renewal designated community", "Another Alberta community", "Not sure"], h: "Jobs outside the Calgary and Edmonton areas earn EOI points." },
  { k: "wage", l: "Wage", t: "t", r: 1, if: "job.has_offer!=No", h: "As written on the offer, e.g. $28.50 per hour or $65,000 per year." },
  { k: "hours", l: "Hours per week", t: "n", r: 1, if: "job.has_offer!=No" },
  { k: "permanent", l: "Is the job full-time and permanent (no end date, not seasonal)?", t: "s", r: 1, if: "job.has_offer!=No", o: ["Yes", "No – fixed term", "No – seasonal", "Not sure"] },
  { k: "term", l: "End date or season, and why", t: "t", r: 1, if: "job.permanent=No – fixed term|No – seasonal" },
  { k: "offer_date", l: "Date the job offer was signed", t: "d", if: "job.has_offer=Yes – signed" },
  { k: "start", l: "Start date (or the date you started)", t: "d", if: "job.has_offer!=No" },
  { k: "working_now", l: "Is the applicant already working in this job?", t: "yn", r: 1, if: "job.has_offer!=No" },
  { k: "working_since", l: "Working in this job since", t: "d", r: 1, if: "job.working_now=Yes" },
  { k: "same_as_permit", l: "Does the work match the work permit (same employer, job and location)?", t: "yn", r: 1, if: "job.working_now=Yes" },
  { k: "same_noc", l: "Is the job offer in the same occupation the applicant works in now?", t: "yn", if: "job.working_now=No", h: "The Alberta Opportunity Stream needs the offer to be in your current occupation." },
  { k: "duties", l: "Main duties of the job", t: "ta", r: 1, if: "job.has_offer!=No", full: 1, h: "The real day-to-day tasks, in your own words." },
  { k: "regulated", l: "Is the job a regulated occupation or compulsory trade in Alberta (needs a licence, registration or certificate)?", t: "s", r: 1, if: "job.has_offer!=No", o: ["Yes", "No", "Not sure"], full: 1, h: "For example nurses (CRNA, CLPNA), health care aides, electricians or welders (Alberta Apprenticeship and Industry Training). Holding the Alberta licence earns EOI points." },
  { k: "licence_details", l: "Which licence or certificate, number, and status (held / applied / not started)", t: "t", r: 1, if: "job.regulated=Yes", full: 1 },
  { k: "recruiter", l: "Did a recruiter, agent or anyone else help the applicant get this job?", t: "yn", r: 1, if: "job.has_offer!=No" },
  { k: "recruiter_details", l: "Name, company and licence number", t: "t", r: 1, if: "job.recruiter=Yes", full: 1 },
  { k: "fee", l: "Did the applicant or anyone pay money to get this job offer?", t: "yn", r: 1, if: "job.has_offer!=No", full: 1, h: "Employers and employment agencies can't charge workers for a job in Alberta. Tell us honestly; we'll advise you." },
  { k: "fee_details", l: "Who was paid, how much and when", t: "t", r: 1, if: "job.fee=Yes", full: 1 },
]};

const AB_EMP = { id: "emp", title: "The employer", if: "job.has_offer!=No", intro: "Your employer must fill in and sign the Employer Declaration and Authorization form; without it AAIP can't consider the application. These answers help us prepare it.", fields: [
  { k: "contact", l: "Employer contact who will sign the Employer Declaration (name, title, phone, business email)", t: "ta", r: 1, full: 1, h: "A manager with hiring authority, with an email on the company's domain where possible." },
  { k: "addr", l: "Employer's Alberta business address", t: "ta", r: 1, full: 1 },
  { k: "website", l: "Employer website", t: "t" },
  { k: "type", l: "What the business does", t: "t", r: 1, h: "For example residential construction, long-term care, hotel, restaurant, trucking." },
  { k: "years", l: "Years the business has operated in Alberta", t: "n" },
  { k: "staff", l: "Number of employees in Alberta", t: "n" },
  { k: "related", l: "Is the applicant related to the owner, or an owner or shareholder of the business?", t: "yn", r: 1, full: 1 },
  { k: "related_details", l: "Explain the relationship or ownership", t: "t", r: 1, if: "emp.related=Yes", full: 1 },
  { k: "lmia", l: "Does the current work permit come from an LMIA, or is it LMIA-exempt?", t: "s", if: AB_IN, o: ["LMIA", "LMIA-exempt (employer-specific)", "Open work permit", "Not sure"] },
  { k: "lmia_no", l: "LMIA number(s)", t: "t", if: "emp.lmia=LMIA" },
  { k: "tourism", l: "Is the employer in tourism or hospitality (hotel, restaurant, attraction, tour operator)?", t: "yn", r: 1, h: "The Tourism and Hospitality Stream, and EOI points, need the employer to belong to a sector association (or be a Travel Alberta Experience Provider) and to have a WCB-Alberta account in an eligible industry code." },
  { k: "assoc", l: "Sector association membership (or Travel Alberta Experience Provider) and WCB-Alberta account", t: "t", r: 1, if: "emp.tourism=Yes", full: 1 },
  { k: "police", l: "Is the employer a police service that belongs to the Alberta Association of Chiefs of Police?", t: "yn", if: "about.ee_pathway=Law Enforcement Pathway" },
]};

const AB_RURAL = { id: "rural", title: "Rural Renewal community endorsement", if: `${AB_RR};job.location=A Rural Renewal designated community`, intro: "The Rural Renewal Stream needs an endorsement letter from a designated community, and you must have it when you submit the Worker EOI. A valid letter also earns EOI points in other streams.", fields: [
  { k: "community", l: "Designated community", t: "t", r: 1, h: "For example Brooks, Camrose, Lethbridge County, Olds, Taber, Westlock. We'll confirm it's designated." },
  { k: "endorse", l: "Endorsement letter", t: "s", r: 1, o: ["Have it", "Applied, waiting", "Not started"] },
  { k: "endorse_date", l: "Date of the endorsement letter", t: "d", r: 1, if: "rural.endorse=Have it" },
  { k: "endorse_expiry", l: "Expiry date of the endorsement letter", t: "d", if: "rural.endorse=Have it" },
]};

const AB_EXP_SUM = { id: "exp_sum", title: "Work experience summary", intro: "AAIP counts full-time work in the occupation. The Alberta Opportunity Stream needs at least 12 months of full-time work in the last 18 months (Alberta, elsewhere in Canada or abroad); work in Alberta and in Canada earns extra EOI points. Post-graduation work permit holders have their own rules, which we'll check.", fields: [
  { k: "total", l: "Total full-time experience in the occupation of the job offer", t: "s", r: 1, o: ["Less than 6 months", "6 to 11 months", "12 to 23 months", "2 years or more"] },
  { k: "alberta", l: "Full-time experience in Alberta", t: "s", r: 1, o: ["None", "Less than 6 months", "6 to 11 months", "12 months or more"] },
  { k: "canada", l: "Full-time experience elsewhere in Canada (outside Alberta)", t: "s", r: 1, o: ["None", "Less than 6 months", "6 to 11 months", "12 months or more"] },
  { k: "abroad", l: "Full-time experience outside Canada", t: "s", r: 1, o: ["None", "Less than 6 months", "6 to 11 months", "12 months or more"] },
  { k: "pgwp", l: "Is the applicant on a post-graduation work permit?", t: "yn", if: AB_IN },
  { k: "gaps", l: "Any gap of more than 3 months in work or study in the last 18 months? Explain.", t: "ta", full: 1 },
]};
const AB_EXP = { id: "exp", title: "Jobs in this occupation", intro: "List every job in the same occupation as the Alberta offer, newest first. We need these for the reference letters and the EOI.", rep: { min: 1, max: 12, add: "Add a job" }, fields: [
  { k: "employer", l: "Employer", t: "t", r: 1 },
  { k: "title", l: "Job title", t: "t", r: 1 },
  { k: "noc", l: "NOC code (if known)", t: "t" },
  { k: "city", l: "City", t: "t", r: 1 },
  { k: "province", l: "Province or state", t: "t" },
  { k: "country", l: "Country", t: "c", r: 1 },
  { k: "from", l: "From", t: "d", r: 1 },
  { k: "to", l: "To (leave blank if current)", t: "d" },
  { k: "hours", l: "Hours per week", t: "n", r: 1 },
  { k: "status", l: "Status while doing this job (if in Canada)", t: "s", if: "@country=Canada", o: ["Work permit – employer-specific", "Open work permit", "Post-graduation work permit", "Study permit – co-op", "Study permit – off-campus work", "Permanent resident", "Other"] },
  { k: "wage", l: "Wage", t: "t" },
  { k: "duties", l: "Main duties", t: "ta", r: 1, full: 1 },
  { k: "letter", l: "Can you get a reference letter from this employer?", t: "s", r: 1, o: ["Yes, I have it", "Yes, I can ask", "No – I have the old offer or contract", "No – explain in notes"] },
]};

const AB_EDU = { id: "education", title: "Education", intro: "Your highest completed credential, and where you finished it, earn EOI points. Education outside Canada needs an Educational Credential Assessment (ECA).", fields: [
  { k: "highest", l: "Highest level of education completed", t: "s", r: 1, o: ["Secondary (high school) or less", "Trade certificate or diploma", "Diploma or certificate (non-trades)", "Bachelor's degree", "Post-graduate diploma or certificate", "Master's degree", "Doctorate (PhD)"] },
  { k: "post_yn", l: "Has the applicant studied after secondary school?", t: "yn", r: 1 },
  { k: "where", l: "Where was the highest credential completed?", t: "s", r: 1, o: ["In Alberta", "Elsewhere in Canada", "Outside Canada"] },
  { k: "school", l: "School, program and year completed", t: "t", r: 1, full: 1 },
  { k: "eca", l: "Educational credential assessment (ECA) for education outside Canada", t: "s", r: 1, if: "education.where=Outside Canada", o: ["Have one", "Applied, waiting", "Don't have one"] },
  { k: "eca_details", l: "ECA organization (WES, IQAS, ICAS etc.), reference number, date and result", t: "t", r: 1, if: "education.eca=Have one", full: 1 },
  { k: "trade_cert", l: "Does the applicant hold an Alberta trade certificate (Alberta Apprenticeship and Industry Training)?", t: "yn", r: 1, full: 1 },
  { k: "trade_details", l: "Trade, certificate number and date", t: "t", r: 1, if: "education.trade_cert=Yes", full: 1 },
]};

const AB_REL = { id: "relative", title: "Family in Alberta", intro: "A parent, child, brother or sister (not in-laws) aged 18 or over who lives in Alberta and is a Canadian citizen or permanent resident earns EOI points.", fields: [
  { k: "has", l: "Does the applicant have a parent, child, brother or sister living in Alberta who is a Canadian citizen or permanent resident?", t: "yn", r: 1, full: 1 },
  { k: "name", l: "Their full name", t: "t", r: 1, if: "relative.has=Yes" },
  { k: "rel", l: "Relationship to the applicant", t: "s", r: 1, if: "relative.has=Yes", o: ["Parent", "Child", "Brother or sister", "Half or step brother or sister"] },
  { k: "status", l: "Their status", t: "s", r: 1, if: "relative.has=Yes", o: ["Canadian citizen", "Permanent resident"] },
  { k: "city", l: "City or town in Alberta where they live", t: "t", r: 1, if: "relative.has=Yes" },
  { k: "since", l: "Living in Alberta since", t: "d", if: "relative.has=Yes" },
]};

const AB_FAM = { id: "famsize", title: "Family coming with you", intro: "Your spouse or partner and dependent children are named in the AAIP application, and each adult signs the Dependants Authorization form.", fields: [
  { k: "spouse_incl", l: "Will the spouse or partner be included?", t: "s", r: 1, if: "marital.status=Married|Common-law", o: ["Yes", "No", "Not sure"] },
  { k: "spouse_where", l: "Where is the spouse or partner now, and their status?", t: "t", r: 1, if: "marital.status=Married|Common-law", full: 1 },
  { k: "kids", l: "Number of dependent children (under 22 and not married)", t: "n", r: 1 },
  { k: "adults18", l: "Number of dependants aged 18 or over", t: "n", h: "Each signs the Dependants Authorization and the Use of Representative form." },
  { k: "size", l: "Family size (you + spouse or partner + dependent children)", t: "n", r: 1 },
]};
const AB_FUNDS = { id: "funds", title: "Settlement funds", if: `${AB_RR}&about.where!=Inside Canada – in Alberta`, intro: "Rural Renewal applicants living outside Alberta must show settlement funds for the family size: money that is available and not borrowed, shown by a bank letter and 3 months of statements.", fields: [
  { k: "amount", l: "Total available funds (CAD)", t: "n", r: 1 },
  { k: "accounts", l: "Banks and accounts holding the funds", t: "ta", r: 1, full: 1 },
  { k: "debts", l: "Any loans or debts? List them.", t: "ta", full: 1, h: "The bank letter must list all debts." },
]};

const AB_HIST = { id: "abhist", title: "Earlier AAIP and PR applications", fields: [
  { k: "ab_before", l: "Has the applicant submitted an AAIP EOI or application before?", t: "yn", r: 1 },
  { k: "ab_before_details", l: "Numbers, stream, year and outcome (expired, withdrawn, refused, nominated)", t: "ta", r: 1, if: "abhist.ab_before=Yes", full: 1 },
  { k: "banned", l: "Has AAIP or any province ever refused an application for misrepresentation or banned the applicant?", t: "yn", r: 1, full: 1 },
  { k: "pnp_other", l: "Has the applicant applied to another province's nominee program or a federal PR program?", t: "yn", r: 1, full: 1 },
  { k: "pnp_other_details", l: "Which program, year and outcome", t: "ta", r: 1, if: "abhist.pnp_other=Yes", full: 1 },
  { k: "ab_intent", l: "Does the applicant intend to live and work in Alberta after becoming a permanent resident?", t: "yn", r: 1, full: 1 },
  { k: "changes", l: "Do you expect any change soon: new job, new employer, layoff, permit expiring, marriage or baby?", t: "ta", full: 1, h: "After applying, changes must be reported to AAIP in the portal's \"Update Employment Information\" tab." },
]};

const AB_TAIL = [{ ...ref("family"), intro: "For IRCC's Additional Family Information form (IMM 5406). Add the spouse or partner, every child (including adult, adopted and step-children), both parents and every brother and sister (including half and step). Include family members who are not coming and those who have died." }, ...["background", "military", "govpos", "memberships"].map(ref)];

const D_AB = [
  ...D_ID,
  { k: "language", l: "Language test result (full test report)", r: 1, if: "language.test_yn=Yes", h: "Needed to fill the Worker EOI and for the application. One valid test, less than 2 years old when you apply. No IELTS One Skill Retake." },
  { k: "language2", l: "Second language test result (English and French)", if: "language.second_yn=Yes" },
  { k: "spouse_lang", l: "Spouse or partner's language test result and ECA", r: 1, if: `${AB_EE}&about.ee_spouse=Yes`, h: "Needed when the Express Entry profile claims points for them." },
  { k: "resume", l: "Resume (CV)", r: 1 },
  { k: "offer", l: "Current Alberta job offer letter or employment contract", r: 1, if: "job.has_offer!=No", h: "On company letterhead: job title, duration, pay and other compensation, hours per week, work conditions and location, daily duties, minimum qualifications, a company contact with a business email, and signed by you and a manager with hiring authority." },
  { k: "emp_decl", l: "Employer Declaration and Authorization form, completed and signed by the employer", r: 1, if: `job.has_offer!=No&${AB_INVITED}`, h: "Required for the application. We can prepare it for your employer to sign; send it as soon as you are invited." },
  { k: "pay", l: "Latest 3 pay stubs from each employer", r: 1, h: "For the AAIP application, also upload every pay statement from the last 3 months from your current employer. They must meet Alberta Employment Standards: pay period, rate, hours, deductions and taxable benefits. Statements made with an online calculator aren't accepted." },
  { k: "t4", l: "T4 slips for the last two years", r: 1, h: "Every T4 from every Canadian employer for the last two tax years. Never worked in Canada? Leave it empty; you can still submit." },
  { k: "noa", l: "Notices of Assessment (NOA) from CRA for the last two years", r: 1, h: "Download them from CRA My Account. Never filed Canadian taxes? Leave it empty; you can still submit." },
  { k: "ref_letters", l: "Reference letters from present and past employers in this occupation", r: 1, h: "Same details as a job offer: title, dates, hours, pay, duties, signed by a manager with a business email. If an employer won't give one, upload that job's offer letter or contract." },
  { k: "permits", l: "Current and earlier work permits", r: 1, if: AB_IN },
  { k: "lmia", l: "LMIA confirmation letter and annex for each work permit, or proof of the LMIA exemption", r: 1, if: `${AB_IN}&emp.lmia=LMIA|LMIA-exempt (employer-specific)` },
  { k: "education", l: "Education documents from 12th grade onwards: certificates, diplomas, degrees, mark sheets and transcripts", r: 1, h: "Every level from 12th grade (or high school graduation) up to your highest credential, in Canada or abroad. For Canadian studies include the final transcript." },
  { k: "eca", l: "Educational credential assessment (ECA) report, if done", r: 1, h: "From an IRCC-designated organization (WES, IQAS, ICAS and others). Haven't done one? Leave it empty; you can still submit." },
  { k: "trade_cert", l: "Alberta trade certificate (Alberta Apprenticeship and Industry Training)", r: 1, if: "education.trade_cert=Yes" },
  { k: "licence", l: "Alberta licence, registration or certificate for the regulated occupation (or proof you applied)", r: 1, if: "job.regulated=Yes" },
  { k: "rel_birth", l: "Alberta relative: birth or adoption documents showing the direct relationship", r: 1, if: "relative.has=Yes" },
  { k: "rel_status", l: "Alberta relative: proof of Canadian citizenship or permanent residence", r: 1, if: "relative.has=Yes" },
  { k: "rel_res", l: "Alberta relative: valid Alberta ID and up to 3 recent bills at their home address", r: 1, if: "relative.has=Yes" },
  { k: "endorse", l: "Rural Renewal community endorsement letter", r: 1, if: "rural.endorse=Have it", h: "Needed when you submit the Worker EOI for the Rural Renewal Stream, and for the application." },
  { k: "wcb", l: "Tourism and hospitality employer: WCB-Alberta clearance letter showing the industry code or exempt activity", r: 1, if: `${AB_TH};emp.tourism=Yes` },
  { k: "assoc", l: "Tourism and hospitality employer: proof of sector association membership, or confirmation it is a Travel Alberta Experience Provider", r: 1, if: `${AB_TH};emp.tourism=Yes` },
  { k: "funds_letter", l: "Settlement funds: official bank letter (letterhead, your name, every account number, open date and balance, and all debts)", r: 1, if: `${AB_RR}&about.where!=Inside Canada – in Alberta` },
  { k: "funds_stmts", l: "Settlement funds: bank statements for the last 3 months", r: 1, if: `${AB_RR}&about.where!=Inside Canada – in Alberta` },
  { k: "ee_profile", l: "Express Entry profile summary (profile number, job seeker validation code, expiry, CRS)", r: 1, if: AB_EE },
  { k: "aaip_letters", l: "AAIP letters so far: EOI confirmation and score, invitation email, application submission or nomination letter", r: 1, if: AB_EOI },
  { k: "aaip_prev", l: "Letters from earlier AAIP files (refusal, withdrawal, expiry)", if: "abhist.ab_before=Yes" },
  { k: "dep_auth", l: "Spouse, Common-Law Partners and Dependants Authorization form, signed by you, your spouse or partner and each dependant 18 or over", if: AB_INVITED, h: "Only if your spouse or partner or any dependants are included. We prepare it for signature." },
  { k: "use_rep", l: "Use of Representative form, signed by you, your spouse or partner, dependants 18 or over and us", h: "We prepare it for signature." },
  { k: "marriage", l: "Marriage certificate", r: 1, if: "marital.status=Married" },
  { k: "common_law", l: "Statutory Declaration of Common-law Union (IMM 5409) and proof of living together", r: 1, if: "marital.status=Common-law" },
  { k: "divorce", l: "Divorce decree, separation agreement or death certificate", if: "marital.status=Divorced|Legally separated|Widowed|Annulled marriage" },
  { k: "kids_birth", l: "Birth certificates of dependent children naming both parents", r: 1, if: "famsize.kids&famsize.kids!=0" },
  { k: "spouse_docs", l: "Spouse or partner's passport and Canadian status document (if any)", if: "famsize.spouse_incl=Yes" },
  ...D_BACK.filter((d) => !["birth_cert", "consent_letter", "custodian"].includes(d.k)),
  D_POLICE,
  ...D_OTHER,
];

const AAIP_WORKER = {
  key: "aaip-worker",
  name: "Alberta PNP (AAIP) – Worker EOI and application",
  intro: "This form collects everything needed to submit an Alberta Advantage Immigration Program (AAIP) Worker Expression of Interest, and, if Alberta invites you, to complete the AAIP application for the Alberta Opportunity, Alberta Express Entry, Dedicated Health Care, Rural Renewal or Tourism and Hospitality stream, and then the permanent residence application. The Worker EOI is scored on your education, language, work experience, age, family in Alberta and your Alberta job offer, so answer those questions carefully. AAIP checks everything you declare when you are invited: wrong or fraudulent information can lead to refusal and a ban from AAIP, and a misrepresentation finding by IRCC. Answer every question truthfully and completely. Once invited, there are only 15 days to accept and 30 days to submit, so upload your documents early.",
  sections: [
    AB_ABOUT, ref("personal"),
    { ...ref("residence"), if: AB_OUT }, { ...ref("prev_res"), if: `residence.prev_yn=Yes&${AB_OUT}` },
    { ...ENTRY_IN, if: AB_IN }, { ...EXITS, if: `entry.exits_yn=Yes&${AB_IN}` },
    { ...STATUS_IN(), if: AB_IN, intro: "Most AAIP worker streams need you to hold a valid work permit (or maintained status) while you work in Alberta. Copy these from the permit you hold now." }, { ...PERMITS, if: `status.prev_yn=Yes&${AB_IN}` },
    ref("marital"), AB_LANG, ref("passport"), ref("contact"),
    AB_JOB, AB_EMP, AB_RURAL, AB_EXP_SUM, AB_EXP, AB_EDU, ref("schools"),
    AB_REL, ref("jobs"), BC_ADDR, AB_FAM, AB_FUNDS, AB_HIST, ref("travel"), ref("trips"),
    ...AB_TAIL, ...END,
  ],
  docs: D_AB,
};

/* ==================== PERMANENT RESIDENCE ====================
   Built from IRCC's document checklists and "Get your documents ready" pages, checked December 18, 2026:
   Express Entry (personalized e-APR checklist; canada.ca "Get your documents ready", modified 2026-10-16),
   Provincial Nominee non-Express Entry (IMM 0199; page modified 2026-06-05), Rural Community Immigration Pilot
   (IMM 0246 May 2026, IMM 0247, IMM 0248, IMM 0249), Francophone Community Immigration Pilot (IMM 0250, IMM 0251,
   IMM 0252, IMM 0253), Atlantic Immigration Program (IMM 0155, IMM 5501, IMM 0157; page modified 2026-05-28),
   spouse / common-law / conjugal sponsorship (IMM 5533 / IMM 5589 / IMM 5629, IMM 1344, IMM 5532),
   parents and grandparents (IMM 5771, IMM 5768, IMM 5748), dependent child (IMM 5534, IMM 5481 / IMM 1283) and
   humanitarian and compassionate (IMM 5280, IMM 5283). Forms the team fills in (IMM 0008, Schedule A IMM 5669,
   IMM 5406, IMM 5562, schedules, IMM 5476) come from the answers; the documents are what the client uploads.
   The Home Care Worker Immigration pilots (key "caregiver") are closed to new applications, so that form isn't built. */
const PR_IN = "about.where=Inside Canada";
const PR_OUT = "about.where=Outside Canada";
const PR_TESTS = ["CELPIP General", "IELTS General Training", "PTE Core", "TEF Canada", "TCF Canada"];

const PR_ABOUT = (fields, intro) => ({ id: "about", title: "About this application", intro, fields: [
  { k: "for_whom", l: "Who are you filling this form for?", t: "s", r: 1, o: ["Myself", "My spouse or partner", "My child", "My parent", "Another family member", "Someone else"] },
  { k: "filler_name", l: "Your full name (the person filling this form)", t: "t", r: 1, if: "about.for_whom!=Myself" },
  { k: "filler_rel", l: "Your relationship to the applicant", t: "t", r: 1, if: "about.for_whom!=Myself" },
  ...fields,
  { k: "where", l: "Where is the applicant living now?", t: "s", r: 1, o: ["Inside Canada", "Outside Canada"] },
  { k: "has_uci", l: "Does the applicant have a UCI (client ID)?", t: "yn", r: 1, h: "The 8 or 10 digit number on Canadian permits, visas, visitor records or IRCC letters." },
  { k: "uci", l: "UCI number", t: "t", r: 1, if: "about.has_uci=Yes" },
  { k: "service_lang", l: "Language for IRCC to contact the applicant", t: "s", r: 1, o: ["English", "French"] },
  { k: "prev_rep", l: "Did an agent, consultant or lawyer prepare any earlier Canadian application for the applicant?", t: "yn", r: 1, full: 1, h: "We compare earlier applications with this one so the answers match. Any difference can look like misrepresentation." },
  { k: "prev_rep_details", l: "Who, which application and year, and do you have a copy of what was sent?", t: "ta", r: 1, if: "about.prev_rep=Yes", full: 1 },
  { k: "source", l: "How did you hear about us?", t: "t" },
]});

const PR_LANG = (intro) => ({ id: "language", title: "Languages and language test", intro: intro || "IRCC accepts CELPIP-General, IELTS General Training or PTE Core for English and TEF Canada or TCF Canada for French. Results must be less than 2 years old on the day the application is submitted. Copy the scores exactly from the test report.", fields: [
  { k: "native", l: "Native language (first language learned at home)", t: "t", r: 1 },
  { k: "comm", l: "Can communicate in", t: "s", r: 1, o: ["English", "French", "Both", "Neither"] },
  { k: "test_yn", l: "Has the applicant taken an approved language test?", t: "s", r: 1, o: ["Yes", "Booked", "Not yet"] },
  { k: "test", l: "Test", t: "s", r: 1, if: "language.test_yn=Yes|Booked", o: PR_TESTS },
  { k: "test_date", l: "Test date", t: "d", r: 1, if: "language.test_yn=Yes|Booked" },
  { k: "trf", l: "Test report / registration number", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "listening", l: "Listening score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "reading", l: "Reading score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "writing", l: "Writing score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "speaking", l: "Speaking score", t: "t", r: 1, if: "language.test_yn=Yes" },
  { k: "second_yn", l: "Has the applicant taken a test in the other official language too?", t: "yn", if: "language.test_yn=Yes" },
  { k: "second", l: "Second test: name, date and the four scores", t: "t", r: 1, if: "language.second_yn=Yes", full: 1 },
]});

const PR_EDU = { id: "education", title: "Education", intro: "Education completed outside Canada needs an Educational Credential Assessment (ECA) from an IRCC-designated organization to count.", fields: [
  { k: "highest", l: "Highest level of education completed", t: "s", r: 1, o: ["Secondary (10th / 12th) or less", "Trade certificate or apprenticeship", "One-year diploma or certificate", "Two-year diploma", "Three-year (or longer) diploma or bachelor's degree", "Two or more credentials, one of 3+ years", "Master's or professional degree (medicine, law, dentistry)", "Doctorate (PhD)"] },
  { k: "post_yn", l: "Has the applicant studied after secondary school?", t: "yn", r: 1 },
  { k: "where", l: "Where was the highest credential completed?", t: "s", r: 1, if: "education.post_yn=Yes", o: ["In Canada", "Outside Canada", "Both (credentials in and outside Canada)"] },
  { k: "eca", l: "Educational credential assessment (ECA)", t: "s", r: 1, if: "education.where=Outside Canada|Both (credentials in and outside Canada)", o: ["Have one", "Applied, waiting", "Don't have one"] },
  { k: "eca_details", l: "ECA organization (WES, ICAS, IQAS, CES, ICES, MCC, PEBC), reference number, date and result", t: "t", r: 1, if: "education.eca=Have one", full: 1 },
  { k: "trade_cert", l: "Does the applicant hold a Canadian certificate of qualification in a trade (from a province or territory)?", t: "yn", r: 1, full: 1 },
  { k: "trade_details", l: "Trade, province, certificate number and date", t: "t", r: 1, if: "education.trade_cert=Yes", full: 1 },
]};

const PR_EXP = (intro) => ({ id: "exp", title: "Work experience for this application", intro: intro || "List every job you'll use to qualify, newest first: paid, at least 30 hours a week (or the same in part-time). We need these for the reference letters.", rep: { min: 1, max: 15, add: "Add a job" }, fields: [
  { k: "employer", l: "Employer", t: "t", r: 1 },
  { k: "title", l: "Job title", t: "t", r: 1 },
  { k: "noc", l: "NOC 2021 code (if known)", t: "t" },
  { k: "city", l: "City", t: "t", r: 1 },
  { k: "province", l: "Province or state", t: "t" },
  { k: "country", l: "Country", t: "c", r: 1 },
  { k: "from", l: "From", t: "d", r: 1 },
  { k: "to", l: "To (leave blank if current)", t: "d" },
  { k: "hours", l: "Hours per week", t: "n", r: 1 },
  { k: "status", l: "Status while doing this job (if in Canada)", t: "s", if: "@country=Canada", o: ["Work permit – employer-specific", "Open work permit", "Post-graduation work permit", "Study permit (doesn't count for CEC)", "Permanent resident", "Self-employed", "Other"] },
  { k: "wage", l: "Wage", t: "t" },
  { k: "duties", l: "Main duties", t: "ta", r: 1, full: 1 },
  { k: "letter", l: "Can you get a reference letter from this employer?", t: "s", r: 1, o: ["Yes, I have it", "Yes, I can ask", "No – explain in notes"] },
]});

const PR_OFFER = (intro, cond) => ({ id: "offer", title: "The job offer", if: cond, intro, fields: [
  { k: "employer", l: "Employer's legal business name", t: "t", r: 1 },
  { k: "contact", l: "Employer contact (name, title, phone, email)", t: "ta", r: 1, full: 1 },
  { k: "job_title", l: "Job title", t: "t", r: 1 },
  { k: "noc", l: "NOC 2021 code", t: "t", r: 1 },
  { k: "work_city", l: "City or town of work", t: "t", r: 1 },
  { k: "wage", l: "Wage", t: "t", r: 1 },
  { k: "hours", l: "Hours per week", t: "n", r: 1 },
  { k: "permanent", l: "Is the job full-time and non-seasonal, with no end date?", t: "s", r: 1, o: ["Yes", "No", "Not sure"] },
  { k: "start", l: "Start date (or the date you started)", t: "d" },
  { k: "working_now", l: "Is the applicant already working for this employer?", t: "yn", r: 1 },
  { k: "duties", l: "Main duties", t: "ta", r: 1, full: 1 },
  { k: "fee", l: "Did the applicant or anyone pay money to get this job offer?", t: "yn", r: 1, full: 1, h: "Employers and recruiters may not charge workers for a job offer. Tell us honestly; we'll advise you." },
  { k: "fee_details", l: "Who was paid, how much and when", t: "t", r: 1, if: "offer.fee=Yes", full: 1 },
]});

const PR_FAM = { id: "famsize", title: "Family members on this application", intro: "IRCC needs every family member listed, even those not coming: your spouse or partner and every dependent child (under 22 and not married or in a common-law relationship). Family members not listed now generally can't be sponsored later.", fields: [
  { k: "spouse_incl", l: "Will the spouse or partner come to Canada with the applicant?", t: "s", r: 1, if: "marital.status=Married|Common-law", o: ["Yes", "No, but they'll be examined", "Not sure"] },
  { k: "spouse_where", l: "Where does the spouse or partner live now, and what is their status there?", t: "t", r: 1, if: "marital.status=Married|Common-law", full: 1 },
  { k: "kids", l: "Number of dependent children", t: "n", r: 1 },
  { k: "kids_coming", l: "How many of them are coming to Canada?", t: "n", if: "famsize.kids&famsize.kids!=0" },
  { k: "other_parent", l: "Does any child coming to Canada have another parent who isn't coming?", t: "yn", if: "famsize.kids&famsize.kids!=0", full: 1, h: "IRCC needs that parent's signed consent (IMM 5604) with a copy of their ID, or a custody order." },
  { k: "adopted", l: "Is any child adopted?", t: "yn", if: "famsize.kids&famsize.kids!=0" },
  { k: "adults18", l: "Number of family members aged 18 or over (including the spouse or partner)", t: "n", h: "Each one needs police certificates." },
  { k: "size", l: "Family size (applicant + spouse or partner + dependent children, coming or not)", t: "n", r: 1 },
]};

const PR_FUNDS = (cond, intro) => ({ id: "funds", title: "Settlement funds", if: cond, intro: intro || "IRCC needs proof that the money is available, transferable and not borrowed, enough for your family size. Official letters from each bank are the main proof.", fields: [
  { k: "amount", l: "Total funds available (CAD)", t: "n", r: 1 },
  { k: "where", l: "Banks and countries where the money is held", t: "ta", r: 1, full: 1 },
  { k: "owner", l: "Whose name is the money in?", t: "s", r: 1, o: ["Applicant", "Applicant and spouse or partner (joint)", "Spouse or partner", "Someone else"], h: "Money in someone else's name (a parent, for example) generally doesn't count." },
  { k: "debts", l: "Any loans or debts? List them.", t: "ta", full: 1 },
  { k: "recent", l: "Any large deposits in the last 6 months? Where did the money come from?", t: "ta", full: 1, h: "IRCC asks about large recent deposits. Gifts need a gift deed and proof of the giver's funds." },
]});

const PR_HIST = { id: "prhist", title: "Earlier applications and plans", fields: [
  { k: "pr_before", l: "Has the applicant applied for permanent residence in Canada before (any program, including Express Entry profiles)?", t: "yn", r: 1, full: 1 },
  { k: "pr_before_details", l: "Program, year, file number and outcome", t: "ta", r: 1, if: "prhist.pr_before=Yes", full: 1 },
  { k: "quebec", l: "Does the applicant plan to live in Quebec?", t: "yn", r: 1, h: "Quebec runs its own selection; most federal programs don't apply to people planning to live there." },
  { k: "settle", l: "Province or territory where the applicant plans to live", t: "t", r: 1 },
  { k: "changes", l: "Do you expect any change soon: new job, new employer, layoff, permit expiring, marriage, divorce or baby?", t: "ta", full: 1, h: "Changes must be reported to IRCC while the application is in process." },
]};

const PR_SPINE_TOP = (status) => [
  ref("personal"),
  { ...ref("residence"), if: PR_OUT }, { ...ref("prev_res"), if: `residence.prev_yn=Yes&${PR_OUT}` },
  { ...ENTRY_IN, if: PR_IN }, { ...EXITS, if: `entry.exits_yn=Yes&${PR_IN}` },
  { ...STATUS_IN(), if: PR_IN, intro: status || "Copy these from the permit or visitor record you hold now." }, { ...PERMITS, if: `status.prev_yn=Yes&${PR_IN}` },
  ref("marital"),
];
const PR_SPINE_END = [ref("jobs"), BC_ADDR, ref("travel"), ref("trips"),
  { ...ref("family"), intro: "For IRCC's Additional Family Information form (IMM 5406). Add the spouse or partner, every child (including adult, adopted and step-children), both parents and every brother and sister (including half and step). Include those not coming and those who have died." },
  ...["background", "military", "govpos", "memberships"].map(ref), ...END];

const PR_FAM_KIDS = { ...PR_FAM, intro: "List every dependent child of the applicant (under 22 and not married or in a common-law relationship), coming or not.", fields: PR_FAM.fields.filter((f) => !["spouse_incl", "spouse_where"].includes(f.k)) };

/* ----- documents ----- */
const D_PR_ID = [
  ...D_ID,
  { k: "birth_cert", l: "Birth certificate", r: 1, h: "Naming both parents. If it doesn't exist, a letter explaining why and another official proof of birth." },
  { k: "name_docs", l: "Legal name or date-of-birth change documents", if: "personal.other_names_yn=Yes" },
  { k: "res_status", l: "Proof of legal status in the country where you live (residence card, permit or visa)", r: 1, if: `${PR_OUT}&residence.status!=Citizen` },
];
const D_PR_IN = [
  { k: "status_doc", l: "Current Canadian permit (work or study permit, or visitor record)", r: 1, if: `${PR_IN}&status.doc_type=Work permit|Study permit|Visitor record|Temporary resident permit` },
  { k: "prev_permits", l: "Earlier Canadian permits and visitor records", r: 1, if: `${PR_IN}&status.prev_yn=Yes` },
  { k: "maint_proof", l: "Proof of an application still in process (IRCC submission confirmation or AOR)", r: 1, if: `${PR_IN}&status.maintained=Yes` },
];
const D_PR_FAMILY = [
  { k: "marriage", l: "Marriage certificate", r: 1, if: "marital.status=Married" },
  { k: "common_law", l: "Statutory Declaration of Common-law Union (IMM 5409) and proof of at least 12 months living together", r: 1, if: "marital.status=Common-law", h: "Joint lease or property, joint bank account, bills and IDs at the same address, covering 12 months in a row. We prepare IMM 5409 for both of you to sign by hand." },
  { k: "divorce", l: "Final divorce or annulment certificate, or death certificate of a former spouse (for every earlier marriage)", r: 1, if: "marital.status=Divorced|Annulled marriage|Widowed;marital.prev_yn=Yes" },
  { k: "separation", l: "Separation agreement or proof of separation", if: "marital.status=Legally separated" },
  { k: "spouse_docs", l: "Spouse or partner: passport, birth certificate and photo", r: 1, if: "marital.status=Married|Common-law" },
  { k: "kids_birth", l: "Birth certificates of every dependent child, naming both parents", r: 1, if: "famsize.kids&famsize.kids!=0" },
  { k: "kids_passports", l: "Passports and photos of the dependent children", r: 1, if: "famsize.kids&famsize.kids!=0" },
  { k: "custody", l: "For a child whose other parent isn't coming: that parent's signed consent (IMM 5604) with a copy of their ID, or a custody order or death certificate", r: 1, if: "famsize.other_parent=Yes" },
  { k: "adoption", l: "Adoption papers from the recognized authority", r: 1, if: "famsize.adopted=Yes" },
];
const D_PR_WORK = [
  { k: "language", l: "Language test result (full test report)", r: 1, if: "language.test_yn=Yes", h: "Less than 2 years old on the day the application is submitted." },
  { k: "language2", l: "Second language test result", if: "language.second_yn=Yes" },
  { k: "resume", l: "Resume (CV)", r: 1 },
  { k: "education", l: "Education documents from 12th grade onwards: certificates, diplomas, degrees, mark sheets and transcripts", r: 1 },
  { k: "eca", l: "Educational credential assessment (ECA) report, if done", r: 1, if: "education.eca=Have one", h: "From an IRCC-designated organization (WES, ICAS, IQAS, CES, ICES, MCC or PEBC)." },
  { k: "trade_cert", l: "Canadian certificate of qualification in a trade", r: 1, if: "education.trade_cert=Yes" },
  { k: "ref_letters", l: "Reference letters for every job used to qualify", r: 1, h: "On company letterhead, signed by a supervisor or HR, with the company's address, phone and email: job title, start and end dates, hours per week, salary, and the main duties. Self-employed: business registration, contracts and income proof." },
  { k: "t4", l: "T4 slips for the last two years", r: 1, h: "Every T4 from every Canadian employer for the last two tax years. Never worked in Canada? Leave it empty; you can still submit." },
  { k: "noa", l: "Notices of Assessment (NOA) from CRA for the last two years", r: 1, h: "Download them from CRA My Account. Never filed Canadian taxes? Leave it empty; you can still submit." },
  { k: "paystubs3", l: "Latest 3 pay stubs from each employer", r: 1 },
];
const D_PR_FUNDS = (cond) => [
  { k: "funds_letters", l: "Official letters from every bank or financial institution holding your funds", r: 1, if: cond, h: "On the bank's letterhead, with its contact details and your name: every current account and loan, account numbers, date each account was opened, current balance and the average balance for the last 6 months." },
  { k: "funds_stmts", l: "Bank statements for the last 6 months for those accounts", r: 1, if: cond },
  { k: "funds_gift", l: "Gift deed and proof of the giver's funds, for any gifted money", if: cond },
];
const D_PR_END = [
  { k: "photos", l: "Digital photos of the applicant and every family member", r: 1, h: "Taken within the last 12 months, plain light background, face and shoulders centred, no glasses." },
  { k: "police_pr", l: "Police certificates for the applicant and every family member 18 or over, from every country (not Canada) where they lived 6 months or more in a row since age 18", r: 1, h: "Start early: some countries take months. If one isn't ready, upload proof you asked for it." },
  { k: "medical", l: "Immigration medical exam confirmation (IMM 1017 or eMedical information sheet), if done", h: "IRCC usually asks for the exam after you apply. If you had one in the last 12 months, upload it." },
  ...D_BACK.filter((d) => !["birth_cert", "consent_letter", "custodian"].includes(d.k)),
  { k: "missing_letter", l: "Letter explaining any document you can't get, and what you did to get it", h: "IRCC can return an application as incomplete if a required document is missing without an explanation." },
  ...D_OTHER,
];

/* ----- Express Entry ----- */
const EE_PROGRAMS = ["Canadian Experience Class", "Federal Skilled Worker", "Federal Skilled Trades", "Provincial Nominee Program (Express Entry stream)", "Not sure"];
const EE_NOFUNDS = "about.program=Canadian Experience Class;ee.job_offer=Yes&about.where=Inside Canada";
const EE = {
  key: "ee",
  name: "Express Entry – permanent residence (CEC, FSW, FST, PNP)",
  intro: "This form collects everything needed to build or update an Express Entry profile and, once invited, to submit the electronic application for permanent residence (e-APR) within 60 days. Everything you claim in the profile must be proven with documents after the invitation; a claim you can't prove can lead to refusal or a finding of misrepresentation. Answer every question truthfully and completely.",
  sections: [
    PR_ABOUT([
      { k: "program", l: "Program you qualify for (or were invited under)", t: "s", r: 1, o: EE_PROGRAMS, h: "When you qualify for more than one, IRCC invites under the Canadian Experience Class first, then Federal Skilled Worker, then Federal Skilled Trades." },
      { k: "stage", l: "Where are you in Express Entry?", t: "s", r: 1, o: ["No profile yet", "Profile in the pool", "Invited to apply (ITA)", "Application submitted (AOR received)"] },
      { k: "profile_no", l: "Express Entry profile number", t: "t", r: 1, if: "about.stage!=No profile yet" },
      { k: "jsvc", l: "Job seeker validation code", t: "t", if: "about.stage!=No profile yet" },
      { k: "expiry", l: "Profile expiry date", t: "d", if: "about.stage=Profile in the pool" },
      { k: "crs", l: "CRS score", t: "n", if: "about.stage!=No profile yet" },
      { k: "category", l: "Category of the draw you were invited in (if any)", t: "t", if: "about.stage=Invited to apply (ITA)|Application submitted (AOR received)", h: "For example general, Canadian Experience Class, French, health care, trades, STEM." },
      { k: "ita_date", l: "Date of the invitation to apply", t: "d", r: 1, if: "about.stage=Invited to apply (ITA)|Application submitted (AOR received)", h: "The complete application is due 60 days after the invitation. Tell us the date right away." },
      { k: "app_no", l: "Application number (E…)", t: "t", if: "about.stage=Application submitted (AOR received)" },
    ], "Express Entry is a points-based pool for the Canadian Experience Class, Federal Skilled Worker and Federal Skilled Trades programs, and provincial nominee Express Entry streams."),
    ...PR_SPINE_TOP("For the Canadian Experience Class, work done while studying full-time doesn't count. Copy these from the permit you hold now."),
    PR_LANG(), ref("passport"), ref("contact"),
    { id: "ee", title: "Express Entry claims", intro: "Each claim adds CRS points and must be proven after the invitation.", fields: [
      { k: "job_offer", l: "Does the applicant have a valid job offer from a Canadian employer?", t: "yn", r: 1, full: 1, h: "Since 2025 a job offer no longer adds CRS points, but a valid offer can still exempt you from proof of funds and helps Federal Skilled Worker eligibility." },
      { k: "lmia", l: "Is the job offer supported by an LMIA, or LMIA-exempt with at least a year on that employer's work permit?", t: "s", if: "ee.job_offer=Yes", o: ["LMIA", "LMIA-exempt work permit with this employer", "Neither", "Not sure"] },
      { k: "nomination", l: "Does the applicant have a provincial or territorial nomination?", t: "yn", r: 1 },
      { k: "nom_details", l: "Province, stream, nomination date and expiry", t: "t", r: 1, if: "ee.nomination=Yes", full: 1 },
      { k: "sibling", l: "Does the applicant or the spouse have a brother or sister in Canada (18+, citizen or PR, living in Canada)?", t: "yn", r: 1, full: 1 },
      { k: "sibling_details", l: "Sibling's name, status and city", t: "t", r: 1, if: "ee.sibling=Yes", full: 1 },
      { k: "spouse_points", l: "Does the profile claim points for the spouse or partner's language, education or Canadian work?", t: "yn", if: "marital.status=Married|Common-law" },
      { k: "french", l: "Does the applicant have French at NCLC 7 or higher in all four skills?", t: "yn" },
    ]},
    PR_EDU, ref("schools"), PR_EXP(), PR_OFFER("Copy the details from the signed job offer letter.", "ee.job_offer=Yes"),
    PR_FAM, PR_FUNDS("about.program!=Canadian Experience Class", "Federal Skilled Worker and Federal Skilled Trades applicants must show settlement funds for their family size, unless they are authorized to work in Canada and have a valid job offer. Canadian Experience Class applicants don't need proof of funds."),
    PR_HIST, ...PR_SPINE_END,
  ],
  docs: [
    ...D_PR_ID, ...D_PR_IN, ...D_PR_WORK,
    { k: "offer_letter", l: "Job offer letter (and LMIA, or the work permit showing the LMIA exemption)", r: 1, if: "ee.job_offer=Yes" },
    { k: "nomination_cert", l: "Provincial or territorial nomination certificate", r: 1, if: "ee.nomination=Yes" },
    { k: "sibling_docs", l: "Sibling in Canada: birth certificates showing a shared parent, their citizenship or PR proof, and proof they live in Canada", r: 1, if: "ee.sibling=Yes" },
    { k: "spouse_claims", l: "Spouse or partner's language test, ECA and Canadian work proof (for the points claimed)", r: 1, if: "ee.spouse_points=Yes" },
    { k: "ee_profile", l: "Express Entry profile summary and invitation letter", r: 1, if: "about.stage!=No profile yet" },
    ...D_PR_FUNDS("about.program!=Canadian Experience Class"),
    { k: "funds_exempt", l: "Letter explaining why proof of funds isn't needed (Canadian Experience Class, or a valid job offer and authorization to work in Canada)", if: EE_NOFUNDS },
    ...D_PR_FAMILY, ...D_PR_END,
  ],
};

/* ----- Provincial Nominee (non-Express Entry) ----- */
const PNP = {
  key: "pnp",
  name: "Provincial Nominee Program (PNP) – permanent residence after nomination (non-Express Entry)",
  intro: "For people a province or territory has already nominated through a non-Express Entry stream. This form collects everything for the federal permanent residence application in the PR Portal. Answer every question truthfully and completely; it must match what you told the province.",
  sections: [
    PR_ABOUT([
      { k: "province", l: "Nominating province or territory", t: "s", r: 1, o: PROVINCES.filter((p) => p !== "Quebec") },
      { k: "stream", l: "Provincial stream", t: "t", r: 1 },
      { k: "nom_no", l: "Nomination certificate or file number", t: "t", r: 1 },
      { k: "nom_date", l: "Nomination date", t: "d", r: 1 },
      { k: "nom_expiry", l: "Nomination expiry date", t: "d", r: 1, h: "The PR application must reach IRCC before the nomination expires." },
      { k: "business", l: "Is this a business or entrepreneur nomination?", t: "yn", r: 1 },
    ]),
    ...PR_SPINE_TOP(), PR_LANG(), ref("passport"), ref("contact"),
    PR_EDU, ref("schools"), PR_EXP(), PR_OFFER("The job offer the province nominated you for, if any.", "offer_yn.has=Yes"),
    PR_FAM, PR_HIST, ...PR_SPINE_END,
  ],
  docs: [
    { k: "nomination_cert", l: "Nomination confirmation from the province or territory (approval letter or official notice)", r: 1 },
    ...D_PR_ID, ...D_PR_IN, ...D_PR_WORK,
    { k: "offer_letter", l: "Job offer letter or employment contract", if: "offer_yn.has=Yes" },
    { k: "business_docs", l: "Business documents the province asked for (performance agreement, business registration)", if: "about.business=Yes" },
    ...D_PR_FAMILY, ...D_PR_END,
  ],
};
// PNP asks whether there is a job offer before the offer section
PNP.sections.splice(PNP.sections.findIndex((s) => s.id === "offer"), 0, { id: "offer_yn", title: "Job offer", fields: [{ k: "has", l: "Was the nomination based on a job offer?", t: "yn", r: 1 }] });

/* ----- Rural (RCIP) and Francophone (FCIP) community pilots ----- */
const COMM_PILOT = (key, name, pilot, forms, french) => ({
  key, name,
  intro: `For workers with a job offer from a designated employer and a recommendation from a participating community under the ${pilot}. This form collects everything for the permanent residence application in the PR Portal (${forms}). ${french ? "French at NCLC 5 or higher in all four skills is required. " : ""}Answer every question truthfully and completely; it must match what you gave the community.`,
  sections: [
    PR_ABOUT([
      { k: "community", l: "Community", t: "t", r: 1 },
      { k: "edo", l: "Economic development organization that recommended you", t: "t", r: 1 },
      { k: "rec_status", l: "Community recommendation", t: "s", r: 1, o: ["Received", "Applied, waiting", "Not yet"] },
      { k: "rec_date", l: "Recommendation date", t: "d", r: 1, if: "about.rec_status=Received", h: key === "rcip" ? "The pilot closes on December 31, 2026. With a recommendation dated on or before that day, apply under the pilot before the recommendation expires; later candidates go to the new Rural Community Immigration Program." : "Apply before the recommendation expires." },
      { k: "rec_no", l: "Recommendation number", t: "t", if: "about.rec_status=Received" },
      { k: "graduate", l: "Is the applicant using the exemption for recent graduates of a post-secondary program in the community (instead of work experience)?", t: "yn", r: 1, full: 1 },
    ]),
    ...PR_SPINE_TOP(), PR_LANG(french ? "French at NCLC 5 or higher in listening, speaking, reading and writing is required: TEF Canada or TCF Canada, less than 2 years old when you apply." : "The minimum language level depends on the TEER of the job (CLB 6 for TEER 0 and 1, CLB 5 for TEER 2 and 3, CLB 4 for TEER 4 and 5). Results must be less than 2 years old when you apply."),
    ref("passport"), ref("contact"),
    PR_OFFER("The full-time, non-seasonal job offer from the designated employer, on the program's Offer of Employment form signed by the employer.", ""),
    PR_EDU, ref("schools"),
    PR_EXP("At least 1 year (1,560 hours) of paid work in the last 3 years in one occupation related to the job offer, unless you use the recent graduate exemption."),
    PR_FAM, PR_FUNDS(`about.where=Outside Canada;status.current!=Worker`, "You must show settlement funds for your family size unless you are already working in Canada with a valid work permit."),
    PR_HIST, ...PR_SPINE_END,
  ],
  docs: [
    { k: "recommendation", l: `Community recommendation certificate (${forms.split(", ").pop()})`, r: 1, if: "about.rec_status=Received" },
    { k: "offer_form", l: `Offer of Employment form signed by the designated employer (${forms.split(", ")[1]})`, r: 1 },
    { k: "grad_docs", l: "Recent graduate: diploma or degree and transcript from the community's post-secondary school, and proof you lived in the community during your studies", r: 1, if: "about.graduate=Yes" },
    ...D_PR_ID, ...D_PR_IN, ...D_PR_WORK,
    ...D_PR_FUNDS(`about.where=Outside Canada;status.current!=Worker`),
    ...D_PR_FAMILY, ...D_PR_END,
  ],
});
const RCIP = COMM_PILOT("rcip", "Rural Community Immigration Pilot (RCIP) – permanent residence", "Rural Community Immigration Pilot", "IMM 0246 checklist, IMM 0247, IMM 0248, IMM 0249", false);
const FCIP = COMM_PILOT("fcip", "Francophone Community Immigration Pilot (FCIP) – permanent residence", "Francophone Community Immigration Pilot", "IMM 0250 checklist, IMM 0251, IMM 0252, IMM 0253", true);

/* ----- Atlantic Immigration Program ----- */
const AIP = {
  key: "aip",
  name: "Atlantic Immigration Program (AIP) – permanent residence",
  intro: "For candidates endorsed by New Brunswick, Newfoundland and Labrador, Nova Scotia or Prince Edward Island with a job offer from a designated employer. This form collects everything for the permanent residence application in the PR Portal (IMM 0155 checklist, IMM 5501 and the employer's IMM 0157). Answer every question truthfully and completely.",
  sections: [
    PR_ABOUT([
      { k: "province", l: "Endorsing province", t: "s", r: 1, o: ["New Brunswick", "Newfoundland and Labrador", "Nova Scotia", "Prince Edward Island"] },
      { k: "endorse_status", l: "Provincial endorsement", t: "s", r: 1, o: ["Received", "Applied, waiting", "Not yet"] },
      { k: "endorse_date", l: "Endorsement date", t: "d", r: 1, if: "about.endorse_status=Received" },
      { k: "endorse_no", l: "Endorsement or file number", t: "t", if: "about.endorse_status=Received" },
      { k: "graduate", l: "Is the applicant an international graduate of a recognized post-secondary school in an Atlantic province (instead of work experience)?", t: "yn", r: 1, full: 1 },
    ]),
    ...PR_SPINE_TOP(), PR_LANG("The minimum language level depends on the TEER of the job (CLB 5 for TEER 0 to 3, CLB 4 for TEER 4). Results must be less than 2 years old when you apply."), ref("passport"), ref("contact"),
    PR_OFFER("The job offer from the designated employer, on the Offer of Employment form (IMM 0157) signed by the employer.", ""),
    PR_EDU, ref("schools"),
    PR_EXP("At least 1 year (1,560 hours) of paid work in the last 5 years, unless you are an eligible international graduate."),
    PR_FAM, PR_FUNDS(`about.where=Outside Canada;status.current!=Worker`, "You must show settlement funds for your family size unless you are already working in Canada with a valid work permit."),
    PR_HIST, ...PR_SPINE_END,
  ],
  docs: [
    { k: "endorsement", l: "Confirmation of Provincial Endorsement", r: 1, if: "about.endorse_status=Received" },
    { k: "offer_form", l: "Offer of Employment to a Foreign National under the AIP (IMM 0157), signed by the employer", r: 1 },
    { k: "settlement_plan", l: "Settlement plan from a settlement service provider (if you have it)" },
    { k: "grad_docs", l: "International graduate: study permit(s), diploma and transcript, and proof you lived in the Atlantic province for at least 16 of the 24 months before graduating", r: 1, if: "about.graduate=Yes" },
    ...D_PR_ID, ...D_PR_IN, ...D_PR_WORK,
    ...D_PR_FUNDS(`about.where=Outside Canada;status.current!=Worker`),
    ...D_PR_FAMILY, ...D_PR_END,
  ],
};

/* ----- Family sponsorship: the sponsor ----- */
const SPONSOR = (extra = []) => ({ id: "sponsor", title: "The sponsor", intro: "The person in Canada who signs the sponsorship undertaking (IMM 1344).", fields: [
  { k: "name", l: "Sponsor's full name", t: "t", r: 1 },
  { k: "dob", l: "Sponsor's date of birth", t: "d", r: 1 },
  { k: "status", l: "Sponsor's status in Canada", t: "s", r: 1, o: ["Canadian citizen", "Permanent resident", "Registered under the Indian Act"] },
  { k: "since", l: "Citizen or permanent resident since", t: "d" },
  { k: "lives", l: "Does the sponsor live in Canada now?", t: "yn", r: 1, h: "Permanent residents must live in Canada. Citizens living abroad must show they will return when the person they sponsor becomes a permanent resident." },
  { k: "address", l: "Sponsor's address", t: "ta", r: 1, full: 1 },
  { k: "email", l: "Sponsor's email", t: "e", r: 1 },
  { k: "phone", l: "Sponsor's phone", t: "p", r: 1 },
  { k: "occupation", l: "Sponsor's occupation and employer", t: "t", r: 1 },
  { k: "quebec", l: "Does the sponsor live in Quebec?", t: "yn", r: 1, h: "Quebec residents also sign an undertaking with Quebec (MIFI)." },
  ...extra,
  { k: "prev_sponsor", l: "Has the sponsor sponsored anyone before (a spouse, partner, parent or anyone else)?", t: "yn", r: 1, full: 1 },
  { k: "prev_sponsor_details", l: "Who, when, and is that undertaking still in effect?", t: "ta", r: 1, if: "sponsor.prev_sponsor=Yes", full: 1 },
  { k: "was_sponsored", l: "Was the sponsor sponsored as a spouse or partner within the last 5 years?", t: "yn", r: 1, full: 1, h: "Then they generally can't sponsor a spouse or partner yet." },
  { k: "assistance", l: "Is the sponsor receiving social assistance for a reason other than a disability?", t: "yn", r: 1, full: 1 },
  { k: "default", l: "Has the sponsor ever defaulted on a sponsorship undertaking, a court-ordered support payment or an immigration loan?", t: "yn", r: 1, full: 1 },
  { k: "bankrupt", l: "Is the sponsor an undischarged bankrupt?", t: "yn", r: 1 },
  { k: "crime", l: "Has the sponsor been convicted of a violent or sexual offence, or an offence against a relative, or is under a removal order or in prison?", t: "yn", r: 1, full: 1 },
  { k: "crime_details", l: "Explain", t: "ta", r: 1, if: "sponsor.crime=Yes;sponsor.default=Yes", full: 1 },
]});
const D_SPONSOR = [
  { k: "sp_status", l: "Sponsor's proof of status: Canadian passport, citizenship certificate, PR card (both sides) or Confirmation of Permanent Residence", r: 1 },
  { k: "sp_id", l: "Sponsor's government photo ID", r: 1 },
  { k: "sp_lives", l: "Sponsor's proof of living in Canada (lease or property, recent bills, employment letter)", r: 1, if: "sponsor.lives=Yes" },
  { k: "sp_return", l: "Sponsor living abroad: proof they will return to Canada (job offer, lease, return ticket, plan)", r: 1, if: "sponsor.lives=No" },
  { k: "sp_prev", l: "Earlier sponsorship papers (undertaking, letters), and divorce or separation papers from earlier sponsored spouses", if: "sponsor.prev_sponsor=Yes" },
  { k: "sp_quebec", l: "Quebec undertaking (CSQ or MIFI decision), if already received", if: "sponsor.quebec=Yes" },
];

/* ----- Spouse, common-law or conjugal partner ----- */
const SPOUSAL = {
  key: "spousal",
  name: "Spousal, common-law or conjugal partner sponsorship",
  intro: "For a Canadian citizen or permanent resident sponsoring their spouse, common-law partner or conjugal partner (and that person's dependent children). This form collects the sponsor's and the applicant's information and the proof of a genuine relationship that IRCC checks against its document checklist (IMM 5533, IMM 5589 or IMM 5629). Fill it in for the person being sponsored; the sponsor's part is near the top. Answer every question truthfully and completely: a relationship entered into mainly for immigration is refused.",
  sections: [
    PR_ABOUT([
      { k: "type", l: "Relationship being sponsored", t: "s", r: 1, o: ["Spouse (married)", "Common-law partner (lived together 12 months or more)", "Conjugal partner (couldn't live together or marry because of barriers)"] },
      { k: "class", l: "Where will the application be processed?", t: "s", r: 1, o: ["Spouse or common-law partner in Canada class (living together in Canada)", "Family class (applicant outside Canada, or wants to travel during processing)", "Not sure – advise me"], h: "In-Canada applicants can usually get an open work permit while waiting." },
      { k: "owp", l: "Does the applicant want an open work permit while the application is processed?", t: "yn", if: "about.class=Spouse or common-law partner in Canada class (living together in Canada)" },
    ]),
    SPONSOR(),
    { id: "relation", title: "Your relationship", intro: "IRCC uses these answers (Relationship Information and Sponsorship Evaluation, IMM 5532) to decide whether the relationship is genuine. Be precise with dates and places; they must match the documents.", fields: [
      { k: "met_date", l: "When did you first meet in person?", t: "d", r: 1 },
      { k: "met_place", l: "Where did you first meet (city and country)?", t: "t", r: 1 },
      { k: "met_how", l: "How did you meet? (introduced by family, online, at school or work…)", t: "ta", r: 1, full: 1 },
      { k: "rel_start", l: "When did the relationship begin?", t: "d", r: 1 },
      { k: "arranged", l: "Was the marriage arranged?", t: "yn", if: "about.type=Spouse (married)" },
      { k: "wedding_date", l: "Date of marriage", t: "d", r: 1, if: "about.type=Spouse (married)" },
      { k: "wedding_place", l: "Place of marriage (city, country) and type of ceremony", t: "t", r: 1, if: "about.type=Spouse (married)" },
      { k: "guests", l: "How many guests attended, and did both families attend?", t: "t", if: "about.type=Spouse (married)" },
      { k: "cohab", l: "Date you started living together", t: "d", r: 1, if: "about.type!=Conjugal partner (couldn't live together or marry because of barriers)" },
      { k: "live_now", l: "Do you live together now?", t: "yn", r: 1 },
      { k: "apart_why", l: "Why not, and how do you keep in touch?", t: "ta", r: 1, if: "relation.live_now=No", full: 1 },
      { k: "barriers", l: "What prevents you from living together or marrying?", t: "ta", r: 1, if: "about.type=Conjugal partner (couldn't live together or marry because of barriers)", full: 1 },
      { k: "visits", l: "Times you have been together in person (dates and places) since you met", t: "ta", r: 1, full: 1 },
      { k: "kids_together", l: "Do you have children together?", t: "yn", r: 1 },
      { k: "families_know", l: "Do both families know about and accept the relationship?", t: "yn", r: 1 },
      { k: "lang_shared", l: "Language(s) you speak together", t: "t", r: 1 },
      { k: "sp_married_before", l: "Has the sponsor been married or in a common-law relationship before?", t: "yn", r: 1 },
      { k: "sp_married_details", l: "Former partner's name, dates and how it ended", t: "ta", r: 1, if: "relation.sp_married_before=Yes", full: 1 },
    ]},
    ...PR_SPINE_TOP("Applicants in the spouse or common-law partner in Canada class must live with the sponsor in Canada. Copy these from the permit or visitor record you hold now."),
    PR_LANG("No language test is needed for sponsorship. Tell us which languages the applicant speaks."), ref("passport"), ref("contact"),
    { ...ref("education"), intro: "For the IRCC forms." }, ref("schools"),
    PR_FAM_KIDS, PR_HIST, ...PR_SPINE_END,
  ],
  docs: [
    ...D_SPONSOR,
    ...D_PR_ID, ...D_PR_IN,
    { k: "marriage", l: "Marriage certificate (registered with the civil authority)", r: 1, if: "about.type=Spouse (married)" },
    { k: "wedding", l: "Wedding photos, invitation and proof of the ceremony", if: "about.type=Spouse (married)" },
    { k: "common_law", l: "Statutory Declaration of Common-law Union (IMM 5409), signed by both of you", r: 1, if: "about.type=Common-law partner (lived together 12 months or more)", h: "We prepare it for both of you to sign by hand." },
    { k: "cohab_proof", l: "Proof you live (or lived) together: joint lease or mortgage, bills, bank statements, IDs or mail at the same address", r: 1, if: "about.type!=Conjugal partner (couldn't live together or marry because of barriers)" },
    { k: "joint_finance", l: "Shared finances: joint bank accounts or credit cards, insurance or pension naming each other, joint purchases", r: 1 },
    { k: "rel_photos", l: "Photos of you together over time (up to 20), each with the date, place and who is in it", r: 1 },
    { k: "communication", l: "Communication while apart: chats, calls and emails (up to 10 pages, with your names and dates visible)", if: "relation.live_now=No" },
    { k: "visits_proof", l: "Proof of visits: boarding passes, tickets, passport stamps, hotel bookings", if: "relation.live_now=No" },
    { k: "kids_together", l: "Birth certificates of children you have together", r: 1, if: "relation.kids_together=Yes" },
    { k: "barriers_proof", l: "Proof of the barriers that prevent you from living together or marrying", r: 1, if: "about.type=Conjugal partner (couldn't live together or marry because of barriers)" },
    { k: "family_letters", l: "Letters from family or friends who know you as a couple, with a copy of their ID" },
    { k: "sp_prev_marriage", l: "Sponsor: divorce, annulment or death certificate for every earlier marriage", r: 1, if: "relation.sp_married_before=Yes" },
    ...D_PR_FAMILY.filter((d) => !["marriage", "common_law", "spouse_docs"].includes(d.k)),
    ...D_PR_END,
  ],
};

/* ----- Parents and grandparents ----- */
const PGP = {
  key: "pgp",
  name: "Parents and grandparents sponsorship (PGP)",
  intro: "For a Canadian citizen or permanent resident invited to sponsor their parents or grandparents. This form collects the sponsor's income and status, the co-signer if any, and the parents' or grandparents' information and documents (IRCC checklist IMM 5771, Financial Evaluation IMM 5768). The sponsor must have met the minimum necessary income plus 30% in each of the 3 tax years before applying. Answer every question truthfully and completely.",
  sections: [
    PR_ABOUT([
      { k: "who", l: "Who is being sponsored?", t: "s", r: 1, o: ["Parent(s)", "Grandparent(s)"] },
      { k: "ita", l: "Has the sponsor received an invitation to apply for the parents and grandparents program?", t: "s", r: 1, o: ["Yes", "Submitted an interest to sponsor form, waiting", "No"], h: "IRCC only accepts applications from sponsors it invites. Since January 1, 2026 new ministerial instructions apply." },
      { k: "ita_date", l: "Invitation date and number", t: "t", r: 1, if: "about.ita=Yes", h: "The complete application is due by the deadline in the invitation." },
      { k: "super_visa", l: "Would a super visa work as an alternative while waiting?", t: "s", o: ["Yes, tell me more", "No", "Already have one"] },
    ]),
    SPONSOR([
      { k: "income1", l: "Sponsor's total income (line 15000 of the Notice of Assessment) – most recent tax year", t: "n", r: 1 },
      { k: "income2", l: "– the year before", t: "n", r: 1 },
      { k: "income3", l: "– two years before", t: "n", r: 1 },
      { k: "household", l: "Number of people in the sponsor's family unit (sponsor, spouse, dependent children, people sponsored before still under undertaking, plus everyone in this application)", t: "n", r: 1 },
      { k: "cra_consent", l: "Will the sponsor let IRCC get the tax information directly from CRA (giving the SIN on IMM 5768)?", t: "s", r: 1, o: ["Yes", "No – I'll send Notices of Assessment and the income sources form"] },
      { k: "cosigner", l: "Will the sponsor's spouse or common-law partner co-sign to add their income?", t: "yn", r: 1 },
      { k: "cosigner_details", l: "Co-signer's name, date of birth, status and income for each of the 3 years", t: "ta", r: 1, if: "sponsor.cosigner=Yes", full: 1 },
    ]),
    ...PR_SPINE_TOP("Copy these from the permit or visitor record the parent or grandparent holds now."),
    PR_LANG("No language test is needed. Tell us which languages the parent or grandparent speaks."), ref("passport"), ref("contact"),
    { ...ref("education"), intro: "For the IRCC forms." }, ref("schools"),
    { ...PR_FAM, intro: "Include the parent's or grandparent's spouse or partner and any dependent children (under 22). Everyone must be listed, coming or not." },
    PR_HIST, ...PR_SPINE_END,
  ],
  docs: [
    ...D_SPONSOR,
    { k: "noa_3", l: "Sponsor's Notices of Assessment from CRA for each of the 3 tax years before applying", r: 1, h: "Not needed if the sponsor lets IRCC get them from CRA (consent on IMM 5768), but useful for us to check the income." },
    { k: "income_proof", l: "Sponsor's other income proof: T4s, T5s, employment insurance statements, if the Notices of Assessment aren't used", if: "sponsor.cra_consent=No – I'll send Notices of Assessment and the income sources form" },
    { k: "cosigner_docs", l: "Co-signer: proof of status, Notices of Assessment for the 3 years, and marriage certificate or IMM 5409", r: 1, if: "sponsor.cosigner=Yes" },
    { k: "rel_parent", l: "Sponsor's birth certificate naming the parent being sponsored", r: 1 },
    { k: "rel_grandparent", l: "Sponsor's parent's birth certificate naming the grandparent", r: 1, if: "about.who=Grandparent(s)" },
    { k: "sp_adoption", l: "Adoption papers, if the sponsor was adopted" },
    { k: "ita_letter", l: "Invitation to apply (IRCC email or letter)", r: 1, if: "about.ita=Yes" },
    ...D_PR_ID, ...D_PR_IN,
    ...D_PR_FAMILY,
    ...D_PR_END,
  ],
};

/* ----- Dependent child ----- */
const DEPENDENT = {
  key: "dependent",
  name: "Dependent child sponsorship",
  intro: "For a Canadian citizen or permanent resident sponsoring their dependent child (under 22 and not married or in a common-law relationship, or 22 or older and depending on the parent because of a physical or mental condition). IRCC checklist IMM 5534. Fill it in for the child; the sponsor's part is near the top. Answer every question truthfully and completely.",
  sections: [
    PR_ABOUT([
      { k: "basis", l: "Why is the child a dependent child?", t: "s", r: 1, o: ["Under 22 and not married or in a common-law relationship", "22 or older, depending on the parent because of a physical or mental condition"] },
      { k: "relation", l: "The child is the sponsor's", t: "s", r: 1, o: ["Biological child", "Adopted child (adoption already complete)", "Child of the sponsor's spouse or partner"] },
      { k: "own_kids", l: "Does the child have dependent children of their own?", t: "yn", r: 1, h: "Then the sponsor must meet the minimum income (Financial Evaluation IMM 1283)." },
      { k: "other_parent", l: "Is the child's other parent alive and not the sponsor's spouse or partner?", t: "yn", r: 1, full: 1, h: "If the child is under 18, IRCC needs the other parent's consent or a custody order." },
    ]),
    SPONSOR(),
    ...PR_SPINE_TOP("Copy these from the permit or visitor record the child holds now."),
    PR_LANG("No language test is needed. Tell us which languages the child speaks."), ref("passport"), ref("contact"),
    { ...ref("education"), intro: "For the IRCC forms." }, ref("schools"),
    { id: "dep", title: "Dependency", if: "about.basis=22 or older, depending on the parent because of a physical or mental condition", fields: [
      { k: "condition", l: "The physical or mental condition, and since when", t: "ta", r: 1, full: 1 },
      { k: "support", l: "How has the sponsor supported the child financially since age 22?", t: "ta", r: 1, full: 1 },
    ]},
    PR_HIST, ...PR_SPINE_END,
  ],
  docs: [
    ...D_SPONSOR,
    { k: "child_birth", l: "Child's birth certificate naming the sponsor as a parent (both parents)", r: 1 },
    { k: "adoption_docs", l: "Adoption order and papers from the recognized authority", r: 1, if: "about.relation=Adopted child (adoption already complete)" },
    { k: "step_docs", l: "Marriage certificate or IMM 5409 between the sponsor and the child's parent", r: 1, if: "about.relation=Child of the sponsor's spouse or partner" },
    { k: "consent", l: "Other parent's signed consent (IMM 5604) with a copy of their ID, or a custody order or death certificate", r: 1, if: "about.other_parent=Yes" },
    { k: "dep_medical", l: "Medical reports on the condition, and proof of the sponsor's financial support since age 22", r: 1, if: "about.basis=22 or older, depending on the parent because of a physical or mental condition" },
    { k: "grandkids", l: "Birth certificates of the child's own dependent children", r: 1, if: "about.own_kids=Yes" },
    { k: "sp_income", l: "Sponsor's income proof for the minimum income (Notice of Assessment, employment letter)", r: 1, if: "about.own_kids=Yes" },
    ...D_ID, { k: "name_docs", l: "Legal name or date-of-birth change documents", if: "personal.other_names_yn=Yes" },
    { k: "res_status", l: "Proof of legal status in the country where the child lives", r: 1, if: `${PR_OUT}&residence.status!=Citizen` },
    ...D_PR_IN,
    { k: "photos", l: "Digital photo of the child", r: 1, h: "Taken within the last 12 months." },
    { k: "police_pr", l: "Police certificates, if the child is 18 or over, from every country (not Canada) where they lived 6 months or more in a row since 18", r: 1, if: "about.basis=22 or older, depending on the parent because of a physical or mental condition" },
    { k: "medical", l: "Immigration medical exam confirmation, if done" },
    ...D_BACK.filter((d) => !["birth_cert", "consent_letter", "custodian"].includes(d.k)),
    { k: "missing_letter", l: "Letter explaining any document you can't get, and what you did to get it" },
    ...D_OTHER,
  ],
};
DEPENDENT.sections = DEPENDENT.sections.filter((s) => s.id !== "famsize");

/* ----- Humanitarian and compassionate ----- */
const HC = {
  key: "hc",
  name: "Humanitarian and compassionate (H&C) – permanent residence from inside Canada",
  intro: "For people in Canada asking to become permanent residents on humanitarian and compassionate grounds because they don't qualify under another program (IRCC checklist IMM 5280, Supplementary Information IMM 5283). An H&C application is decided on its evidence: how settled you are in Canada, the best interests of any children affected, and the hardship you would face if you had to leave. Tell us everything, and upload proof for every point. Answer every question truthfully and completely.",
  sections: [
    PR_ABOUT([
      { k: "refugee", l: "Has the applicant made a refugee claim in Canada?", t: "s", r: 1, o: ["No", "Yes – still pending", "Yes – refused or withdrawn", "Yes – accepted"], h: "Within 12 months of a negative IRB or RAD decision, an H&C application generally can't be made unless it involves the best interests of a child or a serious risk to life or health." },
      { k: "refugee_details", l: "Claim number, dates and decision", t: "t", r: 1, if: "about.refugee!=No" },
      { k: "removal", l: "Has the applicant been given a removal order or a date to leave Canada?", t: "yn", r: 1 },
      { k: "removal_details", l: "Type of order, date, and any removal date", t: "t", r: 1, if: "about.removal=Yes" },
    ], "The H&C application is made from inside Canada."),
    ...PR_SPINE_TOP("Tell us your status now, even if it has expired."),
    PR_LANG("No language test is needed, but proof of English or French helps show you are settled in Canada."), ref("passport"), ref("contact"),
    { ...ref("education"), intro: "For the IRCC forms." }, ref("schools"),
    { id: "grounds", title: "Your humanitarian and compassionate grounds", intro: "This becomes your Supplementary Information form (IMM 5283) and your written submissions. Write in your own words; we'll organize it.", fields: [
      { k: "factors", l: "Which factors apply?", t: "t", r: 1, full: 1, h: "For example: settled in Canada (work, studies, community, property), family in Canada, best interests of a child, hardship back home (danger, discrimination, no health care, no family or home), health, family violence." },
      { k: "establish", l: "How you are settled in Canada: years here, work, studies, volunteering, community, home, taxes paid", t: "ta", r: 1, full: 1 },
      { k: "family_canada", l: "Family in Canada: who, their status, and how you depend on each other", t: "ta", full: 1 },
      { k: "children", l: "Are any children (in Canada or abroad) affected by this decision?", t: "yn", r: 1 },
      { k: "bioc", l: "Each child: name, age, status, school, health, and how the decision affects them", t: "ta", r: 1, if: "grounds.children=Yes", full: 1 },
      { k: "hardship", l: "What would happen if you had to return to your country (or another country)?", t: "ta", r: 1, full: 1 },
      { k: "health", l: "Health conditions and the treatment you get in Canada (and whether it's available back home)", t: "ta", full: 1 },
      { k: "violence", l: "Family violence or abuse that affects your situation", t: "ta", full: 1 },
      { k: "exemptions", l: "Requirements you need an exemption from (if known): for example, applying from outside Canada, not having status, a medical or criminal issue", t: "ta", full: 1 },
    ]},
    PR_FAM, PR_HIST, ...PR_SPINE_END,
  ],
  docs: [
    ...D_PR_ID, ...D_PR_IN,
    { k: "hc_letter", l: "Your own statement (letter) explaining why you are asking for H&C", r: 1 },
    { k: "establish_work", l: "Proof of work in Canada: employment letters, pay stubs, T4s and Notices of Assessment", r: 1 },
    { k: "t4", l: "T4 slips for the last two years", r: 1 },
    { k: "noa", l: "Notices of Assessment (NOA) from CRA for the last two years", r: 1 },
    { k: "paystubs3", l: "Latest 3 pay stubs from each employer", r: 1 },
    { k: "establish_home", l: "Proof of your home and finances in Canada: lease or property, bank statements, savings, insurance" },
    { k: "establish_comm", l: "Community ties: volunteer letters, religious or community groups, certificates, courses" },
    { k: "support_letters", l: "Letters of support from family, friends, employers and community members, with a copy of their ID", r: 1 },
    { k: "family_status", l: "Proof of status of family members in Canada (citizenship, PR card)", if: "grounds.family_canada" },
    { k: "bioc_docs", l: "For each child: birth certificate, school records and letters, medical records, and anything showing how the decision affects them", r: 1, if: "grounds.children=Yes" },
    { k: "hardship_docs", l: "Proof of hardship: country condition reports, news, letters, police or medical reports from your country", r: 1 },
    { k: "health_docs", l: "Medical reports and letters from your doctors", if: "grounds.health" },
    { k: "violence_docs", l: "Proof of family violence: police reports, protection orders, shelter or counsellor letters", if: "grounds.violence" },
    { k: "refugee_docs", l: "Refugee claim papers and decisions (Basis of Claim, IRB/RAD decisions)", r: 1, if: "about.refugee!=No" },
    { k: "removal_docs", l: "Removal order and any CBSA letters", r: 1, if: "about.removal=Yes" },
    { k: "language", l: "Proof of English or French (test result, course certificates)", if: "language.test_yn=Yes" },
    { k: "education", l: "Education documents from 12th grade onwards: certificates, diplomas, degrees, mark sheets and transcripts" },
    ...D_PR_FAMILY, ...D_PR_END,
  ],
};
HC.sections.find((s) => s.id === "about").fields = HC.sections.find((s) => s.id === "about").fields.map((f) => (f.k === "where" ? { ...f, o: ["Inside Canada"], h: "H&C under this form is only for people in Canada." } : f));

/* Tax and pay records asked in every work permit form (required; a client can still submit without them, with a warning). They replace the older combined Canadian
   "pay stubs and T4s" slot (key "pay") where a form had one, keeping its question-specific slots. */
const D_WP_TAX = [
  { k: "t4", l: "T4 slips for the last two years", r: 1, h: "Every T4 from every Canadian employer for the last two tax years. Never worked in Canada? Leave it empty; you can still submit." },
  { k: "noa", l: "Notices of Assessment (NOA) from CRA for the last two years", r: 1, h: "Download them from CRA My Account. Never filed Canadian taxes? Leave it empty; you can still submit." },
  { k: "paystubs3", l: "Latest 3 pay stubs from each employer", r: 1, h: "From every employer you work for now (in Canada or abroad), and your most recent ones from earlier employers." },
];
const WP_KEYS = ["wp-lmia-out", "wp-exempt-out", "c11-out", "c16-out", "sowp-out", "iec-out", "wp-ext", "wp-renew", "c11-in", "c16-in", "pgwp", "sowp-in", "bowp", "vowp", "restore-wp"];
const withWpTax = (f) => {
  if (!WP_KEYS.includes(f.key)) return f;
  const old = f.docs.some((d) => d.k === "pay" && /T4|pay stubs/i.test(d.l) && f.key !== "vowp");
  const keep = f.docs.filter((d) => !(old && d.k === "pay") && !D_WP_TAX.some((x) => x.k === d.k));
  // where the form had the older "pay" slot, the pay stub slot keeps that key so files already uploaded stay attached
  const tax = old ? D_WP_TAX.map((d) => (d.k === "paystubs3" ? { ...d, k: "pay" } : d)) : D_WP_TAX;
  const at = keep.findIndex((d) => d.k === "edu_canada"); const i = at < 0 ? keep.length : at + 1;
  return { ...f, docs: [...keep.slice(0, i), ...tax, ...keep.slice(i)] };
};

/* ----- Express Entry profile creation -----
   What IRCC asks to create the profile and enter the pool (before any invitation). Shorter than the full Express Entry
   form ("ee"), which collects the PR application after an invitation. Section and question keys match "ee" where the
   question is the same. Checked December 21, 2026: canada.ca "Get your documents ready" (modified 2026-10-16), "Job offer"
   (modified 2026-12-09) and the upfront medical exam rule (August 21, 2025). Police certificates and medical exams go in
   with the application after the invitation, so those slots are optional here. */
const pickF = (s, keys) => ({ ...s, fields: s.fields.filter((f) => keys.includes(f.k)) });
const dropF = (s, keys) => ({ ...s, fields: s.fields.filter((f) => !keys.includes(f.k)) });
const EP_SPOUSE = "marital.status=Married|Common-law";
const EP_COUNTS = `${EP_SPOUSE}&spouse.coming=Yes|Not sure&spouse.canadian!=Yes`;   // the spouse's points only count then
const EP_KIDS = "famsize.has=Yes";
const EP_EDU = PR_EDU.fields.find((f) => f.k === "highest").o;
const EE_PROFILE = {
  key: "ee-profile",
  name: "Express Entry – profile creation",
  intro: "This form collects what we need to create your Express Entry profile and enter the pool: you, your spouse or partner, your children, language test, education, work experience, job offer and funds. Every claim in the profile must be proven with documents if you are invited to apply, so copy scores, dates and names exactly from your documents. A claim you can't prove can lead to refusal or a finding of misrepresentation.",
  sections: [
    PR_ABOUT([
      { k: "program", l: "Program you think you qualify for", t: "s", r: 1, o: EE_PROGRAMS, h: "Not sure? Choose \"Not sure\" and we'll check it for you." },
      { k: "stage", l: "Do you have an Express Entry profile already?", t: "s", r: 1, o: ["No, this is my first", "Yes, it is active in the pool", "Yes, but it expired or was withdrawn"], h: "You can have only one active profile at a time." },
      { k: "profile_no", l: "Express Entry profile number", t: "t", r: 1, if: "about.stage!=No, this is my first&about.stage" },
      { k: "expiry", l: "Profile expiry date", t: "d", if: "about.stage!=No, this is my first&about.stage" },
      { k: "crs", l: "CRS score on that profile", t: "n", if: "about.stage!=No, this is my first&about.stage" },
    ], "Your profile is scored on age, education, language, work experience and other points. IRCC then invites the highest-ranked people to apply for permanent residence."),
    ref("personal"), dropF(ref("passport"), ["old_yn"]), ref("contact"),
    { ...pickF(ref("residence"), ["country", "status", "status_other", "from", "to"]), if: PR_OUT },
    { ...pickF(STATUS_IN(), ["current", "current_other", "doc_type", "doc_no", "doc_issue", "doc_expiry", "maintained", "maint_app"]), if: PR_IN, intro: "Copy these from the permit or visitor record you hold now." },
    pickF(ref("marital"), ["status", "date", "spouse_family", "spouse_given"]),
    { id: "spouse", title: "Spouse or common-law partner", if: EP_SPOUSE, intro: "Your spouse or partner must be in your profile even if they aren't coming to Canada. If they are coming, their education, language test and Canadian work can add points.", fields: [
      { k: "coming", l: "Will they come to Canada with the applicant?", t: "s", r: 1, o: ["Yes", "No", "Not sure"] },
      { k: "canadian", l: "Are they a Canadian citizen or permanent resident?", t: "yn", r: 1 },
      { k: "dob", l: "Date of birth", t: "d", r: 1 },
      { k: "sex", l: "Sex", t: "s", r: 1, o: ["Female", "Male", "Another gender (X)"] },
      { k: "birth", l: "City and country of birth", t: "t", r: 1 },
      { k: "citizenship", l: "Country of citizenship", t: "c", r: 1 },
      { k: "residence", l: "Country where they live now, and their status there", t: "t", r: 1 },
      { k: "passport_no", l: "Passport number", t: "t", if: "spouse.canadian!=Yes" },
      { k: "passport_exp", l: "Passport expiry date", t: "d", if: "spouse.canadian!=Yes" },
      { k: "uci", l: "UCI (client ID), if they have one", t: "t" },
      { k: "edu", l: "Highest level of education completed", t: "s", r: 1, if: EP_COUNTS, o: EP_EDU },
      { k: "eca", l: "Educational credential assessment (WES or other)", t: "s", r: 1, if: EP_COUNTS, o: ["Have one", "Applied, waiting", "Don't have one", "Not needed (studied in Canada)"] },
      { k: "eca_details", l: "Organization, reference number, date and result", t: "t", r: 1, if: `${EP_COUNTS}&spouse.eca=Have one`, full: 1 },
      { k: "test_yn", l: "Have they taken an approved language test?", t: "s", r: 1, if: EP_COUNTS, o: ["Yes", "Booked", "Not yet"] },
      { k: "test", l: "Test", t: "s", r: 1, if: `${EP_COUNTS}&spouse.test_yn=Yes|Booked`, o: PR_TESTS },
      { k: "test_date", l: "Test date", t: "d", r: 1, if: `${EP_COUNTS}&spouse.test_yn=Yes|Booked` },
      { k: "trf", l: "Test report / registration number", t: "t", r: 1, if: `${EP_COUNTS}&spouse.test_yn=Yes` },
      { k: "scores", l: "Listening, reading, writing and speaking scores", t: "t", r: 1, if: `${EP_COUNTS}&spouse.test_yn=Yes`, full: 1 },
      { k: "cdn_work", l: "Have they worked in Canada with a valid work permit in the last 10 years?", t: "yn", r: 1, if: EP_COUNTS, full: 1 },
      { k: "cdn_details", l: "Each job in Canada: employer, job title, NOC code (if known), dates and hours per week", t: "ta", r: 1, if: `${EP_COUNTS}&spouse.cdn_work=Yes`, full: 1 },
    ]},
    { id: "famsize", title: "Children and other dependants", intro: "List every dependent child, coming or not: yours, your spouse's or partner's, adopted and step-children. A dependent child is under 22 with no spouse or partner, or older and dependent on you because of a physical or mental condition. Family members you don't declare generally can't be sponsored later.", fields: [
      { k: "has", l: "Does the applicant, or the spouse or partner, have any children or other dependants?", t: "yn", r: 1, full: 1 },
      { k: "size", l: "Family size: applicant, spouse or partner and dependent children, coming or not", t: "n", r: 1, h: "This sets how much money you need to show." },
    ]},
    { id: "deps", title: "Each child or dependant", if: EP_KIDS, intro: "Fill in one entry for each person. Not sure if someone counts? Add them and we'll check. Parents, brothers and sisters can't be included in an Express Entry profile.", rep: { min: 1, max: 12, add: "Add a family member" }, fields: [
      { k: "relation", l: "Relationship to the applicant", t: "s", r: 1, o: ["Child", "Adopted child", "Step-child (child of spouse or partner)", "Grandchild (child of a dependent child)", "Other"] },
      { k: "relation_other", l: "Describe the relationship", t: "t", r: 1, if: "@relation=Other" },
      { k: "family_name", l: "Family name", t: "t", r: 1 },
      { k: "given_names", l: "Given names", t: "t" },
      { k: "sex", l: "Sex", t: "s", r: 1, o: ["Female", "Male", "Another gender (X)"] },
      { k: "dob", l: "Date of birth", t: "d", r: 1 },
      { k: "birth", l: "City and country of birth", t: "t", r: 1 },
      { k: "citizenship", l: "Country of citizenship", t: "c", r: 1 },
      { k: "marital", l: "Marital status", t: "s", r: 1, o: ["Single", "Married or common-law", "Other"] },
      { k: "residence", l: "Country where they live now", t: "c", r: 1 },
      { k: "coming", l: "Coming to Canada with the applicant?", t: "s", r: 1, o: ["Yes", "No", "Already a Canadian citizen or permanent resident", "Not sure"] },
      { k: "passport_no", l: "Passport number", t: "t" },
      { k: "passport_exp", l: "Passport expiry date", t: "d" },
    ]},
    PR_LANG("You need a test result before you can enter the pool. IRCC accepts CELPIP-General, IELTS General Training or PTE Core for English and TEF Canada or TCF Canada for French (IELTS Academic isn't accepted). Results must be less than 2 years old. Copy the scores exactly from the test report."),
    PR_EDU, ref("schools"),
    (() => { const s = PR_EXP("List every paid job in the last 10 years, in Canada and abroad, newest first. The NOC code depends on your real duties, not your job title, so describe them well."); const at = s.fields.findIndex((f) => f.k === "wage");
      return { ...s, title: "Work experience (last 10 years)", fields: [...s.fields.slice(0, at), { k: "student", l: "Were you a full-time student while doing this job?", t: "yn", if: "@country=Canada" }, ...s.fields.slice(at)] }; })(),
    { id: "ee", title: "Job offer, nomination and other points", fields: [
      { k: "cdn_work", l: "Has the applicant ever worked in Canada?", t: "yn", r: 1 },
      { k: "job_offer", l: "Does the applicant have a written job offer from a Canadian employer?", t: "yn", r: 1, full: 1, h: "Since November 3, 2026 an offer in an eligible high-wage occupation can add CRS points, and no LMIA is needed. Other valid offers can still help you qualify." },
      { k: "nomination", l: "Does the applicant have a provincial or territorial nomination?", t: "yn", r: 1 },
      { k: "nom_details", l: "Province, stream, certificate number, nomination date and expiry", t: "t", r: 1, if: "ee.nomination=Yes", full: 1 },
      { k: "sibling", l: "Does the applicant or the spouse have a brother or sister in Canada (18+, citizen or PR, living in Canada)?", t: "yn", r: 1, full: 1 },
      { k: "sibling_details", l: "Sibling's name, status and city", t: "t", r: 1, if: "ee.sibling=Yes", full: 1 },
      { k: "relative", l: "Any other relative in Canada who is a citizen or PR (parent, grandparent, child, aunt, uncle, niece, nephew)?", t: "yn", full: 1 },
      { k: "relative_details", l: "Relative's name, relationship, status and city", t: "t", r: 1, if: "ee.relative=Yes", full: 1 },
    ]},
    (() => { const s = PR_OFFER("Copy the details from the written offer. It must be for full-time work (30 hours a week or more), not seasonal, and for at least 1 year.", "ee.job_offer=Yes"); const at = s.fields.findIndex((f) => f.k === "work_city");
      return { ...s, fields: [...s.fields.slice(0, at), { k: "address", l: "Employer's full address", t: "t", r: 1, full: 1 }, ...s.fields.slice(at)] }; })(),
    PR_FUNDS("about.program!=Canadian Experience Class", "The profile asks how much money you have to settle in Canada. It must be available, transferable and not borrowed. Canadian Experience Class applicants, and people authorized to work in Canada with a valid job offer, don't need to show funds."),
    { ...PR_HIST, fields: [...PR_HIST.fields,
      { k: "refused", l: "Has anyone in the family ever been refused a visa, permit or entry, by Canada or any other country?", t: "yn", r: 1, full: 1 },
      { k: "refused_details", l: "Who, which country, what kind of application, date and reason", t: "ta", r: 1, if: "prhist.refused=Yes", full: 1 },
      { k: "crime", l: "Has anyone in the family ever been arrested, charged or convicted, in any country?", t: "yn", r: 1, full: 1 },
      { k: "crime_details", l: "Who, country, date and outcome", t: "ta", r: 1, if: "prhist.crime=Yes", full: 1 },
    ]},
    ...END,
  ],
  docs: [
    { k: "passport", l: "Passport: bio page and every page with a stamp, visa or marking", r: 1, h: "Scan in colour. A single PDF is best. If it expires within 6 months, start the renewal now." },
    D_ID.find((d) => d.k === "national_id"),
    { k: "language", l: "Language test report: IELTS General Training, CELPIP-General, PTE Core, TEF Canada or TCF Canada", r: 1, if: "language.test_yn=Yes", h: "The full report with all four scores, less than 2 years old." },
    { k: "language2", l: "Second language test report", if: "language.second_yn=Yes" },
    { k: "education", l: "Education documents from 12th grade onwards: certificates, diplomas, degrees, mark sheets and transcripts", r: 1 },
    { k: "eca", l: "Educational credential assessment (ECA) report: WES, ICAS, IQAS, CES, ICES, MCC or PEBC", r: 1, if: "education.eca=Have one", h: "The report made for immigration, less than 5 years old." },
    { k: "resume", l: "Resume (CV)", r: 1 },
    { k: "ref_letters", l: "Reference or experience letters for each job", r: 1, h: "On company letterhead, signed: job title, start and end dates, hours per week, salary and main duties. Don't have them yet? Upload offer letters or contracts for now." },
    ...D_WP_TAX.map((d) => ({ ...d, if: "ee.cdn_work=Yes" })),
    { k: "trade_cert", l: "Canadian certificate of qualification in a trade", r: 1, if: "education.trade_cert=Yes" },
    ...D_PR_IN.filter((d) => d.k !== "prev_permits"),
    { k: "offer_letter", l: "Written job offer or employment contract", r: 1, if: "ee.job_offer=Yes" },
    { k: "nomination_cert", l: "Provincial or territorial nomination certificate", r: 1, if: "ee.nomination=Yes" },
    { k: "sibling_docs", l: "Sibling in Canada: birth certificates showing a shared parent, their citizenship or PR proof, and proof they live in Canada", if: "ee.sibling=Yes" },
    { k: "funds_letters", l: "Proof of funds: bank letters or the last 6 months of statements", r: 1, if: "about.program!=Canadian Experience Class" },
    { k: "ee_profile", l: "Earlier Express Entry profile summary", if: "about.stage!=No, this is my first&about.stage" },
    { k: "marriage", l: "Marriage certificate", r: 1, if: "marital.status=Married" },
    { k: "common_law", l: "Proof of common-law relationship (at least 12 months living together)", r: 1, if: "marital.status=Common-law" },
    { k: "divorce", l: "Divorce or annulment certificate, separation agreement, or death certificate of a former spouse", if: "marital.status=Divorced|Legally separated|Annulled marriage|Widowed" },
    { k: "spouse_passport", l: "Spouse or partner: passport, or proof of Canadian citizenship or PR", r: 1, if: EP_SPOUSE },
    { k: "spouse_lang", l: "Spouse or partner: language test report", r: 1, if: `${EP_COUNTS}&spouse.test_yn=Yes` },
    { k: "spouse_edu", l: "Spouse or partner: education documents, and ECA report (WES or other) if done", r: 1, if: EP_COUNTS },
    { k: "spouse_work", l: "Spouse or partner: Canadian work permits and reference letters", r: 1, if: `${EP_COUNTS}&spouse.cdn_work=Yes` },
    { k: "kids_birth", l: "Children and dependants: birth certificate for each one, naming both parents", r: 1, if: EP_KIDS },
    { k: "kids_passports", l: "Children and dependants: passport for each one", r: 1, if: EP_KIDS },
    { k: "adoption", l: "Children and dependants: adoption or custody papers, if any", if: EP_KIDS },
    { k: "police_pr", l: "Police clearance certificates (PCC), for you and every family member 18 or over, if you have them", h: "Not needed to create the profile, but required with the application after an invitation: from every country (not Canada) where each person lived 6 months or more in a row since age 18. Some countries take months, so ask us when to start." },
    { k: "medical", l: "Immigration medical exam proof (IMM 1017B or information sheet), for you and every family member, if done", h: "Not needed to create the profile. Since August 21, 2025 it is required with the application after an invitation. Ask us before booking, because results are only valid for 12 months." },
    { k: "photos", l: "Digital photos of you and each family member, if you have them", h: "Needed after an invitation. Plain light background, face and shoulders centred." },
    { k: "refusals", l: "Refusal letters (any country)", r: 1, if: "prhist.refused=Yes" },
    { k: "court", l: "Court or police records", r: 1, if: "prhist.crime=Yes" },
    ...D_OTHER,
  ],
};

/* ----- Basic profile assessment -----
   One short form to understand a client before choosing a program: the applicant, spouse or partner and children, passports,
   status and permits, entries, last 10 years of work, education, language scores, refusals and criminal record, plus basic
   documents. Section and question keys match the full forms, so answers copy into the application chosen later
   (functions/_intake_copy.js). Keep it short: details only one program needs belong in that program's form. */
// Who is included is asked first; every spouse, child and other-applicant section and document opens from these answers.
const PA_SPOUSE = "famsize.inc_spouse=Yes", PA_OTHERS = "famsize.inc_others=Yes";
const PA_IN = "about.where=Inside Canada";
const PA_PERMIT = ["Work permit – employer-specific", "Open work permit", "Post-graduation work permit", "Study permit", "Visitor record", "Visitor visa or eTA (no permit)", "Temporary resident permit", "Maintained status (extension in process)", "Status has expired", "Canadian citizen or permanent resident", "Other"];
const PA_SP_IN = `${PA_SPOUSE}&spouse.where=Inside Canada`;
const PA_SP_TEMP = `${PA_SP_IN}&spouse.permit!=Canadian citizen or permanent resident`;
// Language and status documents show from the start and go away only when an answer rules them out.
const PA_DOC_IN = "!about.where;about.where=Inside Canada";
const PA_SP_DOC_IN = `${PA_SPOUSE}&!spouse.where;spouse.where=Inside Canada&!spouse.permit;spouse.permit!=Canadian citizen or permanent resident`;
const PA_JOB = [
  { k: "hours", l: "Hours per week", t: "n" },
  { k: "noc", l: "NOC 2021 code (if known)", t: "t" },
  { k: "status", l: "Status while doing this (if in Canada)", t: "s", if: "@country=Canada", o: PR_EXP().fields.find((f) => f.k === "status").o },
];
const PA_JOBS = (() => { const s = ref("jobs"), at = s.fields.findIndex((f) => f.k === "duties"); return [...s.fields.slice(0, at), ...PA_JOB, ...s.fields.slice(at)]; })();
const PROFILE_BASIC = {
  key: "profile-basic",
  name: "Basic profile assessment",
  intro: "This short form helps us understand your profile and your family's, so we can check which Canadian immigration programs may suit you. It isn't an application and nothing is sent to IRCC. Copy dates, numbers and scores from your documents, and tell us about every refusal or criminal matter, because these change which options are open to you. If you don't have something ready, submit what you have.",
  sections: [
    { id: "famsize", title: "Who is included in this form?", intro: "Start here. The sections and documents for each person open below based on your answers.", fields: [
      { k: "inc_spouse", l: "Does the main applicant have a spouse or common-law partner?", t: "yn", r: 1, full: 1, h: "Choose Yes even if they aren't coming to Canada. This opens their details, work history and documents." },
      { k: "has", l: "Does the applicant, or the spouse or partner, have any children?", t: "yn", r: 1, full: 1, h: "Include adopted and step-children, and children not coming to Canada." },
      { k: "inc_others", l: "Do you want to add any other applicant (parent, brother, sister, other relative)?", t: "yn", r: 1, full: 1, h: "Choose Yes only if they also want their profile checked." },
    ]},
    { id: "about", title: "About you and your goal", fields: [
      { k: "for_whom", l: "Who are you filling this form for?", t: "s", r: 1, o: ["Myself", "My spouse or partner", "My child", "My parent", "Another family member", "Someone else"] },
      { k: "filler_name", l: "Your full name (the person filling this form)", t: "t", r: 1, if: "about.for_whom!=Myself" },
      { k: "filler_rel", l: "Your relationship to the applicant", t: "t", r: 1, if: "about.for_whom!=Myself" },
      { k: "where", l: "Where is the applicant living now?", t: "s", r: 1, o: ["Inside Canada", "Outside Canada"] },
      { k: "goal", l: "What is the main goal?", t: "s", r: 1, o: ["Permanent residence", "Work permit", "Study permit", "Visitor visa or stay as a visitor", "Bring or sponsor family", "Business or self-employment", "Not sure – advise me"] },
      { k: "goal_details", l: "Tell us more: what you want to do, by when, and anything urgent (such as a permit expiring)", t: "ta", full: 1 },
      { k: "has_uci", l: "Does the applicant have a UCI (client ID)?", t: "yn", r: 1, h: "The 8 or 10 digit number on Canadian permits, visas, visitor records or IRCC letters." },
      { k: "uci", l: "UCI number", t: "t", r: 1, if: "about.has_uci=Yes" },
      { k: "source", l: "How did you hear about us?", t: "t" },
    ]},
    pickF(ref("personal"), ["family_name", "given_names", "other_names_yn", "other_names", "sex", "dob", "birth_city", "birth_country", "citizenship", "dual_yn", "dual"]),
    { id: "contact", title: "Contact details", fields: [
      { k: "email", l: "Email address", t: "e", r: 1 },
      { k: "phone", l: "Main phone number (with country code)", t: "p", r: 1 },
      { k: "whatsapp", l: "WhatsApp number, if different", t: "p" },
      { k: "mail_city", l: "City or town where the applicant lives", t: "t", r: 1 },
      { k: "mail_province", l: "Province or state", t: "t", r: 1 },
      { k: "mail_country", l: "Country", t: "c", r: 1 },
    ]},
    { ...pickF(ref("passport"), ["number", "country", "issue", "expiry"]), title: "Passport" },
    { ...pickF(ref("residence"), ["country", "status", "status_other", "from", "to"]), if: "about.where=Outside Canada" },
    { ...pickF(ENTRY_IN, ["first_h", "first_entry", "first_place", "first_purpose", "first_purpose_other", "exits_yn", "last_h", "last_entry", "last_place", "last_purpose", "last_purpose_other"]), if: PA_IN },
    { ...pickF(STATUS_IN("Current status and permit in Canada"), ["current", "current_other", "doc_type", "doc_no", "doc_issue", "doc_expiry", "conditions", "maintained", "maint_app", "prev_yn"]), if: PA_IN },
    { ...PERMITS, if: `status.prev_yn=Yes&${PA_IN}`, intro: "List every earlier work permit, study permit and visitor record, newest first." },
    { ...pickF(ref("travel"), ["canada_yn", "canada"]), title: "Earlier time in Canada", if: "about.where=Outside Canada" },
    (() => { const s = pickF(ref("marital"), ["status", "date", "spouse_family", "spouse_given"]); return { ...s, fields: s.fields.map((f) => (/^spouse_/.test(f.k) ? { ...f, if: `${f.if};${PA_SPOUSE}` } : f)) }; })(),
    { id: "spouse", title: "Spouse or common-law partner", if: PA_SPOUSE, intro: "Their education, language scores and work can open more options for the family, so please fill in as much as you can.", fields: [
      { k: "personal_h", l: "Personal and passport details", t: "h" },
      { k: "dob", l: "Date of birth", t: "d", r: 1 },
      { k: "sex", l: "Sex", t: "s", r: 1, o: ["Female", "Male", "Another gender (X)"] },
      { k: "birth", l: "City and country of birth", t: "t", r: 1 },
      { k: "citizenship", l: "Country of citizenship", t: "c", r: 1 },
      { k: "coming", l: "Will they come to, or stay in, Canada with the applicant?", t: "s", r: 1, o: ["Yes", "No", "Not sure"] },
      { k: "passport_no", l: "Passport number", t: "t", r: 1 },
      { k: "passport_issue", l: "Passport issue date", t: "d" },
      { k: "passport_exp", l: "Passport expiry date", t: "d", r: 1 },
      { k: "uci", l: "UCI (client ID), if they have one", t: "t" },
      { k: "status_h", l: "Where they live and their status", t: "h" },
      { k: "where", l: "Where do they live now?", t: "s", r: 1, o: ["Inside Canada", "Outside Canada"] },
      { k: "residence", l: "Country where they live now, and their status there", t: "t", r: 1, if: "spouse.where=Outside Canada" },
      { k: "permit", l: "Current status or permit in Canada", t: "s", r: 1, if: PA_SP_IN, o: PA_PERMIT },
      { k: "permit_no", l: "Permit number", t: "t", if: PA_SP_TEMP },
      { k: "permit_exp", l: "Permit or status expiry date", t: "d", r: 1, if: PA_SP_TEMP },
      { k: "first_entry", l: "Date they first entered Canada", t: "d", r: 1, if: PA_SP_TEMP },
      { k: "last_entry", l: "Date of their most recent entry to Canada", t: "d", if: PA_SP_TEMP, h: "Leave blank if they never left after the first entry." },
      { k: "prev_permits", l: "Earlier Canadian permits: type, valid from and to", t: "ta", if: "spouse.permit!=Canadian citizen or permanent resident;spouse.where=Outside Canada", full: 1, h: "Write None if they never had one." },
      { k: "edu_h", l: "Education and language", t: "h" },
      { k: "edu", l: "Highest level of education completed", t: "s", r: 1, o: EP_EDU },
      { k: "edu_details", l: "Program, school, country and year completed", t: "t", full: 1 },
      { k: "eca", l: "Educational credential assessment (WES or other)", t: "s", o: ["Have one", "Applied, waiting", "Don't have one", "Not needed (studied in Canada)"] },
      { k: "test_yn", l: "Have they taken an approved language test?", t: "s", r: 1, o: ["Yes", "Booked", "Not yet"] },
      { k: "test", l: "Test", t: "s", r: 1, if: "spouse.test_yn=Yes|Booked", o: PR_TESTS },
      { k: "test_date", l: "Test date", t: "d", r: 1, if: "spouse.test_yn=Yes|Booked" },
      { k: "scores", l: "Listening, reading, writing and speaking scores", t: "t", r: 1, if: "spouse.test_yn=Yes", full: 1 },
      { k: "work_yn", l: "Have they worked at any time in the last 10 years?", t: "yn", r: 1, full: 1 },
    ]},
    { id: "spouse_jobs", title: "Spouse or partner: work experience (last 10 years)", if: `${PA_SPOUSE}&spouse.work_yn=Yes`, intro: "List each job or business, in Canada and abroad, newest first.", rep: { min: 1, max: 15, add: "Add a job" }, fields: PA_JOBS },
    (() => { const s = EE_PROFILE.sections.find((x) => x.id === "deps"); return { ...s, title: "Children", intro: "Fill in one entry for each child, coming or not.", fields: [
      ...s.fields.map((f) => (f.k === "coming" ? { ...f, l: "Coming to, or staying in, Canada with the applicant?" } : f)),
      { k: "permit", l: "Current status or permit in Canada", t: "s", r: 1, if: "@residence=Canada", o: PA_PERMIT },
      { k: "permit_exp", l: "Permit or status expiry date", t: "d", if: "@residence=Canada&@permit!=Canadian citizen or permanent resident" },
      { k: "first_entry", l: "Date they first entered Canada", t: "d", if: "@residence=Canada&@permit!=Canadian citizen or permanent resident" },
    ] }; })(),
    { id: "others", title: "Other applicants", if: PA_OTHERS, intro: "Fill in one entry for each person.", rep: { min: 1, max: 8, add: "Add another applicant" }, fields: [
      { k: "relation", l: "Relationship to the main applicant", t: "s", r: 1, o: ["Parent", "Brother or sister", "Grandparent", "Parent-in-law", "Other relative", "Friend", "Other"] },
      { k: "family_name", l: "Family name", t: "t", r: 1 },
      { k: "given_names", l: "Given names", t: "t" },
      { k: "sex", l: "Sex", t: "s", r: 1, o: ["Female", "Male", "Another gender (X)"] },
      { k: "dob", l: "Date of birth", t: "d", r: 1 },
      { k: "citizenship", l: "Country of citizenship", t: "c", r: 1 },
      { k: "marital", l: "Marital status", t: "s", r: 1, o: ref("marital").fields.find((f) => f.k === "status").o },
      { k: "passport_no", l: "Passport number", t: "t", r: 1 },
      { k: "passport_exp", l: "Passport expiry date", t: "d", r: 1 },
      { k: "residence", l: "Country where they live now", t: "c", r: 1 },
      { k: "permit", l: "Current status or permit in Canada", t: "s", r: 1, if: "@residence=Canada", o: PA_PERMIT },
      { k: "permit_exp", l: "Permit or status expiry date", t: "d", if: "@residence=Canada&@permit!=Canadian citizen or permanent resident" },
      { k: "first_entry", l: "Date they first entered Canada", t: "d", if: "@residence=Canada&@permit!=Canadian citizen or permanent resident" },
      { k: "last_entry", l: "Date of their most recent entry to Canada", t: "d", if: "@residence=Canada&@permit!=Canadian citizen or permanent resident" },
      { k: "prev_permits", l: "Earlier Canadian permits or visas: type, valid from and to", t: "ta", full: 1 },
      { k: "edu", l: "Highest level of education completed", t: "s", r: 1, o: EP_EDU },
      { k: "test_yn", l: "Have they taken an approved language test?", t: "s", r: 1, o: ["Yes", "Booked", "Not yet"] },
      { k: "scores", l: "Test name, date and the four scores", t: "t", r: 1, if: "@test_yn=Yes", full: 1 },
      { k: "work", l: "Work in the last 10 years: employer, job title, country and dates for each job", t: "ta", r: 1, full: 1, h: "Write None if they haven't worked." },
      { k: "refused", l: "Have they ever been refused a visa or permit, denied entry, or ordered to leave any country?", t: "yn", r: 1, full: 1 },
      { k: "refused_details", l: "Country, type of application, month and year, and the reason given", t: "ta", r: 1, if: "@refused=Yes", full: 1 },
      { k: "crime", l: "Have they ever been arrested for, charged with or convicted of any offence in any country?", t: "yn", r: 1, full: 1 },
      { k: "crime_details", l: "Offence, date, country and outcome", t: "ta", r: 1, if: "@crime=Yes", full: 1 },
    ]},
    PR_LANG("Copy the scores exactly from the test report. No test yet? Choose \"Not yet\" and we'll tell you which one you may need."),
    PR_EDU, ref("schools"),
    { ...ref("jobs"), title: "Work experience and activities (last 10 years)", intro: "List everything from today back 10 years, newest first, with no gaps: jobs, business, studies, homemaking or unemployment.", fields: PA_JOBS },
    { id: "fit", title: "Points that can open more options", fields: [
      { k: "job_offer", l: "Does the applicant have a job offer from a Canadian employer, or an employer willing to support them?", t: "yn", r: 1, full: 1 },
      { k: "job_details", l: "Employer, job title, city, wage, and whether there is an LMIA", t: "ta", r: 1, if: "fit.job_offer=Yes", full: 1 },
      { k: "relative", l: "Does the applicant or the spouse have a relative in Canada who is a citizen or permanent resident?", t: "yn", r: 1, full: 1 },
      { k: "relative_details", l: "Relative's name, relationship, status and city", t: "ta", r: 1, if: "fit.relative=Yes", full: 1 },
      { k: "settle", l: "Province or territory where the applicant lives or would like to live", t: "t" },
      { k: "move", l: "Would the applicant move to another province or a smaller community if it helps?", t: "s", o: ["Yes", "No", "Maybe"] },
      { k: "funds", l: "Savings available for the move or application (CAD, approximate)", t: "n" },
      { k: "pr_before", l: "Has the applicant applied for permanent residence or a provincial program before, or made an Express Entry profile?", t: "yn", r: 1, full: 1 },
      { k: "pr_before_details", l: "Program, year, file or profile number, score and result", t: "ta", r: 1, if: "fit.pr_before=Yes", full: 1 },
    ]},
    { ...pickF(ref("background"), ["refused", "refused_details", "overstay", "overstay_details", "asylum", "asylum_details", "crime", "crime_details"]), title: "Refusals, criminal record and immigration history", intro: "Answer for the applicant. Answer Yes even if it happened long ago or the matter was closed. A Yes doesn't always close your options, but we need to know." },
    { id: "fam_bg", title: "Family: refusals, criminal record and health", if: `${PA_SPOUSE};${EP_KIDS}`, fields: [
      { k: "refused", l: "Has the spouse, partner or any child ever been refused a visa or permit, denied entry, or ordered to leave any country?", t: "yn", r: 1, full: 1 },
      { k: "refused_details", l: "Who, which country, type of application, month and year, and the reason given", t: "ta", r: 1, if: "fam_bg.refused=Yes", full: 1 },
      { k: "crime", l: "Has the spouse, partner or any child ever been arrested for, charged with or convicted of any offence in any country?", t: "yn", r: 1, full: 1, h: "Include traffic offences like drunk driving." },
      { k: "crime_details", l: "Who, offence, date, country and outcome", t: "ta", r: 1, if: "fam_bg.crime=Yes", full: 1 },
    ]},
    { id: "health", title: "Health", fields: [
      { k: "condition", l: "Does the applicant or any family member have a serious medical condition that needs ongoing treatment?", t: "yn", r: 1, full: 1, h: "Some programs look at medical needs. We only use this to advise you." },
      { k: "details", l: "Who, and what condition and treatment", t: "ta", r: 1, if: "health.condition=Yes", full: 1 },
    ]},
    ref("extra"),
    { ...ref("declare"), fields: ref("declare").fields.map((f) => f.k === "true" ? { ...f, l: "I confirm the information in this form is true, complete and correct. I understand the assessment depends on it." }
      : f.k === "consent" ? { ...f, l: "I agree that WorkerPool may store this information and these documents securely to assess my profile and prepare any application I choose, and share them only with the person or licensed representative handling my file. My spouse or partner agrees to me sharing their information." } : f) },
  ],
  docs: [
    { k: "passport", l: "Passport: bio page and every page with a stamp, visa or marking", r: 1, h: "Scan in colour or take clear photos. A single PDF is best." },
    { k: "status_doc", l: "Current status document in Canada: work permit, study permit, visitor record or TRP", r: 1, h: "Both sides if it has two. Living outside Canada? Answer \"Where is the applicant living now?\" and this goes away.", if: `${PA_DOC_IN}&!status.doc_type;status.doc_type=Work permit|Study permit|Visitor record|Temporary resident permit` },
    { k: "prev_permits", l: "Earlier Canadian permits and visitor records", r: 1, if: `${PA_DOC_IN}&!status.prev_yn;status.prev_yn=Yes` },
    { k: "res_status", l: "Proof of current status in the country where you live (residence card, permit or visa)", r: 1, if: "about.where=Outside Canada&residence.status!=Citizen" },
    { k: "maint_proof", l: "Proof of an application still in process (IRCC submission confirmation or AOR)", r: 1, if: `${PA_IN}&status.maintained=Yes` },
    { k: "canada_visas", l: "Previous Canadian visas, permits or eTA", if: "about.where=Outside Canada&travel.canada_yn=Yes" },
    { k: "language", l: "Language test scores: IELTS, CELPIP, PTE Core, TEF or TCF report", r: 1, if: "!language.test_yn;language.test_yn=Yes", h: "The full report with all four scores. No test yet? Choose \"Not yet\" in the language section and this goes away." },
    { k: "language2", l: "Second language test report", if: "language.second_yn=Yes" },
    { k: "education", l: "Education documents from 12th grade onwards: certificates, diplomas, degrees, mark sheets and transcripts", r: 1 },
    { k: "eca", l: "Educational credential assessment (ECA) report", r: 1, if: "education.eca=Have one" },
    { k: "trade_cert", l: "Canadian certificate of qualification in a trade", if: "education.trade_cert=Yes" },
    { k: "resume", l: "Resume (CV)", r: 1 },
    { k: "ref_letters", l: "Reference or experience letters, if you have them", h: "Offer letters or contracts are fine for now." },
    { k: "t4", l: "T4 slips for the last two years, if you worked in Canada", if: PA_IN },
    { k: "noa", l: "Notices of Assessment (NOA) from CRA for the last two years", if: PA_IN },
    { k: "paystubs3", l: "Latest 3 pay stubs from each employer", if: PA_IN },
    { k: "offer_letter", l: "Canadian job offer or employment contract, and LMIA if there is one", if: "fit.job_offer=Yes" },
    { k: "marriage", l: "Marriage certificate", r: 1, if: "marital.status=Married" },
    { k: "common_law", l: "Proof of common-law relationship (at least 12 months living together), if available", if: "marital.status=Common-law" },
    { k: "divorce", l: "Divorce or separation papers, or death certificate of a former spouse", if: "marital.status=Divorced|Legally separated|Annulled marriage|Widowed" },
    { k: "spouse_passport", l: "Spouse or partner: passport", r: 1, if: PA_SPOUSE },
    { k: "partner_permit", l: "Spouse or partner: current status document in Canada (work permit, study permit or visitor record) and earlier permits", r: 1, if: PA_SP_DOC_IN },
    { k: "spouse_edu", l: "Spouse or partner: education documents, and ECA report if done", if: PA_SPOUSE },
    { k: "spouse_lang", l: "Spouse or partner: language test scores (IELTS, CELPIP, PTE Core, TEF or TCF report)", r: 1, if: `${PA_SPOUSE}&!spouse.test_yn;spouse.test_yn=Yes` },
    { k: "spouse_work", l: "Spouse or partner: resume and reference letters, if available", if: `${PA_SPOUSE}&spouse.work_yn=Yes` },
    { k: "kids_passports", l: "Children: passport for each one", r: 1, if: EP_KIDS },
    { k: "kids_permits", l: "Children: current status document in Canada (study permit or visitor record), if they are in Canada", if: EP_KIDS },
    { k: "kids_birth", l: "Children: birth certificate for each one", r: 1, if: EP_KIDS },
    { k: "others_passport", l: "Other applicants: passport for each one", r: 1, if: PA_OTHERS },
    { k: "others_permits", l: "Other applicants: current status document in Canada, if they are in Canada", if: PA_OTHERS },
    { k: "others_lang", l: "Other applicants: language test scores, if they have taken a test", if: PA_OTHERS },
    { k: "others_edu", l: "Other applicants: education documents and resume, if available", if: PA_OTHERS },
    { k: "others_history", l: "Other applicants: refusal letters and court or police records, if any", if: PA_OTHERS },
    { k: "refusals", l: "Refusal letters for you, your spouse or children (any country)", r: 1, if: "background.refused=Yes;fam_bg.refused=Yes", h: "Include the GCMS notes or reasons if you have them." },
    { k: "court", l: "Court records, police reports or certificates for any criminal matter", r: 1, if: "background.crime=Yes;fam_bg.crime=Yes" },
    ...D_OTHER.map((d) => (d.k === "translations" ? { ...d, l: "Certified English or French translations, if you already have them", h: undefined } : d)),
  ],
};
/* The client page groups this form by person: a panel under the first question lists each included person with their
   information and documents, and each person's sections and documents sit together (form.people, section.who, doc.who). */
PROFILE_BASIC.people = [
  { k: "me", l: "Main applicant" },
  { k: "spouse", l: "Spouse or partner", if: PA_SPOUSE },
  { k: "kids", l: "Children", if: EP_KIDS },
  { k: "others", l: "Other applicants", if: PA_OTHERS },
  { k: "end", l: "Final questions and declaration" },
];
{
  const SEC = { famsize: "", spouse: "spouse", spouse_jobs: "spouse", deps: "kids", others: "others", fam_bg: "end", health: "end", extra: "end", declare: "end" };
  const DOC = { partner_permit: "spouse", refusals: "end", court: "end", translations: "end", other: "end" };
  const at = (x) => PROFILE_BASIC.people.findIndex((p) => p.k === x.who);
  PROFILE_BASIC.sections = PROFILE_BASIC.sections.map((s) => ({ ...s, who: SEC[s.id] ?? "me" })).sort((a, c) => at(a) - at(c));
  PROFILE_BASIC.docs = PROFILE_BASIC.docs.map((d) => ({ ...d, who: DOC[d.k] || (/^(spouse|kids|others)_/.exec(d.k) || [])[1] || "me" })).sort((a, c) => at(a) - at(c));
}

export const FORMS = Object.fromEntries([PROFILE_BASIC, TRV_OUT, SUPERVISA_OUT, ETA, TRANSIT_OUT, SP_OUT, WP_LMIA_OUT, WP_EXEMPT_OUT, C11_OUT, C16_OUT, SOWP_OUT, IEC_OUT, TRP_OUT, VR_IN, TRV_IN, SP_EXT, WP_EXT, WP_RENEW, C11_IN, C16_IN, PGWP, SOWP_IN, BOWP, VOWP, RESTORE, RESTORE_WP, TRP_IN, CIT_ADULT, CIT_MINOR, BCPNP_SKILLS, AAIP_WORKER, EE_PROFILE, EE, PNP, RCIP, FCIP, AIP, SPOUSAL, PGP, DEPENDENT, HC].map(withWpTax).map((f) => [f.key, f]));

/* ---------- consent shown before every submission (stored word for word with the submission) ----------
   Bump CONSENT_V when the wording changes. KEEP_DAYS must match functions/_intake_file.js. */
/* ---------- versions and document requests ---------- */
export const FORM_V = 4;
// The form an intake uses: its own version, plus any documents the team requested for it. extra = custom documents,
// asked = keys still being requested: those always show (whatever the answers) and are required until uploaded.
// form_v 1 (or empty) → intake-forms-v1.js. form_v 2 → intake-forms-v2.js. form_v >= 3 → this file (changes reach forms already started).
export function formOf(row, extra, asked) {
  if (!row) return null;
  const k = row.form_key, v = Number(row.form_v) || 1;
  const frozen = v >= 3 ? null : v >= 2 ? FORMS_V2 : FORMS_V1;   // version 3 and later: always the current form
  const f = (frozen && frozen[k]) || FORMS[k];
  if (!f) return null;
  const qs = (extra || []).filter((x) => x.q);   // questions the team added when sending parts of the form back
  const add = (extra || []).filter((x) => !x.q && !f.docs.some((d) => d.k === x.k));
  let docs = add.length ? [...add, ...f.docs] : f.docs;
  const ask = asked instanceof Set ? asked : new Set(asked || []);
  if (ask.size) docs = docs.map((d) => (ask.has(d.k) ? { ...d, r: 1, if: undefined } : d));
  const sections = qs.length ? [{ id: ASK_SEC, title: "Additional questions", intro: "These questions were added after your form was reviewed.", fields: qs.map(({ q, ...fld }) => fld) }, ...f.sections] : f.sections;
  return docs === f.docs && sections === f.sections ? f : { ...f, docs, sections };
}
// Extra questions the team typed when sending a form back. Stored on each send-back (intake_returns.questions) and
// shown to everyone as one section, "Additional questions from our team". Required while that send-back is open.
export const ASK_SEC = "x_asked";
export const ASK_TYPES = { t: "Short answer", ta: "Long answer", yn: "Yes / No", d: "Date", n: "Number" };
export function returnQuestions(returns) {
  const out = [];
  for (const t of returns || []) {
    let qs = t.questions; if (typeof qs === "string") { try { qs = JSON.parse(qs); } catch { qs = []; } }
    for (const q of Array.isArray(qs) ? qs : []) if (q && q.k && !out.some((x) => x.k === q.k))
      out.push({ q: 1, k: q.k, l: q.l, t: ASK_TYPES[q.t] ? q.t : "ta", h: q.h || undefined, r: t.status === "open" ? 1 : 0, full: 1 });
  }
  return out;
}
// Document requests the team sent for an intake. Each item is either a document already on the form ({ k }) or a
// custom document ({ k: "x_…", l, h }). Returns the custom ones as extra document types (required while the request
// is open) and the keys of every document still being asked for.
export function requestDocs(reqs, form) {
  const extra = [], asked = new Set();
  for (const q of reqs || []) {
    const open = q.status === "open";
    for (const it of q.items || []) {
      if (open) asked.add(it.k);
      if (it.l && !(form && form.docs.some((d) => d.k === it.k)) && !extra.some((x) => x.k === it.k))
        extra.push({ k: it.k, l: it.l, h: it.note || "Requested by our team.", r: open ? 1 : 0, req: 1 });
    }
  }
  return { extra, asked };
}
export const CONSENT_V = "2026-11-03";
export const KEEP_DAYS = 30;
export const CONSENT_TEXT = "I give my consent to WorkerPool to use the information and documents in this form only to prepare my application. I understand that once my file is complete, the WorkerPool team will permanently destroy all the documents I uploaded, and will share the complete submitted file (my answers and all my documents) with me for my future reference.";
// Forms sent by a partner firm (an RCIC or law firm using WorkerPool intake links for its own clients).
export const partnerConsent = (firm) => `I give my consent to WorkerPool, a data processing company collecting this form on behalf of ${firm}, to share the information and documents in this form with ${firm} so that ${firm} can prepare my application. Only ${firm} and the WorkerPool team can see them. ${firm} downloads my complete file from WorkerPool, and my uploaded documents are permanently deleted from WorkerPool when ${firm} has finished with my file or when I ask.`;
export const KEEP_TEXT = {
  1: "Yes, save my complete file with WorkerPool for future reference. It stays in my WorkerPool account until I ask for it to be removed.",
  0: `No, don't save it. Remove my complete file from WorkerPool ${KEEP_DAYS} days after it is shared with me (I will download my own copy).`,
};

/* ---------- shared logic (browser and server) ---------- */
function ageOf(dob) {
  const d = new Date(dob); if (isNaN(d)) return 99;
  const n = new Date(); let a = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--;
  return a;
}
export function when(cond, data, row) {
  if (!cond) return true;
  return String(cond).split("&").every((part) => part.split(";").some((c) => {
    c = c.trim();
    if (c === "$minor") return ageOf((data.personal || {}).dob) < 18;
    if (c[0] === "!") return !when(c.slice(1), data, row);
    const m = c.match(/^([@\w.]+?)(!=|=)(.*)$/);
    const ref = m ? m[1] : c;
    let v;
    if (ref[0] === "@") v = (row || {})[ref.slice(1)];
    else { const [s, k] = ref.split("."); v = (data[s] || {})[k]; }
    v = v == null ? "" : String(v).trim();
    if (!m) return !!v;
    const opts = m[3].split("|");
    return m[2] === "=" ? opts.includes(v) : !!v && !opts.includes(v);
  }));
}
export const sectionOn = (s, data) => when(s.if, data);
export const fieldOn = (f, data, row) => f.t !== "h" && when(f.if, data, row);
const filled = (f, v) => (f.t === "cb" ? v === true || v === "Yes" : String(v ?? "").trim() !== "");

// Everything still missing, as readable strings. docKeys = set of document keys that have at least one file.
export function missing(form, data, docKeys) {
  const out = [];
  for (const s of form.sections) {
    if (!sectionOn(s, data)) continue;
    const v = data[s.id];
    if (s.rep) {
      const rows = Array.isArray(v) ? v : [];
      if (rows.length < (s.rep.min || 0)) { out.push(`${s.title}: add at least ${s.rep.min}`); continue; }
      rows.forEach((row, i) => s.fields.forEach((f) => { if (f.r && fieldOn(f, data, row) && !filled(f, row[f.k])) out.push(`${s.title} #${i + 1}: ${f.l}`); }));
    } else {
      s.fields.forEach((f) => { if (f.r && fieldOn(f, data) && !filled(f, (v || {})[f.k])) out.push(`${s.title}: ${f.l}`); });
    }
  }
  for (const d of form.docs) if (d.r && when(d.if, data) && !docKeys.has(d.k)) out.push(`Document: ${d.l}`);
  return out;
}
// 0–100: share of required answers and documents completed.
export function progress(form, data, docKeys) {
  let need = 0, have = 0;
  for (const s of form.sections) {
    if (!sectionOn(s, data)) continue;
    const v = data[s.id];
    if (s.rep) {
      const rows = Array.isArray(v) ? v : [];
      need += Math.max(0, (s.rep.min || 0) - rows.length);
      rows.forEach((row) => s.fields.forEach((f) => { if (f.r && fieldOn(f, data, row)) { need++; if (filled(f, row[f.k])) have++; } }));
    } else s.fields.forEach((f) => { if (f.r && fieldOn(f, data)) { need++; if (filled(f, (v || {})[f.k])) have++; } });
  }
  for (const d of form.docs) if (d.r && when(d.if, data)) { need++; if (docKeys.has(d.k)) have++; }
  return need ? Math.round((have / need) * 100) : 100;
}
// What the team sent back to the client for review. Each entry is a whole section id ("travel"), one question in a
// section ("personal.dob") or "__docs" (the Documents list). Anything that depends on a sent-back item opens too: a section
// or question whose condition reads it, so a changed answer (e.g. marital status) brings in the questions that follow.
export const RETURN_DOCS = "__docs";
const condRefs = (cond) => String(cond || "").split(/[&;]/).map((p) => p.trim()).filter(Boolean).map((p) => {
  if (p === "$minor") return { s: "personal", k: "dob" };
  const ref = p.replace(/^!/, "").split(/!=|=/)[0];
  if (ref[0] === "@") return { s: null, k: ref.slice(1) };          // same row of a repeatable section
  const [sec, k] = ref.split("."); return { s: sec, k };
});
export function returnScope(form, ids) {
  const whole = new Set(), part = new Map();
  for (const x of Array.isArray(ids) ? ids : []) {
    const i = String(x).indexOf(".");
    if (i < 0) whole.add(x); else { const sid = x.slice(0, i); if (!part.has(sid)) part.set(sid, new Set()); part.get(sid).add(x.slice(i + 1)); }
  }
  const open = (sid, k) => whole.has(sid) || !!(part.get(sid) && part.get(sid).has(k));
  const hit = (r, sid) => r.s ? whole.has(r.s) || open(r.s, r.k) : open(sid, r.k);
  for (let grew = true; grew;) {
    grew = false;
    for (const s of form.sections) {
      if (whole.has(s.id)) continue;
      if (s.if && condRefs(s.if).some((r) => r.s && hit(r))) { whole.add(s.id); part.delete(s.id); grew = true; continue; }
      for (const f of s.fields) if (f.if && !open(s.id, f.k) && condRefs(f.if).some((r) => hit(r, s.id))) {
        if (!part.has(s.id)) part.set(s.id, new Set()); part.get(s.id).add(f.k); grew = true;
      }
    }
  }
  for (const sid of whole) part.delete(sid);
  return {
    has: (sid) => whole.has(sid) || part.has(sid),   // any part of the section (or "__docs") is open
    all: (sid) => whole.has(sid),                    // the whole section is open (rows can be added and removed)
    field: open,                                     // one question is open
  };
}
// Server side: keep the reviewed answers and take only what the scope opens from the client's copy.
export function mergeReturned(form, scope, saved, incoming) {
  const out = { ...saved };
  for (const s of form.sections) {
    if (!scope.has(s.id)) continue;
    if (scope.all(s.id)) { if (s.id in incoming) out[s.id] = incoming[s.id]; else delete out[s.id]; continue; }
    const keys = s.fields.filter((f) => scope.field(s.id, f.k)).map((f) => f.k), inc = incoming[s.id];
    if (s.rep) {   // same rows as reviewed; only the opened questions change in each
      const rows = Array.isArray(saved[s.id]) ? saved[s.id] : [];
      out[s.id] = rows.map((row, i) => { const r = { ...row }, src = Array.isArray(inc) && inc[i] || {}; for (const k of keys) { if (k in src) r[k] = src[k]; else delete r[k]; } return r; });
    } else {
      const o = { ...(saved[s.id] || {}) }, src = inc && typeof inc === "object" && !Array.isArray(inc) ? inc : {};
      for (const k of keys) { if (k in src) o[k] = src[k]; else delete o[k]; }
      out[s.id] = o;
    }
  }
  return out;
}
// Readable names for what was sent back: "Travel history", "Personal details: Date of birth".
export function returnLabels(form, ids) {
  const list = (Array.isArray(ids) ? ids : []).map(String), whole = new Set(list.filter((x) => !x.includes("."))), groups = new Map();
  for (const x of list) { const [sid, k] = x.split("."); if (!groups.has(sid)) groups.set(sid, []); if (k && !whole.has(sid)) groups.get(sid).push(k); }
  return [...groups].flatMap(([sid, ks]) => {
    if (sid === RETURN_DOCS) return "Documents";
    const s = form.sections.find((y) => y.id === sid), t = s ? s.title : sid;
    if (sid === ASK_SEC && ks.length) return ks.map((k) => `Question: ${((s && s.fields.find((f) => f.k === k)) || {}).l || k}`);
    return ks.length ? `${t}: ${ks.map((k) => ((s && s.fields.find((f) => f.k === k)) || {}).l || k).join("; ")}` : t;
  });
}
// Older inside-Canada answers kept the entry questions in "status"; move them to the "entry" section. Safe to run twice.
const MOVED_TO_ENTRY = ["first_entry", "first_place", "first_purpose", "last_entry", "last_place", "exits_yn"];
export function upgradeIntake(data) {
  const st = data && data.status;
  if (!st || typeof st !== "object" || Array.isArray(st)) return data;
  const e = data.entry && typeof data.entry === "object" && !Array.isArray(data.entry) ? data.entry : (data.entry = {});
  for (const k of MOVED_TO_ENTRY) if (k in st) { if (e[k] == null || e[k] === "") e[k] = st[k]; delete st[k]; }
  if (!Object.keys(e).length) delete data.entry;
  return data;
}
export function applicantName(data) {
  const p = (data && data.personal) || {};
  return [p.given_names, p.family_name].filter(Boolean).join(" ");
}
