// Spec 021 part 3: Assessments > Logs transport (HR and general admin only;
// the server answers 403 to everyone else). Thin: paths and bodies only.

import type { PageMeta } from "../model/contracts";
import type {
  LogEvent,
  LogRange,
  LogsParams,
  ProblemReport,
  ReportStatus,
  Timeline,
} from "../model/logs";
import { downloadFile } from "./downloads";
import { apiFetch, apiFetchWithMeta, jsonBody, withQuery } from "./http";
import { pageMeta, paged } from "./admin-exams";

/** A page of entries; `meta.range` is the days the server used (default: last 30). */
export async function listLogEvents(
  params: LogsParams,
  signal?: AbortSignal,
): Promise<{ data: LogEvent[]; meta: PageMeta & { range?: LogRange } }> {
  const { data, meta } = await apiFetchWithMeta<LogEvent[]>(
    withQuery("/assessments/logs/events", params),
    { signal },
  );
  const rows = Array.isArray(data) ? data : [];
  const range = (meta as { range?: LogRange }).range;
  return { data: rows, meta: { ...pageMeta(meta, rows.length, rows.length), range } };
}

export const listProblemReports = (params: LogsParams, signal?: AbortSignal) =>
  paged<ProblemReport>(withQuery("/assessments/logs/reports", params), signal);

export const updateProblemReport = (id: string, body: { status: ReportStatus; note: string }) =>
  apiFetch<ProblemReport>(
    `/assessments/logs/reports/${encodeURIComponent(id)}`,
    jsonBody("PATCH", body),
  );

export const attemptTimeline = (attemptId: string, signal?: AbortSignal) =>
  apiFetch<Timeline>(`/assessments/logs/attempts/${encodeURIComponent(attemptId)}/timeline`, {
    signal,
  });

/** The CSV of the current filter, saved under the server's file name. */
export const downloadLogsCsv = (path: string, params: LogsParams, fallbackName: string) =>
  downloadFile(withQuery(path, params), fallbackName);
