import type { Campaign } from "./delivery";
export interface TrackDefinition {
  id: string;
  label: string;
  active: boolean;
  stacks: { id: string; label: string; active: boolean }[];
}
export interface BlueprintDefinition {
  id: string;
  label: string;
  active: boolean;
  question_count: number;
  duration_minutes: number;
  categories: Record<string, number>;
  levels: Record<string, Record<string, number>>;
}
export interface SchedulingDefinition {
  timezone: string;
  completion_days: number;
  reminder_days: number[];
  monthly_organisation_day: number;
  monthly_development_day: number;
  onboarding_modules: string[];
  include_optional_wellbeing: boolean;
}
export interface CatalogConfiguration {
  specializations: TrackDefinition[];
  blueprints: BlueprintDefinition[];
  scheduling: SchedulingDefinition;
}
export interface ActiveCatalog {
  id: string | null;
  sequence: number;
  status: string;
  configuration: CatalogConfiguration;
}
export interface CatalogVersion {
  id: string;
  sequence: number;
  label: string;
  status: string;
  revision: number;
  approval_reference: string;
  configuration: CatalogConfiguration;
  published_at: string | null;
}
export interface ValidationEvidence {
  id: string;
  version_id: string;
  method: string;
  status: string;
  evidence_reference: string;
  reviewer_name: string;
  reviewer_role: string;
  sample_size: number | null;
  measurements: Record<string, number | string>;
  limitations: string;
  review_reference: string;
  reviewed_at: string | null;
  revision: number;
  interpretation: string;
}
export interface Template {
  kind: string;
  title: string;
  required_codes: string[];
  optional_codes: string[];
  sessions: string[];
  note: string;
}
export interface AssessmentPlan {
  id: string;
  title: string;
  kind: string;
  status: string;
  revision: number;
  session_count: number;
  assessments?: Campaign[];
}
export interface ReportSummary {
  id: string;
  campaign_id: string;
  instrument_code: string;
  version_id: string;
  classification: string;
  released_at: string;
  title?: string;
  opens_at?: string;
  closes_at?: string;
}
export interface DescriptiveResult {
  suppressed: boolean;
  reason?: string;
  valid_n?: number;
  mean?: number;
  median?: number;
  standard_deviation?: number;
  missing_or_unscored_n?: number;
}
export interface ReportCohort {
  department: string;
  department_id: string;
  suppressed: boolean;
  reason?: string;
  cohort_n?: number;
  dimensions?: Record<string, DescriptiveResult>;
}
export interface ReportRelease extends ReportSummary {
  title: string;
  opens_at: string;
  closes_at: string;
  timezone: string;
  minimum_cohort: number;
  interpretation: string;
  comparison_rule: string;
  groups: ReportCohort[];
  organization?: ReportCohort;
}
export interface Coverage {
  feasible: boolean;
  message: string;
  eligible_items: number;
  unique_form_items: number;
  source_status: string;
  categories_available: Record<string, number>;
  difficulties_available: Record<string, number>;
}
export const evidenceMethods = [
  "source_fidelity",
  "rights",
  "content_expert",
  "translation",
  "pilot",
  "cronbach_alpha",
  "mcdonald_omega",
  "kr20",
  "content_validity_index",
  "efa",
  "cfa",
  "convergent_discriminant",
  "measurement_invariance",
  "inter_rater",
  "form_equivalence",
  "item_analysis",
];
