import type { Day, Row } from "./ledger";

export type MyDay = Omit<Day, "review" | "deduction"> & {
  first_punch: string | null;
  punch_count: number;
};
export type PersonalCycle = {
  start: string;
  end: string;
  totals: Omit<Row["totals"], "deductions">;
  days: MyDay[];
};

export const counts = [
  ["scheduled", "Due"],
  ["present", "Present"],
  ["absent", "Absent"],
  ["paid_leave", "Leave"],
  ["unpaid_leave", "Unpaid"],
  ["on_time", "On time"],
  ["grace", "Grace"],
  ["late_days", "Late days"],
] as const;
export type Count = (typeof counts)[number][0];

export const dateText = (date: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(date));

export const dayText = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
});

export function statusStyle(day: MyDay) {
  if (day.status === "late" || day.status === "unknown") return "text-ew-warn bg-ew-warn-2";
  if (day.status === "absent") return "text-ew-bad bg-ew-bad-2";
  if (["on_time", "flex", "manual", "rest_work"].includes(day.status))
    return "text-ew-ok bg-ew-ok-2";
  if (day.status === "grace" || day.status === "leave") return "text-ew-accent bg-ew-bg-2";
  return "text-ew-muted bg-ew-bg-2";
}
