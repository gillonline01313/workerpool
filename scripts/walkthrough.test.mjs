import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../assets/wpa.js", import.meta.url), "utf8");
function browser({ host = "workerpool.ca", path = "/student-pool/", admin = false } = {}) {
  let now = 1000000, focused = false, modal = false;
  const loaded = [], intervals = [], events = {};
  const document = { hidden: false, referrer: "", activeElement: { matches: () => focused }, head: { appendChild: x => loaded.push(x) }, createElement: () => ({ dataset: {} }), addEventListener: (key, fn) => { events[key] = fn; }, querySelector: () => modal, querySelectorAll: () => [] };
  const window = { addEventListener() {} };
  vm.runInNewContext(source, { window, document, location: { hostname: host, pathname: path, search: "" }, navigator: { language: "en", maxTouchPoints: 0 }, innerWidth: 390, Date: class extends Date { static now() { return now; } }, Intl, URL, URLSearchParams, localStorage: { getItem: key => key === "wp_me" && admin ? "1" : null, setItem() {} }, sessionStorage: { getItem: () => null }, setInterval: fn => intervals.push(fn), clearInterval() {}, setTimeout() {}, clearTimeout() {}, fetch: () => Promise.resolve(), history: {} });
  return { loaded, advance(ms) { now += ms; intervals.forEach(fn => fn()); }, hidden(value) { document.hidden = value; events.visibilitychange(); }, focus(value) { focused = value; }, modal(value) { modal = value; } };
}

test("walkthrough waits for sixty visible seconds and defers while typing or another dialog is open", () => {
  const b = browser();
  b.advance(59000); assert.equal(b.loaded.length, 0);
  b.hidden(true); b.advance(120000); assert.equal(b.loaded.length, 0);
  b.hidden(false); b.focus(true); b.advance(1000); assert.equal(b.loaded.length, 0);
  b.focus(false); b.modal(true); b.advance(1000); assert.equal(b.loaded.length, 0);
  b.modal(false); b.advance(1000); assert.equal(b.loaded.length, 1);
  assert.match(b.loaded[0].src, /walkthrough/);
  assert.ok(b.loaded[0].dataset.visit);
  b.advance(60000); assert.equal(b.loaded.length, 1);
});

test("walkthrough excludes admin sessions, private desks, privacy pages and other domains", () => {
  for (const config of [{ admin: true }, { path: "/admin/" }, { path: "/leads/" }, { path: "/privacy/" }, { host: "youthjobspool.ca" }]) {
    const b = browser(config); b.advance(61000); assert.equal(b.loaded.length, 0);
  }
});
