import type { PortalSummary } from "@/api/employee-portal";
import type { SummaryKey } from "./model";
import { reportingPeriod } from "../../lib/reporting-period.ts";

export function activityDays(summary: PortalSummary, period: "week" | "month") {
  const today = summary.todayTimeline.date;
  const cursor = new Date(`${today}T12:00:00Z`);
  const start =
    period === "month"
      ? (summary.month_start ?? reportingPeriod(today).start)
      : (() => {
          cursor.setUTCDate(cursor.getUTCDate() - ((cursor.getUTCDay() + 6) % 7));
          return cursor.toISOString().slice(0, 10);
        })();
  const end =
    period === "month" && summary.month_end && summary.month_end < today
      ? summary.month_end
      : today;
  cursor.setTime(Date.parse(`${start}T12:00:00Z`));
  const records = new Map(summary.days.map((day) => [day.date, day]));
  const rows = [];
  while (cursor.toISOString().slice(0, 10) <= end) {
    const date = cursor.toISOString().slice(0, 10);
    const row = records.get(date);
    const paidBreak =
      row?.paid_rest_seconds ??
      (row?.paid_break_seconds ?? 0) + (row?.approved_delayed_break_seconds ?? 0);
    rows.push({
      date,
      counted: (row?.active_seconds ?? 0) + paidBreak,
      paidBreak,
      idle: row?.idle_seconds ?? 0,
      manual: row?.adjustment_seconds ?? 0,
      screenshots: row?.screenshot_count ?? 0,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return rows;
}

export function activityData(summary: PortalSummary, period: SummaryKey) {
  if (period !== "today") {
    const today = summary.todayTimeline.date;
    const monday = new Date(`${today}T12:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const start =
      period === "week"
        ? monday.toISOString().slice(0, 10)
        : (summary.month_start ?? reportingPeriod(today).start);
    return summary.days
      .filter((day) => day.date >= start && day.date <= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((day) => {
        const paid =
          day.paid_rest_seconds ??
          (day.paid_break_seconds ?? 0) + (day.approved_delayed_break_seconds ?? 0);
        return {
          label: day.date.slice(5),
          worked: (day.active_seconds + paid) / 3600,
          paidBreak: paid / 3600,
          idle: day.idle_seconds / 3600,
        };
      });
  }
  const buckets = new Map<
    number,
    { label: string; worked: number; paidBreak: number; idle: number }
  >();
  for (const item of summary.todayTimeline.intervals) {
    const paid = item.paidRest || item.savedBreakCover;
    if (item.type !== "worked" && item.type !== "idle" && !paid) continue;
    const start = Date.parse(item.startedAt);
    const end = start + item.durationSeconds * 1000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    for (let hour = Math.floor(start / 3_600_000) * 3_600_000; hour < end; hour += 3_600_000) {
      const bucket = buckets.get(hour) ?? {
        label: new Date(hour).toLocaleTimeString("en-GB", {
          timeZone: summary.todayTimeline.timezone,
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }),
        worked: 0,
        paidBreak: 0,
        idle: 0,
      };
      const hours =
        Math.max(0, Math.min(end, hour + 3_600_000) - Math.max(start, hour)) / 3_600_000;
      if (paid) {
        bucket.paidBreak += hours;
        bucket.worked += hours;
      } else bucket[item.type === "worked" ? "worked" : "idle"] += hours;
      buckets.set(hour, bucket);
    }
  }
  return [...buckets.entries()].sort(([a], [b]) => a - b).map(([, value]) => value);
}
