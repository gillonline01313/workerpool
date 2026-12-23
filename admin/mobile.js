/* Phone layout for the admin's tables (styles: admin/mobile.css, up to 760px wide).
   Every table drawn in the console, now or later, is marked once:
     .mt      wide table → one card per row; each value gets its column's name (data-l)
     .mt-fit  small table (3 columns or fewer, or no header) → stays a table, but wraps to fit
   Nothing changes on a computer. New tools need no extra work: use a normal <table> with a header row. */
(function () {
  "use strict";
  // document previews, editors and tables with their own phone layout
  const SKIP = ".dx-t,.dx-page,.dr-body table,[contenteditable] table,.mt-skip";
  const text = (el) => el.textContent.replace(/\s+/g, " ").trim();
  const CONTROL = "button,a,input,select,textarea,img,canvas,svg,audio,video";

  function headRow(t) {
    if (t.tHead && t.tHead.rows.length) return t.tHead.rows[t.tHead.rows.length - 1];
    const r = t.rows[0];
    return r && r.cells.length > 1 && [...r.cells].every((c) => c.tagName === "TH") ? r : null;
  }
  function labels(row) { const out = []; for (const c of row.cells) for (let i = 0; i < c.colSpan; i++) out.push(text(c)); return out; }

  // The card's heading is the first column, or the person / firm when the table starts with a date.
  const DATE = /^(when|date|added|joined|created|time|received|submitted|signed up)\b/i, WHO = /^(name|person|client|student|candidate|business|firm|company|employer|employee|contact|poster|signer|applicant|visitor|email)\b/i;
  function row(tr, L) {
    const lead = DATE.test(L[0] || "") ? L.findIndex((l) => WHO.test(l)) : -1;
    const own = lead > 0 && [...tr.cells].every((c) => c.colSpan === 1) && tr.cells[lead] && !/^[–—-]?$/.test(text(tr.cells[lead])) ? tr.cells[lead] : null;
    let col = 0, titled = !!own;
    for (const td of tr.cells) {
      const label = L[col] || "", s = text(td), ctl = td.querySelector(CONTROL);
      const span = td.colSpan > 1;
      col += td.colSpan;
      td.classList.remove("mt-none", "mt-title", "mt-name", "mt-wide", "mt-act"); td.removeAttribute("data-l");
      if (!ctl && /^[–—-]?$/.test(s)) { td.classList.add("mt-none"); continue; }   // nothing to show
      if (span) { td.classList.add("mt-wide"); continue; }
      if (td === own) { td.classList.add("mt-title", "mt-name"); continue; }
      const tick = ctl && !s;   // a lone checkbox or icon
      if (!titled && !tick) { titled = true; td.classList.add("mt-title"); continue; }
      if (label) td.dataset.l = label;
      if (!label && ctl) td.classList.add("mt-act", "mt-wide");
      else if (s.length > 34 || td.querySelector("table,textarea") || td.querySelectorAll("button,input,select").length > 1) td.classList.add("mt-wide");
    }
  }
  function table(t) {
    if (t.matches(SKIP) || t.closest("[contenteditable]") || t.querySelector(":scope > tbody > tr > td[data-l]") && !t.classList.contains("mt")) return;
    const h = headRow(t), L = h ? labels(h) : [];
    if (L.length <= 3) { t.classList.add("mt-fit"); return; }
    t.classList.add("mt"); if (h.parentNode !== t.tHead) h.classList.add("mt-head");
    for (const b of [...t.tBodies, ...(t.tFoot ? [t.tFoot] : [])]) for (const tr of b.rows) if (tr !== h) row(tr, L);
  }

  const todo = new Set(); let queued = false;
  function flush() { queued = false; const l = [...todo]; todo.clear(); l.forEach((t) => { if (t.isConnected) table(t); }); }
  function add(n) {
    if (n.nodeType !== 1) n = n.parentElement; if (!n) return;
    const own = n.closest("table"); if (own) todo.add(own);
    n.querySelectorAll("table").forEach((t) => todo.add(t));
    if (todo.size && !queued) { queued = true; queueMicrotask(flush); }   // before the next paint
  }
  function start() {
    add(document.body);
    new MutationObserver((ms) => ms.forEach((m) => { if (m.target.closest && m.target.closest("table")) add(m.target); m.addedNodes.forEach(add); })).observe(document.body, { childList: true, subtree: true });
  }
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
