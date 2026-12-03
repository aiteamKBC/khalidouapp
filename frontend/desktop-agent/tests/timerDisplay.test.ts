import assert from "node:assert/strict";
import test from "node:test";

import {
  mainTimerSeconds,
  elapsedWorkdayLimit,
  paidBreakSecondsToday,
  reconciledNormalTodaySeconds,
} from "../src/timerDisplay.ts";

test("a ten-hour cached timer cannot exceed an 11am to 6:10pm workday", () => {
  const limit = elapsedWorkdayLimit({
    nowMs: Date.parse("2026-11-28T16:10:00Z"), date: "2026-11-28", timezone: "Africa/Cairo",
    sessionStartedAt: "2026-11-28T09:00:00Z", intervals: [], approvedManualSeconds: 0,
  });
  assert.equal(limit, 7 * 3600 + 600);
  assert.equal(mainTimerSeconds({ isAutomaticIdle: false, isExtraTime: false,
    currentIdleSeconds: 0, extraSeconds: 0, trackedTodaySeconds: 36000,
    paidBreakSeconds: 3600, maximumElapsedSeconds: limit }), limit);
});

test("the display bound preserves earlier sessions and approved manual time", () => {
  const limit = elapsedWorkdayLimit({
    nowMs: Date.parse("2026-11-28T16:10:00Z"), date: "2026-11-28", timezone: "Africa/Cairo",
    sessionStartedAt: "2026-11-28T15:00:00Z",
    intervals: [{started_at: "2026-11-28T08:00:00Z"}], approvedManualSeconds: 1800,
  });
  assert.equal(limit, 8 * 3600 + 600 + 1800);
});

test("a stale timeline from yesterday cannot bound today's timer", () => {
  assert.equal(elapsedWorkdayLimit({ nowMs: Date.parse("2026-11-28T16:10:00Z"),
    date: "2026-11-27", timezone: "Africa/Cairo", sessionStartedAt: null,
    intervals: [], approvedManualSeconds: 0 }), undefined);
});

test("missing or invalid historical timezone data cannot crash the display bound", () => {
  assert.equal(elapsedWorkdayLimit({ nowMs: Date.now(), date: "2026-11-29",
    timezone: "invalid/zone", sessionStartedAt: null, intervals: [], approvedManualSeconds: 0 }), undefined);
});

test("the paid-shift timer shows the full day after a same-day restart", () => {
  assert.equal(
    mainTimerSeconds({
      isAutomaticIdle: false,
      isExtraTime: false,
      currentIdleSeconds: 0,
      extraSeconds: 0,
      trackedTodaySeconds: 3 * 60 * 60 + 59 * 60,
    }),
    3 * 60 * 60 + 59 * 60,
  );
});

test("idle and overtime keep their dedicated timer values", () => {
  assert.equal(
    mainTimerSeconds({
      isAutomaticIdle: true,
      isExtraTime: false,
      currentIdleSeconds: 95,
      extraSeconds: 0,
      trackedTodaySeconds: 4 * 60 * 60,
    }),
    95,
  );
  assert.equal(
    mainTimerSeconds({
      isAutomaticIdle: false,
      isExtraTime: true,
      currentIdleSeconds: 0,
      extraSeconds: 20 * 60,
      trackedTodaySeconds: 4 * 60 * 60,
    }),
    20 * 60,
  );
});

test("the normal total catches up with today's accumulated work", () => {
  assert.equal(
    reconciledNormalTodaySeconds({
      normalSeconds: 15 * 60,
      extraSeconds: 0,
      manualApprovedSeconds: 0,
      trackedTodaySeconds: 3 * 60 * 60 + 59 * 60,
    }),
    3 * 60 * 60 + 59 * 60,
  );
});

test("overtime and approved manual time are not added to normal twice", () => {
  assert.equal(
    reconciledNormalTodaySeconds({
      normalSeconds: 3 * 60 * 60,
      extraSeconds: 30 * 60,
      manualApprovedSeconds: 15 * 60,
      trackedTodaySeconds: 3 * 60 * 60 + 45 * 60,
    }),
    3 * 60 * 60,
  );
});

test("paid break time is added to the paid-shift timer only", () => {
  const base = {
    isAutomaticIdle: false,
    isExtraTime: false,
    currentIdleSeconds: 0,
    extraSeconds: 20 * 60,
    trackedTodaySeconds: 4 * 60 * 60,
    paidBreakSeconds: 30 * 60,
  };
  assert.equal(mainTimerSeconds(base), 4 * 60 * 60 + 30 * 60);
  assert.equal(mainTimerSeconds({ ...base, isExtraTime: true }), 20 * 60);
  assert.equal(mainTimerSeconds({ ...base, isAutomaticIdle: true, currentIdleSeconds: 9 }), 9);
});

test("only paid break blocks count, and the running break grows live", () => {
  const at = (clock: string) => `2026-10-25T${clock}:00.000Z`;
  const intervals = [
    { type: "break", started_at: at("13:00"), duration_seconds: 1800, is_current: false, break_paid: true },
    { type: "break", started_at: at("14:00"), duration_seconds: 900, is_current: false, break_paid: false },
    { type: "worked", started_at: at("14:15"), duration_seconds: 7200, is_current: false, break_paid: null },
    { type: "break", started_at: at("16:30"), duration_seconds: 60, is_current: true, break_paid: true },
  ];
  const now = Date.parse(at("16:40"));
  const breakEnds = Date.parse(at("16:45"));
  assert.equal(paidBreakSecondsToday(intervals, now, breakEnds), 1800 + 600);
  // Past the end of the break the live part stops at the break end.
  assert.equal(
    paidBreakSecondsToday(intervals, Date.parse(at("16:50")), breakEnds),
    1800 + 900,
  );
  // No running break: use the durations the server sent.
  assert.equal(paidBreakSecondsToday(intervals, now, null), 1800 + 60);
});

test("idle paid from saved break minutes counts like a paid break", () => {
  const at = (clock: string) => `2026-10-25T${clock}:00.000Z`;
  const intervals = [
    { type: "idle", started_at: at("15:00"), duration_seconds: 600, is_current: false, saved_break_cover: true },
    { type: "idle", started_at: at("15:10"), duration_seconds: 300, is_current: false, saved_break_cover: false },
    { type: "idle", started_at: at("16:00"), duration_seconds: 60, is_current: true, saved_break_cover: true },
  ];
  const now = Date.parse(at("16:05"));
  // The running cover grows live until the saved minutes run out at 16:08.
  assert.equal(paidBreakSecondsToday(intervals, now, null, Date.parse(at("16:08"))), 600 + 300);
  assert.equal(
    paidBreakSecondsToday(intervals, Date.parse(at("16:20")), null, Date.parse(at("16:08"))),
    600 + 480,
  );
});

test("approved morning recovery retains paid lunch absent from the recorded timeline", () => {
  const nowMs = Date.parse("2026-12-03T15:21:33Z");
  const intervals = [
    { type: "idle", started_at: "2026-12-03T14:01:49Z", duration_seconds: 289, is_current: false, saved_break_cover: true },
    { type: "idle", started_at: "2026-12-03T14:40:33Z", duration_seconds: 102, is_current: false, saved_break_cover: true },
  ];
  // 10:00-15:07:44 recovery: 4:37:44 work and 30 minutes paid lunch.
  // Recorded afternoon work is 2:07:18; saved rest paid for 6:31 away.
  const paidRest = paidBreakSecondsToday(intervals, nowMs, null, null, 2191);
  assert.equal(paidRest, 36 * 60 + 31);
  const limit = elapsedWorkdayLimit({
    nowMs, date: "2026-12-03", timezone: "Africa/Cairo",
    sessionStartedAt: "2026-12-03T13:07:44Z", intervals,
    approvedManualSeconds: 16664,
    approvedPaidRestSeconds: 1800,
  });
  assert.equal(limit, 7 * 3600 + 21 * 60 + 33);
  assert.equal(mainTimerSeconds({
    isAutomaticIdle: false, isExtraTime: false, currentIdleSeconds: 0,
    extraSeconds: 0, trackedTodaySeconds: 16664 + 7638,
    paidBreakSeconds: paidRest, maximumElapsedSeconds: limit,
  }), 7 * 3600 + 21 * 60 + 33);
});

test("authoritative paid rest replaces timeline totals, including an explicit zero", () => {
  const intervals = [
    { type: "break", started_at: "2026-12-03T10:30:00Z", duration_seconds: 1800, is_current: false, break_paid: true },
  ];
  const nowMs = Date.parse("2026-12-03T15:00:00Z");
  assert.equal(paidBreakSecondsToday(intervals, nowMs, null, null, 1800), 1800);
  assert.equal(paidBreakSecondsToday(intervals, nowMs, null, null, 0), 0);
  assert.equal(paidBreakSecondsToday(intervals, nowMs, null), 1800);
});

test("authoritative paid rest grows only by the new seconds of the current paid row", () => {
  const intervals = [
    { type: "idle", started_at: "2026-12-03T14:00:00Z", duration_seconds: 60, is_current: true, saved_break_cover: true },
  ];
  const nowMs = Date.parse("2026-12-03T14:03:00Z");
  const coverEnd = Date.parse("2026-12-03T14:05:00Z");
  // Server total already includes the first minute of this row.
  assert.equal(paidBreakSecondsToday(intervals, nowMs, null, coverEnd, 1860), 1980);
});
