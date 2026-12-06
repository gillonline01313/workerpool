/* Admin → Payment attempts. Everyone who tried to pay for paid content, kept apart from general analytics:
   saw the price, pressed Unlock, opened Stripe checkout, typed in card details (declined, stopped at bank
   verification, or left), paid, or tried in the Android app through Google Play.
   Card brand, last 4 digits, card country and decline reasons come live from Stripe; WorkerPool never sees
   or stores a full card number. Loaded by admin/index.html. API: POST /api/scanner/admin {action:"attempts"}. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TZ = "America/Edmonton";
  const when = (t) => t ? new Date(t).toLocaleString("en-CA", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "–";
  const money = (c, cur) => c == null ? "" : "$" + (c / 100).toFixed(2) + (cur && cur !== "CAD" ? " " + cur : "");
  const cap = (s) => s ? s[0].toUpperCase() + s.slice(1) : "";
  let KEY = "", body = null, D = null, days = 30, view = "tried", prod = "scanner", open = null, busy = false, err = "";

  const OUT = {
    paid: ["Paid", "ok"], paid_after_decline: ["Paid after a decline", "ok"], play_paid: ["Paid (Google Play)", "ok"], free: ["Unlocked with 100% coupon", "ok"],
    declined: ["Card declined", "bad"], verification: ["Stopped at bank verification", "warn"], card_entered: ["Entered card, didn't finish", "warn"],
    processing: ["Payment processing", "info"], on_checkout: ["On checkout now", "info"], left_checkout: ["Opened checkout, left before entering a card", "mute"],
    no_checkout: ["Pressed Unlock, checkout didn't open", "bad"], pressed: ["Pressed Unlock", "mute"], coupon_only: ["Tried a coupon only", "mute"],
    play_cancel: ["Closed the Google Play sheet", "mute"], play_error: ["Google Play purchase failed", "bad"], play_open: ["Opened Google Play purchase", "info"],
  };
  const CARD = new Set(["declined", "verification", "card_entered", "paid_after_decline", "processing"]);
  const PAID = new Set(["paid", "paid_after_decline", "play_paid", "free"]);
  const STEP = { paywall: "Saw the price", buy: "Pressed Unlock", coupon_ok: "Coupon accepted", coupon_bad: "Coupon refused", cancelled: "Came back from Stripe (cancelled)",
    checkout_error: "Checkout couldn't open", checkout: "Stripe checkout opened", paid: "Payment confirmed", free_coupon: "Unlocked with 100% coupon", restore: "Asked for 'Already paid?' link",
    play_open: "Opened Google Play purchase", play_cancel: "Closed Google Play sheet", play_error: "Google Play error", play_paid: "Google Play purchase confirmed" };

  const css = `.pa-k{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:14px}
.pa-k div{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:12px 14px}.pa-k b{display:block;font-size:1.5rem;font-weight:750}.pa-k span{color:var(--muted);font-size:.8rem}
.pa-k .arr{position:relative}.pa-k small{display:block;color:var(--muted);font-size:.72rem;margin-top:2px}
.pa-pill{display:inline-block;font-size:.72rem;font-weight:700;padding:3px 9px;border-radius:999px;white-space:nowrap}
.pa-pill.ok{background:#dcefe3;color:#24613d}.pa-pill.bad{background:#fde4e1;color:#b42318}.pa-pill.warn{background:#f6ebdc;color:#7a4a17}.pa-pill.info{background:var(--accent-soft);color:var(--fg)}.pa-pill.mute{background:transparent;border:1px solid var(--line);color:var(--muted)}
.pa-pill.test{background:#ece6fa;color:#5a3fa0;margin-left:4px}
.pa-t{width:100%;border-collapse:collapse;font-size:.86rem}.pa-t th{text-align:left;padding:9px 10px;font-size:.74rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.pa-t td{padding:9px 10px;border-top:1px solid var(--line);vertical-align:top}.pa-t tr.r{cursor:pointer}.pa-t tr.r:hover td{background:var(--accent-soft)}
.pa-box{background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow-x:auto}
.pa-tl{list-style:none;margin:0;padding:4px 0;display:flex;flex-direction:column;gap:6px}.pa-tl li{border-left:3px solid var(--line);padding:1px 0 1px 10px}.pa-tl li.bad{border-color:#b42318}.pa-tl li.ok{border-color:#1f9d63}
.pa-tl small{color:var(--muted)}.pa-note{color:var(--muted);font-size:.8rem;margin:10px 2px}.pa-warn{background:#f6ebdc;color:#7a4a17;border-radius:12px;padding:10px 14px;margin-bottom:12px;font-size:.88rem}
.pa-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}`;

  async function fetchData() {
    const r = await fetch("/api/scanner/admin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: KEY, action: "attempts", days }) });
    if (r.status === 401) throw new Error("auth");
    const j = await r.json(); if (!j.ok) throw new Error(j.error || "Couldn't load payment attempts"); return j;
  }

  // Join page steps (per browser) with Stripe checkouts into one list of attempts.
  function build() {
    const ev = D.events || [], ses = (D.sessions || []).filter((s) => prod === "all" || s.product === "profile-scanner");
    const byVid = {}; for (const e of ev) if (e.vid) (byVid[e.vid] = byVid[e.vid] || []).push(e);
    const vidOfSid = {}; for (const e of ev) if (e.sid && e.vid) vidOfSid[e.sid] = e.vid;
    const where = (vid) => { const l = (byVid[vid] || []).slice().reverse().find((e) => e.city || e.country) || (byVid[vid] || [])[0] || {};
      return { place: l.city ? `${l.city}${l.region ? ", " + l.region : ""}, ${l.country || ""}` : (l.country || ""), dev: l.dev || "", src: ((byVid[vid] || []).find((e) => e.src) || {}).src || "" }; };
    const rows = [], usedVid = new Set();
    for (const s of ses) {
      const vid = s.vid || vidOfSid[s.sid] || null; if (vid) usedVid.add(vid);
      rows.push({ key: s.sid, t: s.created, vid, ...(vid ? where(vid) : { place: s.country || "", dev: "", src: "" }), product: s.productLabel, amount: s.amount, cur: s.currency,
        outcome: s.outcome, s, card: s.tries.slice().reverse().find((x) => x.last4) || null, fails: s.tries.filter((x) => !x.ok).length, email: s.email, name: s.name, coupon: s.coupon, test: !s.live,
        steps: vid ? byVid[vid].filter((e) => !e.sid || e.sid === s.sid) : [] });
    }
    // Scanner visitors who pressed Unlock (or used the app's Google Play sheet) but have no Stripe checkout here
    for (const [vid, list] of Object.entries(byVid)) {
      if (usedVid.has(vid)) continue;
      const has = (k) => list.some((e) => e.step === k), last = (k) => list.filter((e) => e.step === k).pop();
      let outcome = null;
      if (has("free_coupon")) outcome = "free";
      else if (has("play_paid")) outcome = "play_paid";
      else if (has("play_error")) outcome = "play_error";
      else if (has("play_cancel")) outcome = "play_cancel";
      else if (has("play_open")) outcome = "play_open";
      else if (has("checkout_error")) outcome = "no_checkout";
      else if (has("buy") || has("checkout")) outcome = "pressed";
      else if (has("coupon_ok") || has("coupon_bad")) outcome = "coupon_only";
      if (!outcome) continue;
      const app = list.some((e) => e.product === "profile-scanner-app");
      const first = list.find((e) => ["buy", "play_open", "checkout_error", "free_coupon", "coupon_ok", "coupon_bad", "play_paid"].includes(e.step)) || list[0];
      const pd = last("play_paid"), fc = last("free_coupon");
      rows.push({ key: "v_" + vid, t: first.t, vid, ...where(vid), product: app ? "Profile Scanner (Android)" : "Profile Scanner", amount: pd ? pd.amount : fc ? 0 : null, cur: "CAD",
        outcome, s: null, card: null, fails: 0, email: "", name: "", coupon: fc ? fc.detail : "", test: false, steps: list });
    }
    rows.sort((a, b) => (a.t < b.t ? 1 : -1));
    // Funnel (Profile Scanner, unique browsers / checkouts)
    const vids = (k) => new Set(ev.filter((e) => k.includes(e.step) && e.vid).map((e) => e.vid)).size;
    const sc = (D.sessions || []).filter((s) => s.product === "profile-scanner" && s.live);
    const f = { saw: vids(["paywall"]), pressed: vids(["buy", "play_open"]), checkout: sc.length + vids(["play_open"]),
      card: sc.filter((s) => CARD.has(s.outcome) || (s.outcome === "paid")).length,
      paid: sc.filter((s) => PAID.has(s.outcome)).length + vids(["play_paid"]),
      declines: sc.reduce((n, s) => n + s.tries.filter((x) => !x.ok).length, 0),
      lost: sc.filter((s) => ["declined", "verification", "card_entered"].includes(s.outcome)).reduce((n, s) => n + (s.amount || 0), 0) };
    return { rows, f };
  }
  const pick = (rows) => rows.filter((r) => view === "all" ? true : view === "paid" ? PAID.has(r.outcome) : view === "card" ? CARD.has(r.outcome) : !PAID.has(r.outcome));

  function render() {
    if (!body) return;
    if (!D) { body.innerHTML = `<style>${css}</style><div class="wpa-empty">${esc(err || "Loading payment attempts…")}</div>`; return; }
    const { rows, f } = build(), list = pick(rows);
    const pct = (a, b) => b ? Math.round(a / b * 100) + "% of previous step" : "";
    const segB = (name, opts, cur) => `<div class="wpa-seg" data-pa="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${l}</button>`).join("")}</div>`;
    body.innerHTML = `<style>${css}</style>
      <div class="pa-bar">${segB("d", [[1, "Today"], [7, "7 days"], [30, "30 days"], [90, "90 days"]], days)}
        ${segB("v", [["tried", "Tried, didn't pay"], ["card", "Entered card"], ["paid", "Paid"], ["all", "Everyone"]], view)}
        ${segB("p", [["scanner", "Profile Scanner"], ["all", "All paid products"]], prod)}
        <button class="dl" type="button" id="paRe">${busy ? "Refreshing…" : "↻ Refresh"}</button><button class="dl" type="button" id="paCsv">Download CSV</button></div>
      ${D.stripeError ? `<div class="pa-warn">Stripe: ${esc(D.stripeError)} Page steps below still show.</div>` : ""}
      <div class="pa-k">
        <div><b>${f.saw}</b><span>Saw the price</span><small>Profile Scanner paywall</small></div>
        <div><b>${f.pressed}</b><span>Pressed Unlock</span><small>${pct(f.pressed, f.saw)}</small></div>
        <div><b>${f.checkout}</b><span>Opened checkout</span><small>Stripe or Google Play</small></div>
        <div><b>${f.card}</b><span>Typed in card details</span><small>${pct(f.card, f.checkout)}</small></div>
        <div><b>${f.paid}</b><span>Paid</span><small>${pct(f.paid, f.card)}</small></div>
        <div><b style="color:#b42318">${f.declines}</b><span>Card declines</span><small>every failed card try</small></div>
        <div><b>${money(f.lost) || "$0.00"}</b><span>Not collected</span><small>card entered, no payment</small></div>
      </div>
      <div class="pa-box"><table class="pa-t"><tr><th>When</th><th>What happened</th><th>Card</th><th>Who (from Stripe)</th><th>Where</th><th>Amount</th></tr>
      ${list.map((r) => { const [l, c] = OUT[r.outcome] || [r.outcome, "mute"]; const k = r.card;
        return `<tr class="r" data-k="${esc(r.key)}"><td style="white-space:nowrap">${esc(when(r.t))}<br><small style="color:var(--muted)">${esc(r.product)}</small></td>
          <td><span class="pa-pill ${c}">${esc(l)}</span>${r.test ? `<span class="pa-pill test">Test mode</span>` : ""}${r.fails > 1 || (r.fails && PAID.has(r.outcome)) ? `<br><small style="color:#b42318">${r.fails} declined ${r.fails > 1 ? "tries" : "try"}</small>` : ""}${r.s && r.s.tries.length && !r.s.tries[r.s.tries.length - 1].ok && r.s.tries[r.s.tries.length - 1].reason ? `<br><small>${esc(r.s.tries[r.s.tries.length - 1].reason)}</small>` : ""}</td>
          <td style="white-space:nowrap">${k ? `${esc(cap(k.brand))} •••• ${esc(k.last4)}<br><small style="color:var(--muted)">${esc([k.funding, k.country, k.wallet].filter(Boolean).join(" · "))}</small>` : `<span style="color:var(--muted)">–</span>`}</td>
          <td>${esc(r.name || "")}${r.name && r.email ? "<br>" : ""}${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : r.name ? "" : `<span style="color:var(--muted)">Not entered</span>`}</td>
          <td>${esc(r.place || "–")}<br><small style="color:var(--muted)">${esc([r.dev, r.src].filter(Boolean).join(" · "))}</small></td>
          <td style="white-space:nowrap">${r.amount != null ? esc(money(r.amount, r.cur)) : "–"}${r.coupon ? `<br><small style="color:var(--muted)">${esc(r.coupon)}</small>` : ""}</td></tr>
          ${open === r.key ? `<tr><td colspan="6" style="background:var(--bg)">${detail(r)}</td></tr>` : ""}`; }).join("")
        || `<tr><td colspan="6" style="padding:18px;color:var(--muted)">Nobody in this view for the period. Page steps are recorded from today onward; Stripe checkouts show for the whole period.</td></tr>`}
      </table></div>
      <p class="pa-note">Card details are typed into Stripe's own checkout page, never on workerpool.ca. "Typed in card details" means the buyer submitted Stripe's card form: Stripe then shows the card brand, last 4 digits, card country and why the bank said no. Names and emails come from what the person entered at Stripe checkout and are not copied into WorkerPool's database. Stripe checkouts expire after 24 hours, so "On checkout now" can also mean someone left the tab open.</p>`;
    body.querySelectorAll("[data-pa] button").forEach((b) => b.onclick = () => {
      const n = b.parentElement.dataset.pa, v = b.dataset.v; open = null;
      if (n === "d") { days = +v; D = null; render(); load(KEY, body); } else { if (n === "v") view = v; else prod = v; render(); } });
    body.querySelectorAll("tr.r").forEach((tr) => tr.onclick = (e) => { if (e.target.closest("a")) return; open = open === tr.dataset.k ? null : tr.dataset.k; render(); });
    body.querySelector("#paRe").onclick = () => refresh();
    body.querySelector("#paCsv").onclick = () => csv(list);
  }

  function detail(r) {
    const items = r.steps.map((e) => ({ t: e.t, cls: /error|bad/.test(e.step) ? "bad" : /paid|free/.test(e.step) ? "ok" : "", txt: (STEP[e.step] || e.step) + (e.detail ? " — " + e.detail : "") + (e.amount != null && /checkout|paid/.test(e.step) ? " · " + money(e.amount) : "") }));
    if (r.s) for (const x of r.s.tries) items.push({ t: x.t || r.t, cls: x.ok ? "ok" : "bad", txt: `${x.ok ? "Card charged" : "Card declined"}: ${cap(x.brand)} •••• ${x.last4}${x.country ? " (" + x.country + ")" : ""}${x.reason ? " — " + x.reason : ""}${x.risk && x.risk !== "normal" ? " · Radar risk: " + x.risk : ""}${x.postal ? " · postal " + x.postal : ""}` });
    items.sort((a, b) => (a.t < b.t ? -1 : 1));
    const dash = r.s && r.s.pi ? `https://dashboard.stripe.com/${r.s.live ? "" : "test/"}payments/${r.s.pi}` : "";
    return `<div style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:16px;padding:6px 2px">
      <ul class="pa-tl">${items.map((i) => `<li class="${i.cls}">${esc(i.txt)}<br><small>${esc(when(i.t))}</small></li>`).join("") || `<li>No page steps recorded for this checkout (it may have started before tracking was added, or on another page).</li>`}</ul>
      <div style="font-size:.85rem;display:flex;flex-direction:column;gap:6px">
        ${r.s ? `<div><small style="color:var(--muted)">Stripe checkout</small><br>${esc(r.s.status)} · ${esc(r.s.payment_status)}${r.s.piStatus ? " · " + esc(r.s.piStatus) : ""}</div>` : ""}
        ${r.vid ? `<div><small style="color:var(--muted)">Browser id</small><br><code>${esc(r.vid)}</code></div>` : ""}
        ${dash ? `<a class="dl" href="${esc(dash)}" target="_blank" rel="noopener" style="text-decoration:none;align-self:start">Open in Stripe ↗</a>` : ""}
        ${r.email ? `<a class="dl" href="mailto:${esc(r.email)}?subject=${encodeURIComponent("Your WorkerPool " + r.product + " payment")}" style="text-decoration:none;align-self:start">Email them</a>` : ""}
      </div></div>`;
  }

  function csv(list) {
    const q = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const lines = [["When", "Product", "Outcome", "Declined tries", "Last decline reason", "Card", "Card country", "Name", "Email", "Place", "Device", "Amount", "Coupon", "Test mode"].map(q).join(",")];
    for (const r of list) { const k = r.card, lt = r.s && r.s.tries.filter((x) => !x.ok).pop();
      lines.push([r.t, r.product, (OUT[r.outcome] || [r.outcome])[0], r.fails, lt ? lt.reason : "", k ? cap(k.brand) + " " + k.last4 : "", k ? k.country : "", r.name, r.email, r.place, r.dev, r.amount != null ? (r.amount / 100).toFixed(2) : "", r.coupon, r.test ? "yes" : ""].map(q).join(",")); }
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `workerpool-payment-attempts-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function refresh() {
    if (busy) return; busy = true; render();
    try { D = await fetchData(); err = ""; } catch (e) { if (e.message === "auth") { busy = false; throw e; } err = "Couldn't load payment attempts: " + e.message; }
    busy = false; render();
  }
  async function load(key, el) {
    KEY = key; body = el;
    if (!D) render();
    if (open) return; // don't redraw under an open row on the 1-minute auto refresh
    await refresh();
  }
  function leave() { open = null; }
  window.WPPayAttempts = { load, leave };
})();
