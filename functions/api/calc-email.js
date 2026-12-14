// "Email me my results" on every calculator (tools/calculators/calc.js).
// POST { email, consent: true, calc, name, page, short, answers: [[label, value]], result: { main, panels, draws }, alerts?, website }
// Everything from the browser is treated as plain text: it is cut to size, escaped and rebuilt into the email here.
// Each request is saved in calc_emails so the admin sees it in Analytics → Calculator emails (with the answers and the result).
// alerts: a draw-alert program code ("ee", "bc", ...) when the visitor also ticked "email me when there's a new draw".
import { json, str, isEmail, readJson, sendEmail } from "../_lib.js";
import { isBotRequest } from "../_bots.js";

const SITE = "https://workerpool.ca";
const ALERTS = ["ee", "bc", "ab", "on", "mb", "sk", "rcip", "other"];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const t = (v, n = 300) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : typeof v === "number" && isFinite(v) ? String(v) : "");
const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);

export async function ensureCalcEmails(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS calc_emails (id TEXT PRIMARY KEY, t TEXT NOT NULL, email TEXT NOT NULL, calc TEXT, name TEXT, page TEXT,
    total REAL, max REAL, verdict TEXT, alerts TEXT, country TEXT, region TEXT, city TEXT, sent INTEGER, payload TEXT)`).run();
}

// Clean copy of one result panel from the browser
function panel(p) {
  p = p && typeof p === "object" ? p : {};
  return {
    title: t(p.title, 120), total: num(p.total), max: num(p.max), verdict: t(p.verdict, 600),
    rows: arr(p.rows, 40).map((r) => [t(r && r[0], 160), num(r && r[1]) ?? t(r && r[1], 20), num(r && r[2])]).filter((r) => r[0]),
    checks: arr(p.checks, 12).map((c) => ({ name: t(c && c.name, 160), ok: c && typeof c.ok === "boolean" ? c.ok : null,
      items: arr(c && c.items, 20).map((i) => [i && typeof i[0] === "boolean" ? i[0] : null, t(i && i[1], 300)]).filter((i) => i[1]) })).filter((c) => c.name),
    notes: arr(p.notes, 12).map((n) => t(n, 500)).filter(Boolean),
  };
}
function clean(b) {
  const r = b.result && typeof b.result === "object" ? b.result : {};
  const d = r.draws && typeof r.draws === "object" ? r.draws : null;
  const page = /^\/tools\/calculators\/[a-z-]+\/$/.test(String(b.page || "")) ? b.page : "/tools/calculators/";
  return {
    calc: t(b.calc, 40).replace(/[^a-z0-9-]/g, ""), name: t(b.name, 120) || "Immigration calculator", short: t(b.short, 60), page,
    answers: arr(b.answers, 80).map((a) => [t(a && a[0], 160), t(a && a[1], 300)]).filter((a) => a[0]),
    main: panel(r.main), panels: arr(r.panels, 6).map(panel),
    draws: d ? { title: t(d.title, 120), related: t(d.related, 120), page: /^\/draws\/[a-z-]*\/?$/.test(String(d.page || "")) ? d.page : "/draws/", you: t(d.you, 200),
      lines: arr(d.lines, 8).map((x) => t(x, 300)).filter(Boolean), status: arr(d.status, 4).map((x) => t(x, 500)).filter(Boolean) } : null,
  };
}

const score = (p) => (p.total != null ? `${p.total}${p.max ? ` / ${p.max}` : ""}` : "");
const mark = (ok) => (ok === true ? "✓" : ok === false ? "✗" : "?");
const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#2f6f66">${u}</a>`);

function textBody(c) {
  const L = [`Your ${c.name} results from WorkerPool`, ""];
  const p = (x) => {
    L.push(`${x.title || "Result"}${score(x) ? ": " + score(x) : ""}`);
    if (x.verdict) L.push(x.verdict);
    x.rows.forEach((r) => L.push(`  ${r[0]}: ${r[1] ?? "—"}${r[2] != null ? "/" + r[2] : ""}`));
    x.checks.forEach((k) => { L.push(`  ${k.name} (${k.ok === true ? "meets the basics" : k.ok === false ? "not yet" : "check details"})`); k.items.forEach((i) => L.push(`    ${mark(i[0])} ${i[1]}`)); });
    x.notes.forEach((n) => L.push(`  • ${n}`));
    L.push("");
  };
  p(c.main);
  if (c.draws) {
    L.push(`Latest draws: ${c.draws.title}`); if (c.draws.you) L.push(c.draws.you);
    c.draws.status.forEach((x) => L.push("  " + x));
    if (c.draws.related && c.draws.lines.length) L.push(`  ${c.draws.related}:`);
    c.draws.lines.forEach((x) => L.push("  " + x));
    L.push(`  All draws: ${SITE}${c.draws.page}`, "");
  }
  c.panels.forEach(p);
  if (c.answers.length) { L.push("Your answers"); c.answers.forEach((a) => L.push(`  ${a[0]}: ${a[1]}`)); L.push(""); }
  L.push(`Open the calculator again: ${SITE}${c.page}`, `Exact score from your documents: ${SITE}/tools/profile-scanner/`, `Every program that takes your job: ${SITE}/tools/noc-scanner/`, "",
    "This is an estimate from published rules, not immigration advice. Official scores and decisions are made by the government after it checks your documents.",
    "WorkerPool · Alberta, Canada · workerpool.ca");
  return L.join("\n");
}

function htmlBody(c) {
  const td = "padding:7px 0;border-bottom:1px solid #e5ecea;font-size:14px;vertical-align:top";
  const p = (x, main) => `<div style="border:1px solid ${main ? "#3f7a72" : "#dfe7e5"};border-radius:14px;padding:18px;margin:0 0 14px">
    <table width="100%" cellpadding="0" cellspacing="0"><tr><td style="font-size:17px;font-weight:700;color:#14302c">${esc(x.title || "Your result")}</td>
    ${score(x) ? `<td align="right" style="font-size:${main ? 30 : 22}px;font-weight:800;color:#3f7a72;white-space:nowrap">${esc(x.total)}${x.max ? `<span style="font-size:13px;color:#6b7c78"> of ${esc(x.max)}</span>` : ""}</td>` : ""}</tr></table>
    ${x.verdict ? `<p style="margin:10px 0;padding:10px 12px;background:#eef5f3;border-radius:10px;font-size:14px;line-height:1.5">${esc(x.verdict)}</p>` : ""}
    ${x.rows.length ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px">${x.rows.map((r) => `<tr><td style="${td}">${esc(r[0])}</td><td align="right" style="${td};font-weight:700;white-space:nowrap">${esc(r[1] ?? "—")}${r[2] != null ? `<span style="color:#6b7c78;font-weight:400">/${esc(r[2])}</span>` : ""}</td></tr>`).join("")}${x.total != null ? `<tr><td style="padding-top:9px;font-weight:800">Total</td><td align="right" style="padding-top:9px;font-weight:800">${esc(score(x))}</td></tr>` : ""}</table>` : ""}
    ${x.checks.map((k) => `<p style="margin:14px 0 4px;font-weight:700;font-size:14px">${esc(k.name)} <span style="font-weight:600;color:${k.ok === true ? "#1f7a52" : k.ok === false ? "#b3412e" : "#8a6a12"}">· ${k.ok === true ? "Meets the basics" : k.ok === false ? "Not yet" : "Check details"}</span></p>
      <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.55">${k.items.map((i) => `<li><b style="color:${i[0] === true ? "#1f7a52" : i[0] === false ? "#b3412e" : "#8a6a12"}">${mark(i[0])}</b> ${esc(i[1])}</li>`).join("")}</ul>`).join("")}
    ${x.notes.length ? `<ul style="margin:12px 0 0;padding-left:18px;font-size:12.5px;color:#5c6d69;line-height:1.5">${x.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}</div>`;
  const btn = (href, label, solid) => `<a href="${SITE}${href}" style="display:inline-block;margin:4px 6px 4px 0;padding:11px 18px;border-radius:999px;font-weight:700;font-size:14px;text-decoration:none;${solid ? "background:#3f7a72;color:#fff" : "border:1.5px solid #3f7a72;color:#3f7a72"}">${esc(label)}</a>`;
  return `<!doctype html><html><body style="margin:0;background:#f2f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#14302c">
<div style="max-width:620px;margin:0 auto;padding:24px 16px">
<p style="margin:0 0 14px;font-weight:800;font-size:18px;color:#3f7a72">WorkerPool</p>
<h1 style="margin:0 0 6px;font-size:22px">Your ${esc(c.name)} results</h1>
<p style="margin:0 0 18px;color:#5c6d69;font-size:14px">Here's everything from the calculator, with the latest draws. Change an answer on the page and send it again any time.</p>
${p(c.main, true)}
${c.draws ? `<div style="border:1px solid #dfe7e5;border-radius:14px;padding:18px;margin:0 0 14px"><p style="margin:0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;font-weight:700;color:#3f7a72">Latest draws</p>
  <p style="margin:4px 0 8px;font-size:17px;font-weight:700">${esc(c.draws.title)}</p>
  ${c.draws.you ? `<p style="margin:0 0 8px;padding:8px 10px;background:#eef5f3;border-radius:10px;font-size:13px">${esc(c.draws.you)}</p>` : ""}
  ${c.draws.status.map((x) => `<p style="margin:6px 0;font-size:13px;line-height:1.5">${linkify(x)}</p>`).join("")}
  ${c.draws.related && c.draws.lines.length ? `<p style="margin:10px 0 4px;font-size:13px;font-weight:700">${esc(c.draws.related)}</p>` : ""}
  ${c.draws.lines.length ? `<ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.6">${c.draws.lines.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
  <p style="margin:10px 0 0;font-size:13px"><a href="${SITE}${esc(c.draws.page)}" style="color:#2f6f66;font-weight:700">See all draws →</a></p></div>` : ""}
${c.panels.map((x) => p(x, false)).join("")}
${c.answers.length ? `<div style="border:1px solid #dfe7e5;border-radius:14px;padding:18px;margin:0 0 14px"><p style="margin:0 0 6px;font-size:15px;font-weight:700">Your answers</p>
  <table width="100%" cellpadding="0" cellspacing="0">${c.answers.map((a) => `<tr><td style="${td};color:#5c6d69;padding-right:12px">${esc(a[0])}</td><td style="${td}">${esc(a[1])}</td></tr>`).join("")}</table></div>` : ""}
<div style="background:#14302c;color:#fff;border-radius:14px;padding:18px;margin:0 0 14px"><p style="margin:0 0 6px;font-size:16px;font-weight:700">Next: get the exact picture</p>
  <p style="margin:0 0 10px;font-size:13.5px;line-height:1.5;color:#d6e4e1">The Profile Scanner reads your actual documents for your real CRS, BC PNP and Alberta scores. The NOC Scanner lists every program that takes your job, with the latest cut-offs.</p>
  <a href="${SITE}/tools/profile-scanner/" style="display:inline-block;margin:4px 6px 4px 0;padding:11px 18px;border-radius:999px;font-weight:700;font-size:14px;text-decoration:none;background:#5fe0c4;color:#0d2925">Profile Scanner · $9.99</a>
  <a href="${SITE}/tools/noc-scanner/" style="display:inline-block;margin:4px 6px 4px 0;padding:11px 18px;border-radius:999px;font-weight:700;font-size:14px;text-decoration:none;border:1.5px solid #5fe0c4;color:#5fe0c4">NOC Scanner · $4.99</a></div>
<p>${btn(c.page, "Open the calculator again", true)}${btn("/draws/", "All latest draws", false)}</p>
<p style="font-size:12px;color:#6b7c78;line-height:1.5;margin-top:18px">This is an estimate from published rules, not immigration advice. Official scores and decisions are made by the government after it checks your documents. You got this email because you asked for your results on workerpool.ca. WorkerPool · Alberta, Canada.</p>
</div></body></html>`;
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: "The database isn't connected." }, 503);
  const b = await readJson(request, 60000);
  if (!b) return json({ ok: false, error: "Invalid request." }, 400);
  if (b.website || isBotRequest(request)) return json({ ok: true }); // spam trap and bots
  const email = str(b.email, 120).toLowerCase();
  if (!isEmail(email)) return json({ ok: false, error: "Enter a valid email address." }, 400);
  if (b.consent !== true) return json({ ok: false, error: "Tick the box so we can send your results." }, 400);
  const c = clean(b);
  if (!c.main.rows.length && c.main.total == null && !c.main.verdict) return json({ ok: false, error: "Fill in the calculator first." }, 400);
  await ensureCalcEmails(env);
  const now = new Date(), since = (ms) => new Date(now - ms).toISOString();
  const mine = await env.DB.prepare(`SELECT COUNT(*) AS n FROM calc_emails WHERE email = ?1 AND t > ?2`).bind(email, since(864e5)).first();
  if (mine && mine.n >= 15) return json({ ok: false, error: "That's a lot of emails today. Please try again tomorrow." }, 429);
  const all = await env.DB.prepare(`SELECT COUNT(*) AS n FROM calc_emails WHERE t > ?1`).bind(since(3600e3)).first();
  if (all && all.n >= 300) return json({ ok: false, error: "Too many requests right now. Please try again later." }, 429);
  const alerts = ALERTS.includes(b.alerts) ? b.alerts : null;
  const sent = await sendEmail(env, email, `Your ${c.name.replace(/\s+calculator$/i, "")} results${score(c.main) ? ": " + score(c.main) : ""} · WorkerPool`, textBody(c), null, { html: htmlBody(c) });
  const cf = request.cf || {};
  await env.DB.prepare(`INSERT INTO calc_emails (id, t, email, calc, name, page, total, max, verdict, alerts, country, region, city, sent, payload)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)`)
    .bind(crypto.randomUUID(), now.toISOString(), email, c.calc, c.name, c.page, c.main.total, c.main.max, c.main.verdict || null, alerts,
      str(cf.country, 4) || null, str(cf.region, 60) || null, str(cf.city, 60) || null, sent ? 1 : 0,
      JSON.stringify({ answers: c.answers, main: c.main, panels: c.panels, draws: c.draws })).run();
  if (alerts) {
    // Same list as the home page "Get draw alerts" form (admin → Email → Draw alert sign-ups)
    try {
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS draw_alerts (email TEXT PRIMARY KEY, programs TEXT, noc TEXT, country TEXT,
        created TEXT NOT NULL, updated TEXT NOT NULL, consent TEXT NOT NULL)`).run();
      const old = await env.DB.prepare(`SELECT programs FROM draw_alerts WHERE email = ?1`).bind(email).first();
      const progs = [...new Set(String((old && old.programs) || "").split(",").filter(Boolean).concat(alerts))].join(",");
      const at = now.toISOString();
      await env.DB.prepare(`INSERT INTO draw_alerts (email, programs, noc, country, created, updated, consent) VALUES (?1, ?2, NULL, ?3, ?4, ?4, ?5)
        ON CONFLICT(email) DO UPDATE SET programs = ?2, updated = ?4, consent = ?5`)
        .bind(email, progs, str(cf.country, 4) || null, at, `Agreed on ${c.page} (calculator email) to receive draw alert emails, unsubscribe any time · ${at}`).run();
      await env.DB.prepare(`DELETE FROM email_unsubs WHERE email = ?1`).bind(email).run().catch(() => {});
    } catch (e) {}
  }
  if (!sent) return json({ ok: false, error: "We saved your results but couldn't send the email just now. Please try again in a few minutes." }, 502);
  return json({ ok: true });
}
