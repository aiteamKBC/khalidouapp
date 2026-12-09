import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  apiFetch,
  apiFetchWithMeta,
  currentAuthGeneration,
  isAuthGenerationStale,
  ApiClientError,
  retryTransientRequest,
} from "@/api/client";
import { useAuth } from "@/lib/auth";
import type { ProfessionalProfile, ProfessionalProfileWrite } from "../model/professional-profile";

export function useProfessionalProfile(employeeId: string) {
  const { user, can } = useAuth();
  const client = useQueryClient();
  const generation = currentAuthGeneration();
  const scope = [user?.id, user?.dataScope, user?.assignedTeamIds, user?.permissions, generation];
  const path = `/employees/${employeeId}/professional-profile`;
  const key = ["employee-professional-profile", scope, employeeId];
  const assertCurrent = () => {
    if (isAuthGenerationStale(generation))
      throw new Error("Your account changed. Reopen this profile.");
  };
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      assertCurrent();
      const result = await apiFetch<ProfessionalProfile>(path, { signal });
      assertCurrent();
      return result;
    },
    enabled: can("people.view"),
    staleTime: 15_000,
    retry: retryTransientRequest,
    refetchOnWindowFocus: false,
  });
  const mutation = useMutation({
    mutationFn: async (body: ProfessionalProfileWrite) => {
      assertCurrent();
      const result = await apiFetch<ProfessionalProfile>(path, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      assertCurrent();
      return result;
    },
    onSuccess: async (result) => {
      assertCurrent();
      client.setQueryData(key, result);
      await client.invalidateQueries({ queryKey: ["hci"] });
    },
  });
  return {
    query,
    mutation,
    scopeKey: JSON.stringify(scope),
    transient: query.isError && query.data !== undefined && retryTransientRequest(0, query.error),
    canEdit: can("people.manage"),
    conflict: mutation.error instanceof ApiClientError && mutation.error.status === 409,
  };
}

export function useProfessionalTeams(
  employeeId: string,
  input: { search: string; page: number },
  enabled: boolean,
) {
  const { user } = useAuth();
  const generation = currentAuthGeneration();
  return useQuery({
    queryKey: [
      "employee-professional-teams",
      user?.id,
      user?.dataScope,
      user?.assignedTeamIds,
      generation,
      employeeId,
      input,
    ],
    queryFn: async ({ signal }) => {
      const result = await apiFetchWithMeta<Array<{ id: string; name: string }>>(
        `/employees/${employeeId}/professional-profile/teams?${new URLSearchParams({ search: input.search, page: String(input.page), page_size: "25" })}`,
        { signal },
      );
      if (isAuthGenerationStale(generation)) throw new Error("Your account changed.");
      return result;
    },
    enabled,
    staleTime: 15_000,
    retry: retryTransientRequest,
    refetchOnWindowFocus: false,
  });
}
