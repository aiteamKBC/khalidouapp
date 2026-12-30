// "Who is this for?" assignment rules (owner request 13 Dec 2026, part C).
// Shapes mirror specs/014-candidate-assessments/assignments-contract.md and
// backend/app/domain/assessments/audience.py; the server is the truth and
// re-checks every rule. Pure types and helpers only (no I/O, no React).

import type { AssessmentAccess, AssessmentKind, BankRow, Iso, Track, Uuid } from "./contracts";
import type { TestDetail } from "./admin-types";
import type { Family, FamilyGroup, FamilySettings } from "./questionnaire-settings";
import type { Refused, Skipped, ToPublish } from "./schedules";

// ---- enums -------------------------------------------------------------------

export type Delivery = "on_request" | "assigned";
export type Repeat = "once" | "every_months" | "on_join_company" | "on_team_change" | "after_pass";
export type ApprovalMode = "none" | "leader" | "hr" | "leader_then_hr";
export type ResultRelease = "automatic" | "hr_review";
export type RuleStatus = "active" | "paused" | "ended";
export type RuleSource = "manual" | "team_mapping" | "direct" | "rollout" | "candidate";
export type RuleAction = "pause" | "resume" | "end";

// ---- audience definition ------------------------------------------------------

export type ValueConditionType = "job_title" | "seniority" | "stack";

export type Condition =
  | { type: "everyone" }
  | { type: "teams"; team_ids: Uuid[] }
  | { type: "people"; employee_ids: Uuid[] }
  | { type: ValueConditionType; values: string[] }
  | { type: "team_role"; role: "members" | "leaders"; team_ids?: Uuid[] }
  | { type: "joined_within_days"; days: number }
  | { type: "employed_over_months"; months: number }
  | {
      type: "candidates";
      scope: "all" | "teams" | "positions";
      team_ids?: Uuid[];
      positions?: string[];
    };

export type ConditionType = Condition["type"];
export type Clause = { conditions: Condition[] };
export type AudienceDefinition = { include: Clause[]; exclude: Clause[] };

/** Limits from audience.py (the server refuses anything beyond them). */
export const AUDIENCE_LIMITS = {
  clauses: 10,
  conditions: 8,
  ids: 1000,
  values: 50,
  days: 3650,
  months: 600,
} as const;

/** Above this many people (or Everyone) a save needs the count confirmed. */
export const CONFIRM_ABOVE = 50;

// ---- server shapes ------------------------------------------------------------

export type RuleInstrument = {
  id: Uuid;
  code: string;
  title: string;
  track: Track;
  kind: AssessmentKind;
  approval_mode: ApprovalMode;
};

export type Rule = {
  id: Uuid;
  revision: number;
  status: RuleStatus;
  source: RuleSource;
  instrument: RuleInstrument;
  audience: AudienceDefinition;
  saved_audience: { id: Uuid; name: string } | null;
  audience_phrase: string;
  delivery: Delivery;
  available_from: Iso | null;
  available_until: Iso | null;
  due_at: Iso | null;
  due_days: number | null;
  remind_days_before: number | null;
  remind_overdue: boolean;
  repeat: Repeat;
  repeat_months: number | null;
  after_pass_instrument: { id: Uuid; code: string; title: string } | null;
  include_future: boolean;
  reached_count: number;
  completed_count: number;
  overdue_count: number;
  last_evaluated_at: Iso | null;
  created_by: string;
  created_at: Iso;
  updated_at: Iso;
  can_edit: boolean;
  /** Spec 024: the named schedule that owns this rule; it is changed there. */
  schedule?: { id: Uuid; name: string } | null;
};

/** The staff survey: always everyone, not a rule, shown read-only first. */
export type FixedRow = {
  kind: "staff_survey";
  title: string;
  audience_phrase: string;
  delivery: "assigned";
  timing: string;
  reached_count: number;
  completed_count: number;
};

/** GET /assessments/rules */
export type RulesPage = {
  items: Rule[];
  total: number;
  page: number;
  page_size: number;
  fixed: FixedRow[];
};

export type RuleFilters = {
  status: "" | RuleStatus;
  /** Sent as `delivery`; the list also filters the page it gets back. */
  delivery: "" | Delivery;
  instrument_id: string;
  source: "" | RuleSource;
  search: string;
  page: number;
  page_size?: number;
};

/** The timing part shared by create and update (RuleTiming on the server). */
export type RuleTimingBody = {
  audience?: AudienceDefinition;
  saved_audience_id?: Uuid;
  delivery: Delivery;
  available_from: Iso | null;
  available_until: Iso | null;
  due_at: Iso | null;
  due_days: number | null;
  remind_days_before: number | null;
  remind_overdue: boolean;
  repeat: Repeat;
  repeat_months: number | null;
  after_pass_instrument_id: Uuid | null;
  include_future: boolean;
  confirm_count?: number;
};

export type RuleCreateBody = RuleTimingBody & { instrument_id: Uuid; request_key: string };
export type RuleUpdateBody = RuleTimingBody & { expected_revision: number };
export type RuleStatusBody = { action: RuleAction; expected_revision: number };

export type AudiencePreviewBody = {
  audience?: AudienceDefinition;
  saved_audience_id?: Uuid;
  instrument_id?: Uuid;
  page: number;
  page_size: number;
  search?: string;
};

export type PreviewPerson = {
  employee_id: Uuid;
  name: string;
  kind: "employee" | "candidate" | string;
  email: string | null;
};

export type AudiencePreviewResult = {
  count: number;
  phrase: string;
  people: { total: number; page: number; page_size: number; items: PreviewPerson[] };
};

export type SavedAudience = {
  id: Uuid;
  name: string;
  phrase: string;
  definition: AudienceDefinition;
  revision: number;
};

export type SavedAudienceBody = { name: string; definition: AudienceDefinition };

export type AudienceOptions = {
  teams: { id: Uuid; name: string }[];
  job_titles: string[];
  seniorities: string[];
  stacks: string[];
  /** HR only (a leader never sees candidates). */
  positions?: string[];
};

export type TeamTest = { rule: Rule; reason: string; members_reached: number };
export type PersonRule = { rule: Rule; state: string };

/** The six per-test limits (test detail `limits`). */
export type TestLimits = {
  approval_mode: ApprovalMode;
  level_order: boolean;
  max_attempts: number | null;
  retake_wait_days: number | null;
  prerequisite_instrument_id: Uuid | null;
  result_release: ResultRelease;
};

export type TestLimitsBody = Partial<{
  approval_mode: ApprovalMode;
  level_order: boolean;
  max_attempts: number;
  retake_wait_days: number;
  prerequisite_instrument_id: Uuid;
  result_release: ResultRelease;
}> & {
  expected_revision: number;
  clear: ("max_attempts" | "retake_wait_days" | "prerequisite_instrument_id")[];
};

/** Test detail with the part C additions (absent on an older server). */
export type TestDetailWithRules = TestDetail & { limits?: TestLimits; rules?: Rule[] };
/** Test detail with spec 024's family settings (absent on an older server). */
export type TestDetailWithFamily = TestDetail & Partial<FamilySettings>;
/** Bank list row with the part C phrase (absent on an older server). */
export type BankRowWithAudience = BankRow & {
  audience_phrase?: string;
  family?: Family | null;
  family_group?: FamilyGroup | null;
};

// ---- labels -------------------------------------------------------------------

export const DELIVERY_TEXT: Record<Delivery, string> = {
  on_request: "On request",
  assigned: "Assigned",
};

export const DELIVERY_HINT: Record<Delivery, string> = {
  on_request: "It appears in their list and they start or request it when ready.",
  assigned: "It is given to them directly and waits in their to-do.",
};

export const RULE_STATUS_TEXT: Record<RuleStatus, string> = {
  active: "Active",
  paused: "Paused",
  ended: "Ended",
};

/** Tones understood by the shared status badge. */
export const RULE_STATUS_TONE: Record<RuleStatus, string> = {
  active: "active",
  paused: "pending",
  ended: "archived",
};

export const SOURCE_TEXT: Record<RuleSource, string> = {
  manual: "Set up here",
  team_mapping: "From the old team mapping",
  direct: "Direct assignment",
  rollout: "Roll-out",
  candidate: "Candidate exams",
};

export const REPEAT_TEXT: Record<Repeat, string> = {
  once: "Once",
  every_months: "Every few months",
  on_join_company: "When someone joins the company",
  on_team_change: "When someone joins or moves into one of these teams",
  after_pass: "After they pass another test",
};

export const APPROVAL_TEXT: Record<ApprovalMode, string> = {
  none: "No approval",
  leader: "Team leader approves",
  hr: "HR approves",
  leader_then_hr: "Team leader, then HR",
};

export const RESULT_RELEASE_TEXT: Record<ResultRelease, string> = {
  automatic: "Show the result straight away",
  hr_review: "HR reviews the result first",
};

export type ConditionChoice = {
  type: ConditionType;
  label: string;
  /** Shown in the simple "Who" choice; the rest live under More options. */
  simple: boolean;
  hrOnly: boolean;
};

export const CONDITION_CHOICES: readonly ConditionChoice[] = [
  { type: "teams", label: "Teams", simple: true, hrOnly: false },
  { type: "people", label: "Named people", simple: true, hrOnly: false },
  { type: "everyone", label: "Everyone", simple: true, hrOnly: true },
  { type: "job_title", label: "Job title", simple: false, hrOnly: false },
  { type: "seniority", label: "Seniority", simple: false, hrOnly: false },
  { type: "stack", label: "Stack", simple: false, hrOnly: false },
  { type: "team_role", label: "Team members or leaders", simple: false, hrOnly: false },
  { type: "joined_within_days", label: "Joined recently", simple: false, hrOnly: false },
  { type: "employed_over_months", label: "Employed for a while", simple: false, hrOnly: false },
  { type: "candidates", label: "Candidates", simple: false, hrOnly: true },
];

/** What a viewer may pick. Leaders never see Everyone or candidates. */
export const conditionChoices = (isHr: boolean, simpleOnly = false) =>
  CONDITION_CHOICES.filter((choice) => (isHr || !choice.hrOnly) && (!simpleOnly || choice.simple));

// ---- access -------------------------------------------------------------------

/** HR, General Admin, or a leader of at least one team. The server checks again. */
export const canAssignTests = (access: AssessmentAccess | undefined) =>
  Boolean(
    access?.enabled && (access.is_hr || (access.is_leader && access.leader_team_ids.length > 0)),
  );

/** Whether a viewer may add rules to this test (leaders: only tests they wrote). */
export const canAddRules = (
  access: AssessmentAccess | undefined,
  test: { can_edit: boolean; kind: AssessmentKind },
) =>
  canAssignTests(access) &&
  test.kind !== "staff_survey" &&
  (Boolean(access?.is_hr) || test.can_edit);

// ---- building audiences ---------------------------------------------------------

export const emptyCondition = (type: ConditionType): Condition => {
  switch (type) {
    case "everyone":
      return { type };
    case "teams":
      return { type, team_ids: [] };
    case "people":
      return { type, employee_ids: [] };
    case "job_title":
    case "seniority":
    case "stack":
      return { type, values: [] };
    case "team_role":
      return { type, role: "members", team_ids: [] };
    case "joined_within_days":
      return { type, days: 30 };
    case "employed_over_months":
      return { type, months: 6 };
    case "candidates":
      return { type, scope: "all" };
  }
};

export const teamsAudience = (teamIds: string[]): AudienceDefinition => ({
  include: [{ conditions: [{ type: "teams", team_ids: [...teamIds] }] }],
  exclude: [],
});

export const peopleAudience = (employeeIds: string[]): AudienceDefinition => ({
  include: [{ conditions: [{ type: "people", employee_ids: [...new Set(employeeIds)] }] }],
  exclude: [],
});

export const everyoneAudience = (): AudienceDefinition => ({
  include: [{ conditions: [{ type: "everyone" }] }],
  exclude: [],
});

/** One include part with one condition: the simple screen can show it. */
export const isSimpleAudience = (audience: AudienceDefinition) =>
  audience.include.length === 1 &&
  audience.exclude.length === 0 &&
  audience.include[0].conditions.length === 1 &&
  CONDITION_CHOICES.some(
    (choice) => choice.simple && choice.type === audience.include[0].conditions[0].type,
  );

export const isEveryone = (audience: AudienceDefinition | undefined) =>
  Boolean(audience?.include.some((clause) => clause.conditions.some((c) => c.type === "everyone")));

export const reachesCandidates = (audience: AudienceDefinition | undefined) =>
  Boolean(
    audience &&
    [...audience.include, ...audience.exclude].some((clause) =>
      clause.conditions.some((c) => c.type === "candidates"),
    ),
  );

/** Every team id the audience names (include and exclude). */
export function audienceTeamIds(audience: AudienceDefinition): string[] {
  const found = new Set<string>();
  for (const clause of [...audience.include, ...audience.exclude])
    for (const condition of clause.conditions)
      if ("team_ids" in condition && condition.team_ids)
        condition.team_ids.forEach((id) => found.add(id));
  return [...found];
}

/** Team ids named in the include part by a plain `teams` condition (for the by-team view). */
export function includedTeamIds(audience: AudienceDefinition): string[] {
  const found = new Set<string>();
  for (const clause of audience.include)
    for (const condition of clause.conditions)
      if (
        condition.type === "teams" ||
        (condition.type === "team_role" && condition.role === "members")
      )
        (condition.team_ids ?? []).forEach((id) => found.add(id));
  return [...found];
}

// ---- checking audiences (mirrors audience.parse; the server is the judge) ---------

export function conditionProblem(condition: Condition): string | null {
  switch (condition.type) {
    case "everyone":
      return null;
    case "teams":
      return condition.team_ids.length === 0
        ? "Choose at least one team."
        : condition.team_ids.length > AUDIENCE_LIMITS.ids
          ? `Choose at most ${AUDIENCE_LIMITS.ids} teams.`
          : null;
    case "people":
      return condition.employee_ids.length === 0
        ? "Choose at least one person."
        : condition.employee_ids.length > AUDIENCE_LIMITS.ids
          ? `Choose at most ${AUDIENCE_LIMITS.ids} people.`
          : null;
    case "job_title":
    case "seniority":
    case "stack": {
      const label = { job_title: "job title", seniority: "seniority", stack: "stack" }[
        condition.type
      ];
      if (condition.values.filter((value) => value.trim()).length === 0)
        return `Choose at least one ${label}.`;
      if (condition.values.length > AUDIENCE_LIMITS.values)
        return `Choose at most ${AUDIENCE_LIMITS.values} values.`;
      return null;
    }
    case "team_role":
      return null;
    case "joined_within_days":
      return wholeIn(condition.days, 1, AUDIENCE_LIMITS.days)
        ? null
        : `Days must be a whole number from 1 to ${AUDIENCE_LIMITS.days}.`;
    case "employed_over_months":
      return wholeIn(condition.months, 1, AUDIENCE_LIMITS.months)
        ? null
        : `Months must be a whole number from 1 to ${AUDIENCE_LIMITS.months}.`;
    case "candidates":
      if (condition.scope === "teams" && !(condition.team_ids ?? []).length)
        return "Choose at least one team the candidates applied to.";
      if (condition.scope === "positions" && !(condition.positions ?? []).length)
        return "Choose at least one position.";
      return null;
  }
}

const wholeIn = (value: number, low: number, high: number) =>
  Number.isInteger(value) && value >= low && value <= high;

export function clauseProblem(clause: Clause): string | null {
  if (clause.conditions.length === 0) return "Each part needs at least one condition.";
  if (clause.conditions.length > AUDIENCE_LIMITS.conditions)
    return `A part takes at most ${AUDIENCE_LIMITS.conditions} conditions.`;
  const kinds = new Set(clause.conditions.map((condition) => condition.type));
  const staff = [...kinds].some((kind) => kind !== "candidates" && kind !== "people");
  if (kinds.has("candidates") && staff)
    return "Candidates can't be combined with employee conditions in one part.";
  if (kinds.has("everyone") && clause.conditions.length > 1)
    return "Everyone can't be combined with other conditions in one part.";
  for (const condition of clause.conditions) {
    const problem = conditionProblem(condition);
    if (problem) return problem;
  }
  return null;
}

/** The first thing to fix in an audience, or null when it can be previewed. */
export function audienceProblem(audience: AudienceDefinition): string | null {
  if (audience.include.length === 0) return "Choose who this is for.";
  if (audience.include.length + audience.exclude.length > AUDIENCE_LIMITS.clauses)
    return `An audience takes at most ${AUDIENCE_LIMITS.clauses} parts.`;
  for (const clause of [...audience.include, ...audience.exclude]) {
    const problem = clauseProblem(clause);
    if (problem) return problem;
  }
  return null;
}

/** Mirrors audience.check_leader_scope: what the server would refuse a leader. */
export function leaderScopeProblem(
  audience: AudienceDefinition,
  ledTeamIds: string[],
): string | null {
  if (ledTeamIds.length === 0) return "You do not lead a team, so you cannot assign tests.";
  if (isEveryone(audience)) return "Only HR can assign a test to everyone.";
  if (reachesCandidates(audience)) return "Only HR can assign a test to candidates.";
  if (audienceTeamIds(audience).some((id) => !ledTeamIds.includes(id)))
    return "Choose only teams you lead.";
  for (const clause of audience.include) {
    const scoped = clause.conditions.some(
      (condition) =>
        ((condition.type === "teams" || condition.type === "team_role") &&
          (condition.team_ids ?? []).length > 0) ||
        condition.type === "people",
    );
    if (!scoped) return "Start each part with one of your teams or with named people.";
  }
  return null;
}

/** Whether a save must first show the count (more than 50 people, or Everyone). */
export const needsConfirmation = (
  count: number | null | undefined,
  audience?: AudienceDefinition,
) => isEveryone(audience) || (typeof count === "number" && count > CONFIRM_ABOVE);

/** The count from a 409 ASSESSMENT_RULE_CONFIRM, else the one the screen showed. */
export function confirmCount(details: Record<string, unknown> | undefined, shown: number | null) {
  const count = details?.count;
  return typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : shown;
}

// ---- pasted emails ---------------------------------------------------------------

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/**
 * Splits pasted text (commas, semicolons, spaces, new lines, "Name <a@b.c>")
 * into unique lower-case emails and the pieces that are not emails.
 */
export function parseEmails(text: string): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const piece = raw
      .replace(/^<|>$/g, "")
      .replace(/^mailto:/i, "")
      .trim();
    if (!piece) continue;
    if (EMAIL.test(piece)) {
      const email = piece.toLowerCase();
      if (!emails.includes(email)) emails.push(email);
    } else if (piece.includes("@") || !/^[\p{L}'-]+$/u.test(piece)) {
      invalid.push(piece);
    }
  }
  return { emails, invalid };
}

/** Matches pasted emails to people; returns the ids found and the emails nobody has. */
export function matchEmails(
  emails: string[],
  people: { id: string; email?: string | null }[],
): { ids: string[]; missing: string[] } {
  const byEmail = new Map(
    people
      .filter((person) => person.email)
      .map((person) => [person.email!.toLowerCase(), person.id]),
  );
  const ids: string[] = [];
  const missing: string[] = [];
  for (const email of emails) {
    const id = byEmail.get(email.toLowerCase());
    if (id) {
      if (!ids.includes(id)) ids.push(id);
    } else missing.push(email);
  }
  return { ids, missing };
}

// ---- the rule form ------------------------------------------------------------------

export type DueMode = "none" | "date" | "days";

/** Form state of the rule editor. Dates are yyyy-mm-dd (the person's local day). */
export type RuleDraft = {
  useSaved: boolean;
  savedAudienceId: string;
  audience: AudienceDefinition;
  delivery: Delivery;
  availableFrom: string;
  availableUntil: string;
  dueMode: DueMode;
  dueOn: string;
  dueDays: string;
  remindDaysBefore: string;
  remindOverdue: boolean;
  repeat: Repeat;
  repeatMonths: string;
  afterPassInstrumentId: string;
  includeFuture: boolean;
};

/** Default delivery: exams are offered on request, open-track papers are given. */
export const defaultDelivery = (track: Track): Delivery =>
  track === "exam" ? "on_request" : "assigned";

export function newRuleDraft(track: Track, audience?: AudienceDefinition): RuleDraft {
  return {
    useSaved: false,
    savedAudienceId: "",
    audience: audience ?? teamsAudience([]),
    delivery: defaultDelivery(track),
    availableFrom: "",
    availableUntil: "",
    dueMode: "none",
    dueOn: "",
    dueDays: "",
    remindDaysBefore: "",
    remindOverdue: false,
    repeat: "once",
    repeatMonths: "",
    afterPassInstrumentId: "",
    includeFuture: false,
  };
}

/** yyyy-mm-dd of an ISO time in the viewer's local day. */
export function localDay(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** ISO time of a local day: its start, or its last minute for "until" and due dates. */
export function dayToIso(day: string, endOfDay = false): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const date = endOfDay
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 0)
    : new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function draftFromRule(rule: Rule): RuleDraft {
  return {
    useSaved: rule.saved_audience !== null,
    savedAudienceId: rule.saved_audience?.id ?? "",
    audience: rule.audience?.include?.length ? rule.audience : teamsAudience([]),
    delivery: rule.delivery,
    availableFrom: localDay(rule.available_from),
    availableUntil: localDay(rule.available_until),
    dueMode: rule.due_at ? "date" : rule.due_days ? "days" : "none",
    dueOn: localDay(rule.due_at),
    dueDays: rule.due_days ? String(rule.due_days) : "",
    remindDaysBefore: rule.remind_days_before ? String(rule.remind_days_before) : "",
    remindOverdue: rule.remind_overdue,
    repeat: rule.repeat,
    repeatMonths: rule.repeat_months ? String(rule.repeat_months) : "",
    afterPassInstrumentId: rule.after_pass_instrument?.id ?? "",
    includeFuture: rule.include_future,
  };
}

const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);

/** Problems that stop a save, in screen order. Empty when the rule can be saved. */
export function draftProblems(
  draft: RuleDraft,
  context: { isHr: boolean; ledTeamIds: string[]; instrumentId?: string; savedPhrase?: boolean },
): string[] {
  const problems: string[] = [];
  if (draft.useSaved) {
    if (!draft.savedAudienceId) problems.push("Choose a saved audience.");
  } else {
    const problem = audienceProblem(draft.audience);
    if (problem) problems.push(problem);
    else if (!context.isHr) {
      const scope = leaderScopeProblem(draft.audience, context.ledTeamIds);
      if (scope) problems.push(scope);
    }
  }
  if (draft.availableFrom && draft.availableUntil && draft.availableUntil < draft.availableFrom)
    problems.push("The end date must be after the start date.");
  if (draft.delivery === "assigned") {
    if (draft.dueMode === "date" && !dayToIso(draft.dueOn, true))
      problems.push("Choose the due date.");
    if (draft.dueMode === "days" && !wholeIn(whole(draft.dueDays), 1, 365))
      problems.push("Give the days until it is due, from 1 to 365.");
    if (draft.remindDaysBefore && !wholeIn(whole(draft.remindDaysBefore), 1, 60))
      problems.push("Remind from 1 to 60 days before the due date.");
    if (draft.remindDaysBefore && draft.dueMode === "none")
      problems.push("Set a due date to send reminders before it.");
  }
  if (draft.repeat === "every_months" && !wholeIn(whole(draft.repeatMonths), 1, 36))
    problems.push("Repeat every 1 to 36 months.");
  if (draft.repeat === "after_pass") {
    if (!draft.afterPassInstrumentId) problems.push("Choose the test that must be passed first.");
    else if (draft.afterPassInstrumentId === context.instrumentId)
      problems.push("Choose a different test to pass first.");
  }
  return problems;
}

/** The request body for a valid draft (call draftProblems first). */
export function draftToBody(draft: RuleDraft): RuleTimingBody {
  const assigned = draft.delivery === "assigned";
  const remind =
    assigned && draft.dueMode !== "none" && draft.remindDaysBefore
      ? whole(draft.remindDaysBefore)
      : null;
  return {
    ...(draft.useSaved
      ? { saved_audience_id: draft.savedAudienceId }
      : { audience: cleanAudience(draft.audience) }),
    delivery: draft.delivery,
    available_from: draft.availableFrom ? dayToIso(draft.availableFrom) : null,
    available_until: draft.availableUntil ? dayToIso(draft.availableUntil, true) : null,
    due_at: assigned && draft.dueMode === "date" ? dayToIso(draft.dueOn, true) : null,
    due_days: assigned && draft.dueMode === "days" ? whole(draft.dueDays) : null,
    remind_days_before: remind,
    remind_overdue: assigned && draft.remindOverdue,
    repeat: draft.repeat,
    repeat_months: draft.repeat === "every_months" ? whole(draft.repeatMonths) : null,
    after_pass_instrument_id: draft.repeat === "after_pass" ? draft.afterPassInstrumentId : null,
    // Joining the company only ever reaches people who match later.
    include_future: draft.repeat === "on_join_company" ? true : draft.includeFuture,
  };
}

/** Trims values and drops empty optional lists the server would refuse. */
export function cleanAudience(audience: AudienceDefinition): AudienceDefinition {
  const clean = (condition: Condition): Condition => {
    switch (condition.type) {
      case "job_title":
      case "seniority":
      case "stack":
        return {
          type: condition.type,
          values: [...new Set(condition.values.map((v) => v.trim()).filter(Boolean))],
        };
      case "team_role":
        return condition.team_ids?.length
          ? { type: "team_role", role: condition.role, team_ids: [...new Set(condition.team_ids)] }
          : { type: "team_role", role: condition.role };
      case "teams":
        return { type: "teams", team_ids: [...new Set(condition.team_ids)] };
      case "people":
        return { type: "people", employee_ids: [...new Set(condition.employee_ids)] };
      case "candidates":
        if (condition.scope === "teams")
          return {
            type: "candidates",
            scope: "teams",
            team_ids: [...new Set(condition.team_ids ?? [])],
          };
        if (condition.scope === "positions")
          return {
            type: "candidates",
            scope: "positions",
            positions: [...new Set(condition.positions ?? [])],
          };
        return { type: "candidates", scope: "all" };
      default:
        return condition;
    }
  };
  const part = (clause: Clause): Clause => ({ conditions: clause.conditions.map(clean) });
  return { include: audience.include.map(part), exclude: audience.exclude.map(part) };
}

// ---- describing rules -------------------------------------------------------------

type DayFormat = (iso: string) => string;

/** One plain phrase for the timing column, e.g. "Due 5 Jan; every 3 months". */
export function timingPhrase(
  rule: Pick<
    Rule,
    | "delivery"
    | "available_from"
    | "available_until"
    | "due_at"
    | "due_days"
    | "repeat"
    | "repeat_months"
    | "after_pass_instrument"
    | "include_future"
  >,
  day: DayFormat,
): string {
  const parts: string[] = [];
  if (rule.delivery === "assigned") {
    if (rule.due_at) parts.push(`Due ${day(rule.due_at)}`);
    else if (rule.due_days)
      parts.push(`Due ${rule.due_days} ${rule.due_days === 1 ? "day" : "days"} after it is given`);
    else parts.push("No due date");
  }
  if (rule.available_from && rule.available_until)
    parts.push(`${day(rule.available_from)} to ${day(rule.available_until)}`);
  else if (rule.available_from) parts.push(`From ${day(rule.available_from)}`);
  else if (rule.available_until) parts.push(`Until ${day(rule.available_until)}`);
  if (rule.repeat === "every_months" && rule.repeat_months)
    parts.push(rule.repeat_months === 1 ? "every month" : `every ${rule.repeat_months} months`);
  else if (rule.repeat === "on_join_company") parts.push("for new joiners");
  else if (rule.repeat === "on_team_change") parts.push("when someone joins one of these teams");
  else if (rule.repeat === "after_pass")
    parts.push(
      rule.after_pass_instrument
        ? `after passing ${rule.after_pass_instrument.code}`
        : "after passing another test",
    );
  if (rule.include_future && rule.repeat !== "on_join_company")
    parts.push("includes people who match later");
  if (parts.length === 0) return "Any time";
  const text = parts.join("; ");
  return text[0].toUpperCase() + text.slice(1);
}

/** Which status changes a rule offers. Ended rules are final; duplicate starts again. */
export function ruleActions(rule: Pick<Rule, "status" | "can_edit">): {
  edit: boolean;
  pause: boolean;
  resume: boolean;
  end: boolean;
  duplicate: boolean;
} {
  const can = rule.can_edit;
  return {
    edit: can && rule.status !== "ended",
    pause: can && rule.status === "active",
    resume: can && rule.status === "paused",
    end: can && rule.status !== "ended",
    duplicate: can,
  };
}

/** Readable person-rule state ("not_started" → "Not started"). */
export function stateText(state: string): string {
  const known: Record<string, string> = {
    available: "Available to them",
    assigned: "Given to them",
    in_progress: "In progress",
    completed: "Done",
    submitted: "Done",
    overdue: "Overdue",
    excluded: "Left out",
    waiting: "Waiting",
  };
  if (known[state]) return known[state];
  const text = state.replace(/_/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : "Unknown";
}

/** Counts that are real only once the server has evaluated the rule. */
export const countText = (count: number, evaluatedAt: Iso | null) =>
  evaluatedAt === null && count === 0 ? "Not counted yet" : String(count);

// ---- rules by team (Access & mapping overview) ------------------------------------

export type TeamRow = {
  team: { id: string; name: string };
  rules: Rule[];
};

/**
 * Groups rules by the teams their include part names. Everyone rules form
 * their own group; rules naming no team (people, job titles…) are "other".
 */
export function rulesByTeam(
  rules: Rule[],
  teams: { id: string; name: string }[],
): { teams: TeamRow[]; everyone: Rule[]; other: Rule[] } {
  const rows = new Map(teams.map((team) => [team.id, { team, rules: [] as Rule[] }]));
  const everyone: Rule[] = [];
  const other: Rule[] = [];
  for (const rule of rules) {
    if (isEveryone(rule.audience)) {
      everyone.push(rule);
      continue;
    }
    const ids = includedTeamIds(rule.audience).filter((id) => rows.has(id));
    if (ids.length === 0) other.push(rule);
    for (const id of ids) rows.get(id)!.rules.push(rule);
  }
  const byTitle = (a: Rule, b: Rule) => a.instrument.title.localeCompare(b.instrument.title);
  for (const row of rows.values()) row.rules.sort(byTitle);
  return {
    teams: [...rows.values()].sort((a, b) => a.team.name.localeCompare(b.team.name)),
    everyone: everyone.sort(byTitle),
    other: other.sort(byTitle),
  };
}

// ---- per-test limits -----------------------------------------------------------------

export type LimitsDraft = {
  approval_mode: ApprovalMode;
  level_order: boolean;
  max_attempts: string;
  retake_wait_days: string;
  prerequisite_instrument_id: string;
  result_release: ResultRelease;
};

export const limitsDraft = (limits: TestLimits): LimitsDraft => ({
  approval_mode: limits.approval_mode,
  level_order: limits.level_order,
  max_attempts: limits.max_attempts === null ? "" : String(limits.max_attempts),
  retake_wait_days: limits.retake_wait_days === null ? "" : String(limits.retake_wait_days),
  prerequisite_instrument_id: limits.prerequisite_instrument_id ?? "",
  result_release: limits.result_release,
});

/** Approval choices a viewer may set: leaders can't drop HR on an exam-device test. */
export const approvalChoices = (isHr: boolean, track: Track): ApprovalMode[] =>
  isHr || track !== "exam" ? ["leader_then_hr", "hr", "leader", "none"] : ["leader_then_hr", "hr"];

export function limitsProblems(draft: LimitsDraft, instrumentId: string): string[] {
  const problems: string[] = [];
  if (draft.max_attempts && !wholeIn(whole(draft.max_attempts), 1, 20))
    problems.push("Attempts must be a whole number from 1 to 20.");
  if (draft.retake_wait_days && !wholeIn(whole(draft.retake_wait_days), 0, 365))
    problems.push("The wait must be from 0 to 365 days.");
  if (draft.prerequisite_instrument_id === instrumentId)
    problems.push("A test can't require passing itself.");
  return problems;
}

/** Only what changed; blanks that were set become explicit clears. */
export function limitsBody(
  before: TestLimits,
  draft: LimitsDraft,
  revision: number,
): TestLimitsBody {
  const body: TestLimitsBody = { expected_revision: revision, clear: [] };
  if (draft.approval_mode !== before.approval_mode) body.approval_mode = draft.approval_mode;
  if (draft.level_order !== before.level_order) body.level_order = draft.level_order;
  if (draft.result_release !== before.result_release) body.result_release = draft.result_release;
  const attempts = draft.max_attempts ? whole(draft.max_attempts) : null;
  if (attempts !== before.max_attempts) {
    if (attempts === null) body.clear.push("max_attempts");
    else body.max_attempts = attempts;
  }
  const wait = draft.retake_wait_days ? whole(draft.retake_wait_days) : null;
  if (wait !== before.retake_wait_days) {
    if (wait === null) body.clear.push("retake_wait_days");
    else body.retake_wait_days = wait;
  }
  const prerequisite = draft.prerequisite_instrument_id || null;
  if (prerequisite !== before.prerequisite_instrument_id) {
    if (prerequisite === null) body.clear.push("prerequisite_instrument_id");
    else body.prerequisite_instrument_id = prerequisite;
  }
  return body;
}

export const limitsChanged = (body: TestLimitsBody) =>
  Object.keys(body).length > 2 || body.clear.length > 0;

// ---- spec 015 section 6: several tests at once (POST /rules/bulk-assign) ---------------
// One assigned rule per test, for named people or one team. The server checks
// every limit again; these helpers only keep the screen honest.

/** From schemas/assessments.py (BULK_MAX_TESTS, BULK_MAX_PEOPLE). */
export const BULK_LIMITS = { tests: 20, people: 500 } as const;

export type BulkTarget =
  | { employeeIds: string[] }
  | { teamId: string }
  | { teamIds: string[] }
  /** Spec 024, HR only: every current employee, and people hired later. */
  | { everyone: true };

export type BulkAssignBody = {
  instrument_ids: string[];
  employee_ids?: string[];
  team_id?: string;
  team_ids?: string[];
  everyone?: boolean;
  /** Spec 024: ready drafts are published in the same step. */
  publish_ready?: boolean;
  due_at?: Iso | null;
  /** Spec 022: when an assigned exam can be opened (exams only). */
  available_from?: Iso | null;
  available_until?: Iso | null;
};

export type BulkAssignSaveBody = BulkAssignBody & {
  confirmed_reach: number;
  request_key: string;
  /** Spec 024: test id -> the title employees see (own-device tests only). */
  titles?: Record<string, string>;
};

export type BulkPreview = {
  reach: number;
  needs_confirmation?: boolean;
  /** The first 50 people, by name. */
  people: { employee_id: string; name: string; team: string | null }[];
  /** Tests left alone, with the reason; the rest still go out. */
  refused: Refused[];
  /** Already assigned to the same people for the same time. */
  skipped?: Skipped[];
  to_publish?: ToPublish[];
};

export type BulkResult = {
  rules: { rule_id: string; instrument_id: string; reach: number }[];
  refused?: Refused[];
  skipped?: Skipped[];
  published?: Uuid[];
};

/** The preview/save body; `dueOn` is a local day ("" = no due date). */
export function bulkBody(target: BulkTarget, testIds: string[], dueOn: string): BulkAssignBody {
  const body: BulkAssignBody = { instrument_ids: [...new Set(testIds)] };
  if ("everyone" in target) body.everyone = true;
  else if ("teamIds" in target) body.team_ids = [...new Set(target.teamIds)];
  else if ("teamId" in target) body.team_id = target.teamId;
  else body.employee_ids = [...new Set(target.employeeIds)];
  const due = dueOn ? dayToIso(dueOn, true) : null;
  if (due) body.due_at = due;
  return body;
}

export type BulkIssue =
  | "tests_none"
  | "tests_many"
  | "people_none"
  | "people_many"
  | "team_none"
  | "due_format"
  | "due_past";

/** Why the choice can't be checked yet; `today` is the local day ("YYYY-MM-DD"). */
export function bulkIssues(
  target: BulkTarget,
  testIds: string[],
  dueOn: string,
  today: string,
): BulkIssue[] {
  const issues: BulkIssue[] = [];
  const tests = new Set(testIds).size;
  if (tests === 0) issues.push("tests_none");
  if (tests > BULK_LIMITS.tests) issues.push("tests_many");
  if ("employeeIds" in target) {
    const people = new Set(target.employeeIds).size;
    if (people === 0) issues.push("people_none");
    if (people > BULK_LIMITS.people) issues.push("people_many");
  } else if ("teamIds" in target) {
    if (target.teamIds.length === 0) issues.push("team_none");
  } else if ("teamId" in target && !target.teamId) issues.push("team_none");
  if (dueOn && !dayToIso(dueOn, true)) issues.push("due_format");
  else if (dueOn && dueOn < today) issues.push("due_past");
  return issues;
}

/** The reach the server now counts after 409 ASSESSMENT_REACH_CHANGED, else null. */
export function changedReach(details: Record<string, unknown> | undefined): number | null {
  const value = details?.reach;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}
