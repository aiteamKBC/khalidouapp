// Agent B admin endpoints: schedule, survey windows, insights, actions
// (backend/app/api/v1/assessments_open.py).
import type { SurveyAction, SurveyInsights, SurveyWindowSummary } from "../model/contracts";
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

/** 409 SURVEY_WINDOW_OPEN while the window is open; 404 SURVEY_NOT_FOUND before any closed one. */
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
