// WPFind (assets/find.js): how every list's search box matches.
import test from "node:test";
import assert from "node:assert/strict";
import "../../assets/find.js";
const f = globalThis.WPFind;
test("words match in any order and not next to each other", () => {
  assert.ok(f("asha sample", "Asha Devi Sample")); assert.ok(f("Sample ASHA", ["Asha Devi Sample"])); assert.ok(f("asha permit", "Asha", null, "Work permit"));
  assert.ok(!f("asha smith", "Asha Devi Sample")); assert.ok(f("", "x")); assert.ok(f("   ", "x")); assert.ok(f("jose", "José"));
});
test("a phone number matches however it is typed", () => {
  for (const q of ["6045550100", "604 555 0100", "(604) 555-0100", "555-0100"]) assert.ok(f(q, "+1 604-555-0100"), q);
  assert.ok(!f("604 555 0199", "+1 604-555-0100")); assert.ok(!f("asha 5", "Asha", "+1 604-555-0100") === false);
});
