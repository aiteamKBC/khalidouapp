// Pure rules for exam requests, decisions and direct assignment.

import type { ExamRequest, ExamRequestStatus } from "./contracts";
import type { RequestStage } from "./admin-types";

const STAGE_STATUSES: Record<RequestStage, readonly ExamRequestStatus[]> = {
  leader: ["pending_leader"],
  hr: ["pending_hr"],
  approved: ["approved"],
  closed: ["declined", "cancelled", "completed"],
};

export const stageOf = (status: ExamRequestStatus): RequestStage =>
  (Object.keys(STAGE_STATUSES) as RequestStage[]).find((stage) =>
    STAGE_STATUSES[stage].includes(status),
  )!;

/**
 * Keeps only rows that belong to the stage. The server already filters; this
 * guards the screen against a stale page that still holds a row another admin
 * just moved (it must not keep offering a decision on it).
 */
export const inStage = (requests: readonly ExamRequest[], stage: RequestStage) =>
  requests.filter((request) => STAGE_STATUSES[stage].includes(request.status));

export const STATUS_LABEL: Record<ExamRequestStatus, string> = {
  pending_leader: "Waiting for team leader",
  pending_hr: "Waiting for HR",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
  completed: "Completed",
};

/** StatusBadge tone keys understood by the admin badge. */
export const STATUS_TONE: Record<ExamRequestStatus, string> = {
  pending_leader: "pending",
  pending_hr: "pending",
  approved: "approved",
  declined: "rejected",
  cancelled: "muted",
  completed: "complete",
};

export const MIN_REASON = 3;
export const MAX_REASON = 1000;

/** Message to show under the reason box, or null when the reason is acceptable. */
export function reasonProblem(reason: string, required: boolean): string | null {
  const trimmed = reason.trim();
  if (trimmed.length > MAX_REASON) return `Keep the reason under ${MAX_REASON} characters.`;
  if (required && trimmed.length < MIN_REASON)
    return "Write a reason the employee will see (at least 3 characters).";
  return null;
}

export function examLabel(exam: {
  title: string;
  code: string;
  level: number | null;
  subject?: string | null;
}) {
  const level = exam.level ? `, level ${exam.level}` : "";
  return `${exam.title} (${exam.code})${level}`;
}

/** Errors the server returns for direct assignment, phrased for HR. */
export const ASSIGN_ERROR_TEXT: Record<string, string> = {
  ASSESSMENT_AUTHOR_CANNOT_TAKE:
    "One of the selected employees wrote this test, so it can't be assigned to them.",
  ASSESSMENT_NOT_ELIGIBLE:
    "This paper isn't mapped to a team of one of the selected employees. Update the team-to-paper mapping first.",
  ASSESSMENT_LEVEL_LOCKED: "One of the selected employees hasn't passed the previous level yet.",
  ASSESSMENT_REQUEST_OPEN:
    "One of the selected employees already has an open request for this exam.",
  ASSESSMENT_ALREADY_PASSED: "One of the selected employees has already passed this exam.",
};

export const errorText = (code: string | undefined, fallback: string) =>
  (code && ASSIGN_ERROR_TEXT[code]) || fallback;
