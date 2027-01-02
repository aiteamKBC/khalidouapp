// Query and action adapters for the employee "My assessments" tab. Keys are
// scoped to the portal token's subject, so a different employee on the same
// browser never sees another employee's cached rows.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import * as api from "../api/employee";
import type { Language, PlanLanguage } from "../model/contracts";
import {
  CAPTURE_PAUSE_CONFIRM_POLL_MS,
  CAPTURE_PAUSE_RENEW_MS,
  capturePauseGate,
  mayRenewPause,
  pageCount,
  type CapturePause,
  type CapturePauseGate,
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
      return {
        rows: result.data,
        page,
        pages: pageCount(result.meta),
        total: result.meta.total ?? result.data.length,
      };
    },
    enabled,
    staleTime: 30_000,
    ...quiet,
  });
}

/** Exams ready to take now (approved, not yet submitted). */
export function useEmployeeReadyExams(token: string, enabled = true) {
  return useQuery({
    queryKey: keyFor(token, "ready-exams"),
    queryFn: ({ signal }) => api.employeeReadyExams(token, signal),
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
    // `plan` is null until a plan is published; that is an empty state.
    queryFn: ({ signal }) => api.employeePlan(token, signal),
    enabled,
    staleTime: 60_000,
    ...quiet,
  });
}

export function useEmployeeSurvey(token: string, language: Language, enabled = true) {
  return useQuery({
    queryKey: keyFor(token, "survey", language),
    queryFn: async ({ signal }) => {
      try {
        return await api.employeeSurvey(token, language, signal);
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

/**
 * Every figure of the open survey, fetched together when the form loads (never
 * when an answer is chosen), so image requests say nothing about answers.
 * Returns object URLs by asset id; they are revoked when the survey closes.
 */
export function useSurveyFigures(token: string, assetIds: readonly string[]) {
  const results = useQueries({
    queries: assetIds.map((assetId) => ({
      queryKey: keyFor(token, "survey-figure", assetId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.employeeSurveyFigure(token, assetId, signal),
      staleTime: Infinity,
      gcTime: 0,
      retry: 1,
      refetchOnWindowFocus: false,
    })),
  });
  const urls = useRef(new Map<string, { blob: Blob; url: string }>());
  const figures: Record<string, { url: string | null; failed: boolean; retry: () => void }> = {};
  assetIds.forEach((assetId, index) => {
    const result = results[index];
    let url: string | null = null;
    if (result?.data) {
      const known = urls.current.get(assetId);
      if (known && known.blob === result.data) url = known.url;
      else {
        if (known) URL.revokeObjectURL(known.url);
        url = URL.createObjectURL(result.data);
        urls.current.set(assetId, { blob: result.data, url });
      }
    }
    figures[assetId] = {
      url,
      failed: Boolean(result?.isError),
      retry: () => void result?.refetch(),
    };
  });
  useEffect(() => {
    const held = urls.current;
    return () => {
      held.forEach((entry) => URL.revokeObjectURL(entry.url));
      held.clear();
    };
  }, []);
  return figures;
}

/** A fresh idempotency key for one exam request (kept across retries of it). */
export function newRequestKey() {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `ereq-${random}`.slice(0, 80);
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

/** Start a paper offered on request; refreshes the overview so it moves to "Open now". */
export function useStartAvailable(token: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ instrumentId, requestKey }: { instrumentId: string; requestKey: string }) =>
      api.employeeStartAvailable(token, instrumentId, requestKey),
    onSettled: () => client.invalidateQueries({ queryKey: [ROOT, jwtSubjectScopeKey(token)] }),
  });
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
    // The server picks which language bodies to send, so read the plan again.
    onSettled: () => client.invalidateQueries({ queryKey: keyFor(token, "plan") }),
  });
}

/**
 * Pauses tracker screenshots while the survey or the wellbeing check-in is
 * open: renews every 60 s (server TTL 120 s), and ends on close, unmount and
 * pagehide. A failed renewal is retried on the next tick; capture resumes by
 * itself on the server when renewals stop.
 */
/**
 * Pause tracker screenshots while survey or check-in questions can be shown.
 *
 * - Renews only while the page is visible and focused; the server caps the
 *   total per survey window / check-in and refuses past it ("limit").
 * - Questions stay hidden ("waiting") until his desktop has confirmed the
 *   pause; until then the page asks the server every 2 s.
 */
export function useCapturePause(
  token: string,
  reason: CapturePauseReason | null,
  assignmentId?: string,
): { gate: CapturePauseGate; capSeconds: number | null } {
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const [state, setState] = useState({ confirmed: false, limit: false });
  const [capSeconds, setCapSeconds] = useState<number | null>(null);
  const confirmedRef = useRef(false);
  useEffect(() => {
    setState({ confirmed: false, limit: false });
    if (!reason) return;
    let active = true;
    // Past the cap nothing is renewed or polled again on this page.
    let limited = false;
    const apply = (value: CapturePause) => {
      if (!active) return;
      const confirmed = Boolean(value.paused_until) && value.capture_confirmed;
      confirmedRef.current = confirmed;
      setCapSeconds(value.cap_seconds);
      setState({ confirmed, limit: false });
    };
    const failed = (failure: unknown) => {
      if (!active) return;
      if (errorCode(failure) === "CAPTURE_PAUSE_LIMIT") {
        limited = true;
        confirmedRef.current = false;
        setState({ confirmed: false, limit: true });
      }
    };
    const onScreen = () => mayRenewPause(document.visibilityState, document.hasFocus());
    const pause = () => {
      if (!active || limited || !onScreen()) return;
      void api.employeeCapturePause(tokenRef.current, reason, assignmentId).then(apply, failed);
    };
    const resume = (keepalive: boolean) =>
      void api.employeeCaptureResume(tokenRef.current, keepalive).catch(() => undefined);
    confirmedRef.current = false;
    const check = () => {
      if (!active || limited || confirmedRef.current || !onScreen()) return;
      void api.employeeCapturePauseStatus(tokenRef.current, reason).then((value) => {
        if (!active) return;
        if (!value.paused_until) return pause();
        apply(value);
      }, failed);
    };
    pause();
    const renew = window.setInterval(pause, CAPTURE_PAUSE_RENEW_MS);
    const confirm = window.setInterval(check, CAPTURE_PAUSE_CONFIRM_POLL_MS);
    const onBack = () => {
      if (onScreen()) pause();
    };
    const onHide = () => resume(true);
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) pause();
    };
    window.addEventListener("focus", onBack);
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      active = false;
      window.clearInterval(renew);
      window.clearInterval(confirm);
      window.removeEventListener("focus", onBack);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      resume(false);
    };
  }, [reason, token, assignmentId]);
  return { gate: capturePauseGate(reason, state), capSeconds };
}
