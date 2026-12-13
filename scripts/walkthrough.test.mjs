import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const source = readFileSync(new URL("../assets/walkthrough.js", import.meta.url), "utf8");
function browser({ host = "workerpool.ca", path = "/student-pool/", admin = false, session = new Map(), saved = new Map() } = {}) {
  let now = 1000000, focused = false, modal = false;
  const intervals = new Map(), timeouts = new Map(), events = {}, windowEvents = {}, nodes = {}, appended = [];
  let seq = 0;
  const input = { value: "", focus() { document.activeElement = input; }, matches: () => true };
  const form = { hidden: true, elements: { contact: input, consent: { checked: false }, website: { value: "" } }, querySelector: () => nodes.submit };
  for (const selector of ["#wp-help-panel", "#wp-help-tab", "#wp-help-open", ".wp-help-min", "#wp-help-copy", "#wp-help-status", "submit"]) nodes[selector] = { hidden: false, setAttribute(k,v) { this[k] = v; }, focus() { document.activeElement = this; } };
  nodes["form"] = form;
  const boxEvents = {};
  const box = { id: "", setAttribute() {}, querySelector: s => nodes[s], addEventListener: (key, fn) => { boxEvents[key] = fn; }, contains: el => el === input || Object.values(nodes).includes(el), matches: () => false };
  const outside = { matches: () => focused };
  const document = { body: { appendChild: x => appended.push(x) }, hidden: false, activeElement: outside, head: { appendChild() {} }, createElement: tag => tag === "aside" ? box : {}, addEventListener: (key, fn) => { events[key] = fn; }, querySelector: () => modal };
  const storage = map => ({ getItem: k => map.get(k) || null, setItem: (k,v) => map.set(k,v) });
  if (admin) saved.set("wp_me", "1");
  const window = { addEventListener: (key,fn) => { windowEvents[key] = fn; } };
  vm.runInNewContext(source, { window, document, location: { hostname: host, pathname: path, origin: "https://"+host }, Date: class extends Date { static now() { return now; } }, localStorage: storage(saved), sessionStorage: storage(session), setInterval: fn => { intervals.set(++seq, fn); return seq; }, clearInterval: id => intervals.delete(id), setTimeout: (fn,delay) => { timeouts.set(++seq, { fn, due: now+delay }); return seq; }, clearTimeout: id => timeouts.delete(id), fetch: () => { throw Error("Unexpected submission"); } });
  return { appended, nodes, form, document, boxEvents, session, advance(ms) { now += ms; [...intervals.values()].forEach(fn => fn()); for (const [id,t] of [...timeouts]) if (t.due <= now) { timeouts.delete(id); t.fn(); } }, hidden(value) { document.hidden=value; events.visibilitychange?.(); }, focus(value) { focused=value; }, modal(value) { modal=value; }, leave() { windowEvents.pagehide?.(); }, outside };
}

test("help waits for sixty visible seconds, defers while typing, and never steals focus", () => {
  const b=browser(); b.advance(59000); assert.equal(b.appended.length,0);
  b.hidden(true); b.advance(120000); assert.equal(b.appended.length,0);
  b.hidden(false); b.focus(true); b.advance(1000); assert.equal(b.appended.length,0);
  b.focus(false); b.modal(true); b.advance(1000); assert.equal(b.appended.length,0);
  b.modal(false); b.advance(1000); assert.equal(b.appended.length,1);
  assert.equal(b.document.activeElement,b.outside);
  assert.equal(b.nodes["#wp-help-panel"].hidden,false);
  b.advance(12000); assert.equal(b.nodes["#wp-help-panel"].hidden,true);
  assert.equal(b.nodes["#wp-help-tab"].hidden,false);
  assert.equal(b.document.activeElement,b.outside);
});

test("visitors can reopen the tab and edit contact details without automatic minimisation", () => {
  const b=browser(); b.advance(60000); b.advance(12000);
  b.nodes["#wp-help-tab"].onclick(); assert.equal(b.nodes["#wp-help-panel"].hidden,false);
  b.nodes["#wp-help-open"].onclick(); b.form.elements.contact.value="person@example.test";
  b.advance(60000); assert.equal(b.form.hidden,false); assert.equal(b.nodes["#wp-help-panel"].hidden,false);
  b.nodes[".wp-help-min"].onclick(); assert.equal(b.nodes["#wp-help-panel"].hidden,true);
  b.nodes["#wp-help-tab"].onclick(); assert.equal(b.form.elements.contact.value,"person@example.test");
});

test("visible time carries across pages and subsequent pages show only the minimised tab", () => {
  const session=new Map(); const a=browser({session}); a.advance(30000); a.leave();
  const b=browser({session,path:"/tools/"}); b.advance(29000); assert.equal(b.appended.length,0);
  b.advance(1000); assert.equal(b.appended.length,1);
  const c=browser({session,path:"/tools/noc-scanner/"}); assert.equal(c.appended.length,1); assert.equal(c.nodes["#wp-help-panel"].hidden,true);
});

test("private pages, admin sessions, other domains and recently submitted requests are excluded", () => {
  for (const config of [{ admin:true },{ path:"/admin/" },{ path:"/leads/" },{ path:"/review/" },{ host:"youthjobspool.ca" },{saved:new Map([["wp_walkthrough_sent","999999"]])}]) {
    const b=browser(config); b.advance(61000); assert.equal(b.appended.length,0);
  }
});


test("help is available on public information and business pages as well as tools", () => {
  for (const path of ["/privacy/", "/terms/", "/partners/", "/b2b/", "/esign/", "/student-pool/", "/tools/", "/forum/"]) {
    const b=browser({path}); b.advance(60000); assert.equal(b.appended.length,1,path);
  }
});
