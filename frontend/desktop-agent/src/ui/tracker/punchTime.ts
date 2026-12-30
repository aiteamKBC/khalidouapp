import type { TaskNoticeFeed } from "../../../electron/services/taskDeliveryTypes";

const cairoDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
});

// Terminal timestamps are already Cairo wall time, never parse as the PC's zone.
export function todayPunchTime(feed: TaskNoticeFeed, owner: string | null | undefined, now: number) {
  const stamp = feed.last_punch;
  if (!owner || feed.ownerKey !== owner || feed.unavailable || !stamp) return null;
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(stamp)) return null;
  return stamp.slice(0, 10) === cairoDay.format(now) ? stamp.slice(11, 16) : null;
}
