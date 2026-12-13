// Spec 014 shared web contract. Pure types only (no runtime imports).
// Lead-owned: change through specs/014-candidate-assessments/contracts.md.
//
// Rule enforced on the server: nothing a candidate can call returns a score,
// section score, pass / not yet or feedback. The station types below have no
// such field on purpose; never add one.

import type { Iso, Language, Uuid } from "./contracts";
import type { PersonAssessmentRow } from "./admin-types";

export type CandidateOutcome = "hired" | "not_hired";
export type CandidateListStatus = "open" | "hired" | "not_hired" | "all";

export type CandidateTeam = { id: Uuid; name: string };

/** Row on the People page "Candidates" tab (HR) or the leader's list. */
export type CandidateRow = {
  id: Uuid; // the employee id of the candidate
  name: string;
  position: string;
  applied_team: CandidateTeam | null;
  interview_date: string | null; // YYYY-MM-DD
  exams_done: number;
  exams_assigned: number;
  account_expires_at: Iso;
  days_left: number; // 0 once expired
  outcome: CandidateOutcome | null;
  outcome_at: Iso | null;
  // HR only (absent for leaders):
  email?: string;
  phone?: string | null;
  employee_code?: string;
  delete_after?: Iso | null;
  revision?: number;
};

/** Exam state as HR and the leader see it. */
export type CandidateExamState =
  | "not_started"
  | "opened" // code entered on the device, not started yet
  | "in_progress"
  | "awaiting_marking"
  | "released"
  | "voided";

export type CandidateExam = {
  request_id: Uuid;
  instrument_id: Uuid;
  title: string;
  code: string;
  subject: string | null;
  level: number | null;
  time_limit_minutes: number | null;
  state: CandidateExamState;
  attempt_id: Uuid | null;
  submitted_at: Iso | null;
  // HR and the leader of the team applied to; never sent to a candidate.
  score_total: string | null; // "8.5" out of 10
  passed: boolean | null;
  sections: { name: string; score: string }[];
  can_remove: boolean; // HR, only while nothing was started
};

export type CandidateDetail = CandidateRow & {
  exams: CandidateExam[];
  /** Unified per-person table (same rows as the employee profile tab). */
  assessments: PersonAssessmentRow[];
  // HR only:
  code?: { expires_at: Iso; revealed_at: Iso } | null;
  password_issued_at?: Iso | null;
  can_sign_in?: boolean;
};

export type CandidateCreate = {
  name: string;
  email: string;
  phone?: string | null;
  position: string;
  applied_team_id?: Uuid | null;
  interview_date?: string | null;
  instrument_ids: Uuid[];
  request_key: string;
};

/** Returned once, on create and on "new temporary password". */
export type CandidateSecret = { temporary_password: string; password_issued_at: Iso };
export type CandidateCreated = { candidate: CandidateDetail } & CandidateSecret;
/** Returned once, on "reveal code". */
export type CandidateCodeReveal = { code: string; expires_at: Iso; candidate_name: string };

export type CandidateExamOption = {
  instrument_id: Uuid;
  title: string;
  code: string;
  subject: string | null;
  level: number | null;
  time_limit_minutes: number | null;
};

// ---- exam device (agent A API, agent C UI) -----------------------------------

export type StationPerson = "employee" | "candidate";

export type CandidateStationExam = {
  request_id: Uuid;
  title: string;
  /** Arabic title from the paper; "" when it has none. */
  title_ar?: string;
  subject: string | null;
  level: number | null;
  time_limit_minutes: number;
  item_count: number;
  languages: Language[];
  state: "available" | "in_progress" | "taken";
};

export type CandidateNotice = {
  heading: string;
  collected: string;
  who_sees: string;
  deletion: string;
  heading_ar?: string;
  collected_ar?: string;
  who_sees_ar?: string;
  deletion_ar?: string;
};

export type CandidateExamList = {
  candidate_name: string;
  code_expires_at: Iso;
  notice: CandidateNotice;
  exams: CandidateStationExam[];
};
