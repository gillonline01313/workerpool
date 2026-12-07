/* Admin → Intake forms → one form → "Assemble client file".
   Builds DG's standard client info file in the browser, from the client's uploaded documents plus the letters
   Claude wrote (dropped in as PDFs):
     cover letter on top → every document behind its own header sheet, in the form's checklist order →
     a placeholder sheet for each required document that's still missing.
   Also builds the IRCC upload pack: one PDF per document (pictures shrunk so each stays under 4 MB), the digital
   photo kept as a JPG, and the letters, in a ZIP. Nothing is uploaded anywhere: it all happens on this page.
   Loaded by admin/index.html; used by admin/intake.js (window.WPAssemble.card). Uses the vendored pdf-lib. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let LIB = null; const pdflib = () => (LIB ||= import("/assets/vendor/pdf-lib/pdf-lib.esm.min.js"));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const LIMIT = 4 * 1024 * 1024; // IRCC portal: 4 MB per uploaded file
  const W = 612, H = 792;
  const latin = (s) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/•/g, "-").replace(/[^\x20-\x7e\xa0-\xff\n]/g, "");
  const safe = (s) => latin(s).replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "file";

  /* ---------- reading files ---------- */
  function kind(u, type) {
    if (u[0] === 0x25 && u[1] === 0x50 && u[2] === 0x44 && u[3] === 0x46) return "pdf";
    if (u[0] === 0xff && u[1] === 0xd8) return "jpg";
    if (u[0] === 0x89 && u[1] === 0x50) return "png";
    const head = String.fromCharCode(...u.subarray(0, 16));
    if (/ftyp(heic|heix|hevc|mif1|msf1)/.test(head)) return "heic";
    if (head.startsWith("RIFF") || head.startsWith("GIF8") || head.startsWith("BM")) return "img";
    if (/^image\//.test(type || "")) return "img";
    return "";
  }
  async function fetchDoc(KEY, id) {
    const r = await fetch("/api/intake/admin/doc?id=" + encodeURIComponent(id), { headers: { "x-admin-key": KEY } });
    if (!r.ok) throw new Error("couldn't be downloaded");
    return new Uint8Array(await r.arrayBuffer());
  }
  // A picture, upright, at most maxSide pixels, as JPEG bytes.
  async function jpeg(bytes, maxSide, q) {
    const bm = await createImageBitmap(new Blob([bytes]), { imageOrientation: "from-image" });
    const sc = Math.min(1, maxSide / Math.max(bm.width, bm.height)), w = Math.round(bm.width * sc), h = Math.round(bm.height * sc);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.drawImage(bm, 0, 0, w, h); bm.close && bm.close();
    const b = await new Promise((ok) => c.toBlob(ok, "image/jpeg", q));
    return new Uint8Array(await b.arrayBuffer());
  }
  // Adds one picture as a Letter page (fitted, centred, small margin).
  async function addPicture(L, out, bytes) {
    const pic = await out.embedJpg(bytes), land = pic.width > pic.height;
    const pw = land ? H : W, ph = land ? W : H, m = 24, k = Math.min((pw - 2 * m) / pic.width, (ph - 2 * m) / pic.height);
    const p = out.addPage([pw, ph]); p.drawImage(pic, { x: (pw - pic.width * k) / 2, y: (ph - pic.height * k) / 2, width: pic.width * k, height: pic.height * k });
  }
  // A document (PDF or picture) appended to `out`. Pictures are shrunk to maxSide.
  async function addDoc(L, out, d, maxSide, q) {
    if (d.k === "pdf") {
      let src;
      try { src = await L.PDFDocument.load(d.bytes, { ignoreEncryption: true }); } catch (e) { throw new Error("is a PDF that couldn't be read"); }
      try { const f = src.getForm(); if (f && f.getFields().length) f.flatten(); } catch (e) {}
      const pages = await out.copyPages(src, src.getPageIndices()); pages.forEach((p) => out.addPage(p));
    } else if (d.k === "heic") throw new Error("is an iPhone HEIC photo (ask for a JPG)");
    else await addPicture(L, out, await jpeg(d.bytes, maxSide, q));
  }

  /* ---------- sheets ---------- */
  function wrap(font, text, size, width) {
    const out = [];
    for (const para of latin(text).split("\n")) {
      let line = "";
      for (const w of para.split(/\s+/)) { if (!w) continue; const t = line ? line + " " + w : w; if (font.widthOfTextAtSize(t, size) > width && line) { out.push(line); line = w; } else line = t; }
      out.push(line);
    }
    return out;
  }
  async function sheet(L, out, o) {
    const p = out.addPage([W, H]), f = await out.embedFont(L.StandardFonts.Helvetica), b = await out.embedFont(L.StandardFonts.HelveticaBold);
    const teal = L.rgb(0.14, 0.32, 0.29), grey = L.rgb(0.35, 0.4, 0.41), red = L.rgb(0.7, 0.14, 0.09);
    p.drawRectangle({ x: 0, y: H - 10, width: W, height: 10, color: o.missing ? red : teal });
    let y = H - 120;
    p.drawText(latin(o.kicker || "").toUpperCase(), { x: 60, y, size: 11, font: b, color: o.missing ? red : teal }); y -= 34;
    for (const l of wrap(b, o.title, 24, W - 120)) { p.drawText(l, { x: 60, y, size: 24, font: b }); y -= 30; }
    y -= 6; p.drawLine({ start: { x: 60, y }, end: { x: W - 60, y }, thickness: 1.2, color: teal }); y -= 26;
    for (const [k, v] of o.rows || []) {
      if (!v) continue;
      p.drawText(latin(k), { x: 60, y, size: 10, font: f, color: grey });
      const ls = wrap(f, v, 11, W - 240); ls.forEach((l, i) => p.drawText(l, { x: 200, y: y - i * 15, size: 11, font: i === 0 ? b : f }));
      y -= Math.max(1, ls.length) * 15 + 9;
    }
    if (o.note) { y -= 10; for (const l of wrap(f, o.note, 10.5, W - 120)) { p.drawText(l, { x: 60, y, size: 10.5, font: f, color: o.missing ? red : grey }); y -= 15; } }
    p.drawText(latin(o.footer || ""), { x: 60, y: 40, size: 8.5, font: f, color: grey });
  }

  /* ---------- the plan: what goes in, in which order ---------- */
  function plan(ctx) {
    const { form, docs, missing } = ctx, miss = new Set((missing || []).filter((x) => x.startsWith("Document: ")).map((x) => x.slice(10)));
    const items = [];
    form.docs.forEach((d, i) => {
      const mine = docs.filter((x) => x.doc_key === d.k);
      if (mine.length) items.push({ n: i + 1, label: d.l, docs: mine, photo: /digital photo/i.test(d.l) });
      else if (miss.has(d.l)) items.push({ n: i + 1, label: d.l, docs: [], missing: true });
    });
    const known = new Set(form.docs.map((d) => d.k)), other = docs.filter((x) => !known.has(x.doc_key));
    if (other.length) items.push({ n: 99, label: "Other documents", docs: other });
    return items;
  }

  /* ---------- the card ---------- */
  function card(el, KEY, ctx) {
    if (!el) return;
    const S = { letters: [], ph: true, busy: false, msg: "", out: null };
    const items = plan(ctx);
    const draw = () => {
      const nDocs = items.filter((x) => !x.missing).length, nMiss = items.filter((x) => x.missing).length;
      el.innerHTML = `<h3>Assemble client file</h3>
        <p class="ik-note" style="margin:0 0 10px">Cover letter on top, then each document behind its own header sheet, in checklist order${S.ph ? ", with a placeholder sheet for each missing document" : ""}. ${nDocs} document group${nDocs === 1 ? "" : "s"} uploaded${nMiss ? `, ${nMiss} missing` : ""}. Built on this page; nothing is uploaded.</p>
        <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px">
          <b style="font-size:.85rem">Letters from Claude (PDF)</b>
          ${S.letters.map((l, i) => `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;border:1px solid var(--line);border-radius:10px;padding:6px 10px">
            <span class="ik-badge">${i === 0 ? "Cover letter (on top)" : "Letter " + (i + 1)}</span>
            ${i === 0 ? `<span style="flex:1;min-width:140px">${esc(l.name)}</span>` : `<input class="ik-in" data-lt="${i}" value="${esc(l.title)}" style="flex:1;min-width:160px" title="Title on its header sheet">`}
            <button class="dl" type="button" data-up="${i}" ${i === 0 ? "disabled" : ""}>↑</button><button class="dl" type="button" data-rm="${i}">Remove</button></div>`).join("")}
          <label class="ik-btn g" style="align-self:start;cursor:pointer">+ Add letters (PDF)<input type="file" id="asL" accept="application/pdf,.pdf" multiple hidden></label>
          <span class="ik-note">The first letter is the cover letter. Others (explanation letters, job-requirements proof) each get a header sheet and go right after it.</span>
        </div>
        <label style="display:flex;gap:8px;align-items:center;font-size:.88rem;margin-bottom:10px"><input type="checkbox" id="asPh" ${S.ph ? "checked" : ""}> Add placeholder sheets for missing documents</label>
        <div class="ik-acts"><button class="ik-btn" type="button" id="asOne" ${S.busy ? "disabled" : ""}>Build client info file (PDF)</button><button class="ik-btn g" type="button" id="asPack" ${S.busy ? "disabled" : ""}>Build IRCC upload pack (ZIP)</button></div>
        <div class="ik-note" id="asMsg" style="margin-top:8px;white-space:pre-wrap">${esc(S.msg)}</div>`;
      const q = (s) => el.querySelector(s);
      q("#asL").onchange = async (e) => {
        for (const f of e.target.files) { const b = new Uint8Array(await f.arrayBuffer()); if (kind(b) !== "pdf") { alert(f.name + " isn't a PDF."); continue; }
          S.letters.push({ name: f.name, bytes: b, title: f.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ") }); }
        draw();
      };
      el.querySelectorAll("[data-lt]").forEach((x) => x.oninput = () => S.letters[+x.dataset.lt].title = x.value);
      el.querySelectorAll("[data-up]").forEach((x) => x.onclick = () => { const i = +x.dataset.up; [S.letters[i - 1], S.letters[i]] = [S.letters[i], S.letters[i - 1]]; draw(); });
      el.querySelectorAll("[data-rm]").forEach((x) => x.onclick = () => { S.letters.splice(+x.dataset.rm, 1); draw(); });
      q("#asPh").onchange = (e) => { S.ph = e.target.checked; draw(); };
      q("#asOne").onclick = () => run(buildOne);
      q("#asPack").onclick = () => run(buildPack);
    };
    const say = (t) => { S.msg = t; const m = el.querySelector("#asMsg"); if (m) m.textContent = t; };
    async function run(fn) {
      S.busy = true; draw();
      try { await fn(); } catch (e) { say("Couldn't build it: " + (e.message || e)); }
      S.busy = false; const keep = S.msg; draw(); say(keep);
    }
    const repLine = () => ctx.rep ? `${ctx.rep.name}, RCIC${ctx.rep.licence ? " (CICC " + ctx.rep.licence + ")" : ""}${ctx.rep.firm ? ", " + ctx.rep.firm : ""}` : "";
    const footer = () => `${ctx.name} - ${ctx.form.name}${ctx.rep ? " - represented by " + repLine() : ""} - prepared ${new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" })} - confidential`;
    const baseRows = () => [["Applicant", ctx.name], ["Application", ctx.form.name], ["Representative", repLine()]];
    async function loadAll() {
      const got = new Map(), bad = [];
      const all = items.flatMap((x) => x.docs);
      for (let i = 0; i < all.length; i++) {
        say(`Downloading document ${i + 1} of ${all.length}…`);
        try { const b = await fetchDoc(KEY, all[i].id); got.set(all[i].id, { bytes: b, k: kind(b, all[i].type) }); } catch (e) { bad.push(`${all[i].name} ${e.message}`); }
      }
      return { got, bad };
    }
    function save(bytes, name, type) {
      const url = URL.createObjectURL(new Blob([bytes], { type })), a = document.createElement("a");
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 120000);
    }
    async function buildOne() {
      const L = await pdflib(), out = await L.PDFDocument.create(), { got, bad } = await loadAll();
      out.setTitle(`${latin(ctx.name)} - ${latin(ctx.form.name)} - client info file`); out.setAuthor("WorkerPool"); out.setCreator("WorkerPool admin");
      for (let i = 0; i < S.letters.length; i++) {
        say(`Adding letter ${i + 1}…`); await tick();
        if (i > 0) await sheet(L, out, { kicker: "Letter", title: S.letters[i].title || "Letter", rows: baseRows(), footer: footer() });
        await addDoc(L, out, { k: "pdf", bytes: S.letters[i].bytes });
      }
      let n = 0;
      const list = ctx.rep && !items.some((x) => /IMM 5476|representative/i.test(x.label)) ? [{ n: 0, label: "Use of a Representative (IMM 5476), signed by the applicant and the RCIC", docs: [], missing: true }, ...items] : items;
      for (const it of list) {
        if (it.missing && !S.ph) continue;
        n++; say(`Adding ${it.label}…`); await tick();
        await sheet(L, out, it.missing
          ? { missing: true, kicker: `Document ${n} - placeholder`, title: it.label, rows: [...baseRows(), ["Status", "Not yet provided"]], note: "This document has not been received yet. Replace this page with the document when it arrives.", footer: footer() }
          : { kicker: `Document ${n}`, title: it.label, rows: [...baseRows(), ["Files", it.docs.map((d) => d.name).join("\n")], ["Pages follow", it.docs.length + " file" + (it.docs.length > 1 ? "s" : "")]], footer: footer() });
        for (const d of it.docs) { const g = got.get(d.id); if (!g) continue; try { await addDoc(L, out, g, 2200, 0.82); } catch (e) { bad.push(`${d.name} ${e.message}`); } }
      }
      say("Saving…"); await tick();
      const bytes = await out.save();
      save(bytes, `${safe(ctx.name)} - ${safe(ctx.form.name)} - client info file.pdf`, "application/pdf");
      say(`Client info file ready: ${out.getPageCount()} pages, ${(bytes.length / 1048576).toFixed(1)} MB.${bad.length ? "\nLeft out:\n- " + bad.join("\n- ") : ""}`);
    }
    // One PDF per document group, each under 4 MB (pictures shrunk step by step); the digital photo stays a JPG.
    async function buildPack() {
      const L = await pdflib(), { got, bad } = await loadAll(), files = [], big = [];
      const fit = async (make) => { for (const [side, q] of [[2200, 0.82], [1700, 0.75], [1300, 0.68], [1000, 0.6]]) { const b = await make(side, q); if (b.length <= LIMIT) return b; if (side === 1000) { big.push(b); return b; } } };
      for (let i = 0; i < S.letters.length; i++) {
        const name = i === 0 ? "00 Cover letter (Letter of explanation).pdf" : `00-${i} ${safe(S.letters[i].title)}.pdf`;
        files.push({ name, data: S.letters[i].bytes });
        if (S.letters[i].bytes.length > LIMIT) bad.push(`${name} is over 4 MB`);
      }
      for (const it of items) {
        if (it.missing) continue;
        const ds = it.docs.map((d) => got.get(d.id)).filter(Boolean); if (!ds.length) continue;
        const base = `${String(it.n).padStart(2, "0")} ${safe(it.label.split(/[:(]/)[0])}`;
        say(`Preparing ${it.label}…`); await tick();
        if (it.photo && ds.length === 1 && ds[0].k !== "pdf") { // IRCC wants the photo itself as a JPG
          files.push({ name: base + ".jpg", data: await jpeg(ds[0].bytes, 1600, 0.9) }); continue;
        }
        try {
          const b = await fit(async (side, q) => { const o = await L.PDFDocument.create(); for (const d of ds) await addDoc(L, o, d, side, q); return await o.save(); });
          files.push({ name: base + ".pdf", data: b });
          if (b.length > LIMIT) bad.push(`${base}.pdf is still ${(b.length / 1048576).toFixed(1)} MB (over IRCC's 4 MB). Compress it in PDF tools.`);
        } catch (e) { bad.push(`${it.label}: ${e.message}`); }
      }
      if (S.ph) { const miss = items.filter((x) => x.missing); if (miss.length) files.push({ name: "Still missing.txt", data: new TextEncoder().encode("Documents not received yet:\n" + miss.map((x) => "- " + x.label).join("\n") + "\n") }); }
      save(zipStore(files), `${safe(ctx.name)} - IRCC upload pack.zip`, "application/zip");
      say(`IRCC upload pack ready: ${files.length} files.${bad.length ? "\nCheck:\n- " + bad.join("\n- ") : " Every file is under 4 MB."}`);
    }
    draw();
  }

  /* ---------- ZIP (stored; PDFs and JPGs are already compressed) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zipStore(files) {
    const parts = [], cen = []; let off = 0;
    const d = new Date(), dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    for (const f of files) {
      const name = new TextEncoder().encode(f.name), data = f.data, crc = crc32(data), h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(10, tm, true); h.setUint16(12, dt, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(12, tm, true); c.setUint16(14, dt, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      cen.push(new Uint8Array(c.buffer), name); off += 30 + name.length + data.length;
    }
    const cs = cen.reduce((a, b) => a + b.length, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cs, true); end.setUint32(16, off, true);
    return new Blob([...parts, ...cen, new Uint8Array(end.buffer)]);
  }
  window.WPAssemble = { card };
})();
