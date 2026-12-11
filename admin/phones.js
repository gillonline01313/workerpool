/* Admin → Numbers. Option B: assign a Telnyx or Twilio Canadian number after an RCIC pays.
   This screen does not order or pay for a number. Copy the webhook URLs into the provider once the number is active. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  let KEY = "", body = null, D = null, edit = null;
  async function call(path, opts = {}) {
    const r = await fetch("/api/telephony/admin/" + path, { ...opts, headers: { "x-admin-key": KEY, "content-type": "application/json", ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "Request failed");
    return j;
  }
  const post = (path, b) => call(path, { method: "POST", body: JSON.stringify(b) });
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); } catch (e) { prompt("Copy:", text); return; }
    if (btn) { const l = btn.textContent; btn.textContent = "Copied"; setTimeout(() => (btn.textContent = l), 1200); }
  }
  async function load(key, el) {
    KEY = key; body = el;
    if (body.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    try { D = await call("list"); } catch (e) { body.innerHTML = `<div class="wpa-empty">Couldn't load numbers: ${esc(e.message)}</div>`; return; }
    draw();
  }
  function draw() {
    const firms = [{ id: "", firm: "WorkerPool admin" }, ...(D.firms || [])];
    body.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
      <div class="wpa-card wide"><h3>Phone numbers (Option B)</h3>
        <p class="sub" style="margin:0">A real Canadian number that logs calls and texts into the CRM and rings the firm's phone. Nothing on this page buys a number or spends money. When an RCIC pays, buy the number in Telnyx or Twilio, assign it here, then paste the webhook URLs into that provider.</p>
        <ol class="sub" style="margin:0 0 0 1.1rem">
          <li>Buy the Canadian number in Telnyx (TeXML app) or Twilio. Leave it unused until then.</li>
          <li>Assign it below to the firm, or to WorkerPool admin, with the forwarding number.</li>
          <li>Set the number to Active and copy the voice and SMS webhook URLs into the provider.</li>
          <li>Inbound calls forward to the firm's phone. Inbound texts appear on the same CRM timeline as chats.</li>
        </ol></div>
      ${edit ? formHtml(firms) : `<div><button class="btn" type="button" id="phAdd" style="font:inherit;font-weight:600;padding:8px 14px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer">+ Assign a number</button></div>`}
      <div class="wpa-card wide"><h3>Requests from RCICs</h3>
        ${(D.requests || []).length ? `<div class="wpa-tbl"><table><thead><tr><th>When</th><th>Firm</th><th>Area</th><th>Forward to</th><th>Status</th><th></th></tr></thead><tbody>
          ${D.requests.map((r) => `<tr><td>${when(r.created_at)}</td><td><b>${esc(r.firm || "–")}</b><br><span style="color:var(--muted);font-size:.8rem">${esc(r.email || "")}</span></td>
            <td>${esc(r.area_code || "–")}</td><td>${esc(r.forward_to || "–")}</td><td>${esc(r.status)}</td>
            <td>${r.status === "open" ? `<button class="btn g sm" type="button" data-take="${esc(r.id)}" data-pid="${esc(r.partner_id)}" data-fwd="${esc(r.forward_to || "")}">Assign</button>` : ""}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="note" style="color:var(--muted)">No requests yet. Firms ask from their portal → CRM & Calls. That request is free.</div>`}</div>
      <div class="wpa-card wide"><h3>Assigned numbers</h3>
        ${(D.numbers || []).length ? D.numbers.map(numHtml).join("") : `<div class="note" style="color:var(--muted)">No numbers assigned.</div>`}</div></div>`;
    const add = body.querySelector("#phAdd"); if (add) add.onclick = () => { edit = { status: "pending", provider: "telnyx", record_calls: 0 }; draw(); };
    body.querySelectorAll("[data-take]").forEach((b) => b.onclick = () => { edit = { partner_id: b.dataset.pid, forward_to: b.dataset.fwd, request_id: b.dataset.take, provider: "telnyx", status: "pending" }; draw(); });
    body.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => { edit = D.numbers.find((n) => n.id === b.dataset.edit) || null; draw(); });
    body.querySelectorAll("[data-copy]").forEach((b) => b.onclick = () => copy(b.dataset.copy, b));
    const f = body.querySelector("#phForm");
    if (f) {
      f.querySelector("[data-cancel]").onclick = () => { edit = null; draw(); };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const b = Object.fromEntries(new FormData(f));
        b.record_calls = f.record_calls.checked;
        if (edit && edit.id) b.id = edit.id;
        if (edit && edit.request_id) b.request_id = edit.request_id;
        const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
        try { await post("save", b); edit = null; D = await call("list"); draw(); } catch (err) { btn.disabled = false; f.querySelector("#phErr").textContent = err.message; }
      };
    }
  }
  function formHtml(firms) {
    const n = edit || {};
    const field = (l, name, val, extra = "") => `<label style="display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)">${l}<input name="${name}" value="${esc(val || "")}" ${extra} style="font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"></label>`;
    return `<form class="wpa-card wide" id="phForm" style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><h3 style="grid-column:1/-1">${n.id ? "Edit number" : "Assign a number"}</h3>
      <label style="display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)">Firm<select name="partner_id" style="font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${firms.map((f) => `<option value="${esc(f.id)}"${(n.partner_id || "") === f.id ? " selected" : ""}>${esc(f.firm)}</option>`).join("")}</select></label>
      <label style="display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)">Provider<select name="provider" style="font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)"><option value="telnyx"${n.provider === "twilio" ? "" : " selected"}>Telnyx</option><option value="twilio"${n.provider === "twilio" ? " selected" : ""}>Twilio</option></select></label>
      ${field("Canadian number (E.164)", "phone_number", n.phone_number, 'placeholder="+14035550100" required')}
      ${field("Forward calls to", "forward_to", n.forward_to, 'placeholder="+17805550199"')}
      ${field("Greeting", "greeting_text", n.greeting_text, 'placeholder="Thank you for calling…"')}
      <label style="display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:600;color:var(--muted)">Status<select name="status" style="font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--fg)">${["pending", "active", "disabled"].map((s) => `<option${(n.status || "pending") === s ? " selected" : ""}>${s}</option>`).join("")}</select></label>
      ${field("Webhook secret (blank keeps or generates one)", "webhook_secret", n.webhook_secret || "")}
      <label style="grid-column:1/-1;display:flex;gap:8px;align-items:center;font-size:.9rem"><input type="checkbox" name="record_calls"${n.record_calls ? " checked" : ""}> Record calls and save the recording link on the CRM timeline</label>
      <div style="grid-column:1/-1;display:flex;gap:8px;align-items:center"><button type="submit" style="font:inherit;font-weight:600;padding:8px 14px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer">Save number</button><button type="button" data-cancel style="font:inherit;font-weight:600;padding:8px 14px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer">Cancel</button><span id="phErr" style="color:#b3412e"></span></div></form>`;
  }
  function numHtml(n) {
    const firm = n.partner_id ? ((D.firms || []).find((f) => f.id === n.partner_id) || {}).firm || n.partner_id : "WorkerPool admin";
    const hooks = n.hooks || {};
    const row = (label, url) => url ? `<div class="linkbox" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span style="font-size:.78rem;font-weight:700;color:var(--muted);min-width:72px">${label}</span><input readonly value="${esc(url)}" style="flex:1;min-width:180px;font:inherit;font-size:.8rem;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--fg)"><button type="button" data-copy="${esc(url)}" style="font:inherit;font-weight:600;font-size:.8rem;padding:6px 10px;border-radius:999px;border:1px solid var(--line);background:var(--surface);cursor:pointer">Copy</button></div>` : "";
    return `<div style="border-top:1px solid var(--line);padding-top:12px;display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>${esc(n.phone_number)}</b> · ${esc(n.provider)} · ${esc(n.status)}<br><span style="color:var(--muted);font-size:.85rem">${esc(firm)} · forwards to ${esc(n.forward_to || "—")} · recording ${n.record_calls ? "on" : "off"}</span></div>
        <button type="button" data-edit="${esc(n.id)}" style="font:inherit;font-weight:600;font-size:.8rem;padding:6px 12px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer">Edit</button></div>
      ${n.greeting_text ? `<div style="font-size:.85rem;color:var(--muted)">${esc(n.greeting_text)}</div>` : ""}
      ${row("Voice", hooks.voice)} ${row("SMS", hooks.sms)} ${row(n.provider === "twilio" ? "Status" : "TeXML", n.provider === "twilio" ? hooks.status : hooks.texml)}
      ${n.provider === "telnyx" ? `<div style="font-size:.8rem;color:var(--muted)">In Telnyx, point the TeXML application's Voice URL at the TeXML link (HTTP POST). Point messaging at the SMS link. The Call Control voice URL only logs events unless TELNYX_API_KEY is set.</div>` : `<div style="font-size:.8rem;color:var(--muted)">In Twilio, set the number's voice webhook to Voice and the messaging webhook to SMS (both HTTP POST).</div>`}</div>`;
  }
  window.WPPhones = { load, leave() { edit = null; D = null; } };
})();
