// Spec 021 part 3: "Report a problem" from the questionnaire player, sent with
// the employee portal session (the exam page has its own client, api/station.ts).
import type { ProblemBody } from "../model/problemReport";
import { apiFetch, jsonBody } from "./http";

export const reportPortalProblem = (token: string, body: ProblemBody) =>
  apiFetch<{ id: string; status: string }>(
    "/assessments/me/problem-reports",
    jsonBody("POST", body),
    token,
  );
