import assert from "node:assert/strict";
import test from "node:test";
import {
  checks,
  difference,
  matchFocus,
  overview,
  type Observation,
} from "../features/cycle-review/model/overview.ts";

const today = "2026-12-31";
const date = "2026-12-30";
const arrival = {
  date,
  shift: "10:00",
  grace: 15,
  times: ["09:55:00", "14:10:00", "15:10:00", "18:20:00"],
  raw: 0,
  late: 0,
  status: "On time",
};
const meeting: Observation = {
  date,
  arrival,
  zone: "Africa/Cairo",
  status: "late",
  first: date + "T10:25:01+02:00",
  raw: 1501,
  late: 601,
  review: [],
};

test("tracker and terminal late figures open different days of a single cycle", () => {
  const late: Observation = {
    ...meeting,
    date: today,
    status: "on_time",
    first: today + "T10:00:00+02:00",
    raw: 0,
    late: 0,
    arrival: { ...arrival, date: today, status: "Late", raw: 901, late: 1, times: ["10:15:01"] },
  };
  const days = [
    meeting,
    late,
    { ...meeting, status: "future" as const, first: null, arrival: undefined, date: "2027-01-01" },
  ];
  const summary = overview(days, today);
  assert.equal(summary.punched, 2);
  assert.equal(summary.taps, 5);
  assert.equal(summary.late, 1);
  assert.equal(summary.trackerLate, 601);
  assert.equal(summary.arrival, 1);
  assert.equal(summary.tracker, 1);
  assert.deepEqual(
    days.filter((d) => matchFocus(d, "arrival", today)),
    [late],
  );
  assert.deepEqual(
    days.filter((d) => matchFocus(d, "tracker", today)),
    [meeting],
  );
  assert.deepEqual(
    days.filter((d) => matchFocus(d, "check", today)),
    [meeting],
  );
  assert.equal(difference(late), -901);
});

test("gap review is strictly over thirty minutes and requires a common office day", () => {
  assert.deepEqual(checks(meeting, today), ["gap"]);
  assert.deepEqual(checks({ ...meeting, first: date + "T10:25:00+02:00" }, today), []);
  assert.equal(difference({ ...meeting, zone: "UTC" }), null);
  assert.equal(difference({ ...meeting, first: today + "T10:25:00+02:00" }), null);
});

test("unavailable or exempt records never count as late or as a missing required punch", () => {
  for (const status of [
    "Off day",
    "No history",
    "No link",
    "Flexible",
    "Leave",
    "Unpaid leave",
    "No schedule",
  ]) {
    const day = { ...meeting, arrival: { ...arrival, times: [], status, raw: null, late: null } };
    assert.deepEqual(checks(day, today), []);
    assert.equal(overview([day], today).measured, 0);
    assert.equal(overview([day], today).arrival, 0);
  }
  const missing = {
    ...meeting,
    arrival: { ...arrival, status: "No punch", times: [], raw: null, late: null },
  };
  assert.deepEqual(checks(missing, today), ["missing"]);
  const single = { ...meeting, first: null, arrival: { ...arrival, times: ["09:55:00"] } };
  assert.deepEqual(checks(single, today), ["inactive", "single"]);
  assert.deepEqual(checks(single, date), ["inactive"]);
  assert.equal(overview([single], today).check, 1);
});
