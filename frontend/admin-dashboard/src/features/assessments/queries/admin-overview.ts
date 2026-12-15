import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getOverviewStats } from "../api/admin-overview";
import type { OverviewFilters } from "../model/overview";
import { useAssessmentAccess } from "./access";
import { adminKey, errorStatus } from "./admin-common";

/**
 * The one Overview read. The key carries the admin's scope (HR, or his sorted
 * leader teams) and every filter, so a filter change keeps the last numbers on
 * screen (keepPreviousData) while the next ones load.
 */
export function useOverviewStats(filters: OverviewFilters) {
  const access = useAssessmentAccess();
  const scope = access.data?.is_hr
    ? "hr"
    : [...(access.data?.leader_team_ids ?? [])].sort().join(",") || "none";
  return useQuery({
    queryKey: [
      ...adminKey,
      "overview",
      "stats",
      scope,
      filters.date_from,
      filters.date_to,
      filters.preset ?? "default",
      filters.team_id ?? "all",
      filters.person_type ?? "all",
    ],
    queryFn: ({ signal }) => getOverviewStats(filters, signal),
    enabled: access.isSuccess,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: (count, error) => count < 2 && ![400, 403, 404].includes(errorStatus(error) ?? 0),
  });
}
