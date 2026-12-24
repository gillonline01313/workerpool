/* Admin → Intake forms: use a client's recent file for another application (server: functions/_intake_copy.js).
   WPIntakeCopy.offer(el, rows, to)  the question on an opened form or in the new-link box: copy, or start fresh
   WPIntakeCopy.open({ from, to, f }) the copy window: what goes across, what is left out and why, what the client still has to give */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const n1 = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const ago = (d) => (d < 1 ? "today" : d < 14 ? n1(d, "day") + " ago" : d < 60 ? Math.round(d / 7) + " weeks ago" : Math.round(d / 30.4) + " months ago");
  let H = null;   // { C, post, copy, openItem, rcics() } from admin/intake.js
  const css = `.ikc{width:min(720px,calc(100vw - 16px));max-width:none;max-height:calc(100dvh - 24px);padding:0;border:1px solid var(--line);border-radius:16px;background:var(--surface);color:var(--fg)}
.ikc::backdrop{background:rgba(0,0,0,.45)}.ikc-in{padding:18px;display:flex;flex-direction:column;gap:14px}.ikc h3,.ikc h4{margin:0}.ikc h4{font-size:.95rem}
.ikc-r{display:grid;grid-template-columns:22px 1fr;gap:4px 10px;padding:9px 0;border-top:1px solid var(--line);align-items:start;cursor:pointer;font-size:.9rem}.ikc-r input{width:18px;height:18px;margin:1px 0 0}
.ikc-r small{display:block;color:var(--muted);overflow-wrap:anywhere}.ikc-r small.w{color:#b45309}.ikc ul{margin:4px 0 0;padding-left:20px;font-size:.88rem}.ikc summary{cursor:pointer;font-weight:600;font-size:.88rem}
.ikc-need{border:1px solid var(--line);border-left:4px solid #b45309;border-radius:10px;padding:12px 14px}.ikc-ft{position:sticky;bottom:0;background:var(--surface);border-top:1px solid var(--line);padding:12px 18px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ikc-of{border-left:4px solid var(--accent)}.ikc-of p{margin:4px 0 10px}`;
  function addCss() { if (document.getElementById("ikcCss")) return; const s = document.createElement("style"); s.id = "ikcCss"; s.textContent = css; document.head.appendChild(s); }

  function offer(el, rows, o) {
    addCss(); if (!el) return;
    if (!rows || !rows.length) { el.innerHTML = ""; return; }
    el.innerHTML = `<div class="wpa-card wide ikc-of"><h3>Copy this client's recent file?</h3>
      <p class="ik-note">${rows.length === 1 ? "They have a file from the last 6 months." : `They have ${rows.length} files from the last 6 months.`} You can copy the answers and documents, and ask only for what's missing. If a lot has changed, say no.</p>
      ${rows.map((r) => `<div class="ik-doc"><div class="n"><b>${esc(r.form)}</b><div class="ik-note">${esc(r.name || "(name not entered)")} · ${r.status === "submitted" ? "submitted" : `not submitted, ${r.progress}% filled`} · ${ago(r.days)} · ${r.destroyed ? "documents already destroyed, answers only" : n1(r.files, "document")}</div></div>
        <div class="ik-acts"><button class="ik-btn" type="button" data-cpy="${esc(r.id)}">Yes, see what copies</button></div></div>`).join("")}
      <div class="ik-acts" style="margin-top:10px"><button class="ik-btn g" type="button" data-cpn>No, start fresh</button><span class="ik-note" data-cpm role="status"></span></div></div>`;
    el.querySelectorAll("[data-cpy]").forEach((b) => b.onclick = () => open({ from: b.dataset.cpy, to: o.to, f: o.f, rcic: o.rcic }));
    el.querySelector("[data-cpn]").onclick = async () => { try { await o.no(); el.innerHTML = ""; } catch (e) { el.querySelector("[data-cpm]").textContent = e.message; } };
  }

  async function open(q) {
    addCss();
    const d = document.createElement("dialog"); d.className = "ikc"; d.setAttribute("aria-label", "Copy a client's file"); document.body.appendChild(d);
    d.addEventListener("close", () => d.remove()); d.showModal();
    let P = null, seq = 0, busy = false, email = true, rcic = q.rcic, R = []; const $ = (s) => d.querySelector(s);
    try { R = await H.rcics(); } catch (e) {}
    const opts = H.C.CATALOG.map((c) => c.groups.map((g) => { const f = g.forms.filter((x) => H.C.FORMS[x.key]); return f.length ? `<optgroup label="${esc(c.label.replace(" applications", "") + " · " + g.label)}">${f.map((x) => `<option value="${esc(x.key)}"${x.key === q.f ? " selected" : ""}>${esc(H.C.FORMS[x.key].name)}</option>`).join("")}</optgroup>` : ""; }).join("")).join("");
    const pick = () => ({ secs: [...d.querySelectorAll("[data-cs]:checked")].map((x) => x.dataset.cs), docs: [...d.querySelectorAll("[data-cd]:checked")].map((x) => x.dataset.cd) });
    const say = (t) => { const m = $("#ikcMsg"); if (m) m.textContent = t || ""; };
    async function plan(sel) {
      const my = ++seq;
      try { const j = await H.post("copy-plan", { from: q.from, to: q.to, f: q.f, ...(sel || {}) }); if (my !== seq) return; P = j; draw(); } catch (e) { if (my === seq) { if (P) say(e.message); else draw(e.message); } }
    }
    function draw(err) {
      const top = d.scrollTop, open1 = [...d.querySelectorAll("details")].map((x) => x.open);
      const chooser = q.to ? "" : `<label class="ik-note" style="display:flex;flex-direction:column;gap:4px;font-weight:600">New application<select class="ik-in" id="ikcF"><option value="">Choose the form…</option>${opts}</select></label>`;
      const S = P && new Set(P.picked.secs), D = P && new Set(P.picked.docs);
      d.innerHTML = `<div class="ikc-in"><div class="ik-top"><h3>Use this file for another application</h3><button class="dl" type="button" id="ikcX">Close</button></div>
        ${P ? `<div class="ik-note">From <b>${esc(P.from.form)}</b> · ${esc(P.from.name || "(name not entered)")} · ${ago(P.from.days)}. ${q.to ? `Into the <b>${esc(P.form)}</b> form they already started. Answers they typed there are not changed.` : ""} The original file stays as it is.</div>` : ""}
        ${chooser}${err ? `<div class="ik-miss">${esc(err)}</div>` : !P && (q.f || q.to) ? `<span class="ik-note">Checking what can be copied…</span>` : ""}
        ${P ? `${P.same === null ? `<div class="ik-miss">The new form has no name or date of birth yet. Check that both forms are for the same person before copying.</div>` : ""}
        ${P.open_draft ? `<div class="ik-miss">This client already has an unfinished ${esc(P.form)} form. ${P.open_draft.copied ? "It already has a copied file in it." : `<button class="dl" type="button" id="ikcInto">Copy into that form instead</button>`}</div>` : ""}
        <div><h4>Information (${P.answers} answers)</h4>${P.secs.length ? P.secs.map((s) => `<label class="ikc-r"><input type="checkbox" data-cs="${s.id}"${S.has(s.id) ? " checked" : ""}><span>${esc(s.title)}<small>${s.rows ? n1(s.rows, "entry").replace("entrys", "entries") : n1(s.n, "answer")}</small>${s.why ? `<small class="w">${esc(s.why)}</small>` : ""}</span></label>`).join("") : `<span class="ik-note">Nothing that fits the new form.</span>`}</div>
        <div><h4>Documents (${D.size} of ${P.docs.length})</h4>${P.from.destroyed ? `<span class="ik-note">The documents of that file were already destroyed, so only the information can be copied.</span>` : P.docs.length ? P.docs.map((x) => `<label class="ikc-r"><input type="checkbox" data-cd="${x.id}"${D.has(x.id) ? " checked" : ""}><span>${esc(x.l)}<small>${esc(x.name)}</small>${x.why ? `<small class="w">${esc(x.why)}</small>` : ""}</span></label>`).join("") : `<span class="ik-note">No documents that the new form asks for.</span>`}
          ${P.not_on.length ? `<details style="margin-top:8px"><summary>Not asked for on the new form, so not copied (${P.not_on.length})</summary><ul>${P.not_on.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : ""}</div>
        <div class="ikc-need"><h4>Still needed from the client</h4><p class="ik-note" style="margin:4px 0">The new form starts ${P.progress}% complete. These are highlighted on their form.</p>
          ${P.left_docs.length ? `<b style="font-size:.88rem">${n1(P.left_docs.length, "document")}</b><ul>${P.left_docs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<span class="ik-note">No required documents.</span>`}
          <details style="margin-top:8px"><summary>${n1(P.left_info.length, "question")}</summary><ul>${P.left_info.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details></div>
        <label class="ik-note" style="display:flex;flex-direction:column;gap:4px;font-weight:600">RCIC for the new application<select class="ik-in" id="ikcR">${[`<option value="">No RCIC</option>`].concat(R.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}${x.firm ? " · " + esc(x.firm) : ""}</option>`)).join("")}</select></label>
        <label class="ikc-r" style="border:0"><input type="checkbox" id="ikcE"${email ? " checked" : ""}><span>Email ${esc((P.account || {}).email || "the client")} the link and the list of what's needed</span></label>` : ""}
        <span class="ik-note" id="ikcMsg" role="status"></span></div>
        ${P ? `<div class="ikc-ft"><button class="ik-btn" type="button" id="ikcGo">${q.to ? "Copy into this form" : "Copy and create the form"}</button><button class="ik-btn g" type="button" id="ikcNo">Cancel</button></div>` : ""}`;
      [...d.querySelectorAll("details")].forEach((x, i) => { if (open1[i]) x.open = true; }); d.scrollTop = top;
      $("#ikcX").onclick = () => d.close(); if ($("#ikcNo")) $("#ikcNo").onclick = () => d.close();
      const f = $("#ikcF"); if (f) f.value = q.f || "";
      if (f) f.onchange = () => { q.f = f.value; P = null; seq++; draw(); if (q.f) plan(); };
      if (!P) return;
      if (rcic === undefined) rcic = q.rcicOf || P.rcic_id || ""; $("#ikcR").value = rcic; $("#ikcR").onchange = (e) => { rcic = e.target.value; };
      $("#ikcE").onchange = (e) => { email = e.target.checked; };
      if ($("#ikcInto")) $("#ikcInto").onclick = () => { q.to = P.open_draft.id; P = null; draw(); plan(); };
      d.querySelectorAll("[data-cs],[data-cd]").forEach((x) => x.onchange = () => plan(pick()));
      $("#ikcGo").onclick = async () => {
        if (busy) return; busy = true; $("#ikcGo").disabled = true; say("Copying…");
        try { done(await H.post("copy", { from: q.from, to: q.to, f: q.f, rcic, email, ...pick() })); } catch (e) { busy = false; $("#ikcGo").disabled = false; say(e.message); }
      };
    }
    function done(j) {
      const wa = `https://wa.me/?text=${encodeURIComponent(`We started your ${P.form} form with the information you gave us before. Please check it and add what's still needed: ${j.link}`)}`;
      d.innerHTML = `<div class="ikc-in"><h3>Copied ✓</h3><p style="margin:0">${n1(j.answers, "answer")} and ${n1(j.files, "document")} are in the <b>${esc(P.form)}</b> form. ${j.left ? `${n1(j.left, "required item")} still needed from the client.` : "Nothing required is missing."}</p>
        ${j.failed.length ? `<div class="ik-miss">Couldn't copy: ${j.failed.map(esc).join(", ")}. Ask the client for ${j.failed.length === 1 ? "it" : "them"}.</div>` : ""}
        <p class="ik-note" style="margin:0">${j.emailed ? `Emailed to ${esc((P.account || {}).email || "the client")}.` : email ? "The email couldn't be sent. Share the link instead." : "No email was sent."} The client signs in with the same account to open it.</p>
        <div class="ik-url"><input readonly id="ikcL" value="${esc(j.link)}" aria-label="Client link"><button class="ik-btn" type="button" id="ikcC">Copy link</button><a class="ik-btn g" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a></div></div>
        <div class="ikc-ft"><button class="ik-btn" type="button" id="ikcO">Open the form</button><button class="ik-btn g" type="button" id="ikcX">Close</button></div>`;
      $("#ikcC").onclick = (e) => H.copy(j.link, e.target); $("#ikcX").onclick = () => { d.close(); if (q.to) H.openItem(j.id); };
      $("#ikcO").onclick = () => { d.close(); H.openItem(j.id); };
    }
    draw(); if (q.f || q.to) plan();
  }
  window.WPIntakeCopy = { init: (h) => { H = h; }, offer, open };
})();
