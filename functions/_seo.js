// Shared page shell for the search-friendly content pages (Latest draws pages in functions/draws/, NOC pages built by
// scripts/seo/build.mjs). Same look as the calculator pages: it uses /tools/calculators/calc.css.
export const SITE = "https://workerpool.ca";
export const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 30'%3E%3Crect width='30' height='30' rx='9' fill='%233f7a72'/%3E%3Ccircle cx='10' cy='12' r='2.4' fill='white'/%3E%3Ccircle cx='15' cy='12' r='2.4' fill='white' opacity='.75'/%3E%3Ccircle cx='20' cy='12' r='2.4' fill='white' opacity='.5'/%3E%3C/svg%3E";
const LOGO = `<svg width="28" height="28" viewBox="0 0 30 30" aria-hidden="true"><rect width="30" height="30" rx="9" fill="var(--accent)"/><circle cx="10" cy="12" r="2.4" fill="var(--accent-fg)"/><circle cx="15" cy="12" r="2.4" fill="var(--accent-fg)" opacity=".75"/><circle cx="20" cy="12" r="2.4" fill="var(--accent-fg)" opacity=".5"/><path d="M7 19c2.6 2 5.4 2 8 0s5.4-2 8 0" fill="none" stroke="var(--accent-fg)" stroke-width="2" stroke-linecap="round"/></svg>`;

// crumbs: [[name, path], ...] ending with the current page (its path is used for the JSON-LD list).
export function breadcrumbLd(crumbs) {
  return { "@type": "BreadcrumbList", itemListElement: crumbs.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + path })) };
}

export function page({ path, title, desc, h1, eyebrow, lede, crumbs, body, ld = [], modified, noindex = false, ogTitle }) {
  const url = SITE + path;
  const graph = [{ "@type": "WebPage", "@id": url, url, name: ogTitle || title, description: desc, inLanguage: "en-CA",
    isPartOf: { "@type": "WebSite", "@id": SITE + "/#site", name: "WorkerPool", url: SITE + "/" },
    publisher: { "@type": "Organization", "@id": SITE + "/#org", name: "WorkerPool" }, ...(modified ? { dateModified: modified } : {}) }];
  if (crumbs && crumbs.length > 1) graph.push(breadcrumbLd(crumbs));
  graph.push(...ld);
  const crumbHtml = crumbs && crumbs.length > 1
    ? `<nav class="crumbs" aria-label="Breadcrumb">${crumbs.map(([n, p], i) => (i < crumbs.length - 1 ? `<a href="${esc(p)}">${esc(n)}</a>` : esc(n))).join(" › ")}</nav>` : "";
  return `<!doctype html>
<html lang="en-CA">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${noindex ? '<meta name="robots" content="noindex">\n' : ""}<meta name="theme-color" content="#3f7a72">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="WorkerPool">
<meta property="og:locale" content="en_CA">
<meta property="og:title" content="${esc(ogTitle || title.replace(/ \| WorkerPool$/, ""))}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${SITE}/assets/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${ICON}">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c")}</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,650;12..96,750&family=Figtree:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/tools/calculators/calc.css?v=1">
<style>
.wrap section{margin-top:28px}.wrap h2{font-family:var(--f-display);font-size:1.35rem;margin:0 0 10px}
.tw{overflow-x:auto;border:1px solid var(--line);border-radius:14px;background:var(--surface)}
table.dt{width:100%;border-collapse:collapse;font-size:.93rem}table.dt th,table.dt td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}
table.dt th{font-size:.78rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);font-weight:600;white-space:nowrap}
table.dt tr:last-child td{border-bottom:0}table.dt td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}table.dt th.n{text-align:right}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.kpi{border:1px solid var(--line);border-radius:14px;padding:12px 14px;background:var(--surface)}
.n26{margin:18px 0;padding:14px 18px;border:1px solid var(--line);border-left:4px solid #d9a521;border-radius:14px;background:color-mix(in srgb,#ffd666 12%,transparent)}.n26 h2{margin-top:0;font-size:1.15rem}.n26 ul{margin:8px 0;padding-left:20px}.n26 li{margin:6px 0}.n26 p{margin:6px 0}
.n26-up{color:#1f7a52;font-weight:650}.n26-down{color:#b3412e;font-weight:650}.n26-same{color:var(--muted)}
.n26q{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.n26q input{font:inherit;padding:11px 14px;border:1px solid var(--line);border-radius:12px;min-width:240px;background:var(--surface,#fff);color:inherit}.n26q output{flex-basis:100%;color:#b3412e;font-size:.9rem}
.kpi small{display:block;color:var(--muted);font-size:.8rem}.kpi b{font-size:1.35rem;font-variant-numeric:tabular-nums}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}.chips li,.chips a{border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:.88rem;background:var(--surface);text-decoration:none}
.prose p,.prose li{max-width:75ch}.prose ul{padding-left:20px}.muted{color:var(--muted);font-size:.88rem}
.cta{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}
</style>
</head>
<body>
<header class="site">
  <div class="in nav">
    <a class="logo" href="/" aria-label="WorkerPool home">${LOGO}WorkerPool</a>
    <nav class="navl" aria-label="Site"><a href="/tools/">Tools</a><a href="/tools/calculators/">Calculators</a><a href="/draws/">Latest draws</a><a href="/noc/">NOC codes</a><a href="/forum/">Forum</a></nav>
    <a class="btn sm" href="/apply/">Create free profile</a>
  </div>
</header>
<main class="wrap">
  ${crumbHtml}
  <div class="intro">${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ""}<h1>${esc(h1)}</h1>${lede ? `<p>${lede}</p>` : ""}</div>
${body}
</main>
<footer class="site">
  <div class="in">
    <p>WorkerPool is a data processing company. We are not immigration representatives and do not provide immigration advice or representation. Information on this page comes from the official government sources named on it and is for general information only. Programs can change at any time. For advice on a specific case, consult a licensed immigration consultant (CICC) or lawyer.</p>
    <p><a href="/">Home</a> · <a href="/draws/">Latest draws</a> · <a href="/noc/">NOC codes</a> · <a href="/tools/">Tools</a> · <a href="/tools/calculators/">Calculators</a> · <a href="/tools/wages/">Wage check</a> · <a href="/lmia-jobs/">LMIA jobs</a> · <a href="/explore/">Find jobs</a> · <a href="/forum/">Forum</a> · <a href="/news/">Immigration news</a> · <a href="/privacy/">Privacy</a> · <a href="/terms/">Terms</a></p>
  </div>
</footer>
<script src="/assets/wpa.js" defer></script>
<script src="/assets/chat.js?v=8" defer></script>
</body>
</html>
`;
}
