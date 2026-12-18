// Homepage main news: saved in Admin → Immigration news → Main news, served by /api/news as `main`.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequestGet as adminGet, onRequestPost as adminPost } from "../functions/api/admin/[[path]].js";
import { onRequestGet as newsGet } from "../functions/api/news.js";
import { mainNewsLive } from "../functions/_news.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  const make = (sql, args) => ({
    async run() { db.prepare(sql).run(...args); return { success: true }; },
    async first() { return db.prepare(sql).get(...args) || null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
  });
  return { db, prepare(sql) { const s = make(sql, []); s.bind = (...a) => make(sql, a); return s; } };
}
const env = () => ({ DB: d1(), ADMIN_KEY: "k" });
const post = (e, route, body) => adminPost({ env: e, params: { path: [route] }, request: new Request("https://workerpool.ca/api/admin/" + route, { method: "POST", headers: { "x-admin-key": "k", "content-type": "application/json" }, body: JSON.stringify(body) }) }).then((r) => r.json());
const get = (e, route) => adminGet({ env: e, params: { path: [route] }, request: new Request("https://workerpool.ca/api/admin/" + route, { headers: { "x-admin-key": "k" } }) }).then((r) => r.json());

test("main news is saved by the admin and served to the homepage and News page", async () => {
  const e = env();
  let feed = await (await newsGet({ env: e })).json();
  assert.equal(feed.main, null); assert.equal(feed.mainSet, false, "before anything is saved the page keeps its built-in notice");
  const saved = await post(e, "news-main-save", { title: "Big update", body: "**Bold** news\n- point one\n- point two", active: true,
    buttons: [{ label: "IRCC notice", link: "https://www.canada.ca/x" }, { label: "", link: "" }] });
  assert.equal(saved.ok, true, saved.error);
  feed = await (await newsGet({ env: e })).json();
  assert.equal(feed.main.title, "Big update"); assert.match(feed.main.body, /\*\*Bold\*\*/); assert.equal(feed.main.buttons.length, 1);
  assert.equal((await get(e, "news-main")).rows[0].title, "Big update");
  await post(e, "news-main-save", { title: "Big update", body: "x", active: false });
  feed = await (await newsGet({ env: e })).json();
  assert.equal(feed.main, null); assert.equal(feed.mainSet, true, "switched off: no banner, and the built-in notice stays away");
});

test("bad input is refused", async () => {
  const e = env();
  assert.equal((await post(e, "news-main-save", { title: "", active: true })).ok, false);
  assert.equal((await post(e, "news-main-save", { title: "t", active: true, buttons: [{ label: "x", link: "javascript:alert(1)" }] })).ok, false);
  assert.equal((await post(e, "news-main-save", { title: "t", active: true, starts: "2026-12-20", ends: "2026-12-10" })).ok, false);
});

test("start and end dates decide when it shows", () => {
  const m = { title: "t", body: "", buttons: [], active: true, starts: "2026-12-16", ends: "2026-12-20", updated: "" };
  assert.equal(mainNewsLive(m, new Date("2026-12-15T20:00:00Z")), null);
  assert.ok(mainNewsLive(m, new Date("2026-12-16T20:00:00Z")));
  assert.equal(mainNewsLive(m, new Date("2026-12-21T20:00:00Z")), null);
});

test("a new headline moves the old main news to the timeline; an edit of the same headline does not", async () => {
  const e = env();
  await post(e, "news-main-save", { title: "First news", body: "one", active: true });
  let r = await post(e, "news-main-save", { title: "First  news", body: "one, fixed typo", active: true });
  assert.equal(r.moved, false);
  r = await post(e, "news-main-save", { title: "Second news", body: "two", active: true });
  assert.equal(r.moved, true);
  await post(e, "news-main-save", { title: "Third news", body: "three", active: true });
  const feed = await (await newsGet({ env: e })).json();
  assert.equal(feed.main.title, "Third news");
  assert.deepEqual(feed.history.map((h) => h.title), ["Second news", "First  news"]);
  assert.equal(feed.history[1].body, "one, fixed typo", "the timeline keeps the last text of each news");
  const admin = (await get(e, "news-main")).rows[0];
  assert.equal(admin.history.length, 2);
  await post(e, "news-main-history-delete", { id: admin.history[0].id });
  assert.deepEqual((await (await newsGet({ env: e })).json()).history.map((h) => h.title), ["First  news"]);
});
