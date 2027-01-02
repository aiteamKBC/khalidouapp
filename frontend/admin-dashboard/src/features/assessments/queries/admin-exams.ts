import { useEffect } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-exams";
import type { ExamDecisionInput, HumanMarksInput, RequestStage } from "../model/admin-types";
import type { ResultsParams } from "../model/results-list";
import type { ExemptionRef, SubmitReasonFilter } from "../model/exit-rule";
import { adminKey, errorStatus, newRequestKey } from "./admin-common";

const keys = {
  requests: [...adminKey, "requests"] as const,
  sessions: [...adminKey, "sessions"] as const,
  codes: [...adminKey, "exam-codes"] as const,
  results: [...adminKey, "results"] as const,
  marking: [...adminKey, "marking"] as const,
  employee: [...adminKey, "employee"] as const,
};

// ---- requests ---------------------------------------------------------------

export function useExamRequests(
  params: { stage: RequestStage; team_id?: string; page: number },
  enabled = true,
) {
  return useQuery({
    queryKey: [...keys.requests, params.stage, params.team_id ?? "all", params.page],
    queryFn: ({ signal }) => api.listExamRequests(params, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 20_000,
  });
}

/** Small count-only read for the overview (first page meta.total). */
export function useRequestCount(stage: RequestStage, enabled: boolean) {
  return useQuery({
    queryKey: [...keys.requests, stage, "all", 1],
    queryFn: ({ signal }) => api.listExamRequests({ stage, page: 1 }, signal),
    enabled,
    staleTime: 20_000,
    select: (page) => page.meta.total,
  });
}

function useInvalidate() {
  const client = useQueryClient();
  return (...groups: (readonly string[])[]) =>
    Promise.all(groups.map((queryKey) => client.invalidateQueries({ queryKey })));
}

export function useDecideRequest() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { id: string; role: "leader" | "hr"; body: ExamDecisionInput }) =>
      api.decideExamRequest(input.id, input.role, input.body),
    onSuccess: () => invalidate(keys.requests, keys.sessions, keys.codes),
  });
}

export function useAssignExam() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: {
      instrument_id: string;
      employee_ids: string[];
      request_key?: string;
      available_from?: string | null;
      available_until?: string | null;
    }) => api.assignExam({ ...input, request_key: input.request_key ?? newRequestKey() }),
    onSuccess: () => invalidate(keys.requests, keys.codes),
  });
}

// ---- codes and exam sessions (spec 015) ---------------------------------------

export const CODES_PAGE_SIZE = 20;
export const SESSIONS_PAGE_SIZE = 20;

/** Employees with exams ready for a code. The search is trimmed; "" means everyone. */
export function useExamCodesReady(params: { page: number; search: string }, enabled = true) {
  const search = params.search.trim();
  return useQuery({
    queryKey: [...keys.codes, "ready", search, params.page],
    queryFn: ({ signal }) =>
      api.listExamCodesReady(
        { page: params.page, page_size: CODES_PAGE_SIZE, search: search || undefined },
        signal,
      ),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 20_000,
  });
}

/** Count-only read for the overview (first page meta.total). */
export function useExamCodesReadyCount(enabled: boolean) {
  return useQuery({
    queryKey: [...keys.codes, "ready", "", 1],
    queryFn: ({ signal }) =>
      api.listExamCodesReady({ page: 1, page_size: CODES_PAGE_SIZE }, signal),
    enabled,
    staleTime: 20_000,
    select: (page) => page.meta.total,
  });
}

/**
 * Reveals one code for every exam ready for the employee. The caller shows the
 * code once and calls reset() when the window closes, so nothing keeps it.
 */
export function useRevealEmployeeCode() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (employeeId: string) => api.revealEmployeeExamCode(employeeId),
    gcTime: 0,
    onSettled: () => invalidate(keys.codes),
  });
}

export function useActiveExamSessions(page: number, enabled = true) {
  return useQuery({
    queryKey: [...keys.sessions, "active", page],
    queryFn: ({ signal }) =>
      api.listActiveExamSessions({ page, page_size: SESSIONS_PAGE_SIZE }, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
}

export function useActiveSessionCount(enabled: boolean) {
  return useQuery({
    queryKey: [...keys.sessions, "active", 1],
    queryFn: ({ signal }) =>
      api.listActiveExamSessions({ page: 1, page_size: SESSIONS_PAGE_SIZE }, signal),
    enabled,
    staleTime: 15_000,
    select: (page) => page.meta.total,
  });
}

/** Ends one person's exam session; for an employee his code's list ends too. */
export function useCloseExamSession() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (sessionId: string) => api.closeExamSession(sessionId),
    onSettled: () => invalidate(keys.sessions, keys.codes),
  });
}

// ---- results ------------------------------------------------------------------

export function useResultsGrid(params: { team_id?: string; subject_id?: string }, enabled = true) {
  return useQuery({
    queryKey: [...keys.results, "grid", params.team_id ?? "all", params.subject_id ?? "all"],
    queryFn: ({ signal }) => api.getResultsGrid(params, signal),
    enabled,
    staleTime: 60_000,
  });
}

/**
 * The answer sheet can hold answer keys (HR), so it is never kept once the
 * page closes and is not refetched in the background (each read is audited).
 */
/** HR resets an attempt from its answer sheet; every list refreshes. */
export function useResetAttempt() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { attemptId: string; reason: string; revision: number }) =>
      api.resetAttempt(input.attemptId, {
        reason: input.reason,
        expected_revision: input.revision,
      }),
    onSuccess: () => invalidate(keys.sessions, keys.requests, keys.results),
  });
}

export function useAnswerSheet(attemptId: string) {
  return useQuery({
    queryKey: [...keys.results, "answers", attemptId],
    queryFn: ({ signal }) => api.getAnswerSheet(attemptId, signal),
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: (count, error) => count < 2 && ![403, 404].includes(errorStatus(error) ?? 0),
  });
}

/** Spec 019: one bounded page of the Results list; the key holds every filter. */
export function useResults(params: ResultsParams, enabled = true) {
  return useQuery({
    queryKey: [...keys.results, "list", JSON.stringify(params)],
    queryFn: ({ signal }) => api.listResults(params, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useEmployeeAssessments(employeeId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...keys.employee, employeeId],
    queryFn: ({ signal }) => api.getEmployeeAssessments(employeeId, signal),
    enabled: enabled && Boolean(employeeId),
    staleTime: 60_000,
  });
}

/** HR only. Erases the attempt's answers and result; the row leaves every results list. */
export function useReleaseHeldResult() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ attemptId, revision }: { attemptId: string; revision: number }) =>
      api.releaseHeldResult(attemptId, revision),
    onSuccess: () => invalidate(keys.results, keys.employee),
  });
}

export function useDeleteAttempt() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (attemptId: string) => api.deleteAttempt(attemptId),
    onSuccess: () => invalidate(keys.results, keys.employee, keys.sessions, keys.marking),
  });
}

export function useResetPauseTime() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (attemptId: string) => api.resetPauseTime(attemptId),
    onSuccess: () => invalidate(keys.employee),
  });
}

// ---- exit exemption (spec 021) --------------------------------------------------

/**
 * HR: set (reason) or remove (null) "No forced submit" on a not-started
 * attempt or a ready exam request. Refreshes the person tables (profile, panel
 * and candidate page) and Codes & sessions.
 */
export function useExitExemption() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { ref: ExemptionRef; reason: string | null }) =>
      input.reason === null
        ? api.removeExitExemption(input.ref)
        : api.setExitExemption(input.ref, input.reason),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.employee }),
        client.invalidateQueries({ queryKey: [...adminKey, "candidates", "detail"] }),
        client.invalidateQueries({ queryKey: keys.sessions }),
        client.invalidateQueries({ queryKey: keys.codes }),
      ]),
  });
}

// ---- marking ------------------------------------------------------------------

export function useMarkingQueue(page: number, enabled = true, reason?: SubmitReasonFilter) {
  return useQuery({
    // Unfiltered page 1 shares its cache with useMarkingCount.
    queryKey: reason ? [...keys.marking, page, reason] : [...keys.marking, page],
    queryFn: ({ signal }) => api.listMarking(page, signal, reason),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 20_000,
  });
}

export function useMarkingCount(enabled: boolean) {
  return useQuery({
    queryKey: [...keys.marking, 1],
    queryFn: ({ signal }) => api.listMarking(1, signal),
    enabled,
    staleTime: 20_000,
    select: (page) => page.meta.total,
  });
}

/** "AI marked N answers, M sent to a person" for the tests this person marks. */
export function useAiMarkingSummary(enabled = true) {
  return useQuery({
    queryKey: [...keys.marking, "ai-summary"],
    queryFn: ({ signal }) => api.getAiMarkingSummary(signal),
    enabled,
    staleTime: 30_000,
  });
}

/** HR's "Mark with AI now". Every list, the queue and the sheet refresh afterwards. */
export function useMarkWithAi() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (attemptId: string) => api.markWithAi(attemptId),
    onSettled: () => client.invalidateQueries({ queryKey: adminKey }),
  });
}

/** HR changes an AI mark from the answer sheet; the sheet shows the new total. */
export function useChangeAiMark(attemptId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { itemId: string; mark: number; revision: number }) =>
      api.changeAiMark(attemptId, input.itemId, {
        mark: input.mark,
        expected_revision: input.revision,
      }),
    onSuccess: (sheet) => {
      client.setQueryData([...keys.results, "answers", attemptId], sheet);
      // Results, People and profile rows show the new total. The sheet is not
      // refetched: every read of it is audit-logged.
      void client.invalidateQueries({
        queryKey: adminKey,
        predicate: (query) => !query.queryKey.includes("answers"),
      });
    },
  });
}

// Attempts already reported as opened for marking in this tab (the server
// keeps one Logs entry per attempt per marker; this only saves the requests).
const markingReported = new Set<string>();

/**
 * Spec 021: tells the server once that this person opened the attempt in the
 * marking screen. Best effort: a failure never blocks marking.
 */
export function useMarkingOpened(attemptId: string) {
  useEffect(() => {
    if (markingReported.has(attemptId)) return;
    markingReported.add(attemptId);
    api.markingOpened(attemptId).catch(() => markingReported.delete(attemptId));
  }, [attemptId]);
}

/** Ask for one suggestion. The queue refreshes so the suggestion survives a reload. */
export function useSuggestMark() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { attemptId: string; itemId: string }) =>
      api.suggestMark(input.attemptId, input.itemId),
    onSuccess: () => invalidate(keys.marking),
  });
}

export function useSubmitMarks() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { attemptId: string; body: HumanMarksInput }) =>
      api.submitMarks(input.attemptId, input.body),
    onSuccess: () => invalidate(keys.marking, keys.results, keys.sessions, keys.requests),
  });
}
