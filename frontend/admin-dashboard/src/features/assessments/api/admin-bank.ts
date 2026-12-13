// Agent E admin endpoints: subjects, bank, editor, keys, images, import, copy
// (backend/app/api/v1/assessments_content.py).
import type { BankRow, ImportResult, Language, PageMeta, Paged, Subject } from "../model/contracts";
import type {
  AnswerKeys,
  AnswerKeysInput,
  AnswerKeysSaved,
  BankFilters,
  CopyTestInput,
  DraftSaveInput,
  MarkerOption,
  SpreadsheetImportInput,
  TestCreateInput,
  TestDetail,
  TestMetadataInput,
  TestPeople,
  TestPeopleFilters,
  TestPreview,
  UploadedImage,
  WordImportInput,
} from "../model/admin-types";
import { apiFile, apiImageFile } from "@/api/client";
import { apiFetch, apiFetchWithMeta, jsonBody, withQuery } from "./http";
import { pageMeta } from "./admin-exams";

const base = "/assessments";
const test = (id: string) => `${base}/bank/${encodeURIComponent(id)}`;

// ---- subjects -----------------------------------------------------------------

export const listSubjects = (signal?: AbortSignal) =>
  apiFetch<Subject[]>(`${base}/subjects`, { signal });

export const createSubject = (body: { code: string; name: string; name_ar: string }) =>
  apiFetch<Subject>(`${base}/subjects`, jsonBody("POST", body));

export const updateSubject = (
  id: string,
  body: { name?: string; name_ar?: string; is_active?: boolean; expected_revision: number },
) => apiFetch<Subject>(`${base}/subjects/${encodeURIComponent(id)}`, jsonBody("PATCH", body));

// ---- markers ------------------------------------------------------------------

export const listMarkers = (signal?: AbortSignal) =>
  apiFetch<MarkerOption[]>(`${base}/markers`, { signal });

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
  apiFetch<TestDetail>(test(id), { signal });

export const updateTestMetadata = (id: string, body: TestMetadataInput) =>
  apiFetch<TestDetail>(test(id), jsonBody("PATCH", body));

export const saveTestDraft = (id: string, body: DraftSaveInput) =>
  apiFetch<TestDetail>(`${test(id)}/draft`, jsonBody("PUT", body));

export const getTestPreview = (
  id: string,
  params: { version_id?: string; language: Language },
  signal?: AbortSignal,
) => apiFetch<TestPreview>(withQuery(`${test(id)}/preview`, params), { signal });

export const getAnswerKeys = (id: string, versionId: string, signal?: AbortSignal) =>
  apiFetch<AnswerKeys>(`${test(id)}/versions/${encodeURIComponent(versionId)}/keys`, { signal });

export const saveAnswerKeys = (id: string, versionId: string, body: AnswerKeysInput) =>
  apiFetch<AnswerKeysSaved>(
    `${test(id)}/versions/${encodeURIComponent(versionId)}/keys`,
    jsonBody("PUT", body),
  );

/** 422 ASSESSMENT_PUBLISH_PROBLEMS: re-read the test; current_version.problems lists them. */
export const publishTest = (id: string, expected_revision: number) =>
  apiFetch<TestDetail>(`${test(id)}/publish`, jsonBody("POST", { expected_revision }));

/** expected_revision is the published version's revision. */
export const retireTest = (id: string, expected_revision: number) =>
  apiFetch<TestDetail>(`${test(id)}/retire`, jsonBody("POST", { expected_revision }));

export const copyTest = (id: string, body: CopyTestInput) =>
  apiFetch<TestDetail>(`${test(id)}/copy`, jsonBody("POST", body));

// ---- images (stored with the test; private, never cached) -------------------------

export const uploadTestImage = (instrumentId: string, file: File) =>
  apiFetch<UploadedImage>(withQuery(`${test(instrumentId)}/images`, { filename: file.name }), {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });

export const getTestImage = (instrumentId: string, assetId: string, signal?: AbortSignal) =>
  apiImageFile(`${test(instrumentId)}/images/${encodeURIComponent(assetId)}`, signal);

// ---- import -------------------------------------------------------------------

export function importSpreadsheet(input: SpreadsheetImportInput) {
  const form = new FormData();
  form.append("file", input.file);
  form.append("code", input.code);
  form.append("title", input.title);
  form.append("track", input.track);
  form.append("kind", input.kind);
  return apiFetch<ImportResult>(`${base}/imports/spreadsheet`, { method: "POST", body: form });
}

export function importWord(input: WordImportInput) {
  const form = new FormData();
  form.append("file", input.file);
  if (input.keys_file) form.append("keys_file", input.keys_file);
  if (input.code) form.append("code", input.code);
  if (input.title) form.append("title", input.title);
  form.append("track", input.track);
  form.append("kind", input.kind);
  return apiFetch<ImportResult>(`${base}/imports/word`, { method: "POST", body: form });
}

export const downloadImportTemplate = (format: "xlsx" | "csv") =>
  apiFile(`${base}/imports/template.${format}`);

// ---- People tab ---------------------------------------------------------------

const peopleQuery = (filters: TestPeopleFilters) => ({
  person_type: filters.person_type,
  team_id: filters.team_id,
  status: filters.status,
  taken_from: filters.taken_from,
  taken_to: filters.taken_to,
  search: filters.search?.trim() || undefined,
});

/** Who was given this test and how they did. Leaders: their teams' people only. */
export async function getTestPeople(
  id: string,
  filters: TestPeopleFilters & { page: number },
  signal?: AbortSignal,
): Promise<{ data: TestPeople; meta: PageMeta }> {
  const { data, meta } = await apiFetchWithMeta<TestPeople>(
    withQuery(`${test(id)}/people`, { ...peopleQuery(filters), page: filters.page }),
    { signal },
  );
  return { data, meta: pageMeta(meta, 25, data.rows.length) };
}

/** HR only: every row for the current filters as a spreadsheet file. */
export const exportTestPeople = (id: string, filters: TestPeopleFilters) =>
  apiFile(withQuery(`${test(id)}/people.csv`, peopleQuery(filters)));
