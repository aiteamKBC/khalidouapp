import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import * as api from "./api";
import type { Allocation, DeliveryConfig } from "./model/types";

export function useDeliveryStatus(identity: string, token?: string) {
  return useQuery({
    queryKey: ["task-delivery-status", identity],
    queryFn: ({ signal }) => api.deliveryStatus(token, signal),
    staleTime: 60_000,
  });
}
export function useManagerDelivery(
  taskId: string,
  identity: string,
  active: boolean,
  page: number,
  canBids: boolean,
) {
  const client = useQueryClient();
  const policy = useQuery({
    queryKey: ["task-delivery", identity, taskId],
    queryFn: ({ signal }) => api.getDelivery(taskId, undefined, false, signal),
    enabled: active,
    refetchInterval: (query) => (query.state.data?.auction_state === "open" ? 15_000 : false),
    refetchIntervalInBackground: false,
  });
  const bids = useQuery({
    queryKey: ["task-bids", identity, taskId, page],
    queryFn: ({ signal }) => api.getBids(taskId, page, signal),
    refetchInterval: policy.data?.auction_state === "open" ? 15_000 : false,
    refetchIntervalInBackground: false,
    enabled:
      active &&
      canBids &&
      Boolean(
        policy.data && policy.data.mode !== "direct" && policy.data.auction_state !== "awarded",
      ),
  });
  const action = useMutation({
    mutationFn: (operation: () => Promise<unknown>) => operation(),
    onSuccess: async () => {
      await Promise.all(
        [
          "task-delivery",
          "task-bids",
          "tasks",
          "project-summaries",
          "task-notifications",
          "task-history",
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  return {
    policy,
    bids,
    action,
    configure: (input: DeliveryConfig) =>
      action.mutateAsync(() => api.configureDelivery(taskId, input)),
    approveRequest: (input: DeliveryConfig) =>
      action.mutateAsync(() => api.approveRequest(taskId, input)),
    select: (bidId: string, note: string, shares: Allocation[]) =>
      action.mutateAsync(() => api.selectBid(taskId, bidId, note, shares)),
    reopen: () => action.mutateAsync(() => api.reopenAuction(taskId)),
    direct: (employeeId: string, points: number, note: string, shares: Allocation[]) =>
      action.mutateAsync(() => api.directAuction(taskId, employeeId, points, note, shares)),
    quality: (passed: boolean, creativity: boolean, note: string) =>
      action.mutateAsync(() => api.reviewQuality(taskId, passed, creativity, note)),
    approve: (bonus: number, note: string) =>
      action.mutateAsync(() => api.approveDelivery(taskId, bonus, note)),
    returnForChanges: (note: string) => action.mutateAsync(() => api.returnDelivery(taskId, note)),
    rejectRequest: (note: string) => action.mutateAsync(() => api.rejectRequest(taskId, note)),
    adjust: (employeeId: string, amount: string, reason: string, requestKey: string) =>
      action.mutateAsync(() => api.adjustPoints(taskId, employeeId, amount, reason, requestKey)),
  };
}
export function useEmployeeDelivery(token: string, taskId: string, active = true, auction = false) {
  const identity = jwtSubjectScopeKey(token);
  const client = useQueryClient();
  const status = useDeliveryStatus(identity, token);
  const policy = useQuery({
    queryKey: ["employee-task-delivery", identity, taskId, auction],
    queryFn: ({ signal }) => api.getDelivery(taskId, token, auction, signal),
    enabled: active && Boolean(taskId) && Boolean(status.data?.enabled),
    refetchInterval: auction ? 15_000 : false,
    refetchIntervalInBackground: false,
  });
  useEffect(() => {
    if (!active || !policy.isSuccess || !status.data?.enabled) return;
    let current = true;
    void api
      .markTaskOpened(token, taskId, auction)
      .then(() => {
        if (current)
          void client.invalidateQueries({
            queryKey: ["employee-portal", identity, "notifications"],
          });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [active, policy.isSuccess, status.data?.enabled, token, identity, taskId, auction, client]);
  const action = useMutation({
    mutationFn: (operation: () => Promise<unknown>) => operation(),
    onSuccess: async () => {
      await Promise.all(
        ["employee-task-delivery", "task-auctions", "task-history", "employee-portal"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });
  return {
    status,
    policy,
    action,
    bid: (points: number, note: string) =>
      action.mutateAsync(() => api.bid(token, taskId, points, note)),
    withdraw: () => action.mutateAsync(() => api.withdrawBid(token, taskId)),
    submit: (evidence: string) =>
      action.mutateAsync(() => api.submitDelivery(token, taskId, evidence)),
  };
}
export function useEmployeeAuctions(token: string, page: number) {
  const identity = jwtSubjectScopeKey(token);
  const status = useDeliveryStatus(identity, token);
  const query = useQuery({
    queryKey: ["task-auctions", identity, page],
    queryFn: ({ signal }) => api.auctions(token, page, signal),
    enabled: Boolean(status.data?.enabled),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  return { status, query };
}
export function useTaskHistory(
  token: string | undefined,
  page: number,
  expanded: boolean,
  employeeId?: string,
  adminIdentity?: string,
) {
  const identity = token ? jwtSubjectScopeKey(token) : `admin:${adminIdentity}:${employeeId}`;
  const status = useDeliveryStatus(identity, token);
  const query = useQuery({
    queryKey: ["task-history", identity, page],
    queryFn: ({ signal }) => api.taskHistory(token, page, signal, employeeId),
    enabled: expanded && Boolean(status.data?.enabled) && Boolean(token || employeeId),
  });
  return { status, query };
}
