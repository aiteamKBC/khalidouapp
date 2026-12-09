import { apiFetch, apiFetchWithMeta, apiImageFile, ApiClientError, withQuery } from "@/api/client";
import type {
  ContentItem,
  ContentVersion,
  VersionSummary,
  Department,
  DraftDefinition,
  DraftEditorData,
  EmployeeProfile,
  EmployeeRow,
  HciContextData,
  HciGrantRow,
  HciPage,
  Instrument,
  ListInput,
  ModuleCode,
  PageMeta,
  PermissionOption,
  ProfileWrite,
  SourceAsset,
} from "./model/contracts";

async function page<T, Extra = object>(
  path: string,
  signal?: AbortSignal,
): Promise<HciPage<T, Extra>> {
  const result = await apiFetchWithMeta<T[]>(path, { signal });
  const keys = ["page", "page_size", "total", "total_pages"] as const;
  if (
    !Array.isArray(result.data) ||
    keys.some((key) => !Number.isInteger(result.meta[key]) || Number(result.meta[key]) < 0)
  )
    throw new ApiClientError(
      "The server returned an incomplete page. Try again.",
      "HCI_INVALID_RESPONSE",
      502,
    );
  return { data: result.data, meta: result.meta as unknown as PageMeta & Extra };
}
const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
export const getContext = (signal?: AbortSignal) =>
  apiFetch<HciContextData>("/hci/context", { signal });
export const getDepartments = (input: ListInput & { active?: boolean }, signal?: AbortSignal) =>
  page<Department>(withQuery("/hci/departments", { ...input }), signal);
export const getDepartment = (id: string, signal?: AbortSignal) =>
  apiFetch<Department>(`/hci/departments/${id}`, { signal });
export const createDepartment = (name: string) =>
  apiFetch<Department>("/hci/departments", json("POST", { name }));
export const updateDepartment = (
  id: string,
  body: { name: string; is_active: boolean; expected_revision: number },
) => apiFetch<Department>(`/hci/departments/${id}`, json("PATCH", body));
export const getEmployees = (
  input: ListInput & { department_id?: string; unassigned?: boolean },
  signal?: AbortSignal,
) => page<EmployeeRow>(withQuery("/hci/employees", { ...input }), signal);
export async function getProfile(id: string, signal?: AbortSignal) {
  const result = await apiFetch<EmployeeProfile>(`/hci/employees/${id}`, { signal });
  if (result.id !== id)
    throw new ApiClientError(
      "The employee response did not match this profile.",
      "HCI_IDENTITY_MISMATCH",
      502,
    );
  return result;
}
export const saveProfile = (id: string, body: ProfileWrite) =>
  apiFetch<EmployeeProfile>(`/hci/employees/${id}`, json("PUT", body));
export const getAccess = (input: ListInput, signal?: AbortSignal) =>
  page<HciGrantRow, { catalog: PermissionOption[] }>(
    withQuery("/hci/access", { ...input }),
    signal,
  );
export const saveAccess = (
  id: string,
  grants: Record<string, boolean>,
  expected_revision: number,
) =>
  apiFetch<{ revision: number }>(`/hci/access/${id}`, json("PUT", { grants, expected_revision }));
export const getInstruments = (
  input: ListInput & { module?: string; state?: string; active?: boolean },
  signal?: AbortSignal,
) => page<Instrument>(withQuery("/hci/content/instruments", { ...input }), signal);
export const createInstrument = (body: {
  code: string;
  title: string;
  module: ModuleCode;
  classification: string;
}) => apiFetch<Instrument>("/hci/content/instruments", json("POST", body));
export const setInstrumentStatus = (id: string, is_active: boolean, expected_revision: number) =>
  apiFetch<Instrument>(
    `/hci/content/instruments/${id}`,
    json("PATCH", { is_active, expected_revision }),
  );
export const getVersions = (id: string, input: ListInput, signal?: AbortSignal) =>
  page<VersionSummary, { instrument: Instrument }>(
    withQuery(`/hci/content/instruments/${id}/versions`, {
      page: input.page,
      page_size: input.page_size,
    }),
    signal,
  );
export const createVersion = (id: string, body: DraftDefinition) =>
  apiFetch<ContentVersion>(`/hci/content/instruments/${id}/versions`, json("POST", body));
export const getVersion = (id: string, signal?: AbortSignal) =>
  apiFetch<ContentVersion & { instrument: Instrument }>(`/hci/content/versions/${id}`, { signal });
export const getQuestions = async (id: string, input: ListInput, signal?: AbortSignal) => {
  const result = await page<ContentItem, { revision: number }>(
    withQuery(`/hci/content/versions/${id}/questions`, {
      page: input.page,
      page_size: input.page_size,
    }),
    signal,
  );
  if (!Number.isInteger(result.meta.revision) || result.meta.revision < 1)
    throw new ApiClientError(
      "The question preview could not be verified. Refresh this version.",
      "HCI_INVALID_REVISION",
      502,
    );
  return result;
};
export const getDraftEditor = (id: string, signal?: AbortSignal) =>
  apiFetch<DraftEditorData>(`/hci/content/versions/${id}/editor`, { signal });
export const saveVersion = (id: string, body: DraftDefinition & { expected_revision: number }) =>
  apiFetch<ContentVersion>(`/hci/content/versions/${id}`, json("PUT", body));
export const changeVersionState = (
  id: string,
  action: "submit" | "return" | "retire",
  expected_revision: number,
  review_note = "",
) =>
  apiFetch<ContentVersion>(
    `/hci/content/versions/${id}/actions/${action}`,
    json("POST", { expected_revision, review_note }),
  );
export const publishVersion = (
  id: string,
  body: {
    expected_revision: number;
    source_fidelity_confirmed: boolean;
    rights_confirmed: boolean;
    approval_reference: string;
    review_note: string;
  },
) => apiFetch<ContentVersion>(`/hci/content/versions/${id}/publish`, json("POST", body));
export const approveVersion = (id: string, body: Parameters<typeof publishVersion>[1]) =>
  apiFetch<ContentVersion>(`/hci/content/versions/${id}/approve`, json("POST", body));
export const cloneVersion = (id: string, label: string) =>
  apiFetch<ContentVersion>(withQuery(`/hci/content/versions/${id}/clone`, { label }), {
    method: "POST",
  });
// Upload only. The web UI never requests or renders the cleartext assessor endpoint.
export const uploadAssessor = (id: string, file: File, expected_revision: number) =>
  apiFetch<{ revision: number; assessor_ready: boolean }>(
    withQuery(`/hci/content/versions/${id}/assessor`, { expected_revision }),
    { method: "PUT", headers: { "Content-Type": "application/json" }, body: file },
  );
export const uploadAsset = (instrumentId: string, file: File) =>
  apiFetch<SourceAsset>(
    withQuery(`/hci/content/instruments/${instrumentId}/assets`, { filename: file.name }),
    {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    },
  );
export const getFigure = (id: string, signal?: AbortSignal) =>
  apiImageFile(`/hci/content/assets/${id}`, signal);
