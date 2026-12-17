/* Admin → Sign a document (WorkerPool Sign). Sign a document right here in the console, without emailing it out.

   1. Document: upload one or more files (PDF, Word .docx, photos: JPG, PNG, WebP, GIF…). They are turned into one PDF in
      this browser (Word pages are laid out with admin/docx-html.js and drawn with html-to-image) and uploaded.
   2. Signer: full name, email (and an optional title / organization). A 6-digit code is emailed; nothing can be signed
      until it is entered (10 minutes, 5 tries; the verification lasts 2 hours).
   3. Place & sign: Signature, Initials, Date, Full name, Email, Text and Checkbox fields; click the page to place, drag
      to move, the corner to resize, × or Delete to remove. Signature and initials are drawn, typed in a chosen style
      or uploaded (photo of a handwritten signature; the paper turns transparent). Consent, then Sign.
      While scrolling the pages, a floating field dock comes back wherever the scroll stops (bottom of the screen).
      Signature and initials are remembered per signer email (unless unticked) and offered again in a pop-up the next
      time that email signs, but only after that email's code is confirmed again.
   4. The server stamps the fields onto the PDF with NO reference number on the pages, and issues a separate
      Certificate of Signature Authenticity (certificate number, fingerprints, verified email, IP, place, device,
      audit trail, seal). Both can be downloaded and are emailed to the signer. /esign/verify/ checks either the
      signed PDF or the certificate number.
   API: functions/api/selfsign/[[path]].js. */
(function () {
"use strict";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const $ = (s, r) => (r || ROOT).querySelector(s), $$ = (s, r) => [...(r || ROOT).querySelectorAll(s)];
const pdflib = () => (window.__wpPdfLib ||= import("/assets/vendor/pdf-lib/pdf-lib.esm.min.js"));
const pdfjs = () => window.__wpPdfjs || (window.__wpPdfjs = import("/assets/vendor/pdfjs/pdf.min.js").then((m) => { m.GlobalWorkerOptions.workerSrc = "/assets/vendor/pdfjs/pdf.worker.min.js"; return m; }));
const FONTS = ["Dancing Script", "Great Vibes", "Caveat", "Homemade Apple"];
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Regina"; } catch { return "America/Regina"; } })();
const TYPES = [
  ["signature", "✍ Signature", 180, 50], ["initials", "Initials", 64, 36], ["date", "📅 Date signed", 120, 20], ["name", "Full name", 170, 20],
  ["email", "Email", 200, 20], ["text", "Text", 170, 20], ["checkbox", "☑ Checkbox", 14, 14],
];
const TMAP = Object.fromEntries(TYPES.map((t) => [t[0], t]));
const DATEF = [["long", "December 17, 2026"], ["short", "Dec 17, 2026"], ["iso", "2026-12-17"], ["dmy", "17/12/2026"], ["mdy", "12/17/2026"]];
const fmtSize = (n) => n > 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB";
const when = (t) => t ? new Date(t).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }) : "–";

let ROOT = null, KEY = "", S = fresh(), LIST = null, OPEN = null, PJS = null, RENDER_TOKEN = 0;
function fresh() {
  return { view: "new", step: 1, files: [], title: "", busy: "", err: "", doc: null, pdfBytes: null,
    signer: { name: "", email: "", title: "" }, codeSent: false, sess: null, verifiedAt: null,
    fields: [], sel: null, tool: null, sig: null, sigKind: "drawn", init: null, initKind: "drawn", consent: false, emailCopy: true, result: null,
    saved: null, savedInfo: null, savedAsked: false, sigSaved: false, initSaved: false, remember: true };
}

/* ---------------- API ---------------- */
async function api(path, { json, body, headers, method } = {}) {
  const r = await fetch("/api/selfsign/admin/" + path, { method: method || (json || body ? "POST" : "GET"),
    headers: { "x-admin-key": KEY, ...(json ? { "content-type": "application/json" } : {}), ...(headers || {}) }, body: json ? JSON.stringify(json) : body });
  const j = await r.json().catch(() => ({ ok: false, error: `Server error ${r.status}` }));
  if (!j.ok) throw new Error(j.error || "Something went wrong.");
  return j;
}
async function getFile(id, k, open) {
  const r = await fetch(`/api/selfsign/admin/file?id=${encodeURIComponent(id)}&k=${k}`, { headers: { "x-admin-key": KEY } });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || "Download failed."); }
  const name = ((r.headers.get("content-disposition") || "").match(/filename="([^"]+)"/) || [, "document.pdf"])[1];
  const url = URL.createObjectURL(await r.blob());
  if (open) window.open(url, "_blank", "noopener");
  else { const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

/* ---------------- styles ---------------- */
const CSS = `
.ss{max-width:1100px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.ss-top{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap}
.ss-top h2{font-family:var(--display);font-size:1.6rem;margin:0}.ss-top p{margin:2px 0 0;color:var(--muted);font-size:.86rem;max-width:70ch}
.ss-seg{display:flex;border:1px solid var(--line);border-radius:999px;padding:3px;background:var(--surface)}
.ss-seg button{font:inherit;font-size:.84rem;font-weight:600;border:0;background:none;color:var(--muted);padding:6px 14px;border-radius:999px;cursor:pointer}
.ss-seg button[aria-pressed="true"]{background:var(--accent);color:var(--surface)}
.ss-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px 18px;display:flex;flex-direction:column;gap:12px;min-width:0}
.ss-card h3{margin:0;font-family:var(--display);font-size:1.08rem}
.ss-steps{display:flex;gap:6px;flex-wrap:wrap;font-size:.8rem}
.ss-steps span{padding:4px 10px;border-radius:999px;border:1px solid var(--line);color:var(--muted);font-weight:600}
.ss-steps span.on{background:var(--accent);border-color:var(--accent);color:var(--surface)}.ss-steps span.done{color:var(--accent);border-color:var(--accent)}
.ss-drop{border:2px dashed var(--line);border-radius:12px;padding:26px 14px;text-align:center;color:var(--muted);cursor:pointer}
.ss-drop.over{border-color:var(--accent);background:var(--accent-soft)}
.ss-files{display:flex;flex-direction:column;gap:6px}
.ss-file{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-size:.88rem}
.ss-file b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ss-file small{color:var(--muted)}
.ss-ib{font:inherit;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:8px;padding:2px 8px;cursor:pointer;font-size:.8rem}
.ss-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.ss-f{display:flex;flex-direction:column;gap:4px;font-size:.84rem;font-weight:600}
.ss input[type=text],.ss input[type=email],.ss input:not([type]),.ss select,.ss textarea{font:inherit;font-weight:400;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:8px 10px;width:100%;min-width:0}
.ss-b{font:inherit;font-weight:600;font-size:.86rem;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:999px;padding:8px 16px;cursor:pointer;text-decoration:none;display:inline-flex;gap:6px;align-items:center}
.ss-b.p{background:var(--accent);border-color:var(--accent);color:var(--surface)}.ss-b.gold{background:#e8a317;border-color:#e8a317;color:#1b2628}
.ss-b:disabled{opacity:.5;cursor:default}.ss-b.red{color:#b3412e;border-color:#b3412e}
.ss-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ss-note{font-size:.8rem;color:var(--muted);margin:0}.ss-err{color:#b3412e;font-size:.86rem;font-weight:600;margin:0}.ss-ok{color:#2f7a4f;font-weight:600}
.ss-busy{font-size:.86rem;color:var(--muted)}
.ss-code{font:600 1.4rem/1 Consolas,Menlo,monospace!important;letter-spacing:.35em;max-width:200px;text-align:center}
.ss-bar{position:relative;z-index:5;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:8px 10px;display:flex;flex-direction:column;gap:8px;box-shadow:0 4px 14px rgba(0,0,0,.06)}
.ss-tools{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.ss-tool{font:inherit;font-size:.82rem;font-weight:600;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:8px;padding:6px 10px;cursor:pointer}
.ss-tool[aria-pressed="true"]{background:#e8a317;border-color:#e8a317;color:#1b2628}
.ss-adopt{display:flex;align-items:center;gap:6px;border:1px dashed var(--line);border-radius:8px;padding:3px 8px;font-size:.8rem;cursor:pointer;background:none;color:var(--fg);font-family:inherit}
.ss-adopt img{height:24px;max-width:110px;background:#fff;border-radius:3px}
.ss-props{display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:.82rem;border-top:1px solid var(--line);padding-top:8px}
.ss-props select,.ss-props input{width:auto!important;padding:4px 8px!important}
.ss-pages{display:flex;flex-direction:column;gap:18px;align-items:center;padding:6px 0}
.ss-pg{position:relative;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.18);width:100%;max-width:880px}
.ss-pg canvas{display:block;width:100%;height:auto}
.ss-pg .ss-n{position:absolute;right:0;top:-17px;font-size:.72rem;color:var(--muted)}
.ss-ov{position:absolute;inset:0}.ss-ov.placing{cursor:crosshair}
.ss-fl{position:absolute;display:flex;align-items:center;justify-content:flex-start;border:1.5px dashed rgba(232,163,23,.95);background:rgba(232,163,23,.16);border-radius:3px;color:#111;font-family:Helvetica,Arial,sans-serif;overflow:visible;touch-action:none;user-select:none;cursor:move;box-sizing:border-box}
.ss-fl.sel{border-style:solid;border-color:#c98400;box-shadow:0 0 0 2px rgba(232,163,23,.35)}
.ss-fl img{max-width:100%;max-height:100%;pointer-events:none}
.ss-fl.signature img{margin-right:auto}.ss-fl.initials{justify-content:center}
.ss-fl .ph{font:600 11px system-ui,sans-serif;color:#7a5300;padding:0 4px;white-space:nowrap;overflow:hidden;pointer-events:none}
.ss-fl .tx{white-space:nowrap;overflow:hidden;padding:0 1px;pointer-events:none;line-height:1}
.ss-fl input.ti{width:100%;height:100%;border:0;background:rgba(255,255,255,.7);padding:0 2px;font-family:Helvetica,Arial,sans-serif;color:#111;cursor:text}
.ss-fl.checkbox{justify-content:center;background:#fff;border:1.2px solid #222}.ss-fl.checkbox span{font:700 12px system-ui;pointer-events:none}
.ss-fl .x,.ss-fl .rs,.ss-fl .gr{position:absolute;display:none;width:18px;height:18px;border-radius:50%;background:#c98400;color:#fff;font:700 12px/18px system-ui;text-align:center;cursor:pointer;touch-action:none}
.ss-fl.sel .x,.ss-fl.sel .rs,.ss-fl.sel .gr{display:block}
.ss-fl .x{right:-10px;top:-10px}.ss-fl .rs{right:-9px;bottom:-9px;cursor:nwse-resize;border-radius:4px;width:14px;height:14px}.ss-fl .gr{left:-10px;top:-10px;cursor:move;font-size:10px}
.ss-final{display:flex;flex-direction:column;gap:10px}
.ss-cb{display:flex;gap:9px;align-items:flex-start;font-size:.88rem;cursor:pointer}.ss-cb input{margin-top:3px}
.ss-cert{font:700 1.5rem Consolas,Menlo,monospace;letter-spacing:.04em;color:var(--accent)}
.ss-tbl{width:100%;border-collapse:collapse;font-size:.86rem}.ss-tbl th{text-align:left;color:var(--muted);font-weight:600;font-size:.76rem;text-transform:uppercase;letter-spacing:.05em;padding:6px 8px;border-bottom:1px solid var(--line)}
.ss-tbl td{padding:8px;border-bottom:1px solid var(--line);vertical-align:top}.ss-tbl tr.r{cursor:pointer}.ss-tbl tr.r:hover td{background:var(--accent-soft)}
.ss-pill{display:inline-block;font-size:.72rem;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--accent-soft);color:var(--accent)}
.ss-pill.rev{background:#f6dcd6;color:#b3412e}.ss-pill.dr{background:var(--bg);color:var(--muted)}
.ss-ev{font-size:.8rem;display:grid;grid-template-columns:150px 1fr;gap:3px 10px}.ss-ev span:nth-child(odd){color:var(--muted)}
.ss-mono{font-family:Consolas,Menlo,monospace;font-size:.76rem;word-break:break-all;color:var(--muted)}
.ss-m{position:fixed;inset:0;z-index:80;background:rgba(10,20,22,.5);display:flex;align-items:flex-start;justify-content:center;overflow-y:auto;padding:max(16px,env(safe-area-inset-top,0px)) 12px 24px}
.ss-mb{background:var(--surface);color:var(--fg);border:1px solid var(--line);border-radius:16px;max-width:640px;width:100%;padding:16px 18px;display:flex;flex-direction:column;gap:12px}
.ss-mb h3{margin:0;font-family:var(--display)}
.ss-tabs{display:flex;gap:4px;background:var(--bg);border-radius:10px;padding:3px}
.ss-tabs button{flex:1;font:inherit;font-weight:600;font-size:.86rem;border:0;background:none;color:var(--muted);padding:7px;border-radius:8px;cursor:pointer}
.ss-tabs button[aria-selected="true"]{background:var(--surface);color:var(--fg);box-shadow:0 1px 3px rgba(0,0,0,.12)}
.ss-pad{position:relative;border:1px solid var(--line);border-radius:10px;background:#fff;height:170px;touch-action:none}
.ss-pad canvas{display:block;width:100%;height:100%;cursor:crosshair}
.ss-pad .base{position:absolute;left:16px;right:16px;bottom:34px;border-bottom:1px solid #c9d1d3;pointer-events:none}
.ss-pad .hint{position:absolute;left:16px;bottom:12px;font-size:.72rem;color:#8a989b;pointer-events:none}
.ss-styles{display:flex;flex-direction:column;gap:6px;max-height:300px;overflow:auto}
.ss-styles label{display:flex;align-items:center;gap:10px;border:1px solid var(--line);border-radius:10px;padding:6px 12px;cursor:pointer;background:#fff;color:#14213d}
.ss-styles label span{font-size:30px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ss-up{border:1px dashed var(--line);border-radius:10px;padding:16px;text-align:center;background:#fff;min-height:120px;display:flex;align-items:center;justify-content:center;color:#5a696b;cursor:pointer}
.ss-up img{max-height:120px;max-width:100%}
.ss-wk{position:fixed;left:-100000px;top:0;background:#fff}
.ss-dock{position:fixed;left:50%;bottom:max(14px,env(safe-area-inset-bottom,0px));transform:translate(-50%,0);z-index:70;max-width:calc(100vw - 20px);
  background:var(--surface);color:var(--fg);border:1px solid var(--line);border-radius:16px;box-shadow:0 8px 28px rgba(0,0,0,.22);padding:6px;display:none;flex-direction:column;gap:5px;
  transition:opacity .18s,transform .18s;font-family:var(--body)}
.ss-dock.on{display:flex}.ss-dock.moving{opacity:0;transform:translate(-50%,14px);pointer-events:none}
.ss-dock .r{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;align-items:center}.ss-dock .r::-webkit-scrollbar{display:none}
.ss-dock button{flex:none;font:inherit;font-size:.78rem;font-weight:600;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:10px;padding:7px 9px;cursor:pointer;white-space:nowrap}
.ss-dock button[aria-pressed="true"]{background:#e8a317;border-color:#e8a317;color:#1b2628}
.ss-dock .h{font-size:.74rem;color:var(--muted);padding:0 6px;white-space:nowrap}.ss-dock .del{color:#b3412e}
.ss-saved{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--accent-soft);font-size:.84rem}
.ss-saved img,.ss-pv img{height:46px;max-width:220px;background:#fff;border-radius:6px;padding:4px;border:1px solid var(--line)}
.ss-pv{display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end}.ss-pv div{display:flex;flex-direction:column;gap:4px;font-size:.78rem;color:var(--muted)}
`;

/* ---------------- top-level render ---------------- */
function render() {
  if (!ROOT) return;
  const steps = ["Document", "Verify signer", "Place & sign", "Done"];
  ROOT.innerHTML = `<style>${CSS}</style><div class="ss">
    <div class="ss-top"><div><h2>Sign a document</h2><p>Sign here in the console after confirming the signer's email. No reference number is printed on the pages: a separate Certificate of Signature Authenticity proves the signatures are genuine.</p></div>
      <div class="ss-seg"><button type="button" data-v="new" aria-pressed="${S.view === "new"}">New signing</button><button type="button" data-v="list" aria-pressed="${S.view === "list"}">Signed documents${LIST ? ` (${LIST.filter((d) => d.status !== "draft").length})` : ""}</button></div></div>
    ${S.view === "list" ? `<div id="ssList"></div>` : `<div class="ss-steps">${steps.map((t, i) => `<span class="${i + 1 === S.step ? "on" : i + 1 < S.step ? "done" : ""}">${i + 1 < S.step ? "✓ " : ""}${t}</span>`).join("")}</div>
    <div id="ssBody"></div>`}
  </div>`;
  $$(".ss-seg button").forEach((b) => b.onclick = () => { S.view = b.dataset.v; render(); if (S.view === "list") loadList(); });
  if (S.view === "list") { dockRemove(); return renderList(); }
  if (S.step !== 3 || S.view !== "new") dockRemove();
  if (S.step === 1) step1(); else if (S.step === 2) step2(); else if (S.step === 3) step3(); else step4();
}
const busyHtml = () => S.busy ? `<p class="ss-busy">⏳ ${esc(S.busy)}</p>` : "";
const errHtml = () => S.err ? `<p class="ss-err">${esc(S.err)}</p>` : "";
async function run(label, fn) {
  if (S.busy) return;
  S.busy = label; S.err = ""; paint();
  try { await fn(); } catch (e) { S.err = e.message || String(e); }
  S.busy = ""; paint();
}
let paint = () => render();

/* ---------------- step 1: document ---------------- */
function step1() {
  const body = $("#ssBody");
  const draw = () => {
    body.innerHTML = `<div class="ss-card"><h3>1. Choose the document</h3>
      <div class="ss-drop" id="ssDrop" tabindex="0">Drop files here, or <u>choose files</u><br><small>PDF, Word (.docx) or photos (JPG, PNG, WebP…). Several files are joined in the order listed.</small>
        <input type="file" id="ssIn" multiple hidden accept=".pdf,application/pdf,.docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*"></div>
      ${S.files.length ? `<div class="ss-files">${S.files.map((f, i) => `<div class="ss-file"><span>${/\.pdf$/i.test(f.name) ? "📄" : /\.docx?$/i.test(f.name) ? "📝" : "🖼"}</span><b>${esc(f.name)}</b><small>${fmtSize(f.size)}</small>
        <button class="ss-ib" type="button" data-up="${i}" ${i ? "" : "disabled"} title="Move up">↑</button><button class="ss-ib" type="button" data-dn="${i}" ${i < S.files.length - 1 ? "" : "disabled"} title="Move down">↓</button><button class="ss-ib" type="button" data-rm="${i}" title="Remove">✕</button></div>`).join("")}</div>
        <label class="ss-f">Document title<input id="ssTitle" value="${esc(S.title)}" maxlength="160" placeholder="e.g. Retainer agreement"></label>` : ""}
      ${errHtml()}${busyHtml()}
      <div class="ss-row"><button class="ss-b p" type="button" id="ssGo" ${S.files.length && !S.busy ? "" : "disabled"}>Continue</button></div>
      <p class="ss-note">Word files are laid out page by page in this browser. Check the pages in the next step; for complex layouts use Word's File → Save As → PDF and upload the PDF.</p></div>`;
    const d = $("#ssDrop"), inp = $("#ssIn");
    d.onclick = () => inp.click(); d.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); } };
    d.ondragover = (e) => { e.preventDefault(); d.classList.add("over"); }; d.ondragleave = () => d.classList.remove("over");
    d.ondrop = (e) => { e.preventDefault(); d.classList.remove("over"); add([...e.dataTransfer.files]); };
    inp.onchange = () => add([...inp.files]);
    $$("[data-up]").forEach((b) => b.onclick = () => { const i = +b.dataset.up; [S.files[i - 1], S.files[i]] = [S.files[i], S.files[i - 1]]; draw(); });
    $$("[data-dn]").forEach((b) => b.onclick = () => { const i = +b.dataset.dn; [S.files[i + 1], S.files[i]] = [S.files[i], S.files[i + 1]]; draw(); });
    $$("[data-rm]").forEach((b) => b.onclick = () => { S.files.splice(+b.dataset.rm, 1); draw(); });
    const t = $("#ssTitle"); if (t) t.oninput = () => { S.title = t.value; };
    const go = $("#ssGo"); if (go) go.onclick = () => run("Preparing the document…", upload);
  };
  const add = (fs) => {
    for (const f of fs) S.files.push(f);
    if (!S.title && S.files[0]) S.title = S.files[0].name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").slice(0, 160);
    S.err = ""; draw();
  };
  paint = draw; draw();
}

async function upload() {
  const L = await pdflib(), out = await L.PDFDocument.create();
  for (let i = 0; i < S.files.length; i++) {
    const f = S.files[i];
    S.busy = `Reading ${f.name} (${i + 1} of ${S.files.length})…`; paint();
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      let src;
      try { src = await L.PDFDocument.load(bytes); } catch (e) { throw new Error(/encrypt/i.test(e.message) ? `${f.name} is password-protected. Remove the password and try again.` : `${f.name} couldn't be read as a PDF.`); }
      if (src.isEncrypted) throw new Error(`${f.name} is password-protected. Remove the password (print it to a new PDF) and try again.`);
      for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
    } else if (/\.doc$/i.test(f.name)) {
      throw new Error(`${f.name} is an old .doc file. Open it in Word and save it as .docx or PDF, then add it again.`);
    } else if (/\.docx$/i.test(f.name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
      await wordPages(bytes, f.name, out, L);
    } else if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif|tiff?)$/i.test(f.name)) {
      await imagePage(f, out);
    } else throw new Error(`${f.name}: upload a PDF, Word (.docx) or image file.`);
  }
  if (!out.getPageCount()) throw new Error("No pages found.");
  S.busy = "Uploading…"; paint();
  const bytes = await out.save();
  if (bytes.length > 25e6) throw new Error(`The combined document is ${fmtSize(bytes.length)} (limit 25 MB). Compress it in PDF tools first.`);
  const j = await api("new", { body: bytes, headers: { "content-type": "application/pdf", "x-title": encodeURIComponent(S.title || "Document"), "x-files": encodeURIComponent(JSON.stringify(S.files.map((f) => f.name))) } });
  S.doc = j.doc; S.pdfBytes = bytes; S.step = 2; S.fields = []; paint = render; render();
}

// One image → one page (Letter, or A4-wide landscape for wide photos), turned upright and re-encoded as JPEG.
async function imagePage(f, out) {
  let bmp;
  try { bmp = await createImageBitmap(f, { imageOrientation: "from-image" }); }
  catch {
    bmp = await new Promise((ok, no) => { const im = new Image(), u = URL.createObjectURL(f); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => { URL.revokeObjectURL(u); no(new Error(`${f.name} couldn't be opened in this browser. Save it as JPG or PNG and try again.`)); }; im.src = u; });
  }
  const max = 2400, k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  const jpg = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.9));
  const img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
  const land = c.width > c.height * 1.15, W = land ? 792 : 612, H = land ? 612 : 792, M = 28, s = Math.min((W - 2 * M) / img.width, (H - 2 * M) / img.height);
  const page = out.addPage([W, H]);
  page.drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
}

// Word (.docx) → pages: laid out with WPDocx, split into pages by block, each page drawn as an image.
const loadH2I = () => window.htmlToImage ? Promise.resolve() : (window.__ssH2I ||= new Promise((ok, no) => { const s = document.createElement("script"); s.src = "/assets/vendor/html-to-image/html-to-image.js"; s.onload = ok; s.onerror = () => { window.__ssH2I = null; no(new Error("The page drawing library didn't load.")); }; document.head.appendChild(s); }));
async function wordPages(bytes, name, out) {
  if (!window.WPDocx) throw new Error("The Word reader didn't load. Refresh the page.");
  await loadH2I();
  const r = await window.WPDocx.convert(bytes, name), p = r.page, px = (pt) => pt * 96 / 72;
  const hasHF = !!(r.header.html || r.footer.html);
  const topM = p.top, botM = p.bottom, cw = px(p.w - p.left - p.right), ch = px(p.h - topM - botM);
  const css = window.WPDocx.layout(r).css;
  const wk = document.createElement("div"); wk.className = "ss-wk";
  wk.innerHTML = `<style>${css}</style><div class="dx" id="ssMeasure" style="width:${cw}px;position:relative">${r.html}</div>`;
  document.body.appendChild(wk);
  try {
    const box = wk.querySelector("#ssMeasure");
    await Promise.all([...box.querySelectorAll("img")].map((im) => im.complete ? 0 : new Promise((ok) => { im.onload = im.onerror = ok; })));
    const kids = [...box.children];
    // split into pages at block boundaries (and at Word page breaks)
    const pages = []; let cur = [], start = 0;
    for (const el of kids) {
      const top = el.offsetTop, bottom = top + el.offsetHeight;
      const brk = el.classList.contains("dx-pb") || !!el.querySelector(".dx-pb");
      if (cur.length && (brk || bottom - start > ch)) { pages.push(cur); cur = []; start = top; }
      if (!cur.length) start = top;
      cur.push(el);
    }
    if (cur.length) pages.push(cur);
    const W = px(p.w), H = px(p.h);
    for (let i = 0; i < pages.length; i++) {
      S.busy = `Laying out ${name}: page ${i + 1} of ${pages.length}…`; paint();
      const pg = document.createElement("div");
      pg.style.cssText = `width:${W}px;height:${H}px;background:#fff;position:relative;overflow:hidden`;
      pg.innerHTML = `${hasHF && r.header.html ? `<div class="dx" style="position:absolute;left:${px(p.left)}px;width:${cw}px;top:${px(p.header || 36)}px">${r.header.html}</div>` : ""}
        <div class="dx" style="position:absolute;left:${px(p.left)}px;top:${px(topM)}px;width:${cw}px;height:${ch}px;overflow:hidden"></div>
        ${hasHF && r.footer.html ? `<div class="dx" style="position:absolute;left:${px(p.left)}px;width:${cw}px;bottom:${px(p.footer || 36)}px">${r.footer.html}</div>` : ""}`;
      const body = pg.children[hasHF && r.header.html ? 1 : 0];
      for (const el of pages[i]) body.appendChild(el.cloneNode(true));
      const f = body.firstElementChild; if (f) f.style.marginTop = "0";
      wk.appendChild(pg);
      const canvas = await window.htmlToImage.toCanvas(pg, { pixelRatio: 2, backgroundColor: "#fff", skipFonts: true, width: W, height: H });
      pg.remove();
      const jpg = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
      const img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
      out.addPage([p.w, p.h]).drawImage(img, { x: 0, y: 0, width: p.w, height: p.h });
    }
  } catch (e) {
    if (/security|tainted/i.test(e.message || "")) throw new Error(`This browser couldn't draw ${name}. Use Chrome or Edge, or save it as PDF in Word.`);
    throw e;
  } finally { wk.remove(); window.WPDocx.release(r); }
}

/* ---------------- saved signatures (per signer email) ---------------- */
let LOOKUP_T = 0;
function savedNoteHtml() {
  const i = S.savedInfo;
  if (!i || !i.exists || i.email !== (S.signer.email || "").toLowerCase()) return "";
  return `<div class="ss-saved">✍ <span><b>Saved signature on file</b> for ${esc(i.email)}${i.name ? ` (${esc(i.name)})` : ""}${i.has_init ? ", with initials" : ""}. It pops up ready to use as soon as the code is confirmed.</span></div>`;
}
function lookupSaved(v) {
  clearTimeout(LOOKUP_T);
  const email = String(v || "").trim().toLowerCase();
  LOOKUP_T = setTimeout(async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { S.savedInfo = null; } else {
      try { const j = await api("saved?email=" + encodeURIComponent(email)); S.savedInfo = { ...j, email }; } catch { S.savedInfo = null; }
      if (S.savedInfo && S.savedInfo.exists && !S.signer.name.trim() && S.savedInfo.name) { S.signer.name = S.savedInfo.name; const n = $("#ssName"); if (n && !n.value) n.value = S.savedInfo.name; }
    }
    const box = $("#ssSavedNote"); if (box) box.innerHTML = savedNoteHtml();
  }, 350);
}
function offerSaved() {
  const sv = S.saved; if (!sv || S.savedAsked) return;
  S.savedAsked = true;
  const m = document.createElement("div"); m.className = "ss-m";
  m.innerHTML = `<div class="ss-mb" role="dialog" aria-label="Saved signature"><h3>Welcome back, ${esc(S.signer.name)}</h3>
    <p class="ss-note" style="font-size:.88rem">This signature${sv.init ? " and these initials were" : " was"} saved for <b>${esc(S.signer.email)}</b> ${sv.updated ? `on ${when(sv.updated).replace(/\.$/, "")}` : "earlier"}. The email has just been verified again, so it can be used.</p>
    <div class="ss-pv">${sv.sig ? `<div><img src="${sv.sig}" alt="Saved signature">Signature</div>` : ""}${sv.init ? `<div><img src="${sv.init}" alt="Saved initials">Initials</div>` : ""}</div>
    <div class="ss-row"><button class="ss-b p" type="button" data-use>Use saved signature</button><button class="ss-b" type="button" data-new>Create a new one</button><button class="ss-ib" type="button" data-forget style="margin-left:auto;color:#b3412e">Forget it</button></div></div>`;
  document.body.appendChild(m);
  m.querySelector("[data-use]").onclick = () => {
    if (sv.sig) { S.sig = sv.sig; S.sigKind = sv.sig_kind || "drawn"; S.sigSaved = true; }
    if (sv.init) { S.init = sv.init; S.initKind = sv.init_kind || "drawn"; S.initSaved = true; }
    m.remove(); refreshFields(); bar(); final();
  };
  m.querySelector("[data-new]").onclick = () => m.remove();
  m.querySelector("[data-forget]").onclick = async () => {
    if (!confirm(`Delete the saved signature for ${S.signer.email}?`)) return;
    try { await api("forget", { json: { email: S.signer.email } }); S.saved = null; S.savedInfo = null; S.remember = false; m.remove(); final(); } catch (e) { alert(e.message); }
  };
}

/* ---------------- step 2: verify the signer ---------------- */
function step2() {
  const body = $("#ssBody"), d = S.doc;
  const draw = () => {
    const v = !!S.sess;
    body.innerHTML = `<div class="ss-card"><div class="ss-row" style="justify-content:space-between"><h3>2. Who is signing?</h3><button class="ss-ib" type="button" id="ssRestart">Start over</button></div>
      <p class="ss-note">📄 <b>${esc(d.title)}</b> · ${d.pages} page${d.pages > 1 ? "s" : ""} · ${fmtSize(d.orig_size)}</p>
      <div class="ss-grid">
        <label class="ss-f">Signer's full name<input id="ssName" value="${esc(S.signer.name)}" autocomplete="name" maxlength="120" ${v ? "disabled" : ""}></label>
        <label class="ss-f">Signer's email<input id="ssEmail" type="email" value="${esc(S.signer.email)}" autocomplete="email" maxlength="160" ${v ? "disabled" : ""}></label>
        <label class="ss-f">Title / organization <span style="font-weight:400;color:var(--muted)">(optional)</span><input id="ssRole" value="${esc(S.signer.title)}" maxlength="120" placeholder="e.g. RCIC, Director" ${v ? "disabled" : ""}></label>
      </div>
      <div id="ssSavedNote">${savedNoteHtml()}</div>
      ${v ? `<p class="ss-ok">✓ ${esc(S.signer.email)} verified ${when(S.verifiedAt)}</p><div class="ss-row"><button class="ss-b p" type="button" id="ssNext">Continue to place fields</button></div>` : `
      <div class="ss-row"><button class="ss-b p" type="button" id="ssSend" ${S.busy ? "disabled" : ""}>${S.codeSent ? "Send a new code" : "Email a verification code"}</button></div>
      ${S.codeSent ? `<div class="ss-row"><input id="ssCode" class="ss-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••"><button class="ss-b gold" type="button" id="ssVer" ${S.busy ? "disabled" : ""}>Verify</button></div>
        <p class="ss-note">A 6-digit code was sent to <b>${esc(S.signer.email)}</b>. It works for 10 minutes. Check spam if it doesn't arrive.</p>` : `<p class="ss-note">The signer must enter the code from their email before anything can be signed. That check is recorded on the certificate.</p>`}`}
      ${errHtml()}${busyHtml()}</div>`;
    const keep = () => { if (S.sess) return; S.signer.name = $("#ssName").value.trim(); S.signer.email = $("#ssEmail").value.trim().toLowerCase(); S.signer.title = $("#ssRole").value.trim(); };
    ["#ssName", "#ssEmail", "#ssRole"].forEach((s) => { const el = $(s); if (el) el.oninput = keep; });
    const em = $("#ssEmail"); if (em && !S.sess) { em.addEventListener("input", () => lookupSaved(em.value)); if (em.value) lookupSaved(em.value); }
    $("#ssRestart").onclick = () => { if (confirm("Start over with a different document?")) { S = fresh(); render(); } };
    const send = $("#ssSend"); if (send) send.onclick = () => { keep(); run("Sending the code…", async () => { await api("code", { json: { id: d.id, name: S.signer.name, email: S.signer.email, title: S.signer.title } }); S.codeSent = true; S.sess = null; }); };
    const ver = $("#ssVer"), code = $("#ssCode");
    const doVer = () => run("Checking the code…", async () => { const j = await api("confirm", { json: { id: d.id, code: code.value } }); S.sess = j.sess; S.verifiedAt = j.verified_at; S.saved = j.saved || null; S.savedAsked = false; S.step = 3; paint = render; });
    if (ver) ver.onclick = () => { if (code.value.length === 6) doVer(); else S.err = "Enter the 6-digit code.", paint(); };
    if (code) { code.focus(); code.oninput = () => { code.value = code.value.replace(/\D/g, "").slice(0, 6); if (code.value.length === 6) doVer(); }; }
    const nx = $("#ssNext"); if (nx) nx.onclick = () => { S.step = 3; render(); };
  };
  paint = draw; draw();
}

/* ---------------- step 3: place fields and sign ---------------- */
const pageSize = (i) => { const s = S.doc.page_sizes[i] || [612, 792]; return { w: s[0], h: s[1] }; };
const today = (fmt) => {
  const d = new Date(), p = (o) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, ...o }).format(d);
  const y = p({ year: "numeric" }), m = p({ month: "2-digit" }), day = p({ day: "2-digit" });
  return fmt === "iso" ? `${y}-${m}-${day}` : fmt === "dmy" ? `${day}/${m}/${y}` : fmt === "mdy" ? `${m}/${day}/${y}` :
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: fmt === "short" ? "short" : "long", day: "numeric" }).format(d);
};
const initialsOf = (n) => String(n || "").trim().split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase()).slice(0, 3).join("");

function step3() {
  const body = $("#ssBody");
  body.innerHTML = `<div class="ss-bar" id="ssBar"></div><div class="ss-pages" id="ssPages"></div>
    <div class="ss-card ss-final" id="ssFinal"></div>`;
  paint = () => { bar(); final(); };
  bar(); final(); pagesView(); dockInit();
  document.removeEventListener("keydown", onKey); document.addEventListener("keydown", onKey);
  setTimeout(offerSaved, 250);
}

/* floating field dock: the toolbar scrolls away with the page, so a copy floats at the bottom of the screen and comes
   back each time scrolling stops (it fades out while the page is moving so it never hides what you're looking at) */
let DOCK = null, DOCK_IO = null, DOCK_T = 0, DOCK_CHK = 0, BAR_IN = true;
function dockRemove() {
  if (DOCK) DOCK.remove(); DOCK = null;
  if (DOCK_IO) DOCK_IO.disconnect(); DOCK_IO = null;
  window.removeEventListener("scroll", dockScroll, true); clearInterval(DOCK_CHK);
}
function dockInit() {
  dockRemove();
  DOCK = document.createElement("div"); DOCK.className = "ss-dock"; DOCK.setAttribute("role", "toolbar"); DOCK.setAttribute("aria-label", "Add a field");
  document.body.appendChild(DOCK);
  BAR_IN = true;
  DOCK_IO = new IntersectionObserver(([e]) => { BAR_IN = e.isIntersecting; dockShow(); }, { threshold: 0 });
  DOCK_IO.observe($("#ssBar"));
  window.addEventListener("scroll", dockScroll, true);
  // the console swaps tabs without telling us: drop the dock once this screen is gone
  DOCK_CHK = setInterval(() => { if (!document.getElementById("ssBar") || S.step !== 3) dockRemove(); }, 800);
  dockPaint();
}
function dockScroll() {
  if (!DOCK) return;
  DOCK.classList.add("moving"); clearTimeout(DOCK_T);
  DOCK_T = setTimeout(() => { if (DOCK) DOCK.classList.remove("moving"); }, 220);
}
function dockShow() { if (DOCK) DOCK.classList.toggle("on", !BAR_IN && S.step === 3); }
function dockPaint() {
  if (!DOCK) return;
  const f = S.fields.find((x) => x.id === S.sel);
  const short = { signature: "✍ Signature", initials: "Initials", date: "📅 Date", name: "Name", email: "Email", text: "Text", checkbox: "☑ Box" };
  DOCK.innerHTML = `${S.tool ? `<div class="r"><span class="h">Tap the page where <b>${esc(TMAP[S.tool][1])}</b> goes</span><button type="button" data-cancel>Cancel</button></div>` :
      f ? `<div class="r"><span class="h">${esc(TMAP[f.type][1])} selected</span><button type="button" data-dup>Copy to every page</button><button type="button" class="del" data-del>Remove</button><button type="button" data-done>Done</button></div>` : ""}
    <div class="r">${TYPES.map(([t]) => `<button type="button" data-dt="${t}" aria-pressed="${S.tool === t}">${short[t]}</button>`).join("")}
      <button type="button" data-ds="signature" title="Signature">${S.sig ? "✓ Sig" : "Set signature"}</button></div>`;
  DOCK.querySelectorAll("[data-dt]").forEach((b) => b.onclick = () => { S.tool = S.tool === b.dataset.dt ? null : b.dataset.dt; S.sel = null; bar(); refreshFields(); setPlacing(); });
  const q = (k) => DOCK.querySelector(k);
  if (q("[data-cancel]")) q("[data-cancel]").onclick = () => { S.tool = null; bar(); setPlacing(); };
  if (q("[data-del]")) q("[data-del]").onclick = () => removeField(f.id);
  if (q("[data-dup]")) q("[data-dup]").onclick = () => { for (let i = 0; i < S.doc.pages; i++) if (i !== f.page) S.fields.push({ ...f, id: uid(), page: i }); refreshFields(); final(); };
  if (q("[data-done]")) q("[data-done]").onclick = () => { S.sel = null; refreshFields(); bar(); };
  q("[data-ds]").onclick = () => adopt("signature");
  dockShow();
}
function onKey(e) {
  if (!ROOT || !ROOT.isConnected || S.step !== 3 || !S.sel) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || "")) return;
  if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeField(S.sel); }
  if (e.key === "Escape") { S.sel = null; S.tool = null; refreshFields(); bar(); }
}
function bar() {
  const el = $("#ssBar"); if (!el) return;
  const f = S.fields.find((x) => x.id === S.sel);
  el.innerHTML = `<div class="ss-tools"><span class="ss-note" style="margin-right:4px">${S.tool ? `Click the page to place <b>${esc(TMAP[S.tool][1])}</b>` : "Add a field:"}</span>
      ${TYPES.map(([t, label]) => `<button class="ss-tool" type="button" data-tool="${t}" aria-pressed="${S.tool === t}">${label}</button>`).join("")}
      <button class="ss-tool" type="button" id="ssEvery" title="Initials at the bottom right of every page">Initials on every page</button></div>
    <div class="ss-tools">
      <button class="ss-adopt" type="button" data-adopt="signature">Signature: ${S.sig ? `<img src="${S.sig}" alt="">` : "<b>set up</b>"}</button>
      <button class="ss-adopt" type="button" data-adopt="initials">Initials: ${S.init ? `<img src="${S.init}" alt="">` : "<b>set up</b>"}</button>
      <span class="ss-note">Signing as <b>${esc(S.signer.name)}</b> &lt;${esc(S.signer.email)}&gt; ✓ verified</span></div>
    ${f ? `<div class="ss-props"><b>${esc(TMAP[f.type][1])}</b> on page ${f.page + 1}
      ${f.type === "date" ? `<label>Format <select id="ssFmt">${DATEF.map(([v, l]) => `<option value="${v}" ${f.fmt === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}
      ${["date", "name", "email", "text"].includes(f.type) ? `<label>Text size <select id="ssSize">${[8, 9, 10, 11, 12, 14, 16, 18].map((n) => `<option ${+f.size === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>` : ""}
      <button class="ss-ib" type="button" id="ssDup">Copy to every page</button><button class="ss-ib" type="button" id="ssDel" style="color:#b3412e">Remove</button></div>` : ""}`;
  $$("[data-tool]", el).forEach((b) => b.onclick = () => { S.tool = S.tool === b.dataset.tool ? null : b.dataset.tool; S.sel = null; bar(); refreshFields(); setPlacing(); });
  $$("[data-adopt]", el).forEach((b) => b.onclick = () => adopt(b.dataset.adopt));
  $("#ssEvery", el).onclick = () => {
    for (let i = 0; i < S.doc.pages; i++) { const ps = pageSize(i); S.fields.push(mk("initials", i, 1 - (64 + 36) / ps.w, 1 - (36 + 30) / ps.h)); }
    refreshFields(); final(); if (!S.init) adopt("initials");
  };
  const fmt = $("#ssFmt", el); if (fmt) fmt.onchange = () => { f.fmt = fmt.value; refreshFields(); };
  const sz = $("#ssSize", el); if (sz) sz.onchange = () => { f.size = +sz.value; refreshFields(); };
  const dup = $("#ssDup", el); if (dup) dup.onclick = () => { for (let i = 0; i < S.doc.pages; i++) if (i !== f.page) S.fields.push({ ...f, id: uid(), page: i }); refreshFields(); final(); };
  const del = $("#ssDel", el); if (del) del.onclick = () => removeField(f.id);
  dockPaint();
}
const uid = () => Math.random().toString(36).slice(2, 10);
function mk(type, page, x, y) {
  const ps = pageSize(page), t = TMAP[type], w = t[2] / ps.w, h = t[3] / ps.h;
  return { id: uid(), type, page, x: Math.max(0, Math.min(1 - w, x)), y: Math.max(0, Math.min(1 - h, y)), w, h, value: type === "checkbox" ? true : "", fmt: "long", size: 11 };
}
function removeField(id) { S.fields = S.fields.filter((f) => f.id !== id); if (S.sel === id) S.sel = null; refreshFields(); bar(); final(); }
function setPlacing() { $$(".ss-ov").forEach((o) => o.classList.toggle("placing", !!S.tool)); }

async function pagesView() {
  const box = $("#ssPages"), tok = ++RENDER_TOKEN;
  box.innerHTML = Array.from({ length: S.doc.pages }, (_, i) => { const ps = pageSize(i); return `<div class="ss-pg" data-pg="${i}" style="aspect-ratio:${ps.w}/${ps.h}"><span class="ss-n">Page ${i + 1} of ${S.doc.pages}</span><canvas></canvas><div class="ss-ov" data-ov="${i}"></div></div>`; }).join("");
  $$(".ss-ov", box).forEach((ov) => {
    ov.onpointerdown = (e) => {
      if (e.target !== ov) return;
      const i = +ov.dataset.ov;
      if (!S.tool) { if (S.sel) { S.sel = null; refreshFields(); bar(); } return; }
      const r = ov.getBoundingClientRect(), ps = pageSize(i), t = TMAP[S.tool];
      const f = mk(S.tool, i, (e.clientX - r.left) / r.width - t[2] / ps.w / 2, (e.clientY - r.top) / r.height - t[3] / ps.h / 2);
      S.fields.push(f); S.sel = f.id; const placed = S.tool; if (!e.shiftKey) S.tool = null;
      refreshFields(); bar(); final(); setPlacing();
      if (placed === "signature" && !S.sig) adopt("signature"); else if (placed === "initials" && !S.init) adopt("initials");
      else if (placed === "text") setTimeout(() => { const inp = ROOT.querySelector(`[data-f="${f.id}"] input`); if (inp) inp.focus(); }, 30);
    };
  });
  refreshFields();
  try {
    if (!PJS || PJS.bytes !== S.pdfBytes) { if (PJS && PJS.doc) PJS.doc.destroy(); const P = await pdfjs(); PJS = { bytes: S.pdfBytes, doc: await P.getDocument({ data: S.pdfBytes.slice(), isEvalSupported: false }).promise }; }
    const draw = async (pg) => {
      if (pg.dataset.done || tok !== RENDER_TOKEN) return; pg.dataset.done = 1;
      const i = +pg.dataset.pg, page = await PJS.doc.getPage(i + 1), w = Math.min(880, pg.clientWidth || 880), dpr = Math.min(2, window.devicePixelRatio || 1);
      const vp1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (w / vp1.width) * dpr });
      const c = pg.querySelector("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp, annotationMode: (await pdfjs()).AnnotationMode.ENABLE_FORMS }).promise;
    };
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) draw(e.target); }), { rootMargin: "800px" });
    $$(".ss-pg", box).forEach((pg) => io.observe(pg));
  } catch (e) { S.err = "The pages couldn't be shown: " + e.message; final(); }
}

function fieldInner(f, scale) {
  const fs = Math.max(6, (f.size || 11) * scale);
  if (f.type === "signature") return S.sig ? `<img src="${S.sig}" alt="Signature">` : `<span class="ph">✍ Sign here (set up)</span>`;
  if (f.type === "initials") return S.init ? `<img src="${S.init}" alt="Initials">` : `<span class="ph">Initials</span>`;
  if (f.type === "checkbox") return `<span>${f.value ? "✓" : ""}</span>`;
  if (f.type === "text") return `<input class="ti" value="${esc(f.value)}" maxlength="300" placeholder="Type text" style="font-size:${fs}px">`;
  const v = f.type === "date" ? today(f.fmt) : f.type === "name" ? S.signer.name : S.signer.email;
  return `<span class="tx" style="font-size:${fs}px">${esc(v)}</span>`;
}
function refreshFields() {
  for (const ov of $$(".ss-ov")) {
    const i = +ov.dataset.ov, ps = pageSize(i), scale = (ov.clientWidth || 880) / ps.w;
    ov.innerHTML = S.fields.filter((f) => f.page === i).map((f) => `<div class="ss-fl ${f.type}${S.sel === f.id ? " sel" : ""}" data-f="${f.id}" style="left:${f.x * 100}%;top:${f.y * 100}%;width:${f.w * 100}%;height:${f.h * 100}%" title="${esc(TMAP[f.type][1])}">
      ${fieldInner(f, scale)}<span class="gr" title="Move">✥</span><span class="x" title="Remove">×</span><span class="rs" title="Resize"></span></div>`).join("");
    $$(".ss-fl", ov).forEach((el) => wireField(el, ov));
  }
}
function wireField(el, ov) {
  const f = S.fields.find((x) => x.id === el.dataset.f); if (!f) return;
  const inp = el.querySelector("input.ti");
  if (inp) { inp.oninput = () => { f.value = inp.value; final(); }; inp.onpointerdown = (e) => { e.stopPropagation(); if (S.sel !== f.id) { S.sel = f.id; el.classList.add("sel"); $$(".ss-fl.sel").forEach((o) => o !== el && o.classList.remove("sel")); bar(); } }; }
  el.querySelector(".x").onpointerdown = (e) => { e.stopPropagation(); e.preventDefault(); removeField(f.id); };
  const drag = (mode) => (e) => {
    if (mode === "move" && e.target.closest("input")) return;
    e.preventDefault(); e.stopPropagation();
    const r = ov.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, o = { x: f.x, y: f.y, w: f.w, h: f.h };
    let moved = false;
    if (S.sel !== f.id) { S.sel = f.id; $$(".ss-fl.sel").forEach((x) => x.classList.remove("sel")); el.classList.add("sel"); bar(); }
    const mv = (ev) => {
      const dx = (ev.clientX - sx) / r.width, dy = (ev.clientY - sy) / r.height;
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) moved = true;
      if (mode === "move") { f.x = Math.max(0, Math.min(1 - f.w, o.x + dx)); f.y = Math.max(0, Math.min(1 - f.h, o.y + dy)); }
      else {
        if (f.type === "checkbox") { const ps = pageSize(f.page), s = Math.max(8, Math.max(o.w * ps.w + dx * ps.w, o.h * ps.h + dy * ps.h)); f.w = Math.min(1 - f.x, s / ps.w); f.h = Math.min(1 - f.y, s / ps.h); }
        else { f.w = Math.max(0.02, Math.min(1 - f.x, o.w + dx)); f.h = Math.max(0.012, Math.min(1 - f.y, o.h + dy)); }
      }
      el.style.left = f.x * 100 + "%"; el.style.top = f.y * 100 + "%"; el.style.width = f.w * 100 + "%"; el.style.height = f.h * 100 + "%";
    };
    const up = () => {
      window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      if (!moved && mode === "move") {
        if (f.type === "checkbox") { f.value = !f.value; refreshFields(); }
        else if (f.type === "signature" && !S.sig) adopt("signature");
        else if (f.type === "initials" && !S.init) adopt("initials");
      }
    };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  };
  el.onpointerdown = drag("move");
  el.querySelector(".gr").onpointerdown = drag("move");
  el.querySelector(".rs").onpointerdown = drag("resize");
}

function final() {
  const el = $("#ssFinal"); if (!el) return;
  const n = (t) => S.fields.filter((f) => f.type === t).length, sigs = n("signature"), inits = n("initials");
  const miss = [];
  if (!sigs && !inits) miss.push("place at least one signature or initials field");
  if (sigs && !S.sig) miss.push("set up the signature");
  if (inits && !S.init) miss.push("set up the initials");
  if (S.fields.some((f) => f.type === "text" && !String(f.value || "").trim())) miss.push("fill in or remove the empty text field");
  el.innerHTML = `<h3>Sign</h3>
    <p class="ss-note">${S.fields.length ? `${sigs} signature${sigs === 1 ? "" : "s"}, ${inits} initial${inits === 1 ? "" : "s"}, ${S.fields.length - sigs - inits} other field${S.fields.length - sigs - inits === 1 ? "" : "s"} on ${new Set(S.fields.map((f) => f.page)).size} page(s).` : "No fields yet: pick a field above and click the page where it goes."}</p>
    <label class="ss-cb"><input type="checkbox" id="ssConsent" ${S.consent ? "checked" : ""}><span>I, <b>${esc(S.signer.name)}</b>, agree that the electronic signature and initials I adopt here are the legal equivalent of my handwritten signature and initials on this document, that I am the person named, and that I sign it of my own free will.</span></label>
    <label class="ss-cb"><input type="checkbox" id="ssCopy" ${S.emailCopy ? "checked" : ""}><span>Email the signed document and certificate to ${esc(S.signer.email)}</span></label>
    <label class="ss-cb"><input type="checkbox" id="ssRemember" ${S.remember ? "checked" : ""}><span>Remember this signature${inits ? " and initials" : ""} for ${esc(S.signer.email)}: it pops up next time, after the code for this email is confirmed</span></label>
    ${S.sigSaved || S.initSaved ? `<p class="ss-note">Using the saved ${[S.sigSaved ? "signature" : "", S.initSaved ? "initials" : ""].filter(Boolean).join(" and ")} (recorded in the audit trail).</p>` : ""}
    ${miss.length ? `<p class="ss-note">To sign: ${esc(miss.join(", "))}.</p>` : ""}${errHtml()}${busyHtml()}
    <div class="ss-row"><button class="ss-b gold" type="button" id="ssSign" ${miss.length || !S.consent || S.busy ? "disabled" : ""}>✍ Sign and issue certificate</button><button class="ss-ib" type="button" id="ssBack">Back</button></div>`;
  $("#ssConsent").onchange = (e) => { S.consent = e.target.checked; final(); };
  $("#ssCopy").onchange = (e) => { S.emailCopy = e.target.checked; };
  $("#ssRemember").onchange = (e) => { S.remember = e.target.checked; };
  $("#ssBack").onclick = () => { S.step = 2; dockRemove(); render(); };
  $("#ssSign").onclick = () => run("Signing and sealing the document…", async () => {
    const j = await api("sign", { json: { id: S.doc.id, sess: S.sess, consent: true, tz: TZ, email_copy: S.emailCopy, sig: S.sig, init: S.init, sig_kind: S.sigKind, init_kind: S.initKind, remember: S.remember, sig_saved: S.sigSaved, init_saved: S.initSaved,
      fields: S.fields.map(({ type, page, x, y, w, h, value, fmt, size }) => ({ type, page, x, y, w, h, value, fmt, size })) } });
    S.result = j; S.step = 4; LIST = null; paint = render; document.removeEventListener("keydown", onKey); dockRemove(); render();
  });
}

/* ---------------- adopt a signature / initials ---------------- */
function trim(canvas, pad = 8) {
  const c = canvas.getContext("2d"), { width: w, height: h } = canvas, d = c.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  let ow = x1 - x0 + 1, oh = y1 - y0 + 1; const k = Math.min(1, 900 / ow, 300 / oh);
  const o = document.createElement("canvas"); o.width = Math.max(1, Math.round(ow * k)); o.height = Math.max(1, Math.round(oh * k));
  o.getContext("2d").drawImage(canvas, x0, y0, ow, oh, 0, 0, o.width, o.height);
  return o.toDataURL("image/png");
}
const ensureFonts = () => {
  if (document.getElementById("ssFonts")) return;
  const l = document.createElement("link"); l.id = "ssFonts"; l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Dancing+Script:wght@600&family=Great+Vibes&family=Caveat:wght@600&family=Homemade+Apple&display=swap";
  document.head.appendChild(l);
};
async function typedPng(text, font, size, w, h, color) {
  try { await document.fonts.load(`${size}px "${font}"`); } catch {}
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d");
  let s = size; x.font = `${s}px "${font}"`; while (x.measureText(text).width > w - 30 && s > 16) { s -= 2; x.font = `${s}px "${font}"`; }
  x.fillStyle = color; x.textBaseline = "middle"; x.fillText(text, 15, h / 2 + 4);
  return trim(c, 10);
}
function pad(el, colorRef) {
  const c = el.querySelector("canvas"), dpr = Math.min(2, window.devicePixelRatio || 1);
  const r = el.getBoundingClientRect(); c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  const x = c.getContext("2d"); x.scale(dpr, dpr); x.lineCap = "round"; x.lineJoin = "round";
  let drawing = false, pts = [], inked = false;
  const pos = (e) => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top, e.pressure || 0.5]; };
  c.onpointerdown = (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); drawing = true; pts = [pos(e)]; x.fillStyle = colorRef(); x.beginPath(); x.arc(pts[0][0], pts[0][1], 1.3, 0, 7); x.fill(); inked = true; };
  c.onpointermove = (e) => {
    if (!drawing) return;
    const p = pos(e); pts.push(p);
    if (pts.length < 3) return;
    const [a, b, d] = pts.slice(-3);
    x.strokeStyle = colorRef(); x.lineWidth = 2.2 + (e.pointerType === "pen" ? p[2] * 1.6 : 0.6);
    x.beginPath(); x.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); x.quadraticCurveTo(b[0], b[1], (b[0] + d[0]) / 2, (b[1] + d[1]) / 2); x.stroke();
  };
  c.onpointerup = c.onpointercancel = () => { drawing = false; pts = []; };
  return { png: () => inked ? trim(c, 8) : null, clear: () => { x.clearRect(0, 0, c.width, c.height); inked = false; } };
}
// photo / scan of a handwritten signature → ink only, paper transparent
async function uploadPng(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => { throw new Error("That image couldn't be opened. Use JPG or PNG."); });
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext("2d"); x.drawImage(bmp, 0, 0, c.width, c.height);
  const im = x.getImageData(0, 0, c.width, c.height), d = im.data;
  // threshold from the image's own brightness: paper is the bright majority
  let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const avg = sum / (d.length / 4), cut = Math.min(200, avg - 40);
  for (let i = 0; i < d.length; i += 4) {
    const a0 = d[i + 3] / 255, l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const a = l >= cut ? 0 : Math.min(1, (cut - l) / 60);
    d[i + 3] = Math.round(255 * a * a0);
    if (a) { const dk = Math.min(1, l / 255); d[i] = Math.round(d[i] * dk); d[i + 1] = Math.round(d[i + 1] * dk); d[i + 2] = Math.round(d[i + 2] * dk); }
  }
  x.putImageData(im, 0, 0);
  const png = trim(c, 6);
  if (!png) throw new Error("No ink found in that image. Use a clear photo of the signature on white paper.");
  return png;
}
function adopt(which) {
  ensureFonts();
  const isSig = which === "signature", name = S.signer.name || "", ini = initialsOf(name);
  let mode = "draw", color = "#14213d", upPng = null, styleIx = 0;
  const m = document.createElement("div"); m.className = "ss-m";
  m.innerHTML = `<div class="ss-mb" role="dialog" aria-label="Adopt ${which}"><div class="ss-row" style="justify-content:space-between"><h3>${isSig ? "Your signature" : "Your initials"}</h3><button class="ss-ib" type="button" data-close>✕</button></div>
    <div class="ss-tabs" role="tablist"><button type="button" data-tab="draw" aria-selected="true">Draw</button><button type="button" data-tab="type" aria-selected="false">Type</button><button type="button" data-tab="upload" aria-selected="false">Upload</button></div>
    <div data-p="draw"><div class="ss-pad" style="${isSig ? "" : "height:130px;max-width:300px"}"><canvas></canvas><span class="base"></span><span class="hint">Draw with a mouse, finger or pen</span></div>
      <div class="ss-row" style="margin-top:8px"><span class="ss-note">Ink</span><button class="ss-ib" type="button" data-ink="#14213d" style="background:#14213d;color:#fff">Black</button><button class="ss-ib" type="button" data-ink="#1f3fae" style="background:#1f3fae;color:#fff">Blue</button><button class="ss-ib" type="button" data-clear>Clear</button></div></div>
    <div data-p="type" hidden><label class="ss-f">${isSig ? "Full name" : "Initials"}<input data-typed value="${esc(isSig ? name : ini)}" maxlength="${isSig ? 60 : 6}"></label><div class="ss-styles" data-styles style="margin-top:8px"></div></div>
    <div data-p="upload" hidden><div class="ss-up" data-up tabindex="0">Choose a clear photo or scan of the handwritten ${isSig ? "signature" : "initials"} on white paper<input type="file" accept="image/*" hidden></div><p class="ss-note" style="margin-top:6px">The paper becomes transparent; only the ink is kept.</p></div>
    <p class="ss-err" data-err></p>
    <div class="ss-row"><button class="ss-b p" type="button" data-ok>Adopt and use</button><button class="ss-ib" type="button" data-close>Cancel</button></div></div>`;
  document.body.appendChild(m);
  const q = (s) => m.querySelector(s), err = q("[data-err]");
  const close = () => m.remove();
  m.querySelectorAll("[data-close]").forEach((b) => b.onclick = close);
  // close on the backdrop only when the press started there: the tap that placed a field must not close this at once
  let downOnBg = false;
  m.onpointerdown = (e) => { downOnBg = e.target === m; };
  m.onclick = (e) => { if (e.target === m && downOnBg) close(); downOnBg = false; };
  const P = pad(q(".ss-pad"), () => color);
  m.querySelectorAll("[data-ink]").forEach((b) => b.onclick = () => { color = b.dataset.ink; });
  q("[data-clear]").onclick = () => P.clear();
  const styles = () => { const t = q("[data-typed]").value || (isSig ? "Your name" : "AB");
    q("[data-styles]").innerHTML = FONTS.map((f, i) => `<label><input type="radio" name="ssst" value="${i}" ${i === styleIx ? "checked" : ""}><span style="font-family:'${f}'">${esc(t)}</span></label>`).join("");
    m.querySelectorAll('input[name="ssst"]').forEach((r) => r.onchange = () => { styleIx = +r.value; }); };
  q("[data-typed]").oninput = styles; styles();
  const tabs = m.querySelectorAll("[data-tab]");
  tabs.forEach((b) => b.onclick = () => { mode = b.dataset.tab; tabs.forEach((x) => x.setAttribute("aria-selected", x === b)); m.querySelectorAll("[data-p]").forEach((p) => p.hidden = p.dataset.p !== mode); err.textContent = ""; });
  const up = q("[data-up]"), fin = up.querySelector("input");
  up.onclick = () => fin.click(); up.onkeydown = (e) => { if (e.key === "Enter") fin.click(); };
  fin.onchange = async () => { err.textContent = ""; try { upPng = await uploadPng(fin.files[0]); up.innerHTML = `<img src="${upPng}" alt="Uploaded">`; up.appendChild(fin); } catch (e) { err.textContent = e.message; } };
  q("[data-ok]").onclick = async () => {
    err.textContent = "";
    let png = null;
    if (mode === "draw") { png = P.png(); if (!png) { err.textContent = `Draw your ${which} first.`; return; } }
    else if (mode === "type") { const t = q("[data-typed]").value.trim(); if (!t) { err.textContent = `Type your ${which}.`; return; } png = await typedPng(t, FONTS[styleIx], isSig ? 76 : 70, isSig ? 900 : 360, isSig ? 170 : 150, "#14213d"); }
    else { png = upPng; if (!png) { err.textContent = "Choose an image first."; return; } }
    if (!png || png.length > 400000) { err.textContent = "That image is too large. Try again a little smaller."; return; }
    if (isSig) { S.sig = png; S.sigKind = mode === "upload" ? "upload" : mode === "type" ? "typed" : "drawn"; S.sigSaved = false; }
    else { S.init = png; S.initKind = mode === "upload" ? "upload" : mode === "type" ? "typed" : "drawn"; S.initSaved = false; }
    close(); refreshFields(); bar(); final();
  };
}

/* ---------------- step 4: done ---------------- */
function step4() {
  const d = S.result.doc, body = $("#ssBody");
  const draw = () => {
    body.innerHTML = `<div class="ss-card"><h3>✓ Signed and sealed</h3>
      <p style="margin:0"><b>${esc(d.title)}</b> was signed by <b>${esc(d.signer_name)}</b> on ${when(d.signed_at).replace(/\.$/, "")}.${S.result.emailed ? ` A copy with the certificate was emailed to ${esc(d.signer_email)}.` : ""}</p>
      <div><div class="ss-note">Certificate number</div><div class="ss-cert">${esc(d.cert_no)}</div></div>
      <div class="ss-row"><button class="ss-b p" type="button" data-dl="signed">⬇ Signed PDF</button><button class="ss-b" type="button" data-dl="certificate">⬇ Certificate</button>
        <button class="ss-b" type="button" data-open="signed">View signed</button><a class="ss-b" href="/esign/verify/?cert=${encodeURIComponent(d.cert_no)}" target="_blank" rel="noopener">Verify page ↗</a></div>
      <div class="ss-row"><input id="ssTo" placeholder="Email a copy to… (comma-separated)" style="max-width:380px"><button class="ss-b" type="button" id="ssMail">Send copy</button></div>
      ${errHtml()}${busyHtml()}
      <p class="ss-note">The pages carry no reference number. To prove a copy is genuine, anyone can upload the signed PDF or enter the certificate number at workerpool.ca/esign/verify/.</p>
      <div class="ss-row"><button class="ss-b gold" type="button" id="ssAgain">Sign another document</button></div></div>`;
    $$("[data-dl]", body).forEach((b) => b.onclick = () => run("Downloading…", () => getFile(d.id, b.dataset.dl)));
    $$("[data-open]", body).forEach((b) => b.onclick = () => run("Opening…", () => getFile(d.id, b.dataset.open, true)));
    $("#ssMail").onclick = () => run("Sending…", async () => { const j = await api("email", { json: { id: d.id, to: $("#ssTo").value } }); alert(`Sent to ${j.sent.join(", ")}`); });
    $("#ssAgain").onclick = () => { S = fresh(); render(); };
  };
  paint = draw; draw();
}

/* ---------------- list ---------------- */
async function loadList() {
  const box = $("#ssList"); if (box) box.innerHTML = `<div class="ss-card"><p class="ss-busy">Loading…</p></div>`;
  try { LIST = (await api("list")).docs; } catch (e) { if (box) box.innerHTML = `<div class="ss-card"><p class="ss-err">${esc(e.message)}</p></div>`; return; }
  if (S.view === "list") render();
}
function renderList() {
  const box = $("#ssList");
  if (!LIST) { loadList(); return; }
  const rows = LIST;
  if (!rows.length) { box.innerHTML = `<div class="ss-card"><p class="ss-note">Nothing signed yet.</p></div>`; return; }
  box.innerHTML = `<div class="ss-card" style="padding:6px 8px;overflow-x:auto"><table class="ss-tbl"><thead><tr><th>Document</th><th>Signer</th><th>Signed</th><th>Certificate</th><th></th></tr></thead><tbody>
    ${rows.map((d) => `<tr class="r" data-id="${d.id}"><td><b>${esc(d.title)}</b><br><small class="ss-note">${d.pages} page${d.pages > 1 ? "s" : ""}</small></td>
      <td>${esc(d.signer_name || "–")}<br><small class="ss-note">${esc(d.signer_email || "")}</small></td><td>${d.signed_at ? when(d.signed_at) : `<small class="ss-note">started ${when(d.created)}</small>`}</td>
      <td>${d.cert_no ? `<span class="ss-mono" style="color:var(--fg)">${esc(d.cert_no)}</span>` : ""}</td>
      <td><span class="ss-pill ${d.status === "revoked" ? "rev" : d.status === "draft" ? "dr" : ""}">${d.status === "draft" ? "not signed" : d.status}</span></td></tr>
      ${OPEN === d.id ? `<tr><td colspan="5" id="ssDet"><p class="ss-busy">Loading…</p></td></tr>` : ""}`).join("")}</tbody></table></div>`;
  $$("tr.r", box).forEach((tr) => tr.onclick = () => { OPEN = OPEN === tr.dataset.id ? null : tr.dataset.id; renderList(); });
  if (OPEN) detail(OPEN);
}
async function detail(id) {
  const cell = $("#ssDet"); if (!cell) return;
  let j; try { j = await api("item?id=" + encodeURIComponent(id)); } catch (e) { cell.innerHTML = `<p class="ss-err">${esc(e.message)}</p>`; return; }
  const d = j.doc, signed = d.status !== "draft";
  cell.innerHTML = `<div class="ss-final">
    ${d.status === "revoked" ? `<p class="ss-err">Revoked ${when(d.revoked_at)}: ${esc(d.revoke_reason)}. The verify page tells anyone who checks it.</p>` : ""}
    ${signed ? `<div class="ss-row">${d.status === "signed" || d.signed_sha ? `<button class="ss-b p" type="button" data-dl="signed">⬇ Signed PDF</button><button class="ss-b" type="button" data-dl="certificate">⬇ Certificate</button>` : ""}<button class="ss-b" type="button" data-dl="original">⬇ Original</button>
      <a class="ss-b" href="/esign/verify/?cert=${encodeURIComponent(d.cert_no)}" target="_blank" rel="noopener">Verify page ↗</a></div>
      ${d.status === "signed" ? `<div class="ss-row"><input data-to placeholder="Email a copy to…" style="max-width:320px"><button class="ss-b" type="button" data-mail>Send copy</button></div>` : ""}
      <div class="ss-note">Audit trail: ${j.chain ? "✓ intact" : "<b style='color:#b3412e'>⚠ altered</b>"} · Seal: ${j.seal ? "✓ valid" : "<b style='color:#b3412e'>⚠ not valid</b>"}${d.geo ? ` · signed from ${esc(d.geo)}${d.ip ? ` (${esc(d.ip)})` : ""}` : ""}</div>
      <div class="ss-mono">Original SHA-256 ${esc(d.orig_sha)}<br>Signed SHA-256 ${esc(d.signed_sha || "")}</div>` : `<p class="ss-note">Not signed yet${d.verified_at ? " (email verified)" : ""}. Unfinished documents are removed after 14 days.</p>`}
    <div class="ss-ev">${j.events.map((e) => `<span>${when(e.at)}</span><span><b>${esc(e.action)}</b>${e.detail && e.detail.length < 160 ? ` · ${esc(e.detail)}` : ""}</span>`).join("")}</div>
    <div class="ss-row">${d.status === "signed" ? `<button class="ss-b red" type="button" data-revoke>Revoke…</button>` : `<button class="ss-b red" type="button" data-del>${d.status === "revoked" ? "Delete files" : "Delete"}</button>`}</div>
    <p class="ss-err" data-err></p></div>`;
  const err = cell.querySelector("[data-err]");
  const go = async (fn) => { err.textContent = ""; try { await fn(); } catch (e) { err.textContent = e.message; } };
  cell.querySelectorAll("[data-dl]").forEach((b) => b.onclick = () => go(() => getFile(d.id, b.dataset.dl)));
  const ml = cell.querySelector("[data-mail]"); if (ml) ml.onclick = () => go(async () => { const r = await api("email", { json: { id: d.id, to: cell.querySelector("[data-to]").value } }); alert(`Sent to ${r.sent.join(", ")}`); });
  const rv = cell.querySelector("[data-revoke]"); if (rv) rv.onclick = () => go(async () => {
    const reason = prompt("Why is this signature being revoked? Anyone who checks the document on the verify page will see this."); if (!reason) return;
    await api("revoke", { json: { id: d.id, reason } }); LIST = null; await loadList(); });
  const dl = cell.querySelector("[data-del]"); if (dl) dl.onclick = () => go(async () => {
    if (!confirm(d.status === "revoked" ? "Delete the stored files? The record stays so the verify page still says it was revoked." : "Delete this unsigned document?")) return;
    await api("delete", { json: { id: d.id } }); if (d.status === "draft") OPEN = null; LIST = null; await loadList(); });
}

window.WPSelfSign = {
  async load(key, root) {
    KEY = key;
    if (ROOT !== root) { ROOT = root; }
    paint = render; render();
  },
};
})();
