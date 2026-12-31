import { useQuery } from "@tanstack/react-query";
import { currentRequestScope } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import type { ReportFilter, ReportOwner } from "./model/arrival";
import { loadArrivals } from "./arrival-api";

export function useArrivals(owner: ReportOwner, filter: ReportFilter) {
  const { token, employeeId } = owner;
  const identity =
    token !== undefined
      ? ["employee-portal", jwtSubjectScopeKey(token, employeeId)]
      : ["terminal-report", currentRequestScope()];
  return useQuery({
    queryKey: [...identity, "arrivals", employeeId, filter],
    queryFn: ({ signal }) => loadArrivals(owner, filter, signal),
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 30000,
    gcTime: 120000,
  });
}
