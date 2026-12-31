import { apiFetch, withQuery } from "@/api/client";
import type { Arrivals, ReportFilter, ReportOwner } from "./model/arrival";
type Response = { rows: Arrivals[]; more: boolean };
export function loadArrivals(
  { token, employeeId }: ReportOwner,
  filter: ReportFilter,
  signal: AbortSignal,
) {
  if (token !== undefined) {
    if (!token) throw Error("Sign in to continue.");
    return apiFetch<Response>(
      withQuery("/employee-portal/fingerprints/report", { start: filter.start, end: filter.end }),
      { signal },
      token,
    );
  }
  return apiFetch<Response>("/terminal-pair/report", {
    method: "POST",
    signal,
    body: JSON.stringify({ ...filter, employee_id: employeeId }),
  });
}
