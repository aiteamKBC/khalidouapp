import { useQuery } from "@tanstack/react-query";
import { employeeScreenshotPage } from "@/api/employee-portal";
import { retryTransientRequest } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { SCREENSHOT_REFRESH_INTERVAL_MS } from "@/lib/screenshot-display";

export function useEmployeeScreenshotHistory(token: string, mode: "day" | "month", value: string, page: number, today: string) {
  const live = page === 1 && value === (mode === "day" ? today : today.slice(0, 7));
  return useQuery({
    queryKey: ["employee-portal", jwtSubjectScopeKey(token), "screenshot-history", mode, value, page],
    queryFn: ({ signal }) => employeeScreenshotPage(token, { [mode]: value, page }, signal),
    staleTime: live ? SCREENSHOT_REFRESH_INTERVAL_MS : 60_000,
    refetchInterval: live ? SCREENSHOT_REFRESH_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    retry: retryTransientRequest,
    // Never display previous images across account, date or page changes.
  });
}
