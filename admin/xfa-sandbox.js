/* Admin → XFA editor → sandbox. Runs an XFA form's OWN JavaScript (e.g. IRCC's "Validate" button: validateForm,
   val, util, color, BC …) in a sealed box, the way Foxit and other non-Adobe readers do, without giving that code
   any access to WorkerPool.

   Isolation, outermost first:
   1. A sandboxed <iframe sandbox="allow-scripts"> with an opaque origin: no access to the admin page, its DOM,
      cookies, sessionStorage (the admin key), localStorage or IndexedDB.
   2. Its Content-Security-Policy is default-src 'none': no network of any kind (fetch, XHR, WebSocket, images,
      forms, navigation). The worker inherits the same policy.
   3. The form code runs in a Web Worker inside that iframe, so it has no DOM at all, and the console can stop it:
      if it doesn't finish within the time limit the whole iframe is destroyed.
   4. Before any form code runs, the worker deletes its own network / storage / messaging APIs (fetch, XHR,
      WebSocket, importScripts, indexedDB, caches, postMessage …) so the form code can't even reach them.
   5. The page only accepts one reply, shaped as data (strings / numbers), and never executes anything from it.

   The form sees an emulation of Adobe's XFA scripting model (xfa.resolveNode, rawValue, isNull, mandatory,
   presence, access, caption, nodes, somExpression, dataNode, host.messageBox …) over a copy of the form tree and
   its answers. It identifies itself honestly: xfa.host.name is "WorkerPool", not "Acrobat". */
(function () {
"use strict";

/* ===================== The runtime (stringified into the sandboxed worker) ===================== */
function XFA_RUNTIME() {
  "use strict";
  const post = self.postMessage.bind(self);
  // ---- lock the worker down before any form code exists ----
  const KILL = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "Worker", "SharedWorker",
    "WebTransport", "BroadcastChannel", "Request", "Response", "Headers", "navigator", "location", "postMessage", "close", "FileReaderSync",
    "createImageBitmap", "OffscreenCanvas", "Notification", "crypto", "performance", "setTimeout", "setInterval", "queueMicrotask", "requestAnimationFrame", "WebAssembly"];
  const protos = [];
  for (let p = self; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) protos.push(p);
  for (const k of KILL) for (const p of protos) { try { delete p[k]; } catch (e) {} try { if (k in p) Object.defineProperty(p, k, { value: undefined, configurable: false, writable: false }); } catch (e) {} }

  const JS_GLOBALS = new Set(["Math", "Date", "Array", "String", "Number", "Boolean", "Object", "RegExp", "JSON", "Error", "TypeError", "RangeError", "SyntaxError",
    "ReferenceError", "EvalError", "URIError", "parseInt", "parseFloat", "isNaN", "isFinite", "undefined", "NaN", "Infinity", "escape", "unescape",
    "encodeURI", "encodeURIComponent", "decodeURI", "decodeURIComponent", "Function", "Symbol", "Map", "Set", "WeakMap", "Promise", "eval", "arguments", "globalThis", "Reflect", "Proxy", "BigInt"]);

  self.onmessage = (e) => {
    let out;
    try { out = { ok: true, r: run(e.data) }; } catch (err) { out = { ok: false, error: String((err && err.message) || err) }; }
    try { post(JSON.parse(JSON.stringify(out))); } catch (er) { post({ ok: false, error: "the result couldn't be sent back" }); }
  };

  function run(P) {
    const msgs = [], logs = [], errors = [], focus = [], changes = new Map(), presence = new Map(), writes = new Map();
    let steps = 0; const STEP_LIMIT = 2e6;
    // ---------- build the node tree ----------
    const all = [];
    function mk(j, parent) {
      const n = { j, c: j.c, name: j.n || "", parent, kids: [], pres: j.p || "visible", acc: j.a || "open", mand: j.m || "disabled",
        v: j.v === undefined ? null : j.v, ui: j.ui || "", on: j.on, off: j.off, fid: j.fid, member: !!j.member, num: !!j.num, items: j.items || null,
        cap: j.cap ? j.cap.t : "", capEx: j.cap ? !!j.cap.ex : false, msg: j.msg || {}, dv: j.dv || "", ev: j.ev || {}, vars: null, bag: Object.create(null), px: null };
      all.push(n);
      if (j.vars) n.vars = { scripts: new Map(j.vars.scripts), texts: new Map(j.vars.texts.map(([k, v]) => [k, { c: "text", name: k, v, parent: n, kids: [], bag: Object.create(null), isVar: true }])), manifests: new Map(j.vars.manifests), objs: new Map() };
      for (const k of j.k || []) n.kids.push(mk(k, n));
      return n;
    }
    const root = mk(P.tree, null);
    // ---------- helpers ----------
    const tick = () => { if (++steps > STEP_LIMIT) throw new Error("the form's script ran too long"); };
    const sameName = (n) => (n.parent ? n.parent.kids.filter((k) => k.name === n.name) : [n]);
    const indexOf = (n) => sameName(n).indexOf(n);
    const som = (n) => { const parts = []; for (let x = n; x; x = x.parent) parts.unshift(`${x.name || "#" + x.c}[${Math.max(0, indexOf(x))}]`); return "xfa[0].form[0]." + parts.join("."); };
    const rawOf = (n) => {
      if (n.isVar) return n.v;
      if (n.member) { const g = n.parent; return g.v != null && g.v === n.on ? n.on : (n.off != null ? n.off : null); }
      if (n.c === "draw") return n.dv;
      if (n.c !== "field" && n.c !== "exclGroup") return null;
      const v = n.v; if (v == null || v === "") return null;
      if (n.num && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(String(v).trim())) return Number(v);
      return v;
    };
    const str = (v) => (v == null ? null : typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(v)) : typeof v === "boolean" ? String(v) : String(v));
    function setRaw(n, val) {
      tick();
      let v = val; if (v && typeof v === "object" && v.__node) v = rawOf(v.__node);
      v = v === undefined ? null : str(v);
      if (n.isVar) { n.v = v == null ? "" : v; return; } // script variables keep "" (IRCC compares them with == "")
      if (v === "") v = null;
      if (n.member) { const g = n.parent; if (v != null && v === n.on) setRaw(g, n.on); else if (g.v === n.on) setRaw(g, null); return; }
      if (n.c === "draw") { n.dv = v || ""; return; }
      if (n.fid != null) writes.set("f" + n.fid, v);
      if (n.v === v) return;
      n.v = v;
      if (n.fid != null) changes.set("f" + n.fid, v); else changes.set(som(n), v);
    }
    const kidNamed = (n, name, idx) => { const hits = n.kids.filter((k) => k.name === name || (name[0] === "#" && "#" + k.c === name)); return idx === "*" ? hits : hits[idx || 0] || null; };
    function scope(from, name, idx) {
      for (let c = from; c; c = c.parent) { const h = kidNamed(c, name, idx); if (h && (!Array.isArray(h) || h.length)) return h; if (c.name === name) return idx === "*" ? [c] : c; }
      return null;
    }
    // ---------- xfa.datasets: IRCC's lists of values (LOVFile), a plain copy; never the answers ----------
    const DS = P.datasets || { n: "datasets", k: [] };
    (function up(d, par) { d.parent = par; for (const k of d.k || []) up(k, d); })(DS, null);
    function dnode(d) {
      if (!d) return null;
      if (d.px) return d.px;
      const t = {};
      d.px = new Proxy(t, {
        get(_, k) {
          tick();
          if (typeof k === "symbol") return k === Symbol.toPrimitive ? () => d.v ?? "" : undefined;
          switch (k) {
            case "name": return d.n;
            case "value": return d.v ?? (d.k && d.k.length ? "" : "");
            case "rawValue": return d.v ?? null;
            case "isNull": return d.v == null || d.v === "";
            case "className": return d.k && d.k.length ? "dataGroup" : "dataValue";
            case "nodes": return list((d.k || []).map(dnode));
            case "parent": return dnode(d.parent);
            case "length": return (d.k || []).length;
            case "resolveNode": return (q) => resolveData(String(q), d, false);
            case "resolveNodes": return (q) => list(resolveData(String(q), d, true));
            case "loadXML": case "saveXML": case "createNode": case "remove": case "append": return () => (k === "saveXML" ? "" : ANY());
            case "toString": case "valueOf": return () => d.v ?? "";
          }
          if (d.a && Object.prototype.hasOwnProperty.call(d.a, k)) return { value: d.a[k], name: k, isNull: d.a[k] === "" };
          const c = (d.k || []).find((x) => x.n === k); if (c) return dnode(c);
          return undefined;
        },
        set(_, k, v) { if (k === "value" || k === "rawValue") d.v = v == null ? null : String(v); return true; },
      });
      return d.px;
    }
    function resolveData(q, base, many) {
      const steps = q.split(".").filter(Boolean).map((x) => { const m = x.match(/^([^\[\]]+)(?:\[(\*|\d+)\])?$/); return m ? { name: m[1], idx: m[2] === "*" ? "*" : m[2] != null ? +m[2] : 0 } : null; });
      if (steps.some((x) => !x)) return many ? [] : null;
      let cur = [base];
      for (const st of steps) {
        const next = [];
        for (const c of cur) { const hits = (c.k || []).filter((x) => x.n === st.name); if (st.idx === "*") next.push(...hits); else if (hits[st.idx]) next.push(hits[st.idx]); }
        cur = next; if (!cur.length) break;
      }
      return many ? cur.map(dnode) : cur.length ? dnode(cur[0]) : null;
    }
    // SOM: "xfa[0].form[0].form1[0].Page1[0].X", "Page1.PersonalDetails.Sex", "Choice[1]", "...dataNode"
    function resolve(s, from, many) {
      tick();
      let r = String(s == null ? "" : s).trim(); if (!r) return many ? [] : null;
      r = r.replace(/^xfa\[0\]\./, "xfa.");
      if (/^(xfa\.datasets|\$datasets)\b/.test(r)) { const rest = r.replace(/^(xfa\.datasets|\$datasets)\.?/, ""); return rest ? resolveData(rest, DS, many) : many ? [dnode(DS)] : dnode(DS); }
      if (/^(xfa\.(data|template|config|layout|host)|\$data|\$record|\$template|\$config|\$layout|!)/.test(r)) return many ? [] : ANY();
      r = r.replace(/^xfa\.form(\[0\])?\./, "").replace(/^\$form\./, "").replace(/^\$\./, "");
      let dataNode = false; if (/\.dataNode$/.test(r)) { dataNode = true; r = r.replace(/\.dataNode$/, ""); }
      const steps = r.split(".").map((x) => { const m = x.match(/^([^\[\]]+)(?:\[(\*|\d+)\])?$/); return m ? { name: m[1], idx: m[2] === "*" ? "*" : m[2] != null ? +m[2] : undefined } : null; });
      if (steps.some((x) => !x)) return many ? [] : null;
      // paths into a node's own properties ("ui.#textEdit", "border.edge", "#text"): appearance objects, not form nodes
      if (from && (PROPS.has(steps[0].name) || steps[0].name[0] === "#") && !kidNamed(from, steps[0].name)) return many ? [] : ANY();
      let cur = [];
      const f = steps[0], base = from || root;
      if (f.name === "this" && from) cur = [from];
      else if (f.name === root.name && (!from || !scope(from, f.name, f.idx))) cur = [root];
      else cur = [].concat(scope(base, f.name, f.idx === "*" ? "*" : f.idx) || []);
      for (const st of steps.slice(1)) {
        const next = [];
        for (const c of cur) { if (st.name === "parent") { if (c.parent) next.push(c.parent); continue; } const h = kidNamed(c, st.name, st.idx === "*" ? "*" : st.idx); if (Array.isArray(h)) next.push(...h); else if (h) next.push(h); }
        cur = next; if (!cur.length) break;
      }
      const wrapOut = (n) => (dataNode ? dataProxy(n) : wrap(n));
      return many ? cur.map(wrapOut) : cur.length ? wrapOut(cur[0]) : null;
    }
    function list(arr) {
      const o = { length: arr.length, item: (i) => arr[i] || null, namedItem: (nm) => arr.find((x) => x && x.name === nm) || null, remove: () => {}, append: () => {}, insert: () => {} };
      return o;
    }
    function ANY() { // tolerant stand-in for layout / appearance objects (border, fill, font …)
      const bag = Object.create(null);
      const fn = function () { return ANY(); };
      return new Proxy(fn, {
        get(t, k) { if (k === Symbol.toPrimitive) return () => ""; if (k === "toString" || k === "valueOf") return () => ""; if (k === "length") return 0; if (k === "nodes") return list([]); if (k === "item") return () => null; if (typeof k === "symbol") return undefined; if (k in bag) return bag[k]; return (bag[k] = ANY()); },
        set(t, k, v) { bag[k] = v; return true; }, apply() { return ANY(); }, has() { return true; },
      });
    }
    function captionObj(n) {
      const textNode = { get value() { return n.cap; }, set value(v) { n.cap = String(v); } };
      const val = { resolveNode: (s) => (String(s).includes("exData") ? (n.capEx ? textNode : { value: "" }) : (n.capEx ? { value: "false" } : textNode)), get text() { return textNode; }, get exData() { return textNode; }, get oneOfChild() { return textNode; } };
      return new Proxy({ value: val }, { get(t, k) { if (k === "value") return val; if (typeof k === "symbol") return undefined; return ANY(); }, set() { return true; } });
    }
    function dataProxy(n) {
      return { __data: true, get value() { const v = rawOf(n); return v == null ? "" : String(v); }, set value(v) { setRaw(n, v); }, get isNull() { return rawOf(n) == null; }, get name() { return n.name; } };
    }
    function itemsApi(n) {
      const disp = () => (n.items ? n.items.d : []), save = () => (n.items ? n.items.s : []);
      return {
        boundItem: (d) => { const i = disp().indexOf(String(d)); return i >= 0 ? save()[i] : d; },
        getDisplayItem: (i) => disp()[i] ?? null, getSaveItem: (i) => save()[i] ?? null,
        clearItems: () => {}, addItem: () => {}, setItems: () => {}, deleteItem: () => {},
      };
    }
    const PROPS = new Set(["ui", "caption", "value", "border", "fill", "font", "para", "margin", "assist", "traversal", "validate", "calculate", "format", "bind", "extras", "desc", "keep", "break", "overflow", "occur", "event", "items", "edge", "corner", "color", "pattern"]);
    const FIELDISH = new Set(["border", "fill", "font", "para", "margin", "assist", "traversal", "validate", "calculate", "format", "bind", "extras", "desc", "keep", "break", "overflow", "occur", "event", "variables", "relevant", "h", "w", "x", "y", "minH", "maxH", "minW", "maxW", "layout", "locale", "hAlign", "vAlign", "id", "use", "usehref", "colSpan", "anchorType", "edge", "corner", "toolTip", "speak", "items", "pageSet", "medium", "contentArea", "connect"]);
    function wrap(n) {
      if (!n) return null;
      if (n.px) return n.px;
      const api = n.c === "field" ? itemsApi(n) : {};
      const target = function () {};
      n.px = new Proxy(target, {
        get(t, k) {
          tick();
          if (typeof k === "symbol") { if (k === Symbol.toPrimitive) return () => (n.isVar ? n.v ?? "" : `[object XFAObject]`); return undefined; }
          switch (k) {
            case "__node": return n;
            case "toString": return () => (n.isVar ? String(n.v ?? "") : "[object XFAObject]");
            case "valueOf": return () => (n.isVar ? n.v : n.px);
            case "className": return n.isVar ? "text" : n.c;
            case "name": return n.name;
            case "rawValue": return rawOf(n);
            case "value": return n.isVar ? n.v : n.c === "draw" ? { text: { value: n.dv }, value: n.dv, oneOfChild: { value: n.dv } } : ANY();
            case "formattedValue": case "editValue": { const v = rawOf(n); return v == null ? "" : String(v); }
            case "isNull": return rawOf(n) == null;
            case "presence": return n.pres;
            case "access": return n.acc;
            case "mandatory": return n.mand;
            case "parent": return wrap(n.parent);
            case "nodes": return list(n.kids.map(wrap));
            case "somExpression": return som(n);
            case "index": case "instanceIndex": return Math.max(0, indexOf(n));
            case "ui": { const cls = n.ui || (n.c === "field" ? "textEdit" : ""), oc = new Proxy({}, { get(t2, k2) { if (k2 === "className") return cls; if (typeof k2 === "symbol") return undefined; return ANY(); }, set() { return true; } }); return new Proxy({}, { get(t2, k2) { if (k2 === "oneOfChild" || k2 === cls) return oc; if (k2 === "className") return "ui"; if (k2 === "resolveNode") return () => oc; if (typeof k2 === "symbol") return undefined; return ANY(); }, set() { return true; } }); }
            case "caption": return captionObj(n);
            case "dataNode": return dataProxy(n);
            case "resolveNode": return (s) => resolve(s, n, false);
            case "resolveNodes": return (s) => list(resolve(s, n, true));
            case "execEvent": return (a) => { runEvent(n, String(a)); };
            case "execValidate": return () => true;
            case "execCalculate": case "execInitialize": case "remerge": case "recalculate": return () => {};
            case "getDeltas": return () => list([]);
            case "instanceManager": { const sib = sameName(n); return { count: sib.length, min: 0, max: -1, addInstance: () => wrap(n), removeInstance: () => {}, setInstances: () => {}, moveInstance: () => {} }; }
            case "length": return n.items ? n.items.d.length : 0;
            case "validationMessage": return n.bag[k] ?? (n.msg.scriptTest || "");
            case "formatMessage": return n.bag[k] ?? (n.msg.formatTest || "");
            case "mandatoryMessage": case "nullTestMessage": return n.bag[k] ?? (n.msg.nullTest || "");
          }
          if (k in api) return api[k];
          if (k in n.bag) return n.bag[k];
          if (FIELDISH.has(k)) return (n.bag[k] = ANY());
          const ch = kidNamed(n, k); if (ch) return wrap(ch);
          return undefined;
        },
        set(t, k, v) {
          tick();
          if (k === "rawValue" || (k === "value" && n.isVar)) { setRaw(n, v); return true; }
          if (k === "presence") { n.pres = String(v); presence.set(som(n), n.pres); return true; }
          if (k === "access") { n.acc = String(v); return true; }
          if (k === "mandatory") { n.mand = String(v); return true; }
          n.bag[k] = v; return true;
        },
        has(t, k) { return typeof k === "string"; },
      });
      return n.px;
    }
    // ---------- host objects ----------
    const H = P.host || {};
    const host = {
      name: H.name || "WorkerPool", appType: H.appType || "WorkerPool", version: H.version || "1", variation: "Sbx", platform: H.platform || "Web", language: H.language || "en",
      messageBox: (m, title, icon, btn) => { msgs.push({ text: String(m == null ? "" : m), title: String(title || "") }); return btn === 2 || btn === 3 ? 4 : 1; },
      setFocus: (x) => { const nn = x && x.__node ? x.__node : typeof x === "string" ? (resolve(x, null) || {}).__node : null; if (nn) focus.push({ som: som(nn), fid: nn.fid ?? (nn.member ? nn.parent.fid : null) }); },
      resetData: () => {}, beep: () => {}, print: () => {}, exportData: () => {}, importData: () => {}, gotoURL: () => {}, openList: () => {}, response: () => null,
      currentPage: 0, numPages: 5, title: "", validationsEnabled: true, calculationsEnabled: true,
    };
    // xfa.resolveNode is relative to the object whose script is running (as in Adobe), then the whole form
    const ctxResolve = (s, many) => { const c = cur[cur.length - 1]; if (c) { const r = resolve(s, c, many); if (many ? r.length : r) return r; } return resolve(s, null, many); };
    const xfa = {
      host, resolveNode: (s) => ctxResolve(s, false), resolveNodes: (s) => list(ctxResolve(s, true)),
      form: { resolveNode: (s) => resolve(s, null, false), resolveNodes: (s) => list(resolve(s, null, true)), createNode: () => ANY(), recalculate: () => {}, execValidate: () => true, execCalculate: () => {}, execInitialize: () => {}, remerge: () => {}, nodes: list([wrap(root)]), form1: wrap(root) },
      data: { saveXML: () => String(P.saveXML || ""), nodes: list([]), resolveNode: () => null, createNode: () => ANY() },
      get datasets() { return dnode(DS); }, template: ANY(), layout: ANY(), log: { message: () => {} }, event: { newText: "", prevText: "", change: "", fullText: "", target: null }, record: ANY(), config: ANY(),
    };
    const app = { alert: (m) => { msgs.push({ text: String(m), title: "" }); return 1; }, beep: () => {}, runtimeHighlight: false, runtimeHighlightColor: "", viewerType: "WorkerPool", viewerVersion: 1, viewerVariation: "Sandbox", platform: "Web", language: "ENU", execMenuItem: () => {}, setTimeOut: () => 0, setInterval: () => 0, clearTimeOut: () => {}, clearInterval: () => {}, response: () => null };
    const consoleObj = { show: () => {}, hide: () => {}, clear: () => {}, println: (s) => { if (logs.length < 200) logs.push(String(s)); } };
    // ---------- script objects (validateForm, val, util, color, BC …), loaded on first use ----------
    // names declared at the TOP level of a script (not inside its functions): these must resolve to the script's own
    // variables, not to form nodes or other script objects. (IMM 5710 declares a local "var color" inside a function.)
    const declared = (src) => {
      const s = new Set(); let top = "", depth = 0, i = 0; const n = src.length;
      while (i < n) {
        const c = src[i], d = src[i + 1];
        if (c === "/" && d === "/") { const e = src.indexOf("\n", i); i = e < 0 ? n : e; continue; }
        if (c === "/" && d === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
        if (c === '"' || c === "'" || c === "`") { let j = i + 1; while (j < n && src[j] !== c) { if (src[j] === "\\") j++; j++; } i = j + 1; if (depth === 0) top += " "; continue; }
        if (c === "{") depth++; else if (c === "}") depth = Math.max(0, depth - 1);
        if (depth === 0) top += c === "}" ? ";" : c; else if (c === "{" && depth === 1) top += "{";
        i++;
      }
      for (const m of top.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) s.add(m[1]);
      for (const m of top.matchAll(/\b(?:var|let|const)\s+([^;\n]+)/g)) for (const p of m[1].split(",")) { const mm = p.match(/^\s*([A-Za-z_$][\w$]*)\s*(?:=|$|\bin\b|\bof\b)/); if (mm) s.add(mm[1]); }
      return s;
    };
    // every declared name anywhere in a script (used only to export a script object's members; harmless if too many)
    const allDeclared = (src) => {
      const s = new Set();
      for (const m of src.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) s.add(m[1]);
      for (const m of src.matchAll(/\b(?:var|let|const)\s+([^;\n]+)/g)) for (const p of m[1].split(",")) { const mm = p.match(/^\s*([A-Za-z_$][\w$]*)\s*(?:=|$|\bin\b|\bof\b)/); if (mm) s.add(mm[1]); }
      return s;
    };
    function scriptObject(owner, name) {
      const V = owner.vars; if (V.objs.has(name)) return V.objs.get(name);
      const src = V.scripts.get(name), names = [...allDeclared(src)].filter((x) => !/^(this|arguments|eval|undefined|NaN|Infinity)$/.test(x)), top = declared(src);
      const exp = {}; V.objs.set(name, exp);
      const getters = names.map((x) => `get ${x}(){return typeof ${x}==="undefined"?undefined:${x}},set ${x}(v){${x}=v}`).join(",");
      let fn;
      try { fn = new Function("__s", "__xfa", "__app", "__console", `with(__s){\n${src}\n}\nreturn {${getters}};`); }
      catch (e) { errors.push({ where: `script object ${name}`, error: String(e.message || e) }); return exp; }
      try { const o = fn.call(exp, scopeFor(owner, top), xfa, app, consoleObj); Object.defineProperties(exp, Object.getOwnPropertyDescriptors(o)); }
      catch (e) { errors.push({ where: `script object ${name}`, error: String(e.message || e) }); }
      return exp;
    }
    function lookup(from, k) {
      if (k === "xfa") return xfa; if (k === "app") return app; if (k === "console") return consoleObj; if (k === "event") return xfa.event;
      for (let c = from; c; c = c.parent) {
        const ch = kidNamed(c, k); if (ch) return wrap(ch);
        if (c.name === k) return wrap(c);
        if (c.vars) {
          if (c.vars.scripts.has(k)) return scriptObject(c, k);
          if (c.vars.texts.has(k)) return wrap(c.vars.texts.get(k));
          if (c.vars.manifests.has(k)) { const refs = c.vars.manifests.get(k); return { className: "manifest", name: k, nodes: list(refs.map((r) => ({ value: r, className: "ref" }))) }; }
        }
      }
      return undefined;
    }
    function scopeFor(node, local) {
      return new Proxy(Object.create(null), {
        has(t, k) { if (typeof k !== "string" || JS_GLOBALS.has(k) || (local && local.has(k)) || k === "__s" || k === "__xfa") return false; return lookup(node, k) !== undefined; },
        get(t, k) { if (k === Symbol.unscopables || typeof k !== "string") return undefined; return lookup(node, k); },
        set(t, k, v) { const x = lookup(node, k); if (x && x.__node && x.__node.isVar) { setRaw(x.__node, v); return true; } self[k] = v; return true; },
      });
    }
    // ---------- events ----------
    const compiled = new Map(), cur = [];
    function runEvent(n, act) {
      const srcs = n.ev && n.ev[act]; if (!srcs) return;
      for (const src of srcs) {
        let fn = compiled.get(src);
        if (!fn) { try { fn = new Function("__s", `with(__s){\n${src}\n}`); } catch (e) { errors.push({ where: `${som(n)} ${act}`, error: "not JavaScript: " + String(e.message || e) }); continue; } compiled.set(src, fn); }
        cur.push(n);
        try { fn.call(wrap(n), scopeFor(n, declared(src))); }
        catch (e) { errors.push({ where: `${som(n)} ${act}`, error: String((e && e.message) || e) }); if (/ran too long/.test(String(e && e.message))) throw e; }
        finally { cur.pop(); }
      }
    }
    const order = []; (function walk(n) { order.push(n); for (const k of n.kids) walk(k); })(root);
    // 1. initialize (document order), 2. replay the answers like a person filling the form (exit / click),
    for (const n of order) runEvent(n, "initialize");
    if (P.mode !== "presave") {
      for (const n of order) {
        if (n.c === "field" && !n.member && rawOf(n) != null) { runEvent(n, n.ui === "checkButton" ? "click" : "exit"); }
        else if (n.c === "exclGroup" && n.v != null) { const sel = n.kids.find((m) => m.member && m.on === n.v); if (sel) { runEvent(sel, "click"); runEvent(sel, "change"); } runEvent(n, "change"); runEvent(n, "exit"); }
      }
    }
    const replayErrors = errors.length, replayMsgs = msgs.splice(0), replayChanges = [...changes.entries()]; changes.clear(); writes.clear();
    focus.length = 0;
    // 3. the action
    let validateNode = null;
    if (P.mode === "presave") { for (const n of order) runEvent(n, "preSave"); }
    else {
      validateNode = order.find((n) => n.c === "field" && n.ui === "button" && (n.ev.click || []).some((s) => /validateCompletedForm|validateForm\.\w*[Vv]alidat/.test(s)))
        || order.find((n) => n.c === "field" && n.ui === "button" && /^validate/i.test(n.name) && n.ev.click);
      if (validateNode) runEvent(validateNode, "click");
    }
    const barcodes = order.filter((n) => n.c === "field" && n.ui === "barcode").map((n) => ({ name: n.name, som: som(n), label: n.cap, value: n.v == null ? "" : String(n.v) }));
    return {
      found: !!validateNode || P.mode === "presave", validateSom: validateNode ? som(validateNode) : "",
      messages: msgs, replayMessages: replayMsgs.length, focus, errors, replayErrors, logs: logs.slice(0, 50),
      changes: [...changes.entries()], writes: [...writes.entries()], replayChanges, presence: [...presence.entries()], barcodes, steps,
      globals: P.debug ? all.filter((n) => n.vars).flatMap((n) => [...n.vars.texts.values()].map((t) => [t.name, t.v])) : [],
      debug: P.debug ? P.debug.map((q) => { const x = resolve(q, null); const nn = x && x.__node; return [q, nn ? { c: nn.c, mand: nn.mand, v: nn.v, acc: nn.acc, ui: nn.ui } : String(x)]; }) : [],
    };
  }
}

/* ===================== Host side: sealed iframe + worker ===================== */
const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data:; worker-src data:; base-uri 'none'; form-action 'none'";
const BOOT = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${CSP}"><script>
"use strict";
let used = false;
addEventListener("message", function (e) {
  if (e.source !== parent || used) return; used = true;
  var d = e.data || {}, tok = d.tok;
  var w;
  try { w = new Worker("data:text/javascript;charset=utf-8," + encodeURIComponent(d.src)); }
  catch (er) { parent.postMessage({ tok: tok, res: { ok: false, error: "sandbox couldn't start: " + er.message } }, "*"); return; }
  w.onmessage = function (m) { parent.postMessage({ tok: tok, res: m.data }, "*"); w.terminate(); };
  w.onerror = function (er) { er.preventDefault(); parent.postMessage({ tok: tok, res: { ok: false, error: "sandbox error: " + (er.message || "unknown") } }, "*"); w.terminate(); };
  w.postMessage(d.payload);
});
parent.postMessage({ ready: true }, "*");
<\/script>`;
const SRC = `(${XFA_RUNTIME.toString()})();`;

function run(payload, opts = {}) {
  const timeout = opts.timeout || 45000;
  return new Promise((resolve, reject) => {
    const fr = document.createElement("iframe");
    fr.setAttribute("sandbox", "allow-scripts"); // NOT allow-same-origin: opaque origin, no access to WorkerPool
    fr.setAttribute("referrerpolicy", "no-referrer");
    fr.setAttribute("aria-hidden", "true"); fr.tabIndex = -1;
    fr.style.cssText = "position:fixed;width:1px;height:1px;left:-9999px;top:-9999px;border:0;opacity:0;pointer-events:none";
    const tok = Math.random().toString(36).slice(2) + Date.now().toString(36);
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); window.removeEventListener("message", onMsg); fr.remove(); fn(v); };
    const timer = setTimeout(() => finish(reject, new Error("the form's script didn't finish in time and was stopped")), timeout);
    function onMsg(e) {
      if (e.source !== fr.contentWindow) return;
      const d = e.data;
      if (d && d.ready) { fr.contentWindow.postMessage({ tok, src: SRC, payload }, "*"); return; }
      if (!d || d.tok !== tok || !d.res) return;
      if (!d.res.ok) finish(reject, new Error(String(d.res.error || "sandbox failed")));
      else finish(resolve, sanitize(d.res.r));
    }
    window.addEventListener("message", onMsg);
    fr.srcdoc = BOOT;
    document.body.appendChild(fr);
  });
}
// Only plain data comes back; anything unexpected is dropped.
function sanitize(r) {
  const s = (v, n = 20000) => (v == null ? "" : String(v).slice(0, n));
  const arr = (a, f, max = 2000) => (Array.isArray(a) ? a.slice(0, max).map(f) : []);
  r = r && typeof r === "object" ? r : {};
  return {
    found: !!r.found, validateSom: s(r.validateSom, 500), steps: +r.steps || 0, replayErrors: +r.replayErrors || 0, replayMessages: +r.replayMessages || 0,
    messages: arr(r.messages, (m) => ({ text: s(m && m.text, 4000), title: s(m && m.title, 200) }), 50),
    focus: arr(r.focus, (f) => ({ som: s(f && f.som, 500), fid: f && Number.isInteger(f.fid) ? f.fid : null }), 20),
    errors: arr(r.errors, (x) => ({ where: s(x && x.where, 300), error: s(x && x.error, 500) }), 100),
    logs: arr(r.logs, (x) => s(x, 500), 50),
    changes: arr(r.changes, (c) => [s(c && c[0], 500), c && c[1] == null ? null : s(c[1], 20000)], 5000),
    writes: arr(r.writes, (c) => [s(c && c[0], 500), c && c[1] == null ? null : s(c[1], 20000)], 5000),
    replayChanges: arr(r.replayChanges, (c) => [s(c && c[0], 500), c && c[1] == null ? null : s(c[1], 20000)], 5000),
    presence: arr(r.presence, (c) => [s(c && c[0], 500), s(c && c[1], 20)], 500),
    globals: arr(r.globals, (g) => [s(g && g[0], 100), s(g && g[1], 1000)], 50), debug: Array.isArray(r.debug) ? r.debug.slice(0, 50) : [],
    barcodes: arr(r.barcodes, (b) => ({ name: s(b && b.name, 100), som: s(b && b.som, 500), label: s(b && b.label, 200), value: s(b && b.value, 20000) }), 20),
  };
}

window.WPXfaSandbox = { run, CSP };
})();
