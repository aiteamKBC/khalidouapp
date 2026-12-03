export function mainTimerSeconds(options: {
  isAutomaticIdle: boolean;
  isExtraTime: boolean;
  currentIdleSeconds: number;
  extraSeconds: number;
  trackedTodaySeconds: number;
  // Paid scheduled-break time spent away; payroll pays it, so the paid-shift
  // timer counts it too. Work during a break is already in trackedTodaySeconds.
  paidBreakSeconds?: number;
  maximumElapsedSeconds?: number;
}) {
  if (options.isAutomaticIdle) {
    return Math.max(0, options.currentIdleSeconds);
  }
  if (options.isExtraTime) {
    return Math.min(Math.max(0, options.extraSeconds), options.maximumElapsedSeconds ?? Infinity);
  }
  return Math.min(
    Math.max(0, options.trackedTodaySeconds) +
    Math.max(0, options.paidBreakSeconds ?? 0),
    options.maximumElapsedSeconds ?? Infinity,
  );
}

// A cached total is never proof of time before today's first known session.
// This bounds display only; it does not change the session ledger or payroll.
export function elapsedWorkdayLimit(options: {
  nowMs: number;
  date: string | null;
  timezone: string;
  sessionStartedAt: string | null;
  intervals: Array<{ started_at: string }>;
  approvedManualSeconds: number;
  // Approved rest missing from the recorded span after a manual recovery.
  approvedPaidRestSeconds?: number;
}): number | undefined {
  if (!options.date || !Number.isFinite(options.nowMs)) return undefined;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: options.timezone, year: "numeric", month: "2-digit", day: "2-digit",
    });
  } catch { return undefined; }
  const dateKey = (ms: number) => {
    const parts = formatter.formatToParts(new Date(ms));
    return ["year", "month", "day"].map(key => parts.find(p => p.type === key)?.value).join("-");
  };
  if (dateKey(options.nowMs) !== options.date) return undefined;
  const starts = [options.sessionStartedAt, ...options.intervals.map(i => i.started_at)]
    .filter((value): value is string => Boolean(value))
    .map(Date.parse)
    .filter(ms => Number.isFinite(ms) && ms <= options.nowMs && dateKey(ms) === options.date);
  if (!starts.length) return undefined;
  return Math.max(0, Math.floor((options.nowMs - Math.min(...starts)) / 1000)) +
    Math.max(0, options.approvedManualSeconds) +
    Math.max(0, options.approvedPaidRestSeconds ?? 0);
}

type BreakTimelineInterval = {
  type: string;
  started_at: string;
  duration_seconds: number;
  is_current: boolean;
  break_paid?: boolean | null;
  saved_break_cover?: boolean;
};

/**
 * Paid break time in today's timeline: paid scheduled breaks and idle paid from
 * saved break minutes. The current row keeps growing between timeline
 * refreshes, up to the end of the break (or of the saved minutes) running now;
 * after that the next refresh turns the rest of the absence into idle.
 */
export function paidBreakSecondsToday(
  intervals: BreakTimelineInterval[],
  nowMs: number,
  runningBreakEndsAtMs: number | null,
  savedBreakEndsAtMs: number | null = null,
  authoritativePaidRestSeconds?: number,
) {
  let total = 0;
  let snapshotTotal = 0;
  for (const interval of intervals) {
    const paidBreak = interval.type === "break" && interval.break_paid === true;
    const savedBreak = interval.type === "idle" && interval.saved_break_cover === true;
    if (!paidBreak && !savedBreak) continue;
    let seconds = Math.max(0, interval.duration_seconds);
    snapshotTotal += seconds;
    const startedAtMs = Date.parse(interval.started_at);
    const liveUntilMs = paidBreak ? runningBreakEndsAtMs : savedBreakEndsAtMs;
    if (interval.is_current && liveUntilMs !== null && Number.isFinite(startedAtMs)) {
      const liveSeconds = Math.floor(
        (Math.min(nowMs, liveUntilMs) - startedAtMs) / 1000,
      );
      seconds = Math.max(seconds, liveSeconds);
    }
    total += seconds;
  }
  // The attendance projection also knows about approved rest outside recorded
  // sessions. Replace the snapshot total; add only growth since that snapshot.
  // An explicit zero stays zero rather than falling back to older intervals.
  if (authoritativePaidRestSeconds !== undefined && Number.isFinite(authoritativePaidRestSeconds)) {
    return Math.max(0, authoritativePaidRestSeconds) + Math.max(0, total - snapshotTotal);
  }
  return total;
}

export function reconciledNormalTodaySeconds(options: {
  normalSeconds: number;
  extraSeconds: number;
  manualApprovedSeconds: number;
  trackedTodaySeconds: number;
}) {
  const trackedNormalSeconds = Math.max(
    0,
    options.trackedTodaySeconds -
      Math.max(0, options.extraSeconds) -
      Math.max(0, options.manualApprovedSeconds),
  );
  return Math.max(0, options.normalSeconds, trackedNormalSeconds);
}
