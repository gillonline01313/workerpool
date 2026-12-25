/* Admin → Important Timelines (clients' deadlines) and Admin → Personal Timelines (your own events: birthdays, travel,
   renewals…). Both are the same tool, made by make(W) at the bottom; W holds the words and lists that differ, and the two
   never mix: each has its own timers, count, usual alerts and phone alert switch.
   A live countdown square per client deadline (restoration, permit expiry, IRCC request…).
   Two across on a phone, about six on the screen, more on a computer; overdue and nearest first. The square's outline
   shrinks as time runs out and changes colour: green, amber (30 days or less), red (7 days or less, or overdue).
   Name and kind are never cut off: a square grows to fit them. Tap one for its note, Edit, Done and Delete.
   API: functions/api/timers/[[path]].js. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const DAY = 864e5, p2 = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, hm = (d) => p2(d.getHours()) + ":" + p2(d.getMinutes());
  const dueText = (r) => { const d = new Date(r.due); return d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }) + (r.all_day ? "" : ", " + d.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" })); };
  let front = "";   // which of the two is on screen: a slow answer for the other one is never drawn over it
  const CLIENT = { board: "", tab: "timers", tabId: "tmTab", title: "Important Timelines", late: " late", date: "Deadline date", the: "the deadline", The: "The deadline", due: "deadline", Due: "Deadline",
    name: "Client's name", namePh: "", kind: "Kind of timeline", ph: "e.g. Reply to employer", empty: "No timers yet. Add a client's deadline and its countdown shows here.", needDate: "Enter the deadline date.", needKind: "Type what kind of timeline it is.",
    past: "That deadline has already passed. Save it anyway?", what: "timeline", one: "timer", about: "a deadline", add: "Add a timer", edit: "Edit timer", start: "Start timer", now: " running", calcQ: "Work the deadline out from another date",
    KINDS: ["Restoration of status", "Work permit expiry", "Study permit expiry", "Visitor record expiry", "Passport expiry", "IRCC document request", "Procedural fairness letter reply", "ITA: submit PR application", "PNP deadline", "Biometrics", "Medical exam", "LMIA expiry", "Appeal or judicial review"] };
  const PERSONAL = { board: "personal", tab: "personal", tabId: "peTab", title: "Personal Timelines", late: " ago", date: "Event date", the: "the event", The: "The event", due: "date", Due: "Date",
    name: "Event", namePh: "e.g. Mom's birthday", kind: "Kind of event", ph: "e.g. House warming", empty: "No personal events yet. Add one and its countdown shows here.", needDate: "Enter the event date.", needKind: "Type what kind of event it is.",
    past: "That date has already passed. Save it anyway?", what: "personal event", one: "event", about: "a personal event", add: "Add an event", edit: "Edit event", start: "Start countdown", now: " coming up", calcQ: "Work the date out from another date",
    KINDS: ["Birthday", "Anniversary", "Wedding", "Family event", "Festival or holiday", "Travel", "Doctor or dentist", "Personal appointment", "Bill or payment", "Insurance or licence renewal", "Passport or visa renewal", "Vehicle service", "School or exam", "Home"] };
  const UNITS = { minutes: "minute", hours: "hour", days: "day", weeks: "week", months: "month" }, STD = [{ n: 30, u: "days" }, { n: 7, u: "days" }, { n: 1, u: "days" }], MAXA = 10;
  const say = (a) => a.n + " " + UNITS[a.u] + (+a.n === 1 ? "" : "s");
  function make(W) {
  const KINDS = W.KINDS, SEL = `.tm-wrap[data-w="${W.tab}"]`;
  let USUAL = null;   // your usual alerts, kept on the server for every device
  const usual = () => USUAL || { list: STD, time: "09:00" };
  let late = false;
  // When an alert goes out. Deadline without a time: day, week and month alerts go at the chosen time of that day, and
  // hours and minutes count back from the end of the deadline day. Deadline with a time: everything counts from it.
  function alertAt(due, allDay, a, time) {
    const d = new Date(due), n = Math.floor(+a.n); if (!(n >= 1 && n <= 999) || isNaN(d)) return null;
    if (a.u === "minutes" || a.u === "hours") return new Date(+d - n * (a.u === "hours" ? 3600000 : 60000));
    if (a.u === "months") { const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() - n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
    else d.setDate(d.getDate() - n * (a.u === "weeks" ? 7 : 1));
    if (allDay) { const [h, m] = (time || "09:00").split(":"); d.setHours(+h, +m, 0, 0); }
    return d;
  }
  // Repeats: every rep.n units after the first alert, rep.x more times (0 = until the deadline), never past the deadline.
  const REPS = [[1, "hours", "every hour"], [1, "days", "every day"], [2, "days", "every 2 days"], [1, "weeks", "every week"], [2, "weeks", "every 2 weeks"], [1, "months", "every month"]], MAXR = 60;
  const repSay = (r) => (REPS.find((x) => x[0] === r.n && x[1] === r.u) || [0, 0, `every ${r.n} ${r.u}`])[2];
  function repeats(first, due, rep) {
    const out = []; if (!rep || !first) return out;
    for (let k = 1; k <= (rep.x || MAXR); k++) {
      let d = new Date(first); const n = rep.n * k;
      if (rep.u === "hours") d = new Date(+first + n * 3600000);
      else if (rep.u === "months") { const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
      else d.setDate(d.getDate() + n * (rep.u === "weeks" ? 7 : 1));
      if (d > due) break; out.push(d);
    }
    return out;
  }
  // What the server keeps for one timer: every alert with its exact time, and the times of its repeats.
  const build = (A, due, allDay, time) => plain(A).map((a) => { const at = alertAt(due, allDay, a, time); return { ...a, at: at.toISOString(), more: repeats(at, new Date(due), a.rep).map((d) => d.toISOString()) }; });
  const short = (d) => d.toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  let KEY = "", body = null, rows = [], done = null, form = null, open = "", err = "", tick = 0, bIv = 0;

  const css = `.tm-wrap{display:flex;flex-direction:column;gap:12px}.tm-bar{display:flex;gap:8px;align-items:center;justify-content:space-between}
.tm-b{font:inherit;font-weight:600;font-size:.88rem;padding:9px 15px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer}
.tm-b.g{background:var(--surface);color:var(--fg);border-color:var(--line)}.tm-b.r{background:var(--surface);color:var(--tm-red);border-color:var(--line)}.tm-b:disabled{opacity:.55}
.tm-wrap{--tm-red:#c0362c;--tm-amber:#a86a00;--tm-green:#2f7a5c}@media (prefers-color-scheme:dark){.tm-wrap{--tm-red:#ff8b7e;--tm-amber:#f0b54a;--tm-green:#79cfa8}}
.tm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.tm-t{position:relative;min-width:0;font:inherit;color:var(--fg);background:var(--surface);border:0;border-radius:18px;padding:0;display:grid;grid-template-columns:minmax(0,1fr);text-align:center;cursor:pointer}
.tm-cell{position:relative;display:grid;min-width:0}.tm-bell{position:absolute;left:50%;bottom:9px;transform:translateX(-50%);white-space:nowrap;font:inherit;font-size:.76rem;font-weight:700;padding:5px 12px;border-radius:999px;border:1px solid var(--line);background:var(--bg);color:var(--fg);cursor:pointer}.tm-bell::after{content:"";position:absolute;inset:-6px -14px -8px}.tm-bell.none{background:var(--accent);border-color:var(--accent);color:var(--surface)}
.tm-only .tm-f>:not(fieldset){display:none}
.tm-t::before{content:"";padding-top:100%;grid-area:1/1}
.tm-in{grid-area:1/1;min-width:0;padding:12px 10px 38px;display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:3px}
.tm-t svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.tm-t rect{x:3px;y:3px;width:calc(100% - 6px);height:calc(100% - 6px);rx:15px;fill:none;stroke-width:5px;stroke:var(--line)}
.tm-t rect+rect{stroke:var(--c);stroke-linecap:butt}.tm-t.on{box-shadow:0 0 0 3px var(--accent)}
.tm-k{font-size:.76rem;font-weight:700;line-height:1.2;color:var(--c);overflow-wrap:anywhere;max-width:100%}.tm-nm{font-size:.93rem;font-weight:700;line-height:1.2;overflow-wrap:anywhere;max-width:100%}
.tm-d{font-family:var(--display);font-size:2.15rem;font-weight:700;line-height:1;color:var(--c);font-variant-numeric:tabular-nums}.tm-d small{font-family:var(--body);font-size:.8rem;font-weight:700;margin-left:4px}
.tm-c{font-size:.92rem;font-weight:650;font-variant-numeric:tabular-nums;line-height:1.1}.tm-u{font-size:.74rem;color:var(--muted);line-height:1.2}
.tm-f{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.tm-f label{display:flex;flex-direction:column;gap:4px;font-size:.8rem;font-weight:600;color:var(--muted);min-width:0}.tm-f .w{grid-column:1/-1}
.tm-f input,.tm-f select,.tm-f textarea{font:inherit;font-size:16px;padding:9px 10px;border:1px solid var(--line);border-radius:9px;background:var(--bg);color:var(--fg);width:100%;min-width:0}
.tm-n{color:var(--muted);font-size:.84rem;margin:0;overflow-wrap:anywhere;white-space:pre-wrap}.tm-e{color:var(--tm-red);font-size:.88rem;margin:0}.tm-a{display:flex;gap:8px;flex-wrap:wrap}
.tm-al{display:grid;grid-template-columns:72px minmax(0,1fr) 44px;gap:8px;align-items:center}.tm-al+.tm-al{margin-top:10px}.tm-al .tm-n{grid-column:1/-1;margin-top:-3px}.tm-rp{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px;align-items:center}.tm-rp select{flex:1 1 150px;width:auto!important;font-size:15px!important;padding:8px!important}.tm-rp .tm-ck{flex:0 0 auto}.tm-f .tm-rp .tm-ck input{width:66px}.tm-rp .tm-n{flex:1 1 100%;margin:0}.tm-al+.tm-al{border-top:1px solid var(--line);padding-top:12px}.tm-q{display:flex;gap:7px;flex-wrap:wrap}.tm-q button{font:inherit;font-size:.86rem;font-weight:600;padding:8px 13px;border-radius:999px;border:1px solid var(--accent);background:var(--accent-soft);color:var(--fg);cursor:pointer}.tm-x{font:inherit;height:42px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);cursor:pointer}
.tm-f .tm-ck{flex-direction:row;align-items:center;gap:8px}.tm-f .tm-ck input{width:auto}.tm-f fieldset{border:1px solid var(--line);border-radius:12px;padding:12px;margin:0;min-width:0}.tm-f legend{font-weight:700;font-size:.88rem;padding:0 4px}
.tm-det{grid-column:1/-1}.tm-old{display:flex;justify-content:space-between;align-items:center;gap:10px;border-top:1px solid var(--line);padding:9px 0}`;
  async function call(path, b) {
    if (b) b = { ...b, board: W.board }; else if (W.board) path += (path.includes("?") ? "&" : "?") + "board=" + W.board;
    const r = await fetch("/api/timers/" + path, b ? { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) } : { headers: { "x-admin-key": KEY } });
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error(j.error || "That didn't work (" + r.status + "). Try again."); return j;
  }

  /* ---------- the countdown ---------- */
  function left(r) {
    const due = Date.parse(r.due), ms = due - Date.now(), a = Math.abs(ms), late = ms < 0, d = Math.floor(a / DAY), s = Math.floor(a / 1000) % 86400;
    const span = Math.max(1, due - Date.parse(r.start));
    return { late, d, clock: `${p2(Math.floor(s / 3600))}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`, pct: late ? 100 : Math.max(2, Math.min(100, (ms / span) * 100)), c: late || ms <= 7 * DAY ? "red" : ms <= 30 * DAY ? "amber" : "green" };
  }
  function run() {
    if (!body || !body.querySelector(SEL)) return;
    body.querySelectorAll("[data-tm]").forEach((el) => {
      const r = rows.find((x) => x.id === el.dataset.tm); if (!r) return; const L = left(r);
      const set = (s, t) => { const n = el.querySelector(s); if (n.textContent !== t) n.textContent = t; };
      set(".tm-d b", String(L.d)); set(".tm-d small", (L.d === 1 ? "day" : "days") + (L.late ? W.late : "")); set(".tm-c", L.clock);
      el.style.setProperty("--c", `var(--tm-${L.c})`); el.querySelector("rect+rect").setAttribute("stroke-dasharray", `${L.pct.toFixed(2)} 100`);
    });
  }
  const tile = (r) => `<div class="tm-cell"><button type="button" class="tm-t${open === r.id ? " on" : ""}" data-tm="${esc(r.id)}" aria-expanded="${open === r.id}"><svg aria-hidden="true"><rect/><rect pathLength="100"/></svg><span class="tm-in">
    <span class="tm-k">${esc(r.kind)}</span><span class="tm-nm">${esc(r.client)}</span><span class="tm-d"><b></b><small></small></span><span class="tm-c"></span><span class="tm-u">${esc(dueText(r))}</span></span></button><button type="button" class="tm-bell${(r.alerts || []).length ? "" : " none"}" data-bell="${esc(r.id)}" aria-label="Alerts for ${esc(r.client)}">🔔 ${(r.alerts || []).length ? r.alerts.length + (r.alerts.length === 1 ? " alert" : " alerts") : "Set alerts"}</button></div>`;
  const detail = (r) => `<div class="wpa-card tm-det"><h3>${esc(r.client)}</h3><p class="tm-n">${esc(r.kind)} · ${W.due} ${esc(dueText(r))}${r.note ? "\n\n" + esc(r.note) : ""}</p>
    <p class="tm-n">🔔 ${(r.alerts || []).length ? r.alerts.map((a) => `${say(a)} before: ${short(new Date(a.at))}${a.sent === "passed" ? " (had already passed)" : a.sent ? " (sent)" : ""}${a.rep ? ((m, nx) => `, then ${repSay(a.rep)} ${a.rep.x ? "for " + a.rep.x + " more" : "until " + W.the}${nx ? ` (${m.length} left, next ${short(new Date(nx.at))})` : ""}`)(a.more.filter((x) => !x.sent), a.more.find((x) => !x.sent)) : ""}`).join("\n") : "No alerts set. Tap Edit to add some."}</p>
    <div class="tm-a"><button class="tm-b" type="button" data-done="${esc(r.id)}">✓ Done</button><button class="tm-b g" type="button" data-edit="${esc(r.id)}">Edit</button><button class="tm-b r" type="button" data-del="${esc(r.id)}">Delete</button></div></div>`;

  const QUICK = [[1, "hours"], [1, "days"], [3, "days"], [1, "weeks"], [2, "weeks"], [1, "months"], [2, "months"]].map(([n, u]) => ({ n, u }));
  /* ---------- the list of alerts (number + unit rows), used by the timer form and by Phone alerts ---------- */
  function editor(box, addBtn, A, changed) {
    const each = (s, f) => box.querySelectorAll(s).forEach(f);
    const draw = () => {
      box.innerHTML = A.map((a, i) => `<div class="tm-al"><input type="number" min="1" max="999" inputmode="numeric" value="${esc(a.n)}" data-n="${i}" aria-label="How many"><select data-u="${i}" aria-label="Unit">${Object.keys(UNITS).map((u) => `<option value="${u}"${u === a.u ? " selected" : ""}>${u} before</option>`).join("")}</select><button class="tm-x" type="button" data-rm="${i}" aria-label="Remove this alert">✕</button><p class="tm-n" data-h="${i}"></p>
        <div class="tm-rp"><select data-r="${i}" aria-label="Repeat"><option value="">🔁 Don't repeat</option>${REPS.map(([n, u, l]) => `<option value="${n} ${u}"${a.rep && a.rep.n === n && a.rep.u === u ? " selected" : ""}>🔁 then ${l}</option>`).join("")}</select>
        ${a.rep ? `<select data-e="${i}" aria-label="Repeat until"><option value="0">until ${W.the}</option><option value="1"${a.rep.x ? " selected" : ""}>only for</option></select>${a.rep.x ? `<label class="tm-ck"><input type="number" min="1" max="${MAXR}" inputmode="numeric" value="${esc(a.rep.x)}" data-x="${i}"> more times</label>` : ""}<p class="tm-n" data-hr="${i}"></p>` : ""}</div></div>`).join("") || `<p class="tm-n">No alerts. Tap one below, or add your own.</p>`;
      const Q = QUICK.filter((q) => !A.some((a) => Math.floor(+a.n) === q.n && a.u === q.u));
      if (A.length < MAXA && Q.length) box.insertAdjacentHTML("beforeend", `<p class="tm-n" style="margin:12px 0 6px;font-weight:600">Tap to add</p><div class="tm-q">${Q.map((q) => `<button type="button" data-q="${q.n} ${q.u}">${say(q)}</button>`).join("")}</div>`);
      each("[data-q]", (x) => (x.onclick = () => { const [n, u] = x.dataset.q.split(" "); A.push({ n: +n, u }); draw(); }));
      each("[data-n]", (x) => (x.oninput = () => { A[+x.dataset.n].n = x.value; changed(); }));
      each("[data-u]", (x) => (x.onchange = () => { A[+x.dataset.u].u = x.value; changed(); }));
      each("[data-r]", (x) => (x.onchange = () => { const a = A[+x.dataset.r], [n, u] = x.value.split(" "); a.rep = x.value ? { n: +n, u, x: a.rep ? a.rep.x : 3 } : null; draw(); }));
      each("[data-e]", (x) => (x.onchange = () => { A[+x.dataset.e].rep.x = x.value === "1" ? 3 : 0; draw(); }));
      each("[data-x]", (x) => (x.oninput = () => { A[+x.dataset.x].rep.x = x.value; changed(); }));
      each("[data-rm]", (x) => (x.onclick = () => { A.splice(+x.dataset.rm, 1); draw(); }));
      addBtn.hidden = A.length >= MAXA; changed();
    };
    addBtn.onclick = () => { A.push({ n: 1, u: "days" }); draw(); const l = box.querySelectorAll("[data-n]"); l[l.length - 1].select(); };
    return draw;
  }
  const okList = (A) => A.every((a) => { const n = Math.floor(+a.n); const x = a.rep ? Math.floor(+a.rep.x) : 1; return n >= 1 && n <= 999 && (a.rep && a.rep.x === 0 || x >= 1 && x <= MAXR); });
  const plain = (A) => A.map((a) => ({ n: Math.floor(+a.n), u: a.u, rep: a.rep ? { n: a.rep.n, u: a.rep.u, x: Math.floor(+a.rep.x) } : null }));
  const NUM = `Each alert needs a number from 1 to 999, and repeats from 1 to ${MAXR} times.`;
  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Admin → Phone alerts: your usual alerts, right under the Important Timelines tick box (admin/alerts.js).
  async function usualCard(key, el) {
    KEY = key; el.innerHTML = `<p class="tm-n">Loading your ${W.what} alerts…</p>`;
    let list; try { list = (await take(await call("list"))); } catch (e) { el.innerHTML = `<p style="color:#b42318;margin:0">Couldn't load your ${W.what} alerts: ${esc(e.message)}</p>`; return; }
    const A = plain(usual().list), bare = list.filter((r) => !(r.alerts || []).length), $ = (s) => el.querySelector(s);
    el.innerHTML = `<style>${css}</style><div class="tm-wrap" data-w="card"><div class="tm-f"><fieldset class="w"><legend>🔔 When to alert me about ${W.about}</legend>
      <p class="tm-n" style="margin-bottom:10px">Every new ${W.one} starts with these. You can change them on any single ${W.one}.</p><div data-l></div>
      <div class="tm-a" style="margin-top:10px"><button class="tm-b g" type="button" data-add>＋ Add another (pick any number)</button></div>
      <label style="margin-top:10px">Time of day for day, week and month alerts<input type="time" data-t value="${esc(usual().time || "09:00")}"></label>
      ${bare.length ? `<label class="tm-ck" style="margin-top:10px"><input type="checkbox" data-all> Also use them on ${bare.length === 1 ? (W.board ? `${esc(bare[0].client)}, which has` : `${esc(bare[0].client)}'s timer, which has`) : `the ${bare.length} ${W.one}s that have`} no alerts yet</label>` : ""}
      <div class="tm-a" style="margin-top:12px"><button class="tm-b" type="button" data-save>Save ${W.what} alerts</button><button class="tm-b g" type="button" data-go>Open ${W.title}</button></div><p class="tm-n" data-msg role="status" style="margin-top:8px"></p></fieldset></div></div>`;
    editor($("[data-l]"), $("[data-add]"), A, () => {})();
    $("[data-go]").onclick = () => { location.hash = "tab=" + W.tab; };
    $("[data-save]").onclick = async (e) => {
      const m = $("[data-msg]"), time = $("[data-t]").value || "09:00"; if (!okList(A)) { m.textContent = NUM; return; }
      e.target.disabled = true; let n = 0;
      try {
        USUAL = (await call("usual", { list: plain(A), time })).usual;
        if ($("[data-all]") && $("[data-all]").checked) for (const r of bare) { await call("save", { ...r, all_day: !!r.all_day, tz: zone(), alert_time: time, alerts: build(A, r.due, !!r.all_day, time) }); n++; }
        if (n) { await usualCard(key, el); }
        el.querySelector("[data-msg]").textContent = "Saved ✓" + (n ? ` Also set on ${n} ${W.one}${n === 1 ? "" : "s"}.` : "");
      } catch (x) { m.textContent = x.message; }
      e.target.disabled = false;
    };
  }

  /* ---------- add / edit ---------- */
  function formHtml(f) {
    const other = f.kind && !KINDS.includes(f.kind), d = f.due ? new Date(f.due) : null;
    return `<form class="wpa-card${f.only ? " tm-only" : ""}" id="tmForm"><h3>${f.only ? "🔔 Alerts for " + esc(f.client) : f.id ? W.edit : W.add}</h3>${f.only ? `<p class="tm-n">${esc(f.kind)} · ${W.due} ${esc(dueText(f))}</p>` : ""}<div class="tm-f">
      <label class="w">${W.name}<input name="client" maxlength="120" placeholder="${W.namePh}" autocomplete="off" required value="${esc(f.client || "")}"></label>
      <label class="w">${W.kind}<select name="pick">${KINDS.map((k) => `<option${k === f.kind ? " selected" : ""}>${esc(k)}</option>`).join("")}<option value="__o"${other ? " selected" : ""}>Other (type it)</option></select></label>
      <label class="w" id="tmOther"${other ? "" : " hidden"}>What is it?<input name="kind" maxlength="80" value="${esc(other ? f.kind : "")}" placeholder="${W.ph}"></label>
      <label>${W.date}<input name="date" type="date" required value="${d ? ymd(d) : ""}"></label><label>Time (optional)<input name="time" type="time" value="${d && !f.all_day ? hm(d) : ""}"></label>
      <details class="w"><summary class="tm-n" style="cursor:pointer">${W.calcQ}</summary><div class="tm-f" style="margin-top:8px"><label>Counting from<input id="tmFrom" type="date"></label><label>Number of days<input id="tmDays" type="number" min="1" max="3650" inputmode="numeric" placeholder="e.g. 90"></label><p class="tm-n w" id="tmCalc">Pick a date and the days: the date above fills in.</p></div></details>
      <fieldset class="w"><legend>🔔 Phone alerts before ${W.the}</legend><div id="tmAl"></div>
        <div class="tm-a" style="margin-top:10px"><button class="tm-b g" type="button" id="tmAlAdd">＋ Add another (pick any number)</button></div>
        <label id="tmAtW" style="margin-top:10px">Time of day for day, week and month alerts<input name="atime" type="time" value="${esc(f.id ? f.alert_time || "09:00" : usual().time || "09:00")}"></label>
        <label class="tm-ck" style="margin-top:10px"><input type="checkbox" id="tmUse"> Use these alerts for new ${W.board ? "events" : "timers"} too</label></fieldset>
      <label class="w">Note (optional)<textarea name="note" rows="2" maxlength="1000">${esc(f.note || "")}</textarea></label></div>
      <p class="tm-e" id="tmErr" role="alert"></p><div class="tm-a"><button class="tm-b" type="submit">${f.only ? "Save alerts" : f.id ? "Save changes" : W.start}</button><button class="tm-b g" type="button" id="tmX">Cancel</button></div></form>`;
  }
  function wireForm(f) {
    const F = body.querySelector("#tmForm"), $ = (s) => body.querySelector(s); if (!F) return;
    F.pick.onchange = () => { const o = F.pick.value === "__o"; $("#tmOther").hidden = !o; if (o) F.kind.focus(); };
    const calc = () => { const a = $("#tmFrom").value, n = parseInt($("#tmDays").value); if (!a || !(n > 0)) return; const d = new Date(a + "T12:00:00"); d.setDate(d.getDate() + n); F.date.value = ymd(d); hints(); $("#tmCalc").textContent = `${W.Due}: ${d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" })}. Check it before you save.`; };
    $("#tmFrom").onchange = calc; $("#tmDays").oninput = calc;
    const A = (f.id && f.alert_time ? f.alerts || [] : usual().list).map((a) => ({ n: a.n, u: a.u, rep: a.rep ? { ...a.rep } : null }));   /* a timer whose alerts were never set starts with the usual ones */
    const dueNow = () => (F.date.value ? new Date(`${F.date.value}T${F.time.value || "23:59:59"}`) : null);
    const hints = () => { const d = dueNow(); $("#tmAtW").hidden = !!F.time.value || !A.some((a) => /days|weeks|months/.test(a.u));
      body.querySelectorAll("#tmAl [data-h]").forEach((h) => { const t = d && alertAt(d, !F.time.value, A[+h.dataset.h], F.atime.value); h.textContent = !d ? "" : !t ? "Enter a number from 1 to 999." : t <= new Date() ? short(t) + ": already passed, so it won't be sent" : short(t); });
      body.querySelectorAll("#tmAl [data-hr]").forEach((h) => { const a = plain(A)[+h.dataset.hr], t = d && alertAt(d, !F.time.value, a, F.atime.value); if (!t || !(a.rep.x >= 0)) { h.textContent = ""; return; }
        const all = repeats(t, d, a.rep), m = all.filter((x) => x > new Date()), D = (x) => (a.rep.u === "hours" ? short(x) : x.toLocaleDateString("en-CA", { month: "short", day: "numeric" }));
        h.textContent = !m.length ? `No repeats fit before ${W.the}.` : (m.length <= 5 ? "Then " + m.map(D).join(", ") : `Then ${D(m[0])}, ${D(m[1])} … last on ${D(m[m.length - 1])} (${m.length} repeats)`) + (a.rep.x === 0 && all.length === MAXR ? `. The most is ${MAXR}, so it stops there.` : a.rep.x > all.length ? `. ${W.The} ends it there.` : "."); }); };
    const drawAl = editor($("#tmAl"), $("#tmAlAdd"), A, hints);
    drawAl(); F.date.onchange = F.date.oninput = F.time.onchange = F.time.oninput = F.atime.onchange = hints;
    $("#tmX").onclick = () => { form = null; draw(); };
    F.onsubmit = async (e) => {
      e.preventDefault(); const t = F.time.value, due = new Date(`${F.date.value}T${t || "23:59:59"}`), kind = F.pick.value === "__o" ? F.kind.value.trim() : F.pick.value, b = F.querySelector("[type=submit]");
      if (!kind) { $("#tmErr").textContent = W.needKind; F.kind.focus(); return; }
      if (isNaN(due)) { $("#tmErr").textContent = W.needDate; return; }
      if (!f.only && due < new Date() && !confirm(W.past)) return;
      if (!okList(A)) { $("#tmErr").textContent = NUM; return; }
      const alerts = build(A, due, !t, F.atime.value);
      b.disabled = true;
      try { if ($("#tmUse").checked) await call("usual", { list: plain(A), time: F.atime.value || "09:00" });
        await call("save", { alerts, alert_time: F.atime.value, tz: zone(), id: f.id, client: F.client.value, kind, start: f.start, due: due.toISOString(), all_day: !t, note: F.note.value }); form = null; open = ""; await refresh(); }
      catch (x) { b.disabled = false; $("#tmErr").textContent = x.message; }
    };
  }

  /* ---------- screen ---------- */
  function draw() {
    if (!body || front !== W.tab) return;
    rows.sort((a, b) => a.due.localeCompare(b.due) || a.client.localeCompare(b.client));
    const o = rows.find((r) => r.id === open);
    body.innerHTML = `<style>${css}</style><div class="tm-wrap" data-w="${W.tab}">${form ? formHtml(form) : `<div class="tm-bar"><button class="tm-b" type="button" id="tmAdd">＋ ${W.add}</button><span class="tm-n">${rows.length ? rows.length + W.now : ""}</span></div>`}
      ${late && !form ? `<p class="tm-e">The alert sender hasn't checked in for a while, so phone alerts may come late.</p>` : ""}${err ? `<p class="tm-e" role="alert">${esc(err)}</p>` : ""}${o ? detail(o) : ""}
      ${rows.length ? `<div class="tm-grid">${rows.map(tile).join("")}</div>` : form ? "" : `<div class="wpa-empty">${W.empty}</div>`}
      <div><button class="dl" type="button" id="tmOld">${done ? (W.board ? "Hide finished events" : "Hide finished timers") : W.board ? "Finished events" : "Finished timers"}</button></div>
      ${done ? `<div class="wpa-card">${done.length ? done.map((r) => `<div class="tm-old"><div style="min-width:0"><b>${esc(r.client)}</b><p class="tm-n">${esc(r.kind)} · ${esc(dueText(r))}</p></div><button class="tm-b g" type="button" data-back="${esc(r.id)}">Restart</button></div>`).join("") : `<p class="tm-n">Nothing finished yet.</p>`}</div>` : ""}</div>`;
    run(); if (form) wireForm(form);
    const $ = (s) => body.querySelector(s), all = (s, f) => body.querySelectorAll(s).forEach((x) => (x.onclick = () => f(x)));
    const act = async (path, b) => { err = ""; try { await call(path, b); open = ""; await refresh(); } catch (x) { err = x.message; draw(); } };
    if ($("#tmAdd")) $("#tmAdd").onclick = () => { form = {}; open = ""; draw(); $("#tmForm").client.focus(); };
    $("#tmOld").onclick = async () => { if (done) { done = null; return draw(); } try { done = (await call("list?done=1")).rows; } catch (x) { err = x.message; } draw(); };
    all("[data-tm]", (x) => { if (form) return; open = open === x.dataset.tm ? "" : x.dataset.tm; draw(); const d = $(".tm-det"); if (d) d.scrollIntoView({ block: "nearest" }); });
    all("[data-bell]", (x) => { if (form && !form.only) return; form = { ...rows.find((r) => r.id === x.dataset.bell), only: true }; open = ""; draw(); $("#tmForm").scrollIntoView({ block: "nearest" }); });
    all("[data-edit]", (x) => { form = { ...rows.find((r) => r.id === x.dataset.edit) }; open = ""; draw(); $("#tmForm").scrollIntoView({ block: "nearest" }); });
    all("[data-done]", (x) => act("done", { id: x.dataset.done })); all("[data-back]", (x) => act("done", { id: x.dataset.back, done: false }));
    all("[data-del]", (x) => { const r = rows.find((y) => y.id === x.dataset.del); if (confirm(W.board ? `Delete ${r.client} (${r.kind})?` : `Delete the ${r.kind} timer for ${r.client}?`)) act("delete", { id: r.id }); });
  }
  const take = (j) => { USUAL = j.usual || null; late = !j.tick || Date.parse(j.now) - Date.parse(j.tick) > 15 * 60000; return j.rows; };
  async function refresh() { rows = take(await call("list")); if (done) done = (await call("list?done=1")).rows; draw(); badge(); }
  async function load(key, el) {
    KEY = key; body = el; front = W.tab; clearInterval(tick); tick = setInterval(run, 1000);
    if (form && body.querySelector(SEL + " #tmForm")) return;   // the console's timed refresh: nothing typed is lost
    try { const l = take(await call("list")); if (form && body.querySelector(SEL + " #tmForm")) return; rows = l; err = ""; } catch (e) { err = `Couldn't refresh the ${W.one}s: ` + e.message; }
    draw();
  }
  // Count on the tool: overdue or due within 7 days.
  async function badge(key) {
    if (key) KEY = key;
    const go = async () => { const t = document.getElementById(W.tabId); if (!t || !KEY) return; try { const j = await call("badge"); t.textContent = W.title + (j.n ? ` (${j.n})` : ""); } catch (e) {} };
    clearInterval(bIv); bIv = setInterval(go, 300000); await go();
  }
  function leave() { KEY = ""; rows = []; done = null; form = null; open = ""; clearInterval(tick); clearInterval(bIv); }
  return { load, badge, leave, usualCard };
  }
  window.WPTimers = make(CLIENT); window.WPPersonal = make(PERSONAL);
})();
