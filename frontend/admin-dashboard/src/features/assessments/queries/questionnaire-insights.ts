// Spec 024 phases 3, 5 and 6: queries and actions for the insight pages.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/questionnaire-insights";
import type { SurveyActionUpdateInput } from "../model/admin-types";
import {
  readingPoll,
  type InsightActionInput,
  type Lang,
  type Period,
  type Variant,
} from "../model/questionnaire-insights";
import { adminKey, errorStatus } from "./admin-common";

const root = [...adminKey, "company-insights"] as const;
const keys = {
  month: [...root, "month"] as const,
  actions: [...root, "actions"] as const,
  reading: (period: Period, team: string | null, language: Lang) =>
    [...root, "reading", period, team ?? "company", language] as const,
  team: [...adminKey, "team-analysis"] as const,
  teamReading: (team: string, period: Period, language: Lang) =>
    [...adminKey, "team-reading", team, period, language] as const,
};
/** A refusal is an answer; only a dropped connection is tried again. */
const retry = (count: number, error: unknown) => {
  const status = errorStatus(error);
  return (status === undefined || status === 0 || status >= 500) && count < 1;
};

/** Keeps the shown month on screen while another month or filter loads. */
export function useCompanyInsights(params: {
  period?: Period;
  compare?: Period | "none";
  variant: Variant;
}) {
  return useQuery({
    queryKey: [...keys.month, params.period ?? "latest", params.compare ?? "auto", params.variant],
    queryFn: ({ signal }) => api.getCompanyInsights(params, signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry,
  });
}

export function useInsightActions(period: Period) {
  return useQuery({
    queryKey: [...keys.actions, period],
    queryFn: ({ signal }) => api.listInsightActions(period, signal),
    staleTime: 30_000,
    retry,
  });
}

export function useInsightActionMutations() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: keys.actions });
  return {
    create: useMutation({
      mutationFn: (body: InsightActionInput) => api.createInsightAction(body),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; body: SurveyActionUpdateInput }) =>
        api.updateInsightAction(input.id, input.body),
      onSuccess: done,
    }),
  };
}

export function useMonthReading(period: Period, teamId: string | null, language: Lang) {
  return useQuery({
    queryKey: keys.reading(period, teamId, language),
    queryFn: ({ signal }) =>
      api.getMonthReading({ period, team_id: teamId ?? undefined, language }, signal),
    staleTime: 30_000,
    refetchInterval: (query) => readingPoll(query.state.data?.state),
    refetchIntervalInBackground: false,
    retry,
  });
}

export function useRequestMonthReading() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof api.requestMonthReading>[0]) =>
      api.requestMonthReading(body),
    onSuccess: (reading, body) =>
      client.setQueryData(keys.reading(body.period, body.team_id, body.language), reading),
  });
}

export function useMonthReport() {
  return useMutation({
    mutationFn: (input: { period: Period; language: Lang; named: boolean }) =>
      api.downloadMonthReport(input.period, input.language, input.named),
  });
}

export function useTeamAnalysis(params: { team?: string; other?: string; period?: Period }) {
  return useQuery({
    queryKey: [...keys.team, params.team ?? "first", params.other ?? "none", params.period ?? ""],
    queryFn: ({ signal }) =>
      api.getTeamAnalysis(
        { team_id: params.team, other_team_id: params.other, period: params.period },
        signal,
      ),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry,
  });
}

/** Not asked for a team that is too small to describe. */
export function useTeamReading(
  teamId: string | null,
  period: Period,
  language: Lang,
  enabled: boolean,
) {
  return useQuery({
    queryKey: keys.teamReading(teamId ?? "none", period, language),
    queryFn: ({ signal }) => api.getTeamReading({ team_id: teamId!, period, language }, signal),
    enabled: enabled && Boolean(teamId),
    staleTime: 30_000,
    refetchInterval: (query) => readingPoll(query.state.data?.state),
    refetchIntervalInBackground: false,
    retry,
  });
}

export function useRequestTeamReading() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof api.requestTeamReading>[0]) =>
      api.requestTeamReading(body),
    onSuccess: (reading, body) =>
      client.setQueryData(keys.teamReading(body.team_id, body.period, body.language), reading),
  });
}
