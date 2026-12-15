import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-report";
import type { ReportFormat, ReportParams } from "../model/report";
import { selectionKey } from "../model/report";
import { adminKey, errorStatus } from "./admin-common";

// Spec 016. Keys start with adminKey, so a sign-out or account change clears
// them. The report holds answer keys (HR), so it is dropped once the page
// closes and is not refetched in the background.

const reportKey = (employeeId: string, params: ReportParams) =>
  [...adminKey, "report", employeeId, params.language, selectionKey(params.attemptIds)] as const;

export function useAssessmentReport(employeeId: string, params: ReportParams, enabled = true) {
  return useQuery({
    queryKey: reportKey(employeeId, params),
    queryFn: ({ signal }) => api.getReport(employeeId, params, signal),
    enabled,
    // Switching tests or language keeps the last report on screen until the next arrives.
    placeholderData: keepPreviousData,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: (count, error) => count < 2 && ![403, 404].includes(errorStatus(error) ?? 0),
  });
}

/**
 * Spec 019 Results side panel: the stored AI summary only (HR). A server
 * without the route answers 404, which the panel shows as "no summary yet".
 */
export function usePersonSummary(employeeId: string, enabled = true) {
  return useQuery({
    queryKey: [...adminKey, "report", employeeId, "stored-summary"],
    queryFn: ({ signal }) => api.getPersonSummary(employeeId, signal),
    enabled: enabled && Boolean(employeeId),
    staleTime: 60_000,
    retry: (count, error) => count < 1 && ![403, 404].includes(errorStatus(error) ?? 0),
  });
}

/**
 * Writes a new summary for the attempts on screen. The answer is the report
 * view, stored under the selection it was asked for (not whatever is picked
 * when it returns).
 */
export function useGenerateSummary(employeeId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { params: ReportParams; attemptIds: string[] }) =>
      api.generateSummary(employeeId, {
        attempt_ids: input.attemptIds,
        language: input.params.language,
      }),
    onSuccess: (report, input) => {
      client.setQueryData(reportKey(employeeId, input.params), report);
    },
  });
}

export function useDownloadReport(employeeId: string) {
  return useMutation({
    mutationFn: (input: ReportParams & { format: ReportFormat; confirmStale: boolean }) =>
      api.downloadReport(employeeId, input),
  });
}
