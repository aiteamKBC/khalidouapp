// Pure timer math for the exam station. The server owns the deadline; the
// device only measures elapsed time with a monotonic clock between server
// replies, so a wrong or changed wall clock cannot add or remove time.

export type ClockAnchor = {
  /** Server time (epoch ms) reported in the last reply. */
  serverMs: number;
  /** Monotonic reading (performance.now) when that reply arrived. */
  monotonicMs: number;
};

export type TimerTone = "calm" | "warn" | "critical" | "over";
export type TimerMilestone = "15m" | "5m" | "1m" | "over";

const parse = (iso: string | null | undefined) => {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
};

/** Anchor the device to a server reply. Returns null for an unusable time. */
export function anchorFromServer(serverTimeIso: string, monotonicMs: number): ClockAnchor | null {
  const serverMs = parse(serverTimeIso);
  return Number.isFinite(serverMs) ? { serverMs, monotonicMs } : null;
}

/** Best estimate of the server's current time. */
export function serverNow(anchor: ClockAnchor, monotonicMs: number): number {
  // A monotonic clock never goes backwards; clamp in case of a bad reading.
  return anchor.serverMs + Math.max(0, monotonicMs - anchor.monotonicMs);
}

/** Milliseconds left before the server deadline (0 when passed, null when unknown). */
export function remainingMs(
  deadlineIso: string | null | undefined,
  anchor: ClockAnchor | null,
  monotonicMs: number,
): number | null {
  const deadline = parse(deadlineIso);
  if (!anchor || !Number.isFinite(deadline)) return null;
  return Math.max(0, deadline - serverNow(anchor, monotonicMs));
}

/** "42:07" under an hour, "1:02:05" above. Rounds up so 0:00 means time is up. */
export function formatCountdown(ms: number | null): string {
  if (ms === null) return "--:--";
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${ss}` : `${minutes}:${ss}`;
}

export function timerTone(ms: number | null): TimerTone {
  if (ms === null) return "calm";
  if (ms <= 0) return "over";
  if (ms <= 60_000) return "critical";
  if (ms <= 5 * 60_000) return "warn";
  return "calm";
}

const MILESTONES: { at: number; name: TimerMilestone }[] = [
  { at: 15 * 60_000, name: "15m" },
  { at: 5 * 60_000, name: "5m" },
  { at: 60_000, name: "1m" },
  { at: 0, name: "over" },
];

/**
 * The milestone crossed between two readings, for a screen-reader
 * announcement. Only fires once per crossing, never every second.
 */
export function crossedMilestone(previousMs: number | null, currentMs: number | null) {
  if (previousMs === null || currentMs === null) return null;
  let crossed: TimerMilestone | null = null;
  for (const milestone of MILESTONES) {
    const passed =
      milestone.name === "over"
        ? previousMs > 0 && currentMs <= 0
        : previousMs > milestone.at && currentMs <= milestone.at;
    if (passed) crossed = milestone.name;
  }
  return crossed;
}

export function milestoneMessage(milestone: TimerMilestone): string {
  switch (milestone) {
    case "15m":
      return "15 minutes left.";
    case "5m":
      return "5 minutes left.";
    case "1m":
      return "1 minute left.";
    case "over":
      return "Time is up.";
  }
}

/** Spoken form of the remaining time for the timer's accessible label. */
export function spokenRemaining(ms: number | null): string {
  if (ms === null) return "Time remaining unknown";
  const minutes = Math.ceil(Math.max(0, ms) / 60_000);
  if (minutes <= 0) return "Time is up";
  return minutes === 1 ? "Less than 1 minute left" : `About ${minutes} minutes left`;
}
