import { useEffect, useRef, useState } from "react";
import { currentRequestScope } from "@/api/client";
import { issueCheck, latestCheck, type CheckReport } from "./api";

export { hrInstallerUrl } from "./api";

// One-shot actions. Never put a pairing code in query persistence or the URL.
export function useTerminalCheck() {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [report, setReport] = useState<CheckReport | null>();
  const [error, setError] = useState(false);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!code) return;
    const timeout = window.setTimeout(() => setCode(""), 600_000);
    return () => window.clearTimeout(timeout);
  }, [code]);

  async function run(action: "issue" | "latest") {
    if (active.current) return;
    const owner = currentRequestScope();
    const pending = new AbortController();
    const current = () => !pending.signal.aborted && currentRequestScope() === owner;
    active.current = pending;
    setBusy(true);
    setError(false);
    setReport(undefined);
    if (action === "issue") setCode("");
    try {
      if (action === "issue") {
        const result = await issueCheck(pending.signal);
        if (current()) setCode(result.code);
      } else {
        const result = await latestCheck(pending.signal);
        if (current()) setReport(result.last);
      }
    } catch {
      if (current()) setError(true);
    } finally {
      if (!pending.signal.aborted) setBusy(false);
      active.current = null;
    }
  }
  return { busy, code, report, error, run, hide: () => setCode("") };
}
