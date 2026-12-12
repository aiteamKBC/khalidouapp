// Agent E admin endpoints: subjects, bank, editor, keys, import (contracts.md section 5).

import type { BankRow, ImportResult, Paged, Subject } from "../model/contracts";
import type {
  AnswerKeyRow,
  AnswerKeys,
  BankFilters,
  DraftSaveInput,
  TestCreateInput,
  TestDetail,
  TestMetadataInput,
  TestPreview,
} from "../model/admin-types";
import { apiFile, apiImageFile } from "@/api/client";
import { apiFetch, apiFetchWithMeta, jsonBody, withQuery } from "./http";
import { pageMeta } from "./admin-exams";

const base = "/assessments";

// ---- subjects -----------------------------------------------------------------

export const listSubjects = (signal?: AbortSignal) =>
  apiFetch<Subject[]>(`${base}/subjects`, { signal });

export const createSubject = (body: { code: string; name: string; name_ar: string }) =>
  apiFetch<Subject>(`${base}/subjects`, jsonBody("POST", body));

export const updateSubject = (
  id: string,
  body: { name?: string; name_ar?: string; is_active?: boolean; expected_revision: number },
) => apiFetch<Subject>(`${base}/subjects/${id}`, jsonBody("PATCH", body));

// ---- bank ---------------------------------------------------------------------

export async function listBank(
  filters: BankFilters,
  signal?: AbortSignal,
): Promise<Paged<BankRow>> {
  const { data, meta } = await apiFetchWithMeta<BankRow[]>(
    withQuery(`${base}/bank`, {
      search: filters.search.trim(),
      subject_id: filters.subject_id,
      level: filters.level,
      track: filters.track,
      kind: filters.kind,
      state: filters.state,
      mine: filters.mine ? true : undefined,
      page: filters.page,
    }),
    { signal },
  );
  const rows = Array.isArray(data) ? data : [];
  return { data: rows, meta: pageMeta(meta, rows.length, rows.length) };
}

export const createTest = (body: TestCreateInput) =>
  apiFetch<TestDetail>(`${base}/bank`, jsonBody("POST", body));

export const getTest = (id: string, signal?: AbortSignal) =>
  apiFetch<TestDetail>(`${base}/bank/${id}`, { signal });

export const updateTestMetadata = (id: string, body: TestMetadataInput) =>
  apiFetch<TestDetail>(`${base}/bank/${id}`, jsonBody("PATCH", body));

export const saveTestDraft = (id: string, body: DraftSaveInput) =>
  apiFetch<TestDetail>(`${base}/bank/${id}/draft`, jsonBody("PUT", body));

export const getTestPreview = (id: string, signal?: AbortSignal) =>
  apiFetch<TestPreview>(`${base}/bank/${id}/preview`, { signal });

export const getAnswerKeys = (id: string, versionId: string, signal?: AbortSignal) =>
  apiFetch<AnswerKeys>(`${base}/bank/${id}/versions/${versionId}/keys`, { signal });

export const saveAnswerKeys = (
  id: string,
  versionId: string,
  body: { keys: AnswerKeyRow[]; expected_revision: number },
) => apiFetch<AnswerKeys>(`${base}/bank/${id}/versions/${versionId}/keys`, jsonBody("PUT", body));

export const publishTest = (id: string, expected_revision: number) =>
  apiFetch<TestDetail>(`${base}/bank/${id}/publish`, jsonBody("POST", { expected_revision }));

export const retireTest = (id: string, expected_revision: number) =>
  apiFetch<TestDetail>(`${base}/bank/${id}/retire`, jsonBody("POST", { expected_revision }));

export const copyTest = (id: string) =>
  apiFetch<TestDetail>(`${base}/bank/${id}/copy`, jsonBody("POST", {}));

// ---- images (existing HCI content asset endpoints) ------------------------------

export const uploadTestImage = (instrumentId: string, file: File) =>
  apiFetch<{ id: string }>(
    withQuery(`/hci/content/instruments/${instrumentId}/assets`, { filename: file.name }),
    {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    },
  );

export const getTestImage = (assetId: string, signal?: AbortSignal) =>
  apiImageFile(`/hci/content/assets/${assetId}`, signal);

// ---- import -------------------------------------------------------------------

export function importFile(kind: "spreadsheet" | "word", file: File) {
  const form = new FormData();
  form.append("file", file);
  return apiFetch<ImportResult>(`${base}/imports/${kind}`, { method: "POST", body: form });
}

export const downloadImportTemplate = (format: "xlsx" | "csv") =>
  apiFile(`${base}/imports/template.${format}`);
