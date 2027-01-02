// Pure types and rules for the employee portal's "My assessments" tab and the
// question renderer it shares with the exam station.

import type {
  AssessmentKind,
  AttemptResult,
  CatalogueExam,
  CatalogueSubject,
  DevPlan,
  ExamRequest,
  ExamRequestStatus,
  Iso,
  Language,
  OpenOverview,
  PlanLanguage,
  SurveyForm,
  TableBlock,
  Uuid,
} from "./contracts";

// ---- shapes not (yet) in contracts.ts ------------------------------------

/**
 * Body of POST /employee-portal/assessments/exam-requests. `request_key` makes
 * a retried send return the same request instead of a duplicate (8–80 chars).
 */
export type ExamRequestCreate = { instrument_id: Uuid; note: string; request_key: string };

/** Paged list meta as the server sends it. */
export type PageMetaView = { page: number; page_size: number; total: number; total_pages: number };

/** Pages to offer: at least 1, from `total_pages`, else worked out from the total. */
export function pageCount(meta: Partial<PageMetaView> | null | undefined) {
  if (!meta) return 1;
  if (typeof meta.total_pages === "number") return Math.max(1, meta.total_pages);
  if (meta.total && meta.page_size) return Math.max(1, Math.ceil(meta.total / meta.page_size));
  return 1;
}

/** Survey answers keyed by section code, then question id. */
export type SurveyAnswers = Record<string, Record<string, string | number | null>>;

/** Body of POST /employee-portal/assessments/survey/current/responses. */
export type SurveySubmit = { answers: SurveyAnswers; team_id?: Uuid | null };

/** GET /employee-portal/assessments/survey/current: plus every figure id it uses. */
export type SurveyFormView = SurveyForm & { figures?: Uuid[] };

/** Only real answers are sent; empty sections are left out. */
export function surveyBody(
  answers: SurveyAnswers,
  teamId: string | null | undefined,
): SurveySubmit {
  const out: SurveyAnswers = {};
  for (const [code, values] of Object.entries(answers)) {
    const kept = Object.fromEntries(
      Object.entries(values).filter(
        ([, value]) => value !== null && value !== undefined && value !== "",
      ),
    );
    if (Object.keys(kept).length) out[code] = kept;
  }
  return teamId ? { answers: out, team_id: teamId } : { answers: out };
}

export type CapturePauseReason = "survey" | "wellbeing";
/** POST/GET /employee-portal/assessments/capture-pause. */
export type CapturePause = {
  paused_until: Iso | null;
  renew_after_seconds: number;
  ttl_seconds: number;
  /** His desktop has picked up the pause (or he has no desktop capturing now). */
  capture_confirmed: boolean;
  cap_seconds: number;
  remaining_seconds: number;
};

/** The employee's plan view: no leader note, no internal status fields. */
export type EmployeePlanView = Pick<
  DevPlan,
  "id" | "employee" | "period" | "language" | "plan" | "published_at" | "revision"
> & { team: { id: Uuid; name: string } | null };

/** GET /employee-portal/assessments/plan. */
export type EmployeePlan = { language_preference: PlanLanguage; plan: EmployeePlanView | null };

/** One open-track row of GET /employee-portal/assessments/open. */
export type OpenAssignmentView = OpenOverview["assignments"][number] & {
  instrument_code?: string;
  opens_at?: Iso | null;
  /** False until the campaign opens. */
  available?: boolean;
  /** Check-ins pause tracker screenshots while open. */
  pauses_screenshots?: boolean;
};
export type OpenOverviewView = Omit<OpenOverview, "assignments"> & {
  assignments: OpenAssignmentView[];
};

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
  /** English section name when ``section`` was sent in Arabic (results are keyed in English). */
  section_en?: string | null;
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
    /** Spec 021: one label per point, lowest first (already in the attempt language). */
    points?: string[] | null;
    points_ar?: string[] | null;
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
    exam.state === "available" &&
    !exam.limit &&
    !(exam.open_request && OPEN_REQUEST.includes(exam.open_request))
  );
}

export function examStateText(exam: CatalogueExam): string {
  if (exam.state === "passed") return "Passed";
  if (exam.state === "locked")
    return exam.requires_level ? `Pass level ${exam.requires_level} first` : "Not open to you yet";
  if (exam.open_request && OPEN_REQUEST.includes(exam.open_request))
    return requestStatus(exam.open_request).label;
  if (exam.limit) return exam.limit;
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
        hint: "HR will approve it and give you a code for the exam link.",
      };
    case "approved":
      return {
        label: "Approved",
        tone: "plum",
        hint: "HR will give you a code to open it at the exam link.",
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
  if (result.state === "held_for_review")
    return { label: "Waiting for HR review", tone: "warn" as Tone };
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
      pause: CapturePauseReason | null;
    };

const OPEN_STATUSES = ["assigned", "in_progress"];

export function openNow(
  overview: OpenOverviewView | OpenOverview | undefined,
  now: number,
): OpenNowItem[] {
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
  for (const row of overview.assignments as OpenAssignmentView[]) {
    if (!OPEN_STATUSES.includes(row.status)) continue;
    if (row.available === false) continue;
    items.push({
      kind: "assignment",
      key: `assignment:${row.id}`,
      id: row.id,
      title: row.title,
      assessment: row.kind,
      status: row.status,
      closes_at: row.closes_at,
      pause: pauseReason(row.kind, row.pauses_screenshots),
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

/**
 * The capture-pause reason for an open assessment: the server marks check-ins
 * (`pauses_screenshots`), which pause under the "wellbeing" reason.
 */
export function pauseReason(
  kind: AssessmentKind | null | undefined,
  pausesScreenshots?: boolean,
): CapturePauseReason | null {
  return pausesCapture(kind) ?? (pausesScreenshots ? "wellbeing" : null);
}

/** The pause request: a check-in is named, the staff survey is not. */
export const capturePauseBody = (reason: CapturePauseReason, assignmentId?: string) =>
  reason === "wellbeing" && assignmentId ? { reason, assignment_id: assignmentId } : { reason };

export const CAPTURE_PAUSE_RENEW_MS = 60_000;
/** While questions wait for the desktop, ask the server this often. */
export const CAPTURE_PAUSE_CONFIRM_POLL_MS = 2_000;

/**
 * What the page may show. Questions appear only in "ready": the pause is in
 * force and his desktop has confirmed it.
 */
export type CapturePauseGate = "off" | "waiting" | "ready" | "limit";

export function capturePauseGate(
  reason: CapturePauseReason | null,
  state: { confirmed: boolean; limit: boolean },
): CapturePauseGate {
  if (!reason) return "off";
  if (state.limit) return "limit";
  return state.confirmed ? "ready" : "waiting";
}

/** The page renews the pause only while it is on screen and in focus. */
export function mayRenewPause(visibility: DocumentVisibilityState | string, focused: boolean) {
  return visibility === "visible" && focused;
}

/** Whole minutes for the cap message (at least 1). */
export const capMinutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));

export function shortDate(iso: Iso | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** "December 2026" for a plan period such as "2026-12-01". */
export function periodText(period: string | null | undefined) {
  const match = /^(\d{4})-(\d{2})/.exec(period ?? "");
  if (!match) return period ?? "";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return date.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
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

// ---- ready to take and the exam page ----------------------------------------

/**
 * Where "Take the exam" goes. The exam page reads `continue=portal` and signs in
 * with this tab's portal session by itself, so the employee only types HR's code.
 */
export const EXAM_TAKE_HREF = "/exam?continue=portal";

/** One short line under a ready exam: its level and how it became ready. */
export function readyExamLine(row: ExamRequest): string {
  const level = row.exam.level ? `Level ${row.exam.level}` : "";
  const how =
    row.origin === "hr_assign"
      ? "Assigned by HR"
      : row.hr?.decided_at
        ? `Approved ${shortDate(row.hr.decided_at)}`
        : "Approved";
  return [level, how, readyWindowText(row)].filter(Boolean).join(", ");
}

const windowWhen = (iso: Iso) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

/** Spec 022: "opens 14 Jan, 09:00", "open until …" or "closed" ("" with no window). */
export function readyWindowText(row: ExamRequest): string {
  if (row.window_state === "not_yet" && row.available_from)
    return `opens ${windowWhen(row.available_from)}`;
  if (row.window_state === "closed") return "closed";
  if (row.available_until) return `open until ${windowWhen(row.available_until)}`;
  return "";
}

export type BatchOutcome = { title: string; ok: boolean; message: string };

/** The summary line after sending several requests at once. */
export function batchSummary(outcomes: BatchOutcome[]): string {
  const sent = outcomes.filter((outcome) => outcome.ok).length;
  const failed = outcomes.length - sent;
  if (failed === 0)
    return sent === 1 ? "Request sent for approval." : `${sent} requests sent for approval.`;
  if (sent === 0)
    return failed === 1 ? "The request was not sent." : "None of the requests were sent.";
  return `${sent} sent for approval, ${failed} not sent.`;
}
