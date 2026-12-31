export type ArrivalDay = {
  date: string;
  status: string;
  shift: string | null;
  grace: number;
  raw: number | null;
  late: number | null;
  times: string[];
};
export type Arrivals = {
  id?: string;
  name?: string;
  code?: string;
  number?: string | null;
  days: ArrivalDay[];
  totals: Record<
    "days" | "taps" | "on_time" | "grace" | "late_days" | "missing" | "raw" | "late",
    number
  >;
};
export type ReportFilter = { start: string; end: string; search: string; page: number };
export type ReportOwner = { employeeId?: string; token?: string };

export function recentDays(end: string): ReportFilter {
  const start = new Date(end + "T00:00:00Z");
  start.setUTCDate(start.getUTCDate() - 29);
  return { start: start.toISOString().slice(0, 10), end, search: "", page: 1 };
}

export function arrivals(times: string[]) {
  return {
    first: times.at(0),
    last: times.length > 1 ? times.at(-1) : undefined,
    middle: times.slice(1, -1),
  };
}
export function elapsed(seconds: number | null) {
  if (seconds == null) return "—";
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
