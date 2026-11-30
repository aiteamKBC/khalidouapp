import { useQuery } from "@tanstack/react-query";
import { listTimesheetEmployeeOptions, listTimesheets } from "@/api/timesheets";
import { listTeams } from "@/api/teams";
import { retryTransientRequest } from "@/api/client";

type Input = {
  scope?: string[];
  teamId: string;
  view: "daily" | "weekly" | "monthly";
  date: string;
  currentPeriod: boolean;
};

export function useTimesheetPageData({ scope, teamId, view, date, currentPeriod }: Input) {
  const employees = useQuery({
    queryKey: ["timesheetEmployeeOptions", scope, teamId],
    queryFn: ({ signal }) => listTimesheetEmployeeOptions(scope, teamId, signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: retryTransientRequest,
  });
  const teams = useQuery({
    queryKey: ["teams", scope],
    queryFn: ({ signal }) => listTeams(scope, signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: retryTransientRequest,
  });
  // Keep same-key cached data during refresh, but never borrow rows from a
  // different date, team or view while its request is still in flight.
  const timesheets = useQuery({
    queryKey: ["ts", scope, view, date, teamId],
    queryFn: ({ signal }) => listTimesheets(scope, view, date, teamId, signal),
    staleTime: currentPeriod ? 30_000 : 5 * 60_000,
    refetchInterval: currentPeriod ? 60_000 : false,
    refetchIntervalInBackground: false,
    retry: retryTransientRequest,
  });
  return { employees, teams, timesheets };
}
