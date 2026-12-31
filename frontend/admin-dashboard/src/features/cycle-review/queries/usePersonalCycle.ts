import { useQuery } from "@tanstack/react-query";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { readPersonalCycle } from "../api/personal";

export function usePersonalCycle(token: string, employeeId: string, period: string) {
  return useQuery({
    queryKey: [
      "employee-portal",
      jwtSubjectScopeKey(token, employeeId),
      "personal-cycle",
      employeeId,
      period,
    ],
    queryFn: ({ signal }) => readPersonalCycle(token, period + "-25", signal),
    staleTime: 60_000,
    gcTime: 120_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
