import type { Day, Row, Metric } from "./ledger";

export type MyDay = Omit<Day, "review" | "deduction"> & {
  review: string[];
  deduction?: Pick<NonNullable<Day["deduction"]>, "deduct_days" | "amount" | "currency" | "frozen">;
  first_punch: string | null;
  punch_count: number;
};
export type PersonalCycle = {
  start: string;
  end: string;
  totals: Row["totals"];
  review: string[];
  deduction_amounts: Record<string, number>;
  days: MyDay[];
};

export type Count = Metric | "review";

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
