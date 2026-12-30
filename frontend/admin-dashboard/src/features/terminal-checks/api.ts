import { API_BASE_URL, apiFetch } from "@/api/client";

export const hrInstallerUrl = API_BASE_URL + "/downloads/windows/hr";
export type CheckReport = { at: string; check_id: string; hr_version: string };

export function issueCheck(signal: AbortSignal) {
  return apiFetch<{ code: string; expires_in: number }>("/terminal-checks/codes", {
    method: "POST",
    signal,
  });
}

export function latestCheck(signal: AbortSignal) {
  return apiFetch<{ last: CheckReport | null }>("/terminal-checks/latest", { signal });
}
