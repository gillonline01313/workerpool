/* WorkerPool Payroll engine: Canadian source deductions, Option 1 of CRA's T4127 Payroll Deductions Formulas
   (122nd edition, effective January 1, 2026; the 123rd edition of July 1, 2026 lists no change for Alberta).
   Pure functions, no DOM: used by /tools/payroll/ and by scripts/payroll/engine.test.mjs.
   Only Alberta is enabled. To add a province, add its brackets, basic amount and any K5P-style rules to PROV. */
(function (root) {
  "use strict";
  const R2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;

  const Y2026 = {
    year: 2026,
    cpp: { rate: 0.0595, ympe: 74600, exempt: 3500, max: 4230.45, baseRate: 0.0495 },
    cpp2: { rate: 0.04, yampe: 85000, max: 416.0 },
    ei: { rate: 0.0163, mie: 68900, max: 1123.07, employerFactor: 1.4 },
    fed: {
      A: [0, 58523, 117045, 181440, 258482],
      R: [0.14, 0.205, 0.26, 0.29, 0.33],
      K: [0, 3804, 10241, 15685, 26024],
      bpaMax: 16452, bpaMin: 14829, bpaFrom: 181440, bpaTo: 258482,
      cea: 1501, low: 0.14,
    },
  };

  const PROV = {
    AB: {
      name: "Alberta", enabled: true,
      A: [0, 61200, 154259, 185111, 246813, 370220],
      V: [0.08, 0.10, 0.12, 0.13, 0.14, 0.15],
      KP: [0, 1224, 4309, 6160, 8628, 12331],
      bpa: 22769, low: 0.08,
      // Alberta supplemental tax credit (T4127 Jan 2026): K5P = ((K1P + K2P) − 4,896) × 0.25, not negative
      k5p: (k1p, k2p) => Math.max(0, (k1p + k2p - 4896) * 0.25),
      minWage: 15.0, vacationPct: [4, 6],
    },
  };
  const PROVINCES = [
    ["AB", "Alberta"], ["BC", "British Columbia"], ["MB", "Manitoba"], ["NB", "New Brunswick"],
    ["NL", "Newfoundland and Labrador"], ["NS", "Nova Scotia"], ["NT", "Northwest Territories"], ["NU", "Nunavut"],
    ["ON", "Ontario"], ["PE", "Prince Edward Island"], ["QC", "Quebec"], ["SK", "Saskatchewan"], ["YT", "Yukon"],
  ];
  const FREQ = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };
  const FREQ_LABEL = { weekly: "Weekly (52)", biweekly: "Every two weeks (26)", semimonthly: "Twice a month (24)", monthly: "Monthly (12)" };

  function bracket(a, A) { let i = 0; for (let j = 0; j < A.length; j++) if (a > A[j]) i = j; return i; }

  /* Annual federal tax (T1) on annual taxable income a. ctx: { tc, k2, ceaIncome } */
  function fedAnnual(a, ctx, Y) {
    const f = Y.fed; const i = bracket(a, f.A);
    let tc = ctx.tc;
    if (tc == null) { // claim code 1: BPAF from net income (NI = A + HD, HD = 0 here)
      tc = a <= f.bpaFrom ? f.bpaMax : a >= f.bpaTo ? f.bpaMin : f.bpaMax - (a - f.bpaFrom) * ((f.bpaMax - f.bpaMin) / (f.bpaTo - f.bpaFrom));
    }
    const k1 = f.low * tc;
    const k4 = Math.min(f.low * a, f.low * f.cea);
    return Math.max(0, f.R[i] * a - f.K[i] - k1 - ctx.k2 - k4);
  }
  /* Annual provincial tax (T2) */
  function provAnnual(a, ctx, P) {
    const i = bracket(a, P.A);
    const k1p = P.low * (ctx.tcp == null ? P.bpa : ctx.tcp);
    const k2p = ctx.k2p;
    const k5p = P.k5p ? P.k5p(k1p, k2p) : 0;
    return Math.max(0, P.V[i] * a - P.KP[i] - k1p - k2p - k5p);
  }

  /* One employee, one pay period.
     e: { payType:'hourly'|'salary', rate, salary, otMult, vacPct, vacMode:'paid'|'accrue'|'none',
          tdFed (null = basic), tdProv (null = basic), cppExempt, eiExempt, rrsp, union, extraTax, afterTax }
     r: { regHours, otHours, statHours, bonus, otherTaxable, afterTax }
     ytd: { pensionable, cpp, cpp2, ei, insurable }   (amounts before this pay)
     opt: { province, freq, employerEiFactor } */
  function calcPay(e, r, ytd, opt) {
    const Y = Y2026; const P = PROV[opt.province || "AB"]; const n = FREQ[opt.freq] || 26;
    if (!P || !P.enabled) throw new Error("Province not supported yet");
    ytd = Object.assign({ pensionable: 0, cpp: 0, cpp2: 0, ei: 0, insurable: 0 }, ytd || {});
    const num = (v) => (isFinite(+v) && v !== "" && v != null ? +v : 0);
    const lines = [];
    const stdHours = num(e.stdHours) || (40 * 52) / n; // salaried: hourly equivalent for overtime and holiday hours
    const rate = e.payType === "salary" ? num(e.salary) / n / stdHours : num(e.rate);
    let regular;
    if (e.payType === "salary") {
      regular = R2(num(e.salary) / n);
      lines.push({ k: "reg", label: "Salary", hours: num(r.regHours) || null, rate: null, amount: regular });
    } else {
      regular = R2(num(r.regHours) * rate);
      lines.push({ k: "reg", label: "Regular pay", hours: num(r.regHours), rate, amount: regular });
    }
    const otRate = R2(rate * (num(e.otMult) || 1.5));
    const ot = R2(num(r.otHours) * otRate);
    if (num(r.otHours)) lines.push({ k: "ot", label: "Overtime", hours: num(r.otHours), rate: otRate, amount: ot });
    const stat = R2(num(r.statHours) * rate);
    if (num(r.statHours)) lines.push({ k: "stat", label: "General holiday pay", hours: num(r.statHours), rate, amount: stat });
    // Alberta vacation pay is a % of wages, not counting overtime pay or bonuses
    const vacBase = regular + stat;
    const vacAmt = R2(vacBase * num(e.vacPct) / 100);
    const vacPaid = e.vacMode === "paid" ? vacAmt : 0;
    const vacAccrued = e.vacMode === "accrue" ? vacAmt : 0;
    if (vacPaid) lines.push({ k: "vac", label: `Vacation pay (${num(e.vacPct)}%)`, hours: null, rate: null, amount: vacPaid });
    const vacTaken = R2(num(r.vacTakenPay));
    if (vacTaken) lines.push({ k: "vact", label: "Vacation pay (time taken)", hours: null, rate: null, amount: vacTaken });
    const other = R2(num(r.otherTaxable));
    if (other) lines.push({ k: "oth", label: r.otherLabel || "Other taxable earnings", hours: null, rate: null, amount: other });
    const bonus = R2(num(r.bonus));
    if (bonus) lines.push({ k: "bon", label: "Bonus", hours: null, rate: null, amount: bonus });

    const regularGross = R2(regular + ot + stat + vacPaid + vacTaken + other); // I
    const gross = R2(regularGross + bonus);
    const PI = gross; // pensionable earnings this period
    const IE = gross; // insurable earnings this period

    // CPP base + first additional (C)
    let C = 0;
    if (!e.cppExempt) C = Math.max(0, Math.min(Y.cpp.max - ytd.cpp, Y.cpp.rate * (PI - Y.cpp.exempt / n)));
    C = R2(C);
    // CPP2
    let C2 = 0;
    if (!e.cppExempt) {
      const W = Math.max(ytd.pensionable, Y.cpp.ympe);
      C2 = Math.max(0, Math.min(Y.cpp2.max - ytd.cpp2, (ytd.pensionable + PI - W) * Y.cpp2.rate));
    }
    C2 = R2(C2);
    // EI
    let EI = 0;
    if (!e.eiExempt) EI = Math.max(0, Math.min(Y.ei.max - ytd.ei, IE * Y.ei.rate, Math.max(0, Y.ei.mie - ytd.insurable) * Y.ei.rate));
    EI = R2(EI);

    // Income tax (Option 1)
    const F = num(e.rrsp), U1 = num(e.union);
    const F5 = C * (0.01 / Y.cpp.rate) + C2;
    const F5A = PI > 0 ? F5 * ((PI - bonus) / PI) : 0;
    const F5B = PI > 0 ? F5 * (bonus / PI) : 0;
    const Areg = Math.max(0, n * (regularGross - F - F5A - U1));
    const cppCredit = Math.min(n * C * (Y.cpp.baseRate / Y.cpp.rate), Y.cpp.max * (Y.cpp.baseRate / Y.cpp.rate));
    const eiCredit = Math.min(n * EI, Y.ei.max);
    const tcF = e.tdFed === "" || e.tdFed == null ? null : num(e.tdFed);
    const tcP = e.tdProv === "" || e.tdProv == null ? null : num(e.tdProv);
    const fctx = { tc: tcF, k2: Y.fed.low * cppCredit + Y.fed.low * eiCredit };
    const pctx = { tcp: tcP, k2p: P.low * cppCredit + P.low * eiCredit };
    const fedReg = fedAnnual(Areg, fctx, Y) / n;
    const provReg = provAnnual(Areg, pctx, P) / n;
    let fedB = 0, provB = 0;
    if (bonus > 0) {
      const Ab = Areg + (bonus - F5B);
      if (Ab <= 5000) { fedB = bonus * 0.15 * 0.6; provB = bonus * 0.15 * 0.4; } // CRA: 15% on the bonus when A ≤ $5,000
      else {
        fedB = fedAnnual(Ab, fctx, Y) - fedAnnual(Areg, fctx, Y);
        provB = provAnnual(Ab, pctx, P) - provAnnual(Areg, pctx, P);
      }
    }
    const extra = num(e.extraTax);
    const fedTax = R2(fedReg + fedB);
    const provTax = R2(provReg + provB);
    const tax = R2(fedTax + provTax + extra);

    const pre = R2(F + U1);
    const after = R2(num(e.afterTax) + num(r.afterTax));
    const totalDed = R2(C + C2 + EI + tax + pre + after);
    const net = R2(gross - totalDed);

    const erCPP = C, erCPP2 = C2, erEI = R2(EI * (num(opt.employerEiFactor) || Y.ei.employerFactor));
    const warnings = [];
    if (e.payType !== "salary" && rate > 0 && rate < P.minWage) warnings.push(`Hourly rate is below Alberta's general minimum wage of $${P.minWage.toFixed(2)}.`);
    if (net < 0) warnings.push("Deductions are more than gross pay.");
    return {
      lines, rate, gross, regularGross, bonus, vacAccrued, vacPaid, pensionable: PI, insurable: IE,
      cpp: C, cpp2: C2, ei: EI, fedTax, provTax, extraTax: R2(extra), tax, rrsp: R2(F), union: R2(U1), afterTax: after,
      totalDed, net, employer: { cpp: erCPP, cpp2: erCPP2, ei: erEI, total: R2(erCPP + erCPP2 + erEI) },
      remit: R2(C + C2 + EI + tax + erCPP + erCPP2 + erEI),
      annualTaxable: R2(Areg), warnings,
    };
  }

  /* CRA due date for a remitting period. type: regular|quarterly|t1|t2 ; payDate 'YYYY-MM-DD' */
  function addDays(d, k) { const x = new Date(d); x.setUTCDate(x.getUTCDate() + k); return x; }
  const iso = (d) => d.toISOString().slice(0, 10);
  function nextBusiness(d) { while ([0, 6].includes(d.getUTCDay())) d = addDays(d, 1); return d; }
  function workingDaysAfter(d, k) { let x = d; while (k > 0) { x = addDays(x, 1); if (![0, 6].includes(x.getUTCDay())) k--; } return x; }
  function remitPeriod(type, payDate) {
    const d = new Date(payDate + "T00:00:00Z"); const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const mk = (Y, M, D) => new Date(Date.UTC(Y, M, D));
    if (type === "quarterly") {
      const q = Math.floor(m / 3); const start = mk(y, q * 3, 1), end = mk(y, q * 3 + 3, 0);
      return { key: `${y}-Q${q + 1}`, label: `${["January–March", "April–June", "July–September", "October–December"][q]} ${y}`, start: iso(start), end: iso(end), due: iso(nextBusiness(mk(y, q * 3 + 3, 15))) };
    }
    if (type === "t1") {
      if (day <= 15) return { key: `${y}-${m + 1}-a`, label: `1–15 ${monthName(m)} ${y}`, start: iso(mk(y, m, 1)), end: iso(mk(y, m, 15)), due: iso(nextBusiness(mk(y, m, 25))) };
      return { key: `${y}-${m + 1}-b`, label: `16–${last} ${monthName(m)} ${y}`, start: iso(mk(y, m, 16)), end: iso(mk(y, m, last)), due: iso(nextBusiness(mk(y, m + 1, 10))) };
    }
    if (type === "t2") {
      const cuts = [[1, 7], [8, 14], [15, 21], [22, last]];
      const [a, b] = cuts.find(([a, b]) => day >= a && day <= b);
      return { key: `${y}-${m + 1}-${a}`, label: `${a}–${b} ${monthName(m)} ${y}`, start: iso(mk(y, m, a)), end: iso(mk(y, m, b)), due: iso(workingDaysAfter(mk(y, m, b), 3)) };
    }
    return { key: `${y}-${String(m + 1).padStart(2, "0")}`, label: `${monthName(m)} ${y}`, start: iso(mk(y, m, 1)), end: iso(mk(y, m, last)), due: iso(nextBusiness(mk(y, m + 1, 15))) };
  }
  function monthName(m) { return ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m]; }

  root.WP_PAYROLL = { Y2026, PROV, PROVINCES, FREQ, FREQ_LABEL, calcPay, remitPeriod, R2 };
})(typeof window !== "undefined" ? window : globalThis);
