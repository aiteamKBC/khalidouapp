// Spec 024 phase 4: the same view for its two readers. The portal key holds the
// token's subject, so another employee on the same browser never sees it.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import * as api from "../api/own-results";
import { ANALYSIS_POLL_MS, analysisBusy, type OwnView } from "../model/own-results";
import { adminKey } from "./admin-common";

const poll = (view: OwnView | undefined) =>
  analysisBusy(view?.analysis.state) ? ANALYSIS_POLL_MS : false;

export function useOwnQuestionnaires(token: string) {
  return useQuery({
    queryKey: ["assessments-employee", jwtSubjectScopeKey(token), "questionnaires"],
    queryFn: ({ signal }) => api.ownQuestionnaires(token, signal),
    staleTime: 60_000,
    gcTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => poll(query.state.data),
  });
}

const personKey = (employeeId: string) =>
  [...adminKey, "person-questionnaires", employeeId] as const;

/** HR and General Admin only: never mounted in a team leader's view. */
export function usePersonQuestionnaires(employeeId: string) {
  return useQuery({
    queryKey: personKey(employeeId),
    queryFn: ({ signal }) => api.personQuestionnaires(employeeId, signal),
    staleTime: 60_000,
    retry: false,
    refetchInterval: (query) => poll(query.state.data),
  });
}

export function useWritePersonAnalysis(employeeId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.writePersonAnalysis(employeeId),
    onSuccess: (analysis) => {
      client.setQueryData<OwnView>(personKey(employeeId), (view) =>
        view ? { ...view, analysis } : view,
      );
      return client.invalidateQueries({ queryKey: personKey(employeeId) });
    },
  });
}
