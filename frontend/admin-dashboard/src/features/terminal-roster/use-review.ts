import { useCallback, useEffect, useRef, useState } from "react";
import { currentRequestScope, ApiClientError } from "@/api/client";
import { useQueryClient } from "@tanstack/react-query";
import {
  review,
  pair,
  type PairCommand,
  type Note,
  reviewChange,
  changeLink,
  type Assignment,
  type Filter,
  type Review,
} from "./api";

const initial: Filter = { tab: "terminal", page: 1, search: "" };

// Keep the grant and names out of persisted queries, browser history and other sessions.
export function useReview() {
  const cache = useQueryClient();
  const [filter, setFilter] = useState(initial);
  const [data, setData] = useState<Review>();
  const [waitingUntil, waitUntil] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const active = useRef<AbortController | null>(null);
  const run = useCallback(
    async function run(next: Filter, action?: Assignment | PairCommand | Note) {
      if (active.current) return;
      const owner = currentRequestScope();
      const task = new AbortController();
      active.current = task;
      const current = () => !task.signal.aborted && currentRequestScope() === owner;
      setBusy(true);
      setError("");
      try {
        if (action && !("action" in action)) {
          await pair(action, task.signal);
          if (!current()) return;
          waitUntil("device_number" in action ? Date.now() + 180_000 : 0);
        } else if (action && (action.action === "label" || action.action === "acknowledge")) {
          await reviewChange(action, task.signal);
          if (!current()) return;
        } else if (action && (action.action === "link" || action.action === "unlink")) {
          await changeLink(action, task.signal);
          if (!current()) return;
          void cache.invalidateQueries({
            queryKey: ["employee"],
            predicate: (q) => q.queryKey[2] === action.employee_id,
          });
        }
        if (action && "action" in action && action.action !== "label")
          void cache.invalidateQueries({ queryKey: ["terminal-report"] });
        const result = await review(next, task.signal);
        if (current()) {
          setFilter(next);
          setData(result);
          if (result.connection?.directory_at) waitUntil(0);
          return true;
        }
      } catch (error) {
        if (current()) {
          if (action && "device_number" in action) {
            setError(
              error instanceof ApiClientError && error.status === 403
                ? "Check the device number or request a new one from the HR computer."
                : error instanceof ApiClientError && error.status === 409
                  ? "Check the paired computer and terminal. The existing directory belongs to one MB20."
                  : "Could not confirm approval. Refresh to check the current status.",
            );
          } else
            setError(
              action
                ? "Could not confirm the change. Refresh and check for a newer registration or an existing link."
                : "Could not refresh this list. Check your access and connection.",
            );
        }
      } finally {
        if (active.current === task) {
          active.current = null;
          if (current()) setBusy(false);
        }
      }
    },
    [cache],
  );
  useEffect(() => {
    void run(initial);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [run]);
  useEffect(() => {
    if (!waitingUntil || filter.tab !== "terminal" || data?.connection?.directory_at) return;
    const timer = window.setInterval(() => {
      if (Date.now() >= waitingUntil) {
        window.clearInterval(timer);
        return;
      }
      if (!document.hidden) void run(filter);
    }, 12000);
    return () => window.clearInterval(timer);
  }, [waitingUntil, data?.connection?.directory_at, filter, run]);
  return { data, busy, filter, error, run };
}
