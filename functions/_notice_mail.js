/* Client notices: the email itself (functions/api/notices/[[path]].js sends it, the admin preview shows the same thing).
   cleanHtml: takes scripts, forms, event handlers and unsafe addresses out of the admin's HTML. The admin's browser
   already cleans it with a real parser (admin/notices.js) and the client's page shows it in a frame that can't run
   scripts; this is the server's own check. */
import { rcicSignoff } from "./_rcic.js";

export const escH = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const unH = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
export const isWeb = (u) => /^https?:\/\/[^\s"<>]+$/i.test(String(u || ""));

const DROP = "script|style|iframe|frame|frameset|object|embed|applet|form|input|button|textarea|select|option|link|meta|base|svg|math|noscript|template|title|head";
const DROP_BODY = "script|style|iframe|object|svg|math|noscript|template|title|textarea|select";
export function cleanHtml(html) {
  let h = String(html || "").replace(/<!--[\s\S]*?-->/g, "").replace(/<![^>]*>/g, "").replace(/<\?[\s\S]*?>/g, "");
  h = h.replace(new RegExp(`<(${DROP_BODY})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, "gi"), "").replace(new RegExp(`<\\/?(?:${DROP}|html|body)\\b[^>]*>`, "gi"), "");
  // every remaining tag is rebuilt from its allowed attributes only
  h = h.replace(/<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi, (_, close, tag, rest) => {
    tag = tag.toLowerCase();
    if (close) return `</${tag}>`;
    let out = "";
    for (const m of rest.matchAll(/([a-z][a-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
      const k = m[1].toLowerCase(), v = unH(m[2] ?? m[3] ?? m[4] ?? "").trim();
      if (k === "href") { if (!/^(https?:\/\/|mailto:|tel:)/i.test(v)) continue; }
      else if (k === "src") { if (!/^https:\/\//i.test(v)) continue; }
      else if (k === "style") { if (/url\s*\(|expression|javascript|@import|position\s*:/i.test(v)) continue; }
      else if (!["alt", "title", "width", "height", "align", "valign", "bgcolor", "color", "border", "cellpadding", "cellspacing", "colspan", "rowspan", "dir", "start", "type"].includes(k)) continue;
      out += ` ${k}="${escH(v)}"`;
    }
    return `<${tag}${out}>`;
  });
  return h.replace(/<(?![a-z/])/gi, "&lt;").trim();
}
// Every web link in the HTML, in order: [{ url, label }]
export function linksIn(html) {
  const out = [];
  for (const m of String(html).matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = unH(m[1]); if (!isWeb(url) || out.some((x) => x.url === url)) continue;
    out.push({ url, label: unH(m[2].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 160) || url });
  }
  return out;
}
export function toText(html) {
  return unH(String(html).replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, u, t) => { const l = t.replace(/<[^>]*>/g, "").trim(); return l && l !== u ? `${l} (${u})` : u; })
    .replace(/<li\b[^>]*>/gi, "\n• ").replace(/<br\s*>|<\/(p|div|h[1-6]|tr|ul|ol|table|blockquote)>/gi, "\n").replace(/<\/t[dh]>/gi, "  ").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " "))
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
// {{first_name}}, {{name}} and {{service}} in the subject or message. safe = escape for HTML.
export const fill = (s, r, safe) => String(s || "").replace(/\{\{\s*(first_name|name|service)\s*\}\}/gi, (_, k) => {
  k = k.toLowerCase(); const v = k === "name" ? r.name : k === "service" ? r.service || "your immigration file" : String(r.name || "").trim().split(/\s+/)[0] || "there";
  return safe ? escH(v) : v; });

const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB";
/* The message email. n: notice { subject, category, html, ack }, r: recipient { name, service }, rc: RCIC profile or null,
   links: [{ url, label, extra }] (extra = listed under the message), docs, url: the client's page,
   goUrl(i) / docUrl(d): tracked addresses, pixel: tracking image address ("" in a preview). */
export function noticeMail({ n, r, rc, links, docs, url, goUrl, docUrl, pixel }) {
  const who = rc ? [rc.name, rc.firm].filter(Boolean).join(" | ") : "WorkerPool Canada";
  const body = fill(n.html, r, true).replace(/<a\b([^>]*)\bhref="([^"]*)"([^>]*)>/gi, (all, a, h, b) => { const i = links.findIndex((l) => l.url === unH(h)); return i < 0 ? all : `<a${a}href="${escH(goUrl(i))}"${b}>`; });
  const extra = links.map((l, i) => ({ ...l, i })).filter((l) => l.extra);
  const btn = (href, label, solid) => `<a href="${escH(href)}" style="display:inline-block;padding:11px 20px;margin:0 8px 8px 0;border-radius:24px;border:1px solid #24514b;text-decoration:none;font-weight:600;${solid ? "background:#24514b;color:#ffffff" : "background:#ffffff;color:#24514b"}">${escH(label)}</a>`;
  const box = (title, rows) => rows.length ? `<div style="margin:22px 0 0"><div style="font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#59686c;margin-bottom:6px">${title}</div>${rows.join("")}</div>` : "";
  const row = (href, icon, label, sub) => `<a href="${escH(href)}" style="display:block;border:1px solid #d2dbdd;border-radius:10px;padding:10px 14px;margin:0 0 6px;text-decoration:none;color:#1a2629;background:#f7f9fa"><b>${icon} ${escH(label)}</b><span style="color:#59686c;font-size:13px"> &nbsp;${escH(sub)}</span></a>`;
  const sign = rcicSignoff(rc).trim() || "WorkerPool Canada\nworkerpool.ca", hi = `Hi ${String(r.name || "").trim().split(/\s+/)[0] || "there"},`;
  const note = `This message was sent to you by ${rc ? "your consultant's office" : "WorkerPool"}. It is not from IRCC or the Government of Canada.`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f1f4f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f4f5"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border:1px solid #d2dbdd;border-radius:14px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.55;color:#1a2629">
<tr><td style="padding:16px 24px;background:#24514b;border-radius:13px 13px 0 0;color:#ffffff"><b style="font-size:17px">${escH(who)}</b>${rc ? `<br><span style="font-size:12px">powered by WorkerPool Canada</span>` : ""}</td></tr>
<tr><td style="padding:22px 24px 24px">
<div style="font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#59686c">${escH(n.category || "Important information")}${r.service ? ` &middot; ${escH(r.service)}` : ""}</div>
<h1 style="font-size:21px;line-height:1.25;margin:6px 0 16px">${escH(fill(n.subject, r))}</h1>
<p style="margin:0 0 12px">${escH(hi)}</p>
<div>${body}</div>
${box("Links", extra.map((l) => row(goUrl(l.i), "&#128279;", l.label, (l.url.match(/^https?:\/\/([^/?#]+)/i) || [])[1] || "")))}
${box("Documents", docs.map((d) => row(docUrl(d), "&#128196;", d.name, `${kb(d.size)} · Download`)))}
<div style="margin:24px 0 0">${n.ack ? btn(url + "#read", "Confirm I've read this", true) : ""}${btn(url + "#ask", "Ask a question or chat", !n.ack)}${btn(url, "Open this message")}</div>
<p style="margin:18px 0 0;white-space:pre-line">${escH(sign)}</p>
</td></tr></table>
<p style="max-width:600px;margin:12px auto 0;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;line-height:1.5;color:#59686c">${escH(note)} Your links are private to you, so please don't forward them.</p>
</td></tr></table>${pixel ? `<img src="${escH(pixel)}" width="1" height="1" alt="" style="display:block;border:0">` : ""}</body></html>`;
  const text = [hi, toText(fill(n.html, r, true)), extra.length ? "Links:\n" + extra.map((l) => `• ${l.label}: ${l.url}`).join("\n") : "",
    docs.length ? "Documents:\n" + docs.map((d) => `• ${d.name}: ${docUrl(d)}`).join("\n") : "",
    `${n.ack ? "Confirm you've read this, ask" : "Ask"} a question or chat with us:\n${url}`, sign, note].filter(Boolean).join("\n\n");
  return { html, text };
}

/* "Please confirm you've read this": a short email about a notice the client already has. sentAt: when they got it. */
export function reminderMail({ n, r, rc, url, sentAt }) {
  const who = rc ? [rc.name, rc.firm].filter(Boolean).join(" | ") : "WorkerPool Canada", subject = fill(n.subject, r).replace(/[\r\n]+/g, " ");
  const day = new Date(sentAt).toLocaleDateString("en-CA", { timeZone: "America/Edmonton", year: "numeric", month: "long", day: "numeric" });
  const sign = rcicSignoff(rc).trim() || "WorkerPool Canada\nworkerpool.ca", hi = `Hi ${String(r.name || "").trim().split(/\s+/)[0] || "there"},`;
  const p1 = `On ${day} we sent you an important message${r.service ? ` about your file (${r.service})` : ""}:`, p2 = "We don't have your confirmation that you've read it yet. Please open it, read it, and press “I've read this”. It only takes a minute.",
    p3 = "If anything isn't clear, ask us on the same page before you confirm.", note = `This message was sent to you by ${rc ? "your consultant's office" : "WorkerPool"}. It is not from IRCC or the Government of Canada.`;
  const btn = (href, label, solid) => `<a href="${escH(href)}" style="display:inline-block;padding:11px 20px;margin:0 8px 8px 0;border-radius:24px;border:1px solid #24514b;text-decoration:none;font-weight:600;${solid ? "background:#24514b;color:#ffffff" : "background:#ffffff;color:#24514b"}">${label}</a>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f1f4f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f4f5"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border:1px solid #d2dbdd;border-radius:14px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.55;color:#1a2629">
<tr><td style="padding:16px 24px;background:#24514b;border-radius:13px 13px 0 0;color:#ffffff"><b style="font-size:17px">${escH(who)}</b>${rc ? `<br><span style="font-size:12px">powered by WorkerPool Canada</span>` : ""}</td></tr>
<tr><td style="padding:22px 24px 24px"><p style="margin:0 0 12px">${escH(hi)}</p><p style="margin:0 0 12px">${escH(p1)}</p>
<p style="margin:0 0 14px;padding:12px 14px;border:1px solid #d2dbdd;border-radius:10px;background:#f7f9fa;font-weight:600">${escH(subject)}</p>
<p style="margin:0 0 12px">${escH(p2)}</p><p style="margin:0 0 20px">${escH(p3)}</p>
<div>${btn(url, "Read and confirm", true)}${btn(url + "#ask", "Ask a question")}</div>
<p style="margin:18px 0 0;white-space:pre-line">${escH(sign)}</p></td></tr></table>
<p style="max-width:600px;margin:12px auto 0;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;line-height:1.5;color:#59686c">${escH(note)} Your links are private to you, so please don't forward them.</p>
</td></tr></table></body></html>`;
  return { subject: `Reminder: please confirm you've read “${subject}”`.slice(0, 250), html, text: [hi, p1, subject, p2, p3, `Read and confirm:\n${url}`, sign, note].join("\n\n") };
}
