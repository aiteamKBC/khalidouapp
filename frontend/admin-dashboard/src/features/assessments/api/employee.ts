// Employee-portal adapters for spec 013. Every call passes the portal token
// explicitly; the admin session is never used here.
import type {
  ExamCatalogue,
  ExamRequest,
  MyResults,
  OpenOverview,
  PlanLanguage,
  SurveyForm,
} from "../model/contracts";
import type {
  CapturePause,
  CapturePauseReason,
  EmployeePlan,
  ExamRequestCreate,
  SurveySubmit,
} from "../model/employeeAssessments";
import { apiFetch, apiFetchWithMeta, jsonBody, withQuery } from "./http";

const BASE = "/employee-portal/assessments";

export const employeeOpenOverview = (token: string, signal?: AbortSignal) =>
  apiFetch<OpenOverview>(`${BASE}/open`, { signal }, token);

export const employeeCatalogue = (token: string, signal?: AbortSignal) =>
  apiFetch<ExamCatalogue>(`${BASE}/catalogue`, { signal }, token);

export const employeeRequests = (token: string, page: number, signal?: AbortSignal) =>
  apiFetchWithMeta<ExamRequest[]>(withQuery(`${BASE}/exam-requests`, { page }), { signal }, token);

export const employeeCreateRequest = (token: string, body: ExamRequestCreate) =>
  apiFetch<ExamRequest>(`${BASE}/exam-requests`, jsonBody("POST", body), token);

export const employeeCancelRequest = (token: string, id: string, expectedRevision: number) =>
  apiFetch<ExamRequest>(
    `${BASE}/exam-requests/${encodeURIComponent(id)}/cancel`,
    jsonBody("POST", { expected_revision: expectedRevision }),
    token,
  );

export const employeeResults = (token: string, signal?: AbortSignal) =>
  apiFetch<MyResults>(`${BASE}/results`, { signal }, token);

export const employeePlan = (token: string, signal?: AbortSignal) =>
  apiFetch<EmployeePlan | null>(`${BASE}/plan`, { signal }, token);

export const employeePlanLanguage = (token: string, language: PlanLanguage) =>
  apiFetch<EmployeePlan>(`${BASE}/plan/language`, jsonBody("PUT", { language }), token);

export const employeeSurvey = (token: string, signal?: AbortSignal) =>
  apiFetch<SurveyForm>(`${BASE}/survey/current`, { signal }, token);

export const employeeSurveySubmit = (token: string, body: SurveySubmit) =>
  apiFetch<{ answered: true }>(`${BASE}/survey/current/responses`, jsonBody("POST", body), token);

export const employeeCapturePause = (token: string, reason: CapturePauseReason) =>
  apiFetch<CapturePause>(`${BASE}/capture-pause`, jsonBody("POST", { reason }), token);

/** `keepalive` lets the request finish while the page is being hidden or closed. */
export const employeeCaptureResume = (token: string, keepalive = false) =>
  apiFetch<void>(`${BASE}/capture-pause`, { method: "DELETE", keepalive }, token);
