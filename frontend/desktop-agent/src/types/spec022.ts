// Spec 022 payloads as the tracker reads them (contracts.md §3–§5). Every
// field the server may leave out is optional so an older or partial answer
// still renders.
//
// Kept in step with the server by backend/tests/test_tracker_contract.py:
// change a field here and there together.

export type IpcResult<T> = { success: boolean; data?: T; message?: string; code?: string };

export type ExamState = "ready" | "waiting_hr" | "scheduled" | "closed" | "in_progress" | "done";

export type SummaryExam = {
  request_id: string;
  test_name: string;
  minutes: number | null;
  state: ExamState | string;
  available_from: string | null;
  available_until: string | null;
  /** "open" | "not_yet" | "closed" (the availability window alone). */
  window_state?: string;
  due_at: string | null;
};

export type ExamRequestRow = {
  id: string;
  exam?: { title?: string; subject?: string | null; level?: number | null };
  status: string;
  note?: string | null;
  decline_reason?: string | null;
  created_at?: string | null;
  revision: number;
};

export type DueItem = { kind: "questionnaire" | "survey" | "checkin" | string; title: string; due_at: string | null };

export type ResultRow = {
  attempt_id: string;
  exam?: { title?: string; subject?: string | null; level?: number | null };
  released_at?: string | null;
  submitted_at?: string | null;
  score_total?: number | null;
  passed?: boolean | null;
  pass_mark?: number | null;
  feedback?: string | null;
  sections?: { name: string; score: number | null; state?: string }[];
  state?: string;
};

export type AssessmentsSummary = {
  exams: SummaryExam[];
  requests: ExamRequestRow[];
  due: DueItem[];
  results: ResultRow[];
  badge: number;
  /** Company time zone (IANA); exam windows and due dates are shown in it. */
  time_zone?: string | null;
  /**
   * Which computer may open exams without an HR code (src/examDevice.ts).
   * state: "chosen" (HR marked one) | "only" (his only active computer) |
   * "unchosen" (several, none marked yet) | "none". Older servers omit it.
   */
  exam_device?: { state: string; this_device: boolean };
};

export type CatalogueExam = {
  instrument_id: string;
  code?: string;
  title: string;
  level?: number | null;
  state: string;
  requires_level?: number | null;
  time_limit_minutes?: number | null;
  open_request?: string | null;
  limit?: string | null;
};

export type Catalogue = {
  subjects: { subject_id: string; name: string; name_ar?: string | null; exams: CatalogueExam[] }[];
  unlevelled: CatalogueExam[];
};

export type JdSection =
  | { heading: string; list_label?: string | null; items: string[] }
  | { heading: string; text: string };

export type JdContent = {
  details?: Record<string, string | null | undefined>;
  note?: string | null;
  role_purpose?: string | null;
  sections?: JdSection[];
  outputs_and_performance_indicators?: string | null;
  skills?: string | null;
  effective_date_text?: string | null;
  acknowledgement_text?: string | null;
};

export type JdVersion = {
  id: string;
  number: number;
  state: string;
  /** Sent back on approve so the server refuses a version HR changed since (JD_CHANGED). */
  content_hash?: string | null;
  job_title?: string | null;
  department?: string | null;
  language?: string | null;
  effective_date?: string | null;
  content?: JdContent | null;
  what_changed?: string | null;
  sent_at?: string | null;
  approved_at?: string | null;
};

export type JdDocument = {
  version_id: string;
  number: number;
  /** The server's English label ("Job description, version n"); the tracker builds its own. */
  title?: string | null;
  job_title?: string | null;
  in_force?: boolean;
  approved_at?: string | null;
  download_path?: string | null;
};

export type JobDescriptionView = {
  in_force: JdVersion | null;
  pending: JdVersion | null;
  previous_seen: JdVersion | null;
  what_changed?: string | null;
  open_request?: { kind?: string; comment?: string; section?: string | null; created_at?: string; status?: string } | null;
  /** He asked for changes and HR has not sent a new version yet. */
  waiting_for_hr?: boolean;
  documents?: JdDocument[];
};

export type Profile = {
  identity: {
    employee_id?: string;
    name: string;
    photo_url?: string | null;
    job_title?: string | null;
    employee_code?: string | null;
    email?: string | null;
  };
  work?: {
    teams?: { id: string; name: string }[];
    team_leaders?: { name: string }[];
    join_date?: string | null;
    service?: { years: number; months: number } | null;
    status?: string | null;
    time_zone?: string | null;
    schedule?: {
      type?: string | null;
      shift_start?: string | null;
      shift_end?: string | null;
      working_days?: (string | number)[] | null;
      weekly_minutes?: number | null;
    } | null;
    leave?: { allowance_days?: number | null; balance_days?: number | null } | null;
  };
  professional?: { specialisation?: string | null; seniority?: string | null; stack?: string | string[] | null };
  about_me?: { text?: string | null; updated_at?: string | null };
  device?: { name?: string | null; agent_version?: string | null } | null;
  job_description?: JobDescriptionView | null;
  documents?: JdDocument[];
  corrections?: { id: string; field: string; requested_value: string; status: string; created_at?: string }[];
  editable?: { about_me?: boolean; photo?: boolean };
};
