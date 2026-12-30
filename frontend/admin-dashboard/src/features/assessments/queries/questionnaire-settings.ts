// Query and action adapters for the HR questionnaire settings (spec 024).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/questionnaire-settings";
import type { CareBody, CriteriaKind, FamilyBody } from "../model/questionnaire-settings";
import { adminKey } from "./admin-common";

const root = [...adminKey, "questionnaire-settings"] as const;
const keys = {
  care: [...root, "care"] as const,
  quality: [...root, "quality"] as const,
  ai: [...root, "ai-status"] as const,
  criteria: (kind: CriteriaKind) => [...root, "criteria", kind] as const,
  placement: [...root, "placement"] as const,
};

export function useSaveFamily(instrumentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: FamilyBody) => api.saveFamily(instrumentId, body),
    // The test's revision moved: read it again before its details can be saved.
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: [...adminKey, "test", instrumentId], exact: true }),
        client.invalidateQueries({ queryKey: [...adminKey, "bank"] }),
      ]),
  });
}

export function useCare() {
  return useQuery({
    queryKey: keys.care,
    queryFn: ({ signal }) => api.getCare(signal),
    staleTime: 60_000,
  });
}

export function useSaveCare() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CareBody) => api.saveCare(body),
    onSuccess: (saved) => client.setQueryData(keys.care, saved),
  });
}

export function useQuality() {
  return useQuery({
    queryKey: keys.quality,
    queryFn: ({ signal }) => api.getQuality(signal),
    staleTime: 60_000,
  });
}

export function useSaveQuality() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (seconds: number) => api.saveQuality(seconds),
    onSuccess: (saved) => client.setQueryData(keys.quality, saved),
  });
}

export function useAiStatus() {
  return useQuery({
    queryKey: keys.ai,
    queryFn: ({ signal }) => api.getAiStatus(signal),
    staleTime: 60_000,
  });
}

export function useAiCriteria(kind: CriteriaKind) {
  return useQuery({
    queryKey: keys.criteria(kind),
    queryFn: ({ signal }) => api.getAiCriteria(kind, signal),
    // Not replaced under someone typing: it is read again after a save.
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useAiCriteriaActions(kind: CriteriaKind) {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: keys.criteria(kind) });
  return {
    save: useMutation({
      mutationFn: (body: string) => api.saveAiCriteria(kind, body),
      onSuccess: settle,
    }),
    reset: useMutation({ mutationFn: () => api.resetAiCriteria(kind), onSuccess: settle }),
  };
}

export const useTestPersonalCriteria = () =>
  useMutation({
    mutationFn: (input: { id: string; body: string }) =>
      api.testPersonalCriteria(input.id, input.body),
  });

export const useTestTeamCriteria = () =>
  useMutation({
    mutationFn: (input: { id: string; body: string }) => api.testTeamCriteria(input.id, input.body),
  });

export function useTeamPlacement() {
  return useQuery({
    queryKey: keys.placement,
    queryFn: ({ signal }) => api.getTeamPlacement(signal),
    staleTime: 30_000,
  });
}

export function useTeamPlacementActions() {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: keys.placement });
  return {
    set: useMutation({
      mutationFn: (input: { employeeId: string; teamId: string }) =>
        api.setPrimaryTeam(input.employeeId, input.teamId),
      onSuccess: settle,
    }),
    applySingle: useMutation({ mutationFn: () => api.applySingleTeams(), onSuccess: settle }),
  };
}
