// Spec 014: query and action adapters for a candidate on the exam station.
// Same isolation as queries/station.ts: everything lives in the per-sign-in
// QueryClient of StationQueryScope, so nothing survives a sign-out.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/station";

export const CANDIDATE_EXAMS_KEY = ["station", "candidate", "exams"] as const;

/** POST /candidate/unlock: the code opens the list; the list is cached for the next screens. */
export function useCandidateUnlock() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.stationCandidateUnlock(code.trim()),
    onSuccess: (list) => client.setQueryData(CANDIDATE_EXAMS_KEY, list),
  });
}

/**
 * GET /candidate/exams. Read again whenever the list screen opens (after an
 * exam, a closed exam or the notice), never on a timer: one request per visit.
 */
export function useCandidateExams() {
  return useQuery({
    queryKey: CANDIDATE_EXAMS_KEY,
    queryFn: ({ signal }) => api.stationCandidateExams(signal),
    staleTime: 5_000,
    refetchOnMount: true,
  });
}

/** Forget the cached list so the next list screen starts from the server. */
export function useForgetCandidateExams() {
  const client = useQueryClient();
  return () => client.removeQueries({ queryKey: CANDIDATE_EXAMS_KEY });
}

/** POST /candidate/exams/{request_id}/open: returns the details screen (X3). */
export function useCandidateOpen() {
  return useMutation({ mutationFn: (requestId: string) => api.stationCandidateOpen(requestId) });
}
