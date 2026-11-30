import { useQuery } from "@tanstack/react-query";
import { employeeDay, type PortalSummary } from "@/api/employee-portal";
import { retryTransientRequest } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";

/** Today's summary is already loaded; only another day needs a separate read. */
export function useEmployeeDayData(token: string, day: string, summary: PortalSummary) {
  const today = summary.todayTimeline.date;
  const details = useQuery({
    queryKey: ["employee-portal", jwtSubjectScopeKey(token), "day", day],
    queryFn: ({ signal }) => employeeDay(token, day, signal),
    enabled: day !== today,
    staleTime: 60_000,
    retry: retryTransientRequest,
  });
  return {
    details,
    current:
      day === today
        ? {
            timeline: summary.todayTimeline,
            attendance: summary.daily_attendance,
            summary: summary.today,
          }
        : details.data,
  };
}
