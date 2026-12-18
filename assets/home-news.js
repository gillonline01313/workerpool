// Homepage Immigration news. The banner shows the newest news (the main news from Admin → Immigration news → Main news,
// else the newest item); tapping it opens the full timeline on /news/ at that news. Links typed in the news open the
// source page directly (assets/news-format.js). The list under "Immigration news" shows the latest few, newest first.
const flash = document.getElementById("newsFlash");
const list = document.getElementById("newsList");
const F = window.wpNewsFormat;
const notice = {
  id: "cec-458", created: "2026-12-12T00:00:00Z",
  title: "Dec 9 CEC draw · IRCC is reviewing missed invitations",
  summary: "The December 9, 2026 CRS cutoff was 550. IRCC says some candidates missed an invitation in a recent Canadian Experience Class round. As of December 12, no action is needed while IRCC reviews the issue.",
  link: "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/express-entry/rounds-invitations.html"
};
const day = (t) => { const x = Date.parse(t || ""); return x ? new Date(x).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }) : ""; };
const own = (h) => !/^https:/.test(h) || /^https:\/\/(www\.)?workerpool\.ca\//.test(h);
const timeline = (item) => "/news/#n-" + encodeURIComponent(item.id === "main" ? "main" : item.id);

// A link to a source page (opens on that site) or to a WorkerPool page
function srcLink(url, label) {
  const h = F ? F.safeHref(url) : "";
  if (!h) return null;
  const a = document.createElement("a");
  a.href = h;
  a.textContent = label || (own(h) ? "Read more" : "Open on " + F.host(h) + " ↗");
  if (!own(h)) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
  return a;
}
// Links inside the news text (first one only, so the banner stays short)
function firstLinkIn(text) {
  const m = String(text || "").match(/\]\(([^)\s]+)\)|((?:https?:\/\/)+[^\s<)]+)/);
  return m ? (m[1] || m[2]).replace(/[.,;:!?'"]+$/, "") : "";
}
const beacon = (id) => { if (id && id !== "main" && !String(id).startsWith("seed-") && id !== notice.id) navigator.sendBeacon?.("/api/news", new Blob([JSON.stringify({ id })], { type: "application/json" })); };

function show(item) {
  const key = "wp-dismiss-" + item.id + "-" + (item.updated || item.created);
  try { if (localStorage.getItem(key)) { flash.hidden = true; return; } } catch {}
  const main = flash.querySelector(".nfMain");
  main.href = item === notice ? "/news/" : timeline(item);
  main.onclick = () => beacon(item.id);
  flash.querySelector(".nfTitle").textContent = item.title;
  flash.querySelector(".nfDate").textContent = day(item.created);
  const prev = item.body !== undefined ? (F ? F.plain(item.body) : "") : (item.summary || "");
  flash.querySelector(".nfPrev").textContent = prev;
  const actions = flash.querySelector(".newsActions");
  const links = [];
  if (item.id === "main") for (const b of item.buttons || []) { const a = srcLink(b.link, b.label); if (a) links.push(a); }
  const src = item.link || firstLinkIn(item.body);
  if (src && !links.some((a) => a.href === F?.safeHref(src))) { const a = srcLink(src); if (a) { a.onclick = () => beacon(item.id); links.push(a); } }
  const full = document.createElement("a"); full.href = main.href; full.textContent = "Full timeline →";
  const draws = document.createElement("a"); draws.href = "/#draws"; draws.textContent = "Latest draws";
  actions.replaceChildren(...links, full, draws);
  flash.querySelector("button").onclick = () => {
    flash.hidden = true;
    try { localStorage.setItem(key, "1"); } catch {}
  };
  flash.hidden = false;
}
function row(item, cls) {
  const a = document.createElement("a");
  a.href = timeline(item);
  if (cls) a.className = cls;
  const d = String(item.id).startsWith("seed-") ? "" : day(item.created);
  if (d) { const s = document.createElement("small"); s.textContent = d; a.append(s); }
  const t = document.createElement("span"); t.textContent = item.title; a.append(t);
  a.onclick = () => beacon(item.id);
  return a;
}
async function headlines() {
  const response = await fetch("/api/news");
  if (!response.ok) throw new Error("news");
  const { items = [], main, mainSet } = await response.json();
  // newest first, one stream
  const all = (main ? [main] : []).concat(items).sort((a, b) => (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0));
  if (!main && !mainSet && Date.parse(notice.created) > (Date.parse(all[0]?.created) || 0) && Date.now() - Date.parse(notice.created) < 7 * 864e5) all.unshift(notice);
  if (all[0]) show(all[0]);
  for (const item of all.slice(0, 4)) list.append(item === notice ? (() => { const a = row(notice); a.href = "/news/"; return a; })() : row(item, item.id === "main" ? "newsMain" : ""));
}
headlines().catch(() => { show(notice); });
