// Spec 015: the exam list on /exam, for employees (after the code) and
// candidates. Same isolation as queries/station.ts: everything lives in the
// per-sign-in QueryClient of StationQueryScope, so nothing survives a sign-out.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/station";

export const EXAM_LIST_KEY = ["station", "exams"] as const;

/** POST /redeem: the employee's code opens the list; it is cached for the list screen. */
export function useRedeemCode() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.stationRedeem(code.trim()),
    onSuccess: (list) => client.setQueryData(EXAM_LIST_KEY, list),
  });
}

/**
 * GET /exams. Read again whenever the list screen opens (after an exam, a
 * closed exam or a resume), never on a timer: one request per visit.
 */
export function useExamList() {
  return useQuery({
    queryKey: EXAM_LIST_KEY,
    queryFn: ({ signal }) => api.stationExams(signal),
    staleTime: 5_000,
    refetchOnMount: true,
  });
}

/** Forget the cached list so the next list screen starts from the server. */
export function useForgetExamList() {
  const client = useQueryClient();
  return () => client.removeQueries({ queryKey: EXAM_LIST_KEY });
}

/** POST /exams/{request_id}/open: returns the details screen. */
export function useOpenExam() {
  return useMutation({ mutationFn: (requestId: string) => api.stationOpen(requestId) });
}
