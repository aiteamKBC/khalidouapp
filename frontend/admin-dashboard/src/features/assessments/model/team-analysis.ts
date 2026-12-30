// Spec 024 phase 5: the mix of a team (contracts.md section 5). Spread first,
// the average second; a team below three people is never described.
import { NO_TEAM, isPeriod, type Figure, type Period } from "./questionnaire-insights.ts";

export const MIX_GROUPS = ["personality", "interests", "aspiration", "orientation"] as const;
export type MixGroup = (typeof MIX_GROUPS)[number];
export type MixRow = {
  key: string;
  group: MixGroup;
  name: string;
  scale_min: number;
  scale_max: number;
  mean: number | null;
  count: number;
  min: number | null;
  max: number | null;
  low: number;
  middle: number;
  high: number;
};
export type Side = {
  key: string;
  name: string;
  people: number;
  /** People with a profile result. */
  profiled: number;
  too_small: boolean;
  mix: MixRow[];
};
export type Checkin = {
  key: string;
  title: string;
  name: string;
  scale_min: number;
  scale_max: number;
  months: { period: Period; team: Figure | null; other: Figure | null; company: Figure | null }[];
};
export type TeamAnalysis = {
  period: Period;
  periods: { period: Period; frozen: boolean }[];
  teams: { key: string; name: string; people: number }[];
  team: Side;
  other: Side | null;
  company: Side;
  checkins: Checkin[];
  /** "wellbeing" when the viewer may not see well-being results. */
  hidden?: string[];
};
export type TeamReadingResult = {
  summary: string;
  strengths: string[];
  gaps: string[];
  watch: string[];
};

export type TeamSearch = { team?: string; other?: string; period?: Period };
export function parseTeamSearch(raw: Record<string, unknown>): TeamSearch {
  const id = (value: unknown) =>
    typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value) ? value : undefined;
  const team = id(raw.team);
  const other = id(raw.other);
  return {
    team,
    other: other && other !== team ? other : undefined,
    period: isPeriod(raw.period) ? raw.period : undefined,
  };
}

/** People without a team are not a team to describe. */
export const realTeams = (data: Pick<TeamAnalysis, "teams">) =>
  data.teams.filter((team) => team.key !== NO_TEAM);

export type MixCompare = {
  key: string;
  group: MixGroup;
  name: string;
  scale_min: number;
  scale_max: number;
  sides: { side: "team" | "other" | "company"; name: string; row: MixRow }[];
};
/** One entry per trait of a group, with every side that can be described. */
export function mixGroups(data: Pick<TeamAnalysis, "team" | "other" | "company">) {
  const sides = [
    { side: "team" as const, from: data.team },
    ...(data.other ? [{ side: "other" as const, from: data.other }] : []),
    { side: "company" as const, from: data.company },
  ].filter((entry) => !entry.from.too_small);
  return MIX_GROUPS.flatMap((group) => {
    const traits: MixCompare[] = [];
    for (const { side, from } of sides)
      for (const row of from.mix.filter((entry) => entry.group === group)) {
        let trait = traits.find((entry) => entry.key === row.key);
        if (!trait) {
          trait = {
            key: row.key,
            group,
            name: row.name,
            scale_min: row.scale_min,
            scale_max: row.scale_max,
            sides: [],
          };
          traits.push(trait);
        }
        trait.sides.push({ side, name: from.name, row });
      }
    return traits.length ? [{ group, traits }] : [];
  });
}

/** Widest gap between the lowest and highest person first: where a team is split. */
export const widestSpread = (side: Side): MixRow | null =>
  side.mix.reduce<MixRow | null>((best, row) => {
    const width = (entry: MixRow) =>
      entry.min === null || entry.max === null
        ? 0
        : (entry.max - entry.min) / Math.max(1, entry.scale_max - entry.scale_min);
    return width(row) > (best ? width(best) : 0) ? row : best;
  }, null);
