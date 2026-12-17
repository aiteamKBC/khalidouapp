// Spec 018: bulk export of assessment results (HR and general admin only; the
// server returns 403 to anyone else). Thin transport only; shapes are in
// model/exports.ts and specs/018-results-export/contracts.md.

import type {
  ExportJob,
  ExportLanguage,
  ExportPreview,
  ExportRequest,
  ExportScope,
} from "../model/exports";
import { apiDownload, apiFetch, jsonBody } from "./http";

const base = "/assessments/admin/exports";

/** A sync export (up to 25 people) is built inside the request. */
const START_TIMEOUT_MS = 180_000;
/** Large files (a ZIP of report PDFs) take a while to stream. */
const DOWNLOAD_TIMEOUT_MS = 180_000;

export const previewExport = (scope: ExportScope, signal?: AbortSignal) =>
  apiFetch<ExportPreview>(`${base}/preview`, { ...jsonBody("POST", scope), signal });

export const startExport = (body: ExportRequest) =>
  apiFetch<ExportJob>(base, jsonBody("POST", body), undefined, { timeoutMs: START_TIMEOUT_MS });

/** This admin's jobs of the last 7 days, newest first (bounded by the server). */
export async function listExports(signal?: AbortSignal): Promise<ExportJob[]> {
  const result = await apiFetch<ExportJob[] | { data: ExportJob[] }>(base, { signal });
  return Array.isArray(result) ? result : (result?.data ?? []);
}

export const getExport = (id: string, signal?: AbortSignal) =>
  apiFetch<ExportJob>(`${base}/${encodeURIComponent(id)}`, { signal });

/** The file and its Content-Disposition; 410 EXPORT_EXPIRED once past its 24 hours. */
export const downloadExport = (id: string, signal?: AbortSignal) =>
  apiDownload(`${base}/${encodeURIComponent(id)}/download`, {
    signal,
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
  });

/** At most 50 people per job; always runs in the background. */
export const startSummaries = (body: { people: string[]; language: ExportLanguage }) =>
  apiFetch<ExportJob>(`${base}/summaries`, jsonBody("POST", body));
