// Agent E admin endpoints: development criteria and team plans
// (backend/app/api/v1/assessments_plans.py).
import type { DevCriteria, DevPlan, Paged } from "../model/contracts";
import type { CriteriaTestResult, PlanListParams, PlanUpdateInput } from "../model/admin-types";
import { apiFetch, jsonBody, withQuery } from "./http";
import { paged } from "./admin-exams";

const base = "/assessments";

export const getCriteria = (teamId: string, signal?: AbortSignal) =>
  apiFetch<DevCriteria>(withQuery(`${base}/criteria`, { team_id: teamId }), { signal });

export const saveCriteria = (teamId: string, body: string) =>
  apiFetch<DevCriteria>(
    `${base}/criteria/${encodeURIComponent(teamId)}`,
    jsonBody("PUT", { body }),
  );

export const resetCriteria = (teamId: string) =>
  apiFetch<DevCriteria>(
    `${base}/criteria/${encodeURIComponent(teamId)}/reset`,
    jsonBody("POST", {}),
  );

/** `body` omitted: test the saved criteria. Never saved; may take up to a minute. */
export const testCriteria = (teamId: string, employeeId: string, body?: string) =>
  apiFetch<CriteriaTestResult>(
    `${base}/criteria/${encodeURIComponent(teamId)}/test`,
    jsonBody(
      "POST",
      body === undefined ? { employee_id: employeeId } : { employee_id: employeeId, body },
    ),
  );

/** "YYYY-MM" -> "YYYY-MM-01" (the server takes a date and uses its month). */
const periodParam = (period: string | undefined) =>
  period && /^\d{4}-\d{2}$/.test(period) ? `${period}-01` : period || undefined;

export const listPlans = (params: PlanListParams, signal?: AbortSignal): Promise<Paged<DevPlan>> =>
  paged<DevPlan>(
    withQuery(`${base}/plans`, {
      team_id: params.team_id,
      period: periodParam(params.period),
      status: params.status,
      page: params.page,
    }),
    signal,
  );

/** 409 ASSESSMENT_PLAN_GENERATING while one is already being generated. */
export const generatePlan = (employeeId: string) =>
  apiFetch<DevPlan>(`${base}/plans/generate`, jsonBody("POST", { employee_id: employeeId }));

export const getPlan = (id: string, signal?: AbortSignal) =>
  apiFetch<DevPlan>(`${base}/plans/${encodeURIComponent(id)}`, { signal });

/** 409 ASSESSMENT_PLAN_NOT_DRAFT once published. */
export const updatePlan = (id: string, body: PlanUpdateInput) =>
  apiFetch<DevPlan>(`${base}/plans/${encodeURIComponent(id)}`, jsonBody("PUT", body));

export const publishPlan = (id: string, expected_revision: number) =>
  apiFetch<DevPlan>(
    `${base}/plans/${encodeURIComponent(id)}/publish`,
    jsonBody("POST", { expected_revision }),
  );
