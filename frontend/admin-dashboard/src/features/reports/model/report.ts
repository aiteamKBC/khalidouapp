import type { Team } from "@/types";

export type ReportEmployeeRow = {
  employeeId: string;
  name: string;
  activeSeconds: number;
  idleSeconds: number;
  totalSeconds: number;
};
export type ReportTotals = { total_tracked_seconds: number; screenshots: number };
export type ReportSnapshot = ReportTotals & { employees: ReportEmployeeRow[] };

export function buildReport(
  summary: ReportTotals,
  teams: Team[],
  employeeRows: ReportEmployeeRow[],
) {
  const hours = (seconds: number) => seconds / 3600;
  const rowsById = new Map(employeeRows.map((row) => [row.employeeId, row]));
  return {
    byTeam: teams.map((team) => ({
      team: team.name,
      hours: hours(
        [...new Set(team.employeeIds)].reduce(
          (sum, id) => sum + (rowsById.get(id)?.totalSeconds ?? 0),
          0,
        ),
      ),
    })),
    byEmployee: employeeRows.map((row) => ({
      employee: row.name,
      hours: hours(row.totalSeconds),
      tracked_seconds: row.totalSeconds,
    })),
    activeVsIdle: {
      active: hours(employeeRows.reduce((sum, row) => sum + row.activeSeconds, 0)),
      idle: hours(employeeRows.reduce((sum, row) => sum + row.idleSeconds, 0)),
    },
    activeSeconds: employeeRows.reduce((sum, row) => sum + row.activeSeconds, 0),
    idleSeconds: employeeRows.reduce((sum, row) => sum + row.idleSeconds, 0),
    totalSeconds: summary.total_tracked_seconds,
    totalHours: hours(summary.total_tracked_seconds),
    screenshots: summary.screenshots,
  };
}
