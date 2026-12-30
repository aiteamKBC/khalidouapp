import type { TaskNoticeFeed } from "../../../electron/services/taskDeliveryTypes";

const cairoDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
});

export type PunchDay = {
  scope: string;
  times: readonly string[] | null;
  more: boolean;
};

export function todayPunches(feed: TaskNoticeFeed, owner: string | null | undefined, now: number): PunchDay {
  const day = cairoDay.format(now);
  const scope = JSON.stringify([owner, day]);
  const data = feed.punches_today;
  const unavailable = { scope, times: null, more: false };
  if (!owner || feed.ownerKey !== owner || feed.unavailable || data?.day !== day) return unavailable;
  // An old server's last_punch alone is never evidence of the first punch.
  if (!Array.isArray(data.times) || data.times.length > 500 || typeof data.more !== "boolean") return unavailable;
  if (data.times.some(t => typeof t !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(t)))
    return unavailable;
  return { scope, times: [...data.times].sort(), more: data.more };
}
