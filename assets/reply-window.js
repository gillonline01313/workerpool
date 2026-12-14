/* When a student can expect to hear back from the education team: 1 working hour after they send their profile.
   Working hours are set here once and used by the Student Pool page and its emails (functions/api/student/[[path]].js).
   Outside working hours the hour starts when the team starts the next working day. Public holidays aren't counted. */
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
    if (wh.days.includes(p.wd) && t >= open && t < close) {
      const step = Math.min(left, (close - t) / 60000);
      t += step * 60000; left -= step;
      if (left <= 0) break;
    }
    // jump to the next working day's opening
    let n = t < open && wh.days.includes(p.wd) ? open : null;
    for (let k = 1; !n && k < 10; k++) {
      const q = parts(zoned(p.y, p.m, p.d, 12, 0, wh.zone) + k * 864e5, wh.zone);
      if (wh.days.includes(q.wd)) n = zoned(q.y, q.m, q.d, wh.open, 0, wh.zone);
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

export const hoursLine = (wh = WORK_HOURS) => `Our team works Monday to Friday, ${wh.open} am to ${wh.close - 12} pm ${wh.zoneName}.`;
