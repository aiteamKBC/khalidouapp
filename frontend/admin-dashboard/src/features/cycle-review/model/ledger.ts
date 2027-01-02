export const labels = {
  on_time: ["✓", "On time"],
  grace: ["G", "Within grace"],
  late: ["L", "Late"],
  absent: ["A", "Absent"],
  leave: ["LV", "Leave"],
  off: ["–", "Off"],
  rest_work: ["+1", "Rest day worked"],
  manual: ["M", "Manual"],
  flex: ["F", "Flexible"],
  unknown: ["?", "Check"],
  future: ["·", "Upcoming"],
  open: ["…", "Not started"],
  outside: ["", "Outside employment"],
} as const;
export type Status = keyof typeof labels;
export type Deduction = {
  deduct_days: number;
  amount: number;
  currency: string;
  threshold_minutes: number;
  late_minutes: number;
  reason: string;
  frozen: boolean;
};
export type Day = {
  arrival?: import("../../terminal-roster/model/arrival").ArrivalDay;
  deduction?: Deduction;
  date: string;
  status: Status;
  review: string[];
  zone?: string;
  from?: string;
  until?: string;
  start?: string | null;
  end?: string | null;
  first?: string | null;
  last?: string | null;
  checkout?: string | null;
  scheduled?: boolean;
  leave?: string | null;
  flexible?: boolean;
  grace?: number;
} & Partial<Record<TimeKey, number>>;
export const durations = [
  "worked",
  "extra",
  "raw",
  "late",
  "early",
  "before",
  "after",
  "payable",
  "short",
  "expected",
  "normal",
  "idle",
  "paid_break",
  "unpaid_break",
  "recorded",
  "approved",
  "pending",
  "rejected",
  "recorded_only",
] as const;
export type TimeKey = (typeof durations)[number];
export type CountKey =
  | "scheduled"
  | "present"
  | "absent"
  | "paid_leave"
  | "unpaid_leave"
  | "on_time"
  | "grace"
  | "late_days"
  | "deductions"
  | "early_days"
  | "rest_days"
  | "unknown";
export type Metric = TimeKey | CountKey | "punctuality";
export type Row = {
  id: string;
  name: string;
  job: string | null;
  teams: string[];
  days: Day[];
  deduction_amounts: Record<string, number>;
  review: string[];
  totals: Record<TimeKey | CountKey, number> & { punctuality: number | null };
  comparison: null | { absent: number; payable: number; approved: number; late: number };
};
export type Range = { start: string; end: string };
export type Detail = { id: string; metric?: Metric | "review"; date?: string };
export type WindowKind = "all" | "before" | "after";
export const columns: [Metric, string][] = [
  ["scheduled", "Due"],
  ["present", "Present"],
  ["absent", "Absent"],
  ["paid_leave", "Leave"],
  ["unpaid_leave", "Unpaid"],
  ["on_time", "On time"],
  ["grace", "Grace"],
  ["late_days", "Late days"],
  ["raw", "Raw late"],
  ["late", "Past grace"],
  ["deductions", "Deductions"],
  ["worked", "Worked"],
  ["payable", "Payable"],
  ["extra", "Shift OT"],
  ["rest_days", "Rest days worked"],
  ["punctuality", "Punctual"],
  ["before", "Before shift"],
  ["after", "After shift"],
  ["expected", "Scheduled"],
  ["normal", "Regular"],
  ["short", "Shortfall"],
  ["early_days", "Early days"],
  ["early", "Left early"],
  ["paid_break", "Paid break"],
  ["unpaid_break", "Unpaid break"],
  ["idle", "Idle"],
  ["recorded", "All OT"],
  ["approved", "Approved"],
  ["pending", "Pending"],
  ["rejected", "Rejected"],
  ["recorded_only", "Recorded only"],
  ["unknown", "Unresolved"],
];
export const filters = {
  all: "All employees",
  review: "Needs review",
  late: "Late",
  deductions: "With deductions",
  absent: "Absent",
  short: "Short hours",
  overtime: "Overtime",
  rest: "Rest days worked",
} as const;
export type Filter = keyof typeof filters;
export function matches(row: Row, filter: Filter) {
  const t = row.totals;
  switch (filter) {
    case "review":
      return row.review.length > 0;
    case "late":
      return t.late_days > 0;
    case "deductions":
      return t.deductions > 0;
    case "absent":
      return t.absent > 0;
    case "short":
      return t.short > 0;
    case "overtime":
      return t.recorded > 0 || t.extra > 0 || t.rest_days > 0;
    case "rest":
      return t.rest_days > 0;
    default:
      return true;
  }
}
export function includesDay(
  d: Omit<Day, "review" | "deduction"> & { review?: string[]; deduction?: object },
  metric?: Detail["metric"],
) {
  switch (metric) {
    case undefined:
      return true;
    case "review":
      return !!d.review?.length;
    case "late_days":
      return d.status === "late";
    case "deductions":
      return !!d.deduction;
    case "rest_days":
      return d.status === "rest_work";
    case "early_days":
      return !!d.early;
    case "extra":
      return !!(d.before || d.after);
    case "scheduled":
      return !!d.scheduled;
    case "present":
      return ["on_time", "grace", "late", "manual", "flex"].includes(d.status);
    case "absent":
    case "on_time":
    case "grace":
    case "unknown":
      return d.status === metric;
    case "punctuality":
      return ["on_time", "grace", "late"].includes(d.status);
    case "paid_leave":
      return d.scheduled && d.leave && d.leave !== "unpaid";
    case "unpaid_leave":
      return d.scheduled && d.leave === "unpaid";
    default:
      return !!d[metric];
  }
}
export function duration(value?: number | null, precise = false) {
  if (value == null) return "—";
  const sec = Math.floor(value);
  return (
    Math.floor(sec / 3600) +
    ":" +
    String(Math.floor(sec / 60) % 60).padStart(2, "0") +
    (precise || (sec > 0 && sec < 60) ? ":" + String(sec % 60).padStart(2, "0") : "")
  );
}
export const clock = (value?: string | null) => value?.slice(11, 16) ?? "—";
export const dateLabel = (day: string) => day.slice(8) + "/" + day.slice(5, 7);
export function formatDeductions(days: number, amounts: Record<string, number>) {
  const money = Object.entries(amounts).map(
    ([currency, amount]) =>
      amount.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
      " " +
      currency,
  );
  return [days + (days === 1 ? " day" : " days"), ...money].join(" · ");
}
export function formatMetric(row: Row, key: Metric) {
  const value = row.totals[key];
  if (key === "deductions" && value) return formatDeductions(value, row.deduction_amounts);
  if (value == null || (row.days.every((d) => !d.from) && key !== "unknown")) return "—";
  if (key === "punctuality") return value + "%";
  if (key === "deductions") return "0 days";
  return durations.some((k) => k === key) ? duration(value) : String(value);
}
export function windowFor(day: Day, kind: WindowKind) {
  const from = kind === "after" ? day.end : day.from;
  const until = kind === "before" ? day.start : day.until;
  if (!from || !until || Date.parse(from) >= Date.parse(until)) return null;
  return { from, until };
}
export function validRange(range: Range) {
  const diff = Date.parse(range.end) - Date.parse(range.start);
  return (
    diff >= 0 &&
    diff <= 61 * 86400000 &&
    [range.start, range.end].every(
      (date) =>
        /^\d{4}-\d\d-\d\d$/.test(date) &&
        new Date(date).toISOString().slice(0, 10) === date &&
        date >= "1900-01-01" &&
        date <= "2200-12-31",
    )
  );
}
