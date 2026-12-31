/* Admin → CRM. Punch every query with the person's phone number and the date; the same number (or email) next time adds
   to the same person's history. Each person keeps: dated calls / emails / WhatsApps / queries, retention with WorkerPool
   and service type, RCIC retention, intake forms sent from here (with their progress), and internal WorkerPool notes.
   Loaded by admin/index.html; server: functions/api/crm/[[path]].js. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const day = (t) => t ? new Date(t).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" }) : "–";
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const localNow = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const toIso = (v) => { const t = new Date(v); return isNaN(t) ? new Date().toISOString() : t.toISOString(); };
  const digits = (p) => String(p || "").replace(/\D/g, "");
  // wa.me needs a full international number: 10 digits = North America (+1)
  // wa.me target: a WhatsApp username (wa.me/username) or a full international number (10 digits = North America, +1);
  // without a WhatsApp entry, the phone number.
  const waNum = (c) => {
    const w = String(c.whatsapp || "").trim();
    if (/[a-z]/i.test(w)) { const u = w.replace(/^@/, "").replace(/^(https?:\/\/)?wa\.me\//i, "").replace(/[^a-z0-9._]/gi, ""); if (u.length >= 3) return u; }
    const d = digits(/[a-z]/i.test(w) ? "" : w) || digits(c.phone); return d.length >= 7 ? (d.length === 10 ? "1" + d : d) : "";
  };
  const tgUser = (c) => String(c.telegram || "").replace(/^@/, "");
  const reach = (c) => [c.phone, c.whatsapp && c.whatsapp !== c.phone ? "WA " + c.whatsapp : "", c.telegram ? "TG " + c.telegram : "", c.email].filter(Boolean).join(" · ");
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const plusDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const daysTo = (due) => Math.round((Date.parse(due + "T00:00:00Z") - Date.parse(today() + "T00:00:00Z")) / 864e5);
  const dueDay = (due) => new Date(due + "T12:00:00").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const dueTag = (due) => { const n = daysTo(due);
    return n < 0 ? `<span class="due over">${-n} day${n === -1 ? "" : "s"} overdue</span>` : n === 0 ? `<span class="due today">Due today</span>` : n === 1 ? `<span class="due soon">Tomorrow</span>` : n <= 7 ? `<span class="due soon">In ${n} days</span>` : `<span class="due">In ${n} days</span>`; };
  const TASK_ICON = { "File preparation": "🗂️", "File review": "🔍", "Document collection": "📎", "Submit application": "📤", "Follow up": "🔁", "Call back": "📞", "Payment follow-up": "💰", Refund: "↩️", "Send intake form": "📋", Other: "⏰" };
  const ST_CLS = { new: "new", "follow-up": "edit", retained: "ok", "in-progress": "ok", submitted: "ok", done: "", lost: "", cancelled: "gone", refunded: "gone" };
  const ICON = { telegram: "✈️", task: "⏰", query: "❓", call: "📞", email: "✉️", whatsapp: "💬", meeting: "🤝", note: "📝", update: "📌", retained: "✅", rcic: "🧑‍⚖️", intake: "📋", status: "🔄", form: "📄" };
  const TYPE_LABEL = { query: "Query", call: "Call", email: "Email", whatsapp: "WhatsApp", meeting: "Meeting", note: "Internal note", update: "Update", retained: "Retained", rcic: "RCIC retained", intake: "Intake form", status: "Update", form: "Intake form", task: "Task", telegram: "Telegram" };
  let KEY = "", body = null, C = null, QF = null, SHARE = null;   // SHARE: { tag, onAuth } when opened from a shared login (/team-crm/)
  const S = { list: null, q: "", st: "all", svc: "", open: null, item: null, act: null, busy: false, look: null, draft: null, tf: "due", taskEdit: null, showDone: false, dk: "", d1: "", d2: "" };
  // Contact-date filter: dk = "first" (date of first contact) · "latest" (date of latest contact) · "any" (contacted on that day / in that range)
  const localDay = (t) => { if (!t) return ""; const d = new Date(t); if (isNaN(d)) return ""; d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const contactsOf = (r) => String(r.contact_log || "").split(";").filter(Boolean).map((x) => { const i = x.lastIndexOf("|"); return { at: x.slice(0, i), type: x.slice(i + 1) }; }).sort((a, b) => a.at < b.at ? -1 : 1);
  const firstAt = (r) => r.first_contact || r.created;
  const latestAt = (r) => r.latest_contact || r.last_at || r.created;
  const inRange = (day) => { const a = S.d1, b = S.d2 || S.d1; return !!day && day >= (a < b ? a : b) && day <= (a < b ? b : a); };
  const DK_LABEL = { first: "First contact", latest: "Latest contact", any: "Contacted on" };

  const css = `
.crm{display:flex;flex-direction:column;gap:16px}
.crm .g{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
@media (max-width:900px){.crm .g{grid-template-columns:1fr 1fr}}
@media (max-width:560px){.crm .g{grid-template-columns:1fr}.crm .g .w2{grid-column:auto}}
.crm .w2{grid-column:span 2}
.crm label{display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)}
.crm .full{grid-column:1/-1}
.crm .in{font:inherit;font-size:.9rem;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%;min-width:0}
.crm textarea.in{resize:vertical;min-height:70px}
.crm .btn{font:inherit;font-weight:600;font-size:.86rem;padding:9px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;display:inline-flex;gap:6px;align-items:center;text-decoration:none}
.crm .btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}
.crm .btn.sm{padding:6px 12px;font-size:.8rem}
.crm .btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.crm .btn:disabled{opacity:.55;cursor:not-allowed}
.crm .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.crm .sp{justify-content:space-between}
.crm .note{font-size:.8rem;color:var(--muted)}
.crm .err{color:#b3412e;font-size:.85rem;min-height:1.1em}
.crm .hit{border:2px solid var(--accent);background:var(--accent-soft);border-radius:12px;padding:10px 12px;font-size:.88rem}
.crm .b{display:inline-block;font-size:.68rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:2px 8px;border-radius:999px;border:1px solid var(--line);color:var(--muted);white-space:nowrap}
.crm .b.new{background:var(--accent);color:var(--surface);border-color:var(--accent)}
.crm .b.ok{background:var(--accent-soft);color:var(--fg);border-color:transparent}
.crm .b.edit{background:#f6ebdc;color:#7a4a17;border-color:transparent}
.crm .b.gone{background:#f3e1de;color:#8e3424;border-color:transparent}
@media (prefers-color-scheme:dark){.crm .b.gone{background:#3a2320;color:#e8a597}}
@media (prefers-color-scheme:dark){.crm .b.edit{background:#33281b;color:#e3b27c}}
.crm tr.click{cursor:pointer}.crm tr.click:hover td{background:var(--accent-soft)}
.crm .tl{display:flex;flex-direction:column}
.crm .ev{display:grid;grid-template-columns:34px minmax(0,1fr) auto;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)}
.crm .ev:last-child{border-bottom:0}
.crm .ev .ic{width:30px;height:30px;border-radius:50%;background:var(--accent-soft);display:grid;place-items:center;font-size:.9rem}
.crm .ev.note .ic{background:#f6ebdc}
.crm .ev .t{font-size:.8rem;color:var(--muted)}
.crm .ev .t b{color:var(--fg)}
.crm .ev .d{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.9rem;margin-top:2px}
.crm .ev .who{font-size:.86rem;margin-top:2px}.crm .ev .ea{display:flex;flex-direction:column;gap:12px;align-items:center}.crm .ev .ea .x{padding:4px 6px;font-size:.95rem}
.crm .ev .dl{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.crm .ev .dl a{border:1px solid var(--line);border-radius:999px;padding:4px 10px;font-size:.82rem;font-weight:600;text-decoration:none;color:var(--accent);background:var(--surface);overflow-wrap:anywhere}
.crm .lks{display:flex;flex-direction:column;gap:6px}.crm .lks .lb{font-size:.78rem;font-weight:600;color:var(--muted)}.crm .lk{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:6px}
.crm .lgl{max-height:340px;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--surface);padding:0 10px}.crm .lgl label{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;padding:9px 0;border-bottom:1px solid var(--line);font-size:.86rem;font-weight:400;cursor:pointer}.crm .lgl label:last-child{border-bottom:0}
.crm .ck{display:flex;flex-direction:row;gap:10px;align-items:center;font-size:.86rem;font-weight:400}.crm .ck .chk{flex:none}.crm [hidden]{display:none!important}
.crm .ev.note .d{background:#fbf6ee;border-radius:8px;padding:6px 9px}
.crm .dayh{font-size:.72rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin:14px 0 0;padding-top:8px;border-top:1px solid var(--line)}
.crm .dayh:first-child{border-top:0;margin-top:0;padding-top:0}
.crm .chatbox{border:1px solid var(--line);border-radius:12px;background:var(--bg);max-height:280px;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:6px;min-height:72px}
.crm .chatbox .m{max-width:85%;padding:6px 10px;border-radius:12px;font-size:.86rem;white-space:pre-wrap;overflow-wrap:anywhere}
.crm .chatbox .m.c{align-self:flex-start;background:var(--surface);border:1px solid var(--line)}
.crm .chatbox .m.a{align-self:flex-end;background:var(--accent);color:var(--surface)}
.crm .chatbox .m.s{align-self:center;color:var(--muted);font-size:.78rem;background:transparent}
.crm .linkbox{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.crm .linkbox input{flex:1;min-width:180px;font:inherit;font-size:.84rem;font-weight:600;padding:8px 10px;border:1px solid var(--accent);border-radius:9px;background:var(--surface);color:var(--fg)}
@media (prefers-color-scheme:dark){.crm .ev.note .d{background:#2a241c}.crm .ev.note .ic{background:#33281b}}
.crm .x{border:0;background:none;color:var(--muted);cursor:pointer;font-size:.8rem;align-self:start}.crm .x:hover{color:#b3412e}
.crm .facts{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}
.crm .fact{border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:.86rem}
.crm .fact small{display:block;font-size:.7rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:700;margin-bottom:2px}
.crm .box{border:1px solid var(--accent);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px;background:color-mix(in srgb,var(--accent-soft) 45%,transparent)}
.crm .due{display:inline-block;font-size:.72rem;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--bg);color:var(--muted);white-space:nowrap}
.crm .due.over{background:#b3412e;color:#fff}.crm .due.today{background:#e0a23a;color:#2a1c05}.crm .due.soon{background:#f6ebdc;color:#7a4a17}
.crm tr.over td{background:color-mix(in srgb,#b3412e 7%,transparent)}
.crm .tk{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:start;padding:9px 0;border-bottom:1px solid var(--line)}
.crm .tk:last-child{border-bottom:0}.crm .tk.done{opacity:.6}.crm .tk.done b{text-decoration:line-through}
.crm .tk input[type=checkbox]{width:20px;height:20px;margin-top:2px;accent-color:var(--accent);cursor:pointer}
.crm .tk .n{white-space:pre-wrap;font-size:.84rem;color:var(--muted);margin-top:2px}
.crm .seg{display:flex;gap:6px;flex-wrap:wrap}.crm .seg [aria-pressed=true]{background:var(--accent-soft);border-color:var(--accent)}
.crm .tpg{border:1px solid var(--line);border-radius:10px;background:var(--surface)}.crm .tpg summary{cursor:pointer;font-weight:600;font-size:.92rem;padding:11px 12px}.crm .tpg summary span{color:var(--accent)}
.crm .tpg>div{padding:0 12px 8px}.crm .tpg label{flex-direction:row;gap:10px;align-items:flex-start;color:var(--fg);font-size:.88rem;font-weight:400;padding:7px 0}.crm .tpg label.t{font-weight:600;border-top:1px solid var(--line)}.crm .tpg label.t:first-child{border-top:0}.crm .tpg label.d{padding-left:30px}.crm .tpg .chk{flex:none}.crm .tpg small{display:block;color:var(--muted);font-weight:400}
.crm .chk{width:20px;height:20px;accent-color:var(--accent);cursor:pointer}
.crm .meter{width:70px;height:7px;border-radius:4px;background:var(--line);overflow:hidden;display:inline-block;vertical-align:middle;margin-right:6px}.crm .meter i{display:block;height:100%;background:var(--accent)}
`;
  function addCss() { if (document.getElementById("crmCss")) return; const s = document.createElement("style"); s.id = "crmCss"; s.textContent = css; document.head.appendChild(s); }
  // Optional RCIC on an intake link sent from CRM: the client's emails then come from "RCIC | organization · powered by
  // WorkerPool Canada" (functions/_rcic.js). The last one picked is the default (shared with the other tabs).
  let RCL = null;
  addEventListener("wp-rcics", (e) => { RCL = e.detail; });
  async function fillRcic() {
    const sel = document.getElementById("aRcic"); if (!sel) return;
    if (!RCL) { try { const r = await fetch("/api/intake/admin/rcics", { headers: { "x-admin-key": KEY } }); RCL = (await r.json()).rows || []; } catch (e) { return; } }
    let last = ""; try { last = localStorage.getItem("wp_last_rcic") || ""; } catch (e) {}
    sel.innerHTML = `<option value="">No RCIC: send as WorkerPool</option>` + RCL.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}${x.firm ? " · " + esc(x.firm) : ""}</option>`).join("");
    if (RCL.some((x) => x.id === last)) sel.value = last;
    sel.onchange = () => { try { localStorage.setItem("wp_last_rcic", sel.value); } catch (e) {} };
  }
  async function call(path, b) {
    const h = KEY ? { "x-admin-key": KEY } : {};   // a shared login is signed in by its cookie instead
    const r = await fetch("/api/crm/" + path, b ? { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify(b) } : { headers: h });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && j.auth && SHARE && SHARE.onAuth) { SHARE.onAuth(); throw new Error("Please sign in again."); }
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }
  const stLabel = (k) => (S.list && S.list.statuses[k]) || k || "–";
  const badge = (k) => `<span class="b ${ST_CLS[k] || ""}">${esc(stLabel(k))}</span>`;
  const datalists = () => `<datalist id="crmSvc">${(S.list ? S.list.services : []).map((s) => `<option value="${esc(s)}">`).join("")}</datalist><datalist id="crmRef">${(S.list && S.list.referrers || []).map((s) => `<option value="${esc(s)}">`).join("")}</datalist>`;
  const chanOpts = (sel) => (S.list ? S.list.channels : ["Phone call"]).map((c) => `<option${c === sel ? " selected" : ""}>${esc(c)}</option>`).join("");

  async function load(key, el, opts) {
    KEY = key; body = el; addCss(); if (opts && opts.share) SHARE = opts.share;
    if (!C) { try { C = await import("/assets/intake-config.js?v=21"); } catch (e) {} }
    if (!QF) { try { const q = await import("/assets/quick-config.js?v=3"); QF = { ...q, list: q.blockList() }; } catch (e) {} }
    if (S.busy) return;
    if (body.querySelector(".crm") && (S.open || document.activeElement && body.contains(document.activeElement))) return;   // don't redraw under the cursor on the minute refresh
    if (S.open) return openItem(S.open);
    await refresh(); draw();
  }
  async function refresh() { try { S.list = await call("list"); S.err = ""; } catch (e) { S.err = e.message; } tabBadge(); }
  // CRM tab button shows tasks that are overdue or due today
  let bIv = null;
  async function tabBadge(key) {
    if (key) KEY = key;
    const t = document.querySelector('#tabs [data-t="crm"]'); if (!t || !KEY || SHARE) return;
    try { const j = await call("count?today=" + today()); const n = j.over + j.today;
      t.textContent = n ? `CRM (${n} due)` : "CRM"; t.style.fontWeight = n ? "700" : ""; t.style.color = j.over ? "#b3412e" : ""; t.title = n ? `${j.over} overdue, ${j.today} due today` : ""; } catch (e) {}
    if (!bIv) bIv = setInterval(() => { if (!document.hidden) tabBadge(); }, 300000);
  }

  /* ---------- list + punch a query ---------- */
  function draw() {
    S.open = null; S.item = null;
    if (S.err && !S.list) { body.innerHTML = `<div class="wpa-empty">Couldn't load the CRM: ${esc(S.err)}</div>`; return; }
    const R = S.list.rows, d = S.draft || {};
    const counts = { all: R.length }; R.forEach((r) => counts[r.status] = (counts[r.status] || 0) + 1);
    const segs = [["all", "All"], ...Object.entries(S.list.statuses)].filter(([k]) => k === "all" || counts[k]);
    body.innerHTML = `<div class="crm">${datalists()}
      ${boardHtml()}${SHARE ? "" : shareHtml()}
      <div class="wpa-card wide"><h3>Punch a query</h3><p class="sub" style="margin:0">Add at least one way to reach them: phone, WhatsApp, Telegram or email. If any of these matches someone already in the CRM, the query is added to their history instead of making a new person.${SHARE ? ` New people you add here are tagged <b>${esc(SHARE.tag)}</b> automatically.` : ""}</p>
        <form id="cqF" class="g" autocomplete="off">
          <label>Name<input class="in" name="name" placeholder="Full name" value="${esc(d.name || "")}"></label>
          <label>Phone number<input class="in" name="phone" type="tel" placeholder="+1 780 555 0101" value="${esc(d.phone || "")}"></label>
          <label>WhatsApp<input class="in" name="whatsapp" placeholder="Number or username, if not the phone" value="${esc(d.whatsapp || "")}"></label>
          <label>Telegram username<input class="in" name="telegram" placeholder="@username" value="${esc(d.telegram || "")}"></label>
          <label>Email<input class="in" name="email" type="email" placeholder="name@email.com" value="${esc(d.email || "")}"></label>
          <label>Referred by<input class="in" name="referred_by" list="crmRef" placeholder="Who sent them to us" value="${esc(d.referred_by || "")}"></label>
          <label>How they reached us<select class="in" name="channel">${chanOpts(d.channel || "Phone call")}</select></label>
          <label>Date & time<input class="in" name="at" type="datetime-local" value="${esc(d.at || localNow())}"></label>
          <label>Service type<input class="in" name="service" list="crmSvc" placeholder="e.g. Work permit – LMIA" value="${esc(d.service || "")}"></label>
          <label class="w2">Location (optional)<input class="in" name="location" placeholder="e.g. Surrey, BC" value="${esc(d.location || "")}"></label>
          <label class="full">Their query<textarea class="in" name="detail" rows="3" placeholder="What did they ask? Any dates, refusals, deadlines…">${esc(d.detail || "")}</textarea></label>
          ${linkFields(d.links)}
          <div class="full" id="cqHit"></div>
          <div class="full row"><button class="btn" type="submit">Save query</button><span class="err" id="cqErr"></span></div>
        </form></div>
      <div class="wpa-card wide"><div class="row sp"><h3>People (${R.length})</h3>
          <div class="row"><input id="cS" class="in" type="search" placeholder="Search name, phone, email, RCIC…" value="${esc(S.q)}" style="width:240px">
          <select id="cSv" class="in" style="width:auto"><option value="">Every service</option>${[...new Set(R.map((r) => r.service).filter(Boolean))].sort().map((s) => `<option${s === S.svc ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></div></div>
        <div class="wpa-seg" style="align-self:flex-start;flex-wrap:wrap">${segs.map(([k, l]) => `<button type="button" data-st="${k}" aria-pressed="${S.st === k}">${esc(l)} (${counts[k] || 0})</button>`).join("")}</div>
        <div class="row" id="cDF" style="flex-wrap:wrap;gap:8px;align-items:center">
          <b style="font-size:.88rem">📅 Contact date</b>
          <select id="cDk" class="in" style="width:auto"><option value="">No date filter</option><option value="first"${S.dk === "first" ? " selected" : ""}>Date of first contact</option><option value="latest"${S.dk === "latest" ? " selected" : ""}>Date of latest contact</option><option value="any"${S.dk === "any" ? " selected" : ""}>All contacts on a date</option></select>
          <label class="note" style="display:flex;gap:6px;align-items:center">${S.d2 ? "From" : "Date"}<input id="cD1" class="in" type="date" value="${esc(S.d1)}" style="width:auto"></label>
          <label class="note" style="display:flex;gap:6px;align-items:center">to (optional)<input id="cD2" class="in" type="date" value="${esc(S.d2)}" style="width:auto"></label>
          <button class="btn g sm" type="button" data-dq="0">Today</button><button class="btn g sm" type="button" data-dq="-1">Yesterday</button><button class="btn g sm" type="button" data-dq="-7">Last 7 days</button>
          ${S.dk || S.d1 ? `<button class="btn g sm" type="button" id="cDx">Clear</button>` : ""}
        </div>
        ${S.list.synced ? `<div class="note">${S.list.synced} new website request${S.list.synced === 1 ? "" : "s"} added from the Candidates questionnaire.</div>` : ""}
        <div id="cList">${tableHtml()}</div></div></div>`;
    { // People on top, "Punch a query" one click away; the task board and sharing sit under the list (admin/console.js).
      const root = body.querySelector(".crm"), cases = body.querySelector("#cList") && body.querySelector("#cList").closest(".wpa-card"), make = body.querySelector("#cqF") && body.querySelector("#cqF").closest(".wpa-card");
      const tasks = body.querySelector("[data-tf]") && body.querySelector("[data-tf]").closest(".wpa-card"), T = S.list.tasks || [];
      const over = T.filter((x) => daysTo(x.due) < 0).length, today = T.filter((x) => daysTo(x.due) === 0).length;
      if (root && cases && make) if (window.WPConsole && window.WPConsole.views) window.WPConsole.views(root, "crm", { cases, make,
        extra: [...root.children].filter((el) => el !== cases && el !== make && el !== tasks && el.tagName !== "DATALIST" && !el.classList.contains("adm-views")),
        more: tasks ? [{ v: "tasks", icon: "✅", label: "Open tasks", els: [tasks], total: T.length, fresh: over ? over + " overdue" : today ? today + " today" : 0 }] : [],
        casesLabel: "People", makeLabel: "Punch a query", total: R.length }); }
    wireList(); if (!SHARE) wireShare();
  }
  /* ---------- open tasks across everyone ---------- */
  /* ---------- shared logins (admin only): a username + password that sees only people tagged e.g. NPIS ---------- */
  function shareHtml() {
    const U = S.shares, e = S.shareEdit, u = e && e !== "new" && U ? U.users.find((x) => x.id === e) : null;
    return `<details class="wpa-card wide" id="shD"${S.shareOpen ? " open" : ""}><summary style="cursor:pointer"><h3 style="display:inline">🔑 Shared logins</h3> <span class="note">Give someone a username and password that opens only the people tagged in internal notes (e.g. NPIS)</span></summary>
      ${!U ? `<div class="note">Loading…</div>` : `
      <p class="note" style="margin:0">They sign in at <b>${esc(U.link)}</b> <button class="btn g sm" type="button" data-cp2="${esc(U.link)}">Copy link</button><br>
        A person is theirs when <b>pinned internal notes</b> or any <b>internal note</b> in the history contains the tag (whole word, any case). It's the same live CRM, so changes show on both sides straight away; their entries are marked "by" their name. They can't see anyone else, delete people or open intake forms in admin.</p>
      ${U.users.length ? `<div class="wpa-tbl"><table><thead><tr><th>Name</th><th>Username</th><th>Tag</th><th>Status</th><th>Sign-ins</th><th>People viewed</th><th>Changes</th><th>Last active</th><th></th></tr></thead><tbody>${U.users.map((x) => `<tr>
        <td><b>${esc(x.name)}</b></td><td>${esc(x.username)}</td><td>${esc(x.tag)}</td><td>${x.status === "active" ? "Active" : "Paused"}</td>
        <td title="Signed in with password ${x.logins || 0}× · came back while still signed in ${x.visits || 0}×">${(x.logins || 0) + (x.visits || 0)}</td><td>${x.people_viewed || 0}</td><td>${x.changes || 0}</td>
        <td>${x.last_active ? when(x.last_active) : x.last_login ? when(x.last_login) : "Never"}</td>
        <td class="row" style="gap:6px"><button class="btn sm" type="button" data-sha="${x.id}">${S.shareAct === x.id ? "Hide activity" : "Activity"}</button><button class="btn g sm" type="button" data-she="${x.id}">Edit / new password</button><button class="btn g sm" type="button" data-shs="${x.id}" data-to="${x.status === "active" ? "paused" : "active"}">${x.status === "active" ? "Pause" : "Turn on"}</button><button class="btn red sm" type="button" data-shx="${x.id}">Remove</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="note">No shared logins yet.</div>`}
      ${S.shareAct ? actHtml() : ""}
      ${e ? `<form class="box g" id="shF" autocomplete="off">
        <label>Their name<input class="in" name="name" value="${esc(u ? u.name : "")}" placeholder="e.g. Simran"></label>
        <label>Username<input class="in" name="username" value="${esc(u ? u.username : "")}" placeholder="e.g. npis.simran" autocapitalize="off"></label>
        <label>Internal-note tag they see<input class="in" name="tag" value="${esc(u ? u.tag : "NPIS")}"></label>
        <label>${u ? "New password (leave empty to keep)" : "Password (8+ characters)"}<input class="in" name="password" type="text" value="${u ? "" : esc(S.sharePw || "")}" autocomplete="new-password"></label>
        <div class="full row"><button class="btn" type="submit">${u ? "Save" : "Create login"}</button><button class="btn g" type="button" id="shC">Cancel</button><span class="err" id="shErr"></span></div>
        <div class="full note">Send them the link, username and password yourself (WhatsApp or phone). A new password or tag signs them out everywhere.</div></form>`
        : `<div class="row"><button class="btn" type="button" id="shN">+ New shared login</button>${S.shareMsg ? `<span class="note" style="color:var(--accent);font-weight:600">✓ ${esc(S.shareMsg)}</span>` : ""}</div>`}`}</details>`;
  }
  /* Activity of one shared login: sign-ins, people opened, changes made (before → after), blocked attempts. */
  const ACT = { login: ["🔓", "Signed in"], visit: ["👋", "Came back (still signed in)"], logout: ["🚪", "Signed out"], login_failed: ["⛔", "Sign-in failed"], password: ["🔑", "Password changed"],
    view: ["👁️", "Viewed"], change: ["✏️", "Changed"], denied: ["🚫", "Blocked"] };
  const ACT_F = { all: ["All", null], sign: ["Sign-ins", ["login", "visit", "logout", "login_failed", "password"]], view: ["Views", ["view"]], change: ["Changes", ["change"]], denied: ["Blocked", ["denied"]] };
  function actHtml() {
    const A = S.actData;
    if (!A) return `<div class="box"><div class="note">Loading activity…</div></div>`;
    if (A.error) return `<div class="box"><div class="err">${esc(A.error)}</div></div>`;
    const t = A.totals || {}, f = ACT_F[S.actF] || ACT_F.all, per = S.actPerson;
    const L = A.log.filter((x) => (!f[1] || f[1].includes(x.action)) && (!per || x.contact_id === per));
    const pName = per ? ((A.people.find((p) => p.contact_id === per) || {}).name || "this person") : "";
    return `<div class="box" id="shAct">
      <div class="row sp"><h3 style="margin:0">Activity · ${esc(A.user.name)} <span class="note">(${esc(A.user.username)} · ${esc(A.user.tag)})</span></h3><button class="btn g sm" type="button" id="shAR">↻ Refresh</button></div>
      <div class="facts">
        <div class="fact"><small>Sign-ins</small><b>${t.logins || 0}</b> with password · <b>${t.visits || 0}</b> return visits${t.failed ? `<br><span style="color:#b3412e">${t.failed} failed</span>` : ""}</div>
        <div class="fact"><small>People viewed</small><b>${t.people_viewed || 0}</b> people · ${t.views || 0} views</div>
        <div class="fact"><small>Changes made</small><b>${t.changes || 0}</b> changes on ${t.people_changed || 0} people</div>
        <div class="fact"><small>Last active</small>${t.last_active ? when(t.last_active) : "Never"}${t.denied ? `<br><span style="color:#b3412e">${t.denied} blocked attempt${t.denied == 1 ? "" : "s"}</span>` : ""}</div>
      </div>
      ${A.people.length ? `<details${S.actPeopleOpen ? " open" : ""} id="shAP"><summary style="cursor:pointer;font-weight:600">People they opened or changed (${A.people.length})</summary>
        <div class="wpa-tbl"><table><thead><tr><th>Person</th><th>Views</th><th>First viewed</th><th>Last viewed</th><th>Changes</th><th>Last change</th><th></th></tr></thead><tbody>${A.people.map((p) => `<tr${per === p.contact_id ? ' style="background:var(--accent-soft)"' : ""}>
          <td><b>${esc(p.name || "(no name)")}</b>${p.exists_now ? "" : ' <span class="note">(deleted)</span>'}</td><td>${p.views || 0}</td><td>${p.first_view ? when(p.first_view) : "–"}</td><td>${p.last_view ? when(p.last_view) : "–"}</td>
          <td>${p.changes || 0}</td><td>${p.last_change ? when(p.last_change) : "–"}</td>
          <td class="row" style="gap:6px"><button class="btn g sm" type="button" data-shp="${esc(p.contact_id)}">${per === p.contact_id ? "Show everyone" : "Only this person"}</button>${p.exists_now ? `<button class="btn g sm" type="button" data-sho="${esc(p.contact_id)}">Open in CRM</button>` : ""}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
      <div class="row">${Object.entries(ACT_F).map(([k, v]) => `<button class="btn ${S.actF === k ? "" : "g "}sm" type="button" data-shf="${k}">${v[0]}</button>`).join("")}
        ${per ? `<span class="note">Only <b>${esc(pName)}</b> <button class="btn g sm" type="button" data-shp="">✕</button></span>` : ""}</div>
      ${L.length ? `<div class="tl">${L.slice(0, S.actMore ? 2000 : 150).map((x) => { const a = ACT[x.action] || ["•", x.action]; return `<div class="ev"><div class="ic">${a[0]}</div><div>
          <div class="t"><b>${a[1]}</b>${x.contact_id ? ` · <a href="#" style="color:var(--accent);font-weight:600" data-sho="${esc(x.contact_id)}">${esc(x.contact_name || "(no name)")}</a>` : ""} · ${when(x.at)}</div>
          ${x.detail && x.action !== "view" ? `<div class="d">${esc(x.detail)}</div>` : ""}
          ${x.place ? `<div class="note">${esc(x.place)}</div>` : ""}</div><div></div></div>`; }).join("")}</div>
        ${L.length > 150 && !S.actMore ? `<button class="btn g sm" type="button" id="shAM">Show all ${L.length}</button>` : ""}` : `<div class="note">Nothing here yet.</div>`}
      <div class="note">Views count once per person every 10 minutes; return visits once every 30 minutes. Activity is kept until the login is removed.</div></div>`;
  }
  async function shareCall(path, b) {
    const r = await fetch("/api/crm-share/admin/" + path, b ? { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) } : { headers: { "x-admin-key": KEY } });
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error(j.error || "Request failed"); return j;
  }
  const pwGen = () => { const a = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789", v = crypto.getRandomValues(new Uint32Array(12)); return [...v].map((n) => a[n % a.length]).join(""); };
  function wireShare() {
    const d = body.querySelector("#shD"); if (!d) return;
    const redraw = () => { const cur = body.querySelector("#shD"); if (!cur) return; const n = document.createElement("div"); n.innerHTML = shareHtml(); cur.replaceWith(n.firstElementChild); wireShare(); };   // always the section on screen now
    const reload = async (msg) => { try { S.shares = await shareCall("users"); } catch (x) { S.shares = { users: [], link: "/team-crm/" }; S.shareMsg = x.message; } if (msg !== undefined) S.shareMsg = msg; redraw(); };
    d.ontoggle = () => { S.shareOpen = d.open; if (d.open && !S.shares) reload(); };
    if (S.shareOpen && !S.shares) { reload(); return; }
    d.querySelectorAll("[data-cp2]").forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.cp2); b.textContent = "Copied ✓"; } catch (x) { prompt("Copy this link:", b.dataset.cp2); } });
    const n = d.querySelector("#shN"); if (n) n.onclick = () => { S.shareEdit = "new"; S.sharePw = pwGen(); S.shareMsg = ""; redraw(); };
    const c = d.querySelector("#shC"); if (c) c.onclick = () => { S.shareEdit = null; redraw(); };
    d.querySelectorAll("[data-she]").forEach((b) => b.onclick = () => { S.shareEdit = b.dataset.she; S.shareMsg = ""; redraw(); });
    const loadAct = async () => { const id = S.shareAct; S.actData = null; redraw(); try { const j = await shareCall("activity?id=" + encodeURIComponent(id)); if (S.shareAct === id) S.actData = j; } catch (x) { S.actData = { error: x.message }; } if (S.shareAct === id) redraw(); };
    d.querySelectorAll("[data-sha]").forEach((b) => b.onclick = () => { if (S.shareAct === b.dataset.sha) { S.shareAct = null; redraw(); return; } S.shareAct = b.dataset.sha; S.actF = "all"; S.actPerson = ""; S.actMore = false; loadAct(); });
    const ar = d.querySelector("#shAR"); if (ar) ar.onclick = loadAct;
    const am = d.querySelector("#shAM"); if (am) am.onclick = () => { S.actMore = true; redraw(); };
    const ap = d.querySelector("#shAP"); if (ap) ap.ontoggle = () => { S.actPeopleOpen = ap.open; };
    d.querySelectorAll("[data-shf]").forEach((b) => b.onclick = () => { S.actF = b.dataset.shf; redraw(); });
    d.querySelectorAll("[data-shp]").forEach((b) => b.onclick = () => { S.actPerson = b.dataset.shp; redraw(); });
    d.querySelectorAll("[data-sho]").forEach((b) => b.onclick = (ev) => { ev.preventDefault(); openItem(b.dataset.sho); });
    d.querySelectorAll("[data-shs]").forEach((b) => b.onclick = async () => { try { await shareCall("status", { id: b.dataset.shs, status: b.dataset.to }); reload(b.dataset.to === "paused" ? "Paused and signed out." : "Turned on."); } catch (x) { alert(x.message); } });
    d.querySelectorAll("[data-shx]").forEach((b) => b.onclick = async () => { if (!confirm("Remove this shared login? They're signed out straight away and their activity log is deleted. Nothing in the CRM is deleted.")) return; try { await shareCall("delete", { id: b.dataset.shx }); if (S.shareAct === b.dataset.shx) S.shareAct = null; reload("Login removed."); } catch (x) { alert(x.message); } });
    const f = d.querySelector("#shF");
    if (f) f.onsubmit = async (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(f)); if (S.shareEdit !== "new") b.id = S.shareEdit;
      const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
      try { await shareCall("user", b); const made = S.shareEdit === "new"; S.shareEdit = null;
        if (made) { const txt = `WorkerPool shared CRM\n${S.shares.link}\nUsername: ${b.username.trim().toLowerCase()}\nPassword: ${b.password}`; try { await navigator.clipboard.writeText(txt); } catch (x) {} }
        reload(made ? "Login created. Link, username and password copied, ready to send." : "Saved."); }
      catch (x) { btn.disabled = false; f.querySelector("#shErr").textContent = x.message; } };
  }
  function boardHtml() {
    const T = S.list.tasks || [], n = { over: 0, today: 0, week: 0 };
    T.forEach((t) => { const d = daysTo(t.due); if (d < 0) n.over++; else if (d === 0) n.today++; if (d >= 0 && d <= 7) n.week++; });
    const segs = [["due", `Overdue & today (${n.over + n.today})`], ["week", `Next 7 days (${n.week})`], ["all", `All open (${T.length})`]];
    const L = T.filter((t) => { const d = daysTo(t.due); return S.tf === "all" || (S.tf === "due" ? d <= 0 : d >= 0 && d <= 7); });
    return `<div class="wpa-card wide"><div class="row sp"><h3>Open tasks${T.length ? ` (${T.length})` : ""}${n.over ? ` · <span style="color:#b3412e">${n.over} overdue</span>` : ""}</h3>
        <div class="wpa-seg">${segs.map(([k, l]) => `<button type="button" data-tf="${k}" aria-pressed="${S.tf === k}">${l}</button>`).join("")}</div></div>
      ${L.length ? `<div class="wpa-tbl"><table><thead><tr><th style="width:34px">Done</th><th>Deadline</th><th>Task</th><th>Person</th><th>Service</th></tr></thead><tbody>
        ${L.map((t) => `<tr class="${daysTo(t.due) < 0 ? "over" : ""}"><td><input type="checkbox" class="chk" data-tdone="${t.id}" data-cid="${t.contact_id}" title="Mark done" aria-label="Mark done"></td>
          <td>${dueTag(t.due)}<br><span class="note">${dueDay(t.due)}</span></td>
          <td>${TASK_ICON[t.kind] || "⏰"} <b>${esc(t.kind)}</b>${t.title ? ` – ${esc(t.title)}` : ""}${t.note ? `<br><span class="note">${esc(t.note.length > 140 ? t.note.slice(0, 140) + "…" : t.note)}</span>` : ""}</td>
          <td><a href="#" data-pid="${t.contact_id}"><b>${esc(t.name || "(no name)")}</b></a><br><span class="note">${esc(t.phone || "")}</span></td><td>${esc(t.service || "–")}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="note">${T.length ? (S.tf === "due" ? "Nothing overdue or due today. 🎉" : "Nothing due in the next 7 days.") : "No open tasks. Add tasks from a person's file (file preparation, review, payment follow-up, refund…)."}</div>`}</div>`;
  }
  const dateOn = () => !!(S.dk && S.d1);
  // The contacts that fall in the chosen date(s), for "All contacts on a date".
  const hitsOf = (r) => contactsOf(r).filter((x) => inRange(localDay(x.at)));
  function rowsFiltered() {
    const q = S.q.trim().toLowerCase(), qd = digits(q);
    const L = S.list.rows.filter((r) => (S.st === "all" || r.status === S.st) && (!S.svc || r.service === S.svc) &&
      (WPFind(q, [r.name, r.email, r.service, r.rcic_name, r.rcic_firm, r.location, r.pinned, r.telegram, r.whatsapp, r.referred_by]) || (qd.length >= 3 && (digits(r.phone).includes(qd) || digits(r.whatsapp).includes(qd)))) &&
      (!dateOn() || (S.dk === "first" ? inRange(localDay(firstAt(r))) : S.dk === "latest" ? inRange(localDay(latestAt(r))) : hitsOf(r).length > 0)));
    if (!dateOn()) return L;
    const key = (r) => S.dk === "first" ? firstAt(r) : S.dk === "latest" ? latestAt(r) : (hitsOf(r).pop() || {}).at;
    return L.sort((a, b) => String(key(b) || "").localeCompare(String(key(a) || "")));
  }
  function tableHtml() {
    const L = rowsFiltered();
    const range = S.d2 && S.d2 !== S.d1 ? `${dueDay(S.d1 < S.d2 ? S.d1 : S.d2)} – ${dueDay(S.d1 < S.d2 ? S.d2 : S.d1)}` : S.d1 ? dueDay(S.d1) : "";
    const sum = dateOn() ? `<div class="note" style="margin-bottom:6px"><b>${L.length}</b> ${L.length === 1 ? "person" : "people"} · ${S.dk === "any" ? `contacted on ${range} (${L.reduce((n, r) => n + hitsOf(r).length, 0)} contacts)` : `${DK_LABEL[S.dk].toLowerCase()} on ${range}`}</div>`
      : S.dk && !S.d1 ? `<div class="note" style="margin-bottom:6px">Pick a date to filter by ${DK_LABEL[S.dk].toLowerCase()}.</div>` : "";
    if (!L.length) return sum + `<div class="wpa-empty">${S.list.rows.length ? "No one matches." : "No one yet. Punch the first query above."}</div>`;
    return sum + `<div class="wpa-tbl"><table><thead><tr><th>Person</th><th>Service</th><th>Status</th><th>RCIC</th><th>First contact</th><th>Latest contact</th><th>Contacts</th></tr></thead><tbody>
      ${L.slice(0, 500).map((r) => `<tr class="click" data-id="${r.id}" tabindex="0"><td><b>${esc(r.name || "(no name)")}</b><br><span class="note">${esc(reach(r))}${r.referred_by ? `<br>Referred by ${esc(r.referred_by)}` : ""}</span></td>
        <td>${esc(r.service || "–")}</td><td>${badge(r.status)}${r.intakes_sent ? `<br><span class="note">📋 ${r.intakes_sent} form${r.intakes_sent > 1 ? "s" : ""} sent</span>` : ""}${r.tasks_open ? `<br><span class="note">⏰ ${r.tasks_open} task${r.tasks_open > 1 ? "s" : ""} · </span>${dueTag(r.next_due)}` : ""}</td>
        <td>${esc([r.rcic_name, r.rcic_firm].filter(Boolean).join(" – ") || "–")}</td>
        <td>${day(firstAt(r))}</td>
        <td>${day(latestAt(r))}${r.last_channel ? `<br><span class="note">${esc(r.last_channel)}</span>` : ""}</td>
        <td>${r.touches || 0}${S.dk === "any" && dateOn() ? `<br>${hitsOf(r).map((x) => `<span class="note" style="white-space:nowrap">${ICON[x.type] || "•"} ${esc(x.type)} · ${range.includes("–") ? day(x.at) + " " : ""}${new Date(x.at).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" })}</span>`).join("<br>")}` : ""}</td></tr>`).join("")}
      </tbody></table></div>${L.length > 500 ? `<div class="note">Showing the first 500. Search to narrow it down.</div>` : ""}`;
  }
  let lookT = 0;
  function wireList() {
    const f = body.querySelector("#cqF"), hit = body.querySelector("#cqHit"), err = body.querySelector("#cqErr");
    const keep = () => { S.draft = Object.fromEntries(new FormData(f)); S.draft.links = readLinks(f); };
    wireLinks(f);
    const look = () => { clearTimeout(lookT); lookT = setTimeout(async () => {
      const phone = f.phone.value, email = f.email.value, wa = f.whatsapp.value.trim(), tg = f.telegram.value.trim();
      if (digits(phone).length < 7 && !/@.+\./.test(email) && wa.length < 3 && tg.replace(/^@/, "").length < 3) { hit.innerHTML = ""; return; }
      try { const j = await call(`lookup?phone=${encodeURIComponent(phone)}&email=${encodeURIComponent(email)}&whatsapp=${encodeURIComponent(wa)}&telegram=${encodeURIComponent(tg)}`); S.look = j.contact;
        hit.innerHTML = j.contact ? `<div class="hit">👤 <b>Already in the CRM: ${esc(j.contact.name || "(no name)")}</b> · ${esc(reach(j.contact))} · ${badge(j.contact.status)}${j.contact.service ? ` · ${esc(j.contact.service)}` : ""}${j.contact.rcic_name ? ` · RCIC ${esc(j.contact.rcic_name)}` : ""}
          <br><span class="note">${j.contact.contacts} earlier contact${j.contact.contacts === 1 ? "" : "s"}, last ${day(j.contact.last_at)}. Saving adds this query to their history.</span> <button class="btn g sm" type="button" id="cqOpen">Open their file</button></div>`
          : j.elsewhere ? `<div class="hit">This person is already in the main WorkerPool CRM. Ask the admin to add <b>${esc(SHARE ? SHARE.tag : "")}</b> to their internal notes so they show here.</div>` : `<div class="note">New person. Saving creates their file.</div>`;
        const o = hit.querySelector("#cqOpen"); if (o) o.onclick = () => openItem(j.contact.id);
        if (j.contact && !f.name.value.trim() && j.contact.name) f.name.placeholder = j.contact.name;
      } catch (e) {} }, 350); };
    f.addEventListener("input", (e) => { keep(); if (["phone", "email", "whatsapp", "telegram"].includes(e.target.name)) look(); });
    if (S.draft && (S.draft.phone || S.draft.email || S.draft.whatsapp || S.draft.telegram)) look();
    f.onsubmit = async (e) => {
      e.preventDefault(); err.textContent = "";
      const b = Object.fromEntries(new FormData(f)); b.at = toIso(b.at); b.links = readLinks(f);
      const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
      try { const j = await call("capture", b); S.draft = null; await refresh(); openItem(j.id, j.created ? "New person saved." : "Query added to their history."); }
      catch (x) { err.textContent = x.message; btn.disabled = false; }
    };
    const s = body.querySelector("#cS"); s.oninput = () => { S.q = s.value; body.querySelector("#cList").innerHTML = tableHtml(); wireRows(); };
    body.querySelector("#cSv").onchange = (e) => { S.svc = e.target.value; body.querySelector("#cList").innerHTML = tableHtml(); wireRows(); };
    // contact-date filter
    const redrawDF = () => { const keepFocus = document.activeElement && document.activeElement.id; draw(); const n = keepFocus && body.querySelector("#" + keepFocus); if (n) n.focus(); };
    body.querySelector("#cDk").onchange = (e) => { S.dk = e.target.value; if (S.dk && !S.d1) S.d1 = today(); redrawDF(); };
    body.querySelector("#cD1").onchange = (e) => { S.d1 = e.target.value; if (S.d1 && !S.dk) S.dk = "any"; redrawDF(); };
    body.querySelector("#cD2").onchange = (e) => { S.d2 = e.target.value; if (S.d2 && !S.d1) S.d1 = S.d2; if (S.d2 && !S.dk) S.dk = "any"; redrawDF(); };
    body.querySelectorAll("[data-dq]").forEach((b) => b.onclick = () => { const n = +b.dataset.dq; if (n === -7) { S.d1 = plusDays(-6); S.d2 = today(); } else { S.d1 = plusDays(n); S.d2 = ""; } if (!S.dk) S.dk = "any"; redrawDF(); });
    const dx = body.querySelector("#cDx"); if (dx) dx.onclick = () => { S.dk = ""; S.d1 = ""; S.d2 = ""; redrawDF(); };
    body.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => { S.st = b.dataset.st; draw(); });
    body.querySelectorAll("[data-tf]").forEach((b) => b.onclick = () => { S.tf = b.dataset.tf; draw(); });
    body.querySelectorAll("[data-pid]").forEach((a) => a.onclick = (e) => { e.preventDefault(); openItem(a.dataset.pid); });
    body.querySelectorAll("[data-tdone]").forEach((cb) => cb.onchange = async () => { cb.disabled = true;
      try { await call("task-done", { id: cb.dataset.cid, tid: cb.dataset.tdone, done: true }); const tr = cb.closest("tr"); tr.style.transition = "opacity .4s"; tr.style.opacity = ".3"; await refresh(); setTimeout(draw, 350); }
      catch (x) { cb.disabled = false; cb.checked = false; alert(x.message); } });
    wireRows();
  }
  function wireRows() { body.querySelectorAll("tr[data-id]").forEach((tr) => { tr.onclick = () => openItem(tr.dataset.id); tr.onkeydown = (e) => { if (e.key === "Enter") openItem(tr.dataset.id); }; }); }

  /* ---------- one person ---------- */
  async function openItem(id, flash) {
    if (S.open !== id) { S.taskEdit = null; S.showDone = false; S.evEdit = null; S.log = false; }
    S.open = id; S.busy = true;
    if (!S.list) await refresh();
    try { S.item = await call("item?id=" + encodeURIComponent(id)); } catch (e) { S.busy = false; S.open = null; body.innerHTML = `<div class="wpa-empty">Couldn't open it: ${esc(e.message)}</div>`; return; }
    S.busy = false; S.flash = flash || ""; drawItem(); window.scrollTo(0, 0);
  }
  function timeline() {
    const it = S.item, ev = it.events.map((e) => ({ ...e }));
    for (const f of it.forms) {   // intake form milestones, read live from the intake forms
      ev.push({ type: "form", at: f.created, detail: `Started the ${f.form} form${f.name ? ` (applicant: ${f.name})` : ""}.`, ro: 1 });
      if (f.submitted) ev.push({ type: "form", at: f.submitted, detail: `Submitted the ${f.form} form${f.partial ? " (partial)" : ""}.`, ro: 1 });
      if (f.resubmitted) ev.push({ type: "form", at: f.resubmitted, detail: `Resubmitted the ${f.form} form.`, ro: 1 });
    }
    for (const t of it.temps || []) {
      if (t.submitted) ev.push({ type: "form", at: t.submitted, detail: `Submitted the temporary form: ${t.title}.`, ro: 1 });
      if (t.resubmitted) ev.push({ type: "form", at: t.resubmitted, detail: `Resubmitted the temporary form: ${t.title}.`, ro: 1 });
    }
    return ev.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  // An update can say who it was discussed with and how it ended (both optional)
  const OUTCOME = ["Discussed", "Suggested", "Finalized"];
  // Documents are kept as links (Google Drive, OneDrive…), never uploaded here, so the CRM stays light
  const linkName = (l) => { if (l.name) return l.name; let u; try { u = new URL(l.url); } catch (e) { return "Document"; }
    return u.hostname === "docs.google.com" ? (/^\/spreadsheets/.test(u.pathname) ? "Google Sheet" : /^\/document/.test(u.pathname) ? "Google Doc" : "Google Drive document") : u.hostname === "drive.google.com" ? (/\/folders\//.test(u.pathname) ? "Google Drive folder" : "Google Drive document") : u.hostname.replace(/^www\./, ""); };
  const linkRow = (l) => `<div class="lk"><input class="in" data-lu inputmode="url" autocapitalize="off" autocomplete="off" placeholder="Paste the Google Drive link" aria-label="Document link" value="${esc(l ? l.url : "")}"><input class="in" data-ln maxlength="120" autocomplete="off" placeholder="Document name (optional)" aria-label="Document name" value="${esc(l ? l.name : "")}"></div>`;
  const linkFields = (links) => `<div class="full lks"><span class="lb">📎 Document links (optional)</span>${(links && links.length ? links : [null]).map(linkRow).join("")}<button class="btn g sm" type="button" data-ladd style="align-self:flex-start">+ Another document</button></div>`;
  const readLinks = (f) => [...f.querySelectorAll(".lk")].map((r) => { let url = r.querySelector("[data-lu]").value.trim(); if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url; return { url, name: r.querySelector("[data-ln]").value.trim() }; }).filter((l) => l.url);
  const wireLinks = (f) => { const b = f.querySelector("[data-ladd]"); if (b) b.onclick = () => { b.insertAdjacentHTML("beforebegin", linkRow()); b.previousElementSibling.querySelector("input").focus(); }; };
  // Entries typed by a person can be corrected; status, task and form entries are written by the system
  const TYPED = ["query", "call", "email", "whatsapp", "telegram", "meeting", "update", "note"], EDITABLE = [...TYPED, "retained", "rcic"];
  const localOf = (t) => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  function editRow(e) {
    const m = e.meta || {}, full = TYPED.includes(e.type), ch = e.channel && !S.list.channels.includes(e.channel) ? `<option selected>${esc(e.channel)}</option>` : "";
    return `<div class="ev edit" data-ev="${e.id}"><form class="box g" id="eF" style="grid-column:1/-1">
      ${full ? `<label>Type<select class="in" name="type">${TYPED.map((t) => `<option value="${t}"${t === e.type ? " selected" : ""}>${esc(TYPE_LABEL[t])}</option>`).join("")}</select></label>
      <label data-chan>Channel<select class="in" name="channel"><option value="">–</option>${ch}${chanOpts(e.channel)}</select></label>
      <label>Date & time<input class="in" name="at" type="datetime-local" value="${localOf(e.at)}" required></label><span></span>${updFields(m)}` : ""}
      <label class="full">Text<textarea class="in" name="detail" rows="6" spellcheck="true" required>${esc(e.detail || "")}</textarea></label>
      ${linkFields(m.links)}
      <div class="full row"><button class="btn" type="submit">Save changes</button><button class="btn g" type="button" data-ecancel>Cancel</button><span class="err" id="eErr"></span></div></form></div>`;
  }
  const updFields = (m = {}) => { const c = S.item.contact, seen = [...S.item.events.map((e) => e.meta && e.meta.with), c.name, c.rcic_name].filter(Boolean);
    return `<datalist id="crmWith">${[...new Set(seen)].map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
      <label data-upd>With whom? (optional)<input class="in" name="with" list="crmWith" maxlength="120" autocomplete="off" placeholder="Name of the person" value="${esc(m.with || "")}"></label>
      <label data-upd>Outcome (optional)<select class="in" name="outcome"><option value="">–</option>${OUTCOME.map((o) => `<option${o === m.outcome ? " selected" : ""}>${o}</option>`).join("")}</select></label>`; };
  function actBox() {
    const a = S.act, c = S.item.contact;
    if (!a) return "";
    const at = `<label>Date & time<input class="in" name="at" type="datetime-local" value="${localNow()}"></label>`;
    if (a === "discuss") return `<form class="box g" id="aF"><label>What is this?<select class="in" name="type"><option value="call">Call</option><option value="note">Discussion note</option><option value="meeting">Meeting</option><option value="update">Update</option></select></label>
      <label data-chan>Channel<select class="in" name="channel">${chanOpts("Phone call")}</select></label>${at}<span></span>${updFields()}
      <label class="full">What was said?<textarea class="in" name="detail" rows="4" placeholder="Who called, what you decided, and the next step."></textarea></label>
      ${linkFields()}
      <div class="full row"><button class="btn" type="submit">Save to timeline</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="err" id="aErr"></span></div></form>`;
    if (a === "upd") return `<form class="box g" id="aF"><input type="hidden" name="type" value="update"><label class="full">Update<textarea class="in" name="detail" rows="3" required placeholder="What is new on this file, or what was decided."></textarea></label>
      ${linkFields()}
      ${updFields()}${at}<div class="full row"><button class="btn" type="submit">Save update</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="err" id="aErr"></span></div></form>`;
    if (a === "log") return `<form class="box g" id="aF"><label>Type<select class="in" name="type"><option value="call">Call</option><option value="query">Query</option><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="telegram">Telegram</option><option value="meeting">Meeting</option><option value="update">Update</option></select></label>
      <label data-chan>Channel<select class="in" name="channel">${chanOpts("Phone call")}</select></label>${at}<span></span>${updFields()}
      <label class="full">What was it about?<textarea class="in" name="detail" rows="3"></textarea></label>${linkFields()}<div class="full row"><button class="btn" type="submit">Save</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="err" id="aErr"></span></div></form>`;
    if (a === "note") return `<form class="box g" id="aF"><input type="hidden" name="type" value="note"><label class="full">Internal WorkerPool note (only the team sees this)<textarea class="in" name="detail" rows="3" placeholder="e.g. Prefers calls after 6 pm. Sister also interested in a super visa."></textarea></label>
      ${linkFields()}
      ${at}<div class="full row"><button class="btn" type="submit">Save note</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="err" id="aErr"></span></div></form>`;
    if (a === "retain") return `<form class="box g" id="aF"><label>Service type<input class="in" name="service" list="crmSvc" value="${esc(c.service || "")}" required></label>
      <label>Fee (optional)<input class="in" name="fee" placeholder="e.g. $1,200 + GST" value="${esc(c.fee || "")}"></label>${at}<span></span>
      <label class="full">Notes (optional)<textarea class="in" name="detail" rows="2" placeholder="e.g. Retainer signed, first instalment received."></textarea></label><div class="full row"><button class="btn" type="submit">Mark retained</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="err" id="aErr"></span></div></form>`;
    if (a === "rcic") return `<form class="box g" id="aF"><datalist id="crmRc">${S.list.rcics.map((r) => `<option value="${esc(r.name || r.firm)}" label="${esc([r.firm, r.licence].filter(Boolean).join(" · "))}">`).join("")}</datalist>
      <label>RCIC name<input class="in" name="name" list="crmRc" value="${esc(c.rcic_name || "")}" placeholder="e.g. Gurdeep Singh Sidhu"></label>
      <label>Firm<input class="in" name="firm" value="${esc(c.rcic_firm || "")}" placeholder="e.g. Flying Falcon Immigration"></label>
      <label>Licence # (optional)<input class="in" name="licence" value="${esc(c.rcic_licence || "")}" placeholder="R123456"></label>${at}
      <label class="full">Notes (optional)<textarea class="in" name="detail" rows="2" placeholder="e.g. Use-of-representative form signed."></textarea></label><div class="full row"><button class="btn" type="submit">Save RCIC retention</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="err" id="aErr"></span></div></form>`;
    if (a === "intake") {
      const cats = C ? C.CATALOG : [];
      setTimeout(fillRcic, 0);
      return `<form class="box g" id="aF">${kindSeg(a)}<label class="full">Intake form<select class="in" name="form" required><option value="">Choose a form…</option>${cats.map((cat) => cat.groups.filter((g) => g.forms.some((f) => C.FORMS[f.key])).map((g) => `<optgroup label="${esc(cat.label.replace(" applications", ""))} · ${esc(g.label)}">${g.forms.filter((f) => C.FORMS[f.key]).map((f) => `<option value="${f.key}">${esc(f.name)}</option>`).join("")}</optgroup>`).join("")).join("")}</select></label>
        <label class="w2">Their email<input class="in" name="email" type="email" value="${esc(c.email || "")}" placeholder="name@email.com"></label>
        <label class="w2">Emails to the client come from (RCIC)<select class="in" name="rcic" id="aRcic"><option value="">No RCIC: send as WorkerPool</option></select></label>
        <label class="w2" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="send" checked> Email them the link</label>
        <div class="full row"><button class="btn" type="submit">Create link & send</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="err" id="aErr"></span></div></form>`;
    }
    if (a === "temp") { setTimeout(fillRcic, 0); return tempBox(c); }
    if (a === "edit") return `<form class="box g" id="aF"><label>Name<input class="in" name="name" value="${esc(c.name || "")}"></label><label>Phone<input class="in" name="phone" type="tel" value="${esc(c.phone || "")}"></label>
      <label>WhatsApp<input class="in" name="whatsapp" value="${esc(c.whatsapp || "")}" placeholder="Number or username"></label><label>Telegram<input class="in" name="telegram" value="${esc(c.telegram || "")}" placeholder="@username"></label>
      <label>Email<input class="in" name="email" type="email" value="${esc(c.email || "")}"></label><label>Location<input class="in" name="location" value="${esc(c.location || "")}"></label>
      <label>Referred by<input class="in" name="referred_by" list="crmRef" value="${esc(c.referred_by || "")}"></label>
      <label>Status<select class="in" name="status">${Object.entries(S.list.statuses).map(([k, l]) => `<option value="${k}"${c.status === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label>Service type<input class="in" name="service" list="crmSvc" value="${esc(c.service || "")}"></label>
      <div class="full row"><button class="btn" type="submit">Save</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="err" id="aErr"></span></div></form>`;
    return "";
  }
  // Send intake form: the whole form, or a temporary form with only the parts ticked here (no sign-up for the client)
  const kindSeg = (a) => `<div class="full seg" role="group" aria-label="Which form">${[["intake", "Full intake form"], ["temp", "Temporary form (only some parts)"]].map(([k, l]) => `<button class="btn g sm" type="button" ${a === k ? "" : `data-a="${k}" `}aria-pressed="${a === k}">${l}</button>`).join("")}</div>`;
  function tempBox(c) {
    if (!QF) return `<div class="box" id="aFx">${kindSeg("temp")}<span class="err">The list of parts didn't load. Refresh the page.</span></div>`;
    const grp = (g) => { const l = QF.list.filter((b) => b.group === g); return l.length ? `<details class="tpg"><summary>${esc(g)} <span data-tn></span></summary><div>${l.map((b) =>
      (b.secs.length ? `<label class="t"><input type="checkbox" class="chk" data-tb="${b.id}"><span>${esc(b.label)}${b.h ? `<small>${esc(b.h)}</small>` : ""}</span></label>` : "") +
      b.docList.map((d) => `<label class="${b.secs.length ? "d" : "t"}"><input type="checkbox" class="chk" data-td="${d.k}"${b.secs.length ? ` data-of="${b.id}"` : ""}><span>📎 ${esc(d.l)}</span></label>`).join("")).join("")}</div></details>` : ""; };
    return `<form class="box g" id="aF">${kindSeg("temp")}
      <div class="full note">Tick only what you need. They fill it without signing up.</div>
      <div class="full row" style="gap:6px"><span class="note">Quick picks:</span>${QF.QUICK_PRESETS.map((p, i) => `<button class="btn g sm" type="button" data-tp="${i}">+ ${esc(p[0])}</button>`).join("")}<button class="btn g sm" type="button" data-tclr>Clear</button></div>
      <div class="full" id="tpL" style="display:flex;flex-direction:column;gap:8px">${QF.QUICK_GROUPS.map(grp).join("")}</div>
      <label class="full">Your own questions, one per line (optional)<textarea class="in" name="qs" rows="2" placeholder="e.g. When do you plan to travel?"></textarea></label>
      <label class="full">Other documents, one per line (optional)<textarea class="in" name="ds" rows="2" placeholder="e.g. Job offer letter"></textarea></label>
      <label class="full">Message to the client (optional)<input class="in" name="message" maxlength="2000" placeholder="e.g. Please send these by Friday"></label>
      <label class="w2">Their email<input class="in" name="email" type="email" value="${esc(c.email || "")}" placeholder="name@email.com"></label>
      <label class="w2">Emails to the client come from (RCIC)<select class="in" name="rcic" id="aRcic"><option value="">No RCIC: send as WorkerPool</option></select></label>
      <label>Link works for<select class="in" name="days">${[3, 7, 14, 30, 60, 90].map((d) => `<option value="${d}"${d === 14 ? " selected" : ""}>${d} days</option>`).join("")}</select></label>
      <label class="w2" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="send" checked> Email them the link</label>
      <div class="full row"><button class="btn" type="submit">Create link & send</button><button class="btn g" type="button" data-cancel>Cancel</button><span class="note" id="tpN" aria-live="polite">Nothing ticked yet</span><span class="err" id="aErr" role="alert"></span></div></form>`;
  }
  const lines = (t) => String(t || "").split("\n").map((x) => x.trim()).filter(Boolean);
  const tempPick = (f) => ({ blocks: [...f.querySelectorAll("[data-tb]:checked")].map((x) => x.dataset.tb), docs: [...new Set([...f.querySelectorAll("[data-td]:checked")].map((x) => x.dataset.td))], questions: lines(f.qs.value).map((l) => ({ l, t: "ta" })), customDocs: lines(f.ds.value).map((l) => ({ l })) });
  function wireTemp(f) {
    const box = f.querySelector("#tpL"), upd = () => { f.querySelector("#aErr").textContent = "";
      box.querySelectorAll("details").forEach((d) => { const n = d.querySelectorAll("input:checked").length; d.querySelector("[data-tn]").textContent = n ? `· ${n} ticked` : ""; });
      const p = tempPick(f), n = p.blocks.length + p.questions.length, m = p.docs.length + p.customDocs.length;
      f.querySelector("#tpN").textContent = n + m ? [n ? `${n} section${n === 1 ? "" : "s"} or question${n === 1 ? "" : "s"}` : "", m ? `${m} document${m === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ") : "Nothing ticked yet"; };
    box.onchange = (e) => {   // ticking a section also asks for its documents; each can be unticked on its own
      const x = e.target; if (x.dataset.tb && (x.checked ? !box.querySelector(`[data-of="${x.dataset.tb}"]:checked`) : true)) box.querySelectorAll(`[data-of="${x.dataset.tb}"]`).forEach((d) => { d.checked = x.checked; });
      upd(); };
    f.qs.oninput = f.ds.oninput = upd;
    f.querySelectorAll("[data-tp]").forEach((b) => b.onclick = () => { const p = QF.QUICK_PRESETS[+b.dataset.tp]; p[1].forEach((k) => { const x = box.querySelector(`[data-tb="${k}"]`); if (x) x.checked = true; }); p[2].forEach((k) => { const x = box.querySelector(`[data-td="${k}"]`); if (x) x.checked = true; }); upd(); });
    f.querySelector("[data-tclr]").onclick = () => { box.querySelectorAll("input").forEach((x) => { x.checked = false; }); f.qs.value = f.ds.value = ""; upd(); };
  }
  function taskForm(t) {
    const kinds = S.item.task_kinds || [];
    return `<form class="box g" id="tF"><label>Task<select class="in" name="kind">${kinds.map((k) => `<option${(t ? t.kind : "Follow up") === k ? " selected" : ""}>${esc(k)}</option>`).join("")}</select></label>
      <label class="w2">Details (optional)<input class="in" name="title" maxlength="300" value="${esc(t ? t.title || "" : "")}" placeholder="e.g. Second instalment $600, or Review IMM 5710 with client"></label>
      <label>Deadline<input class="in" name="due" type="date" required value="${esc(t ? t.due : plusDays(3))}"></label>
      <div class="full row" style="gap:6px"><span class="note">Quick:</span>${[["Today", 0], ["Tomorrow", 1], ["In 3 days", 3], ["In a week", 7], ["In 2 weeks", 14], ["In a month", 30]].map(([l, d]) => `<button type="button" class="btn g sm" data-qd="${plusDays(d)}">${l}</button>`).join("")}</div>
      <label class="full">Notes (optional)<textarea class="in" name="note" rows="2" placeholder="Anything to remember for this task">${esc(t ? t.note || "" : "")}</textarea></label>
      <div class="full row"><button class="btn" type="submit">${t ? "Save task" : "Add task"}</button><button class="btn g" type="button" data-tcancel>Cancel</button><span class="err" id="tErr"></span></div></form>`;
  }
  function tasksHtml() {
    const T = S.item.tasks || [], open = T.filter((t) => t.status === "open"), done = T.filter((t) => t.status !== "open");
    const row = (t) => S.taskEdit === t.id ? taskForm(t) : `<div class="tk ${t.status === "open" ? "" : "done"}"><input type="checkbox" data-tk="${t.id}"${t.status === "open" ? "" : " checked"} title="${t.status === "open" ? "Mark done" : "Reopen"}" aria-label="${t.status === "open" ? "Mark done" : "Reopen"}">
      <div><div>${TASK_ICON[t.kind] || "⏰"} <b>${esc(t.kind)}</b>${t.title ? ` – ${esc(t.title)}` : ""}</div>
        <div class="row" style="gap:6px;margin-top:3px">${t.status === "open" ? dueTag(t.due) : `<span class="due">Done ${day(t.done_at)}</span>`}<span class="note">Deadline ${dueDay(t.due)} · added ${day(t.created)}</span></div>${t.note ? `<div class="n">${esc(t.note)}</div>` : ""}</div>
      <div class="row" style="gap:4px">${t.status === "open" ? `<button class="btn g sm" type="button" data-tedit="${t.id}">Edit</button>` : ""}<button class="x" type="button" data-tdel="${t.id}" title="Delete task">✕</button></div></div>`;
    return `<div class="wpa-card wide"><div class="row sp"><h3>Tasks${open.length ? ` (${open.length} open)` : ""}</h3>${S.taskEdit === "new" ? "" : `<button class="btn sm" type="button" id="tNew">+ Add task</button>`}</div>
      ${S.taskEdit === "new" ? taskForm(null) : ""}
      ${open.length ? `<div>${open.map(row).join("")}</div>` : S.taskEdit === "new" ? "" : `<div class="note">No open tasks for ${esc(S.item.contact.name || "this person")}.</div>`}
      ${done.length ? `<button class="btn g sm" type="button" id="tShowDone" style="align-self:flex-start">${S.showDone ? "Hide" : "Show"} ${done.length} done</button>${S.showDone ? `<div>${done.map(row).join("")}</div>` : ""}` : ""}</div>`;
  }
  const WITH = { Discussed: "Discussed with", Suggested: "Suggested in discussion with", Finalized: "Finalized with" };
  const whoText = (e) => { const m = e.type === "update" && e.meta || {}; return m.with ? `${WITH[m.outcome] || WITH.Discussed} ${m.with}` : m.outcome || ""; };
  function eventRow(e) {
    if (e.id && e.id === S.evEdit) return editRow(e);
    const links = (e.meta && e.meta.links) || [];
    return `<div class="ev ${e.type}"${e.id ? ` data-ev="${e.id}"` : ""}><div class="ic">${ICON[e.type] || "•"}</div>
      <div><div class="t"><b>${esc(TYPE_LABEL[e.type] || e.type)}</b>${e.channel ? ` · ${esc(e.channel)}` : ""} · ${when(e.at)}${e.meta && e.meta.by ? ` · by ${esc(e.meta.by)}` : ""}${e.meta && e.meta.edited ? ` · <span title="${esc(when(e.meta.edited))}">edited</span>` : ""}</div>${whoText(e) ? `<div class="who"><b>${esc(whoText(e))}</b></div>` : ""}${e.detail ? `<div class="d">${esc(e.detail)}</div>` : ""}${links.length ? `<div class="dl">${links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">📎 ${esc(linkName(l))}</a>`).join("")}</div>` : ""}
      ${e.meta && e.meta.link && e.type === "intake" ? `<div class="row" style="margin-top:4px"><button class="btn g sm" type="button" data-cp="${esc(e.meta.link)}">Copy form link</button></div>` : ""}</div>
      ${e.ro || !e.id ? "<span></span>" : `<div class="ea">${EDITABLE.includes(e.type) ? `<button class="x" type="button" data-eedit="${e.id}" title="Edit this entry" aria-label="Edit this entry">✏️</button>` : ""}<button class="x" type="button" data-del="${e.id}" title="Delete this entry" aria-label="Delete this entry">✕</button></div>`}</div>`;
  }
  function timelineHtml(T) {
    if (!T.length) return `<div class="note">Nothing yet.</div>`;
    let last = "", html = "";
    for (const e of T) { const d = day(e.at); if (d !== last) { html += `<div class="dayh">${esc(d)}</div>`; last = d; } html += eventRow(e); }
    return html;
  }
  function chatCard() {
    const chat = S.item.chat;
    return `<div class="wpa-card wide" id="crmChat"><div class="row sp"><h3>Consultation chat &amp; call</h3>
      <div class="row"><button class="btn sm" type="button" id="crmMake">${chat ? "Copy chat & call link" : "Create / copy chat & call link"}</button>
        <button class="btn sm" type="button" id="crmCall" ${chat && chat.state === "active" ? "" : "disabled"}>Call</button>
        ${chat && window.WPClientChat ? `<button class="btn g sm" type="button" id="crmOpenChats">Open in Chats</button>` : ""}</div></div>
      <div class="linkbox" id="crmLinkBox">${chat ? `<input readonly value="${esc(chat.link)}" aria-label="Consultation link">` : `<span class="note">One link for this person: they can message you and call from the browser. It is filed on this contact.</span>`}</div>
      <div class="chatbox" id="crmMsgs"><div class="m s">${chat ? "Loading the thread…" : "No live thread yet."}</div></div>
      <form class="row" id="crmReply" ${chat ? "" : "hidden"}><input class="in" id="crmText" maxlength="4000" placeholder="Reply in the chat" style="flex:1"><button class="btn sm" type="submit">Send</button></form>
      <div class="err" id="crmChatErr"></div></div>`;
  }
  function drawItem() {
    stopChat();
    const { contact: c, invites, forms, temps = [] } = S.item, wn = waNum(c), tg = tgUser(c);
    if (window.WPRecent) window.WPRecent.client("crm", c.id, c.name || "(no name)", c.service || "CRM contact");
    const T = timeline();
    body.innerHTML = `<div class="crm">${datalists()}
      <div class="row sp"><button class="btn g sm" type="button" id="cBack">← All people</button>${S.flash ? `<span class="note" style="color:var(--accent);font-weight:600">✓ ${esc(S.flash)}</span>` : ""}</div>
      <div class="wpa-card wide">
        <div class="row sp" style="align-items:flex-start"><div><h3 style="font-size:1.35rem">${esc(c.name || "(no name)")}</h3>
            <div style="font-size:.9rem;margin-top:4px">${[
              c.phone ? `📞 <a href="tel:${esc(c.phone.replace(/[^\d+]/g, ""))}">${esc(c.phone)}</a>` : "",
              wn ? `💬 <a href="https://wa.me/${esc(encodeURIComponent(wn))}" target="_blank" rel="noopener" title="Open a WhatsApp chat${/[a-z]/i.test(wn) ? " with this username (if they set a username key, WhatsApp asks for it)" : ""}">WhatsApp${c.whatsapp && c.whatsapp !== c.phone ? " " + esc(c.whatsapp) : ""}</a>` : c.whatsapp ? `💬 WhatsApp ${esc(c.whatsapp)}` : "",
              tg ? `✈️ <a href="https://t.me/${esc(tg)}" target="_blank" rel="noopener">Telegram @${esc(tg)}</a>` : "",
              c.email ? `✉️ <a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : "", c.location ? esc(c.location) : ""].filter(Boolean).join(" · ") || "No contact details yet"}</div>
            <div class="note" style="margin-top:4px">In the CRM since ${day(c.created)}${c.source ? ` (${esc(c.source)})` : ""}${c.referred_by ? ` · referred by <b>${esc(c.referred_by)}</b>` : ""}</div></div>
          <div class="row">${badge(c.status)}<button class="btn g sm" type="button" data-a="edit">Edit details</button></div></div>
        <div class="facts">
          <div class="fact"><small>Service type</small>${esc(c.service || "–")}</div>
          <div class="fact"><small>Retained WorkerPool</small>${c.retained_at ? `✅ ${day(c.retained_at)}${c.fee ? ` · ${esc(c.fee)}` : ""}` : "Not yet"}</div>
          <div class="fact"><small>RCIC retained</small>${c.rcic_name || c.rcic_firm ? `${esc([c.rcic_name, c.rcic_firm].filter(Boolean).join(" – "))}${c.rcic_licence ? ` · ${esc(c.rcic_licence)}` : ""}<br><span class="note">${day(c.rcic_at)}</span>` : "Not yet"}</div>
          <div class="fact"><small>Last contact</small>${day(c.last_at)}</div></div>
        <div class="row"><button class="btn" type="button" data-a="discuss">Document call / discussion</button><button class="btn g" type="button" data-a="log">+ Log a call / query / email</button><button class="btn g" type="button" data-a="upd">📌 Add update</button><button class="btn g" type="button" data-a="note">📝 Internal note</button>
          <button class="btn g" type="button" data-a="retain">${c.retained_at ? "✅ Update retention" : "✅ Mark retained"}</button><button class="btn g" type="button" data-a="rcic">🧑‍⚖️ RCIC retained</button><button class="btn g" type="button" data-a="intake">📋 Send intake / temporary form</button><button class="btn g" type="button" id="cTask">⏰ Add task</button></div>
        <div id="cAct">${actBox()}</div></div>
      ${tasksHtml()}
      <div class="wpa-card wide"><div class="row sp"><h3>Pinned internal notes</h3><span class="note">${SHARE ? `Keep <b>${esc(SHARE.tag)}</b> here or in an internal note, or this person leaves your view` : "Only the WorkerPool team sees these"}</span></div>
        <textarea class="in" id="cPin" rows="3" placeholder="Key facts to see first every time: family members, deadlines, what was promised…" style="font:inherit;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${esc(c.pinned || "")}</textarea>
        <div class="row"><button class="btn g sm" type="button" id="cPinS">Save pinned notes</button><span class="note" id="cPinM"></span></div></div>
      ${invites.length || forms.length ? `<div class="wpa-card wide"><h3>Intake forms</h3>
        ${forms.length ? `<div class="wpa-tbl"><table><thead><tr><th>Form</th><th>Applicant</th><th>Progress</th><th>Status</th><th></th></tr></thead><tbody>${forms.map((f) => `<tr><td>${esc(f.form)}</td><td>${esc(f.name || "–")}</td>
          <td><span class="meter"><i style="width:${f.progress || 0}%"></i></span>${f.progress || 0}%${f.partial && f.status === "submitted" ? " · partial" : ""}</td><td>${f.status === "submitted" ? `Submitted ${day(f.resubmitted || f.submitted)}` : f.status === "editing" ? "Client editing" : `Filling · ${day(f.updated)}`}</td>
          <td>${SHARE ? "" : `<button class="btn g sm" type="button" data-form="${f.id}">Open</button>`}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${invites.filter((v) => !forms.some((f) => f.invite_code === v.code)).map((v) => `<div class="row sp" style="font-size:.88rem;border-top:1px solid var(--line);padding-top:8px"><span>📋 <b>${esc(C && C.FORMS[v.form_key] ? C.FORMS[v.form_key].name : v.form_key)}</b> · link sent ${day(v.created)} · ${v.opens ? `opened ${v.opens}×, last ${day(v.last_open)}` : "not opened yet"}${v.archived ? " · turned off" : ""}</span>
          <span class="row"><button class="btn g sm" type="button" data-cp="${esc(S.item.link + "/intake/?i=" + v.code)}">Copy link</button>${wn ? `<a class="btn g sm" target="_blank" rel="noopener" href="https://wa.me/${esc(encodeURIComponent(wn))}?text=${encodeURIComponent(`Please fill your form here: ${S.item.link}/intake/?i=${v.code}`)}">WhatsApp</a>` : ""}</span></div>`).join("")}</div>` : ""}
      ${temps.length ? `<div class="wpa-card wide"><h3>Temporary forms</h3>${temps.map((t) => `<div class="row sp" style="font-size:.88rem;border-top:1px solid var(--line);padding-top:8px"><span style="min-width:0;overflow-wrap:anywhere">📋 <b>${esc(t.title)}</b> · sent ${day(t.created)}<br><span class="note"><span class="meter"><i style="width:${t.progress || 0}%"></i></span>${t.progress || 0}% · ${t.state === "submitted" ? `submitted ${day(t.resubmitted || t.submitted)}${t.missing_n ? `, ${t.missing_n} missing` : ""}` : t.state === "expired" ? "link expired" : t.state === "closed" ? "turned off" : t.opens ? `filling, last opened ${day(t.last_open)}` : "not opened yet"}</span></span>
          <span class="row">${SHARE ? "" : `<button class="btn g sm" type="button" data-temp="${t.id}">Open</button>`}${t.link && (t.state === "open" || t.state === "submitted") ? `<button class="btn g sm" type="button" data-cp="${esc(t.link)}">Copy link</button>${wn && t.state === "open" ? `<a class="btn g sm" target="_blank" rel="noopener" href="https://wa.me/${esc(encodeURIComponent(wn))}?text=${encodeURIComponent(`Please fill in this short form and upload the documents (no sign-up needed): ${t.link}`)}">WhatsApp</a>` : ""}` : ""}</span></div>`).join("")}</div>` : ""}
      ${chatCard()}
      <div class="wpa-card wide"><div class="row sp"><h3>History (${T.length})</h3>${!SHARE && window.WPCrmPdf && T.length ? `<button class="btn g sm" type="button" id="hLog">📄 Share log (PDF)</button>` : ""}</div>${S.log && !SHARE && window.WPCrmPdf ? logBox(T) : ""}<div class="tl">${timelineHtml(T)}</div></div>
      ${SHARE ? "" : `<div class="wpa-card wide"><div class="row sp"><span class="note">Delete this person and their whole history (intake and temporary forms stay in their own tabs).</span><button class="btn red sm" type="button" id="cDel">Delete person</button></div></div>`}</div>`;
    wireItem();
  }
  const wireType = (f) => { const ty = f.querySelector("select[name=type]"); if (!ty) return;
    (ty.onchange = () => { const u = ty.value === "update"; f.querySelectorAll("[data-upd]").forEach((l) => { l.hidden = !u; }); f.querySelectorAll("[data-chan]").forEach((l) => { l.hidden = u || ty.value === "note"; }); })(); };
  const toEv = (id) => { const el = body.querySelector(`[data-ev="${id}"]`); if (el) el.scrollIntoView({ block: "center" }); };
  function wireHistory(c) {
    const $ = (s) => body.querySelector(s);
    body.querySelectorAll("[data-eedit]").forEach((b) => b.onclick = () => { S.evEdit = b.dataset.eedit; drawItem(); toEv(S.evEdit); const t = $("#eF textarea"); if (t) t.focus({ preventScroll: true }); });
    const f = $("#eF");
    if (f) {
      const id = S.evEdit, e0 = S.item.events.find((x) => x.id === id);
      wireType(f); wireLinks(f);
      f.querySelector("[data-ecancel]").onclick = () => { S.evEdit = null; drawItem(); toEv(id); };
      f.onsubmit = async (e) => {
        e.preventDefault(); const b = Object.fromEntries(new FormData(f)); b.id = c.id; b.eid = id; b.links = readLinks(f);
        if (b.at && b.at !== localOf(e0.at)) b.at = toIso(b.at); else delete b.at;   // untouched: keep the exact time
        const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
        try { await call("event-edit", b); S.evEdit = null; await refresh(); await openItem(c.id, "Entry updated."); toEv(id); } catch (x) { btn.disabled = false; $("#eErr").textContent = x.message; }
      };
    }
    const lb = $("#hLog"); if (lb) lb.onclick = () => { S.log = !S.log; drawItem(); const el = $("#lgF"); if (el) el.scrollIntoView({ block: "start", behavior: "smooth" }); };
    const L = $("#lgF"); if (!L) return;
    const boxes = [...L.querySelectorAll("[data-lg]")], cnt = $("#lgN"), err = $("#lgErr"), T = timeline(); let made = null;
    const upd = () => { made = null; cnt.textContent = `${boxes.filter((x) => x.checked).length} of ${boxes.length} selected`; };
    L.oninput = upd; upd();
    L.querySelectorAll("[data-lall]").forEach((b) => b.onclick = () => { boxes.forEach((x) => { x.checked = b.dataset.lall === "1"; }); upd(); });
    $("#lgX").onclick = () => { S.log = false; drawItem(); };
    const build = async () => {
      if (made) return made;
      const items = boxes.filter((x) => x.checked).map((x) => T[+x.dataset.lg]); if (!items.length) throw new Error("Tick at least one entry.");
      const rc = L.head.value === "rcic", mail = L.contact.checked;
      const blob = await window.WPCrmPdf({ client: c.name || "Client", service: c.service, contact: mail ? [c.phone, c.email].filter(Boolean).join(" · ") : "", preparedFor: L.pfor.value.trim(),
        head: rc ? [c.rcic_name, c.rcic_firm].filter(Boolean).join(" | ") : "WorkerPool Canada", sub: rc ? "powered by WorkerPool Canada" : "workerpool.ca",
        entries: items.map((e) => ({ at: e.at, type: TYPE_LABEL[e.type] || e.type, channel: e.channel, who: whoText(e), detail: e.detail, links: L.links.checked && e.meta && e.meta.links ? e.meta.links.map((l) => ({ url: l.url, name: linkName(l) })) : [] })) });
      return made = new File([blob], `Discussion log - ${(c.name || "client").replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, " ").trim() || "client"} - ${today()}.pdf`, { type: "application/pdf" });
    };
    const run = (b, fn) => async () => { err.textContent = ""; b.disabled = true; try { await fn(); } catch (x) { if (x.name !== "AbortError") err.textContent = x.name === "NotAllowedError" ? "The PDF is ready. Tap Share again." : x.message; } b.disabled = false; };
    const dl = $("#lgD"), sh = $("#lgS");
    dl.onclick = run(dl, async () => { const file = await build(), u = URL.createObjectURL(file), a = document.createElement("a"); a.href = u; a.download = file.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 20000); });
    if (sh) sh.onclick = run(sh, async () => { const file = await build(); await navigator.share({ files: [file], title: file.name }); });
  }
  const canShareFile = () => { try { return !!navigator.canShare && navigator.canShare({ files: [new File(["x"], "x.pdf", { type: "application/pdf" })] }); } catch (e) { return false; } };
  // Pick what goes in the PDF. Conversations are ticked; internal notes, fees and system entries are left out unless ticked.
  function logBox(T) {
    const c = S.item.contact, rc = c.rcic_name || c.rcic_firm, on = (e) => ["query", "call", "email", "whatsapp", "telegram", "meeting", "update", "rcic"].includes(e.type);
    return `<form class="box" id="lgF" onsubmit="return false"><b>Share the discussion log as a PDF</b>
      <div class="note">Tick what the other person may see. Internal notes, retention and fees, tasks and status changes start unticked.</div>
      <div class="row"><button class="btn g sm" type="button" data-lall="1">Tick all</button><button class="btn g sm" type="button" data-lall="0">Untick all</button><span class="note" id="lgN"></span></div>
      <div class="lgl">${T.map((e, i) => `<label><input type="checkbox" class="chk" data-lg="${i}"${on(e) ? " checked" : ""}><span><b>${esc(TYPE_LABEL[e.type] || e.type)}</b> · ${day(e.at)}${whoText(e) ? ` · ${esc(whoText(e))}` : ""}<br><span class="note">${esc(String(e.detail || "").slice(0, 110))}${String(e.detail || "").length > 110 ? "…" : ""}</span></span></label>`).join("")}</div>
      <div class="g"><label>Prepared for (optional)<input class="in" name="pfor" maxlength="120" placeholder="Name of the person receiving it"></label>
        <label>Name at the top<select class="in" name="head">${rc ? `<option value="rcic">${esc([c.rcic_name, c.rcic_firm].filter(Boolean).join(" | "))}</option>` : ""}<option value="wp">WorkerPool Canada</option></select></label></div>
      <label class="ck"><input type="checkbox" class="chk" name="links" checked> Include document links (the other person also needs access in Google Drive)</label>
      <label class="ck"><input type="checkbox" class="chk" name="contact"> Include the client's phone and email</label>
      <div class="row">${canShareFile() ? `<button class="btn" type="button" id="lgS">Share PDF…</button>` : ""}<button class="btn${canShareFile() ? " g" : ""}" type="button" id="lgD">Download PDF</button><button class="btn g" type="button" id="lgX">Close</button><span class="err" id="lgErr"></span></div></form>`;
  }
  function wireItem() {
    const c = S.item.contact, $ = (s) => body.querySelector(s), again = async (msg) => { S.act = null; await refresh(); openItem(c.id, msg); };
    $("#cBack").onclick = async () => { stopChat(); S.act = null; await refresh(); draw(); };
    body.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => { S.act = S.act === b.dataset.a ? null : b.dataset.a; drawItem(); const f = $("#aF"); if (f) { const t = f.querySelector("textarea,select,input:not([type=hidden])"); if (t) t.focus(); } });
    const f = $("#aF");
    if (f) {
      wireType(f); wireLinks(f); if (S.act === "temp") wireTemp(f);
      f.querySelector("[data-cancel]").onclick = () => { S.act = null; drawItem(); };
      f.onsubmit = async (e) => {
        e.preventDefault(); const b = Object.fromEntries(new FormData(f)); b.id = c.id; if (b.at) b.at = toIso(b.at); if (f.querySelector(".lks")) b.links = readLinks(f);
        const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
        try {
          if (S.act === "log" || S.act === "note" || S.act === "discuss" || S.act === "upd") { await call("event", b); return again(S.act === "note" || b.type === "note" ? "Note saved." : b.type === "update" ? "Update saved." : "Added to their history."); }
          if (S.act === "retain") { await call("retain", b); return again("Marked retained."); }
          if (S.act === "rcic") { await call("rcic", b); return again("RCIC retention saved."); }
          if (S.act === "edit") {
            await call("update", b);
            const openT = (S.item.tasks || []).filter((t) => t.status === "open");
            if (["cancelled", "refunded"].includes(b.status) && b.status !== c.status && openT.length &&
                confirm(`${stLabel(b.status)}: also mark their ${openT.length} open task${openT.length > 1 ? "s" : ""} as done?\n\n${openT.map((t) => "• " + t.kind + (t.title ? " – " + t.title : "")).join("\n")}`))
              for (const t of openT) await call("task-done", { id: c.id, tid: t.id, done: true });
            return again("Details saved.");
          }
          if (S.act === "temp") {
            const p = tempPick(f); if (!p.blocks.length && !p.docs.length && !p.questions.length && !p.customDocs.length) throw new Error("Tick at least one section or document.");
            const j = await call("temp", { id: c.id, email: b.email, rcic: b.rcic, message: b.message, days: b.days, send: !!f.send.checked, ...p }); try { await navigator.clipboard.writeText(j.link); } catch (x) {}
            return again(j.emailed ? `Temporary form emailed to ${b.email} (and link copied).` : "Temporary form ready and link copied. Send it on WhatsApp or by email.");
          }
          if (S.act === "intake") { b.send = !!f.send.checked; const j = await call("intake", b); try { await navigator.clipboard.writeText(j.link); } catch (x) {}
            return again(j.emailed ? `Intake link emailed to ${b.email} (and copied).` : "Intake link created and copied. Send it on WhatsApp or by email."); }
        } catch (x) { btn.disabled = false; $("#aErr").textContent = x.message; }
      };
    }
    $("#cTask").onclick = () => { S.taskEdit = "new"; S.act = null; drawItem(); const f2 = $("#tF"); if (f2) { f2.scrollIntoView({ behavior: "smooth", block: "center" }); f2.querySelector("input[name=title]").focus(); } };
    const tn = $("#tNew"); if (tn) tn.onclick = () => { S.taskEdit = "new"; drawItem(); const f2 = $("#tF"); if (f2) f2.querySelector("input[name=title]").focus(); };
    const tsd = $("#tShowDone"); if (tsd) tsd.onclick = () => { S.showDone = !S.showDone; drawItem(); };
    const tf = $("#tF");
    if (tf) {
      tf.querySelector("[data-tcancel]").onclick = () => { S.taskEdit = null; drawItem(); };
      tf.querySelectorAll("[data-qd]").forEach((b) => b.onclick = () => { tf.due.value = b.dataset.qd; });
      tf.onsubmit = async (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(tf)); b.id = c.id; if (S.taskEdit !== "new") b.tid = S.taskEdit;
        const btn = tf.querySelector("button[type=submit]"); btn.disabled = true;
        try { await call("task", b); const msg = S.taskEdit === "new" ? "Task added." : "Task saved."; S.taskEdit = null; await again(msg); } catch (x) { btn.disabled = false; $("#tErr").textContent = x.message; } };
    }
    body.querySelectorAll("[data-tk]").forEach((cb) => cb.onchange = async () => { cb.disabled = true; try { await call("task-done", { id: c.id, tid: cb.dataset.tk, done: cb.checked }); await again(cb.checked ? "Task done." : "Task reopened."); } catch (x) { cb.disabled = false; alert(x.message); } });
    body.querySelectorAll("[data-tedit]").forEach((b) => b.onclick = () => { S.taskEdit = b.dataset.tedit; drawItem(); });
    body.querySelectorAll("[data-tdel]").forEach((b) => b.onclick = async () => { if (!confirm("Delete this task?")) return; await call("task-delete", { id: c.id, tid: b.dataset.tdel }); again("Task deleted."); });
    $("#cPinS").onclick = async () => { try { await call("update", { id: c.id, pinned: $("#cPin").value }); c.pinned = $("#cPin").value; $("#cPinM").textContent = "Saved ✓"; } catch (x) { $("#cPinM").textContent = x.message; } };
    body.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => { if (!confirm("Delete this entry from their history?")) return; await call("event-delete", { id: c.id, eid: b.dataset.del }); again("Entry deleted."); });
    body.querySelectorAll("[data-cp]").forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.cp); b.textContent = "Copied ✓"; } catch (x) { prompt("Copy this link:", b.dataset.cp); } });
    body.querySelectorAll("[data-form]").forEach((b) => b.onclick = () => { if (window.WPIntake && window.WPIntake.focus) window.WPIntake.focus(b.dataset.form); const t = document.querySelector('[data-t="intake"]'); if (t) t.click(); });
    body.querySelectorAll("[data-temp]").forEach((b) => b.onclick = () => { if (window.WPQuick && window.WPQuick.focus) window.WPQuick.focus(b.dataset.temp); const t = document.querySelector('[data-t="quick"]'); if (t) t.click(); });
    if ($("#cDel")) $("#cDel").onclick = async () => { if (!confirm(`Delete ${c.name || "this person"} and their whole history? This can't be undone.`)) return; await call("delete", { id: c.id }); S.act = null; await refresh(); draw(); };
    wireHistory(c);
    wireChat(c);
  }
  function paintMsgs(list) {
    const box = body.querySelector("#crmMsgs"); if (!box) return;
    if (!list || !list.length) { box.innerHTML = `<div class="m s">No messages yet. Send a note, or share the link.</div>`; return; }
    box.innerHTML = list.map((m) => {
      if (m.kind === "call") return `<div class="m s">📞 ${esc(m.body)}</div>`;
      const mine = m.sender === "admin";
      const text = m.kind === "file" ? `📎 ${m.file_name || "File"}` : m.kind === "voice" ? "🎤 Voice note" : m.body;
      return `<div class="m ${mine ? "a" : "c"}">${esc(text)}</div>`;
    }).join("");
    box.scrollTop = box.scrollHeight;
  }
  async function raw(path, b) {
    const h = KEY ? { "x-admin-key": KEY } : {};
    const r = await fetch("/api/crm/" + path, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify(b) });
    return r.json().catch(() => ({ ok: false, error: "Network problem." }));
  }
  function wireChat(c) {
    const $ = (s) => body.querySelector(s);
    const make = $("#crmMake");
    if (make) make.onclick = async () => {
      make.disabled = true;
      try {
        const j = await call("chat-link", { id: c.id });
        try { await navigator.clipboard.writeText(j.chat.link); } catch (e) {}
        S.item.chat = j.chat; await openItem(c.id, "Chat and call link copied.");
      } catch (e) { make.disabled = false; const err = $("#crmChatErr"); if (err) err.textContent = e.message; }
    };
    const openB = $("#crmOpenChats");
    if (openB && S.item.chat && window.WPClientChat) openB.onclick = () => { window.WPClientChat.focus(S.item.chat.id); const t = document.querySelector('[data-t="cchat"]'); if (t) t.click(); };
    const callB = $("#crmCall");
    if (callB) callB.onclick = () => startCrmCall(c);
    const form = $("#crmReply");
    if (form) form.onsubmit = async (e) => {
      e.preventDefault(); const input = $("#crmText"), text = input.value.trim(); if (!text) return;
      input.value = "";
      try { await call("send", { id: c.id, body: text }); await pullThread(c, true); } catch (err) { const el = $("#crmChatErr"); if (el) el.textContent = err.message; }
    };
    if (S.item.chat) { pullThread(c, true); chatTimer = setInterval(() => pullThread(c, false), 4000); }
  }
  async function pullThread(c, force) {
    if (!S.item || S.item.contact.id !== c.id) return stopChat();
    try {
      const j = await call("thread?id=" + encodeURIComponent(c.id) + "&after=0");
      if (j.chat) S.item.chat = j.chat;
      paintMsgs(j.messages || []);
      if (crmCall && crmCall.observe && j.call) crmCall.observe(j.call, c.id);
      if (force && j.call && window.WPClientChat && window.WPClientChat.observe) window.WPClientChat.observe(j.call, S.item.chat && S.item.chat.id);
    } catch (e) {}
  }
  function startCrmCall(c) {
    const chat = S.item && S.item.chat;
    if (!chat) return;
    if (window.WPClientChat && window.WPClientChat.callLink) return window.WPClientChat.callLink(chat.id);
    if (!window.WPMedia || !WPMedia.canCall) { const el = body.querySelector("#crmChatErr"); if (el) el.textContent = "This browser can't make calls. Try Chrome or Safari."; return; }
    crmCallFor = c.id;
    if (!crmCall) {
      const audio = document.createElement("audio"); audio.autoplay = true; audio.setAttribute("playsinline", ""); document.body.appendChild(audio);
      crmCall = new WPMedia.Call({
        post: (b) => raw("call", { id: crmCallFor, call: b.id, action: b.action, sdp: b.sdp }),
        poll: (cid) => call("call?id=" + encodeURIComponent(crmCallFor) + "&cid=" + encodeURIComponent(cid)).then((j) => j.call),
        ice: () => call("ice?id=" + encodeURIComponent(crmCallFor)).then((j) => j.iceServers),
        audioEl: audio,
        onChange: (st, info) => { const el = body.querySelector("#crmChatErr"); if (el) el.textContent = st === "idle" ? (info.ended || info.error || "") : (info.note || st); },
      });
    }
    crmCall.start(c.id);
  }
  let chatTimer = null, crmCall = null, crmCallFor = "";
  function stopChat() { clearInterval(chatTimer); chatTimer = null; }
  function leave() { stopChat(); S.open = null; S.item = null; S.act = null; S.list = null; S.draft = null; if (crmCall && crmCall.state !== "idle" && crmCall.hangup) crmCall.hangup(); }
  function focus(id) { S.open = id; S.item = null; }   // open this contact when the tab loads (e.g. /admin/#crm=<id> from Telegram)
  window.WPCrm = { load, leave, badge: tabBadge, focus };
})();
