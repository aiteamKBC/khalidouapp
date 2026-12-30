import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  employeeMe,
  employeeSummary,
  employeeWorkProfile,
  employeeTimeRequests,
  employeeLeaveRequests,
  employeeNotifications,
} from "@/api/employee-portal";
import { retryTransientRequest } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import {
  employeeWorkspaceNeeds,
  employeePlaceholderInScope,
  type WorkspaceDrawer,
  type WorkspaceTab,
} from "../model/query-policy";

/** Account-scoped reads, enabled only while the consuming view is visible. */
export function useEmployeeWorkspaceData(
  token: string,
  view: {
    tab: WorkspaceTab;
    drawer: WorkspaceDrawer;
    trackerMode: boolean;
    trackerView: string;
  },
) {
  const key = useMemo(() => ["employee-portal", jwtSubjectScopeKey(token)] as const, [token]);
  const needs = employeeWorkspaceNeeds(view);
  const live = {
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    placeholderData: <Data>(
      previous: Data | undefined,
      previousQuery?: { queryKey: readonly unknown[] },
    ) => employeePlaceholderInScope(previous, previousQuery?.queryKey, key[1]),
    retry: retryTransientRequest,
  } as const;
  const me = useQuery({
    queryKey: [...key, "me"],
    queryFn: ({ signal }) => employeeMe(token, signal),
    staleTime: 300_000,
    retry: retryTransientRequest,
  });
  const summaryQuery = useQuery({
    queryKey: [...key, "summary"],
    queryFn: ({ signal }) => employeeSummary(token, signal),
    ...live,
  });
  const workProfile = useQuery({
    queryKey: [...key, "work-profile"],
    queryFn: ({ signal }) => employeeWorkProfile(token, signal),
    staleTime: 300_000,
    retry: retryTransientRequest,
  });
  const timeRequests = useQuery({
    queryKey: [...key, "requests"],
    queryFn: ({ signal }) => employeeTimeRequests(token, signal),
    staleTime: 30_000,
    retry: retryTransientRequest,
    enabled: needs.timeRequests,
  });
  const leaveRequests = useQuery({
    queryKey: [...key, "leave-requests"],
    queryFn: ({ signal }) => employeeLeaveRequests(token, signal),
    staleTime: 30_000,
    retry: retryTransientRequest,
    enabled: needs.leaveRequests,
  });
  const notificationsQuery = useQuery({
    queryKey: [...key, "notifications"],
    queryFn: ({ signal }) => employeeNotifications(token, signal),
    ...live,
    refetchInterval: 30_000,
  });
  const sectionErrors = [
    workProfile,
    needs.timeRequests && timeRequests,
    needs.leaveRequests && leaveRequests,
    notificationsQuery,
  ].filter((query) => query && query.isError);
  return {
    key,
    me,
    summaryQuery,
    workProfile,
    timeRequests,
    leaveRequests,
    notificationsQuery,
    sectionErrors,
  };
}
