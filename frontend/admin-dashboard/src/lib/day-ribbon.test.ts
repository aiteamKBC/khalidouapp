import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDayRibbon,
  ribbonStateAt,
  ribbonKind,
  ribbonTime,
} from "../features/employee-workspace/model/day-ribbon.ts";
import type { WorkdayTimeline, WorkdayInterval } from "../types/index.ts";

function day(intervals: WorkdayInterval[] = []): WorkdayTimeline {
  return {
    date: "2026-11-29",
    timezone: "Africa/Cairo",
    dayStartedAt: "2026-11-28T22:00:00Z",
    dayEndedAt: "2026-11-29T22:00:00Z",
    isRunning: false,
    continuedFromPreviousDay: false,
    workedSeconds: 0,
    idleSeconds: 0,
    lockedSeconds: 0,
    sleepingSeconds: 0,
    untrackedSeconds: 0,
    breakSeconds: 0,
    manualSeconds: 0,
    approvedLeave: false,
    leaveSeconds: 0,
    intervals,
  };
}
const interval = (
  from: string,
  to: string,
  extra: Partial<WorkdayInterval> = {},
): WorkdayInterval => ({
  type: "worked",
  startedAt: from,
  endedAt: to,
  durationSeconds: (Date.parse(to) - Date.parse(from)) / 1000,
  isCurrent: false,
  ...extra,
});
test("24-hour ribbon preserves the exact overnight-ticket gap without calling it idle", () => {
  const timeline = day([
    interval("2026-11-29T07:00Z", "2026-11-29T15:00Z"),
    interval("2026-11-29T20:13Z", "2026-11-29T20:43Z", { workCategory: "extra" }),
  ]);
  const model = buildDayRibbon(timeline, {
    shiftStart: "2026-11-29T07:00Z",
    shiftEnd: "2026-11-29T15:00Z",
  })!;
  assert.equal(model.segments.length, 2);
  assert.equal(model.shift!.left, 37.5);
  assert.ok(Math.abs(model.shift!.width - 100 / 3) < 1e-9);
  assert.equal(model.segments[1].seconds, 1800);
  assert.equal(model.segments[1].kind, "overtime");
  assert.equal(
    ribbonStateAt(model.segments, Date.parse("2026-11-29T18:00Z"), model.through),
    "No recorded activity",
  );
  assert.equal(ribbonTime(model.segments[1].start, timeline.timezone), "22:13");
  assert.equal(timeline.intervals.length, 2);
});
test("ribbon keeps paid rest and work during a paid break distinct", () => {
  const base = interval("2026-11-29T10:00Z", "2026-11-29T10:30Z", {
    type: "break",
    breakPaid: true,
    paidRest: true,
  });
  assert.equal(ribbonKind(base), "paid_break");
  assert.equal(
    ribbonKind({ ...base, type: "worked", paidRest: false, workCategory: "break_work" }),
    "working_break",
  );
  assert.equal(
    ribbonKind({ ...base, type: "idle", paidRest: false, breakPaid: false, savedBreakCover: true }),
    "paid_break",
  );
  assert.equal(ribbonKind({ ...base, breakPaid: false, paidRest: false }), "break");
});
for (const [hours, start, end] of [
  [23, "2026-04-23T22:00Z", "2026-04-24T21:00Z"],
  [25, "2026-10-28T21:00Z", "2026-10-29T22:00Z"],
] as const) {
  test(`ribbon positions a Cairo ${hours}-hour DST day using server bounds`, () => {
    const timeline = { ...day(), dayStartedAt: start, dayEndedAt: end };
    const model = buildDayRibbon(timeline, {})!;
    assert.equal(model.span, hours * 3_600_000);
    assert.equal(model.percent(Date.parse(start)), 0);
    assert.equal(model.percent(Date.parse(end)), 100);
    assert.equal(model.percent(Date.parse(start) + model.span / 2), 50);
    assert.equal(model.ticks.at(-1)!.label, "24:00");
  });
}
test("ribbon clips midnight and future evidence without extrapolating a running session", () => {
  const timeline = day([
    interval("2026-11-28T21:30Z", "2026-11-28T22:30Z"),
    interval("2026-11-29T08:00Z", "2026-11-29T10:00Z", { isCurrent: true }),
  ]);
  const model = buildDayRibbon(timeline, { observedAt: "2026-11-29T09:00Z" })!;
  assert.deepEqual(
    model.segments.map((s) => s.seconds),
    [1800, 3600],
  );
  assert.equal(
    ribbonStateAt(model.segments, Date.parse("2026-11-29T09:00Z"), model.through),
    "No observation yet",
  );
  assert.equal(timeline.intervals[1].durationSeconds, 7200);
});
test("ribbon refuses incomplete day bounds and invalid intervals", () => {
  assert.equal(buildDayRibbon({ ...day(), dayStartedAt: undefined }, {}), null);
  assert.equal(buildDayRibbon({ ...day(), dayEndedAt: day().dayStartedAt }, {}), null);
  assert.equal(buildDayRibbon({ ...day(), dayEndedAt: "broken" }, {}), null);
  const model = buildDayRibbon(
    day([
      interval("broken", "2026-11-29T10:00Z"),
      interval("2026-11-29T10:00Z", "2026-11-29T09:00Z"),
    ]),
    {},
  )!;
  assert.equal(model.segments.length, 0);
});
test("work on one computer remains visible when the second computer is locked", () => {
  const model = buildDayRibbon(
    day([
      interval("2026-11-29T09:00Z", "2026-11-29T10:00Z", { type: "locked" }),
      interval("2026-11-29T09:30Z", "2026-11-29T09:45Z"),
    ]),
    {},
  )!;
  assert.equal(
    ribbonStateAt(model.segments, Date.parse("2026-11-29T09:35Z"), model.through),
    "Working",
  );
  assert.equal(
    ribbonStateAt(model.segments, Date.parse("2026-11-29T09:50Z"), model.through),
    "Screen locked",
  );
});
test("an open interval shows only its recorded seconds, without inventing live work", () => {
  const timeline = day([
    interval("2026-11-29T09:00Z", "2026-11-29T09:01:30Z", { endedAt: undefined, isCurrent: true }),
  ]);
  const model = buildDayRibbon(timeline, { observedAt: "2026-11-29T09:05Z" })!;
  assert.equal(model.segments.length, 1);
  assert.equal(model.segments[0].seconds, 90);
  assert.equal(model.segments[0].end, Date.parse("2026-11-29T09:01:30Z"));
  assert.equal(
    ribbonStateAt(model.segments, Date.parse("2026-11-29T09:03Z"), model.through),
    "No recorded activity",
  );
});
