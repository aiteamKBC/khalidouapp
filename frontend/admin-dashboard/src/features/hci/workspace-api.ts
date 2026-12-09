import { apiFetch, apiFetchWithMeta, ApiClientError, withQuery } from "@/api/client";
import type { HciPage, ListInput, PageMeta } from "./model/contracts";
import type {
  WorkspacePerson,
  WorkspaceCatalogItem,
  WorkspaceOverview,
  WorkspaceProfile,
  AnswerKeyPage,
  DepartmentAudience,
  Demonstration,
} from "./model/workspace";

async function page<T>(path: string, signal?: AbortSignal): Promise<HciPage<T>> {
  const result = await apiFetchWithMeta<T[]>(path, { signal });
  if (
    !Array.isArray(result.data) ||
    !["page", "page_size", "total", "total_pages"].every(
      (k) => Number.isInteger(result.meta[k]) && Number(result.meta[k]) >= 0,
    )
  )
    throw new ApiClientError(
      "The server returned an incomplete page.",
      "HCI_INVALID_RESPONSE",
      502,
    );
  return { data: result.data, meta: result.meta as unknown as PageMeta };
}
const json = (body: unknown): RequestInit => ({ method: "PUT", body: JSON.stringify(body) });
export const overview = (department_id: string, signal?: AbortSignal) =>
  apiFetch<WorkspaceOverview>(
    withQuery("/hci/workspace/overview", { department_id: department_id || undefined }),
    { signal },
  );
export const people = (
  input: ListInput & { department_id?: string; unassigned?: boolean },
  signal?: AbortSignal,
) => page<WorkspacePerson>(withQuery("/hci/workspace/employees", { ...input }), signal);
export const catalog = (
  input: ListInput & { module?: string; state?: string },
  signal?: AbortSignal,
) => page<WorkspaceCatalogItem>(withQuery("/hci/workspace/catalog", { ...input }), signal);
export async function profile(id: string, signal?: AbortSignal) {
  const value = await apiFetch<WorkspaceProfile>(`/hci/workspace/employees/${id}`, { signal });
  if (value.id !== id)
    throw new ApiClientError("The employee response did not match.", "HCI_IDENTITY_MISMATCH", 502);
  return value;
}
export const savePhoto = (id: string, photo_url: string | null, expected_revision: string) =>
  apiFetch<WorkspaceProfile>(
    `/hci/workspace/employees/${id}/photo`,
    json({ photo_url, expected_revision }),
  );
export const keys = (id: string, page: number, signal?: AbortSignal) =>
  apiFetch<AnswerKeyPage>(withQuery(`/hci/workspace/versions/${id}/answer-keys`, { page }), {
    signal,
  });
export const saveKey = (
  id: string,
  body: { expected_revision: number; item_id: string; answer: string; rationale: string },
) => apiFetch<{ revision: number }>(`/hci/workspace/versions/${id}/answer-keys`, json(body));
export const departmentAudience = (
  id: string,
  department_id: string,
  page: number,
  signal?: AbortSignal,
) =>
  apiFetch<DepartmentAudience>(
    withQuery(`/hci/workspace/campaigns/${id}/department-audience`, { department_id, page }),
    { signal },
  );
export const allocateDepartment = (
  id: string,
  body: {
    department_id: string;
    expected_revision: number;
    roster_fingerprint: string;
    excluded_ids: string[];
  },
) =>
  apiFetch<{ created: number; already_assigned: number }>(
    `/hci/workspace/campaigns/${id}/department-allocation`,
    { method: "POST", body: JSON.stringify(body) },
  );
export const demonstration = (id: string, signal?: AbortSignal) =>
  apiFetch<Demonstration>(`/hci/workspace/employees/${id}/demonstration`, { signal });
export const prepareDemonstration = (id: string) =>
  apiFetch<Demonstration>(`/hci/workspace/employees/${id}/demonstration`, { method: "POST" });
