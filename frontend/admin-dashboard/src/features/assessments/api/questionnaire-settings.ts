// Spec 024 HR settings endpoints (contracts.md sections 1, 2, 4 and 7).
import type {
  AiCriteria,
  AiFeature,
  CareBody,
  CareSettings,
  CriteriaKind,
  FamilyBody,
  FamilySaved,
  PersonalTrial,
  QualitySettings,
  TeamPlacement,
  TeamTrial,
} from "../model/questionnaire-settings";
import { apiFetch, jsonBody } from "./http";

const base = "/assessments";
const id = (value: string) => encodeURIComponent(value);

export const saveFamily = (instrumentId: string, body: FamilyBody) =>
  apiFetch<FamilySaved>(`${base}/bank/tests/${id(instrumentId)}/family`, jsonBody("PATCH", body));

export const getCare = (signal?: AbortSignal) =>
  apiFetch<CareSettings>(`${base}/settings/care`, { signal });
export const saveCare = (body: CareBody) =>
  apiFetch<CareSettings>(`${base}/settings/care`, jsonBody("PUT", body));

export const getQuality = (signal?: AbortSignal) =>
  apiFetch<QualitySettings>(`${base}/settings/quality`, { signal });
export const saveQuality = (min_seconds_per_question: number) =>
  apiFetch<QualitySettings>(
    `${base}/settings/quality`,
    jsonBody("PUT", { min_seconds_per_question }),
  );

export const getAiStatus = (signal?: AbortSignal) =>
  apiFetch<{ features: AiFeature[] }>(`${base}/settings/ai-status`, { signal });

export const getAiCriteria = (kind: CriteriaKind, signal?: AbortSignal) =>
  apiFetch<AiCriteria>(`${base}/ai-criteria/${kind}`, { signal });
export const saveAiCriteria = (kind: CriteriaKind, body: string) =>
  apiFetch<AiCriteria>(`${base}/ai-criteria/${kind}`, jsonBody("PUT", { body }));
export const resetAiCriteria = (kind: CriteriaKind) =>
  apiFetch<AiCriteria>(`${base}/ai-criteria/${kind}/reset`, jsonBody("POST", {}));

/** The AI may retry once: a test can take well over a minute. */
const TEST_TIMEOUT_MS = 200_000;

/** Neither test is stored or shown to anyone else. */
export const testPersonalCriteria = (employee_id: string, body: string) =>
  apiFetch<PersonalTrial>(
    `${base}/ai-criteria/personal/test`,
    jsonBody("POST", { employee_id, body }),
    undefined,
    { timeoutMs: TEST_TIMEOUT_MS },
  );
export const testTeamCriteria = (team_id: string, body: string) =>
  apiFetch<TeamTrial>(
    `${base}/ai-criteria/team/test`,
    jsonBody("POST", { team_id, body }),
    undefined,
    { timeoutMs: TEST_TIMEOUT_MS },
  );

export const getTeamPlacement = (signal?: AbortSignal) =>
  apiFetch<TeamPlacement>(`${base}/team-placement`, { signal });
export const setPrimaryTeam = (employeeId: string, team_id: string) =>
  apiFetch<unknown>(`${base}/team-placement/${id(employeeId)}`, jsonBody("PUT", { team_id }));
export const applySingleTeams = () =>
  apiFetch<{ updated: number }>(`${base}/team-placement/apply-single`, jsonBody("POST", {}));
