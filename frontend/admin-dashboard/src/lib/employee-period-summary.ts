import { reportingPeriod } from "./reporting-period.ts";

type TimeRow = {
  employeeId: string;
  date: string;
  totalMinutes: number;
  activeMinutes: number;
  idleMinutes: number;
  totalSeconds?: number;
  activeSeconds?: number;
  idleSeconds?: number;
  points: number;
  screenshotCount: number;
};

export type EmployeePeriodTotal = {
  totalSeconds: number;
  activeSeconds: number;
  idleSeconds: number;
  points: number;
  screenshots: number;
};

export function employeePeriodTotals(
  rows: TimeRow[],
  employeeId: string,
  today: string,
  weekStart: string,
) {
  const month = reportingPeriod(today);
  const sum = (start: string, end: string): EmployeePeriodTotal =>
    rows
      .filter((row) => row.employeeId === employeeId && row.date >= start && row.date <= end)
      .reduce(
        (total, row) => ({
          totalSeconds: total.totalSeconds + (row.totalSeconds ?? row.totalMinutes * 60),
          activeSeconds: total.activeSeconds + (row.activeSeconds ?? row.activeMinutes * 60),
          idleSeconds: total.idleSeconds + (row.idleSeconds ?? row.idleMinutes * 60),
          points: total.points + row.points,
          screenshots: total.screenshots + row.screenshotCount,
        }),
        { totalSeconds: 0, activeSeconds: 0, idleSeconds: 0, points: 0, screenshots: 0 },
      );
  return { today: sum(today, today), week: sum(weekStart, today), month: sum(month.start, today) };
}
