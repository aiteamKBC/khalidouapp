// Spec 021 part 3: Assessments > Logs reads and the report status change.
// Keys start with adminKey, so a sign-out or account change clears them. One
// bounded page per request; the previous page stays on screen while the next loads.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-logs";
import { csvFallbackName, csvRequest, logsParams, tabOf, type LogsSearch } from "../model/logs";
import type { ReportStatus } from "../model/logs";
import { adminKey } from "./admin-common";

const keys = {
  all: [...adminKey, "logs"] as const,
  list: (tab: string, kind: string, params: string) =>
    [...adminKey, "logs", "list", tab, kind, params] as const,
  timeline: (id: string) => [...adminKey, "logs", "timeline", id] as const,
};

export function useLogEvents(search: LogsSearch) {
  const tab = tabOf(search);
  const params = logsParams(search);
  return useQuery({
    queryKey: keys.list(tab, params.kind ?? "", JSON.stringify(params)),
    queryFn: ({ signal }) => api.listLogEvents(params, signal),
    enabled: tab !== "reports",
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useProblemReports(search: LogsSearch) {
  const tab = tabOf(search);
  const params = logsParams(search);
  return useQuery({
    queryKey: keys.list(tab, "report", JSON.stringify(params)),
    queryFn: ({ signal }) => api.listProblemReports(params, signal),
    enabled: tab === "reports",
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useAttemptTimeline(attemptId: string | null) {
  return useQuery({
    queryKey: keys.timeline(attemptId ?? ""),
    queryFn: ({ signal }) => api.attemptTimeline(attemptId!, signal),
    enabled: Boolean(attemptId),
    staleTime: 30_000,
  });
}

export function useUpdateProblemReport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; status: ReportStatus; note: string }) =>
      api.updateProblemReport(input.id, { status: input.status, note: input.note }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.all });
      // The overview's "problem reports" count changes too.
      void client.invalidateQueries({ queryKey: [...adminKey, "overview"] });
    },
  });
}

export function useLogsCsv() {
  return useMutation({
    mutationFn: (search: LogsSearch) => {
      const { path, params } = csvRequest(search);
      return api.downloadLogsCsv(path, params, csvFallbackName(search));
    },
  });
}
