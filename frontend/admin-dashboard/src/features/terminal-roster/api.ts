import { apiFetch } from "@/api/client";

export type Filter = { tab: "terminal" | "employees"; page: number; search: string };
export type Assignment = { action: "link" | "unlink"; employee_id: string; number: string };
export type Review = {
  imported_at: string | null;
  count: number;
  employees: number;
  rows: {
    id?: string;
    name: string;
    number: string;
    employee?: { id: string; name: string; code: string } | null;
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

export function issue(signal: AbortSignal) {
  return apiFetch<{ code: string; expires_in: number }>("/terminal-roster/codes", {
    method: "POST",
    signal,
  });
}
export function changeLink(payload: Assignment, signal: AbortSignal) {
  return apiFetch<{ linked: boolean }>("/terminal-roster/link", {
    method: "POST",
    signal,
    body: JSON.stringify(payload),
  });
}
