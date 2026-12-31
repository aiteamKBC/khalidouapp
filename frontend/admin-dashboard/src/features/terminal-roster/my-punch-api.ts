import { apiFetch } from "@/api/client";

export type PersonalPunches = { times: string[]; more: boolean };

export function readMyPunches(token: string, period: string, page: number, signal: AbortSignal) {
  const params = new URLSearchParams({ period, page: String(page) });
  return apiFetch<PersonalPunches>("/employee-portal/fingerprints?" + params, { signal }, token);
}
