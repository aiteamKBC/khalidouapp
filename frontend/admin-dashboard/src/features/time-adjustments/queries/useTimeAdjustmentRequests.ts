import { useQuery } from "@tanstack/react-query";
import { listTimeAdjustmentRequests } from "@/api/timeAdjustments";
import { useAuth } from "@/lib/auth";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import type { TimeAdjustmentStatus } from "@/types";

export function useTimeAdjustmentRequests(filters: {
  scopedTeamIds?: string[];
  teamId: string;
  employeeId: string;
  status: TimeAdjustmentStatus | "all";
}) {
  const { user, accessToken } = useAuth();
  const identity = accessToken ? jwtSubjectScopeKey(accessToken, user?.id) : "";

  return useQuery({
    queryKey: ["time-adjustments", identity, filters],
    queryFn: ({ signal }) =>
      listTimeAdjustmentRequests({ ...filters, requestGroup: "time" }, signal),
    enabled: Boolean(user && accessToken),
    staleTime: 0,
    refetchOnWindowFocus: true,
    // Requests arrive from other computers. Poll only while this page is
    // mounted and visible; the shared client cancels obsolete filter reads.
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}
