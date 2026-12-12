// Spec 013 admin (HR / team leader) shapes that contracts.ts does not name yet.
// Pure types only. Each one mirrors a route in contracts.md sections 3-5; the
// lead aligns them with the backend agents (see the agent D report).

import type {
  AssessmentKind,
  AttemptResult,
  DevPlan,
  ExamRequest,
  Iso,
  Language,
  MyResults,
  SurveyWindowSummary,
  TableBlock,
  Track,
  Uuid,
} from "./contracts";

// ---- requests -------------------------------------------------------------

/** Query values of GET /assessments/exam-requests?stage=… */
export type RequestStage = "leader" | "hr" | "approved" | "closed";

export type ExamDecisionInput = { approve: boolean; reason: string; expected_revision: number };

export type ExamDirectAssignInput = {
  instrument_id: Uuid;
  employee_ids: Uuid[];
  request_key: string;
};

// ---- devices --------------------------------------------------------------

export type ExamDeviceUpdateInput = {
  expected_revision: number;
  name?: string;
  status?: "active" | "disabled";
};

// ---- test bank and editor -------------------------------------------------

export type ChoiceId = "A" | "B" | "C" | "D";
export type ItemKind = "single_choice" | "numeric_entry" | "scale" | "free_text";

export type EditorChoice = {
  id: string;
  text: string;
  text_ar: string;
  stimulus_asset_id: Uuid | null;
};

export type ScaleLabels = { min: string; max: string; min_ar: string; max_ar: string };

/** The editable subset of `ContentItem` (schemas/hci_content.py) plus the 013 additions. */
export type EditorItem = {
  original_id: string;
  kind: ItemKind;
  prompt: string;
  prompt_ar: string;
  section: string;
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

export type TestVersion = {
  id: Uuid;
  number: number;
  status: "draft" | "published" | "retired";
  created_at: Iso;
  published_at: Iso | null;
  revision: number;
};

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
  marker_mode: "auto" | "human";
  marker_admin_user_id: Uuid | null;
  target_team_ids: Uuid[];
  author: { id: Uuid; name: string } | null;
  copied_from: { instrument_id: Uuid; code: string } | null;
  can_edit: boolean;
  state: "draft" | "published" | "retired";
  versions: TestVersion[];
  /** The latest draft, else the published version: what the editor shows. */
  current: {
    version_id: Uuid;
    status: "draft" | "published" | "retired";
    items: EditorItem[];
    passages: Passage[];
    revision: number;
  } | null;
  revision: number;
};

export type TestMetadataInput = {
  title?: string;
  subject_id?: Uuid | null;
  level?: number | null;
  pass_mark?: number;
  track?: Track;
  assessment_kind?: AssessmentKind;
  time_limit_minutes?: number | null;
  languages?: Language[];
  marker_mode?: "auto" | "human";
  marker_admin_user_id?: Uuid | null;
  target_team_ids?: Uuid[];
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

export type DraftSaveInput = {
  items: EditorItem[];
  passages: Passage[];
  expected_revision: number;
};

/** GET /bank/{id}/preview: items exactly as an employee sees them. */
export type TestPreview = {
  title: string;
  languages: Language[];
  time_limit_minutes: number | null;
  items: EditorItem[];
  passages: Passage[];
};

export type AnswerKeyRow = { item_id: string; answer: string; rationale: string };
export type AnswerKeys = { version_id: Uuid; keys: AnswerKeyRow[]; revision: number };

export type PublishProblem = { item_id?: string; message: string };

export type BankFilters = {
  search: string;
  subject_id: string;
  level: string;
  track: "" | Track;
  kind: "" | AssessmentKind;
  state: "" | "draft" | "published" | "retired";
  mine: boolean;
  page: number;
};

// ---- marking --------------------------------------------------------------

export type HumanMarksInput = {
  marks: { item_id: string; mark: number; feedback: string }[];
  feedback: string;
  expected_revision: number;
};

// ---- team to paper mapping -----------------------------------------------

export type PaperRole = "conduct" | "reasoning" | "specialist" | "questionnaire" | "other";

// ---- schedule and survey (agent B) ------------------------------------------

export type SurveySettingsState = {
  enabled: boolean;
  notice_text: string;
  instrument_ids: Uuid[];
  instruments: { id: Uuid; code: string; title: string }[];
};

export type ScheduleRollout = {
  campaign_id: Uuid;
  instrument: { id: Uuid; code: string; title: string; kind: AssessmentKind };
  title: string;
  opens_at: Iso | null;
  closes_on: string | null;
  assigned_count: number;
  submitted_count: number;
};

export type ScheduleCheckin = {
  campaign_id: Uuid;
  period: string;
  opens_at: Iso;
  closes_at: Iso;
  assigned_count: number;
  submitted_count: number;
};

export type AssessmentSchedule = {
  survey: SurveySettingsState;
  windows: SurveyWindowSummary[];
  checkins: ScheduleCheckin[];
  rollouts: ScheduleRollout[];
};

export type RolloutInput = {
  instrument_id: Uuid;
  title: string;
  closes_on: string;
  request_key: string;
};

export type SurveySettingsInput = {
  enabled: boolean;
  notice_text: string;
  instrument_ids: Uuid[];
};

export type SurveyActionInput = {
  window_id?: Uuid | null;
  team_id?: Uuid | null;
  dimension: string;
  title: string;
  description: string;
  owner_name: string;
  due_date: string | null;
};

export type SurveyActionUpdateInput = Partial<Omit<SurveyActionInput, "window_id" | "team_id">> & {
  status?: "open" | "done" | "dropped";
  expected_revision: number;
};

// ---- employee profile tab --------------------------------------------------

export type EmployeeAssessments = {
  employee: { id: Uuid; name: string };
  results: AttemptResult[];
  requests: ExamRequest[];
  progress: MyResults["progress"];
  /** HR only: questionnaire / conduct assignments and their state. */
  open_track?: { title: string; kind: AssessmentKind; status: string; submitted_at: Iso | null }[];
  plan?: DevPlan | null;
};

// ---- plans ----------------------------------------------------------------

export type CriteriaTestResult = {
  plan: DevPlan["plan"];
  error_code: string | null;
};

export type PlanUpdateInput = {
  plan: NonNullable<DevPlan["plan"]>;
  note_for_team_leader: string;
  expected_revision: number;
};

// ---- directory options (existing /teams and /employees-overview) ----------

export type TeamOption = { id: Uuid; name: string; owners: { id: Uuid; name: string }[] };
export type EmployeeOption = { id: Uuid; name: string; teamIds: Uuid[] };
