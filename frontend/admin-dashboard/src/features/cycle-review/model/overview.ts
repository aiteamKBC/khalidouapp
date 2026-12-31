import type { Day } from "./ledger";

export type Observation = Omit<Day, "deduction">;
export type Mode = "overview" | "fingerprints" | "tracker";
export type Focus = "all" | "punched" | "arrival" | "tracker" | "check";
export const reasons = {
  missing: "Tracker only",
  inactive: "Punch only",
  gap: "Gap over 30 min",
  single: "One punch on a past day",
} as const;
export const attention = { ...reasons, check: "Check source differences" };
export type Check = keyof typeof reasons;
export type Choice =
  "all" | "punched" | "arrival" | "tracker" | "check" | Check | "present" | "absent" | "leave";
export const choices = {
  all: "All employees",
  punched: "With punches",
  arrival: "Late by fingerprint",
  tracker: "Late by tracker",
  ...attention,
  present: "Tracker present",
  absent: "Tracker absent",
  leave: "On leave",
} satisfies Record<Choice, string>;
function seconds(clock: string) {
  const [h, m, s] = clock.split(":").map(Number);
  return h * 3600 + m * 60 + s;
}

// Terminal dates are Cairo wall dates. Don't compare two clocks from different zones.
export function difference(day: Observation) {
  const first = day.arrival?.times[0];
  if (!first || !day.first || day.zone !== "Africa/Cairo" || !day.first.startsWith(day.date + "T"))
    return null;
  const value = seconds(day.first.slice(11, 19)) - seconds(first);
  return Number.isFinite(value) ? value : null;
}

export function checks(day: Observation, today: string): Check[] {
  const arrival = day.arrival;
  if (!arrival || day.date > today || day.status === "outside") return [];
  const flags: Check[] = [];
  if (arrival.status === "No punch" && day.first) flags.push("missing");
  if (arrival.times.length && !day.first) flags.push("inactive");
  if (Math.abs(difference(day) ?? 0) > 1800) flags.push("gap");
  if (day.date < today && arrival.times.length === 1) flags.push("single");
  return flags;
}

export function matchFocus(day: Observation, focus: Focus, today: string) {
  switch (focus) {
    case "punched":
      return !!day.arrival?.times.length;
    case "arrival":
      return day.arrival?.status === "Late";
    case "tracker":
      return day.status === "late";
    case "check":
      return checks(day, today).length > 0;
    default:
      return true;
  }
}

export function overview(days: Observation[], today: string) {
  const result = {
    punched: 0,
    arrival: 0,
    tracker: 0,
    check: 0,
    missing: 0,
    inactive: 0,
    gap: 0,
    single: 0,
    taps: 0,
    raw: 0,
    late: 0,
    trackerLate: 0,
    grace: 0,
    onTime: 0,
    measured: 0,
  };
  for (const day of days) {
    const a = day.arrival;
    if (day.status === "late") {
      result.tracker++;
      result.trackerLate += day.late ?? 0;
    }
    if (!a) continue;
    if (a.times.length) result.punched++;
    if (a.raw != null) result.measured++;
    result.taps += a.times.length;
    if (a.status === "Late") result.arrival++;
    if (a.status === "Grace") result.grace++;
    if (a.status === "On time") result.onTime++;
    result.raw += a.raw ?? 0;
    result.late += a.late ?? 0;
    const flags = checks(day, today);
    if (flags.length) result.check++;
    for (const flag of flags) result[flag]++;
  }
  return result;
}
export type Overview = ReturnType<typeof overview>;
