// Query and action adapters for the employee "My assessments" tab. Keys are
// scoped to the portal token's subject, so a different employee on the same
// browser never sees another employee's cached rows.
import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import * as api from "../api/employee";
import type { PlanLanguage } from "../model/contracts";
import {
  CAPTURE_PAUSE_RENEW_MS,
  type CapturePauseReason,
  type ExamRequestCreate,
  type SurveySubmit,
} from "../model/employeeAssessments";

// Existing open-track attempt engine (`/hci/me/assignments/*`), reused as is.
export {
  participantAccessDenied,
  useAssessmentEditor,
  useOwnAssessment,
  useOwnFigure,
  useParticipantActions,
} from "@/features/hci/queries/participant";
export { useUnsavedChanges } from "@/features/hci/queries/forms";

const ROOT = "assessments-employee";
const keyFor = (token: string, ...parts: unknown[]) => [ROOT, jwtSubjectScopeKey(token), ...parts];

const quiet = { retry: false, refetchOnWindowFocus: false, gcTime: 60_000 } as const;

export const errorCode = (error: unknown) => (error instanceof ApiClientError ? error.code : null);
export const errorStatus = (error: unknown) =>
  error instanceof ApiClientError ? error.status : null;
export const errorText = (error: unknown, fallback = "Couldn't load this. Try again.") =>
  error instanceof Error && error.message ? error.message : fallback;

export function useEmployeeOpenOverview(token: string, enabled = true) {
  return useQuery({
    queryKey: keyFor(token, "open"),
    queryFn: ({ signal }) => api.employeeOpenOverview(token, signal),
    enabled,
    staleTime: 30_000,
    ...quiet,
  });
}

export function useEmployeeCatalogue(token: string, enabled = true) {
  return useQuery({
    queryKey: keyFor(token, "catalogue"),
    queryFn: ({ signal }) => api.employeeCatalogue(token, signal),
    enabled,
    staleTime: 60_000,
    ...quiet,
  });
}

export function useEmployeeRequests(token: string, page: number, enabled = true) {
  return useQuery({
    queryKey: keyFor(token, "requests", page),
    queryFn: async ({ signal }) => {
      const result = await api.employeeRequests(token, page, signal);
      const meta = result.meta as { pages?: number; total?: number; page_size?: number };
      const pages =
        meta.pages ??
        (meta.total && meta.page_size ? Math.max(1, Math.ceil(meta.total / meta.page_size)) : 1);
      return { rows: result.data, page, pages, total: meta.total ?? result.data.length };
    },
    enabled,
    staleTime: 30_000,
    ...quiet,
  });
}

export function useEmployeeResults(token: string, enabled = true) {
  return useQuery({
    queryKey: keyFor(token, "results"),
    queryFn: ({ signal }) => api.employeeResults(token, signal),
    enabled,
    staleTime: 60_000,
    ...quiet,
  });
}

export function useEmployeePlan(token: string, enabled = true) {
  return useQuery({
    queryKey: keyFor(token, "plan"),
    queryFn: async ({ signal }) => {
      try {
        return await api.employeePlan(token, signal);
      } catch (error) {
        // No published plan yet is an empty state, not an error.
        if (error instanceof ApiClientError && error.status === 404) return null;
        throw error;
      }
    },
    enabled,
    staleTime: 60_000,
    ...quiet,
  });
}

export function useEmployeeSurvey(token: string, enabled = true) {
  return useQuery({
    queryKey: keyFor(token, "survey"),
    queryFn: async ({ signal }) => {
      try {
        return await api.employeeSurvey(token, signal);
      } catch (error) {
        // 404 means the survey window is closed.
        if (error instanceof ApiClientError && error.status === 404) return null;
        throw error;
      }
    },
    enabled,
    staleTime: Infinity,
    // The form is fetched once per visit and never kept after leaving it.
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
}

/** Request, cancel and refresh: every write refreshes this employee's lists. */
export function useEmployeeRequestActions(token: string) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: [ROOT, jwtSubjectScopeKey(token)] });
  const create = useMutation({
    mutationFn: (body: ExamRequestCreate) => api.employeeCreateRequest(token, body),
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: ({ id, revision }: { id: string; revision: number }) =>
      api.employeeCancelRequest(token, id, revision),
    onSettled: refresh,
  });
  return { create, cancel };
}

export function useSurveySubmit(token: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SurveySubmit) => api.employeeSurveySubmit(token, body),
    onSettled: () => client.invalidateQueries({ queryKey: keyFor(token, "open") }),
  });
}

export function usePlanLanguage(token: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (language: PlanLanguage) => api.employeePlanLanguage(token, language),
    onSuccess: (plan) => client.setQueryData(keyFor(token, "plan"), plan),
  });
}

/**
 * Pauses tracker screenshots while the survey or the wellbeing check-in is
 * open: renews every 60 s (server TTL 120 s), and ends on close, unmount and
 * pagehide. A failed renewal is retried on the next tick; capture resumes by
 * itself on the server when renewals stop.
 */
export function useCapturePause(token: string, reason: CapturePauseReason | null) {
  const tokenRef = useRef(token);
  tokenRef.current = token;
  useEffect(() => {
    if (!reason) return;
    let active = true;
    const pause = () => {
      if (active) void api.employeeCapturePause(tokenRef.current, reason).catch(() => undefined);
    };
    const resume = (keepalive: boolean) =>
      void api.employeeCaptureResume(tokenRef.current, keepalive).catch(() => undefined);
    pause();
    const timer = window.setInterval(pause, CAPTURE_PAUSE_RENEW_MS);
    const onHide = () => resume(true);
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) pause();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      resume(false);
    };
  }, [reason, token]);
}
