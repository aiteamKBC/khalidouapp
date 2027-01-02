// Spec 024: HR settings of the questionnaires (contracts.md sections 1, 2, 4
// and 7): a test's family, care details, answer quality, AI features, the AI
// criteria and each person's team. Pure types and helpers only.

import type { Iso, Uuid } from "./contracts";

// ---- a test's family -------------------------------------------------------------

export type Family = "company" | "person";
export type FamilyGroup = "profile" | "checkin";
export type FamilyChoice = "none" | "company" | "profile" | "checkin";

/** What a high score means in the monthly report. */
export const DIRECTIONS = ["higher", "lower", "neutral"] as const;
export type Direction = (typeof DIRECTIONS)[number];
export type ReportSettings = {
  direction: Direction;
  /** On a 1 to 10 scale where 10 is good: at or under it a result needs attention. */
  line: number;
  /** Topics that differ from their test. */
  topics: Record<string, Direction>;
};
export type ReportSettingsView = ReportSettings & { chosen: boolean; topic_names: string[] };

export type FamilySettings = {
  family: Family | null;
  family_group: FamilyGroup | null;
  ai_excluded: boolean;
  /** The server keeps "never sent to the AI" on for this test. */
  ai_excluded_locked: boolean;
  report?: ReportSettingsView;
};
export type FamilyBody = Pick<FamilySettings, "family" | "family_group" | "ai_excluded"> & {
  expected_revision: number;
  report?: ReportSettings;
};
export type FamilySaved = FamilySettings & { revision: number };

/** One choice on screen for the two stored values. */
export const familyChoice = (
  settings: Pick<FamilySettings, "family" | "family_group">,
): FamilyChoice =>
  settings.family === "company"
    ? "company"
    : settings.family === "person"
      ? (settings.family_group ?? "profile")
      : "none";

export const familyBody = (
  choice: FamilyChoice,
  aiExcluded: boolean,
  revision: number,
  report?: ReportSettings,
): FamilyBody => ({
  family: choice === "none" ? null : choice === "company" ? "company" : "person",
  family_group: choice === "profile" || choice === "checkin" ? choice : null,
  ai_excluded: aiExcluded,
  expected_revision: revision,
  ...(report ? { report } : {}),
});

export const LINE_LIMITS = { min: 2, max: 9 } as const;

/** The typed line, or null when it can't be saved. One decimal at most. */
export function attentionLine(text: string): number | null {
  const clean = text.trim();
  if (!/^\d(\.\d)?$/.test(clean)) return null;
  const value = Number(clean);
  return value >= LINE_LIMITS.min && value <= LINE_LIMITS.max ? value : null;
}

/** Only the topics that differ from their test are kept. */
export const differingTopics = (
  direction: Direction,
  topics: Record<string, Direction>,
): Record<string, Direction> =>
  Object.fromEntries(Object.entries(topics).filter(([, value]) => value !== direction));

// ---- care, quality, AI features -------------------------------------------------------

export type CareSettings = { support_contact: string; care_protocol: string; complete: boolean };
export type CareBody = Pick<CareSettings, "support_contact" | "care_protocol">;
export const CARE_MAX = 240;

export type QualitySettings = { min_seconds_per_question: number; straight_line_items: number };
export const QUALITY_LIMITS = { min: 0, max: 60 } as const;

/** The typed seconds as a whole number, or null when it can't be saved. */
export function secondsPerQuestion(text: string): number | null {
  const clean = text.trim();
  if (!/^\d{1,2}$/.test(clean)) return null;
  const value = Number(clean);
  return value >= QUALITY_LIMITS.min && value <= QUALITY_LIMITS.max ? value : null;
}

export type AiFeatureKey =
  "plans" | "survey_reading" | "report_summary" | "written_marking" | "personal_analysis";
export type AiFeature = {
  key: AiFeatureKey | string;
  ready: boolean;
  /** Names of settings only, never a value. */
  missing: string[];
  uses_fallback: boolean;
};

/** Only names shaped like a setting are shown, whatever the server sent. */
export const settingNames = (feature: Pick<AiFeature, "missing">) =>
  feature.missing.filter((name) => /^[A-Z][A-Z0-9_]{2,60}$/.test(name));

// ---- AI criteria ------------------------------------------------------------------------

export type CriteriaKind = "personal" | "team";
export type CriteriaVersion = {
  version: number;
  body?: string;
  author: string | null;
  created_at: Iso | null;
  is_default: boolean;
};
export type AiCriteria = {
  kind: CriteriaKind;
  default_body: string;
  current: CriteriaVersion & { body: string };
  versions: CriteriaVersion[];
};
export const CRITERIA_MAX = 20_000;

export const newestFirst = (versions: readonly CriteriaVersion[]) =>
  [...versions].sort((a, b) => b.version - a.version);

export type PersonalBody = {
  overview: string;
  strengths: string[];
  working_style: string;
  suits_him: string[];
  growth_areas: string[];
  next_steps: string[];
  changes: string;
};
export type PersonalTrial = { bodies: Partial<Record<"en" | "ar", PersonalBody>> };
export type TeamTrial = {
  result: { summary: string; strengths: string[]; gaps: string[]; watch: string[] } | null;
  state?: string;
};

// ---- team placement -----------------------------------------------------------------------

export type PlacementIssue = "no_team" | "several_teams" | "no_primary";
export type TeamRef = { id: Uuid; name: string };
export type PlacementRow = {
  employee_id: Uuid;
  name: string;
  teams: TeamRef[];
  primary_team_id: Uuid | null;
  effective_team: TeamRef | null;
  issue: PlacementIssue;
};
export type TeamPlacement = { total: number; set_count: number; items: PlacementRow[] };

/** People "set for everyone with one team" would settle. */
export const singleTeamCount = (items: readonly PlacementRow[]) =>
  items.filter((row) => row.teams.length === 1 && row.issue === "no_primary").length;

/** The ones needing a decision first: several teams, then no team, then the rest. */
export function sortPlacement(items: readonly PlacementRow[]): PlacementRow[] {
  const rank: Record<PlacementIssue, number> = { several_teams: 0, no_team: 1, no_primary: 2 };
  return [...items].sort((a, b) => rank[a.issue] - rank[b.issue] || a.name.localeCompare(b.name));
}

// ---- settings tabs (in the URL) ---------------------------------------------------------------

export const SETTINGS_TABS = ["access", "teams", "questionnaires", "ai", "placement"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const parseSettingsTab = (value: unknown): SettingsTab =>
  SETTINGS_TABS.find((tab) => tab === value) ?? "access";
