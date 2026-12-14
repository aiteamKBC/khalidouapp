// Part C "Who is this for?" endpoints (backend/app/api/v1/assessments_rules.py).
// Contract: specs/014-candidate-assessments/assignments-contract.md section 4.
import { listEmployees } from "@/api/employees";
import type {
  AudienceOptions,
  AudiencePreviewBody,
  AudiencePreviewResult,
  BulkAssignBody,
  BulkAssignSaveBody,
  BulkPreview,
  BulkResult,
  PersonRule,
  Rule,
  RuleCreateBody,
  RuleFilters,
  RulesPage,
  RuleStatusBody,
  RuleUpdateBody,
  SavedAudience,
  SavedAudienceBody,
  TeamTest,
  TestDetailWithRules,
  TestLimitsBody,
} from "../model/assignments";
import { apiFetch, jsonBody, withQuery } from "./http";

const base = "/assessments";
const id = (value: string) => encodeURIComponent(value);

// ---- rules ----------------------------------------------------------------------

export const listRules = (filters: RuleFilters, signal?: AbortSignal) =>
  apiFetch<RulesPage>(
    withQuery(`${base}/rules`, {
      status: filters.status,
      delivery: filters.delivery,
      instrument_id: filters.instrument_id,
      source: filters.source,
      search: filters.search.trim(),
      page: filters.page,
      page_size: filters.page_size,
    }),
    { signal },
  );

export const getRule = (ruleId: string, signal?: AbortSignal) =>
  apiFetch<Rule>(`${base}/rules/${id(ruleId)}`, { signal });

/** 409 ASSESSMENT_RULE_CONFIRM (details.count) when the reach needs confirming. */
export const createRule = (body: RuleCreateBody) =>
  apiFetch<Rule>(`${base}/rules`, jsonBody("POST", body));

export const updateRule = (ruleId: string, body: RuleUpdateBody) =>
  apiFetch<Rule>(`${base}/rules/${id(ruleId)}`, jsonBody("PUT", body));

export const changeRuleStatus = (ruleId: string, body: RuleStatusBody) =>
  apiFetch<Rule>(`${base}/rules/${id(ruleId)}/status`, jsonBody("POST", body));

/** The copy starts paused. */
export const duplicateRule = (ruleId: string, request_key: string) =>
  apiFetch<Rule>(`${base}/rules/${id(ruleId)}/duplicate`, jsonBody("POST", { request_key }));

// ---- several tests at once (spec 015 section 6) -------------------------------------

export const previewBulkAssign = (body: BulkAssignBody, signal?: AbortSignal) =>
  apiFetch<BulkPreview>(`${base}/rules/bulk-assign/preview`, { ...jsonBody("POST", body), signal });

/** 409 ASSESSMENT_REACH_CHANGED (details.reach) or ASSESSMENT_BULK_REFUSED (details.refused). */
export const bulkAssign = (body: BulkAssignSaveBody) =>
  apiFetch<BulkResult>(`${base}/rules/bulk-assign`, jsonBody("POST", body));

// ---- audiences -----------------------------------------------------------------

export const previewAudience = (body: AudiencePreviewBody, signal?: AbortSignal) =>
  apiFetch<AudiencePreviewResult>(`${base}/audiences/preview`, {
    ...jsonBody("POST", body),
    signal,
  });

export const listSavedAudiences = (signal?: AbortSignal) =>
  apiFetch<{ items: SavedAudience[] }>(`${base}/audiences`, { signal });

export const createSavedAudience = (body: SavedAudienceBody) =>
  apiFetch<SavedAudience>(`${base}/audiences`, jsonBody("POST", body));

export const updateSavedAudience = (
  audienceId: string,
  body: Partial<SavedAudienceBody> & { expected_revision: number },
) => apiFetch<SavedAudience>(`${base}/audiences/${id(audienceId)}`, jsonBody("PUT", body));

/** Archives it; rules keep their own copy of the definition. */
export const deleteSavedAudience = (audienceId: string, expectedRevision: number) =>
  apiFetch<void>(
    withQuery(`${base}/audiences/${id(audienceId)}`, { expected_revision: expectedRevision }),
    { method: "DELETE" },
  );

export const getAudienceOptions = (signal?: AbortSignal) =>
  apiFetch<AudienceOptions>(`${base}/audiences/options`, { signal });

// ---- team and person views ----------------------------------------------------------

export const getTeamTests = (teamId: string, signal?: AbortSignal) =>
  apiFetch<{ items: TeamTest[] }>(`${base}/teams/${id(teamId)}/tests`, { signal });

export const getPersonRules = (employeeId: string, signal?: AbortSignal) =>
  apiFetch<{ items: PersonRule[] }>(`${base}/people/${id(employeeId)}/rules`, { signal });

// ---- per-test limits -----------------------------------------------------------------

export const updateTestLimits = (instrumentId: string, body: TestLimitsBody) =>
  apiFetch<TestDetailWithRules>(
    `${base}/bank/tests/${id(instrumentId)}/limits`,
    jsonBody("PATCH", body),
  );

// ---- people picker (existing directory endpoint; leaders get their teams) -------------

export type PickerPerson = { id: string; name: string; email: string; teamIds: string[] };

export async function listPickerPeople(
  scope: string[] | undefined,
  signal?: AbortSignal,
): Promise<PickerPerson[]> {
  const employees = await listEmployees(scope, signal);
  return employees
    .map((employee) => ({
      id: employee.id,
      name: employee.name,
      email: employee.email,
      teamIds: employee.teamIds,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
