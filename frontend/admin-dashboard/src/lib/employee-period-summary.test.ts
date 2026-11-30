import assert from "node:assert/strict";
import test from "node:test";
import { employeePeriodTotals } from "./employee-period-summary.ts";

const row = (date: string, seconds: number, employeeId = "a") => ({
  employeeId,
  date,
  totalMinutes: Math.round(seconds / 60),
  activeMinutes: Math.round(seconds / 60),
  idleMinutes: 0,
  totalSeconds: seconds,
  activeSeconds: seconds,
  idleSeconds: 0,
  points: 0,
  screenshotCount: 0,
});

test("employee period zeroes stay authoritative across the 26th reporting boundary", () => {
  const totals = employeePeriodTotals(
    [row("2026-11-25", 300), row("2026-11-26", 0)],
    "a",
    "2026-11-26",
    "2026-11-23",
  );
  assert.equal(totals.today.totalSeconds, 0);
  assert.equal(totals.week.totalSeconds, 300);
  assert.equal(totals.month.totalSeconds, 0);
});

test("employee periods aggregate raw seconds before displaying rounded daily minutes", () => {
  const totals = employeePeriodTotals(
    [row("2026-11-26", 30), row("2026-11-27", 30)],
    "a",
    "2026-11-27",
    "2026-11-23",
  );
  assert.equal(totals.month.activeSeconds, 60);
});

test("employee period totals exclude another employee, future dates and outside reporting days", () => {
  const totals = employeePeriodTotals(
    [
      row("2026-11-27", 120),
      row("2026-11-27", 6000, "b"),
      row("2026-11-28", 6000),
      row("2026-11-22", 6000),
    ],
    "a",
    "2026-11-27",
    "2026-11-23",
  );
  assert.equal(totals.today.totalSeconds, 120);
  assert.equal(totals.week.totalSeconds, 120);
  assert.equal(totals.month.totalSeconds, 120);
});

test("an empty authoritative employee period is zero without an unrelated live-counter fallback", () => {
  const totals = employeePeriodTotals([], "a", "2026-11-26", "2026-11-23");
  assert.deepEqual(totals.today, {
    totalSeconds: 0,
    activeSeconds: 0,
    idleSeconds: 0,
    points: 0,
    screenshots: 0,
  });
});
