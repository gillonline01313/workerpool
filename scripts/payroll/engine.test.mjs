// node scripts/payroll/engine.test.mjs  — checks the payroll engine against hand-worked T4127 2026 figures
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL("../../tools/payroll/engine.js", import.meta.url), "utf8"), ctx);
const { calcPay, remitPeriod } = ctx.WP_PAYROLL;
const hourly = { payType: "hourly", rate: 25, otMult: 1.5, vacPct: 0, vacMode: "none" };
const opt = { province: "AB", freq: "weekly" };
// CRA's own example: $1,000 a week → CPP $55.50, EI $16.30
let r = calcPay({ ...hourly, rate: 25 }, { regHours: 40 }, {}, opt);
assert.equal(r.gross, 1000); assert.equal(r.cpp, 55.5); assert.equal(r.ei, 16.3); assert.equal(r.cpp2, 0);
// Hand calc of tax for $1,000/week, basic claims
{
  const n = 52, C = 55.495192, EI = 16.3, F5 = C * (0.01 / 0.0595);
  const A = n * (1000 - F5);
  const k2 = 0.14 * (n * C * 0.0495 / 0.0595) + 0.14 * (n * EI);
  const fed = (0.14 * A - 0 - 0.14 * 16452 - k2 - 0.14 * 1501) / n;
  const k2p = 0.08 * (n * C * 0.0495 / 0.0595) + 0.08 * (n * EI);
  const prov = (0.08 * A - 0.08 * 22769 - k2p - 0) / n;
  assert.ok(Math.abs(r.fedTax - fed) < 0.02, `fed ${r.fedTax} vs ${fed}`);
  assert.ok(Math.abs(r.provTax - prov) < 0.02, `prov ${r.provTax} vs ${prov}`);
  console.log("weekly $1,000: fed", r.fedTax, "AB", r.provTax, "net", r.net, "remit", r.remit);
}
// Maximums: CPP, CPP2 and EI stop at the yearly limits
r = calcPay({ ...hourly, rate: 100 }, { regHours: 80 }, { pensionable: 84000, cpp: 4230.45, cpp2: 380, ei: 1123.07, insurable: 84000 }, { province: "AB", freq: "biweekly" });
assert.equal(r.cpp, 0); assert.equal(r.ei, 0); assert.equal(r.cpp2, 36);
// CPP2 starts only above the YMPE
r = calcPay({ ...hourly, rate: 100 }, { regHours: 80 }, { pensionable: 74000, cpp: 4200, cpp2: 0, ei: 1123.07, insurable: 74000 }, { province: "AB", freq: "biweekly" });
assert.equal(r.cpp, 30.45); assert.equal(r.cpp2, R(7400 * 0.04));
function R(x) { return Math.round(x * 100) / 100; }
// Employer EI is 1.4×
r = calcPay({ ...hourly }, { regHours: 80 }, {}, { province: "AB", freq: "biweekly" });
assert.equal(r.employer.ei, R(r.ei * 1.4));
assert.equal(r.remit, R(r.cpp * 2 + r.cpp2 * 2 + r.ei + r.employer.ei + r.tax));
// Salary and Alberta K5P (large TD1AB claim)
r = calcPay({ payType: "salary", salary: 78000, stdHours: 80, vacMode: "none", tdProv: 70000 }, {}, {}, { province: "AB", freq: "biweekly" });
assert.equal(r.gross, 3000);
console.log("salary 78k biweekly:", r.cpp, r.cpp2, r.ei, r.fedTax, r.provTax, r.net);
// Due dates
assert.equal(remitPeriod("regular", "2026-11-20").due, "2026-12-15");
assert.equal(remitPeriod("regular", "2026-08-14").due, "2026-09-15");
assert.equal(remitPeriod("quarterly", "2026-12-18").due, "2027-01-15");
assert.equal(remitPeriod("t1", "2026-12-10").due, "2026-12-25");
assert.equal(remitPeriod("regular", "2026-10-30").due, "2026-11-16"); // Nov 15 2026 is a Sunday
console.log("all payroll engine checks passed");
