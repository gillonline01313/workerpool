/* Admin → Partners. RCICs and law firms who use WorkerPool intake forms for their own clients:
   prices per form, every firm with its credits, links and forms, pause/activate, add or remove credits,
   and every payment. Their clients' forms themselves appear under Intake forms (filter "Partner firms").
   Loaded by admin/index.html. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const money = (c) => "$" + ((c || 0) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let KEY = "", body = null, D = null, open = null, detail = null, act = null, q = "", adding = false, made = null;
  const KINDS = [["rcic", "Regulated Canadian Immigration Consultant (RCIC)"], ["lawyer", "Lawyer"], ["paralegal", "Paralegal (Law Society of Ontario)"], ["notary", "Notary (Quebec)"], ["firm", "Immigration law or consulting firm"]];
  const PROV = ["Alberta", "British Columbia", "Manitoba", "New Brunswick", "Newfoundland and Labrador", "Nova Scotia", "Ontario", "Prince Edward Island", "Quebec", "Saskatchewan", "Northwest Territories", "Nunavut", "Yukon", "Outside Canada"];
  const lbl = (t, inner, extra = "") => `<label style="display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)${extra}">${t}${inner}</label>`;
  const own = (p, k) => p["price_" + k] === 0 || p["price_" + k] >= 50;
  const priceOf = (p, k) => own(p, k) ? p["price_" + k] : D.prices[k];
  const custom = (p) => own(p, "tr") || own(p, "pr");
  const pm = (c) => c === 0 ? "Free" : money(c);
  const notSetUp = (p) => p.added_by === "admin" && !p.agreed_at;
  const d2 = (c) => (c === null || c === undefined ? "" : (c / 100).toFixed(2));
  const pz = (c) => (c === null || c === undefined ? "Not offered" : c === 0 ? "Free" : money(c));
  const TK = () => Object.keys(D.tools || {}), PK = () => Object.keys(D.plans_catalog || {});
  // Standard price of every tool: per use (credits) and monthly plan. Empty = not offered; 0 = free for every firm.
  function stdHtml() {
    if (!D.std) return "";
    return `<form id="ptStd" style="display:flex;flex-direction:column;gap:10px"><b style="font-size:.9rem">Standard prices (every firm without its own price)</b>
      <div class="wpa-tbl"><table style="min-width:0"><thead><tr><th>Tool</th><th>Per use ($ CAD)</th><th>Unit</th><th>In partner portal</th></tr></thead><tbody>
      ${TK().map((k) => `<tr><td>${esc(D.tools[k].label)}</td><td><input class="ik-in" data-sc="${k}" type="number" step="0.01" min="0" value="${d2(D.std.credit[k])}" placeholder="not offered" style="width:130px"></td><td class="ik-note">one ${esc(D.tools[k].unit)}</td><td class="ik-note">${D.live[k] ? "Live" : "Phase 2 (priced now)"}</td></tr>`).join("")}
      </tbody></table></div>
      <div class="wpa-tbl"><table style="min-width:0"><thead><tr><th>Monthly plan (unlimited use)</th><th>$ CAD / month</th><th>In partner portal</th></tr></thead><tbody>
      ${PK().map((k) => `<tr><td>${esc(D.plans_catalog[k].label)}</td><td><input class="ik-in" data-sm="${k}" type="number" step="0.01" min="0" value="${d2(D.std.monthly[k])}" placeholder="not offered" style="width:130px"></td><td class="ik-note">${D.live_plans[k] ? "Live" : "Phase 2 (priced now)"}</td></tr>`).join("")}
      </tbody></table></div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="ik-btn" type="submit">Save standard prices</button><span class="ik-note" id="ptStdMsg">Empty = not offered. 0 = free for every firm. Otherwise $0.50 to $5,000. Intake per-use prices can't be empty.</span></div></form>`;
  }
  // One firm: its own price per tool (empty = standard, 0 = complimentary), balances and monthly plans.
  function firmToolsHtml(p) {
    if (!p.own) return "";
    const act = (k) => (D.plans || []).filter((x) => x.partner_id === p.id && x.plan === k && (!x.period_end || x.period_end > new Date().toISOString()))[0];
    return `<div style="border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><b style="font-size:.85rem">Prices and plans for this firm</b>${p.complimentary ? `<span class="ik-badge sub">Complimentary firm: everything free</span>` : `<span class="ik-badge edit">Paying firm</span>`}</div>
      <form id="ptTP" style="display:flex;flex-direction:column;gap:10px"><div class="wpa-tbl"><table style="min-width:0"><thead><tr><th>Tool</th><th>Own price per use</th><th>They pay</th><th>Credits left</th></tr></thead><tbody>
      ${TK().map((k) => `<tr><td>${esc(D.tools[k].label)}</td><td><input class="ik-in" data-fc="${k}" type="number" step="0.01" min="0" value="${d2(p.own.credit[k])}" placeholder="${D.std.credit[k] === null ? "standard: not offered" : "standard " + d2(D.std.credit[k])}" style="width:150px"></td>
        <td>${pz(p.eff.credit[k])}</td><td>${p.balances[k].total}${p.balances[k].free ? ` <span class="ik-note">(${p.balances[k].free} free)</span>` : ""}</td></tr>`).join("")}
      </tbody></table></div>
      <div class="wpa-tbl"><table style="min-width:0"><thead><tr><th>Monthly plan</th><th>Own price / month</th><th>They pay</th><th>Plan</th><th></th></tr></thead><tbody>
      ${PK().map((k) => { const a = act(k); return `<tr><td>${esc(D.plans_catalog[k].label)}</td><td><input class="ik-in" data-fm="${k}" type="number" step="0.01" min="0" value="${d2(p.own.monthly[k])}" placeholder="${D.std.monthly[k] === null ? "standard: not offered" : "standard " + d2(D.std.monthly[k])}" style="width:150px"></td>
        <td>${pz(p.eff.monthly[k])}</td><td>${p.eff.monthly[k] === 0 ? "Complimentary (always on)" : a ? `Active until ${when(a.period_end)}${a.source === "stripe" ? " · Stripe" : a.note ? " · " + esc(a.note) : " · given by you"}${a.cancel_at_end ? " · cancels at end" : ""}` : "None"}</td>
        <td style="white-space:nowrap">${p.eff.monthly[k] === 0 ? "" : `<button class="ik-btn g" type="button" data-pg="${k}">Give months</button>${a ? ` <button class="ik-btn red" type="button" data-pe="${a.id}">End</button>` : ""}`}</td></tr>`; }).join("")}
      </tbody></table></div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="ik-btn" type="submit">Save this firm's prices</button>
      <span class="ik-note">Empty = standard price. <b>0</b> = complimentary: that tool is free for this firm (per use: unlimited, no credits; monthly: plan always on). A firm with every tool at 0 is a complimentary firm.</span></div></form></div>
    <div style="border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px">
      <b style="font-size:.85rem">Client emails and messages</b>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
        ${lbl("RCIC name on client emails", `<input class="ik-in" id="ptRN" value="${esc(p.rcic_name)}" placeholder="${esc(p.contact)}" style="width:200px">`)}
        ${lbl("RCIC licence", `<input class="ik-in" id="ptRL" value="${esc(p.rcic_licence)}" placeholder="${esc(p.licence)}" style="width:140px">`)}
        ${lbl("Email for client messages", `<input class="ik-in" id="ptNE" type="email" value="${esc(p.notify_email)}" placeholder="${esc(p.email)}" style="width:230px">`)}
        <button class="ik-btn g" type="button" id="ptDet">Save</button></div>
      <span class="ik-note">Their clients' emails come from <b id="ptFrom">${esc(p.from_name)}</b>. Clients' replies, and messages they send, are emailed to ${esc(p.notify_email || p.email)} and kept in the firm's portal; the firm's email replies go back to the client. These messages don't come to your Mail or Gmail.</span></div>`;
  }
  // Phase 3: a paying firm's client files are private. This box shows whether you can see them, asks the firm for
  // written permission, or opens a logged emergency session with your passcode (the firm isn't told).
  function privacyHtml(p) {
    return `<div style="border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px" id="ptPriv"><b style="font-size:.85rem">Privacy & access</b><span class="ik-note">Loading…</span></div>`;
  }
  async function privacyBox(p, msg) {
    const box = body.querySelector("#ptPriv"); if (!box) return;
    let d; try { d = await call("privacy?id=" + encodeURIComponent(p.id)); } catch (e) { box.innerHTML = `<b style="font-size:.85rem">Privacy & access</b><span class="ik-note">${esc(e.message)}</span>`; return; }
    const pend = d.rows.find((x) => x.kind === "consent" && x.status === "pending");
    box.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><b style="font-size:.85rem">Privacy & access</b>${d.complimentary ? `<span class="ik-badge sub">Complimentary: visible to you</span>` : d.hidden ? `<span class="ik-badge edit">Private: hidden from you</span>` : `<span class="ik-badge" style="background:#f6e0da;color:#8a2d1d;border-color:transparent">Open: ${d.open && d.open.kind === "emergency" ? "emergency" : "firm's permission"} until ${when(d.open && d.open.until)}</span>`}</div>
      <span class="ik-note">${d.complimentary ? "This firm uses every tool free, so its clients' files show in your tabs." : "This firm pays, so its clients' files, names and messages are hidden from your tabs, search, alerts and emails. You can see its billing and counts. To view files, ask the firm for written permission, or use the emergency passcode (logged; the firm isn't told)."}</span>
      ${d.complimentary ? "" : `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
        ${pend ? `<span class="ik-note">Waiting for the firm to answer your request (sent ${when(pend.created)})</span>` : `${lbl("Why you need access (the firm sees this)", `<input class="ik-in" id="pvR" style="width:280px">`)}${lbl("Days", `<input class="ik-in" id="pvD" type="number" min="1" max="30" value="7" style="width:80px">`)}<button class="ik-btn" type="button" id="pvAsk">Ask the firm</button>`}
        ${d.open ? `<button class="ik-btn red" type="button" id="pvEnd">End access now</button>` : ""}</div>
      <details><summary class="ik-note" style="cursor:pointer">Emergency access</summary><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-top:8px">
        ${d.passcode ? `${lbl("Emergency passcode", `<input class="ik-in" id="pvP" type="password" autocomplete="off" style="width:180px">`)}${lbl("Reason (logged)", `<input class="ik-in" id="pvRe" style="width:240px">`)}<button class="ik-btn red" type="button" id="pvEm">Open for 60 minutes</button>`
          : `<span class="ik-note">Set the emergency passcode at the top of this tab first.</span>`}</div></details>`}
      ${d.log.length ? `<details><summary class="ik-note" style="cursor:pointer">Access log (${d.log.length})</summary><div class="wpa-tbl"><table style="min-width:0"><tbody>${d.log.map((l) => `<tr><td>${when(l.at)}</td><td>${esc(l.kind)}</td><td>${esc(l.what)}</td><td class="ik-note">${esc(l.ref || "")}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
      ${d.rows.length ? `<details><summary class="ik-note" style="cursor:pointer">Requests and sessions (${d.rows.length})</summary><div class="wpa-tbl"><table style="min-width:0"><tbody>${d.rows.map((x) => `<tr><td>${when(x.created)}</td><td>${x.kind === "consent" ? "Firm's permission" : "Emergency"}</td><td>${esc(x.status)}${x.signed_name ? " · signed " + esc(x.signed_name) : ""}</td><td class="ik-note">${esc(x.reason || "")}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
      <span class="ik-note" id="pvMsg" style="color:#b3412e">${esc(msg || "")}</span>`;
    const $ = (q) => box.querySelector(q), m = (t) => privacyBox(p, t);
    if ($("#pvAsk")) $("#pvAsk").onclick = async () => { try { const r = await post("access-request", { id: p.id, reason: $("#pvR").value, days: $("#pvD").value }); m(r.emailed ? "Request emailed to the firm ✓" : "Request saved, but the email couldn't be sent."); } catch (e) { m(e.message); } };
    if ($("#pvEnd")) $("#pvEnd").onclick = async () => { await post("access-end", { id: p.id }); D = await call("list"); m("Access ended ✓"); };
    if ($("#pvEm")) $("#pvEm").onclick = async () => { if (!confirm(`Open ${p.firm}'s client files with the emergency passcode for 60 minutes? This is logged with your reason.`)) return;
      try { const r = await post("emergency", { id: p.id, passcode: $("#pvP").value, reason: $("#pvRe").value }); m(`Emergency access open until ${when(r.until)}. Its files now show in your tabs.`); } catch (e) { m(e.message); } };
  }
  // Activity: what the firm did, what its clients did and every error it saw. Never whose file it was.
  const AF = [["all", "All"], ["bad", "Problems"], ["sign", "Sign-ins"], ["client", "Client files"], ["money", "Billing"]];
  function activityHtml(p) {
    const on = act && act.id === p.id;
    return `<div style="border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px" id="ptAct">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><b style="font-size:.95rem">Activity and problems</b>
        <button class="ik-btn${on ? " g" : ""}" type="button" id="acGo">${on ? "Hide" : "View activity"}</button></div>
      ${on ? activityList() : `<span class="ik-note">Sign-ins, links, client forms, payments and any error they saw.${p.problems ? ` <b style="color:#b3412e">${p.problems} problem${p.problems === 1 ? "" : "s"} in the last 7 days.</b>` : ""}</span>`}</div>`;
  }
  function activityList() {
    if (act.err) return `<span class="ik-note" style="color:#b3412e">Couldn't load the activity: ${esc(act.err)}</span>`;
    if (!act.d) return `<span class="ik-note">Loading…</span>`;
    const d = act.d, L = d.rows.filter((x) => act.f === "all" || (act.f === "bad" ? x.bad : x.group === act.f));
    return `<div class="pa-ck">${d.checks.map((c) => `<span class="${c.ok ? "ok" : c.soft ? "" : "no"}">${c.ok ? "✓" : c.soft ? "–" : "!"} ${esc(c.text)}</span>`).join("")}</div>
      ${clientBar(d)}
      <div class="pa-f">${AF.map(([k, t]) => `<button type="button" data-af="${k}" aria-pressed="${act.f === k}">${t}${k === "bad" ? ` (${d.rows.filter((x) => x.bad).length})` : ""}</button>`).join("")}<button type="button" id="acRe">↻ Refresh</button></div>
      <div class="pa-l">${L.slice(0, act.n).map((x) => `<div class="pa-i${x.bad ? " bad" : ""}"><div><b>${esc(x.text)}</b>${x.bad && !/failed$|^Error/.test(x.text) ? ` <span class="pa-b">Failed</span>` : ""}${x.n > 1 ? ` <span class="ik-note">×${x.n}</span>` : ""}</div>
        ${x.who || x.open ? `<div>${x.who ? `👤 <b>${esc(x.who)}</b>` : ""}${x.open ? ` <a href="#${esc(x.open)}">Open file →</a>` : ""}</div>` : ""}
        ${x.detail ? `<div>${esc(x.detail)}${x.tail ? " " + when(x.tail) : ""}</div>` : ""}<div class="ik-note">${when(x.at)}${x.dev ? " · " + esc(x.dev) : ""}${x.bad && x.code ? " · code " + x.code : ""}</div></div>`).join("") || `<span class="ik-note">${act.f === "bad" ? "No problems recorded." : "Nothing here yet."}</span>`}</div>
      ${L.length > act.n ? `<div><button class="ik-btn g" type="button" id="acMore">Show more (${L.length - act.n})</button></div>` : ""}
      <span class="ik-note">Errors and portal actions are recorded from Dec 23, 2026 and kept for 90 days; links, forms and payments go back to when the firm joined.</span>`;
  }
  // Who the clients are: hidden for a paying firm until emergency access (passcode + reason, 60 minutes) or the firm's permission.
  function clientBar(d) {
    if (d.names) return d.open ? `<div class="pa-c on"><span><b>Client details are open</b> until ${when(d.open.until)} (${d.open.kind === "emergency" ? "emergency access" : "the firm's permission"}). What you open is logged.</span><button class="ik-btn red" type="button" id="acEnd">Close access now</button></div>` : "";
    if (!act.em) return `<div class="pa-c"><span>🔒 Client names and files are hidden: this firm pays.</span><button class="ik-btn g" type="button" id="acEm">See client details</button></div>`;
    return `<form class="pa-c" id="acForm"><b>Emergency access to client details</b>
      ${d.passcode ? `<span class="ik-note">For exceptional cases only. Opens this firm's client names and files for 60 minutes. Your reason and what you open are logged; the firm isn't told.</span>
        ${lbl("Reason (logged)", `<input class="ik-in" id="acWhy" maxlength="300" placeholder="e.g. client can't open their form">`)}${lbl("Emergency passcode", `<input class="ik-in" id="acPc" type="password" autocomplete="off">`)}`
      : `<span class="ik-note"><b>Set your emergency passcode first.</b> It's separate from your admin key and works for every paying firm. Keep it somewhere safe: it can't be recovered.</span>
        ${lbl("New passcode (10+ characters)", `<input class="ik-in" id="acN1" type="password" autocomplete="new-password">`)}${lbl("Type it again", `<input class="ik-in" id="acN2" type="password" autocomplete="new-password">`)}`}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="ik-btn" type="submit">${d.passcode ? "Open for 60 minutes" : "Save passcode"}</button><button class="ik-btn g" type="button" id="acNo">Cancel</button><button class="ik-btn g" type="button" id="acAsk">Ask the firm instead</button></div>
      <span class="ik-note" id="acMsg" role="alert" style="color:#b3412e">${esc(act.msg || "")}</span></form>`;
  }
  function activityWire(p) {
    const box = body.querySelector("#ptAct"); if (!box) return;
    const redraw = () => { const b = body.querySelector("#ptAct"); if (b) { b.outerHTML = activityHtml(p); activityWire(p); } };
    const get = async () => { try { const d = await call("activity?id=" + encodeURIComponent(p.id)); if (act && act.id === p.id) { act.d = d; act.err = ""; } } catch (e) { if (act) act.err = e.message; } redraw(); };
    box.querySelector("#acGo").onclick = () => { if (act && act.id === p.id) { act = null; return redraw(); } act = { id: p.id, f: "all", n: 25, d: null }; redraw(); get(); };
    box.querySelectorAll("[data-af]").forEach((b) => b.onclick = () => { act.f = b.dataset.af; act.n = 25; redraw(); });
    const $a = (s) => box.querySelector(s), say = (t) => { $a("#acMsg").textContent = t; };
    if ($a("#acEm")) $a("#acEm").onclick = () => { act.em = true; act.msg = ""; redraw(); const i = body.querySelector("#acForm input"); if (i) i.focus(); };
    if ($a("#acNo")) $a("#acNo").onclick = () => { act.em = false; redraw(); };
    if ($a("#acAsk")) $a("#acAsk").onclick = () => { act.em = false; redraw(); const r = body.querySelector("#pvR"), b = body.querySelector("#ptPriv"); if (b) b.scrollIntoView({ block: "center" }); if (r) r.focus({ preventScroll: true }); };
    if ($a("#acEnd")) $a("#acEnd").onclick = async (e) => { e.target.disabled = true; try { await post("access-end", { id: p.id }); act.em = false; await get(); privacyBox(p); } catch (x) { alert(x.message); e.target.disabled = false; } };
    if ($a("#acForm")) $a("#acForm").onsubmit = async (e) => {
      e.preventDefault(); const btn = $a("#acForm button[type=submit]");
      try {
        if (act.d.passcode) {
          if ($a("#acWhy").value.trim().length < 5) return say("Write the reason first.");
          if (!$a("#acPc").value) return say("Type the emergency passcode.");
          btn.disabled = true; await post("emergency", { id: p.id, passcode: $a("#acPc").value, reason: $a("#acWhy").value }); act.em = false; act.f = "client";
        } else {
          if ($a("#acN1").value.length < 10) return say("Use at least 10 characters.");
          if ($a("#acN1").value !== $a("#acN2").value) return say("The two passcodes don't match.");
          btn.disabled = true; await post("passcode-set", { passcode: $a("#acN1").value }); act.msg = "Passcode saved ✓ Now write the reason and type it to open.";
        }
        await get(); privacyBox(p);
      } catch (x) { btn.disabled = false; say(x.message); }
    };
    const re = box.querySelector("#acRe"), mo = box.querySelector("#acMore");
    if (re) re.onclick = () => { re.textContent = "Loading…"; get(); };
    if (mo) mo.onclick = () => { act.n += 50; redraw(); };
  }
  function passcodeHtml() {
    return `<details style="border:1px solid var(--line);border-radius:12px;padding:12px"><summary style="cursor:pointer;font-weight:700;font-size:.9rem">Emergency passcode (paying firms' files)</summary>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-top:10px">
        ${lbl("Current passcode (to change it)", `<input class="ik-in" id="pcCur" type="password" autocomplete="off" style="width:200px">`)}
        ${lbl("New passcode (10+ characters)", `<input class="ik-in" id="pcNew" type="password" autocomplete="new-password" style="width:200px">`)}
        <button class="ik-btn g" type="button" id="pcSave">Save passcode</button><span class="ik-note" id="pcMsg"></span></div>
      <span class="ik-note">Separate from your admin key. With it (and a reason) you can open one paying firm's files for 60 minutes from that firm below. Every use is logged; the firm isn't told. Keep it somewhere safe: it can't be recovered, only changed with the current one.</span></details>`;
  }
  const credText = (p, k) => `${k.toUpperCase()} ${(p["credits_" + k] || 0) + (p["free_" + k] || 0)}${p["free_" + k] ? ` <span class="ik-note">(${p["free_" + k]} free)</span>` : ""}`;

  async function call(path, opts = {}) {
    const r = await fetch("/api/partners/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, "Content-Type": "application/json", ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }
  const post = (path, b) => call(path, { method: "POST", body: JSON.stringify(b) });

  const css = `.ik-in{font:inherit;font-size:.88rem;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%}
.ik-btn{font:inherit;font-weight:600;font-size:.85rem;padding:9px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.ik-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}.ik-btn.red{background:transparent;color:#b3412e;border-color:#b3412e}
.ik-note{font-size:.8rem;color:var(--muted)}.ik-row{cursor:pointer}.ik-row:hover td{background:var(--accent-soft)}
.ik-row.new td{background:color-mix(in srgb,var(--accent) 12%,transparent)}
.ik-badge{display:inline-block;font-size:.68rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:2px 8px;border-radius:999px;border:1px solid var(--line);color:var(--muted);white-space:nowrap}
.pa-b{display:inline-block;font-size:.7rem;font-weight:700;padding:2px 8px;border-radius:999px;background:#f6e0da;color:#8a2d1d;white-space:nowrap}
.pa-c{display:flex;flex-direction:column;align-items:flex-start;gap:8px;border-radius:12px;padding:10px 12px;background:var(--accent-soft);font-size:.88rem}.pa-c label{width:100%;max-width:340px}.pa-c.on{background:#f6ebdc;color:#5a3a12}
.pa-ck{display:flex;flex-direction:column;gap:3px;font-size:.88rem;color:var(--muted)}.pa-ck .ok{color:var(--fg)}.pa-ck .no{color:#b3412e;font-weight:600}
.pa-f{display:flex;gap:6px;flex-wrap:wrap}.pa-f button{font:inherit;font-size:.82rem;font-weight:600;padding:8px 12px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}.pa-f button[aria-pressed=true]{background:var(--accent-soft);border-color:var(--accent)}
.pa-l{display:flex;flex-direction:column}.pa-i{padding:9px 2px 9px 10px;border-top:1px solid var(--line);border-left:3px solid transparent;font-size:.88rem;display:flex;flex-direction:column;gap:2px}.pa-i.bad{border-left-color:#b3412e}
.ik-badge.sub{background:var(--accent-soft);color:var(--fg);border-color:transparent}.ik-badge.edit{background:#f6ebdc;color:#7a4a17;border-color:transparent}`;
  async function load(key, el) {
    KEY = key; body = el;
    if (!document.getElementById("ptCss")) { const s = document.createElement("style"); s.id = "ptCss"; s.textContent = css; document.head.appendChild(s); }
    // the dashboard refreshes every minute: don't wipe something the admin is typing in
    if (D && body.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    try { D = await call("list"); if (open) detail = await call("ledger?id=" + encodeURIComponent(open)); }
    catch (e) { body.innerHTML = `<div class="wpa-empty">Couldn't load partners: ${esc(e.message)}</div>`; return; }
    draw();
  }

  function draw() {
    label();
    const R = D.rows, f = q.trim().toLowerCase();
    const L = R.slice().sort((a, b) => (b.status === "pending") - (a.status === "pending")).filter((p) => WPFind(f, [p.firm, p.contact, p.email, p.licence, p.phone, p.city]));
    const tot = { pending: R.filter((p) => p.status === "pending").length, firms: R.length, active: R.filter((p) => p.status === "active").length, paid: R.reduce((a, p) => a + (p.paid || 0), 0), submitted: R.reduce((a, p) => a + p.submitted, 0) };
    body.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
      <div class="wpa-card wide"><h3>Partner firms</h3>
        <p class="sub" style="margin:0">RCICs and law firms sign up at <a href="/partners/" target="_blank" rel="noopener">workerpool.ca/partners/</a>, buy form credits and send personal links to their own clients. They see only their own clients' forms; you see every form under <b>Intake forms → Partner firms</b>.</p>
        ${tot.pending ? `<div style="background:#f6ebdc;color:#5a3a12;border-radius:12px;padding:10px 14px;font-size:.9rem"><b>${tot.pending} firm${tot.pending > 1 ? "s" : ""} waiting for your approval.</b> Check the licence, then open the firm below and press Approve. They can't buy credits or send forms until you do.</div>` : ""}
        <div style="display:flex;gap:18px;flex-wrap:wrap;font-size:.9rem"><span><b>${tot.firms}</b> firms (${tot.active} active)</span><span><b>${tot.submitted}</b> forms submitted</span><span><b>${money(tot.paid)}</b> paid online</span>
          <span>${D.stripe ? "Stripe payments: on" : "<b style='color:#b3412e'>Stripe payments: off</b> (set STRIPE_SECRET_KEY; until then add credits by hand)"}</span></div>
        ${stdHtml()}
        ${passcodeHtml()}
        <div><button class="ik-btn${adding ? " g" : ""}" type="button" id="ptAdd">${adding ? "Close" : "+ Sign up a partner firm"}</button></div>
        ${made ? madeHtml() : ""}${adding ? addHtml() : ""}</div>
      <div class="wpa-card wide"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h3>Firms</h3>
        <input id="ptQ" class="ik-in" type="search" placeholder="Search firm, contact, email, licence…" value="${esc(q)}" style="width:260px"></div>
        ${L.length ? `<div class="wpa-tbl"><table><thead><tr><th>Firm</th><th>Contact</th><th>Status</th><th>Price per form</th><th>Forms left</th><th>Links</th><th>Forms</th><th>Paid</th><th>Joined</th></tr></thead><tbody>
          ${L.map((p) => `<tr class="ik-row${open === p.id ? " new" : ""}" data-p="${p.id}" tabindex="0"><td><b>${esc(p.firm)}</b><br><span class="ik-note">${esc(p.kind_label)} · ${esc(p.licence)}</span></td>
            <td>${esc(p.contact)}<br><span class="ik-note">${esc(p.email)} · ${esc(p.phone)}</span></td>
            <td>${p.status === "active" && notSetUp(p) ? `<span class="ik-badge edit" title="You signed them up; they haven't set their password yet">Invited · not set up</span>` : p.status === "active" ? `<span class="ik-badge sub">Active</span>` : p.status === "pending" ? `<span class="ik-badge new" style="background:var(--accent);color:var(--surface);border-color:var(--accent)">Needs approval</span>` : p.status === "declined" ? `<span class="ik-badge">Declined</span>` : `<span class="ik-badge edit">Paused</span>`}${p.problems ? `<br><span class="pa-b">${p.problems} problem${p.problems === 1 ? "" : "s"} this week</span>` : ""}</td>
            <td>TR ${pm(priceOf(p, "tr"))} · PR ${pm(priceOf(p, "pr"))}${p.complimentary ? `<br><span class="ik-badge sub">Complimentary</span>` : custom(p) || (p.own && (Object.values(p.own.credit).some((v) => v !== null) || Object.values(p.own.monthly).some((v) => v !== null))) ? `<br><span class="ik-badge sub">Own prices</span>` : ""}</td>
            <td>${credText(p, "tr")} · ${credText(p, "pr")}</td><td>${p.links}</td><td>${p.submitted} submitted${p.filling ? ` · ${p.filling} filling` : ""}</td><td>${money(p.paid)}</td>
            <td>${when(p.created)}<br><span class="ik-note">Last sign-in ${when(p.last_login)}</span></td></tr>
            ${open === p.id ? `<tr><td colspan="9" style="background:var(--surface)">${detailHtml(p)}</td></tr>` : ""}`).join("")}
        </tbody></table></div>` : `<div class="wpa-empty">${R.length ? "No firm matches that search." : "No partner firms yet. Share workerpool.ca/partners/ with RCICs and law firms."}</div>`}</div>
      ${D.payments.length ? `<div class="wpa-card wide"><h3>Payments</h3><div class="wpa-tbl"><table><thead><tr><th>Date</th><th>Firm</th><th>Temporary</th><th>Permanent</th><th>Amount</th><th>Stripe session</th></tr></thead><tbody>
        ${D.payments.map((x) => `<tr><td>${when(x.created)}</td><td>${esc(x.firm || "–")}</td><td>${x.tr}</td><td>${x.pr}</td><td>${money(x.amount)} ${esc(String(x.currency || "").toUpperCase())}</td><td class="ik-note">${esc(x.session_id.slice(0, 24))}…</td></tr>`).join("")}
      </tbody></table></div></div>` : ""}</div>`;
    wire();
  }

  function detailHtml(p) {
    const d = detail || { ledger: [], links: [] };
    const reg = p.kind === "rcic" ? `<a href="https://college-ic.ca/" target="_blank" rel="noopener">Check licence on the CICC register ↗</a>` : "";
    return `<div style="display:flex;flex-direction:column;gap:12px;padding:6px 0">
      <div class="ik-note">${[p.website ? `<a href="${esc(/^https?:/.test(p.website) ? p.website : "https://" + p.website)}" target="_blank" rel="noopener">${esc(p.website)}</a>` : "", esc([p.city, p.province].filter(Boolean).join(", ")), reg].filter(Boolean).join(" · ")}</div>
      ${notSetUp(p) ? `<div style="background:#f6ebdc;color:#5a3a12;border-radius:12px;padding:10px 14px;font-size:.88rem;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <span><b>Not set up yet.</b> You signed this firm up ${when(p.invited_at || p.created)}; they haven't chosen a password. A set-up link works for 14 days.</span>
        <button class="ik-btn g" type="button" id="ptLink">New set-up link</button><button class="ik-btn g" type="button" id="ptLinkSend">Email a new set-up link</button></div>` : ""}
      ${activityHtml(p)}
      ${firmToolsHtml(p)}
      ${privacyHtml(p)}
      <div style="border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px">
        <b style="font-size:.85rem">Credits on the account</b>
        <div style="display:flex;gap:18px;flex-wrap:wrap;font-size:.88rem"><span>Complimentary: <b>TR ${p.free_tr || 0} · PR ${p.free_pr || 0}</b> left${p.comp_used ? ` · ${p.comp_used} used` : ""}</span><span>Paid credits: <b>TR ${p.credits_tr || 0} · PR ${p.credits_pr || 0}</b></span></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
          ${lbl("Type", `<select class="ik-in" id="ptT"><option value="comp">Complimentary (free)</option><option value="paid">Paid credits (e.g. e-Transfer)</option></select>`)}
          ${lbl("Tool", `<select class="ik-in" id="ptK">${TK().map((k) => `<option value="${k}">${esc(D.tools[k].label)}</option>`).join("")}</select>`)}
          ${lbl("Add (or −remove)", `<input class="ik-in" id="ptN" type="number" value="1" style="width:110px">`)}
          ${lbl("Reason (shown to the firm)", `<input class="ik-in" id="ptWhy" placeholder="e.g. welcome offer, paid by e-Transfer">`, ";flex:1;min-width:180px")}
          <button class="ik-btn" type="button" id="ptGrant">Update credits</button></div>
        <label class="ik-note" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ptNotify" checked> Email the firm when I add complimentary forms</label>
        <span class="ik-note">Complimentary forms are used first whenever the firm creates a client link; then paid credits. A complimentary link turned off before the client starts it goes back as complimentary.</span></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted);flex:1;min-width:220px">Private note (only you see it)<textarea class="ik-in" id="ptNote" rows="2">${esc(p.admin_note || "")}</textarea></label>
        <button class="ik-btn g" type="button" id="ptSaveNote">Save note</button>
        ${p.status === "pending" ? `<button class="ik-btn" type="button" id="ptApprove">Approve firm</button><button class="ik-btn red" type="button" id="ptDecline">Decline</button>` : p.status === "active" ? `<button class="ik-btn red" type="button" id="ptPause" title="Signs them out, stops their links working and stops new links">Pause account</button>` : `<button class="ik-btn" type="button" id="ptResume">Reactivate account</button>`}</div>
      <div class="ik-note" id="ptMsg"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div><b style="font-size:.85rem">Client links (${d.links.length})</b><div class="wpa-tbl"><table style="min-width:0"><tbody>${d.links.map((v) => `<tr><td>${esc(v.label || "–")}<br><span class="ik-note">${esc(v.form_key)} · ${when(v.created)}</span></td><td>${v.archived ? (v.refunded ? "Off · refunded" : "Off") : v.done ? "Submitted" : v.opens ? `Opened ${v.opens}×` : "Not opened"}<br><span class="ik-note">${v.comp === 2 ? "Free ($0 price)" : v.comp ? "Complimentary" : v.price_cents ? money(v.price_cents) : ""}</span></td></tr>`).join("") || `<tr><td class="ik-note">None yet</td></tr>`}</tbody></table></div></div>
        <div><b style="font-size:.85rem">Credit history</b><div class="wpa-tbl"><table style="min-width:0"><tbody>${d.ledger.map((x) => `<tr><td>${when(x.created)}</td><td>${x.delta > 0 ? "+" : ""}${x.delta} ${x.kind.toUpperCase()}${x.comp ? " <span class='ik-badge sub'>free</span>" : ""}</td><td class="ik-note">${esc(x.reason || "")}</td></tr>`).join("") || `<tr><td class="ik-note">No changes yet</td></tr>`}</tbody></table></div></div>
      </div></div>`;
  }

  function addHtml() {
    const i = (id, ph = "", t = "text", extra = "") => `<input class="ik-in" id="${id}" type="${t}" placeholder="${ph}" ${extra}>`;
    return `<form id="ptNew" style="border:1px solid var(--line);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:12px">
      <b>Sign up a partner firm</b>
      <span class="ik-note">The firm is approved straight away. They get an email with a link to choose their password and accept the partner terms; you can also copy the link and send it by WhatsApp.</span>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">
        ${lbl("Firm or practice name *", i("nFirm"))}
        ${lbl("Type *", `<select class="ik-in" id="nKind"><option value="">Choose…</option>${KINDS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select>`)}
        ${lbl("Licence number *", i("nLic", "e.g. R712345"))}
        ${lbl("Contact person *", i("nContact"))}
        ${lbl("Email (they sign in with it) *", i("nEmail", "name@firm.ca", "email"))}
        ${lbl("Phone", i("nPhone", "", "tel"))}
        ${lbl("City", i("nCity"))}
        ${lbl("Province", `<select class="ik-in" id="nProv"><option value="">Choose…</option>${PROV.map((x) => `<option>${x}</option>`).join("")}</select>`)}
        ${lbl("Website", i("nWeb", "https://"))}
        ${lbl("RCIC name on client emails", i("nRN", "default: contact person"))}
        ${lbl("RCIC licence (if not the firm's)", i("nRL", "default: licence above"))}
        ${lbl("Email for client messages", i("nNE", "default: sign-in email", "email"))}
      </div>
      <label class="ik-note" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="nComp"> <b>Complimentary firm:</b>&nbsp;every tool free for them ($0).</label>
      <div class="wpa-tbl"><table style="min-width:0"><thead><tr><th>Tool for this firm</th><th>Price per use ($)</th><th>Complimentary uses</th></tr></thead><tbody>
      ${TK().map((k) => { const st = D.std && D.std.credit[k]; return `<tr><td><b>${esc(D.tools[k].label)}</b><br><span class="ik-note">per ${esc(D.tools[k].unit)}${D.live && !D.live[k] ? " · coming to their portal" : ""}</span></td>
        <td><input class="ik-in" data-np="${k}" type="number" step="0.01" min="0" placeholder="${st === null || st === undefined ? "not offered" : "standard " + d2(st)}" style="width:150px"></td>
        <td><input class="ik-in" data-nf="${k}" type="number" min="0" max="1000" placeholder="0" style="width:100px"></td></tr>`; }).join("")}
      </tbody></table></div>
      <span class="ik-note">Empty price = the standard price (or not offered if there is none). <b>0</b> = free for this firm. Complimentary uses are free credits they use before paying.</span>
      ${lbl("Private note (only you see it)", `<textarea class="ik-in" id="nNote" rows="2" placeholder="e.g. referred by Gurdeep, agreed $8 per TR form"></textarea>`)}
      <label class="ik-note" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="nSend" checked> Email them the set-up link now</label>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="ik-btn" type="submit">Sign up firm</button><span class="ik-note" id="nMsg" style="color:#b3412e"></span></div></form>`;
  }
  function madeHtml() {
    const wa = `https://wa.me/?text=${encodeURIComponent(`Hi ${made.contact.split(" ")[0]}, your WorkerPool partner account for ${made.firm} is ready. Set your password here: ${made.link}`)}`;
    return `<div style="background:var(--accent-soft);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px">
      <b>${esc(made.title)}${made.emailed ? " · emailed to " + esc(made.email) + " ✓" : made.tried ? " · <span style='color:#b3412e'>email couldn't be sent, copy the link</span>" : ""}</b>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="ik-in" readonly id="ptMade" value="${esc(made.link)}" style="flex:1;min-width:240px">
        <button class="ik-btn" type="button" id="ptCopy">Copy link</button><a class="ik-btn g" href="${wa}" target="_blank" rel="noopener">WhatsApp</a><button class="ik-btn g" type="button" id="ptMadeX">Done</button></div>
      <span class="ik-note">The link works for 14 days and only once. They choose their password and accept the partner terms.</span></div>`;
  }

  function wire() {
    const $ = (s) => body.querySelector(s);
    const pcs = $("#pcSave"); if (pcs) pcs.onclick = async () => { try { await post("passcode-set", { current: $("#pcCur").value, passcode: $("#pcNew").value }); $("#pcMsg").textContent = "Saved ✓"; $("#pcCur").value = ""; $("#pcNew").value = ""; } catch (x) { $("#pcMsg").textContent = x.message; } };
    const sf = $("#ptStd"); if (sf) sf.onsubmit = async (e) => { e.preventDefault(); const credit = {}, monthly = {};
      body.querySelectorAll("[data-sc]").forEach((i) => credit[i.dataset.sc] = i.value); body.querySelectorAll("[data-sm]").forEach((i) => monthly[i.dataset.sm] = i.value);
      try { await post("prices", { credit, monthly }); D = await call("list"); draw(); const m = body.querySelector("#ptStdMsg"); if (m) m.textContent = "Saved ✓"; } catch (x) { $("#ptStdMsg").textContent = x.message; } };
    $("#ptAdd").onclick = () => { adding = !adding; draw(); if (adding) $("#nFirm").focus(); };
    const mx = $("#ptMadeX"); if (mx) mx.onclick = () => { made = null; draw(); };
    const cp = $("#ptCopy"); if (cp) cp.onclick = async () => { const v = $("#ptMade").value; try { await navigator.clipboard.writeText(v); } catch (e) { $("#ptMade").select(); document.execCommand("copy"); } cp.textContent = "Copied ✓"; setTimeout(() => cp.textContent = "Copy link", 1500); };
    const nc = $("#nComp"); if (nc) nc.onchange = () => body.querySelectorAll("[data-np]").forEach((x) => { x.value = nc.checked ? "0" : ""; x.disabled = nc.checked; });
    const nf = $("#ptNew"); if (nf) nf.onsubmit = async (e) => {
      e.preventDefault(); const v = (id) => $("#" + id).value.trim(), err = (t) => $("#nMsg").textContent = t;
      const b = { firm: v("nFirm"), kind: v("nKind"), licence: v("nLic"), contact: v("nContact"), email: v("nEmail").toLowerCase(), phone: v("nPhone"), city: v("nCity"), province: v("nProv"), website: v("nWeb"),
        note: v("nNote"), send: $("#nSend").checked,
        rcic_name: v("nRN"), rcic_licence: v("nRL"), notify_email: v("nNE").toLowerCase() };
      // every tool: its price (tr/pr in price_tr/pr, the rest in tool_prices) and complimentary uses
      const credit = {}, free = {};
      body.querySelectorAll("[data-np]").forEach((x) => { const k = x.dataset.np, val = $("#nComp").checked ? "0" : x.value.trim(); if (k === "tr" || k === "pr") b["price_" + k] = val; else if (val !== "") credit[k] = val; });
      body.querySelectorAll("[data-nf]").forEach((x) => { const k = x.dataset.nf, n = x.value.trim(); if (k === "tr" || k === "pr") b["free_" + k] = n; else if (n) free[k] = n; });
      if (Object.keys(credit).length) b.tool_prices = { credit }; b.free = free;
      if (!b.firm) return err("Enter the firm name."); if (!b.kind) return err("Choose the type."); if (!b.licence) return err("Enter the licence number.");
      if (!b.contact) return err("Enter the contact person."); if (!/^\S+@\S+\.\S+$/.test(b.email)) return err("Enter a valid email.");
      const btn = nf.querySelector('button[type="submit"]'); btn.disabled = true;
      try { const r = await post("create", b); made = { title: `${b.firm} is signed up and approved`, firm: b.firm, contact: b.contact, email: b.email, link: r.link, emailed: r.emailed, tried: b.send };
        adding = false; open = r.id; D = await call("list"); detail = await call("ledger?id=" + encodeURIComponent(open)); draw(); }
      catch (x) { btn.disabled = false; err(x.message); }
    };
    const qi = $("#ptQ"); qi.oninput = () => { q = qi.value; const pos = qi.selectionStart; draw(); const n = $("#ptQ"); n.focus(); n.setSelectionRange(pos, pos); };
    body.querySelectorAll("[data-p]").forEach((tr) => { const go = async () => { open = open === tr.dataset.p ? null : tr.dataset.p; detail = null; if (open) { try { detail = await call("ledger?id=" + encodeURIComponent(open)); } catch (e) {} } draw(); }; tr.onclick = go; tr.onkeydown = (e) => { if (e.key === "Enter") go(); }; });
    if (!open) return;
    const p = D.rows.find((x) => x.id === open), msg = (t) => $("#ptMsg").textContent = t;
    const refresh = async () => { D = await call("list"); detail = await call("ledger?id=" + encodeURIComponent(open)); draw(); };
    privacyBox(p); activityWire(p);
    const tp = $("#ptTP"); if (tp) tp.onsubmit = async (e) => { e.preventDefault(); const credit = {}, monthly = {};
      body.querySelectorAll("[data-fc]").forEach((i) => credit[i.dataset.fc] = i.value); body.querySelectorAll("[data-fm]").forEach((i) => monthly[i.dataset.fm] = i.value);
      try { await post("tool-prices", { id: open, credit, monthly }); await refresh(); msg("Prices saved ✓"); } catch (x) { msg(x.message); } };
    body.querySelectorAll("[data-pg]").forEach((b) => b.onclick = async () => { const k = b.dataset.pg, n = prompt(`Give ${p.firm} the ${D.plans_catalog[k].label} plan for how many months? (paid another way, or as a gift)`, "1"); if (!n) return;
      const note = prompt("Note (e.g. paid by e-Transfer, trial)", "") || ""; try { const r = await post("plan-grant", { id: open, plan: k, months: n, note }); await refresh(); msg(`Plan active until ${when(r.until)} ✓`); } catch (x) { msg(x.message); } });
    body.querySelectorAll("[data-pe]").forEach((b) => b.onclick = async () => { if (!confirm("End this plan? A Stripe plan cancels at the end of the month they paid for; a plan you gave ends now.")) return;
      try { await post("plan-end", { id: open, plan_id: b.dataset.pe }); await refresh(); msg("Plan ended ✓"); } catch (x) { msg(x.message); } });
    const dt = $("#ptDet"); if (dt) dt.onclick = async () => { try { const r = await post("details", { id: open, rcic_name: $("#ptRN").value, rcic_licence: $("#ptRL").value, notify_email: $("#ptNE").value }); await refresh(); msg(`Saved ✓ Client emails come from ${r.from_name}; messages go to ${r.inbox}.`); } catch (x) { msg(x.message); } };
    $("#ptGrant").onclick = async () => { const n = parseInt($("#ptN").value); if (!n) return msg("Enter a number."); try { await post("grant", { id: open, kind: $("#ptK").value, qty: n, note: $("#ptWhy").value, comp: $("#ptT").value === "comp", notify: $("#ptNotify").checked }); await refresh(); } catch (e) { msg(e.message); } };
    const sl = async (send) => { try { const r = await post("setup-link", { id: open, send }); made = { title: `New set-up link for ${p.firm}`, firm: p.firm, contact: p.contact || "", email: p.email, link: r.link, emailed: r.emailed, tried: send }; await refresh(); window.scrollTo({ top: 0, behavior: "smooth" }); } catch (x) { msg(x.message); } };
    const l1 = $("#ptLink"), l2 = $("#ptLinkSend"); if (l1) l1.onclick = () => sl(false); if (l2) l2.onclick = () => sl(true);
    $("#ptSaveNote").onclick = async () => { try { await post("status", { id: open, note: $("#ptNote").value }); msg("Saved ✓"); p.admin_note = $("#ptNote").value; } catch (e) { msg(e.message); } };
    const pz = $("#ptPause"); if (pz) pz.onclick = async () => { if (!confirm(`Pause ${p.firm}? They're signed out, their client links stop working and they can't create new ones. Forms already submitted stay.`)) return; await post("status", { id: open, status: "suspended" }); await refresh(); };
    const ap = $("#ptApprove"); if (ap) ap.onclick = async () => { if (!confirm(`Approve ${p.firm} (${p.licence})? They're emailed and can start buying credits and sending forms.`)) return; await post("status", { id: open, status: "active" }); await refresh(); };
    const dc = $("#ptDecline"); if (dc) dc.onclick = async () => { const reason = prompt(`Decline ${p.firm}? Optional reason to include in the email to them:`, ""); if (reason === null) return; await post("status", { id: open, status: "declined", reason }); await refresh(); };
    const rs = $("#ptResume"); if (rs) rs.onclick = async () => { await post("status", { id: open, status: "active" }); await refresh(); };
  }

  function label() { const t = document.getElementById("ptTab"); if (!t || !D) return; const n = D.rows.filter((p) => p.status === "pending").length; t.textContent = n ? `Partners (${n} to approve)` : "Partners"; t.style.fontWeight = n ? "700" : ""; }
  let bIv = null;
  async function badge(key) { if (key) KEY = key; if (!KEY) return; try { D = await call("list"); label(); } catch (e) {} if (!bIv) bIv = setInterval(() => { if (!document.hidden && !body) badge(); }, 60000); }
  // Console search: open this partner's details next time the tab draws.
  function focus(id) { open = id; detail = null; q = ""; }
  window.WPPartners = { load, badge, focus };
})();
try { const k = sessionStorage.getItem("wp_admin"); if (k) window.WPPartners.badge(k); } catch (e) {}
