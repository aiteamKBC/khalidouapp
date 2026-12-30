// Spec 024 phase 3: company insights over the assigned questionnaires. Shapes
// from specs/024-questionnaires/contracts.md section 3, and the pure functions
// that turn them into rows. The payload never holds a person.
import type { SurveyAction } from "./contracts";

export type Period = string; // "YYYY-MM"
export type Lang = "en" | "ar";
export type Variant = "all" | "clean";
export const COMPANY = "company";
/** Below this many answers a figure is labelled, never hidden. */
export const FEW_ANSWERS = 3;
/** Team lines on one chart beside the company (the validated colour slots). */
export const TEAM_SLOTS = 3;

export type Cell = {
  mean: number | null;
  count: number;
  low: number;
  middle: number;
  high: number;
  small: boolean;
  previous_mean: number | null;
  change: number | null;
  matched_count: number;
  matched_change: number | null;
  matched_available: boolean;
};
export type Cells = Record<string, Cell>;
export type Figure = { mean: number | null; count: number };
export type InsightDimension = {
  key: string;
  instrument_id: string;
  code: string;
  name: string;
  scale_min: number;
  scale_max: number;
};
export type Mover = {
  team_key: string;
  key: string;
  change: number;
  mean: number | null;
  count: number;
};
export type ParticipationRow = {
  team_key: string;
  name: string;
  assigned: number;
  submitted: number;
};
export type CompanyInsights = {
  periods: { period: Period; frozen: boolean }[];
  period: Period;
  compare: Period | null;
  frozen: boolean;
  as_of: string | null;
  variant: Variant;
  flagged_count: number;
  small_group_below: number;
  tests: { instrument_id: string; code: string; title: string }[];
  dimensions: InsightDimension[];
  teams: { key: string; name: string }[];
  company: Cells;
  by_team: Record<string, Cells>;
  trend: {
    period: Period;
    company: Record<string, Figure>;
    teams: Record<string, Record<string, Figure>>;
  }[];
  participation: { period: Period; rows: ParticipationRow[] }[];
  movers: { rises: Mover[]; falls: Mover[] };
};

export type InsightAction = SurveyAction & {
  period: Period | null;
  instrument_id: string | null;
  finding_dimension?: string | null;
  progress: {
    then: number | null;
    now: number | null;
    now_period: Period | null;
    change: number | null;
  } | null;
};
export type InsightActionInput = {
  period: Period;
  instrument_id: string;
  dimension: string;
  team_id: string | null;
  title: string;
  description: string;
  owner_admin_user_id: string | null;
  owner_name: string;
  due_date: string | null;
};

export type ReadingState =
  "none" | "queued" | "working" | "ready" | "error" | "not_configured" | "too_small";
export type Reading<Result> = {
  state: ReadingState;
  language: Lang;
  stale: boolean;
  generated_at: string | null;
  error_code: string | null;
  result: Result | null;
};
export type MonthReadingResult = {
  summary: string;
  changes: { text: string }[];
  stands_out: { text: string }[];
  watch: { text: string }[];
};

/** Check often only while the worker has a reading to write. */
export const READING_POLL_MS = 8_000;
export const readingPoll = (state: ReadingState | undefined) =>
  state === "queued" || state === "working" ? READING_POLL_MS : false;

// ---- numbers and months ---------------------------------------------------------

/** Keeps "+0.4" in one piece inside right-to-left text. */
const isolate = (text: string) => `\u2066${text}\u2069`;

/** One decimal, as the server rounds it; a missing value is a dash, never 0. */
export const score = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value.toFixed(1) : "–";

export function signed(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  const text = Math.abs(value).toFixed(1);
  if (Number(text) === 0) return "0.0";
  return isolate(`${value > 0 ? "+" : "−"}${text}`);
}

export type Direction = "up" | "down" | "same" | "none";
export const direction = (value: number | null | undefined): Direction =>
  typeof value !== "number" || !Number.isFinite(value)
    ? "none"
    : Number(Math.abs(value).toFixed(1)) === 0
      ? "same"
      : value > 0
        ? "up"
        : "down";

const PERIOD = /^(\d{4})-(0[1-9]|1[0-2])$/;
export const isPeriod = (value: unknown): value is Period =>
  typeof value === "string" && PERIOD.test(value);

/** "December 2026" / "ديسمبر 2026"; short: "Dec 2026" (Arabic has no short names). */
export function monthName(period: Period, lang: Lang, style: "long" | "short" = "long") {
  const match = PERIOD.exec(period);
  if (!match) return period;
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    month: style,
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)));
}

/** Months offered in "compare with": those before the shown one, newest first. */
export const comparePeriods = (data: Pick<CompanyInsights, "periods">, period: Period) =>
  data.periods.map((entry) => entry.period).filter((entry) => entry < period);

// ---- the page's address ------------------------------------------------------------

export type InsightsSource = "questionnaires" | "survey";
export type InsightsSearch = {
  source?: "survey";
  period?: Period;
  /** A month, or "none" for no comparison. Absent = the server's default (month before). */
  compare?: Period | "none";
  variant?: "clean";
  test?: string;
  group?: string;
};
export function parseInsightsSearch(raw: Record<string, unknown>): InsightsSearch {
  const text = (value: unknown) =>
    typeof value === "string" && value.length > 0 && value.length <= 80 ? value : undefined;
  return {
    source: raw.source === "survey" ? "survey" : undefined,
    period: isPeriod(raw.period) ? raw.period : undefined,
    compare: raw.compare === "none" || isPeriod(raw.compare) ? raw.compare : undefined,
    variant: raw.variant === "clean" ? "clean" : undefined,
    test: text(raw.test),
    group: text(raw.group),
  };
}

// ---- shaping ----------------------------------------------------------------------

/** The dimensions of one test, in the test's own order. */
export const dimensionsOf = (data: Pick<CompanyInsights, "dimensions">, instrumentId: string) =>
  data.dimensions.filter((entry) => entry.instrument_id === instrumentId);

/** The test to show: the asked one when it exists this month, else the first. */
export const chosenTest = (data: Pick<CompanyInsights, "tests">, asked: string | undefined) =>
  data.tests.find((test) => test.instrument_id === asked) ?? data.tests[0] ?? null;

export const cellsOf = (
  data: Pick<CompanyInsights, "company" | "by_team">,
  group: string,
): Cells => (group === COMPANY ? data.company : (data.by_team[group] ?? {}));

/** People without a team; the server sends it with an empty name. */
export const NO_TEAM = "no_team";
/** A real team's id. The company and "no team" have none. */
export const teamIdOf = (key: string): string | null =>
  key === COMPANY || key === NO_TEAM ? null : key;

/** Puts the page's own words on the "no team" group and the company row. */
export function nameGroups(
  data: CompanyInsights,
  words: { company: string; noTeam: string },
): CompanyInsights {
  const name = (key: string, given: string) =>
    key === COMPANY ? words.company : key === NO_TEAM ? words.noTeam : given;
  return {
    ...data,
    teams: data.teams.map((team) => ({ ...team, name: name(team.key, team.name) })),
    participation: data.participation.map((entry) => ({
      ...entry,
      rows: entry.rows.map((row) => ({ ...row, name: name(row.team_key, row.name) })),
    })),
  };
}

export type Series = {
  key: string;
  name: string;
  /** null = the company (ink line); 0..2 = a validated colour slot. */
  slot: number | null;
  points: { period: Period; mean: number | null; count: number }[];
};

/** Company first, then the chosen teams, each kept in its own colour slot. */
export function trendSeries(
  data: Pick<CompanyInsights, "trend" | "teams">,
  dimension: string,
  slots: readonly (string | null)[],
  companyName: string,
): Series[] {
  const points = (pick: (row: CompanyInsights["trend"][number]) => Figure | undefined) =>
    data.trend.map((row) => {
      const figure = pick(row);
      return { period: row.period, mean: figure?.mean ?? null, count: figure?.count ?? 0 };
    });
  return [
    {
      key: COMPANY,
      name: companyName,
      slot: null,
      points: points((row) => row.company[dimension]),
    },
    ...slots.flatMap((key, slot) => {
      const team = data.teams.find((entry) => entry.key === key);
      return team
        ? [
            {
              key: team.key,
              name: team.name,
              slot,
              points: points((row) => row.teams[team.key]?.[dimension]),
            },
          ]
        : [];
    }),
  ];
}

/** Adds or removes a team line. A team keeps its colour while others come and go. */
export function toggleSlot(slots: readonly (string | null)[], key: string): (string | null)[] {
  const next = Array.from({ length: TEAM_SLOTS }, (_, index) => slots[index] ?? null);
  const at = next.indexOf(key);
  if (at >= 0) next[at] = null;
  else {
    const free = next.indexOf(null);
    if (free >= 0) next[free] = key;
  }
  return next;
}

/** Whole-number y axis over the test's own scale. */
export const axisTicks = (min: number, max: number) =>
  min === 1 && max === 10
    ? [1, 4, 7, 10]
    : max - min <= 6
      ? Array.from({ length: Math.floor(max - min) + 1 }, (_, index) => min + index)
      : [min, Math.round((min + max) / 2), max];

/** Place of a value on its scale, 0 to 1. */
export function position(value: number | null, min: number, max: number) {
  if (value === null || max <= min) return null;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

/** Heat map shade, 1 (low end of the scale) to 5 (high end). */
export function shade(value: number | null, min: number, max: number) {
  const place = position(value, min, max);
  return place === null ? 0 : Math.min(5, Math.floor(place * 5 + 1e-9) + 1);
}

export type HeatRow = { key: string; name: string; cells: (Cell | null)[] };
export function heatRows(
  data: Pick<CompanyInsights, "company" | "by_team" | "teams">,
  dimensions: readonly InsightDimension[],
  companyName: string,
): HeatRow[] {
  const row = (key: string, name: string): HeatRow => ({
    key,
    name,
    cells: dimensions.map((entry) => cellsOf(data, key)[entry.key] ?? null),
  });
  return [
    row(COMPANY, companyName),
    ...data.teams
      .map((team) => row(team.key, team.name))
      .filter((entry) => entry.cells.some((cell) => cell !== null && cell.count > 0)),
  ];
}

/** Shares of low, middle and high (0 to 1), or null when nobody answered. */
export function spread(cell: Cell | null | undefined) {
  const total = cell ? cell.low + cell.middle + cell.high : 0;
  if (!cell || total === 0) return null;
  return { low: cell.low / total, middle: cell.middle / total, high: cell.high / total, total };
}

/** Half-width of the change chart, the same for every row: at least 1 point. */
export const changeReach = (cells: readonly (Cell | null)[]) =>
  Math.max(
    1,
    ...cells.flatMap((cell) => [Math.abs(cell?.change ?? 0), Math.abs(cell?.matched_change ?? 0)]),
  );

export function participationTable(data: Pick<CompanyInsights, "participation">) {
  const periods = data.participation.map((entry) => entry.period);
  const names = new Map<string, string>();
  for (const entry of data.participation)
    for (const row of entry.rows) names.set(row.team_key, row.name);
  const keys = [...names.keys()].sort((a, b) =>
    a === COMPANY ? -1 : b === COMPANY ? 1 : names.get(a)!.localeCompare(names.get(b)!),
  );
  return {
    periods,
    rows: keys.map((key) => ({
      key,
      name: names.get(key)!,
      cells: data.participation.map(
        (entry) => entry.rows.find((row) => row.team_key === key) ?? null,
      ),
    })),
  };
}

export const hasAnswers = (data: Pick<CompanyInsights, "company">) =>
  Object.values(data.company).some((cell) => cell.count > 0);

/** "needs owner, due date and title" before an action can be saved. */
export const actionReady = (draft: { title: string; owner_name: string; due_date: string }) =>
  Boolean(draft.title.trim() && draft.owner_name.trim() && draft.due_date);

/** Every month from the first to the last, so a skipped month keeps its place on the axis. */
export function monthsBetween(periods: readonly Period[]): Period[] {
  const sorted = periods.filter(isPeriod).sort();
  if (sorted.length === 0) return [];
  const index = (period: Period) => Number(period.slice(0, 4)) * 12 + Number(period.slice(5)) - 1;
  const first = index(sorted[0]);
  const last = index(sorted[sorted.length - 1]);
  return Array.from({ length: last - first + 1 }, (_, offset) => {
    const at = first + offset;
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
  });
}
