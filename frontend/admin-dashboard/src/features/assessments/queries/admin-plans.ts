import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-plans";
import type { PlanUpdateInput } from "../model/admin-types";
import { adminKey } from "./admin-common";

const keys = {
  criteria: (teamId: string) => [...adminKey, "criteria", teamId] as const,
  plans: [...adminKey, "plans"] as const,
};

export function useCriteria(teamId: string, enabled = true) {
  return useQuery({
    queryKey: keys.criteria(teamId),
    queryFn: ({ signal }) => api.getCriteria(teamId, signal),
    enabled: enabled && Boolean(teamId),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useCriteriaActions(teamId: string) {
  const client = useQueryClient();
  const store = (data: Awaited<ReturnType<typeof api.getCriteria>>) =>
    client.setQueryData(keys.criteria(teamId), data);
  return {
    save: useMutation({
      mutationFn: (body: string) => api.saveCriteria(teamId, body),
      onSuccess: store,
    }),
    reset: useMutation({ mutationFn: () => api.resetCriteria(teamId), onSuccess: store }),
    test: useMutation({
      mutationFn: (input: { employeeId: string; body?: string }) =>
        api.testCriteria(teamId, input.employeeId, input.body),
    }),
  };
}

/** One page of a team's plans for a month ("YYYY-MM"; empty = every month). */
export function usePlans(teamId: string, period: string, page: number, enabled = true) {
  return useQuery({
    queryKey: [...keys.plans, teamId, period || "any", page],
    queryFn: ({ signal }) =>
      api.listPlans({ team_id: teamId, period: period || undefined, page }, signal),
    enabled: enabled && Boolean(teamId),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    // A plan being generated settles within a minute; poll only while one is.
    refetchInterval: (query) =>
      query.state.data?.data.some((plan) => plan.status === "generating") ? 10_000 : false,
  });
}

export function usePlan(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...keys.plans, "one", id],
    queryFn: ({ signal }) => api.getPlan(id, signal),
    enabled: enabled && Boolean(id),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function usePlanActions() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: keys.plans });
  return {
    generate: useMutation({
      mutationFn: (employeeId: string) => api.generatePlan(employeeId),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; body: PlanUpdateInput }) =>
        api.updatePlan(input.id, input.body),
      onSuccess: done,
    }),
    publish: useMutation({
      mutationFn: (input: { id: string; revision: number }) =>
        api.publishPlan(input.id, input.revision),
      onSuccess: done,
    }),
  };
}
