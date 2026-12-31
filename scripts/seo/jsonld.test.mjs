import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const SKIP = new Set([".git", "node_modules", "dist", "android", "functions", "scripts", "deploy", "cron"]);

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.endsWith(".html")) out.push(p);
  }
  return out;
}

function blocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

test("every JSON-LD block in generated HTML parses", () => {
  const files = walk(ROOT);
  assert.ok(files.length > 50, "expected a large HTML set");
  const failures = [];
  let count = 0;
  for (const file of files) {
    const html = fs.readFileSync(file, "utf8");
    for (const [i, raw] of blocks(html).entries()) {
      count++;
      try { JSON.parse(raw); }
      catch (err) { failures.push(`${path.relative(ROOT, file)} block ${i}: ${err.message}`); }
    }
  }
  assert.equal(failures.length, 0, failures.slice(0, 20).join("\n"));
  assert.ok(count > 50, `expected many JSON-LD blocks, found ${count}`);
});

test("fixed guide pages now parse", () => {
  for (const rel of ["pr-by-job/index.html", "pnp-by-noc/index.html", "low-crs-options/index.html", "job-network/index.html", "lmia-jobs/index.html"]) {
    const html = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const found = blocks(html);
    assert.ok(found.length, rel + " has JSON-LD");
    for (const raw of found) JSON.parse(raw);
  }
});
