// Spec 024 phase 4: one payload, two readers. The portal sends the employee's
// own token; HR reads it for one employee (a team leader is refused, 403).
import type { OwnAnalysis, OwnView } from "../model/own-results";
import { apiFetch, jsonBody } from "./http";

export const ownQuestionnaires = (token: string, signal?: AbortSignal) =>
  apiFetch<OwnView>("/employee-portal/assessments/questionnaires", { signal }, token);

const person = (employeeId: string) => `/assessments/people/${encodeURIComponent(employeeId)}`;

export const personQuestionnaires = (employeeId: string, signal?: AbortSignal) =>
  apiFetch<OwnView>(`${person(employeeId)}/questionnaires`, { signal });

export const writePersonAnalysis = (employeeId: string) =>
  apiFetch<OwnAnalysis>(`${person(employeeId)}/analysis`, jsonBody("POST", {}));
