import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-survey";
import type {
  RolloutInput,
  SurveyActionInput,
  SurveyActionUpdateInput,
  SurveySettingsInput,
} from "../model/admin-types";
import { adminKey, errorCode, newRequestKey } from "./admin-common";

const keys = {
  schedule: [...adminKey, "schedule"] as const,
  settings: [...adminKey, "survey-settings"] as const,
  participation: (windowId: string) => [...adminKey, "survey-participation", windowId] as const,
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

export function useSurveySettings(enabled = true) {
  return useQuery({
    queryKey: keys.settings,
    queryFn: ({ signal }) => api.getSurveySettings(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useSurveyParticipation(windowId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: keys.participation(windowId ?? "none"),
    queryFn: ({ signal }) => api.getSurveyParticipation(windowId!, signal),
    enabled: enabled && Boolean(windowId),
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
      client.invalidateQueries({ queryKey: keys.settings }),
      client.invalidateQueries({ queryKey: [...adminKey, "survey-participation"] }),
    ]);
  return {
    /** Pass the same request_key when retrying one rollout so it is never doubled. */
    rollout: useMutation({
      mutationFn: (input: Omit<RolloutInput, "request_key"> & { request_key?: string }) =>
        api.createRollout({ ...input, request_key: input.request_key ?? newRequestKey() }),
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

/** 409 SURVEY_WINDOW_OPEN / 404 SURVEY_NOT_FOUND are calm states, not failures to retry. */
export function useSurveyInsights(windowId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...keys.insights, windowId ?? "latest"],
    queryFn: ({ signal }) => api.getSurveyInsights({ window_id: windowId }, signal),
    enabled,
    staleTime: 60_000,
    retry: (count, error) =>
      !["SURVEY_WINDOW_OPEN", "SURVEY_NOT_FOUND"].includes(errorCode(error) ?? "") && count < 1,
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
