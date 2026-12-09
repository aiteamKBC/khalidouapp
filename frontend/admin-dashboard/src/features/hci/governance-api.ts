import { apiFetch, apiFetchWithMeta, withQuery } from "@/api/client";
import type { HciPage } from "./model/contracts";
import type {
  ActiveCatalog,
  AssessmentPlan,
  CatalogVersion,
  CatalogConfiguration,
  Coverage,
  ReportRelease,
  ReportSummary,
  Template,
  ValidationEvidence,
  SchedulingDefinition,
} from "./model/governance";
import type { Campaign } from "./model/delivery";
const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
async function page<T>(path: string, signal: AbortSignal): Promise<HciPage<T>> {
  const response = await apiFetchWithMeta<T[]>(path, { signal });
  return { data: response.data, meta: response.meta as unknown as HciPage<T>["meta"] };
}
export const options = (signal: AbortSignal) =>
  apiFetch<ActiveCatalog>("/hci/configuration/options", { signal });
export const defaults = (signal: AbortSignal) =>
  apiFetch<ActiveCatalog>("/hci/configuration/defaults", { signal });
export const catalogs = (p: number, signal: AbortSignal) =>
  page<CatalogVersion>(
    withQuery("/hci/configuration/versions", { page: p, page_size: 25 }),
    signal,
  );
export const catalog = (id: string, signal: AbortSignal) =>
  apiFetch<CatalogVersion>(`/hci/configuration/versions/${id}`, { signal });
export const createCatalog = (label: string, configuration: CatalogConfiguration) =>
  apiFetch<CatalogVersion>("/hci/configuration/versions", json("POST", { label, configuration }));
export const saveCatalog = (
  id: string,
  revision: number,
  label: string,
  configuration: CatalogConfiguration,
) =>
  apiFetch<CatalogVersion>(
    `/hci/configuration/versions/${id}`,
    json("PUT", { expected_revision: revision, label, configuration }),
  );
export const publishCatalog = (id: string, revision: number, reference: string) =>
  apiFetch<CatalogVersion>(
    `/hci/configuration/versions/${id}/publish`,
    json("POST", { expected_revision: revision, approval_reference: reference }),
  );
export const validation = (id: string, p: number, signal: AbortSignal) =>
  page<ValidationEvidence>(
    withQuery(`/hci/versions/${id}/validation`, { page: p, page_size: 25 }),
    signal,
  );
export const recordEvidence = (id: string, body: unknown) =>
  apiFetch<ValidationEvidence>(`/hci/versions/${id}/validation`, json("POST", body));
export const reviewEvidence = (id: string, revision: number, status: string, reference: string) =>
  apiFetch<ValidationEvidence>(
    `/hci/validation/${id}/review`,
    json("POST", { expected_revision: revision, status, review_reference: reference }),
  );
export const coverage = (
  id: string,
  specialization: string,
  stack: string,
  level: string,
  blueprint_id: string,
  signal: AbortSignal,
  department_id?: string,
) =>
  apiFetch<Coverage>(
    withQuery(`/hci/versions/${id}/coverage`, {
      specialization,
      stack,
      level,
      blueprint_id,
      department_id,
    }),
    { signal },
  );
export const templates = (signal: AbortSignal) =>
  apiFetch<{ templates: Template[]; scheduling: SchedulingDefinition }>(
    "/hci/assessment-templates",
    { signal },
  );
export const suggestedWindow = (kind: string, signal: AbortSignal) =>
  apiFetch<{ kind: string; opens_at: string; closes_at: string; timezone: string }>(
    `/hci/assessment-templates/${encodeURIComponent(kind)}/window`,
    { signal },
  );
export const plans = (p: number, signal: AbortSignal) =>
  page<AssessmentPlan>(withQuery("/hci/assessment-plans", { page: p, page_size: 25 }), signal);
export const plan = (id: string, signal: AbortSignal) =>
  apiFetch<AssessmentPlan>(`/hci/assessment-plans/${id}`, { signal });
export const createPlan = (body: unknown) =>
  apiFetch<AssessmentPlan>("/hci/assessment-plans", json("POST", body));
export const copyPlan = (id: string, body: unknown) =>
  apiFetch<AssessmentPlan>(`/hci/assessment-plans/${id}/copy`, json("POST", body));
export const closePlan = (id: string, revision: number) =>
  apiFetch<AssessmentPlan>(
    `/hci/assessment-plans/${id}/close`,
    json("POST", { expected_revision: revision }),
  );
export const repeatPlan = (
  id: string,
  revision: number,
  enabled: boolean,
  include_annual_asp: boolean,
) =>
  apiFetch<AssessmentPlan>(
    `/hci/assessment-plans/${id}/recurrence`,
    json("PUT", { expected_revision: revision, enabled, include_annual_asp }),
  );
export const launchPlan = (id: string, revision: number, employee_ids: string[]) =>
  apiFetch<AssessmentPlan>(
    `/hci/assessment-plans/${id}/launch`,
    json("POST", { expected_revision: revision, employee_ids }),
  );
export const calendar = (start: string, end: string, p: number, signal: AbortSignal) =>
  page<Campaign>(
    withQuery("/hci/calendar", { starts_at: start, ends_at: end, page: p, page_size: 25 }),
    signal,
  );
export const reports = (p: number, signal: AbortSignal) =>
  page<ReportSummary>(withQuery("/hci/reports", { page: p, page_size: 25 }), signal);
export const report = (id: string, signal: AbortSignal) =>
  apiFetch<ReportRelease>(`/hci/reports/${id}`, { signal });
export const releaseReport = (id: string) =>
  apiFetch<ReportRelease>(`/hci/campaigns/${id}/report`, json("POST", {}));
