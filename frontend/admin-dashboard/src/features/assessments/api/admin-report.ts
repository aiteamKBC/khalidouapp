// Spec 016: the assessment report (HR and general admin only; the server
// returns 403 to anyone else). Thin transport only.

import type {
  AssessmentReport,
  ReportFormat,
  ReportLanguage,
  ReportParams,
  ReportSummary,
} from "../model/report";
import { reportSearch } from "../model/report";
import { apiDownload, apiFetch, jsonBody } from "./http";

const base = (employeeId: string) => `/assessments/people/${encodeURIComponent(employeeId)}/report`;

/** The summary call waits for OpenAI (timeout setting, one retry) on the server. */
// Two server tries of up to 90 s each (OPENAI_REPORT_TIMEOUT_SECONDS), plus margin.
const SUMMARY_TIMEOUT_MS = 200_000;
/** PDF rendering of every answer sheet can take longer than an ordinary read. */
const DOWNLOAD_TIMEOUT_MS = 120_000;

export const getReport = (employeeId: string, params: ReportParams, signal?: AbortSignal) =>
  apiFetch<AssessmentReport>(`${base(employeeId)}?${reportSearch(params)}`, { signal });

/**
 * Spec 019: the latest stored AI summary of one person, or null (never writes
 * one). Answered as the summary itself or as {summary}; both are accepted.
 */
export async function getPersonSummary(
  employeeId: string,
  signal?: AbortSignal,
): Promise<ReportSummary | null> {
  const body = await apiFetch<ReportSummary | { summary: ReportSummary | null } | null>(
    `/assessments/people/${encodeURIComponent(employeeId)}/summary`,
    { signal },
  );
  if (!body) return null;
  if ("text" in body) return body;
  return "summary" in body ? body.summary : null;
}

export const generateSummary = (
  employeeId: string,
  body: { attempt_ids: string[]; language: ReportLanguage },
) =>
  apiFetch<AssessmentReport>(`${base(employeeId)}/summary`, jsonBody("POST", body), undefined, {
    timeoutMs: SUMMARY_TIMEOUT_MS,
  });

export const downloadReport = (
  employeeId: string,
  params: ReportParams & { format: ReportFormat; confirmStale: boolean },
  signal?: AbortSignal,
) =>
  apiDownload(
    `${base(employeeId)}/download?${reportSearch(params, {
      format: params.format,
      confirm_stale: params.confirmStale,
    })}`,
    { signal, timeoutMs: DOWNLOAD_TIMEOUT_MS },
  );
