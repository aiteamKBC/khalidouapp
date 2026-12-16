// Spec 021 part 3: Assessments > Logs transport (HR and general admin only;
// the server answers 403 to everyone else). Thin: paths and bodies only.

import type { LogEvent, LogsParams, ProblemReport, ReportStatus, Timeline } from "../model/logs";
import { downloadFile } from "./downloads";
import { apiFetch, jsonBody, withQuery } from "./http";
import { paged } from "./admin-exams";

export const listLogEvents = (params: LogsParams, signal?: AbortSignal) =>
  paged<LogEvent>(withQuery("/assessments/logs/events", params), signal);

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
