import { escapeHtml as esc } from "./job-check.js";
const find = s => document.querySelector(s);
const shelf = find("#shelf");
const status = find("#toolStatus");
const key = type => "jp-v1-" + type;
function read(type) {
  try { return JSON.parse(localStorage.getItem(key(type)) || "[]").filter(v => /^[\w-]{8,80}$/.test(v)); }
  catch { return []; }
}
function write(type, ids) {
  try { localStorage.setItem(key(type), JSON.stringify(ids)); return true; }
  catch { if (status) status.textContent = "Enable browser storage to keep this list."; return false; }
}
function refresh() {
  const ids = read("saved");
  document.querySelectorAll(".saveJob").forEach(b => {
    const on = ids.includes(b.dataset.job);
    b.setAttribute("aria-pressed",String(on));
    b.textContent = on ? "★ Saved" : "☆ Save job";
  });
}
function decorate() {
  document.querySelectorAll(".listing").forEach(a => {
    if (a.parentElement.classList.contains("jobWrap")) return;
    const wrap = document.createElement("div");
    wrap.className = "jobWrap";
    const b = document.createElement("button");
    b.className = "saveJob";
    b.dataset.job = a.pathname.split("/").pop();
    b.setAttribute("aria-label","Save " + a.querySelector("strong").textContent);
    a.replaceWith(wrap);
    wrap.append(a,b);
  });
  refresh();
}
const current = find("article .saveJob");
if (current) write("recent",[current.dataset.job,...read("recent").filter(x=>x!==current.dataset.job)].slice(0,12));
decorate();
if (find("#results")) new MutationObserver(decorate).observe(find("#results"),{childList:true});
window.addEventListener("pageshow",refresh);
document.addEventListener("click",e=>{
  const b = e.target.closest(".saveJob");
  if (!b) return;
  const id = b.dataset.job, ids = read("saved");
  if (!write("saved",ids.includes(id)?ids.filter(x=>x!==id):[id,...ids])) {
    b.textContent = "Storage unavailable"; return;
  }
  refresh();
  if (shelf?.dataset.mode==="saved") showList("saved");
});

function openPanel(mode,title) {
  shelf.hidden = false;
  shelf.dataset.mode = mode;
  shelf.innerHTML = `<div class="toolActions"><h2>${title}</h2><button id="closeShelf">Close</button></div><div id="toolBody"></div>`;
  find("#closeShelf").onclick = () => { shelf.hidden=true; shelf.dataset.mode=""; };
  return find("#toolBody");
}
function showList(type) {
  const box = openPanel(type,type==="saved"?"Saved jobs":"Recently viewed");
  const ids = read(type);
  box.innerHTML = "<p>On this browser only. "+(ids.length ? "" : "Your list is empty.")+"</p>";
  if (type==="recent" && ids.length) {
    const clear = document.createElement("button");
    clear.className = "ghost"; clear.textContent = "Clear history";
    clear.onclick = ()=>{write(type,[]);showList(type);};
    box.append(clear);
  }
  for (const id of ids) {
    const row = document.createElement("div");
    row.className = "savedRow"; row.textContent="Checking availability…"; box.append(row);
    fetch("/api/jobs/job/"+id).then(r=>r.json()).then(({job})=>{
      row.innerHTML = (job ? `<a href="/jobs/${id}">${esc(job.title)} · ${esc(job.company_name)} · ${esc(job.city)}</a>` : "No longer listed") +
        (type==="saved" ? `<button class="saveJob" data-job="${id}">Remove</button>` : "");
    }).catch(()=>{row.textContent="Could not load this job.";});
  }
}
async function request(data) {
  const response = await fetch("/api/jobs/alerts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const j = await response.json();
  if (!response.ok) throw Error(j.error || "Try again later.");
  return j;
}
async function action(data) {
  try { const j=await request(data); status.textContent=j.message; shelf.hidden=true; }
  catch(e) { status.textContent=e.message; }
}
async function alerts() {
  const box = openPanel("alerts","Email alerts");
  try {
    const {alert,enabled,address,contact} = await request({action:"status"});
    if (alert) {
      box.innerHTML = `<p>${alert.confirmed?"Active":"Awaiting email confirmation"} · ${esc(alert.keyword || "Any job")} · ${esc(alert.city || "All cities")}</p><button class="ghost">Cancel alert</button>`;
      box.querySelector("button").onclick = ()=>action({action:"cancel"});
    } else if (!enabled) box.textContent="Email delivery is not enabled yet.";
    else {
      box.innerHTML = `<form><label>Job title, employer or NOC <input type="text" name="keyword" maxlength="70"></label>
        <label>City <input type="text" name="city" maxlength="60"></label>
        <p>WorkerPool · ${esc(address)} · ${esc(contact)}</p><label><input type="checkbox" required> I agree to receive up to one email a day from this board with new matches. I can unsubscribe anytime.</label>
        <button class="btn">Send confirmation</button></form>`;
      const form = box.querySelector("form");
      for (const [k,n] of [["keyword","q"],["city","city"]]) form.elements[k].value=find("#find").elements[n].value;
      form.onsubmit=e=>{e.preventDefault(); action({action:"subscribe",consent:true,...Object.fromEntries(new FormData(form))});};
    }
  } catch(e) {
    box.textContent=e.message;
    if (find("#seekerIn")) {
      const login=document.createElement("button");
      login.className="ghost"; login.textContent="Job seeker sign in";
      login.onclick=()=>find("#seekerIn").click(); box.append(login);
    }
  }
}
if (shelf) {
  document.querySelectorAll("[data-list]").forEach(b=>b.onclick=()=>showList(b.dataset.list));
  find("#alerts").onclick=alerts;
  const link=location.hash.match(/^#(confirm|unsubscribe)=([a-f0-9-]+)$/);
  if (link) {
    history.replaceState(null,"",location.pathname);
    const stop=link[1]==="unsubscribe";
    const box=openPanel("alerts",stop?"Unsubscribe":"Confirm email alerts");
    box.innerHTML='<button class="btn">'+(stop?"Stop emails":"Activate daily alerts")+'</button>';
    box.querySelector("button").onclick=()=>action({action:stop?"stop":"confirm",token:link[2]});
    shelf.scrollIntoView();
  }
}

const menu = find("#menuToggle");
if (menu) {
  const toggle = open => {
    menu.setAttribute("aria-expanded",String(open));
    menu.textContent = open ? "Close" : "Menu";
  };
  menu.onclick = () => toggle(menu.getAttribute("aria-expanded") !== "true");
  find("#boardNav").addEventListener("click", e => {
    if (e.target.closest("a, #openPost")) toggle(false);
  });
  document.addEventListener("keydown",e => {
    if (e.key === "Escape" && menu.getAttribute("aria-expanded")==="true") {toggle(false);menu.focus();}
  });
}
