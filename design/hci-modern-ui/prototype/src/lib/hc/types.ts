// Domain types for the Human Capital design preview. All records are fictional sample data.

export type DepartmentId = "ai" | "people" | "finance" | "marketing" | "support";

export interface Department {
  id: DepartmentId;
  name: string;
  /** Only the software department receives technical assessments. */
  technical: boolean;
}

export type EmploymentStatus = "active" | "on_leave" | "former";

export interface TrackerSnapshot {
  scheduledWeekMinutes: number;
  trackedWeekMinutes: number;
  lastObservedAt: string;
}

export interface Employee {
  id: string;
  name: string;
  jobTitle: string;
  departmentId: DepartmentId;
  employmentStatus: EmploymentStatus;
  joinedOn: string;
  endedOn: string | null;
  team: string;
  manager: string | null;
  schedule: string;
  photoUrl: string | null;
  /** Recorded HR fields. Never inferred from the job title. */
  specialization: string | null;
  stack: string | null;
  level: string | null;
  tracker: TrackerSnapshot | null;
  /** Admin's test-cohort flag. Independent of employment status, pay, seniority and attendance. */
  pilot: boolean;
  /** True for people added in this browser session. */
  previewCreated: boolean;
}

export type ModuleId = "M1" | "M2" | "M3" | "M4" | "M5";
export type AssessmentType = "exam" | "survey";
export type AssessmentStatus = "active" | "draft";

export interface Question {
  id: string;
  text: string;
  options: string[];
}

export interface Section {
  id: string;
  title: string;
  questions: Question[];
}

export type VersionState = "in_use" | "draft";

export interface AssessmentVersion {
  version: number;
  state: VersionState;
  sections: Section[];
}

export interface Audience {
  kind: "technical" | "general";
  departmentIds: DepartmentId[];
  specialization: string | null;
  stack: string | null;
  level: string | null;
}

export interface Assessment {
  id: string;
  name: string;
  moduleId: ModuleId;
  type: AssessmentType;
  status: AssessmentStatus;
  purpose: string;
  durationMinutes: number;
  audience: Audience;
  /** Illustrative threshold, exams only. Surveys never have one. */
  illustrativeThresholdPercent: number | null;
  /** Survey dimension labels, surveys only. */
  dimensions: string[];
  versions: AssessmentVersion[];
}

export type AssignmentState = "not_started" | "in_progress" | "completed";
export type DisplayStatus = AssignmentState | "overdue";

export interface DimensionResult {
  name: string;
  /** Value on the 1 to 5 scale of that survey. */
  value: number;
}

export interface Assignment {
  id: string;
  employeeId: string;
  assessmentId: string;
  /** Version the attempt was taken on. Never changes after assignment. */
  version: number;
  assignedOn: string;
  startOn: string;
  dueOn: string;
  state: AssignmentState;
  completedOn: string | null;
  /** Exam score in percent; null while pending review or not completed. */
  scorePercent: number | null;
  /** Survey dimensions; null until released. */
  dimensionResults: DimensionResult[] | null;
  /** True for records created in this browser session. */
  previewCreated: boolean;
  /** How the admin created it; null for optional example records. */
  mode: AssignmentMode | null;
  /** Instructions for this one assignment only. Never part of the questionnaire or its scoring. */
  instructions: string | null;
}

export type AssignmentMode = "individual" | "department";

export interface HcState {
  today: string;
  departments: Department[];
  employees: Employee[];
  assessments: Assessment[];
  assignments: Assignment[];
  /** True only after the admin explicitly loads the optional example results. */
  examplesLoaded: boolean;
}
