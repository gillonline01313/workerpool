/* WorkerPool main news: turns the text typed in Admin → Immigration news → Main news into safe HTML.
   Used by the homepage banner (assets/home-news.js), the News page, and the admin preview, so all three look the same.
     **bold**   *italic*   [link text](https://... or /page/)
     "- " or "• " at the start of a line → bullet point
     blank line → new paragraph; a single line break stays a line break
   Everything else is shown as plain text: no HTML from the editor ever reaches the page. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // "https://https://www…" or "http://…" typed by mistake → one https:// address
  const fixUrl = (u) => String(u || "").trim().replace(/^(?:https?:\/\/)+(?=https?:\/\/)/i, "").replace(/^http:\/\//i, "https://");
  const host = (h) => { try { return new URL(h).hostname.replace(/^www\./, ""); } catch (e) { return "source"; } };
  const safeHref = (u) => {
    u = fixUrl(u);
    if (/^\/(?!\/)/.test(u)) return u;
    try { const x = new URL(u); return x.protocol === "https:" && !x.username && !x.password ? x.href : ""; } catch (e) { return ""; }
  };
  function inline(t) {
    let s = esc(t);
    // links first, so * and _ inside a URL are left alone
    const links = [];
    s = s.replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)/g, (m, label, url) => {
      const h = safeHref(url.replace(/&amp;/g, "&")); if (!h) return label;
      const ext = /^https:/.test(h) && !/^https:\/\/(www\.)?workerpool\.ca\//.test(h);
      links.push(`<a href="${esc(h)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ""}>${label}</a>`);
      return "\u0000" + (links.length - 1) + "\u0000";
    });
    // bare web addresses typed into the news become tidy clickable links ("Open on canada.ca ↗")
    s = s.replace(/(^|[\s(])((?:https?:\/\/)+[^\s<]+[^\s<.,;:!?)'"])/g, (m, pre, raw) => {
      const h = safeHref(fixUrl(raw.replace(/&amp;/g, "&"))); if (!h) return m;
      const own = /^https:\/\/(www\.)?workerpool\.ca\//.test(h);
      links.push(`<a class="nf-src" href="${esc(h)}"${own ? "" : ' target="_blank" rel="noopener noreferrer"'}>${own ? "Read more →" : "Open on " + esc(host(h)) + " ↗"}</a>`);
      return pre + "\u0000" + (links.length - 1) + "\u0000";
    });
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
    return s.replace(/\u0000(\d+)\u0000/g, (m, i) => links[+i]);
  }
  function render(text) {
    const blocks = String(text || "").replace(/\r\n?/g, "\n").trim().split(/\n{2,}/);
    return blocks.map((b) => {
      const lines = b.split("\n");
      if (lines.every((l) => /^\s*[-•]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-•]\s+/, ""))}</li>`).join("")}</ul>`;
      // a paragraph followed by bullets in the same block
      const out = []; let para = [], list = [];
      const flushP = () => { if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; };
      const flushL = () => { if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join("")}</ul>`); list = []; };
      for (const l of lines) { if (/^\s*[-•]\s+/.test(l)) { flushP(); list.push(l.replace(/^\s*[-•]\s+/, "")); } else { flushL(); para.push(l); } }
      flushP(); flushL(); return out.join("");
    }).join("");
  }
  // Plain text (for search previews and the collapsed line)
  const plain = (text) => String(text || "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/(?:https?:\/\/)+\S+/g, "").replace(/\*\*|\*/g, "").replace(/^\s*[-•]\s+/gm, "• ").replace(/\s+/g, " ").trim();
  window.wpNewsFormat = { render, plain, safeHref, esc, host };
})();
