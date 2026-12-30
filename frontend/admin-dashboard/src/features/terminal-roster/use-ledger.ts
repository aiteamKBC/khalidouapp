import { useEffect, useState, useRef, useCallback } from "react";
import { currentRequestScope } from "@/api/client";
import { cairoDate, type Punch, type Period, type Sheet } from "./model/punches";
import { listPunches, exportPunches, importPunches } from "./ledger-api";

export function useLedger(employeeId?: string) {
  const [query, setQuery] = useState<Period>(() => ({
    period: cairoDate(),
    search: "",
    page: 1,
    employee_id: employeeId,
  }));
  const [result, setResult] = useState<Sheet>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const last = useRef(query);
  const active = useRef<AbortController | null>(null);
  const run = useCallback(async (next: Period, action?: "export" | Punch[]) => {
    if (active.current || !next.period) return false;
    const owner = currentRequestScope();
    const task = new AbortController();
    active.current = task;
    const fresh = () => currentRequestScope() === owner && !task.signal.aborted;
    setBusy(true);
    setError("");
    try {
      if (action === "export") {
        const { blob } = await exportPunches(next, task.signal);
        if (!fresh()) return false;
        const a = document.createElement("a");
        const url = URL.createObjectURL(blob);
        a.href = url;
        a.download = "MB20-" + next.period + ".xlsx";
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 15000);
        return true;
      }
      if (action) {
        setReceipt("");
        const report = await importPunches(action, task.signal);
        if (!fresh()) return false;
        setReceipt(report.added + " imported · " + report.duplicates + " duplicates skipped");
      }
      const page = await listPunches(next, task.signal);
      if (!fresh()) return false;
      last.current = next;
      setQuery(next);
      setResult(page);
      return true;
    } catch {
      if (fresh())
        setError(
          action === "export"
            ? "Export unavailable. Try a shorter period or filter by ID."
            : action
              ? "Check the file, IDs and receipt before retrying. Duplicate punches will be skipped."
              : "Could not load punches. Check access and try again.",
        );
      return false;
    } finally {
      if (active.current === task) {
        active.current = null;
        if (fresh()) setBusy(false);
      }
    }
  }, []);
  useEffect(() => {
    void run(last.current);
    const timer = window.setInterval(() => {
      if (!document.hidden) void run(last.current);
    }, 60000);
    return () => {
      window.clearInterval(timer);
      active.current?.abort();
      active.current = null;
    };
  }, [run]);
  return { query, run, result, busy, error, receipt };
}
