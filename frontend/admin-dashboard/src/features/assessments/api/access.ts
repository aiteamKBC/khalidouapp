import type { AssessmentAccess } from "../model/contracts";
import { apiFetch } from "./http";

export const assessmentAccess = (signal?: AbortSignal) =>
  apiFetch<AssessmentAccess>("/assessments/access", { signal });
