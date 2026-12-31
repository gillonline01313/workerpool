import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);

test("sitemap lists final URLs and job-network", () => {
  const xml = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
  assert.match(xml, /https:\/\/workerpool\.ca\/job-network\//);
  assert.match(xml, /https:\/\/workerpool\.ca\/lmia-jobs\//);
  assert.match(xml, /https:\/\/workerpool\.ca\/alberta-jobs\//);
  assert.match(xml, /https:\/\/workerpool\.ca\/newcomer-jobs\//);
  assert.doesNotMatch(xml, /explore\/\?kind=study/);
  assert.match(xml, /https:\/\/workerpool\.ca\/student-pool\//);
});

test("post-jobs redirect is permanent", () => {
  const txt = fs.readFileSync(path.join(ROOT, "_redirects"), "utf8");
  assert.match(txt, /\/post-jobs\/?\s+\/job-network\/\s+301/);
  assert.doesNotMatch(txt, /\/post-jobs\/?\s+\/job-network\/\s+302/);
});

test("homepage links to job search hubs", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  for (const href of ["/explore/", "/job-network/", "/lmia-jobs/", "/alberta-jobs/", "/newcomer-jobs/", "/tools/wages/", "/draws/express-entry/"]) {
    assert.match(html, new RegExp(`href="${href.replace(/\//g, "\\/")}"`));
  }
});
