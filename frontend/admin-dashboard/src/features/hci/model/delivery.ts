import type { Classification, ContentItem } from "./contracts";

export interface Campaign {
  technical_blueprint_id?: string;
  technical_snapshot?: Record<string, unknown>;
  assessment_plan_id?: string | null;
  session_title?: string;
  session_order?: number;
  source_classification?: Classification;
  privacy_mode?: "source" | "confidential_identified";
  privacy_adaptation_reference?: string;
  administration_instructions?: string;
  privacy_notice?: string;
  care_protocol_reference?: string;
  care_support_contact?: string;
  id: string;
  version_id: string;
  title: string;
  purpose: string;
  consent_text: string;
  opens_at: string;
  closes_at: string;
  timezone: string;
  status: string;
  classification: Classification;
  duration_minutes: number | null;
  retention_days: number;
  disclose_results: boolean;
  revision: number;
  repeat_months?: number | null;
  next_cycle_at?: string | null;
  recurrence_error?: string | null;
  instrument_code?: string;
}
export interface Assignment {
  assessment_plan_id?: string | null;
  session_title?: string;
  session_order?: number;
  responses_retained_until?: string;
  privacy_notice?: string;
  care_support_contact?: string;
  capture_notice_accepted?: boolean;
  collection_enabled?: boolean;
  notification?: "available" | "due_soon" | `due_${number}_days` | null;
  notification_days_remaining?: number | null;
  submitted_at?: string | null;
  id: string;
  campaign_id: string;
  title: string;
  purpose: string;
  consent_text: string;
  opens_at: string;
  closes_at: string;
  deadline: string | null;
  status: string;
  duration_minutes: number | null;
  revision: number;
  form_sha256: string;
  server_time: string;
  classification: Classification;
  disclose_results: boolean;
  items?: ContentItem[];
  instructions?: string;
  /** Arabic versions of the server texts; empty when the source has none. */
  instructions_ar?: string;
  title_ar?: string;
  purpose_ar?: string;
  consent_text_ar?: string;
  privacy_notice_ar?: string;
  answers?: Record<string, string | number | null>;
  result?: DimensionResult;
  language?: "en" | "ar" | null;
  available_languages?: ("en" | "ar")[];
}
export interface DimensionResult {
  dimensions: Record<
    string,
    {
      score: number | null;
      valid_count: number;
      item_count: number;
      required_count: number;
      state: string;
      scale_min?: number;
      scale_max?: number;
    }
  >;
  status: string;
  scale: string;
}
export interface DepartmentEligibility {
  department_id: string;
  technical_enabled: boolean;
  specializations: string[];
  revision: number;
  approval_reference: string;
  stacks: Record<string, string[]>;
}
export interface DevelopmentAction {
  shared_with_employee?: boolean;
  learning_need?: string;
  agreed_action?: string;
  responsible_owner?: string;
  progress_percent?: number;
  outcome_evidence?: string;
  follow_up_assignment_id?: string | null;
  reviewed_at?: string | null;
  id: string;
  employee_id: string;
  title: string;
  owner_admin_user_id: string;
  due_at: string;
  state: string;
  review_note: string;
  revision: number;
}
export interface EmployeeAssignmentSummary {
  submitted_at?: string | null;
  id: string;
  title: string;
  status: string;
  deadline: string;
  classification: Classification;
  revision: number;
}

export interface HumanResponses {
  assignment_id: string;
  revision: number;
  dimensions: {
    name: string;
    rubric_reference: string;
    mark_min: number;
    mark_max: number;
    mark_step: number;
    responses: { item_id: string; prompt: string; answer: string | null }[];
  }[];
}
