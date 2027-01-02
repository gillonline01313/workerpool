/* Admin → WhatsApp & Telegram bot. Pick a Temporary form or a regular intake form, approve it, send the client the start link(s): the
   assistant then asks for each answer and document in chat and saves them on that form. Anything the client asks waits
   here for a reply you write or approve. Loaded by admin/index.html; API: functions/api/wabot/[[path]].js. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const STATE = { ready: "Waiting for client to start", active: "Collecting", paused: "Paused", finished: "Everything sent", stopped: "Client stopped", person: "No file code" };
  let KEY = "", body = null, openId = null, setup = false, L = null, bIv = 0, poll = 0, drafts = {}, N = { sel: "" };   // N: what's picked and typed under Start with a client
  const css = `
.wb{display:flex;flex-direction:column;gap:14px;max-width:900px}
.wb p{margin:0}.wb .m{color:var(--muted);font-size:.86rem}
.wb label{display:flex;flex-direction:column;gap:4px;font-size:.8rem;font-weight:600;color:var(--muted)}
.wb input,.wb select,.wb textarea{font:inherit;font-size:1rem;padding:10px 11px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg);width:100%;min-width:0;box-sizing:border-box}
.wb .wb-ck{flex-direction:row;align-items:flex-start;gap:10px;font-size:.92rem;font-weight:400;color:var(--fg);padding:8px 0;cursor:pointer}.wb .wb-ck input{width:20px;height:20px;flex:none;margin:1px 0 0;padding:0;accent-color:var(--accent)}.wb .wb-ck.d{padding-left:30px}.wb .wb-ck b{display:block}
.wb-g{border:1px solid var(--line);border-radius:12px;padding:0 12px}.wb-g summary{padding:12px 0;font-weight:700;cursor:pointer}.wb-g>div{border-top:1px solid var(--line);padding:4px 0}
.wb-own{display:flex;flex-direction:column;gap:8px;border:1px solid var(--line);border-radius:12px;padding:12px}.wb-own .wb-r{flex-wrap:nowrap}.wb-own .wb-r select{width:auto;flex:0 1 130px}
.wb-b{font:inherit;font-weight:600;font-size:.88rem;padding:10px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;text-decoration:none;display:inline-block}
.wb-b.g{background:var(--surface);color:var(--fg);border-color:var(--line)}.wb-b:disabled{opacity:.55}
.wb-r{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.wb-it{display:block;width:100%;text-align:left;font:inherit;color:var(--fg);background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px;cursor:pointer;margin-top:8px;overflow-wrap:anywhere}
.wb-it.n{border-color:var(--accent);background:var(--accent-soft)}
.wb-tag{font-size:.76rem;font-weight:700;border-radius:999px;padding:2px 9px;background:var(--accent-soft)}
.wb-chat{display:flex;flex-direction:column;gap:8px;max-height:55vh;overflow:auto;border:1px solid var(--line);border-radius:12px;padding:12px;background:var(--surface)}
.wb-m{max-width:82%;border-radius:12px;padding:8px 11px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.92rem;border:1px solid var(--line);align-self:flex-start}
.wb-m.out{align-self:flex-end;background:var(--accent-soft);border-color:transparent}.wb-m small{display:block;color:var(--muted);font-size:.74rem;margin-top:3px}
.wb-e{color:#b3412e;font-size:.88rem;min-height:1.2em}
.wb ol{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px;font-size:.92rem}.wb code{overflow-wrap:anywhere}`;
  const addCss = () => { if (!document.getElementById("wbCss")) { const s = document.createElement("style"); s.id = "wbCss"; s.textContent = css; document.head.appendChild(s); } };
  async function call(path, b) {
    const r = await fetch("/api/wabot/" + path, { method: b ? "POST" : "GET", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined }), j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Something went wrong. Try again."); return j;
  }
  const $ = (s) => body.querySelector(s), err = (e) => { const x = $("#wbErr"); if (x) x.textContent = e ? e.message || e : ""; };
  const run = (btn, fn) => async () => { err(""); btn.disabled = true; try { await fn(); } catch (e) { err(e); } btn.disabled = false; };
  async function copy(t, b) { try { await navigator.clipboard.writeText(t); const o = b.textContent; b.textContent = "Copied ✓"; setTimeout(() => (b.textContent = o), 1500); } catch (e) { prompt("Copy this:", t); } }

  async function badge(key) {
    if (key) KEY = key; const t = document.getElementById("wbTab"); if (!t || !KEY) return;
    try { const { n } = await call("badge"); t.textContent = n ? `WhatsApp & Telegram bot (${n})` : "WhatsApp & Telegram bot"; t.style.fontWeight = n ? "700" : ""; } catch (e) {}
    if (!bIv) bIv = setInterval(() => { if (!document.hidden) badge(); }, 60000);
  }
  async function load(key, el) {
    KEY = key; body = el; addCss();
    if (body.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && $(".wb")) return;   // the minute refresh never takes away what's being typed
    try { if (setup) await drawSetup(); else if (openId) await drawChat(); else await drawList(); } catch (e) { body.innerHTML = `<div class="wpa-empty">${esc(e.message)}</div>`; }
    badge();
  }
  const opts = (l, rows) => rows.length ? `<optgroup label="${esc(l)}">${rows.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("")}</optgroup>` : "";
  // A new temporary form made here: the same parts, quick picks and own questions as the Temporary forms tab (admin/quick.js).
  const QTYPES = [["t", "Short answer"], ["ta", "Long answer"], ["yn", "Yes / No"], ["d", "Date"], ["n", "Number"]];
  const typed = (L) => L.filter((x) => x.l.trim());
  function picker(f) {
    const P = f.parts, el = $("#wbPick"); if (!el) return;
    N.blocks = N.blocks || new Set(); N.docs = N.docs || new Set(); N.qs = N.qs || []; N.ds = N.ds || []; N.open = N.open || new Set();
    const picked = (b) => N.blocks.has(b.id) + b.docs.filter((d) => N.docs.has(d[0])).length;
    const total = () => { const n = N.blocks.size + N.docs.size + typed(N.qs).length + typed(N.ds).length; $("#wbN").textContent = n ? `${n} item${n === 1 ? "" : "s"} picked` : "Nothing picked yet"; };
    el.innerHTML = `<b>What do you need from them?</b><div class="wb-r">${P.presets.map((p, i) => `<button type="button" class="wb-b g" data-pre="${i}">+ ${esc(p[0])}</button>`).join("")}<button type="button" class="wb-b g" id="wbClr">Clear all</button></div>
      ${P.groups.map((g, i) => { const B = P.blocks.filter((b) => b.group === g), n = B.reduce((a, b) => a + picked(b), 0); return !B.length ? "" : `<details class="wb-g" data-g="${i}"${N.open.has(i) ? " open" : ""}><summary>${esc(g)}${n ? ` <span class="wb-tag">${n} picked</span>` : ""}</summary>${B.map((b) => `<div>
        ${b.asks ? `<label class="wb-ck"><input type="checkbox" data-blk="${esc(b.id)}"${N.blocks.has(b.id) ? " checked" : ""}><span><b>${esc(b.label)}</b>${b.h ? `<span class="m">${esc(b.h)}</span>` : ""}</span></label>` : `<b style="display:block;padding:8px 0 0">${esc(b.label)}</b>`}
        ${b.docs.map(([k, l]) => `<label class="wb-ck${b.asks ? " d" : ""}"><input type="checkbox" data-doc="${esc(k)}"${N.docs.has(k) ? " checked" : ""}><span>📎 ${esc(l)}</span></label>`).join("")}</div>`).join("")}</details>`; }).join("")}
      <div class="wb-own"><b>Your own questions</b>${N.qs.map((q, i) => `<div class="wb-r"><input data-q="${i}" value="${esc(q.l)}" aria-label="Question" placeholder="e.g. When do you plan to travel?"><select data-qt="${i}" aria-label="Answer type">${QTYPES.map(([v, l]) => `<option value="${v}"${q.t === v ? " selected" : ""}>${l}</option>`).join("")}</select><button type="button" class="wb-b g" data-qx="${i}" aria-label="Remove question">✕</button></div>`).join("")}<div><button type="button" class="wb-b g" id="wbAddQ">+ Add a question</button></div></div>
      <div class="wb-own"><b>Other documents</b>${N.ds.map((d, i) => `<div class="wb-r"><input data-d="${i}" value="${esc(d.l)}" aria-label="Document" placeholder="e.g. Job offer letter"><button type="button" class="wb-b g" data-dx="${i}" aria-label="Remove document">✕</button></div>`).join("")}<div><button type="button" class="wb-b g" id="wbAddD">+ Add a document</button></div></div>
      <p class="m" id="wbN" role="status"></p>`; total();
    const all = (s, fn) => el.querySelectorAll(s).forEach(fn), redo = (focus) => { N.made = ""; picker(f); const x = focus && $(focus); if (x) x.focus(); };
    all("details", (d) => (d.ontoggle = () => N.open[d.open ? "add" : "delete"](+d.dataset.g)));
    all("[data-blk]", (c) => (c.onchange = () => { const b = P.blocks.find((x) => x.id === c.dataset.blk);
      if (c.checked) { N.blocks.add(b.id); if (!b.docs.some((d) => N.docs.has(d[0]))) b.docs.forEach((d) => N.docs.add(d[0])); } else N.blocks.delete(b.id);   // first tick: ask for its documents too
      redo(`[data-blk="${b.id}"]`); }));
    all("[data-doc]", (c) => (c.onchange = () => { N.docs[c.checked ? "add" : "delete"](c.dataset.doc); redo(`[data-doc="${c.dataset.doc}"]`); }));
    all("[data-pre]", (b) => (b.onclick = () => { const p = P.presets[+b.dataset.pre]; p[1].forEach((x) => N.blocks.add(x)); p[2].forEach((x) => N.docs.add(x)); redo(`[data-pre="${b.dataset.pre}"]`); }));
    $("#wbClr").onclick = () => { N.blocks.clear(); N.docs.clear(); N.qs = []; N.ds = []; redo("#wbClr"); };
    $("#wbAddQ").onclick = () => { N.qs.push({ l: "", t: "t" }); redo(`[data-q="${N.qs.length - 1}"]`); };
    $("#wbAddD").onclick = () => { N.ds.push({ l: "" }); redo(`[data-d="${N.ds.length - 1}"]`); };
    all("[data-q]", (x) => (x.oninput = () => { N.made = ""; N.qs[+x.dataset.q].l = x.value; total(); })); all("[data-qt]", (x) => (x.onchange = () => { N.made = ""; N.qs[+x.dataset.qt].t = x.value; }));
    all("[data-d]", (x) => (x.oninput = () => { N.made = ""; N.ds[+x.dataset.d].l = x.value; total(); }));
    all("[data-qx]", (x) => (x.onclick = () => { N.qs.splice(+x.dataset.qx, 1); redo("#wbAddQ"); })); all("[data-dx]", (x) => (x.onclick = () => { N.ds.splice(+x.dataset.dx, 1); redo("#wbAddD"); }));
  }
  // Saves it as an ordinary Temporary form. N.made: if the chat step then fails, trying again doesn't make a second form.
  async function makeTemp() {
    if (N.made) return N.made;
    if (!(N.name || "").trim()) throw new Error("Type the client's name.");
    const questions = typed(N.qs), customDocs = typed(N.ds);
    if (!N.blocks.size && !N.docs.size && !questions.length && !customDocs.length) throw new Error("Tick at least one section or document, or add your own question.");
    const r = await fetch("/api/quick/admin/create", { method: "POST", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ name: N.name, email: N.email, phone: N.phone, rcic: N.rcic, days: 30, blocks: [...N.blocks], docs: [...N.docs], questions, customDocs }) }), j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Something went wrong. Try again.");
    return (N.made = j.id);
  }
  // Under the form list: what the picked kind of form still needs before the link can be made.
  function more(f) {
    const k = N.sel.split(":")[0], v = k === "v" ? f.invites.find((x) => x.code === N.sel.slice(2)) : null, el = $("#wbMore");
    const inp = (key, l, type) => `<label>${l}<input data-n="${key}" type="${type}" autocomplete="off" value="${esc(N[key] || "")}"></label>`;
    const rcic = `<label>RCIC<select data-n="rcic"><option value="">No RCIC (WorkerPool)</option>${f.rcics.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}${x.firm ? ", " + esc(x.firm) : ""}</option>`).join("")}</select></label>`;
    const fields = k === "temp" ? `${inp("name", "Client's full name", "text")}${inp("phone", "Phone (optional)", "tel")}${inp("email", "Client's email (optional)", "email")}${rcic}<div id="wbPick" style="display:flex;flex-direction:column;gap:10px"></div>` : k === "new" ? `<label>Form type<select data-n="f">${f.types.map((g) => opts(g.label, g.forms)).join("")}</select></label>${inp("name", "Client's full name", "text")}${inp("email", "Client's email (leave empty if none)", "email")}${inp("phone", "Phone with country code (needed if no email)", "tel")}${rcic}`
      : v ? (v.named ? "" : inp("name", "Client's full name", "text")) + (v.email ? "" : inp("email", "Client's email (leave empty if none)", "email") + inp("phone", "Phone with country code (needed if no email)", "tel")) : "";
    const note = k === "temp" ? "The assistant asks only for what you tick here. The form is also saved in the Temporary forms tab." : k === "q" ? "The assistant asks only for what you ticked on it." : `The assistant asks every question and required document that applies and isn't filled in yet. The client can skip any of them, and sees how much is done and left. Regular forms are long, so the client can stop and carry on any time.${k === "new" || (v && !v.email) ? " With an email, the client can also open the form on the website. With only a phone number, they fill it in by chat." : ""}`;
    el.innerHTML = `<p class="m" style="margin-top:8px">${note}</p>${fields ? `<div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">${fields}</div>` : ""}`;
    el.querySelectorAll("[data-n]").forEach((x) => { const key = x.dataset.n; if (x.tagName === "SELECT") { if (N[key] && [...x.options].some((o) => o.value === N[key])) x.value = N[key]; N[key] = x.value; } x.oninput = x.onchange = () => { N[key] = x.value; N.made = ""; }; });
    if (k === "temp") picker(f);
  }
  async function drawList() {
    const [l, f, s] = await Promise.all([call("list"), call("forms"), call("settings")]); L = l.rows;
    body.innerHTML = `<div class="wb"><div class="wpa-card"><h3>Start with a client</h3>
      ${s.ready || s.tg_bot ? `<p class="m" style="margin:4px 0 10px">Pick a temporary form or a regular intake form. Answers and documents are saved on that form.</p>
        <label>Form<select id="wbForm">${opts("Temporary forms", f.rows.map((r) => ["q:" + r.id, `${r.name}: ${r.title}`]))}${opts("Regular intake forms, started", f.intakes.map((r) => ["i:" + r.id, `${r.name}: ${r.title} (${r.progress}%)`]))}${opts("Regular intake forms, link sent but not started", f.invites.map((r) => ["v:" + r.code, `${r.name}: ${r.title}`]))}${opts("New", [["temp", "+ New temporary form"], ["new", "+ New regular intake form"]])}</select></label>
        <div id="wbMore"></div>
        <div class="wb-r" style="margin-top:10px"><button class="wb-b" id="wbMake" type="button">Approve and get link</button></div>`
        : `<p class="m" style="margin:4px 0 10px">Connect WhatsApp or Telegram first. Telegram is free and takes a few minutes.</p>`}
      <div class="wb-r" style="margin-top:10px"><button class="wb-b g" id="wbSet" type="button">Set up</button><span class="m">WhatsApp: ${s.ready ? "+" + esc(s.number) : "not connected"} · Telegram: ${s.tg_bot ? "@" + esc(s.tg_bot) : "not connected"}</span></div><div class="wb-e" id="wbErr" role="alert"></div></div>
      <div class="wpa-card"><h3>Chats</h3>${L.length ? L.map((c) => `<button type="button" class="wb-it${c.needs ? " n" : ""}" data-o="${c.id}"><div class="wb-r"><b>${esc(c.name || c.wa)}</b>${c.app ? `<span class="m">${c.app}</span>` : ""}<span class="wb-tag">${c.needs ? "Needs your reply" : esc(STATE[c.state] || c.state)}</span>${c.progress != null ? `<span class="m">${c.progress}% filled</span>` : ""}</div>
        ${c.title ? `<div class="m">${esc(c.title)}</div>` : ""}${c.last ? `<div class="m">${esc(String(c.last).slice(0, 110))}</div>` : ""}</button>`).join("") : `<p class="m">No chats yet.</p>`}</div></div>`;
    $("#wbSet").onclick = () => { setup = true; load(KEY, body); };
    const mk = $("#wbMake"), F = $("#wbForm"); if (mk) {
      if ([...F.options].some((o) => o.value === N.sel)) F.value = N.sel;
      F.onchange = () => { N = { sel: F.value };   // never one client's email on another's form
        err(""); more(f); }; N.sel = F.value; more(f);
      mk.onclick = run(mk, async () => {
        const [k, id] = [N.sel.split(":")[0], N.sel.slice(2)];
        const j = await call("create", k === "temp" ? { form: await makeTemp() } : k === "q" ? { form: id } : k === "i" ? { intake: id } : k === "v" ? { invite: id, name: N.name, email: N.email, phone: N.phone } : { new: { f: N.f, name: N.name, email: N.email, phone: N.phone, rcic: N.rcic } });
        N = { sel: "" }; openId = j.id; await drawChat(); });
    }
    body.querySelectorAll("[data-o]").forEach((b) => (b.onclick = () => { openId = b.dataset.o; load(KEY, body); }));
  }
  async function drawChat() {
    const id = openId, { row: c, msgs } = await call("chat?id=" + encodeURIComponent(id)); if (id !== openId) return;
    const d = drafts[id] || (drafts[id] = { t: "", dir: "" });
    body.innerHTML = `<div class="wb"><div><button class="wb-b g" id="wbBack" type="button">← All chats</button></div>
      <div class="wpa-card"><h3>${esc(c.name || c.wa)}</h3><p class="m">${esc([STATE[c.state], c.app, c.title, c.progress != null ? c.progress + "% filled" : "", c.rcic ? "RCIC: " + c.rcic : ""].filter(Boolean).join(" · "))}</p>
        <div class="wb-r" style="margin-top:10px">${c.form_id ? `<a class="wb-b g" href="/admin/#${c.kind === "intake" ? "intake" : "quick"}=${esc(c.form_id)}" target="_blank" rel="noopener">Open answers and files</a>` : ""}
          ${c.state === "active" ? `<button class="wb-b g" data-to="paused" type="button">Pause assistant</button>` : ""}${c.state === "paused" ? `<button class="wb-b g" data-to="active" type="button">Resume assistant</button>` : ""}
          ${c.needs ? `<button class="wb-b g" id="wbSeen" type="button">No reply needed</button>` : ""}<button class="wb-b g" id="wbDel" type="button">Delete chat</button></div>
        ${c.phone_only ? `<p class="m" style="margin-top:12px">No email: this form is kept under ${esc(c.phone_only)}. Nothing can be emailed to this client, and they can't open the form on the website, until you add one.</p>
        <label style="margin-top:8px">Add the client's email<input id="wbEm" type="email" autocomplete="off"></label><div class="wb-r" style="margin-top:8px"><button class="wb-b g" id="wbEmGo" type="button">Save email</button></div>` : ""}</div>
      ${c.state === "ready" && c.start ? `<div class="wpa-card"><h3>Send this to ${esc(String(c.name).split(/\s+/)[0])}</h3><p class="m" style="margin:4px 0 10px">The assistant starts when the client opens a link and presses ${c.start.wa ? c.start.tg ? "send (WhatsApp) or Start (Telegram)" : "send" : "Start"}.</p>
        <textarea readonly rows="${c.start.wa && c.start.tg ? 9 : 4}" aria-label="Message for the client">${esc(c.start.message)}</textarea><div class="wb-r" style="margin-top:10px"><button class="wb-b" id="wbCopy" type="button">Copy message</button></div></div>` : ""}
      ${msgs.length ? `<div class="wb-chat" id="wbLog" tabindex="0" aria-label="Messages">${msgs.map((m) => `<div class="wb-m ${m.dir}">${m.file ? "📎 File" + (m.text ? "\n" : "") : ""}${esc(m.text)}<small>${m.dir === "out" ? (m.who === "admin" ? "You" : "Assistant") + " · " : ""}${when(m.at)}${/^failed/.test(m.status) ? " · Not delivered: " + esc(m.status.slice(8)) : /^saved: /.test(m.status) ? " · Saved on the form: " + esc(m.status.slice(7)) : ""}</small></div>`).join("")}</div>` : ""}
      ${c.wa && c.state !== "stopped" ? `<div class="wpa-card"><h3>Reply</h3>${c.open ? `<label style="margin-top:8px">Tell it what to say (optional)<input id="wbDir" value="${esc(d.dir)}" placeholder="e.g. We file by Friday once the bank statement arrives"></label>
        <div class="wb-r" style="margin:8px 0"><button class="wb-b g" id="wbSug" type="button">Draft a reply</button><span class="m">Drafts can be wrong. Check before sending.</span></div>
        <label>Message to the client<textarea id="wbText" rows="4">${esc(d.t)}</textarea></label><div class="wb-r" style="margin-top:8px"><button class="wb-b" id="wbSend" type="button">Approve and send</button></div>`
        : `<p class="m">WhatsApp only allows a reply within 24 hours of the client's last message. Contact them another way, or ask them to message this number again.</p>`}</div>` : ""}<div class="wb-e" id="wbErr" role="alert"></div></div>`;
    const log = $("#wbLog"); if (log) log.scrollTop = log.scrollHeight;
    $("#wbBack").onclick = () => { openId = null; load(KEY, body); };
    body.querySelectorAll("[data-to]").forEach((b) => (b.onclick = run(b, async () => { await call("state", { id, to: b.dataset.to }); await drawChat(); })));
    const on = (s, fn) => { const b = $(s); if (b) b.onclick = run(b, () => fn(b)); };
    on("#wbEmGo", async () => { await call("email", { id, email: $("#wbEm").value.trim() }); await drawChat(); });
    on("#wbSeen", async () => { await call("seen", { id }); await drawChat(); badge(); });
    on("#wbDel", async () => { if (!confirm("Delete this chat? The answers and files on the form stay.")) return; await call("delete", { id }); openId = null; await drawList(); badge(); });
    on("#wbCopy", (b) => copy(c.start.message, b));
    const T = $("#wbText"), D = $("#wbDir"); if (T) { T.oninput = () => (d.t = T.value); D.oninput = () => (d.dir = D.value); }
    on("#wbSug", async (b) => { b.textContent = "Drafting…"; try { d.t = T.value = (await call("suggest", { id, direction: D.value })).text; } finally { b.textContent = "Draft a reply"; } });
    on("#wbSend", async () => { await call("reply", { id, text: T.value }); delete drafts[id]; await drawChat(); badge(); });
    clearTimeout(poll); poll = setTimeout(() => { if (openId === id && !setup && body.isConnected && $("#wbLog") && !document.hidden) load(KEY, body); }, 20000);
  }
  async function drawSetup() {
    const s = await call("settings");
    body.innerHTML = `<div class="wb"><div><button class="wb-b g" id="wbBack" type="button">← All chats</button></div>
      <div class="wpa-card"><h3>Set up Telegram</h3><p class="m" style="margin:4px 0 12px">Free. Make a new bot for clients, not the one that sends your alerts.</p><ol>
      <li>In Telegram, open <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> and send <code>/newbot</code>.</li>
      <li>Give it a name clients will recognise, such as WorkerPool Canada, and a username ending in <code>bot</code>.</li>
      <li>Copy the token BotFather sends you, paste it here and press Connect.
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:8px"><label>Bot token<input id="wbTg" type="password" autocomplete="off" placeholder="${s.tg_bot ? "Connected. Paste a new one to change it" : ""}"></label>
        <div class="wb-r"><button class="wb-b" id="wbTgGo" type="button">Connect</button>${s.tg_bot ? `<button class="wb-b g" id="wbTgOff" type="button">Disconnect</button>` : ""}<span class="m" id="wbTgOk">${s.tg_bot ? "Connected: @" + esc(s.tg_bot) : ""}</span></div><div class="wb-e" id="wbTgErr" role="alert"></div></div></li></ol></div>
      <div class="wpa-card"><h3>Set up WhatsApp</h3>
      <p class="m" style="margin:4px 0 12px">Use a phone number that isn't already on the ordinary WhatsApp app.</p><ol>
      <li>At <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener">developers.facebook.com/apps</a>, create a business app, add WhatsApp, and add your phone number.</li>
      <li>In Meta Business settings → System users, create a permanent token with the permissions <code>whatsapp_business_messaging</code> and <code>whatsapp_business_management</code>.</li>
      <li>Paste the token, the Phone number ID (WhatsApp → API Setup) and the App secret (App settings → Basic) here, then press Save.
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:8px"><label>Access token<input id="wbTok" type="password" autocomplete="off" placeholder="${s.has.token ? "Saved. Leave empty to keep it" : ""}"></label>
        <label>Phone number ID<input id="wbPid" inputmode="numeric" autocomplete="off" value="${esc(s.phone_id)}"></label><label>App secret<input id="wbSec" type="password" autocomplete="off" placeholder="${s.has.secret ? "Saved. Leave empty to keep it" : ""}"></label>
        <div class="wb-r"><button class="wb-b" id="wbSave" type="button">Save</button><span class="m" id="wbOk">${s.ready ? "Connected: +" + esc(s.number) : ""}</span></div><div class="wb-e" id="wbErr" role="alert"></div></div></li>
      <li>In WhatsApp → Configuration → Webhook, enter this address and code, then subscribe to <b>messages</b>.<br><code>${esc(s.hook)}</code> <button class="wb-b g" id="wbC1" type="button">Copy address</button><br><code>${esc(s.verify)}</code> <button class="wb-b g" id="wbC2" type="button">Copy code</button></li></ol></div></div>`;
    $("#wbBack").onclick = () => { setup = false; load(KEY, body); };
    $("#wbC1").onclick = (e) => copy(s.hook, e.target); $("#wbC2").onclick = (e) => copy(s.verify, e.target);
    const tg = (btn, fn) => { if (btn) btn.onclick = async () => { const e = $("#wbTgErr"); e.textContent = ""; btn.disabled = true; try { await fn(); } catch (x) { e.textContent = x.message; } btn.disabled = false; }; };
    tg($("#wbTgGo"), async () => { const j = await call("telegram", { token: $("#wbTg").value.trim() }); $("#wbTg").value = ""; $("#wbTgOk").textContent = `Connected: @${j.bot}`; });
    tg($("#wbTgOff"), async () => { if (!confirm("Disconnect the Telegram bot? Clients using it will get no more answers.")) return; await call("telegram", { off: true }); await drawSetup(); });
    const b = $("#wbSave"); b.onclick = run(b, async () => { const j = await call("settings", { token: $("#wbTok").value.trim(), phone_id: $("#wbPid").value.trim(), secret: $("#wbSec").value.trim() }); $("#wbTok").value = $("#wbSec").value = ""; $("#wbOk").textContent = `Connected: ${j.number}${j.name ? " (" + j.name + ")" : ""}`; });
  }
  window.WPWabot = { load, badge, leave: () => { openId = null; setup = false; L = null; drafts = {}; clearTimeout(poll); }, focus: (id) => { openId = id; setup = false; } };
})();
