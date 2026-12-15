import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-exports";
import type { ExportJob, ExportLanguage, ExportRequest, ExportScope } from "../model/exports";
import { listPollInterval, pollInterval, scopeKey } from "../model/exports";
import { adminKey, errorCode, errorStatus } from "./admin-common";

// Spec 018. Keys start with adminKey, so a sign-out or account change clears
// them. Every read is bounded: one preview per settled scope, one job, and
// the admin's own last-7-days list. Polling runs only while a job is queued
// or running and stops by itself once it is ready, failed or expired.

const keys = {
  all: [...adminKey, "exports"] as const,
  list: [...adminKey, "exports", "list"] as const,
  job: (id: string) => [...adminKey, "exports", "job", id] as const,
  preview: (key: string) => [...adminKey, "exports", "preview", key] as const,
};

/** The value after it has stopped changing for `ms` milliseconds. */
function useSettled<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Live "N people, M attempts". Waits 400 ms after the last change; never retries a 4xx. */
export function useExportPreview(scope: ExportScope | null) {
  const text = scope ? scopeKey(scope) : "";
  const settled = useSettled(text, 400);
  const query = useQuery({
    queryKey: keys.preview(settled),
    queryFn: ({ signal }) => api.previewExport(JSON.parse(settled) as ExportScope, signal),
    enabled: Boolean(settled),
    staleTime: 0,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
    retry: (count, error) => count < 1 && (errorStatus(error) ?? 500) >= 500,
  });
  return { ...query, settling: text !== settled };
}

/** One job, polled every 2 s while queued or running. */
export function useExportJob(id: string | null, initial?: ExportJob) {
  return useQuery({
    queryKey: keys.job(id ?? ""),
    queryFn: ({ signal }) => api.getExport(id!, signal),
    enabled: Boolean(id),
    initialData: initial && initial.id === id ? initial : undefined,
    staleTime: 0,
    refetchInterval: (query) => pollInterval(query.state.data),
    refetchIntervalInBackground: false,
    retry: (count, error) => count < 2 && ![403, 404].includes(errorStatus(error) ?? 0),
  });
}

/** This admin's recent exports; polls only while one is still working. */
export function useRecentExports(enabled = true) {
  return useQuery({
    queryKey: keys.list,
    queryFn: ({ signal }) => api.listExports(signal),
    enabled,
    staleTime: 30_000,
    refetchInterval: (query) => listPollInterval(query.state.data),
    refetchIntervalInBackground: false,
  });
}

export function useExportActions() {
  const client = useQueryClient();
  /** After a summaries job finishes, the missing/stale counts change. Stable across renders. */
  const refreshPreviews = useCallback(
    () => client.invalidateQueries({ queryKey: [...adminKey, "exports", "preview"] }),
    [client],
  );
  const remember = (job: ExportJob) => {
    client.setQueryData(keys.job(job.id), job);
    void client.invalidateQueries({ queryKey: keys.list });
  };
  return {
    start: useMutation({
      mutationFn: (body: ExportRequest) => api.startExport(body),
      onSuccess: remember,
    }),
    summaries: useMutation({
      mutationFn: (body: { people: string[]; language: ExportLanguage }) =>
        api.startSummaries(body),
      onSuccess: remember,
    }),
    download: useMutation({
      mutationFn: async (job: ExportJob) => ({ job, ...(await api.downloadExport(job.id)) }),
      onError: (error) => {
        // 410 EXPORT_EXPIRED: the server has deleted the file; show it as expired.
        if (errorCode(error) === "EXPORT_EXPIRED" || errorStatus(error) === 410)
          void client.invalidateQueries({ queryKey: keys.all });
      },
    }),
    refreshPreviews,
  };
}
