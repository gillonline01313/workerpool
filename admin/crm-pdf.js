/* Admin → CRM → Share log (PDF): window.WPCrmPdf(options) → Promise<Blob>. Made in the browser with the vendored pdf-lib
   (assets/pdf-libs.js); nothing is uploaded. Called by admin/crm.js.
   options: { client, service, contact, preparedFor, head, sub, entries: [{ at, type, channel, who, detail, links: [{ url, name }] }] }
   Text the standard PDF font can't draw (Punjabi, Hindi, emoji…) is drawn by the browser and placed as a sharp picture. */
(function () {
  "use strict";
  window.WPCrmPdf = async function (o) {
    const L = await window.wpPdfLib(), pdf = await L.PDFDocument.create();
    const F = await pdf.embedFont(L.StandardFonts.Helvetica), B = await pdf.embedFont(L.StandardFonts.HelveticaBold);
    const rgb = (h) => L.rgb(...[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
    const INK = "#1d2826", MUTE = "#5f6d6a", TEAL = "#2c5a54", SOFT = "#e6efed", LINE = "#d3dcda";
    const W = 612, H = 792, MX = 54, TOP = 54, BOT = 58, CW = W - 2 * MX, TX = MX + 16, TW = W - MX - TX;
    const cv = document.createElement("canvas").getContext("2d");
    const css = (sz, b) => `${b ? "700 " : ""}${sz}px Helvetica, Arial, "Noto Sans", sans-serif`;
    const plain = new Map();
    const canDraw = (s) => { for (const ch of s) { if (!plain.has(ch)) { let k = true; try { F.encodeText(ch); } catch (e) { k = false; } plain.set(ch, k); } if (!plain.get(ch)) return false; } return true; };
    const clean = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, "  ").replace(/[\u0000-\u0009\u000b-\u001f\u200b\ufeff]/g, "").replace(/[\u00a0\u202f\u2009]/g, " ");
    const width = (s, sz, b) => { if (canDraw(s)) return (b ? B : F).widthOfTextAtSize(s, sz); cv.font = css(sz, b); return cv.measureText(s).width; };
    const wrap = (s, sz, b, w) => {
      const out = [];
      for (const para of clean(s).split("\n")) {
        let line = "";
        for (let word of para.split(/ +/)) {
          const t = line ? line + " " + word : word;
          if (width(t, sz, b) <= w) { line = t; continue; }
          if (line) out.push(line);
          while (width(word, sz, b) > w) { const ch = [...word]; let n = ch.length - 1; while (n > 1 && width(ch.slice(0, n).join(""), sz, b) > w) n--; out.push(ch.slice(0, n).join("")); word = ch.slice(n).join(""); }   // a very long word or link
          line = word;
        }
        out.push(line);
      }
      return out;
    };
    let page, y;
    const put = async (s, x, yy, sz, { bold, color = INK, on = page } = {}) => {
      if (!s) return;
      if (canDraw(s)) return on.drawText(s, { x, y: yy, size: sz, font: bold ? B : F, color: rgb(color) });
      const w = width(s, sz, bold), h = sz * 1.7, k = 4, c = document.createElement("canvas"); c.width = Math.ceil((w + 2) * k); c.height = Math.ceil(h * k);
      const g = c.getContext("2d"); g.scale(k, k); g.font = css(sz, bold); g.fillStyle = color; g.textBaseline = "alphabetic"; g.fillText(s, 0, sz * 1.2);
      on.drawImage(await pdf.embedPng(c.toDataURL("image/png")), { x, y: yy - (h - sz * 1.2), width: c.width / k, height: c.height / k });
    };
    const newPage = () => { page = pdf.addPage([W, H]); y = H - TOP; };
    const need = (h) => { if (y - h < BOT) { newPage(); return true; } return false; };
    const para = async (s, x, w, sz, lh, opt = {}) => { for (const l of wrap(s, sz, opt.bold, w)) { need(lh); y -= lh; await put(l, x, y + lh * 0.25, sz, opt); } };
    const link = (x, yy, w, h, url) => {   // clickable area
      const ref = pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Link", Rect: [x, yy, x + w, yy + h], Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: L.PDFString.of(url.replace(/[()\\]/g, encodeURIComponent).replace(/\(/g, "%28").replace(/\)/g, "%29")) } }));
      page.node.addAnnot(ref);
    };
    const dDay = (t) => new Date(t).toLocaleDateString("en-CA", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    const dShort = (t) => new Date(t).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" });
    const dTime = (t) => clean(new Date(t).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" }));

    // oldest first, so it reads as a story
    const E = [...o.entries].sort((a, b) => String(a.at).localeCompare(String(b.at)));
    newPage();
    /* heading */
    await para(o.head, MX, CW, 11, 14, { bold: true, color: TEAL });
    if (o.sub) await para(o.sub, MX, CW, 8.5, 11, { color: MUTE });
    y -= 8; page.drawRectangle({ x: MX, y, width: CW, height: 2, color: rgb(TEAL) }); y -= 14;
    await para("Discussion log", MX, CW, 22, 28, { bold: true });
    y -= 6;
    const span = dShort(E[0].at) === dShort(E[E.length - 1].at) ? dShort(E[0].at) : `${dShort(E[0].at)} to ${dShort(E[E.length - 1].at)}`;
    const facts = [["Client", o.client], ["Service", o.service], ["Contact", o.contact], ["Prepared for", o.preparedFor], ["Period", `${span} (${E.length} ${E.length === 1 ? "entry" : "entries"})`], ["Prepared on", dShort(Date.now())]].filter((r) => r[1]);
    const rows = facts.map(([k, v]) => [k, wrap(v, 10, false, CW - 124)]), fh = rows.reduce((n, r) => n + r[1].length * 14 + 3, 0) + 17;
    page.drawRectangle({ x: MX, y: y - fh, width: CW, height: fh, color: rgb(SOFT) });
    y -= 10;
    for (const [k, v] of rows) { await put(k, MX + 12, y - 11, 9, { bold: true, color: MUTE }); for (const l of v) { y -= 14; await put(l, MX + 104, y + 3, 10); } y -= 3; }
    y -= 22;
    /* entries */
    let last = "";
    for (const e of E) {
      const d = dDay(e.at), head = d !== last;
      need((head ? 34 : 0) + 48);   // never leave a date or a title alone at the foot of a page
      if (head) { y -= 13; await put(d, MX, y, 11, { bold: true, color: TEAL }); y -= 7; page.drawLine({ start: { x: MX, y }, end: { x: W - MX, y }, thickness: 0.7, color: rgb(LINE) }); y -= 9; last = d; }
      y -= 12;
      page.drawCircle({ x: MX + 4, y: y + 3.4, size: 3, color: rgb(TEAL) });
      await put(e.type, TX, y, 10, { bold: true });
      await put(["", e.channel, dTime(e.at)].filter((v, i) => !i || v).join("  ·  "), TX + width(e.type, 10, true), y, 9, { color: MUTE });
      y -= 4;
      if (e.who) await para(e.who, TX, TW, 9.5, 13, { bold: true, color: TEAL });
      if (e.detail) await para(e.detail, TX, TW, 10, 14);
      for (const l of e.links || []) for (const s of wrap(`Document: ${l.name}`, 9.5, false, TW)) {
        need(14); y -= 14; await put(s, TX, y + 3.5, 9.5, { color: "#1f5fa8" });
        const w = width(s, 9.5); page.drawLine({ start: { x: TX, y: y + 1.8 }, end: { x: TX + w, y: y + 1.8 }, thickness: 0.5, color: rgb("#1f5fa8") }); link(TX, y, w, 13, l.url);
      }
      y -= 12;
    }
    /* foot of every page */
    const pages = pdf.getPages();
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i], n = `Page ${i + 1} of ${pages.length}`; let nm = clean(`Discussion log · ${o.client}`); while (width(nm, 8) > CW - 80) nm = nm.slice(0, -2);
      p.drawLine({ start: { x: MX, y: 42 }, end: { x: W - MX, y: 42 }, thickness: 0.5, color: rgb(LINE) });
      await put(nm, MX, 30, 8, { color: MUTE, on: p }); await put(n, W - MX - width(n, 8), 30, 8, { color: MUTE, on: p });
    }
    pdf.setTitle(clean(`Discussion log - ${o.client}`)); pdf.setProducer("WorkerPool"); pdf.setCreator("WorkerPool");
    return new Blob([await pdf.save()], { type: "application/pdf" });
  };
})();
