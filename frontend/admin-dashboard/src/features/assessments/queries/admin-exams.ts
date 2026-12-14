import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-exams";
import type {
  ExamDecisionInput,
  ExamDeviceUpdateInput,
  HumanMarksInput,
  RequestStage,
} from "../model/admin-types";
import { adminKey, errorStatus, newRequestKey } from "./admin-common";

const keys = {
  requests: [...adminKey, "requests"] as const,
  sessions: [...adminKey, "sessions"] as const,
  devices: [...adminKey, "devices"] as const,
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
    onSuccess: () => invalidate(keys.requests, keys.sessions),
  });
}

export function useAssignExam() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { instrument_id: string; employee_ids: string[]; request_key?: string }) =>
      api.assignExam({ ...input, request_key: input.request_key ?? newRequestKey() }),
    onSuccess: () => invalidate(keys.requests),
  });
}

export function useRevealCode() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { id: string; revision: number }) =>
      api.revealExamCode(input.id, input.revision),
    onSettled: () => invalidate(keys.requests, keys.sessions),
  });
}

// ---- sessions -----------------------------------------------------------------

export function useExamSessions(
  params: { state: "waiting" | "in_progress" | "finished"; page: number },
  enabled = true,
) {
  return useQuery({
    queryKey: [...keys.sessions, params.state, params.page],
    queryFn: ({ signal }) => api.listExamSessions(params, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchInterval: params.state === "in_progress" ? 60_000 : false,
  });
}

export function useSessionCount(state: "waiting" | "in_progress", enabled: boolean) {
  return useQuery({
    queryKey: [...keys.sessions, state, 1],
    queryFn: ({ signal }) => api.listExamSessions({ state, page: 1 }, signal),
    enabled,
    staleTime: 15_000,
    select: (page) => page.meta.total,
  });
}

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

// ---- devices ------------------------------------------------------------------

export function useExamDevices(enabled = true) {
  return useQuery({
    queryKey: keys.devices,
    queryFn: ({ signal }) => api.listExamDevices(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useDeviceActions() {
  const invalidate = useInvalidate();
  const done = () => invalidate(keys.devices);
  return {
    create: useMutation({
      mutationFn: (name: string) => api.createExamDevice(name),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; body: ExamDeviceUpdateInput }) =>
        api.updateExamDevice(input.id, input.body),
      onSuccess: done,
    }),
    pair: useMutation({
      mutationFn: (input: { id: string; revision: number }) =>
        api.pairExamDevice(input.id, input.revision),
      onSettled: done,
    }),
  };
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

export function useResults(
  params: { employee_id?: string; team_id?: string; kind?: string; page: number },
  enabled = true,
) {
  return useQuery({
    queryKey: [
      ...keys.results,
      "list",
      params.employee_id ?? "all",
      params.team_id ?? "all",
      params.kind ?? "all",
      params.page,
    ],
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

// ---- marking ------------------------------------------------------------------

export function useMarkingQueue(page: number, enabled = true) {
  return useQuery({
    queryKey: [...keys.marking, page],
    queryFn: ({ signal }) => api.listMarking(page, signal),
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
