import { apiFetch } from "@/api/client";

export type Filter = { tab: "terminal" | "employees"; page: number; search: string };
export type Assignment = { action: "link" | "unlink"; employee_id: string; number: string };
export type PairCommand = { device_number: string } | { connection_id: string };
export type Review = {
  connection: {
    id: string;
    last_seen: string | null;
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
