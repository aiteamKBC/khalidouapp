import type { ModuleCode, VersionState, EmployeeProfile } from "./contracts";
import type { DimensionResult } from "./delivery";

export interface WorkspacePerson {
  id: string;
  name: string;
  employee_code: string;
  job_title: string | null;
  status: string;
  department_id: string | null;
  department_name: string | null;
  seniority: string | null;
  start_date: string | null;
  end_date: string | null;
  progress: { assigned: number; completed: number; overdue: number } | null;
}
export interface WorkspaceCatalogItem {
  id: string;
  code: string;
  title: string;
  module: ModuleCode;
  kind: "exam" | "survey";
  is_active: boolean;
  version_id: string | null;
  state: VersionState | null;
  item_count: number;
  published_version_id: string | null;
  source_document: string;
  source_version: string;
}
export interface WorkspaceActivity {
  id: string;
  employee_id: string;
  employee_name: string;
  title: string;
  status: string;
  due_at: string;
  instrument_code: string;
}
export interface WorkspaceOverview {
  summary: {
    assigned: number;
    employees_assigned: number;
    employees_total: number;
    completed: number;
    in_progress: number;
    not_started: number;
    overdue: number;
    unavailable: number;
  };
  departments: { id: string | null; name: string; assigned: number; completed: number }[];
  attention: WorkspaceActivity[];
  recent: WorkspaceActivity[];
  as_of: string;
  demo_included: false;
}
export interface WorkspaceProfile extends EmployeeProfile {
  id: string;
  start_date: string | null;
  end_date: string | null;
  photo_url: string | null;
  photo_revision: string;
  source: "hr_employee";
  can_manage_demo: boolean;
  progress: {
    assigned: number;
    completed: number;
    in_progress: number;
    not_started: number;
    overdue: number;
    unavailable: number;
  } | null;
}
export interface AnswerKeyItem {
  original_id: string;
  prompt: string;
  kind: string;
  choices: { id: string; text: string }[];
  answer: string | null;
  rationale: string;
}
export interface AnswerKeyPage {
  revision: number;
  status: VersionState;
  items: AnswerKeyItem[];
  page: number;
  total_pages: number;
  total: number;
}
export interface DepartmentAudience {
  campaign_revision: number;
  roster_fingerprint: string;
  total: number;
  page: number;
  total_pages: number;
  people: { id: string; name: string; job_title: string | null }[];
}
export type Demonstration =
  | { available: false }
  | {
      available: true;
      synthetic: true;
      label: string;
      role_scenario: string;
      notice: string;
      created_at: string;
      assessments: {
        code: string;
        title: string;
        version_id: string;
        question_count: number;
        objective_correct: number;
        objective_total: number;
        objective_accuracy: number | null;
        result: DimensionResult;
        status: "simulated";
        source_state: string;
      }[];
    };
