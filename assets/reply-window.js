/* When a student can expect to hear back from the education team: 1 working hour after they send their profile.
   Working hours are set here once and used by the Student Pool page and its emails (functions/api/student/[[path]].js).
   Outside working hours the hour starts when the team starts the next working day. Canadian statutory holidays are days off
   (holidaysFor below; one that falls on a weekend is taken the next weekday, as most Canadian employers do). */
/* Canadian statutory holidays most businesses close for: New Year's Day, Family Day (3rd Monday of February), Good Friday,
   Victoria Day (Monday before May 25), Canada Day, Civic / Heritage Day (1st Monday of August), Labour Day (1st Monday of September),
   National Day for Truth and Reconciliation (September 30), Thanksgiving (2nd Monday of October), Remembrance Day,
   Christmas Day and Boxing Day. Returns "YYYY-MM-DD" dates. */
export function holidaysFor(y) {
  const iso = (m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const wd = (m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const nthMonday = (m, n) => { const first = 1 + ((8 - wd(m, 1)) % 7); return first + 7 * (n - 1); };
  // Easter Sunday (anonymous Gregorian algorithm), for Good Friday
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m2 = Math.floor((a + 11 * h + 22 * l) / 451);
  const em = Math.floor((h + l - 7 * m2 + 114) / 31), ed = ((h + l - 7 * m2 + 114) % 31) + 1;
  const goodFriday = new Date(Date.UTC(y, em - 1, ed - 2));
  let victoria = 24; while (wd(5, victoria) !== 1) victoria--;
  const fixed = [[1, 1], [7, 1], [9, 30], [11, 11], [12, 25], [12, 26]];
  const days = new Set([iso(2, nthMonday(2, 3)), goodFriday.toISOString().slice(0, 10), iso(5, victoria), iso(8, nthMonday(8, 1)), iso(9, nthMonday(9, 1)), iso(10, nthMonday(10, 2))]);
  for (const [m, dd] of fixed) {
    let t = Date.UTC(y, m - 1, dd);
    // On a weekend (or another holiday), the day off moves to the next weekday.
    while ([0, 6].includes(new Date(t).getUTCDay()) || days.has(new Date(t).toISOString().slice(0, 10))) t += 864e5;
    days.add(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}
const HOLIDAYS = new Map();
export const isHoliday = (y, m, d) => (HOLIDAYS.get(y) || HOLIDAYS.set(y, holidaysFor(y)).get(y)).has(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
const workday = (p, wh) => wh.days.includes(p.wd) && !isHoliday(p.y, p.m, p.d);

export const WORK_HOURS = { zone: "America/Edmonton", zoneName: "Mountain Time (Edmonton)", days: [1, 2, 3, 4, 5], open: 9, close: 17, replyMinutes: 60 };

const parts = (t, zone) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" })
    .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
};
// The instant at a wall-clock time in the zone (two passes cover daylight-saving changes).
function zoned(y, m, d, h, min, zone) {
  let t = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 2; i++) { const p = parts(t, zone); t -= Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Date.UTC(y, m - 1, d, h, min); }
  return t;
}

// The time by which the team replies, as a timestamp (ms), counting only working minutes.
export function replyDeadline(now = Date.now(), wh = WORK_HOURS) {
  let t = Math.floor(now / 60000) * 60000, left = wh.replyMinutes;
  for (let guard = 0; left > 0 && guard < 30; guard++) {
    const p = parts(t, wh.zone);
    const open = zoned(p.y, p.m, p.d, wh.open, 0, wh.zone), close = zoned(p.y, p.m, p.d, wh.close, 0, wh.zone);
    if (workday(p, wh) && t >= open && t < close) {
      const step = Math.min(left, (close - t) / 60000);
      t += step * 60000; left -= step;
      if (left <= 0) break;
    }
    // jump to the next working day's opening
    let n = t < open && workday(p, wh) ? open : null;
    for (let k = 1; !n && k < 15; k++) {
      const q = parts(zoned(p.y, p.m, p.d, 12, 0, wh.zone) + k * 864e5, wh.zone);
      if (workday(q, wh)) n = zoned(q.y, q.m, q.d, wh.open, 0, wh.zone);
    }
    t = n;
  }
  return t;
}

/* One sentence for the student, e.g. "within 1 hour (by 2:45 PM)" or "by 10:00 AM Mountain Time (Edmonton) on Monday, December 15".
   viewerZone: the student's own time zone, when known (the browser's), to add their local time. */
export function replyPromise(now = Date.now(), viewerZone = "", wh = WORK_HOURS) {
  const due = replyDeadline(now, wh);
  const fmt = (zone, opts) => new Date(due).toLocaleString("en-CA", { timeZone: zone, ...opts });
  const time = { hour: "numeric", minute: "2-digit" }, dayTime = { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" };
  const sameZone = !viewerZone || viewerZone === wh.zone;
  if (due - now <= (wh.replyMinutes + 1) * 60000) {
    return { due, within: true, text: `within 1 hour${sameZone ? ` (by ${fmt(wh.zone, time)})` : ` (by ${fmt(viewerZone, time)} your time)`}` };
  }
  return { due, within: false, text: sameZone ? `by ${fmt(wh.zone, dayTime)} ${wh.zoneName}` : `by ${fmt(viewerZone, dayTime)} your time (${fmt(wh.zone, time)} Mountain Time)` };
}

export const hoursLine = (wh = WORK_HOURS) => `Our team works Monday to Friday, ${wh.open} am to ${wh.close - 12} pm ${wh.zoneName}, except Canadian statutory holidays.`;
