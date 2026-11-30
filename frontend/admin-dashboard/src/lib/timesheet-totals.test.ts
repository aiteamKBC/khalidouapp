import assert from "node:assert/strict";
import test from "node:test";
import {
  summarizeTimesheets,
  timesheetDurations,
  timesheetBreakdown,
} from "../features/timesheets/model/timesheet-totals.ts";

const row = {
  activeMinutes: 1,
  overtimeMinutes: 0,
  idleMinutes: 1,
  untrackedMinutes: 1,
  observedSpanMinutes: 1,
  activeSeconds: 30,
  overtimeSeconds: 0,
  idleSeconds: 30,
  untrackedSeconds: 30,
  observedSpanSeconds: 30,
  screenshotCount: 1,
};

test("timesheet totals preserve raw seconds across employees and all time categories", () => {
  assert.deepEqual(summarizeTimesheets([row, row]), {
    regular: 60,
    overtime: 0,
    idle: 60,
    untracked: 60,
    screenshots: 2,
  });
});

test("timesheet zero seconds stay authoritative over rounded legacy minutes", () => {
  assert.deepEqual(
    timesheetDurations({
      ...row,
      activeSeconds: 0,
      overtimeSeconds: 0,
      idleSeconds: 0,
      untrackedSeconds: 0,
      observedSpanSeconds: 0,
    }),
    {
      active: 0,
      overtime: 0,
      regular: 0,
      idle: 0,
      untracked: 0,
      observedSpan: 0,
    },
  );
});

test("timesheet regular work subtracts exact overtime once before aggregation", () => {
  const current = { ...row, activeSeconds: 90, overtimeSeconds: 30 };
  assert.equal(timesheetDurations(current).regular, 60);
  assert.equal(summarizeTimesheets([current, current]).overtime, 60);
});

test("legacy timesheet callers without raw seconds retain their recorded minutes", () => {
  const {
    activeSeconds,
    overtimeSeconds,
    idleSeconds,
    untrackedSeconds,
    observedSpanSeconds,
    ...legacy
  } = row;
  assert.equal(timesheetDurations(legacy).active, 60);
  assert.deepEqual(summarizeTimesheets([]), {
    regular: 0,
    overtime: 0,
    idle: 0,
    untracked: 0,
    screenshots: 0,
  });
});

test("an empty timesheet has no invented full-width untracked interval", () => {
  assert.deepEqual(
    timesheetBreakdown({
      ...row,
      activeSeconds: 0,
      idleSeconds: 0,
      untrackedSeconds: 0,
      observedSpanSeconds: 0,
    }),
    { regular: 0, overtime: 0, idle: 0, untracked: 0 },
  );
  assert.deepEqual(
    timesheetBreakdown({
      ...row,
      activeSeconds: 60,
      idleSeconds: 30,
      untrackedSeconds: 10,
      observedSpanSeconds: 100,
    }),
    { regular: 60, overtime: 0, idle: 30, untracked: 10 },
  );
});
