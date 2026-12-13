// Agent B admin endpoints: schedule, survey windows, insights, actions
// (backend/app/api/v1/assessments_open.py).
import type {
  SurveyAction,
  SurveyInsights,
  SurveyReading,
  SurveyWindowSummary,
} from "../model/contracts";
import type {
  AssessmentSchedule,
  RolloutInput,
  RolloutResult,
  SurveyActionInput,
  SurveyActionUpdateInput,
  SurveyParticipation,
  SurveyRemindResult,
  SurveySettingsInput,
  SurveySettingsView,
} from "../model/admin-types";
import { apiFetch, jsonBody, withQuery } from "./http";

const base = "/assessments";

export const getSchedule = (signal?: AbortSignal) =>
  apiFetch<AssessmentSchedule>(`${base}/schedule`, { signal });

/** 409 HCI_WELLBEING_GOVERNANCE_REQUIRED when a wellbeing paper lacks the care details. */
export const createRollout = (body: RolloutInput) =>
  apiFetch<RolloutResult>(`${base}/schedule/rollouts`, jsonBody("POST", body));

export const getSurveySettings = (signal?: AbortSignal) =>
  apiFetch<SurveySettingsView>(`${base}/schedule/survey`, { signal });

export const saveSurveySettings = (body: SurveySettingsInput) =>
  apiFetch<SurveySettingsView>(`${base}/schedule/survey`, jsonBody("PUT", body));

export const listSurveyWindows = (signal?: AbortSignal) =>
  apiFetch<SurveyWindowSummary[]>(`${base}/survey/windows`, { signal });

export const getSurveyParticipation = (windowId: string, signal?: AbortSignal) =>
  apiFetch<SurveyParticipation>(
    `${base}/survey/windows/${encodeURIComponent(windowId)}/participation`,
    { signal },
  );

export const remindSurveyWindow = (windowId: string) =>
  apiFetch<SurveyRemindResult>(
    `${base}/survey/windows/${encodeURIComponent(windowId)}/remind`,
    jsonBody("POST", {}),
  );

/** HR "Close survey now". 409 SURVEY_NOT_OPEN when the window is no longer open. */
export const closeSurveyWindow = (windowId: string) =>
  apiFetch<SurveyWindowSummary>(
    `${base}/survey/windows/${encodeURIComponent(windowId)}/close`,
    jsonBody("POST", { confirm: true }),
  );

/** The latest AI reading of a window (made by the worker). */
export const getSurveyReading = (windowId: string, signal?: AbortSignal) =>
  apiFetch<SurveyReading>(`${base}/survey/windows/${encodeURIComponent(windowId)}/reading`, {
    signal,
  });

/** "Analyse again" (HR): 202 with the queued reading; 429 SURVEY_READING_TOO_SOON within a minute. */
export const requestSurveyReading = (windowId: string) =>
  apiFetch<SurveyReading>(
    `${base}/survey/windows/${encodeURIComponent(windowId)}/reading`,
    jsonBody("POST", {}),
  );

/** Live for open and closed windows. Default: the open window, else the latest closed one.
 * 404 SURVEY_NOT_FOUND before any window has opened. */
export const getSurveyInsights = (
  params: { window_id?: string; team_id?: string },
  signal?: AbortSignal,
) => apiFetch<SurveyInsights>(withQuery(`${base}/survey/insights`, params), { signal });

export const listSurveyActions = (
  params: { window_id?: string; status?: SurveyAction["status"] },
  signal?: AbortSignal,
) => apiFetch<SurveyAction[]>(withQuery(`${base}/survey/actions`, params), { signal });

export const createSurveyAction = (body: SurveyActionInput) =>
  apiFetch<SurveyAction>(`${base}/survey/actions`, jsonBody("POST", body));

export const updateSurveyAction = (id: string, body: SurveyActionUpdateInput) =>
  apiFetch<SurveyAction>(
    `${base}/survey/actions/${encodeURIComponent(id)}`,
    jsonBody("PATCH", body),
  );
