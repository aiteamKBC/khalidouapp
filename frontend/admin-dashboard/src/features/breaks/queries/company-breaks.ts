import { useQuery } from "@tanstack/react-query";
import { apiFetch, currentAuthGeneration } from "@/api/client";
import { useAuth } from "@/lib/auth";
import { fixedBreakDrafts, type FixedBreak } from "@/lib/break-rules";

export function useCompanyBreaks(enabled: boolean) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ["company-breaks", user?.id, currentAuthGeneration()],
    enabled: enabled && Boolean(user),
    queryFn: async ({ signal }) =>
      fixedBreakDrafts(await apiFetch<FixedBreak[]>("/employees/break-defaults", { signal })),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return {
    rules: query.isSuccess && !query.isFetching ? query.data : undefined,
    isError: query.isError,
    retry: () => void query.refetch(),
  };
}
