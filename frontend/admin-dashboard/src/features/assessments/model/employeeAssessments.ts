// Pure types and rules for the employee portal's "My assessments" tab and the
// question renderer it shares with the exam station.

import type {
  AssessmentKind,
  AttemptResult,
  CatalogueExam,
  CatalogueSubject,
  DevPlan,
  ExamRequestStatus,
  Iso,
  Language,
  OpenOverview,
  TableBlock,
  Uuid,
} from "./contracts";

// ---- shapes not (yet) in contracts.ts ------------------------------------

/** Body of POST /employee-portal/assessments/exam-requests. */
export type ExamRequestCreate = { instrument_id: Uuid; note: string };

/** Body of POST /employee-portal/assessments/survey/current/responses. */
export type SurveySubmit = {
  answers: Record<string, string | number | null>;
  team_id?: Uuid | null;
};

export type CapturePauseReason = "survey" | "wellbeing";
export type CapturePause = { paused_until: Iso };

/** The employee's plan view never includes the leader-only note. */
export type EmployeePlan = Omit<DevPlan, "note_for_team_leader">;

/**
 * A question as the player renders it: the station's `StationItem`, the
 * survey items and the open-track `ContentItem` all fit this shape.
 */
export type PlayerItem = {
  original_id: string;
  kind: "single_choice" | "numeric_entry" | "free_text" | "scale";
  prompt: string;
  prompt_ar?: string;
  section?: string | null;
  dimension?: string | null;
  numeric_format?: "exact" | "two_decimal";
  choices: { id: string; text: string; text_ar?: string; stimulus_asset_id?: Uuid | null }[];
  stimulus_asset_id?: Uuid | null;
  stimulus_text?: string;
  stimulus_language?: Language;
  passage_id?: string | null;
  table?: TableBlock | null;
  table_ar?: TableBlock | null;
  scale_min?: number | null;
  scale_max?: number | null;
  scale_labels?: {
    min?: string | null;
    max?: string | null;
    min_ar?: string | null;
    max_ar?: string | null;
  } | null;
  allow_na?: boolean;
};

export type PlayerPassage = { id: string; text: string; text_ar?: string };

export const NA_ANSWER = "na";

// ---- catalogue and requests ------------------------------------------------

export type Tone = "neutral" | "plum" | "ok" | "warn" | "bad";

export function levelLadder(subject: CatalogueSubject): CatalogueExam[] {
  return [...subject.exams].sort(
    (a, b) => (a.level ?? 99) - (b.level ?? 99) || a.title.localeCompare(b.title),
  );
}

export const OPEN_REQUEST: ExamRequestStatus[] = ["pending_leader", "pending_hr", "approved"];

export const canCancel = (status: ExamRequestStatus) =>
  status === "pending_leader" || status === "pending_hr";

export function canRequest(exam: CatalogueExam) {
  return (
    exam.state === "available" && !(exam.open_request && OPEN_REQUEST.includes(exam.open_request))
  );
}

export function examStateText(exam: CatalogueExam): string {
  if (exam.state === "passed") return "Passed";
  if (exam.state === "locked")
    return exam.requires_level ? `Pass level ${exam.requires_level} first` : "Not open to you yet";
  if (exam.open_request && OPEN_REQUEST.includes(exam.open_request))
    return requestStatus(exam.open_request).label;
  return "Available";
}

export function requestStatus(status: ExamRequestStatus): {
  label: string;
  tone: Tone;
  hint: string;
} {
  switch (status) {
    case "pending_leader":
      return {
        label: "Waiting for your team leader",
        tone: "warn",
        hint: "Your team leader decides first, then HR.",
      };
    case "pending_hr":
      return {
        label: "Waiting for HR",
        tone: "warn",
        hint: "HR will approve it and give you a code at the exam device.",
      };
    case "approved":
      return {
        label: "Approved",
        tone: "plum",
        hint: "HR will fetch you when an exam device is free.",
      };
    case "declined":
      return { label: "Declined", tone: "bad", hint: "" };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral", hint: "" };
    case "completed":
      return { label: "Completed", tone: "ok", hint: "" };
  }
}

export function requestErrorMessage(code: string | null | undefined): string {
  switch (code) {
    case "ASSESSMENT_LEVEL_LOCKED":
      return "This level is locked. Pass the level before it first.";
    case "ASSESSMENT_NOT_ELIGIBLE":
      return "This exam is not open to your team.";
    case "ASSESSMENT_REQUEST_OPEN":
      return "You already have an open request for this exam.";
    case "ASSESSMENT_AUTHOR_CANNOT_TAKE":
      return "You wrote this exam, so you can't take it.";
    case "ASSESSMENT_ALREADY_PASSED":
      return "You have already passed this exam.";
    case "HCI_REVISION_CONFLICT":
    case "REVISION_CONFLICT":
      return "This request changed in the meantime. The list has been refreshed.";
    default:
      return "";
  }
}

// ---- results ----------------------------------------------------------------

/** One decimal, never invented: null stays "not marked". */
export function scoreText(score: number | null | undefined) {
  return typeof score === "number" && Number.isFinite(score) ? score.toFixed(1) : null;
}

export function resultVerdict(result: Pick<AttemptResult, "passed" | "state" | "exam">) {
  if (result.state === "awaiting_marking") return { label: "Being marked", tone: "warn" as Tone };
  if (result.passed === true) return { label: "Pass", tone: "ok" as Tone };
  if (result.passed === false)
    return { label: result.exam.level ? "Not yet" : "Below pass mark", tone: "bad" as Tone };
  return { label: "Result shared", tone: "neutral" as Tone };
}

/** Share of the 0–10 bar, clamped. */
export const scoreShare = (score: number | null | undefined) =>
  typeof score === "number" ? Math.min(1, Math.max(0, score / 10)) : 0;

// ---- open now ---------------------------------------------------------------

export type OpenNowItem =
  | { kind: "survey"; key: string; title: string; closes_at: Iso }
  | {
      kind: "assignment";
      key: string;
      id: Uuid;
      title: string;
      assessment: AssessmentKind;
      status: string;
      closes_at: Iso | null;
    };

const OPEN_STATUSES = ["assigned", "in_progress"];

export function openNow(overview: OpenOverview | undefined, now: number): OpenNowItem[] {
  if (!overview) return [];
  const items: OpenNowItem[] = [];
  const survey = overview.survey;
  if (
    survey &&
    !survey.answered &&
    Date.parse(survey.opens_at) <= now &&
    now < Date.parse(survey.closes_at)
  )
    items.push({
      kind: "survey",
      key: `survey:${survey.window_id}`,
      title: "Monthly staff survey",
      closes_at: survey.closes_at,
    });
  for (const row of overview.assignments) {
    if (!OPEN_STATUSES.includes(row.status)) continue;
    items.push({
      kind: "assignment",
      key: `assignment:${row.id}`,
      id: row.id,
      title: row.title,
      assessment: row.kind,
      status: row.status,
      closes_at: row.closes_at,
    });
  }
  return items.sort(
    (a, b) => Date.parse(a.closes_at ?? "9999-12-31") - Date.parse(b.closes_at ?? "9999-12-31"),
  );
}

export function kindName(kind: AssessmentKind) {
  switch (kind) {
    case "questionnaire":
      return "Questionnaire";
    case "conduct":
      return "Conduct paper";
    case "checkin":
      return "Monthly check-in";
    case "wellbeing":
      return "Wellbeing check-in";
    case "staff_survey":
      return "Staff survey";
    case "reasoning":
      return "Reasoning paper";
    case "exam":
      return "Exam";
  }
}

/** Screenshots pause while these are open (survey, wellbeing). */
export const pausesCapture = (
  kind: AssessmentKind | null | undefined,
): CapturePauseReason | null =>
  kind === "staff_survey" ? "survey" : kind === "wellbeing" ? "wellbeing" : null;

export const CAPTURE_PAUSE_RENEW_MS = 60_000;

export function shortDate(iso: Iso | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function closesText(iso: Iso | null | undefined, now: number) {
  if (!iso) return "No closing date";
  const ms = Date.parse(iso) - now;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "Closed";
  const days = Math.floor(ms / 86_400_000);
  if (days >= 2) return `Closes in ${days} days`;
  if (days === 1) return "Closes tomorrow";
  return "Closes today";
}
