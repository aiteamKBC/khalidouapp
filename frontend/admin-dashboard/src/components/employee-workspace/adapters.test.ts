import assert from "node:assert/strict";
import test from "node:test";
import type { PortalPeriod, PortalSummary, PortalTask } from "@/api/employee-portal";
import { mapAttendance, mapRequests, mapSummaries, mapTask, notificationText } from "./adapters.ts";
import { countedSeconds } from "./model.ts";
import { activityData, activityDays } from "./activity-data.ts";
import {
  reportingPeriod,
  reportingMonth,
  reportingMonthBounds,
} from "../../lib/reporting-period.ts";
import { workingDaysBetween } from "./format.ts";

const period: PortalPeriod = {
  active_seconds: 5400,
  tracked_active_seconds: 3600,
  manual_approved_seconds: 1800,
  manual_pending_seconds: 900,
  manual_rejected_seconds: 600,
  idle_seconds: 300,
  tracked_seconds: 5700,
  adjustment_seconds: 1800,
  deducted_seconds: 0,
  screenshot_count: 4,
  points: 1.5,
};
const summary: PortalSummary = {
  today: period,
  week: period,
  month: period,
  days: [],
  points_rule: "approved active work",
  todayTimeline: {
    date: "2026-10-25",
    timezone: "Africa/Cairo",
    isRunning: false,
    continuedFromPreviousDay: false,
    workedSeconds: 3600,
    idleSeconds: 300,
    lockedSeconds: 0,
    sleepingSeconds: 0,
    untrackedSeconds: 0,
    breakSeconds: 0,
    manualSeconds: 1800,
    approvedLeave: false,
    leaveSeconds: 0,
    intervals: [],
  },
  daily_attendance: {
    status: "missing",
    is_running: false,
    normal_worked_seconds: 3600,
    paid_break_seconds: 0,
    idle_seconds: 300,
    raw_late_seconds: 600,
    deductible_late_seconds: 0,
    early_leave_seconds: 0,
    recorded_overtime_seconds: 900,
    approved_overtime_seconds: 0,
    total_payable_seconds: 5400,
  },
};

test("counted time excludes idle, pending and rejected minutes without counting approved time twice", () => {
  const today = mapSummaries(summary, undefined, new Date(2026, 9, 25))[0];
  assert.equal(countedSeconds(today.breakdown), 5400);
  assert.equal(today.breakdown.manualPendingSeconds, 900);
  assert.equal(today.breakdown.manualTotalSeconds, 3300);
  assert.equal(today.breakdown.targetSeconds, 0);
  assert.equal(today.breakdown.sessions, null);
});

test("a missing sign-out never invents a running session or approved overtime", () => {
  const attendance = mapAttendance(summary);
  assert.equal(attendance.status, "not-started");
  assert.deepEqual(attendance.sessions, []);
  assert.equal(attendance.signOut, null);
  assert.equal(attendance.overtimeSeconds, 0);
  assert.equal(attendance.payableSeconds, 5400);
});

test("historical attendance uses that day's recorded schedule and employee timezone", () => {
  const attendance = mapAttendance(
    {
      ...summary,
      daily_attendance: {
        ...summary.daily_attendance,
        timezone: "Africa/Cairo",
        scheduled_start_at: "2026-11-20T07:00:00Z",
        scheduled_end_at: "2026-11-20T15:00:00Z",
      },
    },
    { shift_start: "10:00", shift_end: "18:00", overtime_enabled: false },
  );
  assert.equal(attendance.shiftStart, "09:00");
  assert.equal(attendance.shiftEnd, "17:00");
  assert.equal(attendance.timezone, "Africa/Cairo");
});

test("holiday estimates follow the employee's assigned days, including Sunday", () => {
  assert.equal(workingDaysBetween("2026-10-25", "2026-10-25", [6, 0, 1, 2, 3]), 1);
  assert.equal(workingDaysBetween("2026-10-23", "2026-10-24", [6, 0, 1, 2, 3]), 0);
});

test("task approval and edit permissions come from the server workflow", () => {
  const task: PortalTask = {
    id: "task",
    name: "Review",
    project_name: "Project",
    team_name: "Team",
    project_id: "p",
    stage: "ready_for_review",
    priority: "high",
    can_update_stage: false,
    active_seconds: 3600,
    idle_seconds: 600,
    tracked_seconds: 4200,
  };
  assert.equal(mapTask(task).approval, "Pending");
  assert.equal(mapTask(task).status, "In review");
  assert.equal(mapTask(task).canUpdateStatus, false);
  assert.equal(mapTask(task).workedSeconds, 3600);
  assert.equal(mapTask({ ...task, stage: "new_requests" }).approval, "Pending");
});

test("a pending manual claim is never labelled as counted", () => {
  const [request] = mapRequests([
    {
      id: "r",
      requested_date: "2026-10-25",
      requested_minutes: 30,
      reason: "Client meeting",
      status: "pending",
      created_at: "2026-10-25T10:00:00Z",
    },
  ]);
  assert.equal(request.counted, false);
  assert.equal(request.status, "Pending");
});

test("reporting months roll over on the 26th across year and leap boundaries", () => {
  assert.deepEqual(reportingPeriod("2026-11-25"), { start: "2026-10-26", end: "2026-11-25" });
  assert.deepEqual(reportingPeriod("2026-11-26"), { start: "2026-11-26", end: "2026-12-25" });
  assert.equal(reportingMonth("2026-12-26"), "2027-01");
  assert.deepEqual(reportingMonthBounds("2027-01"), { start: "2026-12-26", end: "2027-01-25" });
  assert.deepEqual(reportingPeriod("2028-02-29"), { start: "2028-02-26", end: "2028-03-25" });
});

test("paid breaks count once while approved manual minutes stay separate", () => {
  const withRest = { ...summary, today: { ...period, paid_rest_seconds: 1200 } };
  const today = mapSummaries(withRest)[0];
  assert.equal(today.breakdown.paidBreakSeconds, 1200);
  assert.equal(today.breakdown.workedSeconds, 3600);
  assert.equal(countedSeconds(today.breakdown), 6600);
});

test("monthly targets include working days from the 26th through the 25th in employee timezone", () => {
  const withBounds = { ...summary, month_start: "2026-09-26", month_end: "2026-10-25" };
  const month = mapSummaries(
    withBounds,
    { overtime_enabled: false, required_daily_minutes: 480, working_days: [0, 1, 2, 3, 4] },
    new Date(2026, 10, 1),
  )[2];
  assert.equal(month.range, "26 Sept – 25 Oct");
  assert.equal(month.breakdown.targetSeconds, 20 * 8 * 3600);
});

test("month activity includes the previous calendar month and excludes the earlier cycle", () => {
  const day = (date: string, paidRest = 0) => ({
    date,
    active_seconds: 3600,
    idle_seconds: 60,
    adjustment_seconds: 0,
    payable_seconds: 3600 + paidRest,
    screenshot_count: 0,
    paid_rest_seconds: paidRest,
  });
  const data = activityData(
    { ...summary, days: [day("2026-09-25"), day("2026-09-26", 1800), day("2026-10-25")] },
    "month",
  );
  assert.deepEqual(
    data.map((item) => item.label),
    ["09-26", "10-25"],
  );
  assert.equal(data[0].worked, 1.5);
  assert.equal(data[0].paidBreak, 0.5);
});

test("hourly activity counts paid rest once and excludes it from idle", () => {
  const interval = (
    type: "worked" | "break" | "idle",
    start: string,
    seconds: number,
    paidRest = false,
  ) => ({
    type,
    startedAt: `2026-10-25T${start}:00Z`,
    durationSeconds: seconds,
    isCurrent: false,
    paidRest,
  });
  const data = activityData(
    {
      ...summary,
      todayTimeline: {
        ...summary.todayTimeline,
        intervals: [
          interval("worked", "09:00", 3600),
          interval("break", "10:00", 1800, true),
          interval("idle", "10:30", 600, true),
          interval("idle", "10:40", 1200),
          interval("break", "11:00", 900, false),
        ],
      },
    },
    "today",
  );
  const total = (key: "worked" | "paidBreak" | "idle") =>
    data.reduce((sum, item) => sum + item[key], 0);
  assert.equal(total("worked"), 1 + 2 / 3);
  assert.equal(total("paidBreak"), 2 / 3);
  assert.equal(total("idle"), 1 / 3);
});

test("daily details list empty days and include paid breaks once in the reporting cycle", () => {
  const rows = activityDays(
    {
      ...summary,
      todayTimeline: { ...summary.todayTimeline, date: "2026-11-28" },
      month_start: "2026-11-26",
      month_end: "2026-12-25",
      days: [
        {
          date: "2026-11-27",
          active_seconds: 5400,
          idle_seconds: 300,
          paid_rest_seconds: 1800,
          adjustment_seconds: 900,
          payable_seconds: 7200,
          screenshot_count: 3,
        },
      ],
    },
    "month",
  );
  assert.deepEqual(
    rows.map((row) => row.date),
    ["2026-11-26", "2026-11-27", "2026-11-28"],
  );
  assert.equal(rows[0].counted, 0);
  assert.equal(rows[1].counted, 7200);
  assert.equal(rows[1].paidBreak, 1800);
  assert.equal(rows[1].manual, 900);
  assert.equal(rows[1].screenshots, 3);
});

test("weekly daily details include days before the reporting month boundary", () => {
  const rows = activityDays(
    {
      ...summary,
      todayTimeline: { ...summary.todayTimeline, date: "2026-11-28" },
      month_start: "2026-11-26",
      month_end: "2026-12-25",
      days: [],
    },
    "week",
  );
  assert.equal(rows[0].date, "2026-11-23");
  assert.equal(rows.length, 6);
  assert.equal(rows[5].date, "2026-11-28");
});

test("a notification is Arabic only when the server sent both Arabic texts", () => {
  const item = {
    title: "You won",
    message: "Start when ready",
    title_ar: "فزت",
    message_ar: "ابدأ",
  };
  assert.deepEqual(notificationText(item, "ar"), { title: "فزت", body: "ابدأ", arabic: true });
  assert.equal(notificationText(item, "en").title, "You won");
  assert.equal(notificationText({ ...item, message_ar: null }, "ar").title, "You won");
  assert.equal(notificationText({ title: "Old", message: "Kind" }, "ar").arabic, false);
});
