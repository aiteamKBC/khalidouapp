// Spec 014 query and action adapters for the candidate screens.
//
// Secrets: create, new password and reveal code return a value shown once.
// Those three calls deliberately do NOT use useMutation, whose cache keeps the
// last result after the dialog closes. useOneTimeCall hands the response to the
// caller and keeps nothing; only the non-secret detail is written to the cache.

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import * as api from "../api/admin-candidates";
import type {
  CandidateCreate,
  CandidateDetail,
  CandidateListStatus,
  CandidateOutcome,
} from "../model/candidates";
import {
  CANDIDATE_PAGE_SIZE,
  candidatesOnPeople,
  type CandidatePatch,
} from "../model/candidate-view";
import { useAssessmentAccess } from "./access";
import { adminKey, newRequestKey } from "./admin-common";

const keys = {
  all: [...adminKey, "candidates"] as const,
  lists: [...adminKey, "candidates", "list"] as const,
  detail: (id: string) => [...adminKey, "candidates", "detail", id] as const,
  options: [...adminKey, "candidates", "exam-options"] as const,
};

/** Whether the People page shows "Add candidate" and the Candidates tab (HR, switch on). */
export function useCandidatesTab() {
  const access = useAssessmentAccess();
  return candidatesOnPeople(access.data);
}

// ---- reads ----------------------------------------------------------------------

export function useCandidates(
  params: { status: CandidateListStatus; search: string; page: number },
  enabled = true,
) {
  const search = params.search.trim();
  return useQuery({
    queryKey: [...keys.lists, params.status, search, params.page],
    queryFn: ({ signal }) =>
      api.listCandidates(
        {
          status: params.status,
          search: search || undefined,
          page: params.page,
          page_size: CANDIDATE_PAGE_SIZE,
        },
        signal,
      ),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 20_000,
  });
}

export function useCandidate(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: ({ signal }) => api.getCandidate(id, signal),
    enabled: enabled && Boolean(id),
    staleTime: 15_000,
    retry: (count, error) =>
      count < 2 && !(error instanceof Error && "status" in error && error.status === 404),
  });
}

/** HR only. Published exam-track tests from any team, searched on the server. */
export function useCandidateExamOptions(search: string, enabled = true) {
  const term = search.trim();
  return useQuery({
    queryKey: [...keys.options, term],
    queryFn: ({ signal }) => api.listCandidateExamOptions(term, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

// ---- writes without secrets -------------------------------------------------------

function useCandidateCache() {
  const client = useQueryClient();
  return {
    put: (detail: CandidateDetail) => client.setQueryData(keys.detail(detail.id), detail),
    refreshLists: () => client.invalidateQueries({ queryKey: keys.lists }),
    refresh: (id: string) =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.detail(id) }),
        client.invalidateQueries({ queryKey: keys.lists }),
      ]),
    drop: (id: string) => {
      client.removeQueries({ queryKey: keys.detail(id) });
      return client.invalidateQueries({ queryKey: keys.lists });
    },
  };
}

export function useCandidateActions(id: string) {
  const cache = useCandidateCache();
  const saved = (detail: CandidateDetail) => {
    cache.put(detail);
    return cache.refreshLists();
  };
  // A failed write (often a stale revision) reloads the candidate so the next
  // try is made against what the server holds now.
  const reload = () => cache.refresh(id);
  return {
    update: useMutation({
      mutationFn: (body: CandidatePatch) => api.updateCandidate(id, body),
      onSuccess: saved,
      onError: reload,
    }),
    addExams: useMutation({
      mutationFn: (input: { instrument_ids: string[]; revision: number; request_key: string }) =>
        api.addCandidateExams(id, {
          instrument_ids: input.instrument_ids,
          expected_revision: input.revision,
          request_key: input.request_key,
        }),
      onSuccess: saved,
      onError: reload,
    }),
    removeExam: useMutation({
      mutationFn: (input: { requestId: string; revision: number }) =>
        api.removeCandidateExam(id, input.requestId, input.revision),
      onSuccess: saved,
      onError: reload,
    }),
    extend: useMutation({
      mutationFn: (input: { days: number; revision: number }) =>
        api.extendCandidate(id, input.days, input.revision),
      onSuccess: saved,
      onError: reload,
    }),
    outcome: useMutation({
      mutationFn: (input: { outcome: CandidateOutcome; revision: number }) =>
        api.recordCandidateOutcome(id, input.outcome, input.revision),
      // Hired returns {employee_id, invitation_sent}: he is an employee now and
      // leaves the candidate lists; reload rather than guess his new shape.
      onSettled: reload,
    }),
    remove: useMutation({
      mutationFn: (confirm: string) => api.deleteCandidate(id, confirm),
      onSuccess: () => cache.drop(id),
    }),
  };
}

// ---- writes that return a secret ----------------------------------------------------

/**
 * Runs a call whose response holds a one-time secret. Nothing is cached: the
 * caller receives the response and decides what to keep in its own state.
 * Concurrent clicks are ignored while one call is running.
 */
function useOneTimeCall<I, R>(
  call: (input: I) => Promise<R>,
  after: (input: I, result?: R) => unknown,
) {
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  const run = useCallback(
    async (input: I): Promise<R | undefined> => {
      if (running.current) return undefined;
      running.current = true;
      setPending(true);
      let result: R | undefined;
      try {
        result = await call(input);
        return result;
      } finally {
        running.current = false;
        setPending(false);
        void after(input, result);
      }
    },
    [call, after],
  );
  return { run, pending };
}

export function useCreateCandidate() {
  const client = useQueryClient();
  const call = useCallback(
    (body: Omit<CandidateCreate, "request_key"> & { request_key?: string }) =>
      api.createCandidate({ ...body, request_key: body.request_key ?? newRequestKey() }),
    [],
  );
  const after = useCallback(
    (_input: unknown, created?: Awaited<ReturnType<typeof api.createCandidate>>) => {
      if (created) client.setQueryData(keys.detail(created.candidate.id), created.candidate);
      return client.invalidateQueries({ queryKey: keys.lists });
    },
    [client],
  );
  return useOneTimeCall(call, after);
}

export function useIssuePassword(id: string) {
  const client = useQueryClient();
  const call = useCallback((revision: number) => api.issueCandidatePassword(id, revision), [id]);
  const after = useCallback(
    () => client.invalidateQueries({ queryKey: keys.detail(id) }),
    [client, id],
  );
  return useOneTimeCall(call, after);
}

export function useRevealCandidateCode(id: string) {
  const client = useQueryClient();
  const call = useCallback(() => api.revealCandidateCode(id), [id]);
  const after = useCallback(
    () => client.invalidateQueries({ queryKey: keys.detail(id) }),
    [client, id],
  );
  return useOneTimeCall<void, Awaited<ReturnType<typeof api.revealCandidateCode>>>(call, after);
}
