import { apiFetch, withQuery } from "@/api/client";
import type {
  Allocation,
  Auction,
  Bid,
  Delivery,
  DeliveryConfig,
  Page,
  TaskHistory,
} from "./model/types";

export const deliveryStatus = (token?: string, signal?: AbortSignal) =>
  apiFetch<{ enabled: boolean }>(
    `${token ? "/employee-portal" : ""}/task-delivery/status`,
    { signal },
    token,
  );
export const getDelivery = (
  taskId: string,
  token?: string,
  auction = false,
  signal?: AbortSignal,
) =>
  apiFetch<Delivery | null>(
    withQuery(`${token ? "/employee-portal" : ""}/tasks/${taskId}/delivery`, { auction }),
    { signal },
    token,
    // The shared client represents an empty/null envelope as {}.
  ).then((value) => (value?.task_id ? value : null));
export const configureDelivery = (id: string, input: DeliveryConfig) =>
  apiFetch<Delivery>(`/tasks/${id}/delivery`, {
    method: "POST",
    body: JSON.stringify(input),
  });
export const getBids = (id: string, page: number, signal?: AbortSignal) =>
  apiFetch<Page<Bid>>(withQuery(`/tasks/${id}/bids`, { page, page_size: 25 }), { signal });
export const selectBid = (id: string, bidId: string, note: string, allocations: Allocation[]) =>
  apiFetch<Delivery>(`/tasks/${id}/auction-award`, {
    method: "POST",
    body: JSON.stringify({ bid_id: bidId, note, allocations }),
  });
export const reopenAuction = (id: string) =>
  apiFetch<Delivery>(`/tasks/${id}/auction-reopen`, { method: "POST" });
export const directAuction = (
  id: string,
  employeeId: string,
  points: number,
  note: string,
  allocations: Allocation[],
) =>
  apiFetch<Delivery>(`/tasks/${id}/auction-direct`, {
    method: "POST",
    body: JSON.stringify({ employee_id: employeeId, points, note, allocations }),
  });
export const reviewQuality = (id: string, passed: boolean, creativity: boolean, note: string) =>
  apiFetch<Delivery>(`/tasks/${id}/quality-review`, {
    method: "POST",
    body: JSON.stringify({ passed, creativity_passed: creativity, note }),
  });
export const approveDelivery = (id: string, bonus: number, note: string) =>
  apiFetch(`/tasks/${id}/approve-review`, {
    method: "POST",
    body: JSON.stringify({ bonus_percent: bonus, note }),
  });
export const approveRequest = (id: string, config: DeliveryConfig) =>
  apiFetch(`/tasks/${id}/approve-request`, {
    method: "POST",
    body: JSON.stringify({ delivery: config }),
  });
export const returnDelivery = (id: string, note: string) =>
  apiFetch(`/tasks/${id}/return-review`, {
    method: "POST",
    body: JSON.stringify({ target_stage: "in_progress", note }),
  });
export const rejectRequest = (id: string, note: string) =>
  apiFetch(`/tasks/${id}/reject-request`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
export const auctions = (token: string, page: number, signal?: AbortSignal) =>
  apiFetch<Page<Auction>>(
    withQuery("/employee-portal/task-auctions", { page, page_size: 10 }),
    { signal },
    token,
  );
export const bid = (token: string, id: string, points: number, note: string) =>
  apiFetch<Delivery>(
    `/employee-portal/tasks/${id}/bid`,
    {
      method: "POST",
      body: JSON.stringify({ points, note }),
    },
    token,
  );
export const withdrawBid = (token: string, id: string) =>
  apiFetch(`/employee-portal/tasks/${id}/bid`, { method: "DELETE" }, token);
export const submitDelivery = (token: string, id: string, evidence: string) =>
  apiFetch<Delivery>(
    `/employee-portal/tasks/${id}/submit-delivery`,
    {
      method: "POST",
      body: JSON.stringify({ evidence }),
    },
    token,
  );
export const markTaskOpened = (token: string, id: string, auction: boolean) =>
  apiFetch(
    withQuery(`/employee-portal/tasks/${id}/opened`, { auction }),
    { method: "POST" },
    token,
  );
export const taskHistory = (
  token: string | undefined,
  page: number,
  signal?: AbortSignal,
  employeeId?: string,
) =>
  apiFetch<TaskHistory>(
    withQuery(token ? "/employee-portal/task-history" : `/employees/${employeeId}/task-history`, {
      page,
      page_size: 10,
    }),
    { signal },
    token,
  );
export const adjustPoints = (
  id: string,
  employeeId: string,
  amount: string,
  reason: string,
  requestKey: string,
) =>
  apiFetch(`/tasks/${id}/point-adjustments`, {
    method: "POST",
    body: JSON.stringify({ employee_id: employeeId, amount, reason, request_key: requestKey }),
  });
