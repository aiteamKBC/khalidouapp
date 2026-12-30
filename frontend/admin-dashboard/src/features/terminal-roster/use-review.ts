import { useEffect, useRef, useState } from "react";
import { currentRequestScope } from "@/api/client";
import { review, issue, type Filter, type Review } from "./api";

const initial: Filter = { tab: "terminal", page: 1, search: "" };

// Keep the grant and names out of persisted queries, browser history and other sessions.
export function useReview() {
  const [filter, setFilter] = useState(initial);
  const [data, setData] = useState<Review>();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!code) return;
    const id = window.setTimeout(() => setCode(""), 600_000);
    return () => window.clearTimeout(id);
  }, [code]);

  async function run(next: Filter | "issue") {
    if (active.current) return;
    const owner = currentRequestScope();
    const task = new AbortController();
    active.current = task;
    const current = () => !task.signal.aborted && currentRequestScope() === owner;
    setBusy(true);
    setError("");
    try {
      if (next === "issue") {
        setCode("");
        const granted = await issue(task.signal);
        if (current()) setCode(granted.code);
      } else {
        const result = await review(next, task.signal);
        if (current()) {
          setFilter(next);
          setData(result);
          if (result.imported_at) setCode("");
        }
      }
    } catch {
      if (current())
        setError(
          next === "issue"
            ? "Could not issue a code. Refresh to check for a completed import."
            : "Could not refresh this list. Check your access and connection.",
        );
    } finally {
      if (active.current === task) {
        active.current = null;
        if (current()) setBusy(false);
      }
    }
  }
  useEffect(() => {
    void run(initial);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);
  return { data, busy, filter, code, error, run, hide: () => setCode("") };
}
