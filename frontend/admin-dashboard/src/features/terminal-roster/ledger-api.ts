import { apiFetch, apiDownload } from "@/api/client";
import type { Period, Sheet, Punch } from "./model/punches";

export const listPunches = (filter: Period, signal: AbortSignal) =>
  apiFetch<Sheet>("/terminal-pair/ledger", {
    method: "POST",
    body: JSON.stringify(filter),
    signal,
  });
export const exportPunches = (filter: Period, signal: AbortSignal) =>
  apiDownload("/terminal-pair/ledger.xlsx", { jsonBody: filter, signal, timeoutMs: 40000 });
export const importPunches = (events: Punch[], signal: AbortSignal) =>
  apiFetch<{ added: number; duplicates: number }>("/terminal-pair/import-file", {
    method: "POST",
    body: JSON.stringify({ events }),
    signal,
  });
