import { apiFetch } from "@/api/client";
import type { PersonalCycle } from "../model/personal";

export function readPersonalCycle(token: string, day: string, signal: AbortSignal) {
  return apiFetch<PersonalCycle>(
    "/employee-portal/monitoring?" +
      new URLSearchParams({ day, details: "true", arrivals: "true" }),
    { signal },
    token,
  );
}
