/* Client notices from Telegram (admin → Phone alerts must be connected). Same as admin → Client notices.
   /notice name, email or phone → pick the client → which of their services → the RCIC → write it → preview → Send.
   /notices → the latest notices and who opened or confirmed them.
   Replying to the notice message: plain text = the message · more: adds to it · subject: · link: https://… | label ·
   add: another client · service: · email:
   Everything is done by the notices API (functions/api/notices), so the email (in the RCIC's name), the client's page,
   the receipts and the record are the same as from admin. Preview saves it as a normal draft in admin.
   Nothing is emailed until "Yes, send" on the preview; the button only works for exactly what the preview showed.
   State: tg_notice_drafts (created automatically, cleared after 14 days). Every button carries the draft's revision, so
   a button on an older message can't pick or send something else.
   Buttons: n<action>:<draft>:<revision>[:<value>] · nl:<notice id> receipts · nf:<text> start from a search */
import { escH, isWeb, fill, toText } from "./_notice_mail.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || "");
const MAX = 20;   // clients per notice from Telegram (admin has no such limit)
export const CATS = [   // same categories and subjects as admin/notices.js
  ["IRCC update", "IRCC update on your {{service}}"], ["Rule or program change", "Change to IRCC rules that may affect your {{service}}"],
  ["Fee change", "IRCC fee change for your {{service}}"], ["Processing times", "IRCC processing times for your {{service}}"],
  ["Action needed", "Action needed for your {{service}}"], ["Deadline", "Deadline for your {{service}}"],
  ["Appointment", "Appointment for your {{service}}"], ["Important information", "Important information about your {{service}}"]];

async function api(env, route, body) {
  const { onRequest } = await import("./api/notices/[[path]].js");
  const req = new Request(`${site(env)}/api/notices/admin/${route}`, { method: body ? "POST" : "GET", headers: { "x-admin-key": env.ADMIN_KEY || "", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return (await onRequest({ request: req, env, params: { path: ["admin", ...route.split("?")[0].split("/")] } })).json();
}
async function rcics(env) { const { rcicTables, rcicList } = await import("./_rcic.js"); await rcicTables(env); return rcicList(env); }
const rcicLabel = (list, id) => { const r = list.find((x) => x.id === id); return r ? [r.name, r.firm].filter(Boolean).join(" | ") : "WorkerPool (no RCIC)"; };

/* ---------- drafts ---------- */
const ready = new WeakSet();
async function table(env) {
  if (ready.has(env.DB)) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_notice_drafts (id TEXT PRIMARY KEY, rev INTEGER DEFAULT 0, state TEXT DEFAULT '', data TEXT, created TEXT)`).run();
  ready.add(env.DB);
}
async function load(env, id) {
  await table(env);
  const r = await env.DB.prepare(`SELECT * FROM tg_notice_drafts WHERE id = ?1`).bind(String(id)).first();
  return r ? { ...JSON.parse(r.data), id: r.id, rev: r.rev, state: r.state } : null;
}
async function save(env, d) {
  const { id, rev, state, ...data } = d;
  const r = await env.DB.prepare(`UPDATE tg_notice_drafts SET data = ?1, rev = rev + 1 WHERE id = ?2 AND rev = ?3 AND state = ''`).bind(JSON.stringify(data), id, rev).run();
  if (r.meta.changes) d.rev++;
  return !!r.meta.changes;
}
async function create(env) {
  await table(env);
  await env.DB.prepare(`DELETE FROM tg_notice_drafts WHERE created < ?1`).bind(new Date(Date.now() - 14 * 864e5).toISOString()).run();
  const id = [...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const data = { recips: [], cur: null, step: "who", found: [], svcs: [], cat: "", subject: "", auto: true, body: "", links: [], ack: true, notice: "", saved: "" };
  await env.DB.prepare(`INSERT INTO tg_notice_drafts (id, data, created) VALUES (?1, ?2, ?3)`).bind(id, JSON.stringify(data), new Date().toISOString()).run();
  return { ...data, id, rev: 0, state: "" };
}

/* ---------- the message as typed → HTML ---------- */
export function toHtml(text) {
  const line = (s) => {
    let out = "", at = 0;
    for (const m of s.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
      const u = m[0].replace(/[.,;:!?)\]]+$/, "");
      out += escH(s.slice(at, m.index)) + `<a href="${escH(u)}">${escH(u)}</a>`; at = m.index + u.length;
    }
    return out + escH(s.slice(at));
  };
  const out = []; let para = [], list = [];
  const flush = () => { if (para.length) out.push(`<p>${para.join("<br>")}</p>`); if (list.length) out.push(`<ul>${list.map((x) => `<li>${x}</li>`).join("")}</ul>`); para = []; list = []; };
  for (const raw of String(text || "").split(/\r?\n/)) {
    const s = raw.trim(), li = s.match(/^[-•*]\s+(.+)$/);
    if (!s) flush();
    else if (li) { if (para.length) flush(); list.push(line(li[1])); }
    else { if (list.length) flush(); para.push(line(s)); }
  }
  flush();
  return out.join("");
}

/* ---------- screens ---------- */
const btn = (d, a, text, v) => ({ text: String(text).slice(0, 60), callback_data: `n${a}:${d.id}:${d.rev}${v === undefined ? "" : ":" + v}` });
const cancel = (d) => [d.recips.length ? btn(d, "d", "⬅️ Back to the notice") : btn(d, "x", "✖️ Cancel")];
function whoScreen(d) {
  return { text: `📣 New client notice\nWhich client?${d.found.length > 12 ? " (first 12; use more of the name if yours isn't here)" : ""}\n↩️ Not here? Reply to this message with add: name or phone`,
    kb: [...d.found.slice(0, 12).map((p, i) => [btn(d, "p", `${p.name}${p.email ? " · " + p.email : " · no email"}`, i)]), cancel(d)] };
}
function serviceScreen(d) {
  const S = { active: "🟢", starting: "🟡", done: "✅" };
  if (!d.cur.email) return { text: `📣 ${d.cur.name} has no email on file.\n↩️ Reply to this message with email: name@mail.com`, kb: [cancel(d)] };
  return { text: `📣 ${d.cur.name} (${d.cur.email})\n${d.svcs.length ? "Which service is this about?\n🟢 in process · 🟡 about to start · ✅ completed" : "No service on file."}\n↩️ ${d.svcs.length ? "Something else? " : ""}Reply with service: name of the service`,
    kb: [...d.svcs.slice(0, 12).map((s, i) => [btn(d, "s", `${S[s.stage] || ""} ${s.service} · ${s.kind}`, i)]), cancel(d)] };
}
async function rcicScreen(env, d) {
  const list = await rcics(env);
  return { text: `📣 ${d.cur.name} · ${d.cur.service}\nWhich RCIC is this from? The email goes out in their name.`,
    kb: [...list.map((r) => [btn(d, "r", [r.name, r.firm].filter(Boolean).join(" | "), r.id)]), [btn(d, "r", "WorkerPool (no RCIC)", "none")], cancel(d)] };
}
async function mainScreen(env, d) {
  const list = await rcics(env);
  const text = [`📣 Client notice (not sent)`, "", `To (${d.recips.length}):`,
    ...d.recips.map((r) => `• ${r.name} (${r.email})\n   ${r.service} · from ${rcicLabel(list, r.rcic)}`), "",
    `Type: ${d.cat || "not chosen"}`, `Subject: ${d.subject || "none yet"}`,
    d.links.length ? `Links: ${d.links.map((l) => l.label).join(", ")}` : "",
    `Asks the client to confirm they've read it: ${d.ack ? "yes" : "no"}`, "",
    d.body ? `Message:\n${d.body.slice(0, 1200)}${d.body.length > 1200 ? "…" : ""}` : "✏️ Now reply to this message with what you want to tell them.",
    "", `↩️ Reply: your message (greeting and signature are added for you) · more: add to it · subject: · link: https://… | label · add: another client`].filter((x) => x !== null).join("\n").replace(/\n{3,}/g, "\n\n");
  return { text, kb: [[btn(d, "c", "🏷 Type of notice"), btn(d, "a", d.ack ? "☑️ Read confirmation" : "⬜ Read confirmation")],
    ...(d.recips.length > 1 ? d.recips.map((r, i) => [btn(d, "u", `➖ Remove ${r.name} (${r.email})`, i)]) : []),
    [btn(d, "v", "👁 Preview and send")], [btn(d, "x", "✖️ Cancel")]] };
}
const catScreen = (d) => ({ text: "🏷 What kind of notice is it?", kb: [...CATS.map((c, i) => [btn(d, "k", c[0], i)]), cancel(d)] });
async function current(env, d) {
  return d.step === "who" ? whoScreen(d) : d.step === "service" ? serviceScreen(d) : d.step === "rcic" ? rcicScreen(env, d) : mainScreen(env, d);
}
async function show(env, d, io, mid, s, head) {
  s = s || await current(env, d);
  const extra = { reply_markup: { inline_keyboard: s.kb } }, text = (head ? head + "\n\n" : "") + s.text;
  if (mid) await io.edit(mid, text, extra); else mid = await io.say(text, extra);
  await io.map(mid, "nt", d.id);
}

/* ---------- commands ---------- */
export async function onNotice(env, q, io) {
  q = String(q || "").trim();
  if (q.length < 2) { await io.say("Send /notice followed by the client's name, email or phone, e.g.\n/notice Ekam Singh\n\nThen pick the service and the RCIC, and reply with your message. You see a preview before anything is emailed.\n/notices shows the latest ones and who opened them."); return; }
  const found = ((await api(env, "people?q=" + encodeURIComponent(q.slice(0, 80)))).rows || []);
  if (!found.length) { await io.say(`No client matches "${q.slice(0, 80)}". Partner firms' clients aren't offered here. If it's someone new, add them with /new first.`); return; }
  const d = await create(env);
  d.found = found.map(({ name, email, phone }) => ({ name, email, phone }));
  if (found.length === 1) await pick(env, d, d.found[0]);
  await save(env, d);
  await show(env, d, io);
}
async function pick(env, d, p) {
  d.cur = { name: p.name, email: p.email || "", phone: p.phone || "", service: "", stage: "active", src: "", rcic: "" };
  d.svcs = p.email ? ((await api(env, "services?email=" + encodeURIComponent(p.email))).rows || []).slice(0, 12).map(({ src, kind, service, stage, rcic }) => ({ src, kind, service, stage, rcic })) : [];
  d.step = "service";
}
// The service is known: use the RCIC already on that file, otherwise ask.
async function withService(env, d, s) {
  Object.assign(d.cur, { service: s.service, stage: s.stage || "active", src: s.src || "" });
  if (s.rcic && (await rcics(env)).some((r) => r.id === s.rcic)) return withRcic(d, s.rcic);
  d.step = "rcic";
}
function withRcic(d, id) {
  d.cur.rcic = id;
  d.recips = [...d.recips.filter((r) => r.email !== d.cur.email), d.cur];
  d.cur = null; d.found = []; d.svcs = []; d.step = "write";
}

export async function onNotices(env, io) {
  const j = await api(env, "list"), rows = (j.rows || []).slice(0, 8);
  if (!rows.length) { await io.say("No notices yet. Send /notice and a client's name to write one."); return; }
  const n = (r, f) => r.sends.filter(f).length, one = (r) => fill(r.subject || "(no subject)", r.sends.length === 1 ? r.sends[0] : { name: "client", service: "file" });
  await io.say("📣 Latest client notices:\n\n" + rows.map((r, i) => `${i + 1}. ${one(r)}\n    ${r.sends.length ? `${r.sends.slice(0, 3).map((s) => s.name).join(", ")}${r.sends.length > 3 ? ` +${r.sends.length - 3}` : ""} · opened ${n(r, (s) => s.opened_at || s.viewed_at)}/${r.sends.length}${r.ack ? ` · confirmed ${n(r, (s) => s.acked_at)}/${r.sends.length}` : ""}` : "draft, not sent"}`).join("\n"),
    { reply_markup: { inline_keyboard: rows.map((r, i) => [r.sends.length ? { text: `${i + 1}. ${one(r)}`.slice(0, 60), callback_data: `nl:${r.id}` } : { text: `${i + 1}. Open draft in admin ↗`, url: `${site(env)}/admin/#notices=${r.id}` }]) } });
}
async function receipts(env, id) {
  const j = await api(env, "notice?id=" + encodeURIComponent(id));
  if (!j.ok) return null;
  const at = (t) => new Date(t).toLocaleString("en-CA", { timeZone: "America/Edmonton", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return { text: `📊 ${fill(j.notice.subject, j.sends.length === 1 ? j.sends[0] : { name: "client", service: "file" })}\n\n` + j.sends.slice(0, 25).map((s) => `• ${s.name} · ${s.service || ""}\n   Email: ${s.email_state || "sent"}${s.opened_at ? ` · opened ${at(s.opened_at)}` : ""}${s.viewed_at ? ` · page read ${at(s.viewed_at)}` : ""}${s.acked_at ? ` · ✅ confirmed ${at(s.acked_at)}` : ""}${s.asked ? ` · ❓ ${s.asked} question${s.asked === 1 ? "" : "s"}` : ""}`).join("\n") + "\n\nTimes are Alberta time.",
    kb: [[{ text: "🔄 Refresh", callback_data: `nl:${id}` }, { text: "Open in admin ↗", url: `${site(env)}/admin/#notices=${id}` }]] };
}

/* ---------- preview and send ---------- */
const problem = (d) => (!d.recips.length ? "Add a client first." : !d.subject ? "Choose the type of notice or reply with subject: first." : !d.body.trim() ? "Reply to the notice with your message first." : "");
async function preview(env, d, io, cbId, mid) {
  const bad = problem(d);
  if (bad) { await io.answer(cbId, bad); return; }
  if (d.notice) {   // never write over changes made to the draft in admin
    const x = await api(env, "notice?id=" + d.notice);
    if (!x.ok || x.notice.updated !== d.saved || x.docs.length) { await io.answer(cbId, ""); await io.say(`⚠️ This draft was changed in admin, so finish and send it there:\n${site(env)}/admin/#notices=${d.notice}`); return; }
  }
  const r = await api(env, "save", { id: d.notice || undefined, subject: d.subject, category: d.cat || "Important information", html: toHtml(d.body), links: d.links, attach: false, ack: d.ack, recips: d.recips });
  if (!r.ok || r.locked) { await io.answer(cbId, ""); await io.say(`⚠️ ${r.error || "This notice was already sent from admin, so it can't change."}`); return; }
  const n = await api(env, "notice?id=" + r.id);
  d.notice = r.id; d.saved = n.ok ? n.notice.updated : "";
  const views = await Promise.all(d.recips.map((to) => api(env, "preview", { id: r.id, to })));
  const fail = views.find((v) => !v.ok);
  if (!d.saved || fail) { await io.answer(cbId, ""); await io.say(`⚠️ ${(fail && fail.error) || "Couldn't make the preview. Try again."}`); return; }
  if (!await save(env, d)) { await io.answer(cbId, "This notice just changed. Preview it again."); return; }
  await io.answer(cbId, "");
  const to = d.recips[0], body = toText(fill(n.notice.html, to, true)), gap = (d.subject + " " + d.body).match(/\[[^\]\d][^\]]{0,60}\]/);
  const who = d.recips.map((x, i) => `• ${x.name} <${x.email}>\n   From: ${views[i].from} · replies to ${views[i].reply.join(", ")}`).join("\n");
  const s = { text: `👁 Preview – nothing sent yet\n\nTo:\n${who}\n\nSubject: ${views[0].subject}${d.recips.length > 1 ? `\n(as ${to.name} sees it)` : ""}\n\nHi ${String(to.name).trim().split(/\s+/)[0]},\n${body.slice(0, 1800)}${body.length > 1800 ? "…" : ""}${d.links.length ? "\n\nLinks:\n" + d.links.map((l) => `• ${l.label}: ${l.url}`).join("\n").slice(0, 500) : ""}\n\n+ signature, ${d.ack ? "“I've read this” and " : ""}“Ask a question” buttons${gap ? `\n\n⚠️ It still has ${gap[0]} in it.` : ""}`,
    kb: [[btn(d, "y", d.recips.length === 1 ? `✅ Yes, send to ${to.name}` : `✅ Yes, send to ${d.recips.length} clients`)], [btn(d, "d", "✏️ Change it"), btn(d, "x", "✖️ Cancel")],
      [{ text: "Add documents or see the full design in admin ↗", url: `${site(env)}/admin/#notices=${d.notice}` }]] };
  if (s.text.length > 3900) s.text = s.text.slice(0, 3890) + "…";
  await show(env, d, io, mid, s);
}
async function send(env, d, io, cbId, mid) {
  if (!d.notice || !d.saved) { await io.answer(cbId, "Preview it first."); return; }
  // Changed in admin since the preview (or already sent there)? Then what you saw isn't what would go out.
  const n = await api(env, "notice?id=" + d.notice);
  if (!n.ok || ((d.state === "" || !n.sends.length) && (n.notice.updated !== d.saved || n.docs.length))) {
    await io.answer(cbId, "Not sent"); await io.say(`⚠️ Not sent: this notice was changed in admin after your preview. Send it from there:\n${site(env)}/admin/#notices=${d.notice}`); return;
  }
  // One claim: a double tap, or Telegram delivering the tap twice, sends once.
  const c = await env.DB.prepare(`UPDATE tg_notice_drafts SET state = 'sending' WHERE id = ?1 AND rev = ?2 AND state = ?3 AND state IN ('', 'part')`).bind(d.id, d.rev, d.state).run();
  if (!c.meta.changes) { await io.answer(cbId, "Already sending."); return; }
  await io.answer(cbId, "Sending…");
  const done = [], bad = [];
  try {
    for (const to of d.recips) {
      let r = {};
      for (let i = 0; i < 3; i++) {
        r = await api(env, "send", { id: d.notice, to }).catch(() => ({ ok: false, error: "No answer. Try again." }));
        if (!r.busy) break;
        await new Promise((ok) => setTimeout(ok, 1100));
      }
      if (r.ok || r.already) done.push(to.name); else bad.push({ to, error: r.error });
    }
  } finally {
    await env.DB.prepare(`UPDATE tg_notice_drafts SET state = ?1 WHERE id = ?2`).bind(bad.length || !done.length ? "part" : "sent", d.id).run();
  }
  const text = `${done.length ? `✅ Notice emailed to ${done.join(", ")}` : "⚠️ Nothing was sent"}\n${fill(d.subject, d.recips.length === 1 ? d.recips[0] : { name: "client", service: "file" })}${bad.length ? `\n\n⚠️ Not sent:\n${bad.map((b) => `• ${b.to.name}: ${b.error}`).join("\n")}` : ""}${done.length ? "\n\nQuestions they ask come here as chat messages; reply to answer." : ""}`;
  const kb = [...(bad.length ? [[btn(d, "y", `🔁 Try the other ${bad.length} again`)]] : []), [{ text: "📊 Who opened it", callback_data: `nl:${d.notice}` }, { text: "Open in admin ↗", url: `${site(env)}/admin/#notices=${d.notice}` }]];
  if (mid) await io.edit(mid, text, { reply_markup: { inline_keyboard: kb } }); else await io.say(text, { reply_markup: { inline_keyboard: kb } });
}

/* ---------- buttons ---------- */
export async function onNoticeButton(env, data, cb, io) {
  data = String(data || "");
  const mid = cb.message && cb.message.message_id;
  if (data.startsWith("nf:")) { await io.answer(cb.id, ""); return onNotice(env, data.slice(3), io); }
  if (data.startsWith("nl:")) {
    const s = await receipts(env, data.slice(3));
    await io.answer(cb.id, s ? "" : "That notice wasn't found."); if (!s) return;
    const extra = { reply_markup: { inline_keyboard: s.kb } };
    if (mid && /^📊/.test((cb.message && cb.message.text) || "")) await io.edit(mid, s.text, extra); else await io.say(s.text, extra);
    return;
  }
  const [t, id, rev, v] = data.split(":"), a = t[1], d = await load(env, id);
  if (!d) { await io.answer(cb.id, "This notice expired. Start again with /notice."); return; }
  if (a === "y" && ["", "part"].includes(d.state) && +rev === d.rev) return send(env, d, io, cb.id, mid);
  if (d.state) { await io.answer(cb.id, d.state === "sending" ? "It's being sent." : "This notice was already sent."); return; }
  if (+rev !== d.rev) { await io.answer(cb.id, "This notice changed since. Here it is now."); return show(env, d, io, mid); }
  if (a === "x") {
    await env.DB.prepare(`DELETE FROM tg_notice_drafts WHERE id = ?1 AND state = ''`).bind(id).run();
    await io.answer(cb.id, "Cancelled");
    if (mid) await io.edit(mid, `✖️ Notice cancelled. Nothing was sent.${d.notice ? `\nThe draft is still in admin → Client notices:\n${site(env)}/admin/#notices=${d.notice}` : ""}`);
    return;
  }
  if (a === "v") return preview(env, d, io, cb.id, mid);
  if (a === "c") { await io.answer(cb.id, ""); return show(env, d, io, mid, catScreen(d)); }
  if (a === "p" && d.step === "who" && d.found[+v]) await pick(env, d, d.found[+v]);
  else if (a === "s" && d.step === "service" && d.svcs[+v]) await withService(env, d, d.svcs[+v]);
  else if (a === "r" && d.step === "rcic" && (v === "none" || (await rcics(env)).some((r) => r.id === v))) withRcic(d, v);
  else if (a === "k" && CATS[+v]) { d.cat = CATS[+v][0]; if (d.auto || !d.subject) { d.subject = CATS[+v][1]; d.auto = true; } }
  else if (a === "a") d.ack = !d.ack;
  else if (a === "u" && d.recips.length > 1 && d.recips[+v]) d.recips.splice(+v, 1);
  else if (a === "d") { if (d.recips.length) { d.step = "write"; d.cur = null; } }
  else { await io.answer(cb.id, ""); return; }
  const ok = await save(env, d);
  await io.answer(cb.id, ok ? "" : "This notice just changed. Here it is now.");
  return show(env, ok ? d : (await load(env, id)) || d, io, mid);
}

/* ---------- replies to the notice message ---------- */
export async function onNoticeReply(env, id, text, io, replyTo) {
  const d = await load(env, id);
  if (!d) { await io.say("This notice expired. Start again with /notice.", replyTo); return; }
  if (d.state) { await io.say("This notice was already sent, so it can't change. Start another with /notice.", replyTo); return; }
  const m = text.match(/^\s*(subject|link|add|service|email|more|message)\s*:\s*([\s\S]*)$/i), k = m ? m[1].toLowerCase() : "", v = m ? m[2].trim() : text.trim();
  const no = (t) => io.say("⚠️ " + t, replyTo);
  if (m && !v) return no(`Write something after ${k}:`);
  let done;
  if (k === "add") {
    if (d.recips.length >= MAX) return no(`${MAX} clients at most from Telegram. Use admin → Client notices for more.`);
    const found = (await api(env, "people?q=" + encodeURIComponent(v.slice(0, 80)))).rows || [];
    if (!found.length) return no(`No client matches "${v.slice(0, 80)}".`);
    d.found = found.map(({ name, email, phone }) => ({ name, email, phone })); d.step = "who"; d.cur = null;
    if (found.length === 1) await pick(env, d, d.found[0]);
  } else if (k === "email") {
    if (d.step !== "service" || !d.cur) return no("The email is only asked for when a client has none on file.");
    if (!isEmail(v)) return no("That email doesn't look right.");
    await pick(env, d, { ...d.cur, email: v.toLowerCase() }); done = `Email: ${d.cur.email} (for this notice)`;
  } else if (k === "service") {
    if (!d.cur || !d.cur.email || !["service", "rcic"].includes(d.step)) return no("Pick the client first. To change a client's service, reply add: and their name.");
    await withService(env, d, { service: v.replace(/\s+/g, " ").slice(0, 160) });
  } else if (d.step !== "write") return no("Finish choosing the client, service and RCIC first (tap a button on the notice).");
  else if (k === "subject") {
    const [first, ...rest] = v.split(/\r?\n/);
    d.subject = first.trim().slice(0, 200); d.auto = false; done = "Subject saved";
    if (rest.join("").trim()) { d.body = rest.join("\n").trim(); done = "Subject and message saved"; }
  } else if (k === "link") {
    const [u, label] = v.split("|").map((x) => x.trim());
    if (!isWeb(u)) return no("Start the link with https://, e.g. link: https://www.canada.ca/… | IRCC page");
    if (d.links.length >= 10) return no("10 links at most.");
    d.links = [...d.links.filter((l) => l.url !== u), { url: u, label: (label || u).slice(0, 160) }]; done = "Link added";
  } else if (k === "more") {
    if ((d.body + v).length > 15000) return no("That's too long for Telegram. Write it in admin → Client notices.");
    d.body = [d.body, v].filter(Boolean).join("\n\n"); done = "Added to the message";
  } else { done = d.body ? "Message replaced" : "Message saved"; d.body = v; }
  if (!d.subject && d.body) { d.subject = CATS[7][1]; d.cat = d.cat || CATS[7][0]; }
  if (!await save(env, d)) return no("That didn't save because the notice was changing. Send it again.");
  await show(env, d, io, null, null, done ? "✓ " + done : "");
}
