import { apiFetch, apiFetchWithMeta, withQuery } from "./client";
import type { ReportEmployeeRow, ReportSnapshot } from "@/features/reports/model/report";
export { buildReport } from "@/features/reports/model/report";
export type { ReportEmployeeRow } from "@/features/reports/model/report";

type BackendReportSummary = {
  total_tracked_seconds: number;
  screenshots: number;
};

type BackendEmployeeReportRow = {
  employee_id: string;
  name: string;
  email: string;
  active_seconds: number;
  idle_seconds: number;
  total_seconds: number;
};

export type ReportFilters = {
  scopedTeamIds?: string[];
  selectedTeamId?: string;
  selectedEmployeeId?: string;
  dateFrom?: string;
  dateTo?: string;
};

function reportQueryParams(filters: ReportFilters) {
  const teamScope =
    filters.selectedTeamId && filters.selectedTeamId !== "all"
      ? [filters.selectedTeamId]
      : filters.scopedTeamIds;
  const teamId = teamScope?.length === 1 ? teamScope[0] : undefined;
  const employeeId =
    filters.selectedEmployeeId && filters.selectedEmployeeId !== "all"
      ? filters.selectedEmployeeId
      : undefined;
  return {
    team_id: teamId,
    employee_id: employeeId,
    date_from: filters.dateFrom || undefined,
    date_to: filters.dateTo || undefined,
  };
}

export async function fetchReportTotals(filters: ReportFilters, signal?: AbortSignal) {
  return apiFetch<BackendReportSummary>(withQuery("/reports/summary", reportQueryParams(filters)), {
    signal,
  });
}

export async function fetchEmployeeReport(
  filters: ReportFilters,
  signal?: AbortSignal,
): Promise<ReportEmployeeRow[]> {
  const rows = await apiFetch<BackendEmployeeReportRow[]>(
    withQuery("/reports/employees", reportQueryParams(filters)),
    { signal },
  );
  return rows.map(mapEmployeeReport);
}

function mapEmployeeReport(row: BackendEmployeeReportRow): ReportEmployeeRow {
  return {
    employeeId: row.employee_id,
    name: row.name,
    activeSeconds: row.active_seconds,
    idleSeconds: row.idle_seconds,
    totalSeconds: row.total_seconds,
  };
}

export async function fetchReportSnapshot(
  filters: ReportFilters,
  signal?: AbortSignal,
): Promise<ReportSnapshot> {
  const result = await apiFetch<BackendReportSummary & { employees: BackendEmployeeReportRow[] }>(
    withQuery("/reports/summary", { ...reportQueryParams(filters), include_employees: true }),
    { signal },
  );
  if (!Array.isArray(result.employees))
    throw new Error("Report details are unavailable. Please retry.");
  return { ...result, employees: result.employees.map(mapEmployeeReport) };
}

export async function fetchReportEmployeeOptions(filters: ReportFilters, signal?: AbortSignal) {
  const { team_id } = reportQueryParams(filters);
  const rows: { id: string; name: string }[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const result = await apiFetchWithMeta<{ id: string; name: string }[]>(
      withQuery("/reports/employee-options", { team_id, page, page_size: 100 }),
      { signal },
    );
    rows.push(...result.data);
    const count = Number(result.meta.total_pages ?? 1);
    totalPages = Number.isFinite(count) && count > 0 ? count : 1;
    page += 1;
  } while (page <= totalPages);
  return rows;
}
