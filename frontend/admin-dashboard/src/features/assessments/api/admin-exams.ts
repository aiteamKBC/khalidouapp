// Agent A admin endpoints (contracts.md section 3). Thin transport only.

import type {
  AdminResult,
  AttemptResult,
  ExamDevice,
  ExamRequest,
  ExamSession,
  MarkingItem,
  AiMarkingRun,
  AiMarkingSummary,
  MarkSuggestion,
  PageMeta,
  Paged,
  PairingCode,
  ResultsGrid,
  RevealedCode,
} from "../model/contracts";
import type {
  AnswerSheet,
  DeletedAttempt,
  EmployeeAssessments,
  ExamDecisionInput,
  ExamDeviceUpdateInput,
  ExamDirectAssignInput,
  HumanMarksInput,
  RequestStage,
} from "../model/admin-types";
import { apiFetch, apiFetchWithMeta, jsonBody, withQuery } from "./http";

const base = "/assessments";

/** Server paging meta is {page, page_size, total, total_pages}. */
export function pageMeta(
  meta: Record<string, unknown>,
  fallbackSize: number,
  length: number,
): PageMeta {
  const number = (key: string, fallback: number) =>
    typeof meta[key] === "number" ? (meta[key] as number) : fallback;
  const page_size = Math.max(1, number("page_size", Math.max(1, fallbackSize)));
  const total = number("total", length);
  return {
    page: number("page", 1),
    page_size,
    total,
    total_pages: number("total_pages", Math.ceil(total / page_size)),
  };
}

export async function paged<T>(path: string, signal?: AbortSignal): Promise<Paged<T>> {
  const { data, meta } = await apiFetchWithMeta<T[]>(path, { signal });
  const rows = Array.isArray(data) ? data : [];
  return { data: rows, meta: pageMeta(meta, rows.length, rows.length) };
}

// ---- requests ---------------------------------------------------------------

export const listExamRequests = (
  params: { stage: RequestStage; team_id?: string; page: number },
  signal?: AbortSignal,
) => paged<ExamRequest>(withQuery(`${base}/exam-requests`, params), signal);

export const decideExamRequest = (id: string, role: "leader" | "hr", body: ExamDecisionInput) =>
  apiFetch<ExamRequest>(`${base}/exam-requests/${id}/${role}-decision`, jsonBody("POST", body));

export const assignExam = (body: ExamDirectAssignInput) =>
  apiFetch<ExamRequest[]>(`${base}/exam-assignments`, jsonBody("POST", body));

/** The response carries request_revision: the reveal bumps the request revision. */
export const revealExamCode = (id: string, expected_revision: number) =>
  apiFetch<RevealedCode>(
    `${base}/exam-requests/${id}/code`,
    jsonBody("POST", { expected_revision }),
  );

// ---- sessions -----------------------------------------------------------------

export const listExamSessions = (
  params: { state: "waiting" | "in_progress" | "finished"; page: number },
  signal?: AbortSignal,
) => paged<ExamSession>(withQuery(`${base}/exam-sessions`, params), signal);

export const resetAttempt = (
  attemptId: string,
  body: { reason: string; expected_revision: number },
) => apiFetch<ExamSession>(`${base}/attempts/${attemptId}/reset`, jsonBody("POST", body));

// ---- devices ------------------------------------------------------------------

export const listExamDevices = (signal?: AbortSignal) =>
  apiFetch<ExamDevice[]>(`${base}/exam-devices`, { signal });

export const createExamDevice = (name: string) =>
  apiFetch<ExamDevice>(`${base}/exam-devices`, jsonBody("POST", { name }));

export const updateExamDevice = (id: string, body: ExamDeviceUpdateInput) =>
  apiFetch<ExamDevice>(`${base}/exam-devices/${id}`, jsonBody("PATCH", body));

export const pairExamDevice = (id: string, expected_revision: number) =>
  apiFetch<PairingCode>(
    `${base}/exam-devices/${id}/pairing-code`,
    jsonBody("POST", { expected_revision }),
  );

// ---- results ------------------------------------------------------------------

export const getResultsGrid = (
  params: { team_id?: string; subject_id?: string },
  signal?: AbortSignal,
) => apiFetch<ResultsGrid>(withQuery(`${base}/results/grid`, params), { signal });

/** HR rows include submitted questionnaires and conduct papers (track "open"). */
export const listResults = (
  params: { employee_id?: string; team_id?: string; kind?: string; page: number },
  signal?: AbortSignal,
) => paged<AdminResult>(withQuery(`${base}/results`, params), signal);

/** HR only: releases a result held for HR review (the test is set to "after HR review"). */
export const releaseHeldResult = (attemptId: string, expectedRevision: number) =>
  apiFetch<unknown>(
    `${base}/attempts/${attemptId}/release`,
    jsonBody("POST", { expected_revision: expectedRevision }),
  );

/** HR only: erases one attempt's answers and result (cannot be undone). */
export const deleteAttempt = (attemptId: string) =>
  apiFetch<DeletedAttempt>(`${base}/attempts/${attemptId}`, { method: "DELETE" });

/** One attempt question by question. Every read is audit-logged on the server. */
export const getAnswerSheet = (attemptId: string, signal?: AbortSignal) =>
  apiFetch<AnswerSheet>(`${base}/attempts/${attemptId}/answers`, { signal });

export const getEmployeeAssessments = (employeeId: string, signal?: AbortSignal) =>
  apiFetch<EmployeeAssessments>(`${base}/employees/${employeeId}/assessments`, { signal });

// ---- marking ------------------------------------------------------------------

export const listMarking = (page: number, signal?: AbortSignal) =>
  paged<MarkingItem>(withQuery(`${base}/marking`, { page }), signal);

export const submitMarks = (attemptId: string, body: HumanMarksInput) =>
  apiFetch<AttemptResult>(`${base}/attempts/${attemptId}/marks`, jsonBody("POST", body));

export const getAiMarkingSummary = (signal?: AbortSignal) =>
  apiFetch<AiMarkingSummary>(`${base}/marking/ai-summary`, { signal });

/** HR: mark this attempt's waiting written answers with AI now. Returns when done. */
export const markWithAi = (attemptId: string) =>
  apiFetch<AiMarkingRun>(`${base}/attempts/${attemptId}/mark-with-ai`, { method: "POST" });

/** HR: up to 20 waiting attempts in one call (the screen marks one at a time instead). */
export const markWaitingWithAi = (attemptIds?: string[]) =>
  apiFetch<{ attempts: AiMarkingRun[]; more_waiting: boolean }>(
    `${base}/marking/mark-with-ai`,
    jsonBody("POST", attemptIds ? { attempt_ids: attemptIds } : {}),
  );

/** HR changes an AI mark. The AI mark stays in the history; the total is recalculated. */
export const changeAiMark = (
  attemptId: string,
  itemId: string,
  body: { mark: number; expected_revision: number },
) =>
  apiFetch<AnswerSheet>(
    `${base}/attempts/${attemptId}/items/${encodeURIComponent(itemId)}/mark`,
    jsonBody("PUT", body),
  );

/** AI-suggested mark for one written answer. Advice only; never saved as a mark. */
export const suggestMark = (attemptId: string, itemId: string) =>
  apiFetch<MarkSuggestion>(
    `${base}/attempts/${attemptId}/items/${encodeURIComponent(itemId)}/suggest-mark`,
    { method: "POST" },
  );
