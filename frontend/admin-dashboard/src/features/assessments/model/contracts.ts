// Spec 013 shared web contract. Pure types only (no runtime imports).
// Lead-owned: change through specs/013-employee-assessments/contracts.md.

export type Iso = string;
export type Uuid = string;
export type Language = "en" | "ar";
export type PlanLanguage = "en" | "ar" | "both";
export type Track = "exam" | "open";
export type AssessmentKind =
  "exam" | "reasoning" | "conduct" | "questionnaire" | "staff_survey" | "checkin" | "wellbeing";

export type PageMeta = { page: number; page_size: number; total: number; total_pages: number };
export type Paged<T> = { data: T[]; meta: PageMeta };

// ---- access --------------------------------------------------------------

export type AssessmentCapability =
  | "assessments.requests.leader_decide"
  | "assessments.requests.hr_decide"
  | "assessments.exams.assign"
  | "assessments.codes.reveal"
  | "assessments.attempts.reset"
  | "assessments.bank.create"
  | "assessments.bank.copy"
  | "assessments.bank.edit_any"
  | "assessments.keys.view_all"
  | "assessments.results.team"
  | "assessments.results.all"
  | "assessments.questionnaires.view"
  | "assessments.marking"
  | "assessments.schedule.manage"
  | "assessments.survey.insights"
  | "assessments.mapping.manage"
  | "assessments.subjects.manage"
  | "assessments.criteria.team"
  | "assessments.criteria.all"
  | "assessments.plans.team"
  | "assessments.plans.all";

export type AssessmentAccess = {
  enabled: boolean;
  // Spec 014; absent on older servers (treated as off).
  candidates_enabled?: boolean;
  candidate_account_days?: number;
  is_hr: boolean;
  is_leader: boolean;
  leader_team_ids: Uuid[];
  capabilities: AssessmentCapability[];
};

// ---- catalogue, requests (agent A) ----------------------------------------

export type LevelState = "passed" | "available" | "locked";

export type CatalogueExam = {
  instrument_id: Uuid;
  code: string;
  title: string;
  level: number | null;
  state: LevelState;
  /** Level that must be passed first when state is "locked". */
  requires_level: number | null;
  time_limit_minutes: number | null;
  pass_mark: number;
  languages: Language[];
  open_request: ExamRequestStatus | null;
  /** Why this exam cannot be requested now (attempt limit, waiting time, must pass another test). */
  limit?: string | null;
  last_result: {
    score_total: number | null;
    passed: boolean | null;
    released_at: Iso | null;
  } | null;
};

export type CatalogueSubject = {
  subject_id: Uuid | null;
  code: string;
  name: string;
  name_ar: string;
  exams: CatalogueExam[];
};

export type ExamCatalogue = { subjects: CatalogueSubject[]; unlevelled: CatalogueExam[] };

export type ExamRequestStatus =
  "pending_leader" | "pending_hr" | "approved" | "declined" | "cancelled" | "completed";

export type ExamRequest = {
  id: Uuid;
  employee: { id: Uuid; name: string };
  team: { id: Uuid; name: string } | null;
  exam: {
    instrument_id: Uuid;
    code: string;
    title: string;
    subject: string | null;
    level: number | null;
  };
  origin: "employee" | "hr_assign";
  status: ExamRequestStatus;
  note: string;
  decline_reason: string;
  leader: { name: string; decided_at: Iso | null } | null;
  hr: { name: string; decided_at: Iso | null } | null;
  created_at: Iso;
  revision: number;
  /** Spec 022: optional window in which the exam can be opened. */
  available_from?: Iso | null;
  available_until?: Iso | null;
  window_state?: "open" | "not_yet" | "closed";
};

// ---- spec 015: codes and exam sessions (agent D) ---------------------------

/** An exam named on a code: approved requests and direct assignments. */
export type ExamCodeExam = {
  request_id: Uuid;
  title: string;
  /** Spec 021: exits allowed before a forced submit; null = count only or exempt. */
  exit_limit?: number | null;
  /** HR's "No forced submit for this attempt", set before the person opens it. */
  exit_exempt?: boolean;
};

/** GET /exam-codes/ready: an employee (never a candidate) with exams ready for a code. */
export type ExamCodeReady = {
  employee_id: Uuid;
  name: string;
  team: string | null;
  exams: ExamCodeExam[];
  /** An unused code revealed earlier; a new reveal cancels it. */
  active_code_expires_at: Iso | null;
};

/** POST /employees/{id}/exam-code: one code for every exam ready now. Shown once. */
export type EmployeeExamCode = { code: string; expires_at: Iso; exams: ExamCodeExam[] };

/** GET /exam-sessions: active exam sessions only. */
export type ActiveExamSession = {
  session_id: Uuid;
  employee_id: Uuid;
  name: string;
  person: "employee" | "candidate";
  exams_left: number;
  started_at: Iso;
  expires_at: Iso;
  running: { title: string; deadline: Iso } | null;
  /** Spec 022: "own_device" = opened from the tracker on the assigned computer. */
  access?: "code" | "own_device";
  device_name?: string | null;
  /**
   * Spec 021: an exam opened but not started, where HR may still turn off the
   * forced submit. exit_limit null = count only (or already exempt).
   */
  ready?: {
    attempt_id: Uuid;
    title: string;
    exit_limit: number | null;
    exit_exempt: boolean;
    revision: number;
  } | null;
};

// ---- results --------------------------------------------------------------

export type SectionScore = { name: string; score: number | null; state: string };

export type AttemptResult = {
  attempt_id: Uuid;
  employee: { id: Uuid; name: string };
  exam: {
    instrument_id: Uuid;
    code: string;
    title: string;
    subject: string | null;
    level: number | null;
    kind: AssessmentKind;
  };
  submitted_at: Iso | null;
  released_at: Iso | null;
  score_total: number | null;
  passed: boolean | null;
  pass_mark: number;
  sections: SectionScore[];
  feedback: string;
  /** At least one written answer was marked by AI (owner decision 14 Dec). */
  marked_by_ai?: boolean;
  /** held_for_review: scored, waiting for HR to release it (test set to HR review). */
  state: "awaiting_marking" | "held_for_review" | "released";
  revision?: number;
  /** Always "exam" on exam attempts (admin lists mix in open-track rows). */
  track?: "exam";
  /** Spec 019, admin list only: candidates' exam attempts are listed for HR too. */
  person_type?: "employee" | "candidate";
  /** Spec 019, admin list only: employee: request's frozen team; candidate: applied team. */
  team?: { id: Uuid; name: string } | null;
  /** Spec 021, admin lists: why it was submitted (null on older attempts). */
  submit_reason?: "person" | "time_up" | "forced" | null;
  /** Spec 021: submitted by the server after too many exits of the exam page. */
  forced?: boolean;
};

/**
 * HR-only row of GET /assessments/results for a submitted questionnaire or
 * conduct paper (open track). Sections are the paper's dimension scores; there
 * is no total, pass mark or feedback. Leaders never receive these rows.
 */
export type OpenTrackResult = {
  attempt_id: Uuid;
  track: "open";
  employee: { id: Uuid; name: string };
  exam: {
    instrument_id: Uuid;
    code: string;
    title: string;
    subject: null;
    level: null;
    kind: AssessmentKind;
  };
  submitted_at: Iso | null;
  released_at: null;
  score_total: null;
  passed: null;
  pass_mark: null;
  sections: SectionScore[];
  feedback: "";
  state: "submitted";
  /** Spec 019: open-track rows are employees' only. */
  person_type?: "employee";
  team?: { id: Uuid; name: string } | null;
};

/** One row of GET /assessments/results (admin). */
export type AdminResult = (AttemptResult & { track: "exam" }) | OpenTrackResult;

export type MyResults = {
  results: AttemptResult[];
  progress: {
    subject: string;
    subject_id: Uuid | null;
    passed_levels: number[];
    next_level: number | null;
  }[];
};

export type ResultsGridCell = {
  level: number | null;
  score_total: number | null;
  passed: boolean | null;
  attempts: number;
};
export type ResultsGrid = {
  columns: {
    subject_id: Uuid | null;
    subject: string;
    level: number | null;
    instrument_id: Uuid;
    code: string;
    title: string;
  }[];
  rows: {
    employee: { id: Uuid; name: string };
    team: string;
    cells: Record<Uuid, ResultsGridCell | null>;
  }[];
};

export type MarkingItem = {
  attempt_id: Uuid;
  employee: { id: Uuid; name: string };
  exam: { code: string; title: string };
  submitted_at: Iso;
  /** Spec 021: why it was submitted, and whether the server forced it. */
  submit_reason?: "person" | "time_up" | "forced" | null;
  forced?: boolean;
  items: {
    item_id: string;
    prompt: string;
    response: string;
    mark_min: number;
    mark_max: number;
    kind: "free_text" | "single_choice" | "numeric_entry";
    /** How much this question counts toward the total (default 1). */
    weight: number;
    /** Sealed like the keys: null when the viewer may not see it. */
    marking_guide: string | null;
    /** A written answer whose mark AI may suggest. */
    can_suggest: boolean;
    suggestion: MarkSuggestion | null;
    /** On AI marking: why this answer came to a person instead of an AI mark. */
    ai_issue: AiIssue | null;
    /** On AI marking: not marked yet. A person may still mark it now. */
    ai_waiting: boolean;
  }[];
  /** HR: "Mark with AI now" can mark or retry answers of this attempt. */
  can_mark_with_ai: boolean;
  /** On AI marking: how many written answers of this attempt the AI marked. */
  ai_marked: number;
  /** auto | mixed | human | ai, frozen when the attempt started. */
  marking: MarkerMode;
  /** OPENAI_MARKING_MODEL is set on the server. */
  ai_set_up: boolean;
  revision: number;
};

export type MarkerMode = "auto" | "mixed" | "human" | "ai";

/** Why AI marking sent a written answer to a person (backend marking_ai.ISSUES). */
export type AiIssue = "not_set_up" | "failed" | "invalid_reply" | "disagreement";

/** GET …/marking/ai-summary: "AI marked N answers, M sent to a person". */
export type AiMarkingSummary = {
  ai_marked: number;
  sent_to_person: number;
  waiting: number;
  ai_set_up: boolean;
  /** HR only: attempts "Mark all waiting with AI" marks, oldest first (at most 20). */
  can_mark_attempt_ids: Uuid[];
};

/** One answer of a "Mark with AI now" run. */
export type AiMarkOutcome =
  | { item_id: string; result: "marked"; mark: number; released: boolean }
  | { item_id: string; result: "sent_to_person"; issue: AiIssue }
  | { item_id: string; result: "skipped" };

/** POST …/attempts/{id}/mark-with-ai. ``busy``: another run is marking it. */
export type AiMarkingRun = {
  attempt_id: Uuid;
  answers: AiMarkOutcome[];
  busy: boolean;
  released: boolean;
};

/** POST …/attempts/{id}/items/{item}/suggest-mark. Advice only, never a mark. */
export type MarkSuggestion = {
  mark: number;
  reason: string;
  model: string;
  created_at: Iso;
};

// ---- exam station (agent A API, agent C UI) --------------------------------

export type StationDevice = { device_id: Uuid; device_name: string };

export type StationIntro = {
  attempt_id: Uuid;
  employee_name: string;
  exam: {
    title: string;
    /** Arabic title; empty or absent when the exam has none. */
    title_ar?: string;
    code: string;
    subject: string | null;
    level: number | null;
  };
  time_limit_minutes: number;
  item_count: number;
  languages: Language[];
  rules: string[];
  /** Arabic rules, same order as `rules`; absent from older servers. */
  rules_ar?: string[];
  /** Arabic exam instructions; empty or absent when none were written. */
  instructions_ar?: string;
  revision: number;
};

export type TableBlock = { headers: string[]; rows: string[][] };

export type StationItem = {
  original_id: string;
  kind: "single_choice" | "numeric_entry" | "free_text" | "scale";
  prompt: string;
  section?: string;
  numeric_format?: "exact" | "two_decimal";
  choices: { id: string; text: string; stimulus_asset_id?: Uuid | null }[];
  stimulus_asset_id?: Uuid | null;
  stimulus_text?: string;
  passage_id?: string | null;
  table?: TableBlock | null;
  scale_min?: number | null;
  scale_max?: number | null;
  /** `points` (spec 021): one label per point, already in the attempt language. */
  scale_labels?: { min: string; max: string; points?: string[] } | null;
  allow_na?: boolean;
};

export type StationAttempt = {
  attempt_id: Uuid;
  status: "ready" | "in_progress" | "submitted";
  language: Language | null;
  started_at: Iso | null;
  deadline: Iso | null;
  server_time: Iso;
  items: StationItem[];
  passages: { id: string; text: string }[];
  answers: Record<string, unknown>;
  flags: string[];
  revision: number;
};

// ---- open track and survey (agent B) --------------------------------------

export type SurveyWindowState = {
  window_id: Uuid;
  kind: "staff_survey";
  opens_at: Iso;
  closes_at: Iso;
  answered: boolean;
};

export type OpenAvailable = {
  instrument_id: Uuid;
  code: string;
  title: string;
  kind: AssessmentKind;
  rule_id: Uuid;
  state: "available" | "blocked";
  /** Why it cannot be started now, when blocked. */
  reason: string | null;
};

export type OpenOverview = {
  assignments: {
    id: Uuid;
    title: string;
    kind: AssessmentKind;
    status: string;
    closes_at: Iso | null;
    /** Due date from the assignment rule that gave it, when it has one. */
    due_at?: Iso | null;
  }[];
  /** Open-track papers offered on request; starting one creates the attempt. */
  available?: OpenAvailable[];
  survey: SurveyWindowState | null;
  checkin: { opens_at: Iso; closes_at: Iso; assignment_ids: Uuid[] } | null;
};

export type SurveyForm = {
  window_id: Uuid;
  closes_at: Iso;
  notice: string;
  /** Arabic notice; empty when HR wrote their own notice (no translation). */
  notice_ar?: string;
  teams: { id: Uuid; name: string }[];
  sections: { instrument_code: string; title: string; title_ar?: string; items: StationItem[] }[];
};

export type SurveyWindowSummary = {
  id: Uuid;
  period: string;
  opens_at: Iso;
  closes_at: Iso;
  status: "scheduled" | "open" | "closed";
  response_count: number;
  participation_count: number;
  /** Total screenshot-pause minutes granted in the window (never per person). */
  paused_minutes?: number;
  eligible_count: number;
};

/** Dimension keys are "<instrument code>:<dimension>". */
export type SurveyDimensionLabel = { key: string; instrument_code: string; dimension: string };
export type SurveyInsights = {
  window_id: Uuid;
  /** "YYYY-MM" */
  period: string;
  /** Live: an open window's figures change as answers arrive. */
  status: "open" | "closed";
  opens_at: Iso;
  closes_at: Iso;
  /** Server time these figures were computed ("last updated"). */
  as_of: Iso;
  eligible_count: number;
  participation_count: number;
  response_count: number;
  /** Informational only: the staff survey shows every group, even one response. */
  minimum_group_size: number;
  dimension_labels: SurveyDimensionLabel[];
  company: { response_count: number; dimensions: Record<string, number | null> };
  teams: {
    team_id: Uuid;
    name: string;
    response_count: number;
    dimensions: Record<string, number | null>;
  }[];
};

/** A point of the AI reading. Cited dimensions and teams were checked against the figures. */
export type SurveyReadingPoint = {
  title: string;
  detail: string;
  /** Dimension keys ("JS:Orientation"). */
  dimensions: string[];
  /** Team names, as respondents chose them. */
  teams: string[];
  /** How many responses each cited dimension (company-wide) and team rests on. */
  evidence: {
    dimensions: { key: string; responses: number }[];
    teams: { name: string; team_id: Uuid; responses: number }[];
  };
};
export type SurveyReadingAction = SurveyReadingPoint & { priority: "high" | "medium" | "low" };
export type SurveyReadingResult = {
  summary: string;
  strengths: SurveyReadingPoint[];
  concerns: SurveyReadingPoint[];
  team_differences: SurveyReadingPoint[];
  changes: SurveyReadingPoint[];
  actions: SurveyReadingAction[];
  /** Points left out because they cited something not in the figures. */
  dropped: number;
};
export type SurveyReadingState =
  "none" | "queued" | "running" | "ready" | "error" | "not_configured";
/** GET/POST /assessments/survey/windows/{id}/reading (written by the worker, never live). */
export type SurveyReading = {
  window_id: Uuid;
  state: SurveyReadingState;
  trigger: "auto" | "close" | "manual" | null;
  generated_at: Iso | null;
  /** Responses the shown reading covered. */
  response_count: number | null;
  model: string | null;
  result: SurveyReadingResult | null;
  error_code: string | null;
  /** OpenAI key and survey model are set on the server. */
  configured: boolean;
  /** Fewer than 5 responses were read. */
  low_data: boolean;
  /** Responses that arrived after the shown reading. */
  responses_since: number | null;
  pending: { state: "queued" | "running"; trigger: string; requested_at: Iso | null } | null;
  last_failure: { state: string; error_code: string | null; at: Iso | null } | null;
};

export type SurveyAction = {
  id: Uuid;
  window_id: Uuid | null;
  team_id: Uuid | null;
  dimension: string;
  title: string;
  description: string;
  owner_admin_user_id: Uuid | null;
  owner_name: string;
  due_date: string | null;
  status: "open" | "done" | "dropped";
  revision: number;
};

// ---- bank and plans (agent E) ---------------------------------------------

export type Subject = {
  id: Uuid;
  code: string;
  name: string;
  name_ar: string;
  is_active: boolean;
  revision: number;
};

export type BankRow = {
  instrument_id: Uuid;
  code: string;
  title: string;
  subject: { id: Uuid; name: string } | null;
  level: number | null;
  track: Track;
  kind: AssessmentKind;
  state: "draft" | "published" | "retired";
  /** Published and an unpublished draft version waits on top of it. */
  has_draft: boolean;
  author: { id: Uuid; name: string } | null;
  can_edit: boolean;
  /** The caller can be given this test: its questions are hidden and it can't be copied. */
  content_withheld: boolean;
  item_count: number;
  updated_at: Iso;
  revision: number;
};

export type ImportResult = {
  instrument_id: Uuid;
  version_id: Uuid;
  code: string;
  item_count: number;
  key_count: number;
  problems: { row?: number; item_id?: string; message: string }[];
};

export type DevPlanBody = {
  summary: string;
  focus_areas: {
    subject: string;
    current_level: number | null;
    target_level: number | null;
    why: string;
  }[];
  exams_to_request: { exam: string; level: number | null; suggested_week: number }[];
  study_actions: { action: string; estimated_hours: number; focus_area: string }[];
  carry_over: { item: string; kept: boolean; reason: string }[];
};

/** `ar`/`en` keys exist when the plan was generated in that language. */
export type DevPlan = {
  id: Uuid;
  employee: { id: Uuid; name: string };
  team?: { id: Uuid; name: string } | null;
  /** First day of the plan month, "YYYY-MM-DD". */
  period: string;
  status: "generating" | "draft" | "error" | "published" | "superseded";
  language: PlanLanguage;
  plan: { en?: DevPlanBody; ar?: DevPlanBody } | null;
  /** Leader/HR only; never sent to the employee. */
  note_for_team_leader?: string;
  /** Lowercase: not_configured, timeout, http_error, invalid_json, invalid_output, no_owner, no_employee. */
  error_code: string | null;
  trigger?: "monthly" | "result" | "on_demand";
  generated_at?: Iso | null;
  published_at: Iso | null;
  /** Suggested exams the server removed because they are not available to the employee. */
  dropped_exams?: number;
  revision: number;
};

export type DevCriteria = {
  team_id: Uuid;
  default_body: string;
  /** version 0 / created_at null: the team never saved criteria (default text). */
  current: {
    version: number;
    body: string;
    author: string;
    created_at: Iso | null;
    is_default: boolean;
  };
  versions: { version: number; author: string; created_at: Iso | null; is_default: boolean }[];
};
