import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { getCaptures, loadPage, workbook } from "../api/ledger";
import type { Range } from "../model/ledger";

const policy = {
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  staleTime: 30000,
  gcTime: 120000,
};
export function useCycle(scope: string, range: Range, arrivals = false) {
  const result = useInfiniteQuery({
    ...policy,
    queryKey: ["cycle-review", scope, range, "pages", arrivals],
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) => loadPage(range, pageParam, signal, arrivals),
    getNextPageParam: (page) => page.next ?? undefined,
  });
  const { isFetching, isError, hasNextPage, fetchNextPage } = result;
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false });
  }, [hasNextPage, isFetching, isError, fetchNextPage, result.data?.pages.length]);
  const data = useMemo(() => result.data?.pages.flatMap((page) => page.rows) ?? [], [result.data]);
  return { ...result, data };
}
export function useCaptures(scope: string, id: string, from: string, until: string, page: number) {
  return useQuery({
    ...policy,
    queryKey: ["cycle-captures", scope, id, from, until, page],
    queryFn: ({ signal }) => getCaptures(id, from, until, page, signal),
  });
}
export function useExport(range: Range) {
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => controller.current?.abort(), []);
  async function download(ids: string[]) {
    if (controller.current) return;
    const task = new AbortController();
    controller.current = task;
    setBusy(true);
    try {
      const blob = await workbook(range, ids, task.signal);
      task.signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "Khaliduo-" + range.start + "-" + range.end + ".xlsx";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      if (!task.signal.aborted) toast.error("Export failed. Refresh the sheet and try again.");
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }
  return { busy, download };
}
