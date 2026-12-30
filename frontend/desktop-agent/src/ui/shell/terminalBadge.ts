import type { TerminalPunch } from "../../../electron/services/terminalPunch";

export type TerminalBadge = { title: string; tone: "in" | "break" | "out" | "stale" };

const eventLabels = {
  arrival: "Office arrival",
  return: "Back from break",
  break: "Break started",
  departure: "Office departure",
} as const;

function dateKey(date: number, timeZone: string) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

// Display-only. Never infer a punch from sign-in, mouse input or terminal connectivity.
export function terminalBadge(
  event: TerminalPunch | null | undefined,
  viewer: string | null,
  zone: string,
  now: number,
  online: boolean,
): TerminalBadge | null {
  if (!event || event.confirmed !== true || !viewer || event.viewer_device_id !== viewer ||
      !Object.hasOwn(eventLabels, event.kind)) return null;
  const at = Date.parse(event.occurred_at);
  const checked = Date.parse(event.source_checked_at);
  if (![at, checked, now].every(Number.isFinite) || at > checked || checked > now ||
      ![event.occurred_at, event.source_checked_at].every(v => /(?:Z|[+-]\d\d:\d\d)$/.test(v))) {
    return null;
  }
  try {
    const day = dateKey(at, zone);
    if (day < "2026-12-26" || day !== dateKey(now, zone)) return null;
    const stale = !online || now - checked > 10 * 60_000;
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(at);
    return {
      tone: stale ? "stale" : event.kind === "break" ? "break"
        : event.kind === "departure" ? "out" : "in",
      title: eventLabels[event.kind] + " · " + time + (stale ? " · Sync delayed" : ""),
    };
  } catch {
    return null;
  }
}
