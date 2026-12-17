// Spec 022 section 5: job description shapes on the wire. The backend is
// specs/022-tracker-profile-jd/contracts.md section 5; these types are the web
// side of it. Pure types only.

export type Uuid = string;
export type Iso = string;
export type DocLanguage = "en" | "ar";

/** One section of the content: a list of items, or a block of text. */
export type JdListSection = { heading: string; list_label: string | null; items: string[] };
export type JdTextSection = { heading: string; text: string };
export type JdSection = JdListSection | JdTextSection;

export const DETAIL_KEYS = [
  "programme",
  "line_manager",
  "job_level",
  "job_title_translated",
  "department_stated",
] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];

export type JdContent = {
  details: Partial<Record<DetailKey, string | null>>;
  note: string | null;
  role_purpose: string | null;
  sections: JdSection[];
  outputs_and_performance_indicators: string | null;
  skills: string | null;
  effective_date_text: string | null;
  acknowledgement_text: string;
};

export type VersionState = "draft" | "sent" | "approved" | "changes_requested" | "superseded";

/** The document itself: what the employee reads and the PDF prints. */
export type JdDocument = {
  job_title: string;
  department: string | null;
  language: DocLanguage;
  effective_date: string | null;
  content: JdContent;
};

export type JdVersion = JdDocument & {
  id: Uuid;
  number: number;
  state: VersionState;
  content_hash: string | null;
  update_job_title: boolean;
  what_changed: string | null;
  based_on_version_id: Uuid | null;
  created_at: Iso;
  updated_at: Iso | null;
  sent_at: Iso | null;
  viewed_at: Iso | null;
  reminder_sent_at: Iso | null;
  responded_at: Iso | null;
  approved_at: Iso | null;
  approved_via: "portal" | "tracker" | null;
};

export type RequestKind = "changes" | "edit";

export type JdRequest = {
  id: Uuid;
  kind: RequestKind;
  version_id: Uuid | null;
  comment: string;
  section: string | null;
  status: "open" | "done";
  created_at: Iso;
};

export type JdEventKind =
  | "created"
  | "imported"
  | "edited"
  | "sent"
  | "resent"
  | "viewed"
  | "approved"
  | "changes_requested"
  | "edit_requested"
  | "withdrawn"
  | "reminded"
  | "signed_on_paper"
  | "title_updated"
  | "attached";

export type JdEvent = {
  id: Uuid;
  event: string;
  version_id: Uuid | null;
  version_number: number | null;
  actor_name: string | null;
  actor_kind: "admin" | "employee" | "system";
  detail: Record<string, unknown>;
  /** The employee's comment on a change or edit request event. */
  comment: string | null;
  created_at: Iso;
};

/** Filter state of a whole job description (one per row on the HR page). */
export type FilterState =
  "none" | "draft" | "waiting" | "changes_requested" | "approved" | "edit_requested" | "unassigned";

export type JdListRow = {
  /** Null for an employee who has no job description yet. */
  id: Uuid | null;
  employee: { id: Uuid; name: string } | null;
  /** The handbook name of an Unassigned record. */
  source_name: string | null;
  team: { id: Uuid; name: string } | null;
  job_title: string | null;
  department: string | null;
  state: FilterState;
  latest_version: { id: Uuid; number: number; state: VersionState } | null;
  draft_version_id: Uuid | null;
  sent_version_id: Uuid | null;
  in_force_version_id: Uuid | null;
  sent_at: Iso | null;
  responded_at: Iso | null;
  reminder_sent_at: Iso | null;
  days_waiting: number | null;
  signed_on_paper_on: string | null;
};

export type PageMeta = { page: number; page_size: number; total: number; total_pages: number };

export type JdList = {
  rows: JdListRow[];
  counts: Record<FilterState, number>;
  open_requests: number;
  departments: string[];
  meta: PageMeta;
};

export type JdDetail = {
  id: Uuid;
  employee: { id: Uuid; name: string; job_title: string | null; team: string | null } | null;
  source_name: string | null;
  handbook_ref: string | null;
  state: FilterState;
  signed_on_paper_on: string | null;
  signed_marked_at: Iso | null;
  signed_marked_by: string | null;
  versions: JdVersion[];
  events: JdEvent[];
  open_requests: JdRequest[];
};

/** PUT /job-descriptions/versions/{vid}. */
export type DraftInput = {
  job_title: string;
  department: string | null;
  language: DocLanguage;
  effective_date: string | null;
  content: JdContent;
  update_job_title: boolean;
  what_changed: string | null;
};

// ---- import ---------------------------------------------------------------------

export type Confidence = "sure" | "likely" | "confirmed by owner" | "unsure" | "none" | string;

export type ImportCandidate = {
  id: Uuid;
  name: string;
  team: string | null;
  job_title: string | null;
  status: string | null;
  /** He already has a job description (a new draft version would be added). */
  has_job_description: boolean;
};

export type ImportRecord = {
  index: number;
  handbook_ref: string | null;
  name_in_handbook: string | null;
  job_title: string | null;
  department: string | null;
  confidence: Confidence | null;
  suggested_employee_id: Uuid | null;
  candidates: ImportCandidate[];
};

export type ImportPreview = {
  file_token: string;
  records: ImportRecord[];
  counts: { records: number; matched: number; ambiguous: number; unmatched: number };
};

export type ImportDecision = { index: number; employee_id: Uuid | null; skip: boolean };

export type ImportResult = {
  created_drafts: number;
  created_versions: number;
  unassigned: number;
  skipped: number;
};

// ---- employee view -------------------------------------------------------------

export type EmployeeVersion = JdDocument & {
  id: Uuid;
  number: number;
  state: VersionState;
  /** Sent back with Approve; the server refuses (JD_CHANGED) if the text changed since. */
  content_hash: string | null;
  what_changed: string | null;
  sent_at: Iso | null;
  approved_at: Iso | null;
};

export type EmployeeJd = {
  in_force: EmployeeVersion | null;
  pending: EmployeeVersion | null;
  previous_seen: EmployeeVersion | null;
  what_changed: string | null;
  open_request: JdRequest | null;
  /** He asked for changes and HR has not sent a new version yet. */
  waiting_for_hr: boolean;
};
