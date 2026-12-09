export type HciCapability =
  | "hci.profiles.view"
  | "hci.profiles.manage"
  | "hci.departments.view"
  | "hci.departments.manage"
  | "hci.content.view"
  | "hci.content.manage"
  | "hci.content.publish"
  | "hci.assessor.view"
  | "hci.assessor.manage"
  | "hci.campaigns.view"
  | "hci.campaigns.manage"
  | "hci.results.view"
  | "hci.results.restricted"
  | "hci.actions.manage"
  | "hci.settings.view"
  | "hci.settings.manage"
  | "hci.analytics.view"
  | "hci.wellbeing.view"
  | "hci.access.manage";
export type VersionState = "draft" | "in_review" | "approved" | "published" | "retired";
export type ModuleCode = "M1" | "M2" | "M3" | "M4" | "M5";
export type Classification = "identified" | "restricted" | "anonymous";
export interface HciContextData {
  capabilities: HciCapability[];
  company_id: string;
  data_scope: "company" | "assigned_teams";
  collection_enabled: boolean;
  scope_key: string;
}
export interface PageMeta {
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
}
export interface HciPage<T, Extra = object> {
  data: T[];
  meta: PageMeta & Extra;
}
export interface Department {
  id: string;
  name: string;
  is_active: boolean;
  revision: number;
}
export interface EmployeeRow {
  id: string;
  name: string;
  employee_code: string;
  job_title: string | null;
  status: string;
  department_id: string | null;
  department_name: string | null;
  department_active: boolean | null;
}
export interface EmployeeProfile extends EmployeeRow {
  stack: string | null;
  specialization: string | null;
  seniority: string | null;
  revision: number;
  updated_at: string | null;
}
export interface ProfileWrite {
  stack?: string | null;
  department_id: string | null;
  specialization: string | null;
  seniority: string | null;
  expected_revision: number;
}
export interface HciGrantRow {
  id: string;
  name: string;
  role: string;
  data_scope: string;
  is_owner: boolean;
  revision: number;
  grants: Record<string, boolean>;
  defaults: string[];
}
export interface PermissionOption {
  key: string;
  label: string;
}
export interface Instrument {
  id: string;
  code: string;
  title: string;
  module: ModuleCode;
  classification: Classification;
  is_active: boolean;
  revision: number;
  latest_version?: {
    id: string;
    label: string;
    sequence: number;
    status: VersionState;
    item_count: number;
  } | null;
}
export interface SourceMetadata {
  bank_type?: "original" | "expanded_technical";
  document_name: string;
  document_path: string;
  source_version: string;
  sha256: string | null;
  scientific_references: string[];
  validation_note: string;
  instructions: string;
}
export interface ContentChoice {
  text_ar?: string;
  id: string;
  text: string;
  stimulus_asset_id: string | null;
}
export interface ContentItem {
  audio_asset_id?: string | null;
  audio_required?: boolean;
  audio_transcript?: string;
  transcript_accessible?: boolean;
  stimulus_language?: "en" | "ar";
  response_format?: "text" | "speaking_audio" | "work_sample";
  category?: string | null;
  difficulty?: string | null;
  specialization?: string | null;
  stack?: string | null;
  topic?: string;
  competency?: string;
  item_version?: string;
  validation_status?: string;
  reviewer_reference?: string;
  is_active?: boolean;
  seniority_levels?: string[];
  department_ids?: string[];
  prompt_ar?: string;
  stimulus_text?: string;
  original_id: string;
  prompt: string;
  kind: "scale" | "single_choice" | "free_text" | "numeric_entry";
  numeric_format?: "exact" | "two_decimal";
  dimension: string | null;
  choices: ContentChoice[];
  scale_min: number | null;
  scale_max: number | null;
  stimulus_asset_id: string | null;
  media_required: boolean;
  source_note: string;
}
export interface ContentVersion {
  id: string;
  instrument_id: string;
  sequence: number;
  label: string;
  status: VersionState;
  revision: number;
  item_count: number;
  source: SourceMetadata;
  assessor_ready: boolean;
  approval_reference: string | null;
  review_note: string | null;
  content_sha256: string | null;
  published_at: string | null;
  instrument?: Instrument;
}
export type VersionSummary = Pick<
  ContentVersion,
  "id" | "instrument_id" | "sequence" | "label" | "status" | "revision" | "item_count"
>;
export interface DraftDefinition {
  /** Source content only; assessor material has a separate contract and endpoint. */
  label: string;
  source: SourceMetadata;
  items: ContentItem[];
}
export interface DraftEditorData extends ContentVersion {
  departments?: { id: string; name: string }[];
  items: ContentItem[];
}
export interface SourceAsset {
  id: string;
  original_name: string;
  content_type: string;
  byte_size: number;
  sha256: string;
}
export interface ListInput {
  search?: string;
  page?: number;
  page_size?: number;
}
export type LoadResult<T> =
  | { status: "loading" }
  | { status: "error"; message?: string; onRetry?: () => void }
  | { status: "ready"; data: T };
export const specializationOptions = [
  { value: "backend", label: "Backend" },
  { value: "frontend", label: "Frontend" },
  { value: "cloud_devops", label: "AWS / Cloud & DevOps" },
  { value: "ai_engineering", label: "AI Engineering" },
  { value: "qa", label: "QA" },
  { value: "ui_ux", label: "UI/UX" },
  { value: "flutter", label: "Flutter" },
  { value: "react_native", label: "React Native" },
];
export const seniorityOptions = [
  { value: "junior", label: "Junior" },
  { value: "mid", label: "Mid" },
  { value: "senior", label: "Senior" },
  { value: "lead", label: "Lead" },
];
export const moduleOptions = [
  { value: "M1", label: "M1 · Employee profiling" },
  { value: "M2", label: "M2 · Psychological development" },
  { value: "M3", label: "M3 · Career development" },
  { value: "M4", label: "M4 · Organisational health" },
  { value: "M5", label: "M5 · HR effectiveness" },
];
export const classificationForModule: Record<ModuleCode, Classification> = {
  M1: "identified",
  M2: "restricted",
  M3: "restricted",
  M4: "anonymous",
  M5: "anonymous",
};
export const versionStateOptions = [
  { value: "no_versions", label: "No versions yet" },
  { value: "draft", label: "Draft" },
  { value: "in_review", label: "In review" },
  { value: "approved", label: "Approved" },
  { value: "published", label: "Published" },
  { value: "retired", label: "Retired" },
];
export function emptySource(): SourceMetadata {
  return {
    document_name: "",
    document_path: "",
    source_version: "",
    sha256: null,
    scientific_references: [],
    validation_note: "",
    instructions: "",
  };
}
export function hasHci(
  context: HciContextData | undefined,
  capability: HciCapability,
  companyWrite = false,
) {
  return Boolean(
    context?.capabilities.includes(capability) &&
    (!companyWrite || context.data_scope === "company"),
  );
}
export function pageSearch(value: unknown) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 && page <= 100000 ? page : 1;
}
export function textSearch(value: unknown) {
  return typeof value === "string" ? value.slice(0, 120) : "";
}
