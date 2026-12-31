import { useQuery } from "@tanstack/react-query";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { readPersonalCycle } from "../api/personal";

export function usePersonalCycle(
  token: string,
  employeeId: string,
  period: string,
  active: boolean,
) {
  return useQuery({
    queryKey: [
      "employee-portal",
      jwtSubjectScopeKey(token, employeeId),
      "personal-cycle",
      "arrivals",
      employeeId,
      period,
    ],
    queryFn: ({ signal }) => readPersonalCycle(token, period + "-25", signal),
    staleTime: 60_000,
    gcTime: 120_000,
    refetchOnWindowFocus: active,
    refetchInterval: active ? 60_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
  });
}
