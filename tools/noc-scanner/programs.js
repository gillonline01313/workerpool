/* NOC Scanner: which programs take a NOC. Each rule says whether a NOC qualifies ("ok"), may qualify ("maybe",
   with the condition in "why"), or doesn't ("no"). "draw" finds the latest matching draw in /api/draws (program name +
   stream pattern). "er" is the Job Bank economic region used for the outlook (tools/wages/data/meta.json codes).
   Lists checked December 10, 2026 against the official pages named in "src" (FCIP Kelowna's 2026 priority list: December 18, 2026). Edit here when a program changes. */
(function () {
const S = (a) => new Set(a);
const teer = (n) => +String(n)[1];
const isFST = (n) => /^(72|73|82|83|92|93)/.test(n) || /^6320[0-2]$/.test(n);
// Express Entry 2026 categories (IRCC category-based selection page, modified 2026-11-18)
const EE = {
  health: S(["31100","31101","31102","31103","31110","31111","31112","31120","31121","31200","31201","31202","31203","31209","31300","31301","31302","31303","32101","32102","32103","32104","32109","32111","32120","32121","32122","32123","32124","32129","32201","33101","33102","33103","41300","41301","42201"]),
  stem: S(["20011","21220","21300","21301","21310","21321","21331","22300","22301","22310","63100"]),
  trades: S(["22303","70010","70011","72100","72102","72106","72200","72201","72300","72302","72310","72311","72320","72400","72401","72402","72422","72501","72999","73100","73110","73112","73113","82021","63201"]),
  edu: S(["41220","41221","42202","42203","43100"]),
  transport: S(["72404","72600","22313","72410"]),
  physicians: S(["31100","31101","31102"]),
  seniormgr: S(["00012","00013","00014","00015"]),
  research: S(["41200"]),
};
// BC PNP priority occupations (WelcomeBC, BC PNP page)
const BC = {
  health: S(["30010","31100","31101","31102","31110","31112","31120","31121","31200","31201","31202","31203","31204","31209","31300","31301","31302","31303","32101","32102","32103","32111","32112","32120","32121","32122","32123","32200","33101","33102","41300"]),
  ha: S(["31111","32100","32109","32110","32124","32129","32201","32209","33100","33103","33109","41301","42201"]),
  vet: S(["31103","32104"]),
  build: S(["72106","72200","72201","72300","72301","72310","72400","72401","72402"]),
};
// AAIP Dedicated Health Care Pathway: professions named by Alberta (physicians, RNs, LPNs, NPs, PAs, OTs, PTs, clinical social workers, psychologists)
const AB_DHCP = S(["31100","31101","31102","31301","32101","31302","31303","31203","31202","41300","31200"]);
// OINP Workforce Priority healthcare draws (December 1, 2026 lists)
const ON_HEALTH = S(["30010","31100","31101","31102","31103","31110","31111","31112","31120","31121","31200","31201","31202","31203","31204","31209","31300","31301","31302","31303","32100","32101","32102","32103","32104","32109","32110","32111","32112","32120","32121","32122","32123","32124","32129","32200","32201","32209","33100","33101","33102","33103","33109"]);
const ON_FR = S(["10011","10019","10020","11100","11101","11102","11109","11200","11202","12011","12100","12102","12113","12200","13100","13102","13110","13111","13112","13201","20012","21220","21221","21222","21223","21231","21232","21233","21234","21321","22100","22114","22221","22222","22301","22303","32101","32104","32124","33100","33102","33109","40020","41220","41402","42200","42201","42202","51112","52120","70010","72100","72200","72320","72400","72422","73202","82030","92012","14400","44101","75101","94110","94141","95106"]);
// RCIP / FCIP community lists already used by the WorkerPool calculators (tools/src/prov_bc.js, tools/calculators/specs/pilots.js)
const RC = {"wk":{"11100":10,"12200":5,"13110":5,"14100":0,"31301":5,"32101":5,"33102":5,"42201":5,"42202":5,"44101":0,"60020":5,"60030":5,"62200":5,"63100":5,"63200":0,"63202":0,"64314":0,"65200":0,"65201":0,"65310":0,"72310":0,"72400":5,"72401":0,"72410":5,"73112":0,"73300":5,"75101":0,"75110":0,"75119":0,"94140":5,"95109":0},"nos":{"12200":22,"13100":24.64,"13111":22,"14200":22,"21321":32.92,"32124":22,"33100":29,"33101":23.99,"33102":23,"42201":22,"42202":22,"60030":25,"62010":22,"62021":25,"63100":22,"63202":22,"65310":22,"72310":26,"72402":30,"72410":22,"73300":22,"75110":22,"90010":35.54,"94140":22,"94212":22},"pl":["60031","12200","13110","13100","72404","72600","72410","65100","42201","22220","63200","42202","62020","64314","73201","14100","21222","65310","33109","33103","60030","60020","62010","14401","73300"],"sudbury":{"21330":10,"22100":10,"22300":10,"22301":10,"22303":10,"22310":10,"31102":10,"31301":10,"32101":10,"32109":8,"42201":10,"42202":12,"42203":10,"70010":8,"72106":10,"72400":10,"72401":10,"72410":10,"72411":8,"73300":2,"74203":2},"timmins":{"12111":8,"12200":5,"13110":5,"21330":8,"22101":5,"31301":10,"32101":10,"32104":8,"33101":5,"33102":7,"42201":8,"42202":8,"44101":8,"72100":8,"72106":7,"72200":8,"72400":7,"72401":10,"72410":8,"73300":5,"73400":10,"74203":5,"75110":5,"84100":5,"95103":5},"pictou":{"12200":10,"21211":20,"21220":20,"21221":20,"21232":20,"21301":20,"22212":15,"22301":15,"31120":20,"33103":15,"42202":15,"60020":15,"63200":10,"63202":10,"72100":20,"72310":20,"72400":20,"72402":15,"72410":15,"72411":15,"75110":10,"92014":15,"94132":15,"94152":15,"94201":15}};
const yes = (ok, w1, w0) => ok ? ["ok", w1] : ["no", w0];
const EEURL = "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/express-entry/rounds-invitations/category-based-selection.html";
const cat = (id, name, set, rx, extra) => ({ id, level: "fed", name, draw: { program: "Express Entry", rx }, src: EEURL,
  test: (n) => set.has(n) ? ["ok", "On the 2026 list for this category. " + (extra || "Needs 12 months of full-time work (or the same in part-time) in this one occupation in the last 3 years, in Canada or abroad.")] : ["no", "Not on this category's 2026 list."] });

const P = [
  { id: "cec", level: "fed", name: "Canadian Experience Class (CEC)", draw: { program: "Express Entry", rx: /^Canadian Experience Class/i }, src: "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/express-entry/who-can-apply/canadian-experience-class.html",
    test: (n) => yes(teer(n) <= 3, "TEER " + teer(n) + " counts: needs 1 year of skilled work in Canada in the last 3 years.", "TEER " + teer(n) + " work doesn't count for CEC (TEER 0–3 only).") },
  { id: "fsw", level: "fed", name: "Federal Skilled Worker (FSW)", src: "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/express-entry/who-can-apply/federal-skilled-workers.html",
    test: (n) => yes(teer(n) <= 3, "TEER " + teer(n) + " counts. Needs 1 year of continuous work and 67 points on the FSW grid. FSW has no draws of its own: candidates are invited in category or general rounds.", "Only TEER 0–3 work counts for FSW.") },
  { id: "fst", level: "fed", name: "Federal Skilled Trades (FST)", src: "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/express-entry/who-can-apply/federal-skilled-trades.html",
    test: (n) => yes(isFST(n), "A skilled trade under FST. Needs 2 years of trade work in the last 5 years plus a job offer or a Canadian certificate of qualification.", "Not a skilled trade under FST.") },
  cat("ee-health", "Express Entry category: healthcare and social services", EE.health, /health ?care and social/i),
  cat("ee-stem", "Express Entry category: STEM", EE.stem, /^STEM/i),
  cat("ee-trades", "Express Entry category: trades", EE.trades, /^Trades? occupations/i),
  cat("ee-edu", "Express Entry category: education", EE.edu, /^Education occupations/i),
  cat("ee-transport", "Express Entry category: transport", EE.transport, /^Transport occupations/i),
  cat("ee-phys", "Express Entry category: physicians with Canadian experience", EE.physicians, /^Physicians/i, "Needs 12 months of work in Canada in the last 3 years."),
  cat("ee-mgr", "Express Entry category: senior managers with Canadian experience", EE.seniormgr, /^Senior managers/i, "Needs 12 months of work in Canada in the last 3 years."),
  cat("ee-research", "Express Entry category: researchers with Canadian experience", EE.research, /^Researchers/i, "Needs 12 months of work in Canada in the last 3 years."),
  { id: "ee-fr", level: "fed", name: "Express Entry category: French-language proficiency", draw: { program: "Express Entry", rx: /^French.language proficiency/i }, src: EEURL,
    test: () => ["maybe", "Any occupation qualifies with French at CLB 7 or higher in all four skills."] },
  { id: "aip", level: "fed", name: "Atlantic Immigration Program (NS, NB, PE, NL)", draw: { program: /Atlantic Immigration Program|NBPNP/i, rx: /Atlantic Immigration Program|AIP/i }, src: "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/atlantic-immigration.html",
    test: (n) => teer(n) <= 4 ? ["maybe", "TEER " + teer(n) + " is accepted with a job offer from a designated employer in Atlantic Canada."] : ["no", "TEER 5 jobs aren't accepted."] },

  // ---------- provincial ----------
  { id: "bc-health", level: "pnp", prov: "BC", name: "BC PNP Skills – Care: Health", draw: { program: "BC PNP", rx: /Care: Health/i }, src: "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/the-bc-provincial-nominee-program",
    test: (n) => BC.health.has(n) ? ["ok", "A BC priority health care occupation." + (n === "33102" ? " Targeted invitations need registration with the BC Care Aide & Community Health Worker Registry." : "")] : BC.ha.has(n) ? ["maybe", "Not a priority health occupation, but eligible for the Health Authority stream when employed by a BC health authority (apply directly, no draw)."] : null },
  { id: "bc-child", level: "pnp", prov: "BC", name: "BC PNP Skills – Care: Childcare", draw: { program: "BC PNP", rx: /Care: Childcare/i }, src: "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/the-bc-provincial-nominee-program",
    test: (n) => n === "42202" ? ["ok", "Early childhood educators with a one-year or five-year ECE certificate from BC's ECE Registry."] : null },
  { id: "bc-edu", level: "pnp", prov: "BC", name: "BC PNP Skills – Care: Education", draw: { program: "BC PNP", rx: /Care: Education/i }, src: "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/the-bc-provincial-nominee-program",
    test: (n) => ["41220", "41221"].includes(n) ? ["maybe", "Only for teachers in BC's public K-12 system with French at CLB 5 or higher."] : null },
  { id: "bc-vet", level: "pnp", prov: "BC", name: "BC PNP Skills – Care: Veterinary care", draw: { program: "BC PNP", rx: /Veterinary/i }, src: "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/the-bc-provincial-nominee-program",
    test: (n) => BC.vet.has(n) ? ["ok", "A BC priority veterinary care occupation."] : null },
  { id: "bc-build", level: "pnp", prov: "BC", name: "BC PNP Skills – Build: Construction trades", draw: { program: "BC PNP", rx: /Build: Construction/i }, src: "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/the-bc-provincial-nominee-program",
    test: (n) => BC.build.has(n) ? ["ok", "A BC priority construction trade. Needs a valid trade certificate, or a registered apprenticeship with SkilledTradesBC, matching the job."] : null },
  { id: "bc-hei", level: "pnp", prov: "BC", name: "BC PNP Skills – Innovate: High Economic Impact", draw: { program: "BC PNP", rx: /High Economic Impact/i }, src: "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/invitations-to-apply",
    test: (n) => teer(n) <= 3 ? ["maybe", "Open to any sector, but these draws set a high minimum wage (around $47–49/hour lately)."] : null },
  { id: "ab-dhcp", level: "pnp", prov: "AB", name: "AAIP Dedicated Health Care Pathway", draw: { program: "AAIP", rx: /Dedicated Health Care Pathway/i }, src: "https://www.alberta.ca/dedicated-health-care-pathway",
    test: (n) => AB_DHCP.has(n) ? ["ok", "One of the health professions Alberta names for this pathway. Needs an Alberta health care job offer and proof of ability to practise from the Alberta regulator."] : /^3/.test(n) ? ["no", "Alberta limits this pathway to physicians, nurses (RN, LPN, NP), physician assistants, OTs, physiotherapists, clinical social workers and psychologists."] : null },
  { id: "ab-ee-health", level: "pnp", prov: "AB", name: "AAIP Alberta Express Entry – Priority sectors: health care", draw: { program: "AAIP", rx: /Priority Sectors \(Health care\)/i }, src: "https://www.alberta.ca/aaip-processing-information",
    test: (n) => /^3/.test(n) && teer(n) <= 3 ? ["maybe", "Alberta picks health care Express Entry candidates in these draws. Needs an Express Entry profile and Alberta ties (work or job offer)."] : null },
  { id: "ab-aos", level: "pnp", prov: "AB", name: "AAIP Alberta Opportunity Stream", draw: { program: "AAIP", rx: /Alberta Opportunity Stream/i }, src: "https://www.alberta.ca/aaip-alberta-opportunity-stream",
    test: () => ["maybe", "For people already working in Alberta in most occupations. Check Alberta's ineligible occupations list for this stream."] },
  { id: "ab-rural", level: "pnp", prov: "AB", name: "AAIP Rural Renewal Stream", draw: { program: "AAIP", rx: /Rural Renewal/i }, src: "https://www.alberta.ca/aaip-rural-renewal-stream",
    test: () => ["maybe", "Any eligible occupation, with a job offer in a designated rural Alberta community and its endorsement."] },
  { id: "sk", level: "pnp", prov: "SK", name: "SINP International Skilled Worker (EOI)", draw: { program: "SINP", rx: /International Skilled Worker/i }, src: "https://www.saskatchewan.ca/residents/moving-to-saskatchewan/live-in-saskatchewan/by-immigrating/saskatchewan-immigrant-nominee-program/browse-sinp-programs/applicants-international-skilled-workers/international-skilled-worker-eoi-system",
    test: (n) => teer(n) <= 3 ? ["maybe", "Saskatchewan selects by occupation group in each draw. Check that this NOC isn't on the SINP excluded list."] : null },
  { id: "mb", level: "pnp", prov: "MB", name: "MPNP Skilled Worker in Manitoba", draw: { program: "MPNP", rx: /Skilled Worker/i }, src: "https://immigratemanitoba.com/draws/",
    test: () => ["maybe", "For people working in Manitoba in most occupations. Some draws target specific occupations."] },
  { id: "on-health", level: "pnp", prov: "ON", name: "OINP Workforce Priority – healthcare draw", draw: { program: "OINP", rx: /TEER (0-3|4-5) healthcare/i }, src: "https://www.ontario.ca/page/ontario-workforce-priority-stream",
    test: (n) => ON_HEALTH.has(n) || n === "44101" ? ["ok", "On the list for Ontario's healthcare draws (December 1, 2026). Needs an Ontario job offer."] : null },
  { id: "on-fr", level: "pnp", prov: "ON", name: "OINP Workforce Priority – francophone draw", draw: { program: "OINP", rx: /francophone candidates/i }, src: "https://www.ontario.ca/page/ontario-workforce-priority-stream",
    test: (n) => ON_FR.has(n) ? ["maybe", "On the francophone draw list (December 1, 2026). Needs French at CLB 6 or higher and an Ontario job offer."] : null },
  { id: "on-gen", level: "pnp", prov: "ON", name: "OINP Workforce Priority – general draw", draw: { program: "OINP", rx: /general draw/i }, src: "https://www.ontario.ca/page/ontario-workforce-priority-stream",
    test: (n) => teer(n) <= 3 ? ["maybe", "Any NOC can apply with an Ontario job offer. The December 1, 2026 general draw invited 190 listed TEER 0–3 occupations, so check if yours was one."] : ["maybe", "TEER 4–5 jobs can apply with an Ontario job offer; draws target specific TEER 4–5 occupations."] },
  { id: "qc", level: "pnp", prov: "QC", name: "Québec PSTQ (Arrima)", draw: { program: "Québec PSTQ (Arrima)", rx: /./ }, src: "https://www.quebec.ca/en/immigration/permanent/skilled-workers/skilled-worker-selection-program",
    test: () => ["maybe", "Québec picks by skill stream and occupation in each invitation round. French is required for most streams."] },
  { id: "nb", level: "pnp", prov: "NB", name: "New Brunswick PNP", draw: { program: "NBPNP / AIP", rx: /New Brunswick/i }, src: "https://www.gnb.ca/en/topic/family-home-community/immigration/invitation-selection-rounds.html",
    test: () => ["maybe", "New Brunswick invites by pathway (NB experience, NB graduates, francophone). Most occupations can apply with NB ties."] },
  { id: "pe", level: "pnp", prov: "PE", name: "PEI PNP (Labour Impact and Express Entry)", draw: { program: "PEI PNP", rx: /Labour/i }, src: "https://www.princeedwardisland.ca/en/information/office-of-immigration/expression-of-interest-draws",
    test: () => ["maybe", "PEI invites by priority sector in each draw. Needs a PEI job or work history."] },
  { id: "nl", level: "pnp", prov: "NL", name: "Newfoundland and Labrador PNP", draw: { program: "NLPNP", rx: /./ }, src: "https://www.gov.nl.ca/immigration/invitations-to-apply-updates/",
    test: () => ["maybe", "NL invites candidates with NL job offers; most occupations can apply."] },
  { id: "ns", level: "pnp", prov: "NS", name: "Nova Scotia Nominee Program", src: "https://liveinnovascotia.com/nova-scotia-nominee-program",
    test: (n) => ["42202", "33102", "32102", "32124"].includes(n) ? ["ok", "One of the four NOCs named for Nova Scotia's graduate stream (needs a Nova Scotia program finished in the last 3 years). Nova Scotia doesn't publish draw scores."] : ["maybe", "Nova Scotia picks by stream and sector. It doesn't publish draw scores."] },
  { id: "yt", level: "pnp", prov: "YT", name: "Yukon Nominee Program", draw: { program: "Yukon Nominee Program", rx: /./ }, src: "https://yukon.ca/en/yukon-nominee-program",
    test: () => ["maybe", "Employer-driven: a Yukon employer applies for you. Yukon doesn't publish invitation numbers."] },
  { id: "nt", level: "pnp", prov: "NT", name: "NWT Nominee Program", draw: { program: "NWT Nominee Program", rx: /./ }, src: "https://www.immigratenwt.ca/newsroom",
    test: () => ["maybe", "Employer-driven: needs a job offer from a Northwest Territories employer."] },
];

// ---------- RCIP / FCIP communities ----------
// src: the community page. er: Job Bank economic region. list: the community's NOC list we hold (points or wage), if any.
const listTest = (list, label) => (n) => {
  if (!list) return ["maybe", "We don't hold this community's occupation list yet. Check its official page."];
  const has = Array.isArray(list) ? list.includes(n) : n in list;
  if (!has) return /grid|priority/.test(label) ? ["maybe", "Not one of the community's priority occupations that we hold. It may still be eligible: check the community's occupation list."] : ["no", "Not on the community's published " + label + "."];
  const v = Array.isArray(list) ? null : list[n];
  return ["ok", "On the community's " + label + (v ? (label.includes("wage") ? " (minimum $" + v + "/hour)" : " (+" + v + " points)") : "") + "."];
};
// FCIP Kelowna (SDECB) – "List of 25 Priority Occupations for 2026", read December 18, 2026. Replace when SDECB issues a new list.
// noc: [minimum wage $/hour, "open" | "closed" | "limited", recommendations left when limited]
const KELOWNA_LIST = { year: 2026, checked: "December 18, 2026", list: {
  "63202": [23, "closed"], "62024": [23, "closed"], "63200": [23, "closed"], "60010": [28, "closed"], "64314": [21, "closed"],
  "72310": [27, "open"], "72200": [27, "open"], "72410": [27, "limited", 2], "73209": [26, "limited", 2], "73112": [27, "open"],
  "72311": [27, "limited", 2], "73110": [27, "open"], "73102": [27, "open"], "42202": [23, "limited", 1], "44101": [23, "open"],
  "43100": [23, "open"], "41210": [25, "limited", 2], "42201": [28, "open"], "33102": [25, "limited", 2], "33109": [25, "open"],
  "33101": [25, "open"], "12200": [28, "open"], "12011": [28, "open"], "12010": [28, "open"], "13100": [23, "open"] } };
const kelownaTest = (n) => {
  const x = KELOWNA_LIST.list[n], y = KELOWNA_LIST.year;
  const rules = " Needs a job offer from an SDECB-designated employer in Kelowna (each employer can recommend 3 people a year; fast-food, pizzeria, convenience store, gas station, vape and cannabis store jobs aren't eligible).";
  if (!x) return ["no", `Not on Kelowna's ${y} list of 25 priority occupations. Employers can ask the program manager about other occupations; the list is reviewed every year.`];
  const [wage, st, left] = x;
  if (st === "closed") return ["no", `On Kelowna's ${y} priority list (minimum wage $${wage}/hour), but recommendations for this occupation are closed right now (the Sales and Service sector is closed).`];
  return ["ok", `On Kelowna's ${y} priority list, minimum wage $${wage}/hour.` + (st === "limited" ? ` Only ${left} recommendation${left === 1 ? "" : "s"} left for ${y}.` : " Recommendations open.") + rules];
};
const C = [
  ["rcip-pictou", "RCIP", "Pictou County", "NS", "ER1220", "https://pictoucountypartnership.com/program/rural-community-immigration-pilot-rcip/", RC.pictou, "priority occupation grid"],
  ["fcip-acadian", "FCIP", "Acadian Peninsula", "NB", "ER1310", "https://inspirepeninsuleacadienne.ca/programme-pilote-immigration-communautes-francophones/"],
  ["rcip-northbay", "RCIP", "North Bay and Area", "ON", "ER3590", "https://nbrcip.ca/"],
  ["rcip-sudbury", "RCIP", "Sudbury", "ON", "ER3590", "https://investsudbury.ca/why-sudbury/newcomers/rcip-and-fcip-candidates/", RC.sudbury, "priority occupation grid"],
  ["fcip-sudbury", "FCIP", "Sudbury", "ON", "ER3590", "https://investsudbury.ca/why-sudbury/newcomers/rcip-and-fcip-candidates/"],
  ["rcip-timmins", "RCIP", "Timmins", "ON", "ER3590", "https://timminsedc.com/immigration/", RC.timmins, "priority occupation grid"],
  ["fcip-timmins", "FCIP", "Timmins", "ON", "ER3590", "https://timminsedc.com/immigration/", RC.timmins, "priority occupation grid"],
  ["rcip-ssm", "RCIP", "Sault Ste. Marie", "ON", "ER3590", "https://welcometossm.com/rcip/"],
  ["rcip-thunderbay", "RCIP", "Thunder Bay", "ON", "ER3595", "https://gotothunderbay.ca/immigration/"],
  ["fcip-superioreast", "FCIP", "Superior East", "ON", "ER3590", "https://superioreastcfdc.ca/superioreastcfdc.ca/index.php/en-ca/fcip"],
  ["rcip-steinbach", "RCIP", "Steinbach", "MB", "ER4610", "https://southeastmanitoba.com/rcip/"],
  ["rcip-altona", "RCIP", "Altona / Rhineland", "MB", "ER4620", "https://ared-rpga.com/immigration/rcip/"],
  ["rcip-brandon", "RCIP", "Brandon", "MB", "ER4630", "https://economicdevelopmentbrandon.com/rcip/"],
  ["fcip-stpierre", "FCIP", "St-Pierre-Jolys", "MB", "ER4610", "https://villagestpierrejolys.ca/p/francophone-communities-immigration-pilot-program"],
  ["rcip-moosejaw", "RCIP", "Moose Jaw", "SK", "ER4720", "https://rcip.mjchamber.com/"],
  ["rcip-claresholm", "RCIP", "Claresholm", "AB", "ER4810", "https://claresholm-rcip.ca/"],
  ["rcip-westkootenay", "RCIP", "West Kootenay", "BC", "ER5940", "https://westkootenayimmigration.ca/", RC.wk, "2026 NOC points list"],
  ["rcip-nos", "RCIP", "North Okanagan Shuswap", "BC", "ER5930", "https://rcipnorthokanaganshuswap.com/", RC.nos, "eligible NOC list with minimum wages"],
  ["rcip-peaceliard", "RCIP", "Peace Liard (Northeast BC)", "BC", "ER5980", "https://www.nebcimmigration.ca/", RC.pl, "priority occupation list"],
  ["fcip-kelowna", "FCIP", "Kelowna", "BC", "ER5930", "https://www.sdecb.com/en/pilot-program/", kelownaTest, "2026 priority occupation list"],
];
// Places that belong to each community, so a typed town finds it
const TOWNS = { "rcip-pictou": ["pictou","new glasgow","stellarton","westville","trenton"], "fcip-acadian": ["caraquet","shippagan","tracadie","lameque","lamèque","acadian peninsula","peninsule acadienne"],
  "rcip-northbay": ["north bay","callander","powassan","mattawa"], "rcip-sudbury": ["sudbury","greater sudbury"], "fcip-sudbury": ["sudbury","greater sudbury"], "rcip-timmins": ["timmins"], "fcip-timmins": ["timmins"],
  "rcip-ssm": ["sault ste. marie","sault ste marie","ssm"], "rcip-thunderbay": ["thunder bay"], "fcip-superioreast": ["wawa","white river","dubreuilville","superior east"],
  "rcip-steinbach": ["steinbach","ste. anne","ste anne","la broquerie","landmark","vita"], "rcip-altona": ["altona","rhineland","plum coulee","gretna"], "rcip-brandon": ["brandon"],
  "fcip-stpierre": ["st-pierre-jolys","st pierre jolys","saint-pierre-jolys"], "rcip-moosejaw": ["moose jaw"], "rcip-claresholm": ["claresholm","granum","stavely"],
  "rcip-westkootenay": ["nelson","castlegar","trail","rossland","nakusp","kaslo","salmo","west kootenay"], "rcip-nos": ["vernon","salmon arm","armstrong","enderby","lumby","coldstream","sicamous","north okanagan","shuswap"],
  "rcip-peaceliard": ["fort st. john","fort st john","dawson creek","fort nelson","chetwynd","tumbler ridge","peace liard"], "fcip-kelowna": ["kelowna","west kelowna","lake country"] };
for (const [id, pilot, name, prov, er, src, list, label] of C)
  P.push({ id, level: "rcip", pilot, prov, er, name: pilot + " – " + name, community: name, towns: TOWNS[id] || [], src, draw: { program: pilot + " – " + name.replace(/ \(Northeast BC\)/, " (Northeast BC)"), rx: /./ }, sourceId: id,
    test: (n) => { const r = typeof list === "function" ? list(n) : listTest(list, label || "list")(n); if (pilot === "FCIP" && r[0] !== "no") r[1] += " French at NCLC 5 or higher is required."; return r; } });

window.WP_NOCSCAN = { programs: P, teer };
})();
