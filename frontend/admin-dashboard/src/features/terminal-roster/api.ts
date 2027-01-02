import { apiFetch } from "@/api/client";

export type Filter = { tab: "terminal" | "employees" | "changes"; page: number; search: string };
export type Assignment = {
  action: "link" | "unlink";
  expected_name: string;
  employee_id: string;
  number: string;
};
export type PairCommand =
  { device_number: string; backup_for?: string } | { connection_id: string };
export type Note =
  | {
      action: "label";
      expected_name: string;
      label: string | null;
      number?: string;
      employee_id?: string;
    }
  | { action: "acknowledge"; token: string; number: string; employee_id: string | null };
export type Review = {
  alerts: number;
  connection: {
    id: string;
    failover_ready?: boolean;
    reader?: string | null;
    backups?: { id: string }[];
    last_seen: string | null;
    last_delivery_at?: string | null;
    last_device_at?: string | null;
    directory_at: string | null;
    mode: string;
  } | null;
  imported_at: string | null;
  count: number;
  employees: number;
  rows: {
    id?: string;
    name: string;
    number: string;
    employee?: { id: string; name: string; code: string } | null;
    last_punch?: string | null;
    present?: boolean;
    linked?: string | null;
    label?: string;
    change?: { token: string; before: string | null; kind: string; at: string | null };
  }[];
  more: boolean;
};

export function review(filter: Filter, signal: AbortSignal) {
  return apiFetch<Review>("/terminal-roster/review", {
    method: "POST",
    signal,
    body: JSON.stringify(filter),
  });
}

export function pair(command: PairCommand, signal: AbortSignal) {
  return apiFetch("/terminal-pair/" + ("device_number" in command ? "approve" : "disconnect"), {
    method: "POST",
    signal,
    body: JSON.stringify(command),
  });
}
export function changeLink(payload: Assignment, signal: AbortSignal) {
  return apiFetch<{ linked: boolean }>("/terminal-roster/link", {
    method: "POST",
    signal,
    body: JSON.stringify(payload),
  });
}
export function reviewChange({ action, ...payload }: Note, signal: AbortSignal) {
  return apiFetch("/terminal-roster/" + action, {
    method: "POST",
    signal,
    body: JSON.stringify(payload),
  });
}
