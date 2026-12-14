// Student Pool: when students are told they'll hear back (1 working hour; Monday to Friday, 9 am to 5 pm Edmonton time).
import test from "node:test";
import assert from "node:assert/strict";
import { replyDeadline, replyPromise, holidaysFor } from "../assets/reply-window.js";

const due = (iso) => new Date(replyDeadline(Date.parse(iso))).toLocaleString("en-CA", { timeZone: "America/Edmonton", weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).replace(",", "");

test("an hour of working time, starting at the next opening when the office is closed", () => {
  const mon = "2026-12-14", fri = "2026-12-18";
  const at = (day, hhmm) => new Date(new Date(`${day}T${hhmm}:00`).getTime()).toISOString(); // local wall time below is converted with the zone
  const edm = (day, hhmm) => { // a wall-clock time in Edmonton, as an ISO instant
    for (const off of ["-06:00", "-07:00"]) { const t = `${day}T${hhmm}:00${off}`; if (new Date(t).toLocaleString("en-CA", { timeZone: "America/Edmonton", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) === hhmm) return t; }
    return at(day, hhmm);
  };
  assert.equal(due(edm(mon, "10:30")), "Mon 11:30");
  assert.equal(due(edm(mon, "16:30")), "Tue 09:30"); // 30 minutes today, 30 tomorrow
  assert.equal(due(edm(mon, "20:00")), "Tue 10:00");
  assert.equal(due(edm(mon, "07:00")), "Mon 10:00");
  assert.equal(due(edm(fri, "17:30")), "Mon 10:00"); // weekend skipped
  assert.equal(due(edm("2026-12-19", "12:00")), "Mon 10:00"); // Saturday
});

test("the promise names the hour, and the student's own time when they are elsewhere", () => {
  const inHours = replyPromise(Date.parse("2026-12-14T17:00:00Z"));
  assert.equal(inHours.within, true);
  assert.match(inHours.text, /^within 1 hour \(by /);
  const night = replyPromise(Date.parse("2026-12-15T04:00:00Z"), "Asia/Kolkata");
  assert.equal(night.within, false);
  assert.equal(night.text, "by Tuesday, December 15 at 9:30 p.m. your time (10:00 a.m. Mountain Time)");
  assert.equal(replyPromise(Date.parse("2026-12-15T04:00:00Z")).text, "by Tuesday, December 15 at 10:00 a.m. Mountain Time (Edmonton)");
});

test("Canadian statutory holidays are days off; a weekend holiday moves to the next weekday", () => {
  const y26 = holidaysFor(2026), y27 = holidaysFor(2027);
  for (const d of ["2026-01-01", "2026-02-16", "2026-04-03", "2026-05-18", "2026-07-01", "2026-08-03", "2026-09-07", "2026-09-30", "2026-10-12", "2026-11-11", "2026-12-25", "2026-12-28"]) assert.ok(y26.has(d), d);
  assert.ok(y27.has("2027-03-26")); // Good Friday
  assert.ok(y27.has("2027-12-27") && y27.has("2027-12-28")); // Christmas on Saturday, Boxing Day on Sunday
  assert.equal(due("2026-12-24T23:30:00Z"), "Tue 10:00"); // Christmas Eve evening: Friday and Monday are holidays
});
