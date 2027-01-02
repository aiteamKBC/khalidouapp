// Employee-portal adapters for spec 013. Every call passes the portal token
// explicitly; the admin session is never used here.
import type {
  ExamCatalogue,
  ExamRequest,
  Language,
  MyResults,
  PlanLanguage,
} from "../model/contracts";
import {
  capturePauseBody,
  type CapturePause,
  type CapturePauseReason,
  type EmployeePlan,
  type ExamRequestCreate,
  type OpenOverviewView,
  type PageMetaView,
  type SurveyFormView,
  type SurveySubmit,
} from "../model/employeeAssessments";
import { apiFetch, apiFetchWithMeta, jsonBody, withQuery } from "./http";
import { apiImageFile } from "@/api/client";

const BASE = "/employee-portal/assessments";

export const employeeOpenOverview = (token: string, signal?: AbortSignal) =>
  apiFetch<OpenOverviewView>(`${BASE}/open`, { signal }, token);

export const employeeCatalogue = (token: string, signal?: AbortSignal) =>
  apiFetch<ExamCatalogue>(`${BASE}/catalogue`, { signal }, token);

export const employeeRequests = async (token: string, page: number, signal?: AbortSignal) => {
  const result = await apiFetchWithMeta<ExamRequest[]>(
    withQuery(`${BASE}/exam-requests`, { page }),
    { signal },
    token,
  );
  return { data: result.data, meta: result.meta as Partial<PageMetaView> };
};

/** Exams ready to take: approved requests and exams HR assigned directly. */
export const employeeReadyExams = async (token: string, signal?: AbortSignal) => {
  const result = await apiFetchWithMeta<ExamRequest[]>(
    withQuery(`${BASE}/exam-requests`, { status: "approved", page_size: 50 }),
    { signal },
    token,
  );
  return result.data;
};

export const employeeCreateRequest = (token: string, body: ExamRequestCreate) =>
  apiFetch<ExamRequest>(`${BASE}/exam-requests`, jsonBody("POST", body), token);

export const employeeCancelRequest = (token: string, id: string, expectedRevision: number) =>
  apiFetch<ExamRequest>(
    `${BASE}/exam-requests/${encodeURIComponent(id)}/cancel`,
    jsonBody("POST", { expected_revision: expectedRevision }),
    token,
  );

export const employeeStartAvailable = (token: string, instrumentId: string, requestKey: string) =>
  apiFetch<{ assignment_id: string }>(
    `${BASE}/open/available/${encodeURIComponent(instrumentId)}/start`,
    jsonBody("POST", { request_key: requestKey }),
    token,
  );

export const employeeResults = (token: string, signal?: AbortSignal) =>
  apiFetch<MyResults>(`${BASE}/results`, { signal }, token);

export const employeePlan = (token: string, signal?: AbortSignal) =>
  apiFetch<EmployeePlan>(`${BASE}/plan`, { signal }, token);

export const employeePlanLanguage = (token: string, language: PlanLanguage) =>
  apiFetch<{ language: PlanLanguage }>(
    `${BASE}/plan/language`,
    jsonBody("PUT", { language }),
    token,
  );

export const employeeSurvey = (token: string, language: Language, signal?: AbortSignal) =>
  apiFetch<SurveyFormView>(withQuery(`${BASE}/survey/current`, { language }), { signal }, token);

/** One figure of the open survey. The portal fetches all of them on load. */
export const employeeSurveyFigure = (token: string, assetId: string, signal?: AbortSignal) =>
  apiImageFile(`${BASE}/survey/current/figures/${encodeURIComponent(assetId)}`, signal, token);

export const employeeSurveySubmit = (token: string, body: SurveySubmit) =>
  apiFetch<{ answered: true }>(`${BASE}/survey/current/responses`, jsonBody("POST", body), token);

/** `assignmentId` names the check-in on screen: each has its own pause allowance. */
export const employeeCapturePause = (
  token: string,
  reason: CapturePauseReason,
  assignmentId?: string,
) =>
  apiFetch<CapturePause>(
    `${BASE}/capture-pause`,
    jsonBody("POST", capturePauseBody(reason, assignmentId)),
    token,
  );

export const employeeCapturePauseStatus = (token: string, reason: CapturePauseReason) =>
  apiFetch<CapturePause>(`${BASE}/capture-pause?reason=${encodeURIComponent(reason)}`, {}, token);

/** `keepalive` lets the request finish while the page is being hidden or closed. */
export const employeeCaptureResume = (token: string, keepalive = false) =>
  apiFetch<void>(`${BASE}/capture-pause`, { method: "DELETE", keepalive }, token);
