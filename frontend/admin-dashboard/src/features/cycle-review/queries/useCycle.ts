import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { getCaptures, loadRows, workbook } from "../api/ledger";
import type { Range } from "../model/ledger";

const policy = {
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  staleTime: 30000,
  gcTime: 120000,
};
export function useCycle(scope: string, range: Range) {
  return useQuery({
    ...policy,
    queryKey: ["cycle-review", scope, range],
    queryFn: ({ signal }) => loadRows(range, signal),
  });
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
