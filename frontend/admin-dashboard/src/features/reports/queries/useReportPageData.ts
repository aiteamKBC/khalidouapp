import { useQuery } from "@tanstack/react-query";
import { fetchReportSnapshot, fetchReportEmployeeOptions, type ReportFilters } from "@/api/reports";
import { listTeams } from "@/api/teams";
import { retryTransientRequest } from "@/api/client";

export function useReportPageData(filters: ReportFilters) {
  const snapshot = useQuery({
    queryKey: ["report-snapshot", filters],
    queryFn: ({ signal }) => fetchReportSnapshot(filters, signal),
    retry: retryTransientRequest,
  });
  const teams = useQuery({
    queryKey: ["teams", filters.scopedTeamIds],
    queryFn: ({ signal }) => listTeams(filters.scopedTeamIds, signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: retryTransientRequest,
  });
  const employees = useQuery({
    queryKey: ["report-employee-options", filters.scopedTeamIds, filters.selectedTeamId],
    queryFn: ({ signal }) => fetchReportEmployeeOptions(filters, signal),
    staleTime: 10 * 60_000,
    retry: retryTransientRequest,
  });
  return { snapshot, teams, employees };
}
