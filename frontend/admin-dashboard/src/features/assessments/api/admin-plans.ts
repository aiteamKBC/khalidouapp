// Agent E admin endpoints: development criteria and team plans (contracts.md section 5).

import type { DevCriteria, DevPlan } from "../model/contracts";
import type { CriteriaTestResult, PlanUpdateInput } from "../model/admin-types";
import { apiFetch, jsonBody, withQuery } from "./http";

const base = "/assessments";

export const getCriteria = (teamId: string, signal?: AbortSignal) =>
  apiFetch<DevCriteria>(withQuery(`${base}/criteria`, { team_id: teamId }), { signal });

export const saveCriteria = (teamId: string, body: string) =>
  apiFetch<DevCriteria>(`${base}/criteria/${teamId}`, jsonBody("PUT", { body }));

export const resetCriteria = (teamId: string) =>
  apiFetch<DevCriteria>(`${base}/criteria/${teamId}/reset`, jsonBody("POST", {}));

export const testCriteria = (teamId: string, employeeId: string, body: string) =>
  apiFetch<CriteriaTestResult>(
    `${base}/criteria/${teamId}/test`,
    jsonBody("POST", { employee_id: employeeId, body }),
  );

export const listPlans = (params: { team_id: string; period?: string }, signal?: AbortSignal) =>
  apiFetch<DevPlan[]>(withQuery(`${base}/plans`, params), { signal });

export const generatePlan = (employeeId: string) =>
  apiFetch<DevPlan>(`${base}/plans/generate`, jsonBody("POST", { employee_id: employeeId }));

export const getPlan = (id: string, signal?: AbortSignal) =>
  apiFetch<DevPlan>(`${base}/plans/${id}`, { signal });

export const updatePlan = (id: string, body: PlanUpdateInput) =>
  apiFetch<DevPlan>(`${base}/plans/${id}`, jsonBody("PUT", body));

export const publishPlan = (id: string, expected_revision: number) =>
  apiFetch<DevPlan>(`${base}/plans/${id}/publish`, jsonBody("POST", { expected_revision }));
