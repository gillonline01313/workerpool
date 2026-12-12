// Only recent pinned Hot stories qualify for the homepage alert.
const flash = document.getElementById("newsFlash");
const list = document.getElementById("newsList");
const now = Date.now();
const week = 7 * 86400000;
const notice = {
  id: "cec-458", created: "2026-12-12T00:00:00Z",
  title: "Dec 9 CEC draw · IRCC is reviewing missed invitations",
  summary: "The December 9, 2026 CRS cutoff was 550. IRCC says some candidates missed an invitation in a recent Canadian Experience Class round. As of December 12, no action is needed while IRCC reviews the issue.",
  link: "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/express-entry/rounds-invitations.html"
};
const drawURL = "https://www.canada.ca/en/immigration-refugees-citizenship/corporate/mandate/policies-operational-instructions-agreements/ministerial-instructions/express-entry-rounds/invitations.html?q=458";
const recent = item => now >= Date.parse(item.created) && now - Date.parse(item.created) < week;
function link(item,label) {
  const a = document.createElement("a");
  a.textContent = label;
  a.href = "/news/";
  try {
    const url = new URL(item.link || "/news/",location.origin);
    if (url.protocol === "https:" && !url.username && !url.password) {
      a.href = url.href;
      if (url.origin !== location.origin) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
    }
  } catch {}
  if (item.id && item !== notice) a.onclick = () => {
    navigator.sendBeacon?.("/api/news",new Blob([JSON.stringify({id:item.id})],{type:"application/json"}));
  };
  return a;
}
function show(item) {
  const key = "wp-dismiss-" + item.id + "-" + item.created;
  try { if (localStorage.getItem(key)) { flash.hidden=true; return; } } catch {}
  flash.querySelector("summary").textContent = item.title;
  flash.querySelector("p").textContent = item.summary || "";
  const actions = flash.querySelector(".newsActions");
  actions.replaceChildren(link(item,item === notice ? "IRCC notice" : "Read update"));
  if (item === notice) actions.append(link({link:drawURL},"Draw #458"));
  actions.append(link({link:"/#draws"},"Latest draws"));
  flash.querySelector("button").onclick = () => {
    flash.hidden = true;
    try { localStorage.setItem(key,"1"); } catch {}
  };
  flash.hidden = false;
}
if (recent(notice)) {
  show(notice);
  list.append(link(notice,notice.title));
}
async function headlines() {
  const response = await fetch("/api/news");
  if (!response.ok) return;
  const {items} = await response.json();
  const priority = items.filter(i=>i.pinned && i.tag==="hot" && recent(i))
    .sort((a,b)=>Date.parse(b.created)-Date.parse(a.created))[0];
  if (priority && Date.parse(priority.created)>Date.parse(notice.created)) show(priority);
  for (const item of items.slice(0,3)) list.append(link(item,item.title));
}
headlines().catch(()=>{ /* All news and draw links remain available. */ });
