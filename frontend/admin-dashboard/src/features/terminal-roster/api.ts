import { apiFetch } from "@/api/client";

export type Filter = { tab: "terminal" | "employees"; page: number; search: string };
type Candidate = { name: string; id: string; code: string; reason: "name" | "code" | "similar" };
export type Review = {
  imported_at: string | null;
  count: number;
  employees: number;
  rows: {
    id?: string;
    name: string;
    number: string;
    suggestions?: Candidate[];
    ambiguous?: boolean;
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
