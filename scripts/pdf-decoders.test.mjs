// pdf.js leaves out scans it can't decode without an error, so its decoder files must be present and pointed to
// (a scanned passport came out of Compress PDF as blank pages, Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
const V = "assets/vendor/pdfjs/", at = (p) => new URL("../" + p, import.meta.url);
test("the decoder files are in place", () => { for (const f of ["wasm/openjpeg.wasm", "wasm/openjpeg_nowasm_fallback.js", "wasm/jbig2.wasm", "wasm/jbig2_nowasm_fallback.js", "wasm/qcms_bg.wasm", "cmaps/UniGB-UCS2-H.bcmap", "standard_fonts/FoxitDingbats.pfb"]) assert.ok(existsSync(at(V + f)), f); });
test("every loader points to them", () => { for (const f of ["assets/pdf-libs.js", "assets/job-portal.js"]) { const s = readFileSync(at(f), "utf8"); for (const k of ["wasmUrl", "cMapUrl", "standardFontDataUrl"]) assert.ok(s.includes(k), f + " " + k); } });
test("Compress PDF refuses to save a page that lost its picture", () => assert.match(readFileSync(at("admin/pdf-tools.js"), "utf8"), /if \(lost\(\)\) throw/));
