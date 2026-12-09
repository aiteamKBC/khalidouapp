// Pure derivations. Every number on screen comes from these functions and the sample records.
import { daysBetween } from "./format";
import type {
  Assessment,
  AssessmentVersion,
  Assignment,
  DisplayStatus,
  Employee,
  HcState,
} from "./types";

export function inUseVersion(a: Assessment): AssessmentVersion | null {
  return a.versions.find((v) => v.state === "in_use") ?? null;
}

export function draftVersion(a: Assessment): AssessmentVersion | null {
  return a.versions.find((v) => v.state === "draft") ?? null;
}

export function questionCount(v: AssessmentVersion | null): number {
  return v ? v.sections.reduce((n, s) => n + s.questions.length, 0) : 0;
}

/** Overdue is derived from the due date; completed work is never overdue. */
export function displayStatus(a: Assignment, today: string): DisplayStatus {
  if (a.state === "completed") return "completed";
  if (daysBetween(a.dueOn, today) > 0) return "overdue";
  return a.state;
}

export interface Summary {
  /** Distinct employees with at least one assignment. An employee count. */
  employeesAssigned: number;
  /** The rest are assignment counts and always add up to `assigned`. */
  assigned: number;
  completed: number;
  inProgress: number;
  notStarted: number;
  overdue: number;
}

export function summarize(assignments: Assignment[], today: string): Summary {
  const s: Summary = {
    employeesAssigned: new Set(assignments.map((a) => a.employeeId)).size,
    assigned: assignments.length,
    completed: 0,
    inProgress: 0,
    notStarted: 0,
    overdue: 0,
  };
  for (const a of assignments) {
    const d = displayStatus(a, today);
    if (d === "completed") s.completed += 1;
    else if (d === "overdue") s.overdue += 1;
    else if (d === "in_progress") s.inProgress += 1;
    else s.notStarted += 1;
  }
  return s;
}

export interface AssignmentFilter {
  departmentId?: string | undefined;
  assessmentId?: string | undefined;
}

export function filterAssignments(state: HcState, f: AssignmentFilter): Assignment[] {
  const deptOf = new Map(state.employees.map((e) => [e.id, e.departmentId]));
  return state.assignments.filter(
    (a) =>
      (!f.assessmentId || a.assessmentId === f.assessmentId) &&
      (!f.departmentId || deptOf.get(a.employeeId) === f.departmentId),
  );
}

export function byDepartment(state: HcState, assignments: Assignment[]) {
  const deptOf = new Map(state.employees.map((e) => [e.id, e.departmentId]));
  return state.departments
    .map((d) => ({
      department: d,
      summary: summarize(
        assignments.filter((a) => deptOf.get(a.employeeId) === d.id),
        state.today,
      ),
    }))
    .filter((row) => row.summary.assigned > 0);
}

export type ExamOutcome =
  | { kind: "no_pass_fail" }
  | { kind: "not_completed" }
  | { kind: "pending_review" }
  | { kind: "score_only"; score: number }
  | { kind: "met" | "below"; score: number; threshold: number };

/**
 * Completion is not passing. Only a completed, scored exam with a configured
 * illustrative threshold has a pass/fail outcome; surveys never do.
 */
export function examOutcome(assessment: Assessment, a: Assignment): ExamOutcome {
  if (assessment.type !== "exam") return { kind: "no_pass_fail" };
  if (a.state !== "completed") return { kind: "not_completed" };
  if (a.scorePercent === null) return { kind: "pending_review" };
  const threshold = assessment.illustrativeThresholdPercent;
  if (threshold === null) return { kind: "score_only", score: a.scorePercent };
  return {
    kind: a.scorePercent >= threshold ? "met" : "below",
    score: a.scorePercent,
    threshold,
  };
}

/** Pass an assessment to count only that assessment's assignments for the employee. */
export function employeeProgress(state: HcState, employeeId: string, assessmentId?: string) {
  const mine = state.assignments.filter(
    (a) => a.employeeId === employeeId && (!assessmentId || a.assessmentId === assessmentId),
  );
  const open = mine
    .filter((a) => a.state !== "completed")
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return {
    assigned: mine.length,
    completed: mine.length - open.length,
    overdue: open.filter((a) => displayStatus(a, state.today) === "overdue").length,
    nextDue: open[0] ?? null,
  };
}

export interface Eligibility {
  employee: Employee;
  eligible: boolean;
  reason: string | null;
}

/** Audience matching uses recorded HR fields only; nothing is inferred from a job title. */
export function eligibility(state: HcState, assessmentId: string): Eligibility[] {
  const assessment = state.assessments.find((a) => a.id === assessmentId);
  if (!assessment) return [];
  const aud = assessment.audience;
  const assigned = new Set(
    state.assignments.filter((a) => a.assessmentId === assessmentId).map((a) => a.employeeId),
  );
  return state.employees.map((employee) => {
    let reason: string | null = null;
    if (employee.employmentStatus === "former") reason = "No longer employed";
    else if (!aud.departmentIds.includes(employee.departmentId)) reason = "Outside audience";
    else if (aud.specialization && employee.specialization !== aud.specialization)
      reason = employee.specialization
        ? `Recorded specialization is ${employee.specialization}`
        : "Specialization not recorded";
    else if (aud.stack && employee.stack !== aud.stack)
      reason = employee.stack ? "Stack does not match" : "Stack not recorded";
    else if (aud.level && employee.level !== aud.level)
      reason = employee.level ? "Level does not match" : "Level not recorded";
    else if (assigned.has(employee.id)) reason = "Already assigned";
    return { employee, eligible: reason === null, reason };
  });
}

export interface DepartmentRoster {
  /** Current eligible employees of the one chosen department: exactly who would receive it. */
  recipients: Employee[];
  /** Everyone else in that department, each with the reason they are left out. */
  excluded: { employee: Employee; reason: string }[];
}

/** Department assignment never reaches outside the chosen department. */
export function departmentRoster(
  state: HcState,
  assessmentId: string,
  departmentId: string,
): DepartmentRoster {
  const rows = eligibility(state, assessmentId).filter(
    (r) => r.employee.departmentId === departmentId,
  );
  return {
    recipients: rows.filter((r) => r.eligible).map((r) => r.employee),
    excluded: rows
      .filter((r) => !r.eligible)
      .map((r) => ({ employee: r.employee, reason: r.reason ?? "Not eligible" })),
  };
}

/** The date of the most recent thing that happened to an assignment. */
export function activityDate(a: Assignment): string {
  return a.completedOn ?? a.startOn;
}

/** Pass a department to count only that department's assignments, as the overview does. */
export function assessmentStats(state: HcState, assessmentId: string, departmentId?: string) {
  return summarize(filterAssignments(state, { assessmentId, departmentId }), state.today);
}
