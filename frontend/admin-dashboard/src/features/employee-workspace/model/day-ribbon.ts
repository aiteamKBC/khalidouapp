import type { WorkdayInterval, WorkdayTimeline } from "@/types";
import { rowLabel } from "../../../lib/task-label.ts";

export type RibbonKind =
  | "worked"
  | "overtime"
  | "working_break"
  | "paid_break"
  | "break"
  | "idle"
  | "locked"
  | "sleeping"
  | "untracked"
  | "manual";
export type RibbonSegment = {
  key: string;
  kind: RibbonKind;
  start: number;
  end: number;
  left: number;
  width: number;
  seconds: number;
  task?: string;
  current: boolean;
};
export const ribbonLabels: Record<RibbonKind, string> = {
  worked: "Working",
  overtime: "Recorded overtime",
  working_break: "Working during break",
  paid_break: "Paid break",
  break: "Break",
  idle: "Idle",
  locked: "Screen locked",
  sleeping: "Computer asleep",
  untracked: "Missing tracking",
  manual: "Approved manual time",
};

function timestamp(value: string | undefined | null) {
  return value ? Date.parse(value) : NaN;
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

export function ribbonTime(at: number, timezone: string, seconds = false) {
  if (!Number.isFinite(at)) return "—";
  const key = `${timezone}:${seconds}`;
  const existing = clockFormatters.get(key);
  if (existing) return existing.format(at);
  const options: Intl.DateTimeFormatOptions = {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(seconds ? { second: "2-digit" } : {}),
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-GB", options);
  } catch {
    formatter = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
  }
  if (clockFormatters.size >= 32) clockFormatters.delete(clockFormatters.keys().next().value!);
  clockFormatters.set(key, formatter);
  return formatter.format(at);
}

export function ribbonKind(interval: WorkdayInterval): RibbonKind {
  if (
    interval.paidRest ||
    (interval.type === "idle" && interval.savedBreakCover) ||
    (interval.type === "break" && interval.breakPaid)
  )
    return "paid_break";
  if (interval.type === "worked" && interval.workCategory === "extra") return "overtime";
  if (interval.type === "worked" && interval.workCategory === "break_work") return "working_break";
  return interval.type;
}

/** Positions evidence on actual local-midnight bounds; never invents idle in gaps. */
export function buildDayRibbon(
  timeline: WorkdayTimeline,
  options: {
    shiftStart?: string | null;
    shiftEnd?: string | null;
    observedAt?: string;
    language?: "en" | "ar";
  },
) {
  const start = timestamp(timeline.dayStartedAt),
    end = timestamp(timeline.dayEndedAt);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    end - start > 27 * 3_600_000
  )
    return null;
  const span = end - start;
  const observed = timestamp(options.observedAt);
  const through = Number.isFinite(observed) ? Math.max(start, Math.min(end, observed)) : end;
  const percent = (at: number) => Math.max(0, Math.min(100, ((at - start) / span) * 100));
  const segments: RibbonSegment[] = [];
  for (const [index, interval] of timeline.intervals.entries()) {
    const from = Math.max(start, timestamp(interval.startedAt));
    const recordedEnd = interval.endedAt
      ? timestamp(interval.endedAt)
      : timestamp(interval.startedAt) + Math.max(0, interval.durationSeconds) * 1000;
    const to = Math.min(end, through, recordedEnd);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
    segments.push({
      key: `${interval.sessionId || "day"}-${from}-${index}`,
      kind: ribbonKind(interval),
      start: from,
      end: to,
      left: percent(from),
      width: percent(to) - percent(from),
      seconds: (to - from) / 1000,
      task: rowLabel(interval, options.language),
      current: interval.isCurrent,
    });
  }
  const shiftFrom = timestamp(options.shiftStart),
    shiftTo = timestamp(options.shiftEnd);
  const shift =
    Number.isFinite(shiftFrom) &&
    Number.isFinite(shiftTo) &&
    shiftTo > shiftFrom &&
    shiftTo > start &&
    shiftFrom < end
      ? {
          left: percent(shiftFrom),
          width: percent(shiftTo) - percent(shiftFrom),
          start: shiftFrom,
          end: shiftTo,
        }
      : null;
  const ticks = [];
  for (let at = start; at < end; at += 2 * 3_600_000)
    ticks.push({ at, left: percent(at), label: ribbonTime(at, timeline.timezone) });
  ticks.push({ at: end, left: 100, label: "24:00" });
  return { start, end, span, through, percent, segments, shift, ticks };
}

export function ribbonStateAt(segments: RibbonSegment[], at: number, through: number) {
  if (at >= through) return "No observation yet";
  const matching = segments.filter((segment) => segment.start <= at && at < segment.end);
  // Concurrent computers may overlap: actual work must remain visible above a
  // locked/idle second computer. The underlying seconds are never recomputed.
  const priority: RibbonKind[] = [
    "worked",
    "overtime",
    "working_break",
    "manual",
    "paid_break",
    "break",
    "idle",
    "locked",
    "sleeping",
    "untracked",
  ];
  matching.sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind));
  return matching[0] ? ribbonLabels[matching[0].kind] : "No recorded activity";
}
