// Pure helpers for development criteria and team plans.
import type { DevPlan, DevPlanBody } from "./contracts";

const PLAN_ERRORS: [RegExp, string][] = [
  [
    /NOT_CONFIGURED|NO_API_KEY|OPENAI_KEY/i,
    "AI plans aren't configured on the server yet (no API key). Ask an administrator to add it.",
  ],
  [/TIMEOUT/i, "The AI service took too long to answer. Try again in a few minutes."],
  [
    /INVALID|SCHEMA|VALIDATION/i,
    "The AI answer didn't match the plan format, even after a retry. Try again or adjust the criteria.",
  ],
  [/RATE|QUOTA|LIMIT/i, "The AI service is busy or over its limit. Try again later."],
];

/** Plain explanation for a plan's error_code; never shows raw provider text. */
export function planErrorText(code: string | null | undefined): string {
  if (!code) return "Generating this plan failed. Try again.";
  return (
    PLAN_ERRORS.find(([pattern]) => pattern.test(code))?.[1] ??
    `Generating this plan failed (${code}). Try again.`
  );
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
