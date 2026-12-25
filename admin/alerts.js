/* Admin → Phone alerts. Connects a Telegram bot so the admin's phone gets a message when a client starts or submits an
   intake form, uploads documents, reopens a form, and when eSign envelopes are signed, completed or declined.
   API: /api/alerts/* (functions/api/alerts/[[path]].js), helpers in functions/_telegram.js. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let KEY = "", body = null, S = null, msg = "", err = "", busy = false, tmBox = {};
  const css = `.al{display:flex;flex-direction:column;gap:14px;max-width:760px}
.al-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px}
.al-card h3{margin:0;font-family:var(--display);font-size:1.05rem}
.al ol{margin:0;padding-left:20px;line-height:1.6}
.al input[type=text]{font:inherit;font-size:.92rem;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--fg);width:100%;box-sizing:border-box}
.al-btn{font:inherit;font-weight:600;font-size:.86rem;padding:9px 16px;border-radius:999px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.al-btn.g{background:var(--surface);color:var(--fg);border-color:var(--line)}.al-btn:disabled{opacity:.5;cursor:not-allowed}
.al-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.al-ok{background:#dcefe3;color:#24613d;border-radius:12px;padding:10px 14px;font-size:.9rem}
.al-err{background:#fde4e1;color:#b42318;border-radius:12px;padding:10px 14px;font-size:.9rem}
.al-note{color:var(--muted);font-size:.84rem;line-height:1.5}
.al-ev{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--line);font-size:.92rem;cursor:pointer}
.al-ev:first-of-type{border-top:0}.al-ev input{margin-top:3px;width:18px;height:18px}
.al code{background:var(--accent-soft);padding:1px 6px;border-radius:6px}`;

  async function api(path, data) {
    const r = await fetch("/api/alerts/" + path, { method: data ? "POST" : "GET", headers: { "x-admin-key": KEY, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
    if (r.status === 401) throw new Error("Wrong admin key.");
    const j = await r.json().catch(() => ({ ok: false, error: "Server error." }));
    if (!j.ok) throw new Error(j.error || "Something went wrong.");
    return j;
  }
  async function act(path, data, okMsg) {
    if (busy) return; busy = true; err = ""; msg = ""; draw();
    try { const j = await api(path, data); if (j.events) S = j; msg = okMsg || ""; } catch (e) { err = e.message; }
    busy = false; draw();
  }

  function draw() {
    if (!body) return;
    if (!S) { body.innerHTML = `<div class="wpa-empty">Loading…</div>`; return; }
    const step1 = `<div class="al-card"><h3>1. Make your bot</h3>
      <ol><li>In Telegram, open <a href="https://t.me/BotFather" target="_blank" rel="noopener"><b>@BotFather</b></a> and send <code>/newbot</code>.</li>
      <li>Give it a name (e.g. <i>WorkerPool Alerts</i>) and a username ending in <code>bot</code> (e.g. <i>workerpool_alerts_bot</i>).</li>
      <li>BotFather replies with a token like <code>123456789:AAH…</code>. Copy it and paste it here.</li></ol>
      ${S.tokenFromEnv ? `<div class="al-note">Token is set in Cloudflare (TELEGRAM_BOT_TOKEN): ${esc(S.token)}</div>` : `
      <input type="text" id="alTok" placeholder="${S.hasToken ? "Saved: " + esc(S.token) + " — paste a new one to replace" : "Paste the bot token"}" autocomplete="off" spellcheck="false">
      <div class="al-row"><button class="al-btn" id="alSave" ${busy ? "disabled" : ""}>Save token</button></div>`}
      <div class="al-note">The token is kept only in WorkerPool's private database and is never shown in full again. Anyone with it could post as your bot, so don't share it.</div></div>`;
    const step2 = S.hasToken && !S.connected ? `<div class="al-card"><h3>2. Link your phone</h3>
      <ol><li>Tap <b>Open my bot</b> on this phone (or the phone with Telegram). Telegram opens the bot @${esc(S.bot)}.</li>
      <li>Press <b>START</b> at the bottom.</li><li>Come back here and press <b>Finish linking</b>.</li></ol>
      <div class="al-row">${S.linkUrl ? `<a class="al-btn" href="${esc(S.linkUrl)}" target="_blank" rel="noopener">Open my bot ↗</a>` : ""}<button class="al-btn g" id="alLink" ${busy ? "disabled" : ""}>Finish linking</button></div>
      ${S.code ? `<div class="al-note">If START doesn't show, send the bot this message: <code>/start ${esc(S.code)}</code></div>` : ""}</div>` : "";
    const linked = S.connected ? `<div class="al-card"><h3>Connected</h3>
      <div class="al-ok">Alerts go to <b>${esc(S.chatName || "your Telegram")}</b> from @${esc(S.bot)}.</div>
      <div class="al-note">${S.twoWay ? "💬 <b>Two-way chat is on.</b> Client chat messages arrive with their full text. To answer, reply to the message in Telegram (swipe left on it, or long-press → Reply). Your reply goes into that client's chat, and they're emailed if they've left the page. Files and voice notes come as secure links; send files from admin." : "⚠️ Two-way chat isn't set up yet. Press Disconnect, then link again."}</div>
      ${S.hookInfo && S.hookInfo.repaired ? `<div class="al-ok">The bot had stopped receiving your messages. It has been fixed; anything you sent meanwhile will be answered now.</div>` : ""}
      ${S.hookInfo && S.hookInfo.lastError && !S.hookInfo.repaired ? `<div class="al-note">Last delivery problem Telegram reported (${esc(new Date(S.hookInfo.lastErrorAt).toLocaleString("en-CA"))}): ${esc(S.hookInfo.lastError)}${S.hookInfo.pending ? ` · ${S.hookInfo.pending} message(s) waiting` : ""}</div>` : ""}
      <div class="al-row"><button class="al-btn" id="alTest" ${busy ? "disabled" : ""}>Send a test alert</button><button class="al-btn g" id="alFix" ${busy ? "disabled" : ""}>Bot not answering? Repair</button><button class="al-btn g" id="alOff" ${busy ? "disabled" : ""}>Disconnect</button></div></div>` : "";
    const evs = `<div class="al-card"><h3>Which alerts</h3>
      ${Object.entries(S.labels).map(([k, l]) => `<label class="al-ev"><input type="checkbox" data-ev="${k}" ${S.events[k] ? "checked" : ""}><span>${esc(l)}</span></label>${k === "timers" || k === "personal" ? `<div data-tm-card="${k}"></div>` : ""}`).join("")}
      <div class="al-row"><button class="al-btn" id="alEv" ${busy ? "disabled" : ""}>Save alert choices</button></div>
      <div class="al-note" style="margin-top:6px"><b>Mailboxes for email alerts</b> (one per line). Spam and trash never alert. The four job-board addresses (info@newcomerjobspool.ca, info@youthjobspool.ca, info@aboriginaljobspool.ca and info@jobsforallpool.ca) are always included.</div>
      <textarea id="alMb" rows="4" style="font:inherit;font-size:.9rem;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--fg);width:100%;box-sizing:border-box">${esc((S.mailboxes || []).join("\n"))}</textarea>
      <div class="al-row"><button class="al-btn g" id="alMbSave" ${busy ? "disabled" : ""}>Save mailboxes</button></div>
      <div class="al-note">Intake and eSign alerts have only the client's name, the form or document title and links. The two chat alerts send the client's full message text to Telegram (stored on Telegram and your phone). Documents, files and voice notes are never sent: they open through secure 24-hour links that need your admin key. Intake alerts cover your own and partner firms' forms.</div></div>`;
    body.innerHTML = `<style>${css}</style><div class="al">${err ? `<div class="al-err">${esc(err)}</div>` : ""}${msg ? `<div class="al-ok">${esc(msg)}</div>` : ""}${linked}${S.connected ? "" : step1 + step2}${evs}</div>`;
    const $ = (id) => body.querySelector("#" + id);
    body.querySelectorAll("[data-tm-card]").forEach((x) => {
      const k = x.dataset.tmCard, T = k === "personal" ? window.WPPersonal : window.WPTimers; if (!T) return;
      if (!tmBox[k]) { tmBox[k] = document.createElement("div"); T.usualCard(KEY, tmBox[k]); } x.replaceWith(tmBox[k]);
    });   // one box each, kept across redraws: unsaved changes stay
    if ($("alSave")) $("alSave").onclick = () => act("token", { token: $("alTok").value }, "Token saved. Now link your phone.");
    if ($("alLink")) $("alLink").onclick = () => act("link", {}, "Connected. Check Telegram for the confirmation message.");
    if ($("alFix")) $("alFix").onclick = () => act("repair", {}, "Repaired. Send /help to the bot to check it answers.");
    if ($("alTest")) $("alTest").onclick = () => act("test", {}, "Test sent. Check Telegram.");
    if ($("alOff")) $("alOff").onclick = () => { if (confirm("Stop phone alerts and forget this Telegram chat?")) act("disconnect", {}, "Disconnected."); };
    $("alMbSave").onclick = () => act("mailboxes", { list: $("alMb").value }, "Mailboxes saved.");
    $("alEv").onclick = () => { const ev = {}; body.querySelectorAll("[data-ev]").forEach((c) => (ev[c.dataset.ev] = c.checked)); act("events", { events: ev }, "Alert choices saved."); };
  }

  async function load(key, el) {
    // The dashboard calls load() again every minute: keep what's on screen (a half-typed token, unsaved ticks).
    if (S && el === body && el.querySelector(".al")) { KEY = key; return; }
    KEY = key; body = el; msg = ""; err = ""; tmBox = {};
    draw();
    try { S = await api("status"); } catch (e) { err = e.message; S = S || { labels: {}, events: {} }; }
    draw();
  }
  function leave() { KEY = ""; S = null; body = null; tmBox = {}; }
  window.WPAlerts = { load, leave };
})();
