/* Admin → Link summary. Paste a link (mostly IRCC / provincial program pages, program delivery instructions,
   operational bulletins, guides), press **Summarise link**, and get every key element of the program the way the
   Doc summary presents a document: overview, key facts, eligibility, who can't apply, documents, how to apply,
   fees, dates, forms, after approval, exceptions, important notes, legal references, related pages and what the
   page doesn't cover — plus the page's "date modified". "Read related pages" also reads up to 6 linked pages from
   the same section (e.g. the Eligibility / Documents / How to apply pages of a program).
   A link to a PDF is read here with pdf.js. If a site refuses the request, save the page as PDF or HTML and upload it.
   Same editing, copy for Word, Word / PDF download, print and letter templates as Doc summary (admin/summary-kit.js).
   Nothing is stored: /api/tools/link-summary fetches the page and hands it to Workers AI in memory. */
(function () {
"use strict";
const K = window.WPSumKit;
const { esc, TODAY, isoDay, asDate, fmtD, days, span, list, section } = K || {};
let ROOT = null, KEY = "", AI = null, BUSY = false, M = null, SESS = [], TICK = 0;

/* ---------------- result → editable summary ---------------- */
const KIND = { program_guide: "Program guide", eligibility: "Eligibility page", documents: "Documents page", how_to_apply: "How to apply", policy_or_instructions: "Policy / program delivery instructions", news_or_update: "News / update", form_guide: "Form or guide", other: "Web page" };
function build(r, src) {
  const T = TODAY(), rows = [], add = (l, v) => { if (v != null && String(v).trim()) rows.push([l, String(v)]); };
  add("Page", src.title || r.title);
  add("Program", r.program);
  add("Run by", r.authority);
  add("Type of page", KIND[r.page_kind]);
  add("Link", src.url);
  const upd = src.modified || r.last_updated;
  if (upd && asDate(upd)) { const n = days(asDate(upd), T); add("Page last updated", `${fmtD(upd)} (${n <= 0 ? "today" : span(n) + " ago"})${n > 365 ? " — older than a year: check for newer instructions" : ""}`); }
  if (src.pages && src.pages.length > 1) add("Pages read", `${src.pages.length} (this page and ${src.pages.length - 1} related page${src.pages.length > 2 ? "s" : ""} from the same section)`);
  add("Summarised", fmtD(isoDay(T)));
  const kv = (a) => a.map((x) => [x.label, x.value]);
  const sections = [
    { h: "Source", rows },
    { h: "Overview", bullets: r.overview },
    { h: "Key facts", rows: kv(r.key_facts) },
    { h: "Eligibility requirements", bullets: r.eligibility },
    { h: "Who can't apply", bullets: r.not_eligible },
    { h: "Documents required", bullets: r.documents },
    { h: "How to apply", bullets: r.steps.map((s, i) => (/^\d+[.)]\s/.test(s) ? s : `${i + 1}. ${s}`)) },
    { h: "Fees", rows: kv(r.fees) },
    { h: "Important dates", rows: kv(r.dates) },
    { h: "Forms", rows: kv(r.forms) },
    { h: "After approval", bullets: r.after_approval },
    { h: "Exceptions and special cases", bullets: r.exceptions },
    { h: "Important notes", bullets: r.important_notes },
    { h: "Legal references", bullets: r.legal_refs },
    { h: "Related pages", rows: r.related_links.map((l) => [l.label, l.url]) },
    { h: "Pages read", bullets: src.pages && src.pages.length > 1 ? src.pages.map((p) => `${p.title || "Page"} — ${p.url}${p.modified ? ` (updated ${fmtD(p.modified)})` : ""}`) : [] },
    { h: "Not covered on the page", bullets: r.not_covered },
  ].filter((s) => (s.rows && s.rows.length) || (s.bullets && s.bullets.length));
  return {
    title: r.program || src.title || r.title || "Web page summary", sub: `Link summary · ${src.url || "uploaded page"} · prepared ${fmtD(isoDay(T))}`,
    sections, notes: "", r, src, kindNote: src.kind || "Web page",
    footNote: "Read by AI from the page. Program pages change often: open the live page and check every number, fee and date before relying on it or sending it to a client.",
  };
}

/* ---------------- letter templates (filled from the summary) ---------------- */
const TEMPLATES = [
  { id: "client-overview", name: "Program summary for client", body:
`Hi {{client_name}},

As discussed, here is a short summary of {{program}}{{authority_line}}.

What it is:
{{overview}}

Main requirements:
{{eligibility}}

Documents you will need:
{{documents}}

How the process works:
{{steps}}

Fees:
{{fees}}

Source: {{source_url}} (page last updated {{last_updated}}). Rules can change, so we will confirm everything again before your application is filed.

{{signer_block}}` },
  { id: "doc-checklist", name: "Document checklist for client", body:
`Hi {{client_name}},

For your {{program}} application, please send clear PDF scans of the following:

{{documents_checklist}}

Please send each document as a separate PDF and tell us if anything on this list isn't available.

{{signer_block}}` },
  { id: "elig-note", name: "Eligibility checklist (file note)", body:
`{{today}}
File note — eligibility check: {{program}}
Client: {{client_name}}
Source: {{source_url}} (updated {{last_updated}})

Requirements (tick each one confirmed):
{{eligibility_checklist}}

Not eligible if:
{{not_eligible}}

Key facts:
{{key_facts}}

Points to confirm:
{{important_notes}}

Checked by: {{signer_name}}` },
];
const PH = [["client_name", "Client name (fill in)"], ["program", "Program / policy name"], ["authority_line", "' run by …' if known"], ["source_url", "Link"], ["last_updated", "Page last updated"], ["overview", "Overview as a list"], ["key_facts", "Key facts as a list"], ["eligibility", "Eligibility as a list"], ["eligibility_checklist", "Eligibility with [ ] boxes"], ["not_eligible", "Who can't apply"], ["documents", "Documents as a list"], ["documents_checklist", "Documents with [ ] boxes"], ["steps", "How to apply, numbered"], ["fees", "Fees as a list"], ["dates", "Important dates"], ["forms", "Forms"], ["important_notes", "Important notes"]];
function values(m) {
  const b = (h) => { const s = section(m, h); return s ? s.bullets || [] : []; }, rw = (h) => { const s = section(m, h); return s ? (s.rows || []).map((x) => `${x[0]}: ${x[1]}`) : []; };
  const box = (a) => (a.length ? a.map((x) => `[ ] ${x}`).join("\n") : "[ ] [none listed]");
  const upd = m.src.modified || m.r.last_updated;
  return {
    client_name: "", program: m.title, authority_line: m.r.authority ? ` (run by ${m.r.authority})` : "", source_url: m.src.url || "", last_updated: upd ? fmtD(upd) : "",
    overview: list(b("Overview")), key_facts: list(rw("Key facts")), eligibility: list(b("Eligibility requirements")), eligibility_checklist: box(b("Eligibility requirements")),
    not_eligible: list(b("Who can't apply")), documents: list(b("Documents required")), documents_checklist: box(b("Documents required")),
    steps: b("How to apply").join("\n") || "- [none]", fees: list(rw("Fees")), dates: list(rw("Important dates")), forms: list(rw("Forms")), important_notes: list(b("Important notes")),
  };
}
const PROFILE = { id: "link", templates: TEMPLATES, ph: PH, values, lsKey: "wp_linksum_templates" };

/* ---------------- server ---------------- */
async function post(body) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 150000); let r;
  try { r = await fetch("/api/tools/link-summary", { method: "POST", headers: { "content-type": "application/json", "x-admin-key": KEY }, body: JSON.stringify(body), signal: ac.signal }); }
  catch (e) { throw new Error(e.name === "AbortError" ? "Reading the page took too long. Try again, or untick “related pages”." : "The link reader couldn't be reached."); }
  finally { clearTimeout(t); }
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (r.status === 401) throw new Error("The admin key was rejected. Lock and sign in again.");
  if (!r.ok || !j.ok) { const e = new Error(j.message || j.error || "The reader didn't answer (" + r.status + ")"); e.code = j.error; throw e; }
  return j;
}
const unb64 = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
async function pdfText(buf) {
  const p = await K.pdfRead(buf);
  if (p.text.replace(/\s/g, "").length < 300) throw new Error("this PDF is a scan with no text layer — download it and use Doc summary, which reads scans");
  return p;
}

/* ---------------- UI ---------------- */
function shell() {
  return `<div class="ds-priv"><span>🔗</span><div>Paste a link to an IRCC or provincial program page, program delivery instructions, an operational bulletin or a guide. The page is fetched by WorkerPool and read by Cloudflare Workers AI; nothing is saved, and summaries are gone when you lock the console.${AI === false ? " <b>Workers AI isn't connected right now, so links can't be summarised.</b>" : ""}</div></div>
  <section class="ds-sec"><h3>Link summary <span class="ds-note" style="font-weight:500">One link → every key element of the program, ready for the file or the client</span></h3>
    <div class="ds-row"><label style="flex:1 1 100%">Link<input id="lsUrl" type="url" inputmode="url" placeholder="https://www.canada.ca/en/immigration-refugees-citizenship/…" autocomplete="off"></label></div>
    <div class="ds-row"><label style="flex:2 1 320px">Anything to focus on (optional)<input id="lsFocus" maxlength="400" placeholder="e.g. language and work experience requirements for the healthcare stream"></label>
      <label style="flex:1 1 220px;flex-direction:row;align-items:center;gap:8px;color:var(--fg)"><input type="checkbox" id="lsDeep" checked> Also read related pages in the same section (up to 6)</label></div>
    <div class="ds-acts"><button type="button" class="ds-btn" id="lsGo">Summarise link</button>
      <label class="ds-btn g" style="display:inline-flex;align-items:center;gap:6px" title="If a website refuses the request: in your browser use Print → Save as PDF (or Save page as… HTML) and upload it here">Page won't open? Upload it saved as PDF / HTML<input type="file" id="lsFile" accept=".pdf,.html,.htm,.mhtml,.txt" hidden></label>
      <span class="ds-err" id="lsErr"></span></div>
    <div class="ds-steps" id="lsSteps"></div>
    <div class="ds-sess" id="lsSess"></div>
  </section>
  <div id="lsOut" class="ds"></div>`;
}
function steps(labels, n, done) {
  clearInterval(TICK); const el = ROOT.querySelector("#lsSteps"), t0 = Date.now();
  const draw = () => { el.innerHTML = labels.map((s, i) => `<span class="${i < n || done ? "ok" : i === n ? "on" : ""}">${i < n || done ? "✓ " : ""}${s}${i === n && !done && Date.now() - t0 > 3000 ? ` · ${Math.round((Date.now() - t0) / 1000)}s` : ""}</span>`).join("") + (!done && Date.now() - t0 > 25000 ? `<span style="border:0">Long program pages can take up to a minute or two…</span>` : ""); };
  draw(); if (!done) TICK = setInterval(() => { if (!ROOT) return clearInterval(TICK); draw(); }, 1000);
}
async function run(task) {
  if (BUSY) return; BUSY = true; const btn = ROOT.querySelector("#lsGo"), err = ROOT.querySelector("#lsErr"); btn.disabled = true; err.textContent = "";
  try { const m = await task(); M = m; SESS.unshift({ id: Date.now(), m }); if (SESS.length > 20) SESS.pop(); draw(); }
  catch (e) { console.error(e); clearInterval(TICK); ROOT.querySelector("#lsSteps").innerHTML = ""; if (e.code === "ai-off") AI = false; err.textContent = "Couldn't summarise that: " + e.message + "."; }
  BUSY = false; btn.disabled = false;
}
const common = () => ({ focus: ROOT.querySelector("#lsFocus").value.trim(), today: isoDay(TODAY()) });
function goLink() {
  let url = ROOT.querySelector("#lsUrl").value.trim();
  if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  if (!/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url)) { ROOT.querySelector("#lsErr").textContent = "Paste a full link, e.g. https://www.canada.ca/…"; return; }
  const deep = ROOT.querySelector("#lsDeep").checked;
  const S = ["Opening the link", deep ? "Reading the page and related pages" : "Reading the page", "Summarising"];
  run(async () => {
    steps(S, 0); setTimeout(() => BUSY && steps(S, 1), 2500);
    let j = await post({ url, deep, ...common() });
    if (j.pdf) {
      steps(["Opening the PDF", "Reading the text", "Summarising"], 1);
      const p = await pdfText(unb64(j.pdf)); j.pdf = null;
      steps(["Opening the PDF", "Reading the text", "Summarising"], 2);
      j = await post({ mode: "text", url: j.url, title: decodeURIComponent((j.url.split("/").pop() || "").replace(/\.pdf$/i, "")), text: p.text, ...common() });
      j.source.kind = `PDF (${p.pages} page${p.pages > 1 ? "s" : ""})`;
    } else j.source.kind = j.source.pages.length > 1 ? `Web page + ${j.source.pages.length - 1} related` : "Web page";
    steps(S, 3, true);
    return build(j.result, j.source);
  });
}
function goFile(file) {
  if (!file) return;
  const S = ["Opening the file", "Summarising"];
  run(async () => {
    steps(S, 0);
    const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [, ""])[1].toLowerCase(), url = ROOT.querySelector("#lsUrl").value.trim();
    let j;
    if (ext === "pdf") { const p = await pdfText(await file.arrayBuffer()); steps(S, 1); j = await post({ mode: "text", url, title: file.name.replace(/\.pdf$/i, ""), text: p.text, ...common() }); j.source.kind = `Saved PDF (${p.pages} page${p.pages > 1 ? "s" : ""})`; }
    else if (ext === "txt") { steps(S, 1); j = await post({ mode: "text", url, title: file.name, text: await file.text(), ...common() }); j.source.kind = "Text file"; }
    else {
      let html = await file.text();
      if (ext === "mhtml") { const m = /<html[\s\S]*<\/html>/i.exec(html.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (x, h) => String.fromCharCode(parseInt(h, 16)))); html = m ? m[0] : html; }
      if (html.length > 3_500_000) throw new Error("that saved page is too large");
      steps(S, 1); j = await post({ mode: "html", url, title: file.name.replace(/\.(html?|mhtml)$/i, ""), html, ...common() }); j.source.kind = "Saved web page";
    }
    steps(S, 2, true);
    return build(j.result, j.source);
  });
}
function sessHtml() { return SESS.length > 1 ? `<span class="ds-note">This session:</span>` + SESS.map((s) => `<button type="button" data-sess="${s.id}" aria-pressed="${s.m === M}" title="${esc(s.m.title)}">${esc(s.m.title)}</button>`).join("") : ""; }
function draw() {
  ROOT.querySelector("#lsSess").innerHTML = sessHtml();
  const out = ROOT.querySelector("#lsOut");
  if (!M) { out.innerHTML = ""; return; }
  K.view(out, M, PROFILE);
}
function mount(body) {
  ROOT = document.createElement("div"); ROOT.className = "ds"; ROOT.innerHTML = `<style>${K.css}</style>` + shell();
  body.innerHTML = ""; body.appendChild(ROOT);
  ROOT.querySelector("#lsGo").onclick = goLink;
  ROOT.querySelector("#lsUrl").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); goLink(); } });
  const f = ROOT.querySelector("#lsFile"); f.onchange = () => { goFile(f.files[0]); f.value = ""; };
  ROOT.querySelector("#lsSess").addEventListener("click", (e) => { const ss = e.target.closest("[data-sess]"); if (!ss) return; const s = SESS.find((x) => x.id === +ss.dataset.sess); if (s) { M = s.m; draw(); } });
  draw();
}
async function load(key, body) {
  KEY = key;
  if (ROOT && body.contains(ROOT)) return; // the console refreshes tabs every minute: keep what's on screen
  if (ROOT) { body.innerHTML = ""; body.appendChild(ROOT); return; }
  if (!K) { body.innerHTML = `<div class="wpa-empty">The summary kit didn't load. Refresh the page.</div>`; return; }
  if (AI == null) AI = await fetch("/api/tools/link-summary", { headers: { "x-admin-key": KEY } }).then((r) => r.json()).then((j) => (j.ok ? !!j.ai : null)).catch(() => null);
  mount(body);
}
function leave() { ROOT = null; M = null; SESS = []; KEY = ""; }
window.WPLinkSum = { load, leave, _test: { build, values, TEMPLATES } };
})();
