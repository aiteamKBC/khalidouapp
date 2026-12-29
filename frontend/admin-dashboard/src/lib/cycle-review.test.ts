import { test } from "node:test";
import assert from "node:assert/strict";
import {
  columns,
  includesDay,
  formatDeductions,
  duration,
  validRange,
  windowFor,
  type Day,
} from "../features/cycle-review/model/ledger.ts";
import { reportingMonthBounds } from "./reporting-period.ts";
import { requiredPermissionForPath } from "./permissions.ts";
import { adminLoginDestination } from "./admin-navigation.ts";
import {
  calendarNote,
  columnNotes,
  dailyNotes,
} from "../features/cycle-review/model/column-help.ts";

test("all monitoring headers, optional columns and calendar dates have Arabic help", () => {
  const notes = [
    columnNotes.name,
    columnNotes.review,
    ...columns.map(([k]) => columnNotes[k]),
    ...Object.values(dailyNotes),
    calendarNote("2026-12-25"),
  ];
  for (const [title, explanation] of notes) {
    assert.match(title, /\p{Script=Arabic}/u);
    assert.match(explanation, /\p{Script=Arabic}/u);
  }
  assert.notDeepEqual(columnNotes.grace, dailyNotes.Grace);
  assert.notDeepEqual(columnNotes.scheduled, columnNotes.expected);
  assert.notEqual(calendarNote("2026-12-25")[0], calendarNote("2026-12-26")[0]);
});

const friday: Day = {
  date: "2026-12-25",
  status: "rest_work",
  review: [],
  from: "2026-12-25T00:00:00+02:00",
  until: "2026-12-26T00:00:00+02:00",
  worked: 7200,
  after: 0,
};
test("local rest date counts as a day and never as hourly shift OT", () => {
  assert.equal(includesDay(friday, "rest_days"), true);
  assert.equal(includesDay(friday, "extra"), false);
  assert.equal(includesDay(friday, "present"), false);
  assert.deepEqual(windowFor(friday, "all"), { from: friday.from, until: friday.until });
  assert.equal(windowFor(friday, "after"), null);
});
test("cycle includes every real calendar date across year and leap month", () => {
  assert.deepEqual(reportingMonthBounds("2027-01"), { start: "2026-12-26", end: "2027-01-25" });
  assert.equal(validRange(reportingMonthBounds("2028-03")), true);
  assert.equal(validRange({ start: "2026-02-30", end: "2026-03-25" }), false);
  assert.equal(validRange({ start: "2026-01-01", end: "2026-03-04" }), false);
  assert.equal(validRange({ start: "2026-03-25", end: "2026-02-26" }), false);
});
test("drilldowns, evidence bounds, real zero and unavailable times", () => {
  const day = {
    ...friday,
    status: "late" as const,
    start: "2026-12-25T09:00:00+02:00",
    end: "2026-12-25T17:00:00+02:00",
    after: 1800,
  };
  assert.equal(includesDay(day, "late_days"), true);
  assert.equal(includesDay({ ...day, status: "grace" }, "late_days"), false);
  assert.equal(includesDay(day, "extra"), true);
  assert.deepEqual(windowFor(day, "before"), { from: day.from, until: day.start });
  assert.deepEqual(windowFor(day, "after"), { from: day.end, until: day.until });
  assert.equal(duration(0), "0:00");
  assert.equal(duration(612000), "170:00");
  assert.equal(duration(null), "—");
});
test("only payroll viewers can open the monthly monitoring route", () => {
  assert.equal(requiredPermissionForPath("/khaliduo-monitoring"), "payroll.view");
  assert.equal(adminLoginDestination("/khaliduo-monitoring"), "/khaliduo-monitoring");
});
test("deductions isolate charged dates and keep each currency separate", () => {
  assert.equal(includesDay(friday, "deductions"), false);
  assert.equal(
    includesDay(
      {
        ...friday,
        deduction: {
          deduct_days: 0.5,
          amount: 150,
          currency: "EGP",
          threshold_minutes: 30,
          late_minutes: 45,
          reason: "Late",
          frozen: true,
        },
      },
      "deductions",
    ),
    true,
  );
  assert.equal(formatDeductions(0.5, { EGP: 150 }), "0.5 days · 150.00 EGP");
  assert.equal(formatDeductions(1, { EGP: 0, USD: 20 }), "1 day · 0.00 EGP · 20.00 USD");
});
