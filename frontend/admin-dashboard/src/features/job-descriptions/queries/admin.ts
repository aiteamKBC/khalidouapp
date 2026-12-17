// Spec 022: query and action adapters for the HR job description screens.
// One bounded page per list request; the detail is one request; every write
// refreshes the list and the detail it touched.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import * as api from "../api/admin";
import { personOptions, teamOptions } from "../api/directory";
import type { JdParams } from "../model/list-search";
import type { DraftInput, ImportDecision } from "../model/types";

export type { BulkSendResult, BulkSendScope } from "../api/admin";
/** The company zone for HR timestamps (GET /assessments/settings). */
export { useCompanyTimeZone } from "../../assessments/queries/own-device";
export type { PersonOption, TeamOption } from "../api/directory";

const root = ["job-descriptions", "admin"] as const;
const listKey = [...root, "list"] as const;
const detailKey = (id: string) => [...root, "detail", id] as const;

export const errorCode = (error: unknown) => (error instanceof ApiClientError ? error.code : null);
/** The server's error details (e.g. the record indexes of an import refusal). */
export const errorDetails = (error: unknown) =>
  error instanceof ApiClientError ? error.details : undefined;
export const errorStatus = (error: unknown) =>
  error instanceof ApiClientError ? error.status : null;
export const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

export function useJdList(params: JdParams, enabled = true) {
  return useQuery({
    queryKey: [...listKey, JSON.stringify(params)],
    queryFn: ({ signal }) => api.listJobDescriptions(params, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useJdDetail(id: string, enabled = true) {
  return useQuery({
    queryKey: detailKey(id),
    queryFn: ({ signal }) => api.getJobDescription(id, signal),
    enabled,
    staleTime: 15_000,
    retry: (count, error) => errorStatus(error) !== 404 && errorStatus(error) !== 403 && count < 2,
  });
}

export function useTeams(enabled = true) {
  return useQuery({
    queryKey: [...root, "teams"],
    queryFn: ({ signal }) => teamOptions(signal),
    enabled,
    staleTime: 10 * 60_000,
  });
}

export function usePeople(enabled = true) {
  return useQuery({
    queryKey: [...root, "people"],
    queryFn: ({ signal }) => personOptions(signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Refreshes the list, and the detail of `id` when given. */
function useRefresh() {
  const client = useQueryClient();
  return (id?: string | null) => {
    void client.invalidateQueries({ queryKey: listKey });
    if (id) void client.invalidateQueries({ queryKey: detailKey(id) });
  };
}

export function useJdActions() {
  const refresh = useRefresh();
  const after =
    <A extends unknown[], R>(
      run: (...args: A) => Promise<R>,
      jdOf: (...args: A) => string | null,
    ) =>
    async (...args: A) => {
      try {
        return await run(...args);
      } finally {
        refresh(jdOf(...args));
      }
    };
  return {
    create: useMutation({
      mutationFn: after(
        (input: { employeeId: string; body: DraftInput }) =>
          api.createJobDescription(input.employeeId, input.body),
        () => null,
      ),
    }),
    createVersion: useMutation({ mutationFn: after(api.createVersion, (jd: string) => jd) }),
    saveDraft: useMutation({
      mutationFn: after(
        (input: { jd: string; versionId: string; body: DraftInput }) =>
          api.saveDraft(input.versionId, input.body),
        (input) => input.jd,
      ),
    }),
    send: useMutation({
      mutationFn: after(
        (input: { jd: string; versionId: string }) => api.sendVersion(input.versionId),
        (input) => input.jd,
      ),
    }),
    withdraw: useMutation({
      mutationFn: after(
        (input: { jd: string; versionId: string }) => api.withdrawVersion(input.versionId),
        (input) => input.jd,
      ),
    }),
    remind: useMutation({ mutationFn: after(api.remind, (jd: string) => jd) }),
    attach: useMutation({
      mutationFn: after(
        (input: { jd: string; employeeId: string }) => api.attach(input.jd, input.employeeId),
        (input) => input.jd,
      ),
    }),
    signedOnPaper: useMutation({
      mutationFn: after(
        (input: { jd: string; signedOn: string | null }) =>
          api.setSignedOnPaper(input.jd, input.signedOn),
        (input) => input.jd,
      ),
    }),
    requestDone: useMutation({
      mutationFn: after(
        (input: { jd: string; requestId: string }) => api.markRequestDone(input.requestId),
        (input) => input.jd,
      ),
    }),
  };
}

/** "Send all drafts" / "Send ticked": count first, then send. */
export function useBulkSend() {
  const refresh = useRefresh();
  const count = useMutation({
    mutationFn: (scope: api.BulkSendScope) => api.bulkSend(scope, true),
  });
  const send = useMutation({
    mutationFn: async (scope: api.BulkSendScope) => {
      try {
        return await api.bulkSend(scope, false);
      } finally {
        refresh();
      }
    },
  });
  return { count, send };
}

export function useJdFiles() {
  return {
    pdf: useMutation({
      mutationFn: (input: { versionId: string; name: string }) =>
        api.downloadVersionPdf(input.versionId, input.name),
    }),
    combined: useMutation({ mutationFn: (ids: string[] | null) => api.downloadCombinedPdf(ids) }),
    csv: useMutation({
      mutationFn: (filters: Record<string, string | number | undefined>) =>
        api.downloadCsv(filters),
    }),
  };
}

export function useJdImport() {
  const refresh = useRefresh();
  return {
    preview: useMutation({ mutationFn: (file: File) => api.previewImport(file) }),
    confirm: useMutation({
      mutationFn: async (input: { fileToken: string; decisions: ImportDecision[] }) => {
        try {
          return await api.confirmImport(input.fileToken, input.decisions);
        } finally {
          refresh();
        }
      },
    }),
  };
}
