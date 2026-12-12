// Pure helpers for development criteria and team plans.
import type { DevPlan, DevPlanBody } from "./contracts";

/** The server's lowercase plan error codes (assessment_plans / plan_rules). */
const PLAN_ERRORS: Record<string, string> = {
  not_configured:
    "AI plans aren't configured on the server yet (no API key). Ask an administrator to add it.",
  timeout: "The AI service took too long to answer. Try again in a few minutes.",
  http_error: "The AI service couldn't be reached or refused the request. Try again later.",
  invalid_json: "The AI answer wasn't readable, even after a retry. Try again.",
  invalid_output:
    "The AI answer didn't match the plan format, even after a retry. Try again or adjust the criteria.",
  no_owner: "Nobody can review this plan: the team has no active leader and there is no HR admin.",
  no_employee: "This employee can't get a plan (inactive or no longer here).",
};

/** Conflicts returned by the plan endpoints. */
export const PLAN_CONFLICT_TEXT: Record<string, string> = {
  ASSESSMENT_PLAN_GENERATING: "A plan for this employee is being generated already. Wait a minute.",
  ASSESSMENT_PLAN_NOT_DRAFT: "This plan isn't a draft any more, so it can't be changed.",
  HCI_REVISION_CONFLICT: "Someone else changed this plan. Reload it and try again.",
};

/** Plain explanation for a plan's error_code; never shows raw provider text. */
export function planErrorText(code: string | null | undefined): string {
  if (!code) return "Generating this plan failed. Try again.";
  return PLAN_ERRORS[code.toLowerCase()] ?? `Generating this plan failed (${code}). Try again.`;
}

/** "2026-12-01" or "2026-12" -> "December 2026". */
export function formatMonth(period: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(period);
  if (!match) return period;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export const PLAN_STATUS: Record<DevPlan["status"], { label: string; tone: string }> = {
  generating: { label: "Generating", tone: "in_progress" },
  draft: { label: "Draft for review", tone: "draft" },
  error: { label: "Failed", tone: "rejected" },
  published: { label: "Published", tone: "approved" },
  superseded: { label: "Replaced", tone: "inactive" },
};

export const emptyPlanBody = (): DevPlanBody => ({
  summary: "",
  focus_areas: [],
  exams_to_request: [],
  study_actions: [],
  carry_over: [],
});

/** "2026-12" for the month containing `ms` (UTC). */
export const periodOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);

/** Total planned study hours, ignoring blank or negative entries. */
export const plannedHours = (body: DevPlanBody) =>
  body.study_actions.reduce(
    (sum, action) =>
      sum +
      (Number.isFinite(action.estimated_hours) && action.estimated_hours > 0
        ? action.estimated_hours
        : 0),
    0,
  );
