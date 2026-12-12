import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-survey";
import type {
  SurveyActionInput,
  SurveyActionUpdateInput,
  SurveySettingsInput,
} from "../model/admin-types";
import { adminKey, newRequestKey } from "./admin-common";

const keys = {
  schedule: [...adminKey, "schedule"] as const,
  windows: [...adminKey, "survey-windows"] as const,
  insights: [...adminKey, "survey-insights"] as const,
  actions: [...adminKey, "survey-actions"] as const,
};

export function useSchedule(enabled = true) {
  return useQuery({
    queryKey: keys.schedule,
    queryFn: ({ signal }) => api.getSchedule(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useSurveyWindows(enabled = true) {
  return useQuery({
    queryKey: keys.windows,
    queryFn: ({ signal }) => api.listSurveyWindows(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useScheduleActions() {
  const client = useQueryClient();
  const done = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: keys.schedule }),
      client.invalidateQueries({ queryKey: keys.windows }),
    ]);
  return {
    rollout: useMutation({
      mutationFn: (input: { instrument_id: string; title: string; closes_on: string }) =>
        api.createRollout({ ...input, request_key: newRequestKey() }),
      onSuccess: done,
    }),
    settings: useMutation({
      mutationFn: (body: SurveySettingsInput) => api.saveSurveySettings(body),
      onSuccess: done,
    }),
    remind: useMutation({
      mutationFn: (windowId: string) => api.remindSurveyWindow(windowId),
      onSuccess: done,
    }),
  };
}

export function useSurveyInsights(windowId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...keys.insights, windowId ?? "latest"],
    queryFn: ({ signal }) => api.getSurveyInsights({ window_id: windowId }, signal),
    enabled,
    staleTime: 60_000,
  });
}

export function useSurveyActions(windowId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...keys.actions, windowId ?? "all"],
    queryFn: ({ signal }) => api.listSurveyActions({ window_id: windowId }, signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useSurveyActionMutations() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: keys.actions });
  return {
    create: useMutation({
      mutationFn: (body: SurveyActionInput) => api.createSurveyAction(body),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; body: SurveyActionUpdateInput }) =>
        api.updateSurveyAction(input.id, input.body),
      onSuccess: done,
    }),
  };
}
