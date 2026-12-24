// Admin info & docs (functions/api/cdocs, functions/_cdocs.js) on an in-memory database, file store and Google Drive.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/cdocs/[[path]].js";
import { samePerson, homeFor } from "../functions/_cdocs.js";
import { globalSearch } from "../functions/api/admin/[[path]].js";

const KEY = "k".repeat(20), db = new DatabaseSync(":memory:"), r2 = new Map(), drive = new Map(); let n = 0, short = false;
const prepare = (sql) => { let v = []; const st = { bind(...a) { v = a.map((x) => x ?? null); return st; }, async all() { return { results: db.prepare(sql).all(...v) }; }, async first() { return db.prepare(sql).get(...v) || null; },
  async run() { const r = db.prepare(sql).run(...v); return { meta: { changes: Number(r.changes) } }; } }; return st; };
const env = { DB: { prepare, async batch(l) { for (const s of l) await s.run(); } }, ADMIN_KEY: KEY, GDRIVE_CLIENT_ID: "1-a", GDRIVE_CLIENT_SECRET: "s",
  RESUMES: { async put(k, b) { r2.set(k, b); }, async get(k) { return r2.has(k) ? { body: r2.get(k), arrayBuffer: async () => r2.get(k) } : null; }, async delete(k) { r2.delete(k); } } };
const mk = (name, parent, size) => { const id = "drivefile" + String(++n).padStart(6, "0"); drive.set(id, { id, name, parent, size, trashed: false, webViewLink: (size === undefined ? "https://drive.google.com/drive/folders/" : "https://drive.google.com/file/d/") + id }); return drive.get(id); };
const J = (o, s = 200, h) => new Response(JSON.stringify(o), { status: s, headers: h });
let next;
globalThis.fetch = async (u, o = {}) => { u = String(u);
  if (u.includes("oauth2")) return J({ access_token: "t", expires_in: 3600 });
  if (u.includes("/upload/")) { next = JSON.parse(o.body); return J({}, 200, { location: "https://up.example/x" }); }
  if (u.startsWith("https://up.example")) return J({ id: mk(next.name, next.parents[0], short ? 1 : o.body.byteLength).id });
  if (o.method === "POST") { const b = JSON.parse(o.body); return J(mk(b.name, (b.parents || [])[0])); }
  const f = drive.get(u.match(/files\/([^?]+)/)[1]); return f ? J(f) : J({}, 404); };
db.exec(`CREATE TABLE gdrive_auth (k TEXT PRIMARY KEY, refresh TEXT, email TEXT, root_id TEXT, connected TEXT, scopes TEXT); INSERT INTO gdrive_auth (k, refresh, email) VALUES ('main','r','x@example.com');
  CREATE TABLE users (id TEXT, name TEXT, email TEXT, phone TEXT); INSERT INTO users VALUES ('u1','Asha Sample','asha@example.com','+1 604 555 0199'),('u2','Ravi Test','ravi@example.com','');
  CREATE TABLE intakes (id TEXT, user_id TEXT, data TEXT, form_key TEXT, status TEXT, rcic_id TEXT, invite_code TEXT, partner_id TEXT, submitted TEXT, updated TEXT, created TEXT, drive_link TEXT, drive_at TEXT);
  CREATE TABLE crm_contacts (id TEXT, partner_id TEXT, name TEXT, email TEXT, phone TEXT, whatsapp TEXT, service TEXT, status TEXT, referred_by TEXT, rcic_name TEXT, rcic_firm TEXT, created TEXT, updated TEXT);
  INSERT INTO crm_contacts (id,name,phone,created) VALUES ('crm001','Asha Sample','604-555-0199','2026-12-01'),('crm002','Asha Sample','604-555-7777','2026-12-01'),('crm003','Ravi Test','','2026-12-01');`);
const pkg = mk("Asha Sample - Work permit", "root0", undefined);
prepare(`INSERT INTO intakes (id,user_id,data,form_key,status,created,drive_link,drive_at) VALUES ('intake01','u1','{}','wp','submitted','2026-12-02',?1,'2026-12-03'),('intake02','u2','{}','wp','submitted','2026-12-02',NULL,NULL)`).bind(pkg.webViewLink).run();
const api = async (path, body, h = {}) => { const raw = body instanceof Uint8Array; const r = await onRequest({ env, params: { path: path.split("?")[0].split("/") }, request: new Request("https://workerpool.ca/api/cdocs/" + path, { method: body ? "POST" : "GET", headers: { "x-admin-key": KEY, ...h }, body: raw ? body : body ? JSON.stringify(body) : undefined }) });
  return { s: r.status, j: await r.json() }; };
const up = (c, name, kind = "received") => api(`upload?client=${c}&kind=${kind}`, new Uint8Array([1, 2, 3, 4]), { "x-file-name": encodeURIComponent(name) });

test("who is the same person", () => {
  const p = (name, e = [], t = []) => ({ name, emails: e, phones: t });
  assert.ok(samePerson(p("Asha Devi Sample", ["a@x.ca"]), p("asha sample", ["a@x.ca"])));
  assert.ok(!samePerson(p("Asha Sample", ["a@x.ca"]), p("Ravi Sample", ["a@x.ca"])), "a family sharing an email");
  assert.ok(!samePerson(p("Asha Sample", ["a@x.ca"]), p("Asha Sample", ["b@x.ca"])));
  assert.ok(!samePerson(p("Asha"), p("Asha")));
});
test("needs the admin key", async () => { assert.equal((await api("badge", null, { "x-admin-key": "no" })).s, 401); });
test("search offers it once per client", async () => {
  const r = await globalSearch(env, "asha"); assert.ok(r.docs.length >= 1); assert.ok(r.rows.some((x) => x.type + ":" + x.id === r.docs[0].after)); assert.ok(r.rows.every((x) => !("who" in x)));
});
test("an intake form's Drive folder is reused; sent files leave WorkerPool", async () => {
  const c = (await api("open", { ref: "crm_crm001" })).j.client, d = (await up(c.id, "Passport ਪਾਸਪੋਰਟ.pdf")).j.doc;
  assert.equal((await api("open", { ref: "intake_intake01" })).j.client.id, c.id);
  assert.notEqual((await api("open", { ref: "crm_crm002" })).j.client.id, c.id, "same name, other phone");
  assert.equal(r2.size, 1); assert.equal((await api("badge")).j.n, 1);
  const s = (await api("send", { doc: d.id })).j; assert.ok(s.ok, s.error);
  const f = [...drive.values()].find((x) => x.name === "Received - Passport ਪਾਸਪੋਰਟ.pdf"), sub = drive.get(f.parent);
  assert.equal(sub.name, "Admin info & docs"); assert.equal(sub.parent, pkg.id); assert.equal(s.doc.link, f.webViewLink);
  assert.equal(r2.size, 0); assert.equal((await api("badge")).j.n, 0);
  await api("send", { doc: d.id }); assert.equal([...drive.values()].filter((x) => x.name === f.name).length, 1);
});
test("no earlier folder: one is made in WorkerPool Client Files, and intake sends go into it", async () => {
  const c = (await api("open", { ref: "crm_crm003" })).j.client, d = (await api("note", { client: c.id, title: "Call", text: "hello" })).j.doc;
  assert.ok((await api("send", { doc: d.id })).j.ok);
  const home = await homeFor(env, "intake", "intake02"); assert.equal(home.name, "Ravi Test"); assert.equal(drive.get(home.parent).name, "WorkerPool Client Files");
});
test("a file Drive didn't take whole is kept here", async () => {
  const c = (await api("open", { ref: "crm_crm001" })).j.client, d = (await up(c.id, "Draft letter.docx", "draft")).j.doc;
  short = true; assert.equal((await api("send", { doc: d.id })).s, 502); short = false; assert.equal(r2.size, 1);
  assert.ok((await api("send", { doc: d.id })).j.ok, "can be sent again"); assert.equal(r2.size, 0);
});
test("programs aren't accepted", async () => { const c = (await api("open", { ref: "crm_crm001" })).j.client; assert.equal((await up(c.id, "x.exe")).s, 400); assert.equal((await up(c.id, "x.html")).s, 400); });
