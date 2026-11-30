import assert from "node:assert/strict";
import test from "node:test";
import { buildReport } from "../features/reports/model/report.ts";
import type { Team } from "../types/index.ts";

const employee = {
  employeeId: "a",
  name: "A",
  activeSeconds: 600,
  idleSeconds: 180,
  totalSeconds: 780,
};
test("report charts and CSV retain thirteen minutes as original seconds and fractional hours", () => {
  const report = buildReport({ total_tracked_seconds: 780, screenshots: 2 }, [], [employee]);
  assert.equal(report.totalSeconds, 780);
  assert.equal(report.activeSeconds, 600);
  assert.equal(report.idleSeconds, 180);
  assert.equal(report.byEmployee[0].tracked_seconds, 780);
  assert.equal(report.byEmployee[0].hours, 780 / 3600);
});
test("report team membership counts an employee once while preserving subminute activity", () => {
  const report = buildReport(
    { total_tracked_seconds: 30, screenshots: 0 },
    [{ name: "Team", employeeIds: ["a", "a"] } as Team],
    [{ ...employee, activeSeconds: 30, idleSeconds: 0, totalSeconds: 30 }],
  );
  assert.equal(report.byTeam[0].hours, 30 / 3600);
  assert.equal(report.totalHours, 30 / 3600);
});
test("a successfully loaded empty report remains a real zero", () => {
  const report = buildReport({ total_tracked_seconds: 0, screenshots: 0 }, [], []);
  assert.equal(report.totalSeconds, 0);
  assert.equal(report.activeSeconds, 0);
  assert.equal(report.idleSeconds, 0);
  assert.deepEqual(report.byEmployee, []);
});
