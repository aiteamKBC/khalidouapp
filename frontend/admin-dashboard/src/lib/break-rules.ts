// Breaks run at fixed clock times set on the Breaks page. Older data may still
// carry an "anchor" field from when breaks followed the prayer times.

export type BreakAnchor = "fixed" | "dhuhr" | "asr";

export type FixedBreak = {
  name: string;
  start_time: string;
  end_time: string;
  minutes: number;
  paid: boolean;
};

/** Keep the configured list intact, including an intentionally empty schedule. */
export function fixedBreakDrafts(rules: FixedBreak[]): FixedBreak[] {
  return rules.map((rule) => {
    const window = breakWindow(rule);
    if (!window) throw new Error("The company break needs a start and end time.");
    return {
      name: rule.name,
      minutes: rule.minutes,
      paid: rule.paid,
      start_time: window.start,
      end_time: window.end,
    };
  });
}

/** Omit unchanged defaults so the server inherits the latest permanent policy at creation. */
export function invitationBreakRules(edited: FixedBreak[] | null) {
  return edited?.map((item) => ({ ...item, anchor: "fixed" as const }));
}

/** Start and end clock times of a fixed-time break. */
export function breakWindow(rule: {
  start_time?: string | null;
  end_time?: string | null;
}): { start: string; end: string } | null {
  if (!rule.start_time || !rule.end_time) return null;
  return { start: rule.start_time.slice(0, 5), end: rule.end_time.slice(0, 5) };
}

/** "13:00–13:30 · 30 min". */
export function describeBreakTiming(rule: {
  minutes: number;
  start_time?: string | null;
  end_time?: string | null;
}) {
  const window = breakWindow(rule);
  return `${window ? `${window.start}–${window.end}` : "—"} · ${rule.minutes} min`;
}
