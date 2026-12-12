import { useQuery } from "@tanstack/react-query";
import { ApiClientError } from "../api/http";
import { listEmployeeOptions, listTeamOptions } from "../api/admin-directory";
import { useAssessmentAccess } from "./access";

/** Every admin assessment cache key starts here (identity changes clear the cache). */
export const adminKey = ["assessments", "admin"] as const;

export const errorCode = (error: unknown) =>
  error instanceof ApiClientError ? error.code : undefined;

export const errorStatus = (error: unknown) =>
  error instanceof ApiClientError ? error.status : undefined;

export const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/** A stable-per-attempt idempotency key for create calls (request_key). */
export const newRequestKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * Teams this admin may pick. HR sees every active team; a leader only the teams
 * in his access summary (leader_team_ids), never the whole directory.
 */
export function useTeamOptions(enabled = true) {
  const access = useAssessmentAccess();
  const scope = access.data?.is_hr ? undefined : (access.data?.leader_team_ids ?? []);
  return useQuery({
    queryKey: [...adminKey, "teams", scope ?? "all"],
    queryFn: ({ signal }) => listTeamOptions(scope, signal),
    enabled: enabled && access.isSuccess && (scope === undefined || scope.length > 0),
    staleTime: 10 * 60_000,
  });
}

export function useEmployeeOptions(enabled = true) {
  const access = useAssessmentAccess();
  const scope = access.data?.is_hr ? undefined : (access.data?.leader_team_ids ?? []);
  return useQuery({
    queryKey: [...adminKey, "employees", scope ?? "all"],
    queryFn: async ({ signal }) => {
      const rows = await listEmployeeOptions(scope, signal);
      return scope ? rows.filter((row) => row.teamIds.some((id) => scope.includes(id))) : rows;
    },
    enabled: enabled && access.isSuccess && (scope === undefined || scope.length > 0),
    staleTime: 5 * 60_000,
  });
}
