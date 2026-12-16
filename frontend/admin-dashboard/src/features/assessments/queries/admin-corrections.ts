import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-corrections";
import type { CorrectionInput } from "../model/corrections";
import { adminKey, errorStatus } from "./admin-common";

// Spec 020 part 3. Corrections live under the results key, so a save also
// refreshes the Results list, People rows and the answer sheet.
const results = [...adminKey, "results"] as const;
const correctionKey = (attemptId: string) => [...results, "correction", attemptId] as const;
const historyKey = (attemptId: string) => [...results, "corrections", attemptId] as const;

const noRetryOn = (count: number, error: Error) =>
  count < 2 && ![403, 404, 409].includes(errorStatus(error) ?? 0);

export function useCorrection(attemptId: string, enabled: boolean) {
  return useQuery({
    queryKey: correctionKey(attemptId),
    queryFn: ({ signal }) => api.getCorrection(attemptId, signal),
    enabled,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: noRetryOn,
  });
}

export function useCorrectionHistory(attemptId: string, enabled: boolean) {
  return useQuery({
    queryKey: historyKey(attemptId),
    queryFn: ({ signal }) => api.listCorrections(attemptId, signal),
    enabled,
    staleTime: 60_000,
    retry: noRetryOn,
  });
}

function useRefreshResults() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: results });
}

export function useSaveCorrection(attemptId: string) {
  const refresh = useRefreshResults();
  return useMutation({
    mutationFn: (body: CorrectionInput) => api.saveCorrection(attemptId, body),
    onSuccess: () => refresh(),
  });
}

export function useRemarkPreview(attemptId: string) {
  return useMutation({ mutationFn: () => api.previewRemark(attemptId) });
}

export function useApplyRemark(attemptId: string) {
  const refresh = useRefreshResults();
  return useMutation({
    mutationFn: (body: { expected_revision: number; reason: string; preview_hash: string }) =>
      api.applyRemark(attemptId, body),
    onSuccess: () => refresh(),
  });
}

/** "Refresh" after a conflict: read the saved result and the sheet again. */
export function useRefreshCorrection() {
  return useRefreshResults();
}
