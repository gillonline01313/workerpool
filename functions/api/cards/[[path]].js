// Card requests: the admin sends a client a link (/pc/TOKEN) to enter their credit or debit card for paying a fee
// (e.g. IRCC application fees) on their behalf. The client also gives name, email, phone and billing address.
//
// Security model (zero-knowledge for the card itself):
// - The admin sets a vault passphrase once in admin → Card requests. The admin's browser makes an RSA-OAEP 3072 key
//   pair; the public key is stored here, the private key is stored only encrypted with a key derived from the
//   passphrase (PBKDF2-SHA-256, 600,000 rounds, AES-256-GCM). The server never sees the passphrase or private key.
// - The client's browser encrypts card number, expiry and CVV with a fresh AES-256-GCM key (the request id is bound
//   in as additional data) and wraps that key with the public key. Only ciphertext reaches this server; it keeps the
//   card brand and last 4 digits in the clear so the admin can tell cards apart.
// - The admin unlocks the vault in the browser and copies values straight to the clipboard; they are never shown.
// - Card ciphertext is deleted when the admin marks the payment done, wipes it, or automatically N days after the
//   client submits (default 7). Every copy of a card value is logged with the time.
//
// Client routes take the link's token (?t=). Admin routes are under /api/cards/admin/ and need x-admin-key, or a
// signed-in partner firm (functions/_scope.js): a firm sees only its own requests, has its own card vault (its own
// key pair and passphrase: the admin can't read its clients' cards), and its clients' emails come from the firm.
// Tables card_vault and card_requests are created automatically.
import { scopeOf, own, charge, needCredit, asFirmOr, denySql } from "../../_scope.js";
import { json, readJson, str, isEmail, sendEmail, randomToken } from "../../_lib.js";
import { rcicTables, rcicList, asRcic } from "../../_rcic.js";
// Client emails for a request with an RCIC go out in the RCIC's name (functions/_rcic.js); none: as WorkerPool.
async function sendR(env, rcicId, to, subject, text, replyTo, opts) { const x = await asRcic(env, rcicId, text, opts); return sendEmail(env, to, subject, x.text, replyTo, x.opts); }
import { tgCard } from "../../_telegram.js";
import { noticeFrom } from "../../_ptools.js";

const site = (env) => env.SITE_URL || "https://workerpool.ca";
const linkOf = (env, token) => `${site(env)}/pc/${token}`;
const notifyTo = (env) => env.CARD_EMAIL || env.QUICK_EMAIL || "info@workerpool.ca";
const P = (s, d) => { try { const v = JSON.parse(s || ""); return v && typeof v === "object" ? v : d; } catch { return d; } };
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const BRANDS = new Set(["Visa", "Mastercard", "American Express", "Discover", "Diners Club", "JCB", "UnionPay", "Interac / debit", "Card"]);
const DAY = 86400000;
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const isAdmin = (request, env) => !!env.ADMIN_KEY && same(request.headers.get("x-admin-key") || "", env.ADMIN_KEY);
const noStore = (o, s) => { const r = json(o, s); r.headers.set("cache-control", "no-store"); return r; };

let ready = false;
async function ensure(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS card_vault (id TEXT PRIMARY KEY, pub TEXT, fp TEXT, wrapped TEXT, created TEXT, updated TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS card_requests (id TEXT PRIMARY KEY, token TEXT NOT NULL, name TEXT, email TEXT, phone TEXT,
      purpose TEXT, amount TEXT, message TEXT, note TEXT, state TEXT DEFAULT 'open', created TEXT, expires TEXT, wipe_days INTEGER DEFAULT 7,
      opens INTEGER DEFAULT 0, first_open TEXT, last_open TEXT, submitted TEXT,
      holder TEXT, c_email TEXT, c_phone TEXT, addr TEXT, brand TEXT, last4 TEXT, enc TEXT, key_fp TEXT,
      consent_text TEXT, consent_name TEXT, consent_at TEXT, ip TEXT, ua TEXT,
      paid_at TEXT, wiped_at TEXT, wipe_reason TEXT, admin_seen TEXT, log TEXT)`),
    env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS card_requests_token ON card_requests (token)`),
  ]);
  try { await env.DB.prepare(`ALTER TABLE card_requests ADD COLUMN partner_id TEXT`).run(); } catch (e) {}
  try { await env.DB.prepare(`ALTER TABLE card_requests ADD COLUMN rcic_id TEXT`).run(); } catch (e) {}
  ready = true;
}
// The admin's vault is "main"; each partner firm has its own ("p:<firm id>").
const vid = (pid) => (pid ? "p:" + pid : "main");
const vaultOf = (env, pid) => env.DB.prepare(`SELECT * FROM card_vault WHERE id = ?1`).bind(vid(pid)).first();
const live = (r) => (r.state === "open" && r.expires && Date.parse(r.expires) < Date.now() ? "expired" : r.state);
const wipeDue = (r) => (r.submitted && r.enc ? new Date(Date.parse(r.submitted) + (r.wipe_days || 7) * DAY).toISOString() : null);
const addLog = (r, a) => { const l = P(r.log, []); l.push({ t: new Date().toISOString(), a: String(a).slice(0, 160) }); return JSON.stringify(l.slice(-200)); };

// Delete card ciphertext that has passed its auto-delete date. Run before every admin read, so no clean-up job is needed.
async function autoWipe(env) {
  const rows = (await env.DB.prepare(`SELECT id, submitted, wipe_days, log FROM card_requests WHERE enc IS NOT NULL AND submitted IS NOT NULL`).all()).results;
  const now = Date.now();
  for (const r of rows) {
    if (Date.parse(r.submitted) + (r.wipe_days || 7) * DAY > now) continue;
    await env.DB.prepare(`UPDATE card_requests SET enc = NULL, wiped_at = ?1, wipe_reason = 'auto', log = ?2 WHERE id = ?3`)
      .bind(new Date().toISOString(), addLog(r, "Card details deleted automatically"), r.id).run();
  }
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  if (!env.DB) return json({ ok: false, error: "Database not connected." }, 503);
  await ensure(env);
  const route = (params.path || []).join("/"), m = request.method;
  try {
    if (route.startsWith("admin/")) {
      const sc = await scopeOf(request, env);
      if (!sc) return json({ ok: false, error: isAdmin(request, env) ? "Wrong admin key." : "Sign in again: your session ended." }, 401);
      return await admin(ctx, route.slice(6), m, sc);
    }
    return await client(ctx, route, m);
  } catch (e) {
    console.error("cards", route, e && e.message);   // never log request bodies
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}

/* ======================= client (no sign-in: the link's token is the key) ======================= */
async function byToken(env, t) {
  t = String(t || "").trim();
  if (t.length < 16 || t.length > 60 || !/^[A-Za-z0-9_-]+$/.test(t)) return null;
  return env.DB.prepare(`SELECT * FROM card_requests WHERE token = ?1`).bind(t).first();
}
const closedMsg = { closed: "This link was turned off. Contact us if you still need to send your card details.", expired: "This link has expired. Ask us for a new one." };

async function client({ request, env, waitUntil }, route, m) {
  const url = new URL(request.url);
  const r = await byToken(env, url.searchParams.get("t") || request.headers.get("x-card-token"));
  if (!r) return noStore({ ok: false, error: "This link isn't valid. Check you copied all of it, or ask us for a new one." }, 404);
  const state = live(r);
  if (state === "closed" || state === "expired") return noStore({ ok: false, error: closedMsg[state] }, 410);

  if (route === "form" && m === "GET") {
    const v = await vaultOf(env, r.partner_id);
    const firm = r.partner_id ? await env.DB.prepare(`SELECT firm FROM partners WHERE id = ?1`).bind(r.partner_id).first() : null;
    if (!v) return noStore({ ok: false, error: "This link isn't ready yet. Contact us." }, 503);
    const now = new Date().toISOString();
    await env.DB.prepare(`UPDATE card_requests SET opens = opens + 1, last_open = ?1, first_open = COALESCE(first_open, ?1) WHERE id = ?2`).bind(now, r.id).run();
    if (!r.first_open) { const p = tgCard(env, r, "opened"); if (waitUntil) waitUntil(p); else await p; }
    return noStore({ ok: true, rid: r.id, name: first(r.name), full_name: r.name || "", email: r.email || "", phone: r.phone || "",
      purpose: r.purpose || "", amount: r.amount || "", message: r.message || "", state, expires: r.expires, submitted: r.submitted,
      pub: v.pub, fp: v.fp, business: (firm && firm.firm) || env.CARD_BUSINESS || "WorkerPool" });
  }
  if (route === "submit" && m === "POST") {
    if (state !== "open") return noStore({ ok: false, error: "We already have your details for this link. Contact us if something changed." }, 409);
    const v = await vaultOf(env, r.partner_id);
    const b = await readJson(request, 40000);
    if (!b || !v) return noStore({ ok: false, error: "Invalid request." }, 400);
    if (b.fp !== v.fp) return noStore({ ok: false, error: "This page is out of date. Refresh it and enter the card again." }, 409);
    const e = b.enc || {};
    if (![e.ek, e.iv, e.ct].every((x) => typeof x === "string" && B64.test(x) && x.length < 4000)) return noStore({ ok: false, error: "The card details couldn't be encrypted. Refresh and try again." }, 400);
    const holder = str(b.holder, 120), email = str(b.email, 160).toLowerCase(), phone = str(b.phone, 40);
    const a = b.addr || {}, addr = { line1: str(a.line1, 160), line2: str(a.line2, 120), city: str(a.city, 80), prov: str(a.prov, 80), postal: str(a.postal, 20), country: str(a.country, 60) };
    const last4 = String(b.last4 || ""), brand = BRANDS.has(b.brand) ? b.brand : "Card", sign = str(b.sign, 120), consent = str(b.consent, 1500);
    if (!holder) return noStore({ ok: false, error: "Enter the name on the card." }, 400);
    if (!isEmail(email)) return noStore({ ok: false, error: "Enter a valid email." }, 400);
    if (phone.replace(/\D/g, "").length < 7) return noStore({ ok: false, error: "Enter a valid phone number." }, 400);
    if (!addr.line1 || !addr.city || !addr.postal || !addr.country) return noStore({ ok: false, error: "Enter the full billing address." }, 400);
    if (!/^\d{4}$/.test(last4)) return noStore({ ok: false, error: "Check the card number." }, 400);
    if (b.agree !== true || !sign || !consent) return noStore({ ok: false, error: "Tick the authorization and type your full name." }, 400);
    const now = new Date().toISOString(), ip = request.headers.get("cf-connecting-ip") || "", ua = str(request.headers.get("user-agent") || "", 300);
    const res = await env.DB.prepare(`UPDATE card_requests SET state = 'submitted', submitted = ?1, holder = ?2, c_email = ?3, c_phone = ?4, addr = ?5, brand = ?6,
      last4 = ?7, enc = ?8, key_fp = ?9, consent_text = ?10, consent_name = ?11, consent_at = ?1, ip = ?12, ua = ?13, wiped_at = NULL, wipe_reason = NULL,
      paid_at = NULL, admin_seen = NULL, log = ?14 WHERE id = ?15 AND state = 'open'`)
      .bind(now, holder, email, phone, JSON.stringify(addr), brand, last4, JSON.stringify({ ek: e.ek, iv: e.iv, ct: e.ct }), v.fp, consent, sign, ip, ua,
        addLog(r, `Client submitted card details (${brand} ending ${last4})`), r.id).run();
    if (!res.meta || !res.meta.changes) return noStore({ ok: false, error: "We already have your details for this link." }, 409);
    const after = async () => {
      const nf = await noticeFrom(env, { partnerId: r.partner_id, rcicId: r.rcic_id });   // from the file's firm or RCIC
      if (r.partner_id) {   // a partner firm's client: only the firm is told
        const f = await env.DB.prepare(`SELECT * FROM partners WHERE id = ?1`).bind(r.partner_id).first();
        if (f) await sendEmail(env, f.notify_email || f.email, `Card details received: ${r.name || holder}`,
          `${holder} sent card details for ${r.purpose || "a payment"}${r.amount ? ` (${r.amount})` : ""}.\n\nOpen your partner portal → Card requests to copy them (your card vault passphrase is needed):\n${site(env)}/partners/\n\nThe card details are encrypted and are not in this email.`, email, nf.opts);
        return;
      }
      await tgCard(env, { ...r, holder }, "submitted");
      await sendEmail(env, notifyTo(env), `Card details received: ${r.name || holder}`,
        `${holder} sent card details for ${r.purpose || "a payment"}${r.amount ? ` (${r.amount})` : ""}.\n\nOpen admin → Card requests to copy them (vault passphrase needed):\n${site(env)}/admin/#cards=${r.id}\n\nThe card details are encrypted and are not included in this email.${nf.line}`, email, nf.opts);
    };
    if (waitUntil) waitUntil(after().catch(() => {})); else await after().catch(() => {});
    return noStore({ ok: true });
  }
  return noStore({ ok: false, error: "Not found." }, 404);
}

/* ======================= admin ======================= */
const ROW = `id, name, email, phone, purpose, amount, state, created, expires, opens, first_open, submitted, holder, brand, last4, paid_at, wiped_at, admin_seen,
  (enc IS NOT NULL) AS has_card, wipe_days`;
const summary = (r) => ({ ...r, state: live(r), has_card: !!r.has_card, wipe_at: r.has_card ? new Date(Date.parse(r.submitted) + (r.wipe_days || 7) * DAY).toISOString() : null });

async function admin({ request, env }, route, m, sc) {
  const url = new URL(request.url), PID = sc.admin ? null : sc.pid, V = vid(PID);
  if (route === "vault" && m === "GET") {
    const v = await vaultOf(env, PID);
    return noStore({ ok: true, vault: v ? { pub: v.pub, fp: v.fp, wrapped: P(v.wrapped, null), created: v.created, updated: v.updated } : null });
  }
  if (route === "vault" && (m === "POST" || m === "PUT")) {
    const b = await readJson(request, 20000), w = b && b.wrapped;
    if (!w || ![w.salt, w.iv, w.ct].every((x) => typeof x === "string" && B64.test(x)) || !(w.iter >= 100000)) return json({ ok: false, error: "Invalid vault data." }, 400);
    const v = await vaultOf(env, PID), now = new Date().toISOString();
    if (m === "PUT") {   // new passphrase, same key pair
      if (!v || b.fp !== v.fp) return json({ ok: false, error: "The vault changed. Reload the tab." }, 409);
      await env.DB.prepare(`UPDATE card_vault SET wrapped = ?1, updated = ?2 WHERE id = ?3`).bind(JSON.stringify(w), now, V).run();
      return json({ ok: true });
    }
    if (typeof b.pub !== "string" || !B64.test(b.pub) || b.pub.length > 1200 || !/^[0-9a-f]{16,64}$/.test(b.fp || "")) return json({ ok: false, error: "Invalid vault data." }, 400);
    if (v && b.reset !== "RESET") return json({ ok: false, error: "A vault already exists." }, 409);
    await env.DB.prepare(`INSERT INTO card_vault (id, pub, fp, wrapped, created, updated) VALUES (?5, ?1, ?2, ?3, ?4, ?4)
      ON CONFLICT(id) DO UPDATE SET pub = excluded.pub, fp = excluded.fp, wrapped = excluded.wrapped, created = excluded.created, updated = excluded.updated`)
      .bind(b.pub, b.fp, JSON.stringify(w), now, V).run();
    if (v) {   // old key is gone: cards sealed with it can never be read, so delete them (this vault's only)
      await env.DB.prepare(`UPDATE card_requests SET enc = NULL, wiped_at = ?1, wipe_reason = 'vault reset' WHERE enc IS NOT NULL AND ${PID ? "partner_id = ?2" : "partner_id IS NULL"}`).bind(now, ...(PID ? [PID] : [])).run();
    }
    return json({ ok: true });
  }

  await autoWipe(env);
  if (route === "count" && m === "GET") {
    const c = await env.DB.prepare(`SELECT COUNT(*) AS n FROM card_requests WHERE state = 'submitted' AND admin_seen IS NULL${PID ? " AND partner_id = ?1" : denySql(sc)}`).bind(...(PID ? [PID] : [])).first();
    return noStore({ ok: true, unseen: (c && c.n) || 0 });
  }
  if (route === "list" && m === "GET") {
    const rows = (await env.DB.prepare(`SELECT ${ROW}, partner_id FROM card_requests${PID ? " WHERE partner_id = ?1" : " WHERE 1=1" + denySql(sc)} ORDER BY COALESCE(submitted, created) DESC LIMIT 500`).bind(...(PID ? [PID] : [])).all()).results;
    return noStore({ ok: true, rows: rows.map(summary) });
  }
  if (route === "get" && m === "GET") {
    const r = await env.DB.prepare(`SELECT * FROM card_requests WHERE id = ?1`).bind(url.searchParams.get("id") || "").first();
    if (!own(sc, r)) return json({ ok: false, error: "Not found." }, 404);
    if (r.state === "submitted" && !r.admin_seen) await env.DB.prepare(`UPDATE card_requests SET admin_seen = ?1 WHERE id = ?2`).bind(new Date().toISOString(), r.id).run();
    const { token, enc, ...rest } = r;
    return noStore({ ok: true, row: { ...rest, state: live(r), link: linkOf(env, token), addr: P(r.addr, {}), log: P(r.log, []), enc: enc ? P(enc, null) : null,
      has_card: !!enc, wipe_at: wipeDue(r) } });
  }
  if (route === "create" && m === "POST") {
    if (!(await vaultOf(env, PID))) return json({ ok: false, error: "Set up the card vault first." }, 409);
    const b = await readJson(request, 20000) || {};
    const name = str(b.name, 120), email = str(b.email, 160).toLowerCase(), phone = str(b.phone, 40);
    if (!name) return json({ ok: false, error: "Type the client's name." }, 400);
    if (email && !isEmail(email)) return json({ ok: false, error: "Check the email." }, 400);
    const days = Math.min(30, Math.max(1, parseInt(b.days) || 3)), wipe = Math.min(30, Math.max(1, parseInt(b.wipe) || 7));
    const id = crypto.randomUUID(), token = randomToken(), now = new Date();
    if (!(await charge(env, sc, "cc", `Card request: ${name}`, id))) return needCredit(json, "Card details capture");
    await env.DB.prepare(`INSERT INTO card_requests (id, token, name, email, phone, purpose, amount, message, note, state, created, expires, wipe_days, log)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'open', ?10, ?11, ?12, ?13)`)
      .bind(id, token, name, email, phone, str(b.purpose, 200) || "Application fees", str(b.amount, 40), str(b.message, 1000), str(b.note, 1000),
        now.toISOString(), new Date(now.getTime() + days * DAY).toISOString(), wipe, JSON.stringify([{ t: now.toISOString(), a: "Link created" }])).run();
    if (PID) await env.DB.prepare(`UPDATE card_requests SET partner_id = ?1 WHERE id = ?2`).bind(PID, id).run();
    else if (b.rcic) { await rcicTables(env); await env.DB.prepare(`UPDATE card_requests SET rcic_id = ?1 WHERE id = ?2`).bind(str(b.rcic, 40), id).run(); }   // optional: email in the RCIC's name
    let emailed = false;
    if (b.send && email) emailed = await emailLink(env, { name, email, purpose: str(b.purpose, 200), amount: str(b.amount, 40), message: str(b.message, 1000), rcic_id: PID ? null : str(b.rcic, 40) || null, partner_id: PID, id }, token, days);
    return json({ ok: true, id, link: linkOf(env, token), emailed });
  }

  const b = m === "GET" ? {} : await readJson(request, 20000) || {};
  const r = await env.DB.prepare(`SELECT * FROM card_requests WHERE id = ?1`).bind(b.id || url.searchParams.get("id") || "").first();
  if (!own(sc, r)) return json({ ok: false, error: "Not found." }, 404);
  const now = new Date().toISOString();
  const set = (sql, ...v) => env.DB.prepare(`UPDATE card_requests SET ${sql} WHERE id = ?${v.length + 1}`).bind(...v, r.id).run();

  if (route === "log" && m === "POST") {   // a card value was copied
    const what = { number: "card number", expiry: "expiry (MM/YY)", month: "expiry month", year: "expiry year", year4: "expiry year (YYYY)", cvv: "CVV" }[b.what];
    if (!what) return json({ ok: false, error: "Invalid." }, 400);
    await set(`log = ?1`, addLog(r, `Copied ${what}`));
    return json({ ok: true });
  }
  if (route === "email" && m === "POST") {
    if (live(r) !== "open") return json({ ok: false, error: "This link isn't open." }, 409);
    const to = str(b.email, 160).toLowerCase() || r.email;
    if (!isEmail(to)) return json({ ok: false, error: "Add the client's email." }, 400);
    const ok = await emailLink(env, { ...r, email: to }, r.token, Math.max(1, Math.round((Date.parse(r.expires) - Date.now()) / DAY)));
    if (ok) await set(`email = ?1, log = ?2`, to, addLog(r, `Link emailed to ${to}`));
    return json(ok ? { ok: true } : { ok: false, error: "The email couldn't be sent." }, ok ? 200 : 502);
  }
  if (route === "paid" && m === "POST") {
    await set(`paid_at = ?1, enc = NULL, wiped_at = COALESCE(wiped_at, ?1), wipe_reason = COALESCE(wipe_reason, 'payment done'), log = ?2`, now, addLog(r, "Marked payment done; card details deleted"));
    return json({ ok: true });
  }
  if (route === "wipe" && m === "POST") {
    await set(`enc = NULL, wiped_at = ?1, wipe_reason = 'wiped by admin', log = ?2`, now, addLog(r, "Card details deleted by admin"));
    return json({ ok: true });
  }
  if (route === "again" && m === "POST") {   // card declined or wrong: same link, client enters a card again
    const days = Math.min(30, Math.max(1, parseInt(b.days) || 3));
    await set(`state = 'open', enc = NULL, submitted = NULL, paid_at = NULL, wiped_at = NULL, wipe_reason = NULL, admin_seen = NULL, expires = ?1, log = ?2`,
      new Date(Date.now() + days * DAY).toISOString(), addLog(r, `Asked the client to enter a card again (link open ${days} day${days > 1 ? "s" : ""})`));
    return json({ ok: true, link: linkOf(env, r.token) });
  }
  if (route === "extend" && m === "POST") {
    const days = Math.min(30, Math.max(1, parseInt(b.days) || 3));
    if (r.state === "submitted") return json({ ok: false, error: "Already submitted." }, 409);
    await set(`state = 'open', expires = ?1, log = ?2`, new Date(Date.now() + days * DAY).toISOString(), addLog(r, `Link extended ${days} day${days > 1 ? "s" : ""}`));
    return json({ ok: true });
  }
  if (route === "close" && m === "POST") {
    await set(`state = 'closed', log = ?1`, addLog(r, "Link turned off"));
    return json({ ok: true });
  }
  if (route === "note" && m === "POST") {
    await set(`note = ?1`, str(b.note, 1000));
    return json({ ok: true });
  }
  if (route === "delete" && m === "POST") {
    await env.DB.prepare(`DELETE FROM card_requests WHERE id = ?1`).bind(r.id).run();
    return json({ ok: true });
  }
  return json({ ok: false, error: "Not found." }, 404);
}

async function emailLink(env, r, token, days) {
  const amt = r.amount ? ` (${r.amount})` : "";
  const text = `Hi ${first(r.name)},\n\nPlease use this secure link to send the card details for ${r.purpose || "your application fees"}${amt}:\n${linkOf(env, token)}\n\n` +
    `${r.message ? r.message + "\n\n" : ""}Your card number, expiry date and CVV are encrypted on your own device before they are sent, and are deleted once the payment is made. ` +
    `Please don't send card details by email, text or WhatsApp.\n\nThe link works for ${days} day${days > 1 ? "s" : ""}.\n\nWorkerPool`;
  return asFirmOr(env, r.partner_id, { to: r.email, name: r.name, subject: "Secure link to send your card details", text, ref_type: "card", ref_id: r.id },
    () => sendR(env, r.rcic_id, r.email, "Secure link to send your card details", text));
}
