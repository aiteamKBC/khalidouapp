// Spec 021 part 3: action adapters for "Report a problem" and page errors.
// The exam page and list send with the exam session; the questionnaire player
// with the employee portal session. Nothing is cached.
import { reportPortalProblem } from "../api/problem-reports";
import { stationClientError, stationReportProblem } from "../api/station";
import type { ClientError } from "../model/clientErrors";
import type { ProblemBody } from "../model/problemReport";

export const sendStationProblem = (body: ProblemBody) => stationReportProblem(body);

export const sendStationClientError = (attemptId: string | null) => (entry: ClientError) =>
  stationClientError(entry, attemptId);

export const portalProblemSender = (token: string) => (body: ProblemBody) =>
  reportPortalProblem(token, body);
