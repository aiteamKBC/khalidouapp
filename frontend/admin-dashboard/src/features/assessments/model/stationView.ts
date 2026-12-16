// Exam-station response shapes as the merged backend sends them, where they go
// beyond the shared contracts.ts (lead-owned). Pure types and rules only.
import type { CandidateNotice, StationPerson } from "./candidates";
import type { Iso, Language, StationAttempt, StationIntro, Uuid } from "./contracts";
import type { ExitRule } from "./stationExits";

/** The exam named on every station screen, including after a resume. */
export type StationExamHeader = {
  title: string;
  code: string;
  subject: string | null;
  level: number | null;
};

/**
 * POST /exam-station/sign-in and /sign-in/portal (spec 015). `attempt_id`
 * names a running attempt carried over to this session (resume it);
 * `list_open` says an employee's code list carried over too.
 */
export type StationSignInView = {
  session_token: string;
  person: StationPerson;
  name: string;
  expires_at: Iso;
  attempt_id: Uuid | null;
  list_open: boolean;
  /** Spec 022: "own_device" when the tracker's ticket opened it (no code screen). */
  access?: StationAccess;
};

/** Spec 022: how an exam session was opened. */
export type StationAccess = "code" | "own_device";

/** Spec 022: the request's availability window, as the server sees it now. */
export type WindowState = "open" | "not_yet" | "closed";

/** One exam on the person's list (GET /exam-station/exams, POST /redeem). */
export type StationListExam = {
  request_id: Uuid;
  title: string;
  title_ar: string;
  subject: string | null;
  level: number | null;
  time_limit_minutes: number;
  item_count: number;
  languages: Language[];
  /** Spec 022: "scheduled" (window not open yet) and "closed" (window over) can't be started. */
  state: "available" | "in_progress" | "taken" | "scheduled" | "closed";
  available_from?: Iso | null;
  available_until?: Iso | null;
  window_state?: WindowState;
};

/** The person's exam list. `notice` is set for candidates only (spec 014). */
export type StationExamList = {
  name: string;
  person: StationPerson;
  notice: CandidateNotice | null;
  exams: StationListExam[];
  /** Every exam taken: the page shows the finish screen and signs out. */
  all_done: boolean;
  access?: StationAccess;
  /** Spec 022: the company's time zone, sent when an exam has a window. */
  time_zone?: string | null;
};

/** Running totals of leaving the exam page, sent with saves and the submit. */
export type StationLeave = { count: number; seconds: number };

/** POST /exam-station/exams/{request_id}/open and GET /exam-station/attempt/intro. */
export type StationIntroView = StationIntro & {
  /** Start before this, or the attempt closes. */
  start_by: Iso | null;
  instructions?: string;
  /** Spec 021: leaving the page submits the exam after `limit` exits (absent: count only). */
  exit_rule?: ExitRule | null;
};

/** GET /exam-station/attempt and POST /exam-station/attempt/start. */
export type StationAttemptView = StationAttempt & {
  exam: StationExamHeader;
  start_by: Iso | null;
  exit_rule?: ExitRule | null;
};

/** Spoken and shown name of the exam: "Python fundamentals, level 2". */
export function examLine(exam: StationExamHeader | null | undefined) {
  if (!exam) return "";
  return exam.level ? `${exam.title}, level ${exam.level}` : exam.title;
}

/** "14:05" in this computer's own clock, or "" for a missing time. */
export function clockText(iso: Iso | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
