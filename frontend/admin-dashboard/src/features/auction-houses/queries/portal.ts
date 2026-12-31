import { useQuery } from "@tanstack/react-query";
import { employeeMe } from "@/api/employee-portal";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";

/** Who is signed in to the portal, under the same key the portal itself uses. */
export function usePortalPerson(token: string) {
  return useQuery({
    queryKey: ["employee-portal", jwtSubjectScopeKey(token), "me"],
    queryFn: () => employeeMe(token),
    staleTime: 5 * 60_000,
    retry: false,
  });
}
