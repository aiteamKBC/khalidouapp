// Agent A admin endpoints (contracts.md section 3). Thin transport only.

import type {
  ActiveExamSession,
  AdminResult,
  AttemptResult,
  EmployeeExamCode,
  ExamCodeReady,
  ExamRequest,
  MarkingItem,
  AiMarkingRun,
  AiMarkingSummary,
  MarkSuggestion,
  PageMeta,
  Paged,
  ResultsGrid,
} from "../model/contracts";
import type {
  AnswerSheet,
  DeletedAttempt,
  EmployeeAssessments,
  ExamDecisionInput,
  ExamDirectAssignInput,
  HumanMarksInput,
  RequestStage,
} from "../model/admin-types";
import type { ResultsParams } from "../model/results-list";
import {
  exemptionPath,
  markingParams,
  type ExemptionRef,
  type SubmitReasonFilter,
} from "../model/exit-rule";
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

// ---- codes and exam sessions (spec 015) ---------------------------------------

/** Employees with exams ready for a code (never candidates). */
/** HR: void this attempt so the person may take the exam again (spec 013). */
export const resetAttempt = (
  attemptId: string,
  body: { reason: string; expected_revision: number },
) => apiFetch<unknown>(`${base}/attempts/${attemptId}/reset`, jsonBody("POST", body));

export const listExamCodesReady = (
  params: { page: number; page_size: number; search?: string },
  signal?: AbortSignal,
) => paged<ExamCodeReady>(withQuery(`${base}/exam-codes/ready`, params), signal);

/** One code for every exam ready for this employee now. Returned once; never cached. */
export const revealEmployeeExamCode = (employeeId: string) =>
  apiFetch<EmployeeExamCode>(`${base}/employees/${encodeURIComponent(employeeId)}/exam-code`, {
    method: "POST",
  });

/** Active exam sessions only. */
export const listActiveExamSessions = (
  params: { page: number; page_size: number },
  signal?: AbortSignal,
) => paged<ActiveExamSession>(withQuery(`${base}/exam-sessions`, params), signal);

export const closeExamSession = (sessionId: string) =>
  apiFetch<{ closed: boolean }>(`${base}/exam-sessions/${encodeURIComponent(sessionId)}/close`, {
    method: "POST",
  });

// ---- results ------------------------------------------------------------------

export const getResultsGrid = (
  params: { team_id?: string; subject_id?: string },
  signal?: AbortSignal,
) => apiFetch<ResultsGrid>(withQuery(`${base}/results/grid`, params), { signal });

/**
 * HR rows include submitted questionnaires and conduct papers (track "open")
 * and, spec 019, candidates' exam attempts (row field person_type).
 */
export const listResults = (params: ResultsParams, signal?: AbortSignal) =>
  paged<AdminResult>(withQuery(`${base}/results`, params), signal);

/** HR only: releases a result held for HR review (the test is set to "after HR review"). */
export const releaseHeldResult = (attemptId: string, expectedRevision: number) =>
  apiFetch<unknown>(
    `${base}/attempts/${attemptId}/release`,
    jsonBody("POST", { expected_revision: expectedRevision }),
  );

/**
 * Spec 021, HR: "No forced submit for this attempt", before it starts. Set on
 * the opened attempt when there is one, else on the exam request (before the
 * person opens the exam; copied onto the attempt at open).
 */
const exemptionUrl = (ref: ExemptionRef) => {
  const path = exemptionPath(ref);
  if (!path) throw new Error("An attempt or exam request is required.");
  return `${base}${path}`;
};

export const setExitExemption = (ref: ExemptionRef, reason: string) =>
  apiFetch<unknown>(exemptionUrl(ref), jsonBody("PUT", { reason }));

export const removeExitExemption = (ref: ExemptionRef) =>
  apiFetch<unknown>(exemptionUrl(ref), { method: "DELETE" });

/** Spec 021: a person opened this attempt for marking (Logs "marking started", once per marker). */
export const markingOpened = (attemptId: string) =>
  apiFetch<{ logged: boolean }>(`${base}/attempts/${attemptId}/marking-opened`, { method: "POST" });

/** HR only: erases one attempt's answers and result (cannot be undone). */
export const deleteAttempt = (attemptId: string) =>
  apiFetch<DeletedAttempt>(`${base}/attempts/${attemptId}`, { method: "DELETE" });

/** HR only: one unfinished check-in gets its full screenshot-pause time again. */
export const resetPauseTime = (attemptId: string) =>
  apiFetch<{ id: string; remaining_seconds: number }>(
    `${base}/attempts/${attemptId}/pause-time/reset`,
    { method: "POST" },
  );

/** One attempt question by question. Every read is audit-logged on the server. */
export const getAnswerSheet = (attemptId: string, signal?: AbortSignal) =>
  apiFetch<AnswerSheet>(`${base}/attempts/${attemptId}/answers`, { signal });

export const getEmployeeAssessments = (employeeId: string, signal?: AbortSignal) =>
  apiFetch<EmployeeAssessments>(`${base}/employees/${employeeId}/assessments`, { signal });

// ---- marking ------------------------------------------------------------------

export const listMarking = (page: number, signal?: AbortSignal, reason?: SubmitReasonFilter) =>
  paged<MarkingItem>(withQuery(`${base}/marking`, markingParams(page, reason)), signal);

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
