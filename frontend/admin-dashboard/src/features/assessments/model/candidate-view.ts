// Spec 014 pure view rules for the HR and team-leader candidate screens.
// No I/O and no React. The server enforces every rule; these only decide what
// the web shows and how it phrases it.

import type { AssessmentAccess } from "./contracts";
import type {
  CandidateCreate,
  CandidateDetail,
  CandidateExam,
  CandidateExamState,
  CandidateListStatus,
  CandidateOutcome,
  CandidateRow,
} from "./candidates";

/** Rows per page on the candidate list (the server caps page_size at 100). */
export const CANDIDATE_PAGE_SIZE = 25;
export const EXTEND_MIN_DAYS = 1;
export const EXTEND_MAX_DAYS = 90;

// ---- who sees what ----------------------------------------------------------

/**
 * The candidates switch. `/assessments/access` reports it as
 * `candidates_enabled` (spec 014); an older server without the field means off.
 */
export function candidatesEnabled(access: AssessmentAccess | undefined): boolean {
  if (!access?.enabled) return false;
  return (
    (access as AssessmentAccess & { candidates_enabled?: unknown }).candidates_enabled === true
  );
}

/** People page "Add candidate" and "Candidates" tab: HR only. */
export const candidatesOnPeople = (access: AssessmentAccess | undefined) =>
  candidatesEnabled(access) && Boolean(access?.is_hr);

/** Assessments > Candidates: HR, and leaders (read-only, his teams only). */
/** Candidates are HR only (owner decision 2026-12-13); the server agrees. */
export const candidatesSectionVisible = (access: AssessmentAccess | undefined) =>
  candidatesEnabled(access) && Boolean(access?.is_hr);

/** Only HR changes anything; a leader who is not HR is read-only. */
export const canManageCandidates = (access: AssessmentAccess | undefined) =>
  candidatesEnabled(access) && Boolean(access?.is_hr);

/** Open = no outcome yet; HR actions on exams, password and code need this. */
export const isOpen = (row: Pick<CandidateRow, "outcome">) => row.outcome === null;

/** Fields only HR may see; a leader view drops them even if a server bug sent them. */
export const HR_ONLY_FIELDS = [
  "email",
  "phone",
  "employee_code",
  "delete_after",
  "revision",
  "code",
  "password_issued_at",
  "can_sign_in",
] as const;

/** What the signed-in admin may see of a row or detail. HR gets it unchanged. */
export function visibleRow<T extends CandidateRow>(row: T, hr: boolean): T {
  if (hr) return row;
  const copy: Record<string, unknown> = { ...row };
  for (const key of HR_ONLY_FIELDS) delete copy[key];
  return copy as T;
}

// ---- list -------------------------------------------------------------------

export const STATUS_FILTERS: { value: CandidateListStatus; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "hired", label: "Hired" },
  { value: "not_hired", label: "Not hired" },
  { value: "all", label: "All" },
];

export const isListStatus = (value: unknown): value is CandidateListStatus =>
  STATUS_FILTERS.some((filter) => filter.value === value);

export const OUTCOME_TEXT: Record<CandidateOutcome, { label: string; tone: string }> = {
  hired: { label: "Hired", tone: "approved" },
  not_hired: { label: "Not hired", tone: "rejected" },
};

export type Outcomeish = { label: string; tone: string };

/** Outcome column: the decision, or where an open candidate stands. */
export function outcomeText(row: Pick<CandidateRow, "outcome" | "days_left">): Outcomeish {
  if (row.outcome) return OUTCOME_TEXT[row.outcome];
  if (row.days_left <= 0) return { label: "Sign-in expired", tone: "expired" };
  return { label: "Open", tone: "pending" };
}

/** "2 of 3", or "None assigned". */
export const examsProgress = (row: Pick<CandidateRow, "exams_done" | "exams_assigned">) =>
  row.exams_assigned === 0 ? "None assigned" : `${row.exams_done} of ${row.exams_assigned}`;

export type DaysLeft = { label: string; tone: "calm" | "soon" | "over" | "none"; fraction: number };

/**
 * Days the candidate can still sign in. Decided candidates show no countdown.
 * `totalDays` is the account length (14 by default) for the small bar.
 */
export function daysLeft(
  row: Pick<CandidateRow, "outcome" | "days_left">,
  totalDays = 14,
): DaysLeft {
  if (row.outcome) return { label: "—", tone: "none", fraction: 0 };
  const days = Math.max(0, Math.floor(row.days_left));
  const fraction = totalDays > 0 ? Math.min(1, days / totalDays) : 0;
  if (days === 0) return { label: "Expired", tone: "over", fraction: 0 };
  return {
    label: days === 1 ? "1 day" : `${days} days`,
    tone: days <= 2 ? "soon" : "calm",
    fraction,
  };
}

// ---- exams and results ------------------------------------------------------

export const EXAM_STATE_TEXT: Record<CandidateExamState, { label: string; tone: string }> = {
  not_started: { label: "Not started", tone: "not_started" },
  opened: { label: "Opened on the device", tone: "pending" },
  in_progress: { label: "In progress", tone: "in_progress" },
  awaiting_marking: { label: "Awaiting marking", tone: "needs_review" },
  released: { label: "Result ready", tone: "approved" },
  voided: { label: "Not started in time", tone: "expired" },
};

/** "8.5" (one decimal), or "—" while there is no score. */
export function scoreValue(score: string | null | undefined): string {
  if (score === null || score === undefined || score.trim() === "") return "—";
  const value = Number(score);
  return Number.isFinite(value) ? value.toFixed(1) : "—";
}

/** "8.5 / 10", or "—" while there is no score. */
export function scoreText(score: string | null | undefined): string {
  const value = scoreValue(score);
  return value === "—" ? value : `${value} / 10`;
}

export type PassMark = { label: string; tone: "passed" | "not_yet" } | null;

export const passText = (passed: boolean | null | undefined): PassMark =>
  passed === true
    ? { label: "Pass", tone: "passed" }
    : passed === false
      ? { label: "Not yet", tone: "not_yet" }
      : null;

/** A result is shown only once released; anything earlier has none to show. */
export const hasResult = (exam: Pick<CandidateExam, "state" | "score_total">) =>
  exam.state === "released" && exam.score_total !== null;

/** Exams still to take: what a revealed code unlocks on the device. */
export const openExamCount = (exams: Pick<CandidateExam, "state">[]) =>
  exams.filter((exam) => exam.state === "not_started" || exam.state === "voided").length;

export const examLine = (exam: {
  title: string;
  code: string;
  level: number | null;
  subject?: string | null;
}) =>
  [
    exam.code ? `${exam.code} ${exam.title}` : exam.title,
    exam.level !== null ? `level ${exam.level}` : null,
  ]
    .filter(Boolean)
    .join(", ");

// ---- the form -----------------------------------------------------------------

export type CandidateForm = {
  name: string;
  email: string;
  phone: string;
  position: string;
  applied_team_id: string; // "" = none
  interview_date: string; // "" = none, else YYYY-MM-DD
};

export const blankCandidateForm = (): CandidateForm => ({
  name: "",
  email: "",
  phone: "",
  position: "",
  applied_team_id: "",
  interview_date: "",
});

export const formFromDetail = (detail: CandidateDetail): CandidateForm => ({
  name: detail.name,
  email: detail.email ?? "",
  phone: detail.phone ?? "",
  position: detail.position,
  applied_team_id: detail.applied_team?.id ?? "",
  interview_date: detail.interview_date ?? "",
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type FormProblems = Partial<Record<keyof CandidateForm, string>>;

export function formProblems(form: CandidateForm): FormProblems {
  const problems: FormProblems = {};
  if (!form.name.trim()) problems.name = "Enter the candidate's full name.";
  else if (form.name.trim().length > 200) problems.name = "Keep the name under 200 characters.";
  if (!form.email.trim()) problems.email = "Enter an email address.";
  else if (!EMAIL.test(form.email.trim())) problems.email = "Enter an email like name@example.com.";
  if (form.phone.trim().length > 40) problems.phone = "Keep the phone number under 40 characters.";
  if (!form.position.trim()) problems.position = "Enter the position he applied for.";
  else if (form.position.trim().length > 200)
    problems.position = "Keep the position under 200 characters.";
  if (form.interview_date && !isRealDay(form.interview_date))
    problems.interview_date = "Pick a real date or leave it empty.";
  return problems;
}

export const hasProblems = (problems: FormProblems) => Object.keys(problems).length > 0;

function isRealDay(value: string) {
  if (!DAY.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export function createBody(
  form: CandidateForm,
  instrumentIds: string[],
  requestKey: string,
): CandidateCreate {
  return {
    name: form.name.trim().replace(/\s+/g, " "),
    email: form.email.trim().toLowerCase(),
    phone: form.phone.trim() || null,
    position: form.position.trim(),
    applied_team_id: form.applied_team_id || null,
    interview_date: form.interview_date || null,
    instrument_ids: [...new Set(instrumentIds)],
    request_key: requestKey,
  };
}

export type CandidatePatch = {
  name?: string;
  email?: string;
  phone?: string | null;
  position?: string;
  applied_team_id?: string | null;
  interview_date?: string | null;
  expected_revision: number;
};

/** Only the fields that changed, with the revision the edit was made against. */
export function patchBody(form: CandidateForm, detail: CandidateDetail): CandidatePatch | null {
  const next = createBody(form, [], "");
  const before = createBody(formFromDetail(detail), [], "");
  const patch: CandidatePatch = { expected_revision: detail.revision ?? 0 };
  let changed = false;
  for (const key of [
    "name",
    "email",
    "phone",
    "position",
    "applied_team_id",
    "interview_date",
  ] as const) {
    if (next[key] !== before[key]) {
      (patch as Record<string, unknown>)[key] = next[key] ?? null;
      changed = true;
    }
  }
  return changed ? patch : null;
}

export function extendProblem(raw: string): string | null {
  if (!/^\d+$/.test(raw.trim())) return "Enter a whole number of days.";
  const days = Number(raw.trim());
  if (days < EXTEND_MIN_DAYS || days > EXTEND_MAX_DAYS)
    return `Extend by ${EXTEND_MIN_DAYS} to ${EXTEND_MAX_DAYS} days.`;
  return null;
}

/** Typed confirmation for delete: same name, ignoring case and extra spaces. */
export const deleteConfirmed = (typed: string, name: string) => {
  const clean = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  return clean(typed).length > 0 && clean(typed) === clean(name);
};

// ---- secrets on screen ------------------------------------------------------------

/** "ABCD-EFGH-JKLM" -> ["ABCD", "EFGH", "JKLM"]; ungrouped values in fours. */
export function secretGroups(value: string): string[] {
  const clean = value.trim();
  if (clean.includes("-")) return clean.split("-").filter(Boolean);
  const groups: string[] = [];
  for (let index = 0; index < clean.length; index += 4) groups.push(clean.slice(index, index + 4));
  return groups;
}

/** Screen-reader form: each character separately, groups paused. */
export const spokenSecret = (value: string) =>
  secretGroups(value)
    .map((group) => group.split("").join(" "))
    .join(", ");

/** "7 h 59 min left", "12 min left", "Expired". Hours-long, unlike exam codes. */
export function timeLeftText(expiresAt: string, nowMs: number): string {
  const end = Date.parse(expiresAt);
  if (!Number.isFinite(end) || end <= nowMs) return "Expired";
  const minutes = Math.ceil((end - nowMs) / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min left`;
  return rest === 0 ? `${hours} h left` : `${hours} h ${rest} min left`;
}

// ---- errors -----------------------------------------------------------------------

/** Calm, specific text for the candidate error codes in contracts.md section 3. */
export function candidateErrorText(code: string | undefined, serverMessage: string | undefined) {
  switch (code) {
    case "HCI_REVISION_CONFLICT":
      return "Someone else changed this candidate a moment ago. The latest details are loaded; check them and try again.";
    case "CANDIDATE_EMAIL_TAKEN":
      return serverMessage || "That email already belongs to an employee or another candidate.";
    case "CANDIDATE_DECIDED":
      return "An outcome is already recorded for this candidate, so this can't change now.";
    case "CANDIDATE_EXAM_STARTED":
      return "This exam was started on the device, so it can't be removed.";
    case "CANDIDATE_NO_OPEN_EXAMS":
      return "Every assigned exam is taken. Add an exam before revealing a code.";
    case "CANDIDATE_SIGN_IN_CLOSED":
      return "His sign-in has ended. Extend it first, then reveal a code.";
    case "CANDIDATE_NOT_FOUND":
      return "This candidate no longer exists or isn't in your teams.";
    case "ASSESSMENTS_FORBIDDEN":
      return "Only HR can do this.";
    default:
      return serverMessage || "The server didn't answer. Try again.";
  }
}

/** Conflicts mean our copy is stale: reload it before the admin tries again. */
export const needsReload = (code: string | undefined) =>
  code === "HCI_REVISION_CONFLICT" || code === "CANDIDATE_DECIDED";
