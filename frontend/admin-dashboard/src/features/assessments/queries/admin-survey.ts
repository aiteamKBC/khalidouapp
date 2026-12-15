import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-survey";
import { downloadSurveyReport } from "../api/downloads";
import type {
  RolloutInput,
  SurveyActionInput,
  SurveyActionUpdateInput,
  SurveySettingsInput,
} from "../model/admin-types";
import { liveRefetchInterval, readingRefetchInterval } from "../model/admin-survey";
import { adminKey, errorCode, newRequestKey } from "./admin-common";

const keys = {
  schedule: [...adminKey, "schedule"] as const,
  settings: [...adminKey, "survey-settings"] as const,
  participation: (windowId: string) => [...adminKey, "survey-participation", windowId] as const,
  windows: [...adminKey, "survey-windows"] as const,
  insights: [...adminKey, "survey-insights"] as const,
  reading: (windowId: string) => [...adminKey, "survey-reading", windowId] as const,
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

/**
 * Live results. While the window is open they refresh every minute, only while
 * the tab is visible (TanStack pauses interval refetches in the background).
 * 404 SURVEY_NOT_FOUND (nothing has opened yet) is a calm state, not retried.
 */
export function useSurveyInsights(windowId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...keys.insights, windowId ?? "latest"],
    queryFn: ({ signal }) => api.getSurveyInsights({ window_id: windowId }, signal),
    enabled,
    staleTime: 30_000,
    refetchInterval: (query) => liveRefetchInterval(query.state.data?.status),
    refetchIntervalInBackground: false,
    retry: (count, error) =>
      !["SURVEY_NOT_FOUND", "SURVEY_NOT_STARTED"].includes(errorCode(error) ?? "") && count < 1,
  });
}

/** The AI reading of one window; checked often only while one is being written. */
export function useSurveyReading(
  windowId: string | undefined,
  windowStatus: "open" | "closed" | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: keys.reading(windowId ?? "none"),
    queryFn: ({ signal }) => api.getSurveyReading(windowId!, signal),
    enabled: enabled && Boolean(windowId),
    staleTime: 30_000,
    refetchInterval: (query) => readingRefetchInterval(query.state.data, windowStatus),
    refetchIntervalInBackground: false,
  });
}

/** The page's Refresh button: fetch the live figures and the reading again now. */
export function useRefreshSurveyLive() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: keys.insights }),
      client.invalidateQueries({ queryKey: [...adminKey, "survey-reading"] }),
      client.invalidateQueries({ queryKey: keys.windows }),
    ]);
}

export function useSurveyLiveActions() {
  const client = useQueryClient();
  return {
    /** HR "Close survey now" (the screen asks for confirmation first). */
    close: useMutation({
      mutationFn: (windowId: string) => api.closeSurveyWindow(windowId),
      onSuccess: () =>
        Promise.all([
          client.invalidateQueries({ queryKey: keys.insights }),
          client.invalidateQueries({ queryKey: keys.windows }),
          client.invalidateQueries({ queryKey: keys.schedule }),
          client.invalidateQueries({ queryKey: keys.settings }),
          client.invalidateQueries({ queryKey: [...adminKey, "survey-participation"] }),
          client.invalidateQueries({ queryKey: [...adminKey, "survey-reading"] }),
        ]),
    }),
    /** "Analyse again": queues a reading for the worker. */
    analyse: useMutation({
      mutationFn: (windowId: string) => api.requestSurveyReading(windowId),
      onSuccess: (reading) => client.setQueryData(keys.reading(reading.window_id), reading),
    }),
  };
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

/** Download the survey insights as PDF or HTML (HR only; audited by the server). */
export function useSurveyReportDownload() {
  return useMutation({
    mutationFn: (input: Parameters<typeof downloadSurveyReport>[0]) => downloadSurveyReport(input),
  });
}
