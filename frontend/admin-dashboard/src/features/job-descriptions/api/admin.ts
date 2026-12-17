// Spec 022 section 5: HR job description endpoints (HR and general admin;
// the server answers 403/404 to anyone else). Thin transport only; payloads
// are read by model/normalise.ts.

import { apiDownload, apiFetch, apiFetchWithMeta, withQuery } from "@/api/client";
import { fileNameFromDisposition, safeFileName } from "../../assessments/model/downloads";
import type { JdParams } from "../model/list-search";
import {
  normaliseDetail,
  normaliseImportPreview,
  normaliseImportResult,
  normaliseList,
  normaliseVersion,
} from "../model/normalise";
import type { DraftInput, ImportDecision } from "../model/types";

const base = "/job-descriptions";
const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
const id = (value: string) => encodeURIComponent(value);

/** PDFs and the combined file are built on the server; give them time. */
const FILE_TIMEOUT_MS = 180_000;

export async function listJobDescriptions(params: JdParams, signal?: AbortSignal) {
  const { data, meta } = await apiFetchWithMeta<unknown>(withQuery(base, params), { signal });
  return normaliseList(data, meta, params.page_size);
}

export const getJobDescription = async (jdId: string, signal?: AbortSignal) =>
  normaliseDetail(await apiFetch<unknown>(`${base}/${id(jdId)}`, { signal }));

/** A first Draft for an employee who has none (409 JD_DUPLICATE_EMPLOYEE otherwise). */
export const createJobDescription = async (employeeId: string, body: DraftInput) =>
  normaliseDetail(
    await apiFetch<unknown>(base, json("POST", { ...body, employee_id: employeeId })),
  );

export const createVersion = async (jdId: string) =>
  normaliseVersion(await apiFetch<unknown>(`${base}/${id(jdId)}/versions`, json("POST", {})));

export const saveDraft = async (versionId: string, body: DraftInput) =>
  normaliseVersion(await apiFetch<unknown>(`${base}/versions/${id(versionId)}`, json("PUT", body)));

export const sendVersion = (versionId: string) =>
  apiFetch<unknown>(`${base}/versions/${id(versionId)}/send`, json("POST", {}));

export const withdrawVersion = (versionId: string) =>
  apiFetch<unknown>(`${base}/versions/${id(versionId)}/withdraw`, json("POST", {}));

export type BulkSendScope = { ids: string[] } | { all_drafts: true };

export type BulkSendResult = {
  count: number;
  skipped: Record<string, number>;
  /** The ids actually sent, when the server lists them (null otherwise). */
  sentIds: string[] | null;
};

/** Dry run first, then the real send. Drafts the server cannot send are counted in `skipped`. */
export async function bulkSend(scope: BulkSendScope, dryRun: boolean): Promise<BulkSendResult> {
  const data = await apiFetch<{ count?: unknown; skipped?: unknown; sent_ids?: unknown }>(
    `${base}/send`,
    json("POST", { ...scope, dry_run: dryRun }),
  );
  const skipped: Record<string, number> = {};
  if (data?.skipped && typeof data.skipped === "object")
    for (const [code, value] of Object.entries(data.skipped as Record<string, unknown>))
      if (typeof value === "number" && value > 0) skipped[code] = value;
  const sentIds = Array.isArray(data?.sent_ids)
    ? data.sent_ids.filter((id): id is string => typeof id === "string")
    : null;
  return { count: typeof data?.count === "number" ? data.count : 0, skipped, sentIds };
}

export const remind = (jdId: string) =>
  apiFetch<unknown>(`${base}/${id(jdId)}/remind`, json("POST", {}));

export const attach = (jdId: string, employeeId: string) =>
  apiFetch<unknown>(`${base}/${id(jdId)}/attach`, json("POST", { employee_id: employeeId }));

export const setSignedOnPaper = (jdId: string, signedOn: string | null) =>
  apiFetch<unknown>(`${base}/${id(jdId)}/signed-on-paper`, json("PUT", { signed_on: signedOn }));

export const markRequestDone = (requestId: string) =>
  apiFetch<unknown>(`${base}/requests/${id(requestId)}`, json("PATCH", { status: "done" }));

export async function previewImport(file: File) {
  const form = new FormData();
  form.append("file", file);
  return normaliseImportPreview(
    await apiFetch<unknown>(`${base}/import/preview`, { method: "POST", body: form }),
  );
}

export const confirmImport = async (fileToken: string, decisions: ImportDecision[]) =>
  normaliseImportResult(
    await apiFetch<unknown>(
      `${base}/import/confirm`,
      json("POST", { file_token: fileToken, decisions }),
    ),
  );

// ---- files ----------------------------------------------------------------------

function save(blob: Blob, disposition: string | null, fallback: string) {
  const name = fileNameFromDisposition(disposition) ?? (safeFileName(fallback) || "download");
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

export async function downloadVersionPdf(versionId: string, fallbackName: string) {
  const { blob, contentDisposition } = await apiDownload(`${base}/versions/${id(versionId)}/pdf`, {
    timeoutMs: FILE_TIMEOUT_MS,
  });
  return save(blob, contentDisposition, fallbackName);
}

/** All approved, or the ticked job descriptions; each starts a new page. */
export async function downloadCombinedPdf(ids: string[] | null) {
  const { blob, contentDisposition } = await apiDownload(`${base}/pdf/combined`, {
    timeoutMs: FILE_TIMEOUT_MS,
    jsonBody: ids ? { ids } : {},
  });
  return save(blob, contentDisposition, "Job descriptions.pdf");
}

export async function downloadCsv(filters: Record<string, string | number | undefined>) {
  const { blob, contentDisposition } = await apiDownload(withQuery(`${base}/export.csv`, filters), {
    timeoutMs: FILE_TIMEOUT_MS,
  });
  return save(blob, contentDisposition, "Job descriptions.csv");
}
