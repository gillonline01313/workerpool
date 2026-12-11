/* Partner portal → CRM & Calls. Scoped to the signed-in firm. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const day = (t) => t ? new Date(t).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" }) : "–";
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  let root = null, D = null, open = null, item = null, timer = null, call = null, callFor = "";
  const $ = (s) => root && root.querySelector(s);
  async function api(path, body) {
    const r = await fetch("/api/pcrm/" + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new Error("auth");
    if (!r.ok || j.ok === false) throw new Error(j.error || "Request failed");
    return j;
  }
  async function raw(path, body) {
    const r = await fetch("/api/pcrm/" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return r.json().catch(() => ({ ok: false, error: "Network problem." }));
  }
  function stop() { clearInterval(timer); timer = null; }
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); } catch (e) { prompt("Copy this link:", text); return; }
    if (btn) { const l = btn.textContent; btn.textContent = "Copied"; setTimeout(() => { btn.textContent = l; }, 1200); }
  }

  async function mount(el) {
    root = el; stop();
    if (!document.getElementById("pcrmCss")) {
      const s = document.createElement("style"); s.id = "pcrmCss";
      s.textContent = `.pcrm{display:flex;flex-direction:column;gap:14px}.pcrm .hit{cursor:pointer}.pcrm .hit:hover{background:var(--accent-soft)}
.pcrm .tl{display:flex;flex-direction:column}.pcrm .ev{padding:8px 0;border-bottom:1px solid var(--line)}.pcrm .ev b{font-size:.86rem}
.pcrm .ev .d{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.9rem}.pcrm .dayh{font-size:.72rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin-top:10px}
.pcrm .chat{border:1px solid var(--line);border-radius:12px;background:var(--field);max-height:260px;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:6px}
.pcrm .chat .m{max-width:85%;padding:6px 10px;border-radius:12px;font-size:.86rem;white-space:pre-wrap}.pcrm .chat .m.c{align-self:flex-start;background:var(--surface);border:1px solid var(--line)}
.pcrm .chat .m.a{align-self:flex-end;background:var(--accent);color:var(--accent-fg)}.pcrm .chat .m.s{align-self:center;color:var(--muted);font-size:.78rem}
.pcrm .addon{background:#efe7da;border-radius:14px;padding:14px 16px}.pcrm-call{position:fixed;right:16px;bottom:16px;z-index:40;width:280px;background:#2c5a54;color:#fff;border-radius:16px;padding:14px;box-shadow:0 12px 40px rgba(0,0,0,.3)}
.pcrm-call button{font:inherit;font-weight:700;border:0;border-radius:999px;padding:8px 12px;cursor:pointer}
@media (prefers-color-scheme:dark){.pcrm .addon{background:#3a3228;color:var(--fg)}}`;
      document.head.appendChild(s);
    }
    try { D = await api("list"); } catch (e) { root.innerHTML = `<div class="card"><p class="err">${esc(e.message === "auth" ? "Sign in again." : e.message)}</p></div>`; return; }
    if (open) { try { item = await api("item?id=" + encodeURIComponent(open)); } catch (e) { open = null; item = null; } }
    open ? drawItem() : drawList();
    hear(D.ring);
  }
  function leave() { stop(); open = null; item = null; if (call && call.state !== "idle" && call.hangup) call.hangup(); const p = document.getElementById("pcrmCall"); if (p) p.remove(); }

  function phoneCard() {
    const n = D.number, req = D.request;
    if (n && n.status === "active") return `<div class="card addon"><h2>Your Canadian number</h2><p style="margin:0;font-size:1.35rem;font-family:var(--display)"><b>${esc(n.phone_number)}</b></p>
      <p class="muted" style="margin:0">Calls and texts to this number are logged on the contact's timeline and ring ${esc(n.forward_to || "the number you set")}.</p>
      <form id="phSave" class="grid"><label class="f">Forward calls to<input name="forward_to" value="${esc(n.forward_to || "")}" required></label>
        <label class="f">Greeting<input name="greeting_text" value="${esc(n.greeting_text || "")}" maxlength="500"></label>
        <div class="f full row"><button class="btn sm" type="submit">Save</button><span class="err" id="phErr"></span></div></form></div>`;
    const waiting = req && req.status === "open";
    return `<div class="card addon"><h2>Dedicated Canadian phone number</h2>
      <p style="margin:0">Optional add-on. A real local number that logs calls and texts into this CRM and forwards to your phone. Requesting it does not place an order or charge you. WorkerPool assigns the number after you arrange payment.</p>
      ${waiting ? `<p class="note" style="margin:0">Request received for area code ${esc(req.area_code)}, forwarding to ${esc(req.forward_to)}. We'll email you when the number is active.</p>` : `<form id="phReq" class="grid"><label class="f">Preferred area code<input name="area_code" inputmode="numeric" maxlength="3" placeholder="403" required></label>
        <label class="f">Forward calls to<input name="forward_to" type="tel" placeholder="Your mobile or office" required></label>
        <label class="f full">Note (optional)<input name="note" maxlength="500" placeholder="City or anything we should know"></label>
        <div class="f full"><button class="btn" type="submit">Request dedicated number</button><span class="err" id="phErr"></span></div></form>`}</div>`;
  }
  function linkCard() {
    return `<div class="card"><div class="row sp"><h2>Public consultation link</h2></div>
      <p class="muted" style="margin:0">Share this with a prospective client. They enter their name and phone, then they can chat or call you in the browser. Their number is filed only in your CRM.</p>
      <div class="url"><input readonly value="${esc(D.url || "")}" id="consultUrl"><button class="btn sm" type="button" id="copyConsult">Copy link</button></div></div>`;
  }
  function drawList() {
    stop();
    const q = ($("#q") && $("#q").value || "").trim().toLowerCase();
    root.innerHTML = `<div class="pcrm">${linkCard()}${phoneCard()}
      <div class="card"><div class="row sp"><h2>Contacts</h2><button class="btn sm" type="button" id="newC">+ Add a person</button></div>
        <input id="q" type="search" placeholder="Search name, phone, email" value="${esc(q)}">
        <div id="addBox"></div>
        <div class="tbl"><table><thead><tr><th>Name</th><th>Phone</th><th>Last</th><th>Status</th></tr></thead><tbody id="rows"></tbody></table></div></div></div>`;
    paintRows(q);
    $("#copyConsult").onclick = (e) => copy(D.url, e.target);
    $("#q").oninput = () => paintRows($("#q").value.trim().toLowerCase());
    $("#newC").onclick = () => { $("#addBox").innerHTML = addForm(); wireAdd(); };
    wirePhone();
    hear(D.ring);
    timer = setInterval(async () => { try { const j = await api("list"); hear(j.ring); } catch (e) { if (e.message === "auth") stop(); } }, 5000);
  }
  function paintRows(q) {
    const rows = (D.rows || []).filter((r) => !q || [r.name, r.phone, r.email, r.service].some((v) => String(v || "").toLowerCase().includes(q)));
    $("#rows").innerHTML = rows.length ? rows.map((r) => `<tr class="hit" data-id="${esc(r.id)}"><td><b>${esc(r.name || "(no name)")}</b></td><td>${esc(r.phone || r.email || "–")}</td><td>${when(r.last_at)}</td><td>${esc((D.statuses && D.statuses[r.status]) || r.status || "")}</td></tr>`).join("") : `<tr><td colspan="4" class="muted">No contacts yet. Add someone, or share your consultation link.</td></tr>`;
    root.querySelectorAll("tr[data-id]").forEach((tr) => tr.onclick = () => openContact(tr.dataset.id));
  }
  function addForm() {
    const ch = (D.channels || ["Phone call"]).map((c) => `<option>${esc(c)}</option>`).join("");
    return `<form id="addF" class="grid" style="margin-top:8px"><label class="f">Name<input name="name" required></label><label class="f">Phone<input name="phone" type="tel" required></label>
      <label class="f">Email<input name="email" type="email"></label><label class="f">Channel<select name="channel">${ch}</select></label>
      <label class="f full">What did they ask?<textarea name="detail" required></textarea></label>
      <div class="f full row"><button class="btn sm" type="submit">Save</button><button class="btn ghost sm" type="button" id="addX">Cancel</button><span class="err" id="addErr"></span></div></form>`;
  }
  function wireAdd() {
    $("#addX").onclick = () => { $("#addBox").innerHTML = ""; };
    $("#addF").onsubmit = async (e) => {
      e.preventDefault(); const b = Object.fromEntries(new FormData(e.target));
      try { const j = await api("capture", b); D = await api("list"); openContact(j.id); } catch (err) { $("#addErr").textContent = err.message; }
    };
  }
  function wirePhone() {
    const req = $("#phReq"); if (req) req.onsubmit = async (e) => { e.preventDefault(); try { await api("phone-request", Object.fromEntries(new FormData(req))); D = await api("list"); drawList(); } catch (err) { $("#phErr").textContent = err.message; } };
    const save = $("#phSave"); if (save) save.onsubmit = async (e) => { e.preventDefault(); try { await api("phone-save", Object.fromEntries(new FormData(save))); const err = $("#phErr"); if (err) err.textContent = "Saved."; } catch (err) { $("#phErr").textContent = err.message; } };
  }
  async function openContact(id) {
    open = id; stop();
    try { item = await api("item?id=" + encodeURIComponent(id)); } catch (e) { root.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p></div>`; return; }
    drawItem();
  }
  function drawItem() {
    const c = item.contact, ev = item.events || [];
    let last = "", tl = "";
    for (const e of ev) { const d = day(e.at); if (d !== last) { tl += `<div class="dayh">${esc(d)}</div>`; last = d; } tl += `<div class="ev"><b>${esc(e.type)}</b>${e.channel ? ` · ${esc(e.channel)}` : ""} · ${when(e.at)}<div class="d">${esc(e.detail || "")}</div></div>`; }
    const st = Object.entries(item.statuses || {}).map(([k, l]) => `<option value="${k}"${c.status === k ? " selected" : ""}>${esc(l)}</option>`).join("");
    root.innerHTML = `<div class="pcrm"><div class="row"><button class="btn ghost sm" type="button" id="back">← All contacts</button></div>
      <div class="card"><div class="row sp"><div><h2>${esc(c.name || "(no name)")}</h2><p class="muted" style="margin:0">${esc([c.phone, c.email, c.location].filter(Boolean).join(" · ") || "No details yet")}</p></div>
        <select id="st">${st}</select></div>
        <div class="row"><button class="btn sm" type="button" id="mk">${item.chat ? "Copy chat & call link" : "Create / copy chat & call link"}</button><button class="btn sm" type="button" id="dial" ${item.chat ? "" : "disabled"}>Call</button></div>
        <div class="url" id="linkBox">${item.chat ? `<input readonly value="${esc(item.chat.link)}">` : ""}</div>
        <div class="chat" id="msgs"></div>
        <form class="row" id="reply"><input id="text" placeholder="Reply in the chat" style="flex:1" maxlength="4000"><button class="btn sm" type="submit">Send</button></form>
        <form id="noteF"><label class="f">Document call / discussion<textarea name="detail" rows="3" placeholder="What was said and the next step"></textarea></label>
          <div class="row"><select name="type"><option value="call">Call</option><option value="note">Discussion note</option></select><button class="btn sm" type="submit">Save to timeline</button><span class="err" id="noteErr"></span></div></form>
        <div class="err" id="chatErr"></div></div>
      <div class="card"><h2>Timeline</h2><div class="tl">${tl || `<p class="muted" style="margin:0">Nothing yet.</p>`}</div></div></div>`;
    $("#back").onclick = () => { open = null; item = null; stop(); drawList(); };
    $("#st").onchange = async () => { try { await api("update", { id: c.id, status: $("#st").value }); } catch (e) { $("#chatErr").textContent = e.message; } };
    $("#mk").onclick = async (e) => { try { const j = await api("chat-link", { id: c.id }); item.chat = j.chat; await copy(j.chat.link, e.target); drawItem(); } catch (err) { $("#chatErr").textContent = err.message; } };
    $("#dial").onclick = () => startCall(c.id);
    $("#reply").onsubmit = async (e) => { e.preventDefault(); const t = $("#text"), text = t.value.trim(); if (!text) return; t.value = ""; try { await api("send", { id: c.id, body: text }); await pull(); } catch (err) { $("#chatErr").textContent = err.message; } };
    $("#noteF").onsubmit = async (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); b.id = c.id; try { await api("event", b); e.target.detail.value = ""; await openContact(c.id); } catch (err) { $("#noteErr").textContent = err.message; } };
    if (!item.chat) $("#msgs").innerHTML = `<div class="m s">Create a link to chat and call from here.</div>`;
    pull(); timer = setInterval(pull, 4000);
  }
  async function pull() {
    if (!open) return stop();
    try {
      const j = await api("thread?id=" + encodeURIComponent(open) + "&after=0");
      const box = $("#msgs"); if (!box) return;
      const list = j.messages || [];
      box.innerHTML = list.length ? list.map((m) => m.kind === "call" ? `<div class="m s">📞 ${esc(m.body)}</div>` : `<div class="m ${m.sender === "admin" ? "a" : "c"}">${esc(m.kind === "file" ? "📎 " + (m.file_name || "File") : m.kind === "voice" ? "Voice note" : m.body)}</div>`).join("") : `<div class="m s">No messages yet.</div>`;
      box.scrollTop = box.scrollHeight;
      if (j.ring) hear(j.ring);
      if (call && j.call) call.observe(j.call, open);
    } catch (e) { if (e.message === "auth") stop(); }
  }
  function hear(ring) {
    if (!window.WPMedia) return;
    if (!ring || !ring.length) { if (call && call.state === "incoming") call.observe(null, ""); return; }
    if (call && call.state !== "idle" && call.state !== "incoming") return;
    const r = ring[0];
    ensureCall();
    call.observe({ id: r.id, state: "ringing", caller: "client", offer: r.offer }, r.link_id);
  }
  function ensureCall() {
    if (call || !window.WPMedia) return;
    const audio = document.createElement("audio"); audio.autoplay = true; audio.setAttribute("playsinline", ""); document.body.appendChild(audio);
    call = new WPMedia.Call({
      post: (b) => raw("call", { id: callFor || "", link: call && call.ctx && call.ctx !== callFor ? call.ctx : "", call: b.id, action: b.action, sdp: b.sdp }),
      poll: (cid) => api("call?id=" + encodeURIComponent(callFor || "") + "&cid=" + encodeURIComponent(cid) + "&link=" + encodeURIComponent(call && call.ctx && call.ctx !== callFor ? call.ctx : "")).then((j) => j.call),
      ice: () => api("ice?id=" + encodeURIComponent(callFor || open || "x")).then((j) => j.iceServers),
      audioEl: audio,
      onChange: (st, info) => showCall(st, info),
    });
  }
  function startCall(contactId) {
    if (!window.WPMedia || !WPMedia.canCall) { const el = $("#chatErr"); if (el) el.textContent = "This browser can't make calls. Try Chrome or Safari."; return; }
    callFor = contactId; ensureCall(); call.start(contactId);
  }
  function showCall(st, info) {
    let box = document.getElementById("pcrmCall");
    if (st === "idle") { if (box) box.remove(); return; }
    if (!box) { box = document.createElement("div"); box.id = "pcrmCall"; box.className = "pcrm-call"; document.body.appendChild(box); }
    const who = (info && info.note) || (st === "incoming" ? "Incoming call" : st === "active" ? "On a call" : "Calling…");
    box.innerHTML = `<b>${esc(who)}</b><div class="row" style="margin-top:10px">${st === "incoming" ? `<button type="button" id="pcYes" style="background:#2f9e5b;color:#fff">Answer</button><button type="button" id="pcNo" style="background:#d64541;color:#fff">Decline</button>` : `<button type="button" id="pcEnd" style="background:#d64541;color:#fff">End</button>`}</div>`;
    const yes = box.querySelector("#pcYes"), no = box.querySelector("#pcNo"), end = box.querySelector("#pcEnd");
    if (yes) yes.onclick = () => call.accept();
    if (no) no.onclick = () => call.decline();
    if (end) end.onclick = () => call.hangup();
  }
  window.WPPartnerCrm = { mount, leave };
})();
