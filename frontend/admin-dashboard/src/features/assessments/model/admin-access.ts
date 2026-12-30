// Pure capability gating for the admin assessment screens. The server enforces
// every rule; these helpers only decide what the web shows.

import type { AssessmentAccess, AssessmentCapability, ExamRequest } from "./contracts";
import type { RequestStage } from "./admin-types";
import { candidatesSectionVisible } from "./candidate-view.ts";

export const has = (access: AssessmentAccess | undefined, capability: AssessmentCapability) =>
  Boolean(access?.enabled && access.capabilities.includes(capability));

export const hasAny = (
  access: AssessmentAccess | undefined,
  ...capabilities: AssessmentCapability[]
) => capabilities.some((capability) => has(access, capability));

export type AdminSectionKey =
  | "overview"
  | "requests"
  | "sessions"
  | "bank"
  | "assignments"
  | "import"
  | "marking"
  | "schedule"
  | "results"
  | "insights"
  | "team_analysis"
  | "plans"
  | "candidates"
  | "employees"
  | "settings"
  | "logs";

export type AdminSection = {
  key: AdminSectionKey;
  path: string;
  label: string;
  /** Visible when the admin holds at least one of these (empty = any HR or leader). */
  anyOf: AssessmentCapability[];
  /** Also visible to every team leader (the server scopes what he sees). */
  leaders?: boolean;
  /** Spec 014: shown only while the candidates switch is on (HR only). */
  candidates?: boolean;
  /** HR and General Admin only; never a team leader (owner decision 2026-12-13). */
  hrOnly?: boolean;
};

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { key: "overview", path: "/assessments", label: "Overview", anyOf: [] },
  {
    key: "requests",
    path: "/assessments/requests",
    label: "Requests",
    anyOf: ["assessments.requests.leader_decide", "assessments.requests.hr_decide"],
  },
  {
    // Spec 015: exam devices are gone; HR reveals one code per employee here
    // and can close an open exam session.
    key: "sessions",
    path: "/assessments/sessions",
    label: "Codes & sessions",
    anyOf: ["assessments.codes.reveal"],
  },
  {
    key: "bank",
    path: "/assessments/bank",
    label: "Test bank",
    anyOf: ["assessments.bank.create", "assessments.bank.copy", "assessments.bank.edit_any"],
  },
  {
    // Owner request 13 Dec 2026, part C: HR sees every rule; a team leader the
    // rules of the tests he wrote, in his teams (the server scopes both).
    key: "assignments",
    path: "/assessments/assignments",
    label: "Assignments",
    anyOf: [],
  },
  {
    key: "import",
    path: "/assessments/import",
    label: "Import",
    anyOf: ["assessments.bank.create"],
  },
  {
    key: "marking",
    path: "/assessments/marking",
    label: "Marking",
    anyOf: ["assessments.marking"],
    // A leader named as a test's marker marks it; the queue lists only those.
    leaders: true,
  },
  {
    key: "results",
    path: "/assessments/results",
    label: "Results",
    anyOf: ["assessments.results.team", "assessments.results.all"],
  },
  {
    key: "plans",
    path: "/assessments/plans",
    label: "Development plans",
    anyOf: [
      "assessments.criteria.team",
      "assessments.criteria.all",
      "assessments.plans.team",
      "assessments.plans.all",
    ],
  },
  {
    // Spec 020 part 4: every employee in scope with exam counts. Same readers
    // as Results (HR company-wide, a leader his team members; the server scopes).
    key: "employees",
    path: "/assessments/employees",
    label: "Employees",
    anyOf: ["assessments.results.team", "assessments.results.all"],
  },
  {
    key: "candidates",
    path: "/assessments/candidates",
    label: "Candidates",
    anyOf: [],
    candidates: true,
  },
  {
    key: "schedule",
    path: "/assessments/schedule",
    label: "Schedule",
    anyOf: ["assessments.schedule.manage"],
    // Spec 024: a leader makes schedules with their own tests, for their teams.
    leaders: true,
  },
  {
    key: "insights",
    path: "/assessments/insights",
    label: "Survey insights",
    anyOf: ["assessments.survey.insights"],
  },
  {
    // Spec 024 phase 5: the mix of a team. Never a team leader.
    key: "team_analysis",
    path: "/assessments/team-analysis",
    label: "Team analysis",
    anyOf: [],
    hrOnly: true,
  },
  {
    key: "settings",
    path: "/assessments/settings",
    label: "Access & tests by team",
    anyOf: [],
    hrOnly: true,
  },
  {
    // Spec 021 part 3: activity, errors and problem reports (HR and general
    // admin only; the server answers 403 to everyone else, leaders too).
    key: "logs",
    path: "/assessments/logs",
    label: "Logs",
    anyOf: [],
    hrOnly: true,
  },
];

export function sectionVisible(access: AssessmentAccess | undefined, section: AdminSection) {
  if (!access?.enabled || !(access.is_hr || access.is_leader)) return false;
  if (section.hrOnly && !access.is_hr) return false;
  if (section.candidates) return candidatesSectionVisible(access);
  if (section.leaders && access.is_leader) return true;
  return section.anyOf.length === 0 || hasAny(access, ...section.anyOf);
}

export const visibleSections = (access: AssessmentAccess | undefined) =>
  ADMIN_SECTIONS.filter((section) => sectionVisible(access, section));

/** Leaders see the marking queue too: it holds only tests naming them as marker. */
export const canSeeMarking = (access: AssessmentAccess | undefined) =>
  has(access, "assessments.marking") || Boolean(access?.enabled && access.is_leader);

/** The section a URL belongs to (longest matching path), or undefined. */
export function sectionForPath(pathname: string): AdminSection | undefined {
  const path = pathname.replace(/\/+$/, "") || "/";
  return [...ADMIN_SECTIONS]
    .sort((a, b) => b.path.length - a.path.length)
    .find((section) => path === section.path || path.startsWith(`${section.path}/`));
}

export const sectionFor = (key: AdminSectionKey) =>
  ADMIN_SECTIONS.find((section) => section.key === key)!;

// ---- requests ---------------------------------------------------------------

export type StageOption = { stage: RequestStage; label: string };

/** Stage tabs per role; the first is the one that needs this admin's decision. */
export function requestStages(access: AssessmentAccess | undefined): StageOption[] {
  if (has(access, "assessments.requests.hr_decide")) {
    return [
      { stage: "hr", label: "Waiting for HR" },
      { stage: "leader", label: "Waiting for team leader" },
      { stage: "approved", label: "Approved" },
      { stage: "closed", label: "Closed" },
    ];
  }
  // The server gives a team leader the "leader" stage only (other stages are HR's).
  if (has(access, "assessments.requests.leader_decide")) {
    return [{ stage: "leader", label: "Waiting for you" }];
  }
  return [];
}

export type DecisionRole = "leader" | "hr";

/** Which decision (if any) this admin may make on the request right now. */
export function decisionFor(
  access: AssessmentAccess | undefined,
  request: Pick<ExamRequest, "status" | "team">,
): DecisionRole | null {
  if (request.status === "pending_hr" && has(access, "assessments.requests.hr_decide")) return "hr";
  if (
    request.status === "pending_leader" &&
    has(access, "assessments.requests.leader_decide") &&
    request.team !== null &&
    (access?.leader_team_ids ?? []).includes(request.team.id)
  )
    return "leader";
  return null;
}

/** A leader who is also HR sees company-wide data; a pure leader sees his teams. */
export const scopeLabel = (access: AssessmentAccess | undefined) =>
  access?.is_hr
    ? "Company-wide"
    : `Your ${access?.leader_team_ids.length === 1 ? "team" : "teams"}`;

/** The employee profile's Assessments tab: HR always; a leader only for his own team members. */
export function profileTabVisible(
  access: AssessmentAccess | undefined,
  employeeTeamIds: readonly string[],
): boolean {
  if (!access?.enabled) return false;
  if (has(access, "assessments.results.all")) return true;
  return (
    has(access, "assessments.results.team") &&
    employeeTeamIds.some((teamId) => access.leader_team_ids.includes(teamId))
  );
}
