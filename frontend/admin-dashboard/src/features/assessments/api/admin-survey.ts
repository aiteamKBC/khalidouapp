// Agent B admin endpoints: schedule, survey windows, insights, actions (contracts.md section 4).

import type { SurveyAction, SurveyInsights, SurveyWindowSummary } from "../model/contracts";
import type {
  AssessmentSchedule,
  RolloutInput,
  SurveyActionInput,
  SurveyActionUpdateInput,
  SurveySettingsInput,
} from "../model/admin-types";
import { apiFetch, jsonBody, withQuery } from "./http";

const base = "/assessments";

export const getSchedule = (signal?: AbortSignal) =>
  apiFetch<AssessmentSchedule>(`${base}/schedule`, { signal });

export const createRollout = (body: RolloutInput) =>
  apiFetch<unknown>(`${base}/schedule/rollouts`, jsonBody("POST", body));

export const saveSurveySettings = (body: SurveySettingsInput) =>
  apiFetch<unknown>(`${base}/schedule/survey`, jsonBody("PUT", body));

export const listSurveyWindows = (signal?: AbortSignal) =>
  apiFetch<SurveyWindowSummary[]>(`${base}/survey/windows`, { signal });

export const remindSurveyWindow = (windowId: string) =>
  apiFetch<{ reminded: number } | null>(
    `${base}/survey/windows/${windowId}/remind`,
    jsonBody("POST", {}),
  );

export const getSurveyInsights = (params: { window_id?: string }, signal?: AbortSignal) =>
  apiFetch<SurveyInsights>(withQuery(`${base}/survey/insights`, params), { signal });

export const listSurveyActions = (params: { window_id?: string }, signal?: AbortSignal) =>
  apiFetch<SurveyAction[]>(withQuery(`${base}/survey/actions`, params), { signal });

export const createSurveyAction = (body: SurveyActionInput) =>
  apiFetch<SurveyAction>(`${base}/survey/actions`, jsonBody("POST", body));

export const updateSurveyAction = (id: string, body: SurveyActionUpdateInput) =>
  apiFetch<SurveyAction>(`${base}/survey/actions/${id}`, jsonBody("PATCH", body));
