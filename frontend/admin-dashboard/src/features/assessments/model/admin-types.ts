// Spec 013 admin (HR / team leader) shapes that contracts.ts does not name.
// Pure types only. Each one mirrors the merged backend (backend/app/api/v1/
// assessments_*.py and the services they call); the backend is the truth.
import type {
  AdminResult,
  AssessmentKind,
  AttemptResult,
  DevPlan,
  DevPlanBody,
  ExamRequest,
  Iso,
  Language,
  MyResults,
  PlanLanguage,
  StationItem,
  SurveyWindowSummary,
  TableBlock,
  Track,
  Uuid,
} from "./contracts";
import type { ExitLog, SubmitReason } from "./exit-rule";

// ---- requests -------------------------------------------------------------

/**
 * Query values of GET /assessments/exam-requests?stage=… A team leader may ask
 * for "leader" only (403 ASSESSMENTS_HR_REQUIRED otherwise).
 */
export type RequestStage = "leader" | "hr" | "approved" | "closed";

/** POST /exam-requests/{id}/leader-decision and /hr-decision. Declining needs a reason. */
export type ExamDecisionInput = { approve: boolean; reason: string; expected_revision: number };

export type ExamDirectAssignInput = {
  instrument_id: Uuid;
  employee_ids: Uuid[];
  request_key: string;
  /** Spec 022: optional window (ISO instants). */
  available_from?: string | null;
  available_until?: string | null;
};

// ---- test bank and editor -------------------------------------------------

export type ChoiceId = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
export type ItemKind = "single_choice" | "numeric_entry" | "scale" | "free_text";

export type EditorChoice = {
  id: string;
  /** Empty for a letter-only option (the question's picture shows it). */
  text: string;
  text_ar: string;
  stimulus_asset_id: Uuid | null;
  /**
   * Editor only, never sent: the letter this option had when the test was
   * loaded ("" for an option added since). Set once options are added,
   * removed or moved, so the saved answer key can follow its option.
   */
  origin?: string;
  /** Editor only, never sent: a stable React key for the option's row. */
  uid?: string;
};

export type ScaleLabels = {
  min: string;
  max: string;
  min_ar: string;
  max_ar: string;
  /**
   * Spec 021: a label for every point, lowest first (absent = the two ends only).
   * The first and last entries are `min`/`max`; the editor keeps them in step.
   */
  points?: string[] | null;
  points_ar?: string[] | null;
};

/**
 * The editable subset of `ContentItem` (schemas/hci_content.py). Items read
 * from the server carry more fields (dimension, topic, …); the editor keeps
 * them untouched and sends them back on save.
 */
export type EditorItem = {
  original_id: string;
  kind: ItemKind;
  prompt: string;
  prompt_ar: string;
  section: string;
  /** "exact" accepts whole numbers and fractions such as 3/4. */
  numeric_format: "exact" | "two_decimal";
  choices: EditorChoice[];
  scale_min: number | null;
  scale_max: number | null;
  scale_labels: ScaleLabels | null;
  allow_na: boolean;
  stimulus_asset_id: Uuid | null;
  passage_id: string | null;
  table: TableBlock | null;
  table_ar: TableBlock | null;
};

export type Passage = { id: string; text: string; text_ar: string };

export type TestStatus = "draft" | "published" | "retired";

/** One row of TestDetail.versions (newest first). */
export type TestVersion = {
  id: Uuid;
  sequence: number;
  label: string;
  status: TestStatus;
  item_count: number;
  keys_ready: boolean;
  published_at: Iso | null;
  created_at: Iso | null;
  revision: number;
};

/** What the editor shows: the latest draft, else the published version. */
export type CurrentVersion = TestVersion & {
  instructions: string;
  /** Arabic instructions shown when the person picks Arabic; "" when none. */
  instructions_ar?: string;
  passages: Passage[];
  items: EditorItem[];
  /** Publish problems, computed only for a draft the caller may edit. */
  problems: PublishProblem[];
};

/** GET /assessments/bank/{id} */
export type TestDetail = {
  instrument_id: Uuid;
  code: string;
  title: string;
  subject: { id: Uuid; name: string } | null;
  level: number | null;
  pass_mark: number;
  track: Track;
  kind: AssessmentKind;
  time_limit_minutes: number | null;
  languages: Language[];
  marker_mode: "auto" | "mixed" | "human" | "ai";
  /**
   * Spec 020: section names are shown to the person answering. When false the
   * server sends every item with an empty section; HR reports keep them.
   * Optional until every server returns it (missing reads as true).
   */
  show_sections?: boolean;
  /**
   * Spec 021: exits of the exam page allowed before the exam is submitted
   * (1..10), null = count only. Exam, reasoning and conduct only; missing on
   * older servers (the setting is then hidden).
   */
  exam_exit_limit?: number | null;
  /** HR only: a "human" test whose choice questions have keys could be mixed. */
  could_be_mixed?: boolean;
  marker: { id: Uuid; name: string } | null;
  author: { id: Uuid; name: string } | null;
  copied_from_instrument_id: Uuid | null;
  target_team_ids: Uuid[];
  state: TestStatus;
  can_edit: boolean;
  can_view_keys: boolean;
  /**
   * The caller (a team leader) can be given this test. The server sends
   * metadata only: current_version has no instructions, passages or items,
   * and copying is refused with BANK_TEST_WITHHELD.
   */
  content_withheld: boolean;
  updated_at: Iso | null;
  /** The instrument (metadata) revision, for PATCH. */
  revision: number;
  versions: TestVersion[];
  current_version: CurrentVersion | null;
};

/** PATCH /assessments/bank/{id} */
export type TestMetadataInput = {
  title?: string;
  subject_id?: Uuid | null;
  level?: number | null;
  pass_mark?: number;
  track?: Track;
  assessment_kind?: AssessmentKind;
  time_limit_minutes?: number | null;
  languages?: Language[];
  marker_mode?: "auto" | "mixed" | "human" | "ai";
  marker_admin_user_id?: Uuid | null;
  target_team_ids?: Uuid[];
  show_sections?: boolean;
  /** Spec 021: null = count only; a number only for exam, reasoning and conduct. */
  exam_exit_limit?: number | null;
  expected_revision: number;
};

export type TestCreateInput = {
  code: string;
  title: string;
  track: Track;
  assessment_kind: AssessmentKind;
  subject_id?: Uuid | null;
  level?: number | null;
};

/**
 * PUT /assessments/bank/{id}/draft. `expected_revision` is the revision of the
 * test's latest version (0 when it has none). Saving on top of a published
 * version creates a new draft version.
 */
export type DraftSaveInput = {
  expected_revision: number;
  label?: string;
  instructions: string;
  /** Left out: the stored Arabic instructions are kept. */
  instructions_ar?: string;
  passages: Passage[];
  items: EditorItem[];
};

/** POST /assessments/bank/{id}/copy */
export type CopyTestInput = { code: string; title?: string };

/** GET /assessments/bank/{id}/preview?version_id&language: already in one language. */
export type TestPreview = {
  instrument_id: Uuid;
  version_id: Uuid;
  version_status: TestStatus;
  code: string;
  title: string;
  track: Track;
  time_limit_minutes: number | null;
  language: Language;
  available_languages: Language[];
  instructions: string;
  passages: { id: string; text: string }[];
  items: StationItem[];
  /** True when the questions are withheld from the caller (items and passages empty). */
  content_withheld: boolean;
};

export type AnswerKeyRow = { item_id: string; answer: string; rationale: string };

/** Per-question weight (default 1) and, for a written question, its marking guide. */
export type ItemSetting = { item_id: string; weight: number; marking_guide: string };

/** GET /assessments/bank/{id}/versions/{vid}/keys */
export type AnswerKeys = {
  version_id: Uuid;
  version_status: TestStatus;
  /** The version's revision (also what the draft save expects). */
  revision: number;
  keys_ready: boolean;
  scoring_methodology: string;
  rubric: string;
  answer_keys: AnswerKeyRow[];
  item_settings: ItemSetting[];
};

/** PUT …/keys body. Keys change only on a draft version. */
export type AnswerKeysInput = {
  expected_revision: number;
  answer_keys: AnswerKeyRow[];
  scoring_methodology: string;
  rubric: string;
  /** Omit to keep the stored weights and guides. */
  item_settings?: ItemSetting[];
};

export type AnswerKeysSaved = { version_id: Uuid; revision: number; keys_ready: boolean };

/** Publish / draft / keys problems (422 details.problems and current_version.problems). */
export type PublishProblem = { item_id?: string; field?: string; message: string };

/** Uploaded image (POST /assessments/bank/{id}/images?filename=). */
export type UploadedImage = {
  id: Uuid;
  original_name: string;
  content_type: string;
  byte_size: number;
};

/** GET /assessments/markers: who may be named marker (HR, General Admin, team leaders). */
export type MarkerOption = { id: Uuid; name: string; role: "hr" | "general_admin" | "team_owner" };

export type BankFilters = {
  search: string;
  subject_id: string;
  level: string;
  track: "" | Track;
  kind: "" | AssessmentKind;
  state: "" | TestStatus;
  mine: boolean;
  page: number;
};

// ---- import ---------------------------------------------------------------

/** POST /assessments/imports/spreadsheet (multipart); code and title required. */
export type SpreadsheetImportInput = {
  file: File;
  code: string;
  title: string;
  track: Track;
  kind: AssessmentKind;
};

/** POST /assessments/imports/word (multipart); code/title read from the file when empty. */
export type WordImportInput = {
  file: File;
  keys_file?: File | null;
  code?: string;
  title?: string;
  track: Track;
  kind: AssessmentKind;
};

// ---- marking --------------------------------------------------------------

export type HumanMarksInput = {
  marks: { item_id: string; mark: number; feedback: string }[];
  feedback: string;
  expected_revision: number;
};

// ---- schedule and survey (agent B, assessments_open.py) -----------------------

export type SurveyInstrumentRef = {
  instrument_id: Uuid;
  instrument_code: string;
  title: string;
  version_id: Uuid;
};

/** One open-track campaign (rollout or check-in) of GET /assessments/schedule. */
export type ScheduleCampaign = {
  campaign_id: Uuid;
  title: string;
  instrument_code: string;
  opens_at: Iso | null;
  closes_at: Iso | null;
  status: string;
  repeat_months: number | null;
  next_cycle_at: Iso | null;
  pauses_screenshots: boolean;
  assigned_count: number;
  submitted_count: number;
  in_progress_count: number;
  not_started_count: number;
};

/** GET /assessments/schedule */
export type AssessmentSchedule = {
  survey: {
    enabled: boolean;
    uses_default_notice: boolean;
    instruments: SurveyInstrumentRef[];
    windows: SurveyWindowSummary[];
  };
  checkins: ScheduleCampaign[];
  rollouts: ScheduleCampaign[];
};

/** GET/PUT /assessments/schedule/survey */
export type SurveySettingsView = {
  enabled: boolean;
  /** Empty when the default notice is used. */
  notice_text: string;
  effective_notice: string;
  default_notice: string;
  instruments: SurveyInstrumentRef[];
  current_window: SurveyWindowSummary | null;
  next_window: SurveyWindowSummary | null;
};

export type SurveySettingsInput = {
  enabled: boolean;
  /** 20-4000 characters; sending the default text stores "use default". */
  notice_text: string;
  instrument_ids: Uuid[];
};

/** POST /assessments/schedule/rollouts. Wellbeing papers need the care fields. */
export type RolloutInput = {
  instrument_id: Uuid;
  title: string;
  /** "YYYY-MM-DD"; check-ins ignore it and follow their own window. */
  closes_on: string;
  request_key: string;
  instructions?: string;
  care_protocol_reference?: string;
  care_support_contact?: string;
};

export type RolloutResult = ScheduleCampaign & { created: number };

/** GET /assessments/survey/windows/{id}/participation */
export type SurveyParticipation = {
  window_id: Uuid;
  status: "scheduled" | "open" | "closed";
  eligible_count: number;
  participation_count: number;
  response_count: number;
  remaining_count: number;
  can_remind: boolean;
  /** Total screenshot-pause minutes granted in this window (not per person). */
  paused_minutes: number;
};

export type SurveyRemindResult = { window_id: Uuid; reminders_sent: number };

export type SurveyActionInput = {
  window_id?: Uuid | null;
  team_id?: Uuid | null;
  dimension: string;
  title: string;
  description: string;
  owner_admin_user_id?: Uuid | null;
  owner_name: string;
  due_date: string | null;
};

export type SurveyActionUpdateInput = Partial<
  Omit<SurveyActionInput, "window_id" | "team_id" | "dimension">
> & {
  status?: "open" | "done" | "dropped";
  expected_revision: number;
};

// ---- results --------------------------------------------------------------

export type { AdminResult };

/** DELETE /assessments/attempts/{id} (HR only; answers and result are erased). */
export type DeletedAttempt = { id: Uuid; status: "purged"; revision: number };

// ---- employee profile tab --------------------------------------------------

/** HR only: open-track assignments of the employee, status only (no answers). */
export type OpenAssignmentStatus = {
  id: Uuid;
  title: string;
  instrument_code: string;
  kind: AssessmentKind | null;
  status: string;
  submitted_at: Iso | null;
};

/** GET /assessments/employees/{id}/assessments */
export type EmployeeAssessments = {
  employee: { id: Uuid; name: string };
  results: AttemptResult[];
  requests: ExamRequest[];
  progress: MyResults["progress"];
  /** null for a team leader. */
  open_assessments: OpenAssignmentStatus[] | null;
  /** Latest development plan that is not superseded (null when none). */
  plan: DevPlan | null;
  /** Unified per-person table (same rows as the candidate page). */
  assessments: PersonAssessmentRow[];
};

// ---- plans ----------------------------------------------------------------

/** POST /assessments/criteria/{team}/test: generated but never saved. */
export type CriteriaTestResult =
  | {
      status: "ok";
      error_code: null;
      language: PlanLanguage;
      plan: { en?: DevPlanBody; ar?: DevPlanBody };
      note_for_team_leader: string;
      dropped_exams: number;
    }
  | { status: "error"; error_code: string; language: PlanLanguage };

export type PlanUpdateInput = {
  plan: NonNullable<DevPlan["plan"]>;
  note_for_team_leader: string;
  expected_revision: number;
};

export type PlanListParams = {
  team_id?: string;
  /** "YYYY-MM"; sent to the server as the first day of the month. */
  period?: string;
  status?: DevPlan["status"];
  page: number;
};

// ---- directory options (existing /teams and /employees-overview) ----------

export type TeamOption = { id: Uuid; name: string; owners: { id: Uuid; name: string }[] };
export type EmployeeOption = { id: Uuid; name: string; teamIds: Uuid[] };

// ---- answer sheet (GET /assessments/attempts/{id}/answers) ------------------------
// HR: questions, answers, right / wrong and correct answers. A leader: the same
// without correct answers, and nothing but scores for a test he can be given.

export type AnswerOutcome =
  "correct" | "wrong" | "blank" | "marked" | "awaiting_marking" | "unscored";

export type AnswerSheetItem = {
  number: number;
  item_id: string;
  kind: "single_choice" | "numeric_entry" | "free_text" | "scale";
  section: string;
  prompt: string;
  stimulus_text: string;
  stimulus_asset_id: string | null;
  passage_id: string | null;
  table: { headers: string[]; rows: string[][] } | null;
  choices: { id: string; text: string; stimulus_asset_id: string | null }[];
  scale_min: number | null;
  scale_max: number | null;
  answer: string | number | null;
  answer_text: string;
  outcome: AnswerOutcome;
  flagged: boolean;
  feedback: string;
  mark?: number | null;
  mark_min?: number;
  mark_max?: number;
  /** HR only. */
  correct_answer?: string | null;
  correct_answer_text?: string;
  /** AI marking: who gave the current mark. */
  mark_source?: "ai" | "person" | null;
  /** HR only: the saved mark disagrees with the answer key (display note, 15 Dec). */
  mark_differs?: boolean;
  /** HR only, AI marking. */
  ai_model?: string | null;
  ai_reason?: string | null;
  ai_issue?: string | null;
  marked_at?: Iso | null;
  mark_history?: {
    mark: number;
    source: "ai" | "person" | null;
    model: string | null;
    at: Iso | null;
    reason: string | null;
  }[];
  can_change_mark?: boolean;
};

export type AnswerSheet = {
  attempt_id: string;
  person: { id: string; name: string; code: string; kind: "employee" | "candidate" };
  team: string | null;
  exam: {
    instrument_id: string;
    code: string;
    title: string;
    subject: string | null;
    level: number | null;
    time_limit_minutes: number | null;
  };
  language: "en" | "ar";
  attempt_number: number;
  started_at: Iso | null;
  submitted_at: Iso | null;
  state: "released" | "awaiting_marking";
  score_total: number | null;
  passed: boolean | null;
  pass_mark: number;
  sections: { name: string; score: number | null }[];
  feedback: string;
  /** At least one written answer was marked by AI. */
  marked_by_ai?: boolean;
  revision?: number;
  /** HR: this attempt can be reset so the person may take the exam again. */
  can_reset?: boolean;
  /** Spec 020, HR only: when the released result was last corrected. */
  corrected_at?: Iso | null;
  /** Spec 020, HR only: "Correct marks" and "Re-mark from current keys". */
  can_correct?: boolean;
  /** HR, attempt waiting for marks: "Mark with AI now" can mark or retry answers. */
  can_mark_with_ai?: boolean;
  ai_set_up?: boolean;
  content_withheld: boolean;
  keys_included: boolean;
  passages: { id: string; text: string }[];
  items: AnswerSheetItem[];
  /** Spec 015, HR only: times the person left the exam page; null for anyone else. */
  left_page?: { count: number; seconds: number } | null;
  /** Spec 021, HR only: every exit of the exam page; absent or null for anyone else. */
  exit_log?: ExitLog | null;
};

// ---- result views: bank People tab and the per-person table ----------------------
// One row = one person and one test (backend app/services/assessment_people.py).

export type PersonAssessmentStatus =
  | "assigned"
  | "waiting_leader"
  | "waiting_hr"
  | "approved"
  | "opened"
  | "in_progress"
  | "submitted"
  | "awaiting_marking"
  | "voided"
  | "reset"
  | "declined"
  | "cancelled"
  | "closed";

export type PersonAttempt = {
  attempt_id: string;
  attempt_number: number;
  state: PersonAssessmentStatus;
  started_at: Iso | null;
  submitted_at: Iso | null;
  score_total: number | null;
  passed: boolean | null;
  can_view_answers: boolean;
  /** Spec 021: why it was submitted, and whether the server forced it. */
  submit_reason?: SubmitReason | null;
  forced?: boolean;
};

export type PersonAssessmentRow = {
  key: string;
  track: "exam" | "open";
  person: { id: string; name: string; kind: "employee" | "candidate"; code: string | null };
  team: { id: string; name: string } | null;
  instrument: {
    instrument_id: string;
    code: string;
    title: string;
    kind: AssessmentKind | null;
    track: Track | null;
    subject: string | null;
    level: number | null;
    time_limit_minutes: number | null;
    pass_mark: number | null;
  };
  status: PersonAssessmentStatus;
  origin: string;
  request_id: string | null;
  requested_at: Iso | null;
  attempt_id: string | null;
  taken_at: Iso | null;
  score_total: number | null;
  passed: boolean | null;
  sections: { name: string; score: number | null }[];
  feedback: string;
  /** At least one written answer was marked by AI. */
  marked_by_ai?: boolean;
  can_view_answers: boolean;
  attempt_count: number;
  attempts: PersonAttempt[];
  can_remove: boolean;
  /** Spec 021: the live attempt's submit reason and forced flag. */
  submit_reason?: SubmitReason | null;
  forced?: boolean;
  /** Spec 021, HR: "No forced submit" is set on the not-started attempt, or on the request before open. */
  exit_exempt?: boolean;
  /** HR profile: screenshot-pause seconds used on an unfinished check-in. */
  pause_seconds_used?: number;
};

export type TestPeopleSummary = {
  assigned: number;
  taken: number;
  average_score: number | null;
  pass_rate: number | null;
  scored: number;
};

export type TestPeople = {
  test: {
    instrument_id: string;
    code: string;
    title: string;
    track: Track | null;
    kind: AssessmentKind | null;
    pass_mark: number | null;
  };
  summary: TestPeopleSummary;
  rows: PersonAssessmentRow[];
  statuses: PersonAssessmentStatus[];
  truncated: boolean;
  scope: "all" | "your_teams";
};

export type TestPeopleFilters = {
  person_type?: "employee" | "candidate";
  team_id?: string;
  status?: PersonAssessmentStatus;
  taken_from?: string;
  taken_to?: string;
  search?: string;
};
