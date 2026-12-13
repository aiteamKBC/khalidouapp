// Exam-station response shapes as the merged backend sends them, where they go
// beyond the shared contracts.ts (lead-owned). Pure types and rules only.
import type { StationPerson } from "./candidates";
import type { Iso, StationAttempt, StationIntro, Uuid } from "./contracts";

/** The exam named on every station screen, including after a resume. */
export type StationExamHeader = {
  title: string;
  code: string;
  subject: string | null;
  level: number | null;
};

/** POST /exam-station/sign-in. `attempt_id` names an open attempt to resume. */
export type StationSignInView = {
  session_token: string;
  employee_name: string;
  expires_at: Iso;
  attempt_id: Uuid | null;
  /** Spec 014; absent from older servers, which means "employee". */
  person?: StationPerson;
};

/** POST /exam-station/redeem and GET /exam-station/attempt/intro. */
export type StationIntroView = StationIntro & {
  /** Start before this, or the attempt closes and HR reveals a new code. */
  start_by: Iso | null;
  instructions?: string;
};

/** GET /exam-station/attempt and POST /exam-station/attempt/start. */
export type StationAttemptView = StationAttempt & {
  exam: StationExamHeader;
  start_by: Iso | null;
};

/** Spoken and shown name of the exam: "Python fundamentals, level 2". */
export function examLine(exam: StationExamHeader | null | undefined) {
  if (!exam) return "";
  return exam.level ? `${exam.title}, level ${exam.level}` : exam.title;
}

/** "14:05" in the device's own clock, or "" for a missing time. */
export function clockText(iso: Iso | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
