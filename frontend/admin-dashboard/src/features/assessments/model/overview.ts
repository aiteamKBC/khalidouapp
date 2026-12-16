// Spec 019 Overview: pure helpers for the statistics page (contracts.md
// sections 2 and 3). No I/O, no framework; tested in overview.test.ts.
import { overviewAr } from "../i18n/admin-overview-ar.ts";
import { overviewEn, type OverviewStrings } from "../i18n/admin-overview-en.ts";
import { formatDayNumeric } from "./list-search.ts";

export type OverviewLang = "en" | "ar";
export type PersonType = "employee" | "candidate";

// ---- response (contracts.md section 2) -----------------------------------------

export type TileValue = { value: number | null; previous?: number | null };

export type OverviewStats = {
  period: { date_from: string; date_to: string; previous_from: string; previous_to: string };
  scope: "company" | "teams";
  tiles: {
    exams_taken: TileValue;
    pass_rate: TileValue;
    average_score: TileValue;
    waiting_marking: TileValue;
    candidates_in_progress: TileValue | null;
  };
  /** Spec 020: Employees list people, and those of them assessed in the period; null for candidates only. */
  employees_assessed?: { assessed: number; total: number } | null;
  needs_action: {
    requests: number | null;
    codes_ready: number | null;
    to_mark: number | null;
    held_results: number | null;
    /** Spec 021: force-submitted attempts to review (last 30 days); absent on older servers. */
    forced_to_review?: number | null;
    /** Spec 021, HR only: problem reports still open; null for others, absent on older servers. */
    open_problem_reports?: number | null;
  };
  by_test: {
    instrument_id: string;
    code: string;
    title: string;
    taken: number;
    average_score: number | null;
    pass_rate: number | null;
    pass_mark: number | null;
  }[];
  distribution: { from: number; to: number; count: number }[];
  /** Pass mark shared by every test in the period; null when they differ (contracts.md section 5). */
  distribution_pass_mark?: number | null;
  by_team: {
    team_id: string;
    name: string;
    taken: number;
    pass_rate: number | null;
  }[];
  weekly: { week_start: string; taken: number }[];
  recent: {
    attempt_id: string;
    person_id: string;
    name: string;
    person_type: PersonType;
    code: string;
    title: string;
    score: number | null;
    passed: boolean | null;
    released_at: string;
  }[];
  generated_at: string;
};

export const overviewStrings = (lang: OverviewLang | null | undefined): OverviewStrings =>
  lang === "ar" ? overviewAr : overviewEn;

// ---- dates and the period --------------------------------------------------------

// The client never works out "today": without dates in the URL the server picks
// the default period in the company time zone and returns it in ``period``.
export const DEFAULT_PERIOD_DAYS = 30;
export const WIDE_PERIOD_DAYS = 90;
/** Longest period the server accepts (a longer one is refused with 400). */
export const MAX_PERIOD_DAYS = 366;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A real calendar day written YYYY-MM-DD (2026-02-30 is not one). */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = DAY.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return date.toISOString().slice(0, 10) === value;
}

export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** Inclusive day count from ``from`` to ``to``. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/**
 * Keeps a range valid after one end changed: the other end moves so the start
 * is not after the end and the range is at most MAX_PERIOD_DAYS long.
 */
export function clampRange(from: string, to: string, changed: "from" | "to") {
  let start = from;
  let end = to;
  if (start > end) {
    if (changed === "from") end = start;
    else start = end;
  }
  if (daysBetween(start, end) > MAX_PERIOD_DAYS) {
    if (changed === "from") end = addDays(start, MAX_PERIOD_DAYS - 1);
    else start = addDays(end, -(MAX_PERIOD_DAYS - 1));
  }
  return { from: start, to: end };
}

/** Input limits for the date fields so the range can't exceed MAX_PERIOD_DAYS. */
export const rangeLimits = (from: string, to: string) => ({
  fromMin: addDays(to, -(MAX_PERIOD_DAYS - 1)),
  fromMax: to,
  toMin: from,
  toMax: addDays(from, MAX_PERIOD_DAYS - 1),
});

/** The last ``days`` days ending on ``to`` (the server's period end). */
export const periodEndingOn = (to: string, days = WIDE_PERIOD_DAYS) => ({
  from: addDays(to, -(days - 1)),
  to,
});

// ---- URL state (contracts.md section 3) -----------------------------------------

export const PRESETS = ["7d", "30d", "90d", "year"] as const;
export type Preset = (typeof PRESETS)[number];
/** The server's period when the URL has neither dates nor a preset. */
export const DEFAULT_PRESET: Preset = "30d";
const isPreset = (value: unknown): value is Preset =>
  typeof value === "string" && (PRESETS as readonly string[]).includes(value);

export type OverviewSearch = {
  from?: string;
  to?: string;
  /** Preset period (contracts.md section 5); explicit from/to win over it. */
  range?: Preset;
  team?: string;
  type?: PersonType;
};

/**
 * Route validateSearch: keeps only well-formed values. A date range must have
 * both ends in order and be at most MAX_PERIOD_DAYS long; otherwise both drop
 * and the server's default period applies.
 */
export function parseOverviewSearch(raw: Record<string, unknown>): OverviewSearch {
  const result: OverviewSearch = {};
  if (
    isDay(raw.from) &&
    isDay(raw.to) &&
    raw.from <= raw.to &&
    daysBetween(raw.from, raw.to) <= MAX_PERIOD_DAYS
  ) {
    result.from = raw.from;
    result.to = raw.to;
  } else if (isPreset(raw.range)) result.range = raw.range;
  if (typeof raw.team === "string" && UUID.test(raw.team)) result.team = raw.team.toLowerCase();
  if (raw.type === "employee" || raw.type === "candidate") result.type = raw.type;
  return result;
}

/** Sent to the server; no dates means "the default period" (the server decides it). */
export type OverviewFilters = {
  date_from?: string;
  date_to?: string;
  /** Sent when the URL has a preset and no dates; the server works out the dates. */
  preset?: Preset;
  team_id?: string;
  person_type?: PersonType;
};

/**
 * The filters sent to the server. Leaders never ask for candidates and only
 * for their own teams (the server refuses anything else with 403).
 */
export function resolveFilters(
  search: OverviewSearch,
  options: { canSeeCandidates: boolean; leaderTeamIds?: readonly string[] | null },
): OverviewFilters {
  const filters: OverviewFilters = {};
  if (search.from && search.to) {
    filters.date_from = search.from;
    filters.date_to = search.to;
  } else if (search.range) filters.preset = search.range;
  if (search.team && (!options.leaderTeamIds || options.leaderTeamIds.includes(search.team)))
    filters.team_id = search.team;
  if (search.type && (options.canSeeCandidates || search.type === "employee"))
    filters.person_type = search.type;
  return filters;
}

/** The period on screen: the URL's dates, else the period the server answered for. */
export function shownPeriod(
  filters: OverviewFilters,
  served: OverviewStats["period"] | undefined,
): { from: string; to: string } | null {
  if (filters.date_from && filters.date_to) return { from: filters.date_from, to: filters.date_to };
  return served ? { from: served.date_from, to: served.date_to } : null;
}

export const hasActiveFilters = (search: OverviewSearch) =>
  Boolean(search.from || search.to || search.range || search.team || search.type);

/** The pressed preset button: none when explicit dates are set. */
export const activePreset = (search: OverviewSearch): Preset | null =>
  search.from && search.to ? null : (search.range ?? DEFAULT_PRESET);

/** Picking a preset clears explicit dates (they would win over it). */
export const withPreset = (search: OverviewSearch, preset: Preset): OverviewSearch => ({
  ...search,
  from: undefined,
  to: undefined,
  range: preset === DEFAULT_PRESET ? undefined : preset,
});

/** "last 30 days" for the server's default period, otherwise the two dates. */
export function periodPhrase(
  t: OverviewStrings,
  filters: OverviewFilters,
  period: { from: string; to: string } | null,
) {
  if (!(filters.date_from && filters.date_to) || !period)
    return t.filters.presetPhrase[filters.preset ?? DEFAULT_PRESET];
  return t.filters.range(formatDay(t.lang, period.from), formatDay(t.lang, period.to));
}

// ---- tile links (contracts.md section 3) ----------------------------------------

export type TileKey =
  "exams_taken" | "pass_rate" | "average_score" | "waiting_marking" | "candidates_in_progress";

export type OverviewLink = { to: string; search?: Record<string, string> };

/** Where each tile goes. Results links carry the page's filters. */
export function tileLink(
  key: TileKey,
  filters: OverviewFilters,
  period: { from: string; to: string } | null,
): OverviewLink {
  if (key === "waiting_marking") return { to: "/assessments/marking" };
  if (key === "candidates_in_progress") return { to: "/assessments/candidates" };
  const search: Record<string, string> = {};
  if (period) {
    search.from = period.from;
    search.to = period.to;
  }
  if (filters.team_id) search.team = filters.team_id;
  if (filters.person_type) search.type = filters.person_type;
  // These count released exam attempts only (contracts.md section 2), so the list does too.
  search.state = "released";
  if (key === "pass_rate") search.outcome = "pass";
  return { to: "/assessments/results", search };
}

export type NeedsKey =
  | "requests"
  | "codes_ready"
  | "to_mark"
  | "held_results"
  | "forced_to_review"
  | "open_problem_reports";

/** Held results: the results list filtered to held_for_review (Results reads it in part C). */
export const HELD_RESULTS_STATE = "held_for_review";

export const NEEDS_LINKS: Record<NeedsKey, OverviewLink> = {
  requests: { to: "/assessments/requests" },
  codes_ready: { to: "/assessments/sessions" },
  to_mark: { to: "/assessments/marking" },
  held_results: { to: "/assessments/results", search: { state: HELD_RESULTS_STATE } },
  forced_to_review: { to: "/assessments/results", search: { submit_reason: "forced" } },
  open_problem_reports: { to: "/assessments/logs", search: { tab: "reports", status: "open" } },
};

/** Needs-action entries this admin can act on (null = hidden), in page order. */
export function needsEntries(needs: OverviewStats["needs_action"]) {
  return (
    [
      "requests",
      "codes_ready",
      "to_mark",
      "held_results",
      "forced_to_review",
      "open_problem_reports",
    ] as const
  )
    .filter((key) => needs[key] !== null && needs[key] !== undefined)
    .map((key) => ({ key, count: needs[key] as number, link: NEEDS_LINKS[key] }));
}

// ---- numbers and change -----------------------------------------------------------

const locale = (lang: OverviewLang) => (lang === "ar" ? "ar-u-nu-latn" : "en-GB");

/** Latin digits in both languages; at most ``digits`` decimals. */
export function formatNumber(lang: OverviewLang, value: number, digits = 1): string {
  return new Intl.NumberFormat(locale(lang), {
    maximumFractionDigits: digits,
    numberingSystem: "latn",
  }).format(value);
}

export const formatPercent = (lang: OverviewLang, value: number) =>
  `${formatNumber(lang, value, 1)}%`;

/** A YYYY-MM-DD day as day/month/year in both languages ("15/12/2026"; "15/12" without the year). */
export function formatDay(_lang: OverviewLang, day: string, withYear = true): string {
  const match = DAY.exec(day);
  if (!match || !isDay(day)) return day;
  return withYear ? `${match[3]}/${match[2]}/${match[1]}` : `${match[3]}/${match[2]}`;
}

/** A timestamp as day/month/year, the same helper as the Results list (viewer's time zone). */
export const formatInstant = (_lang: OverviewLang, iso: string): string => formatDayNumeric(iso);

/** Percent change from previous to value; null when there is no base to compare. */
export function percentChange(value: number | null, previous: number | null | undefined) {
  if (value === null || previous === null || previous === undefined || previous === 0) return null;
  return ((value - previous) / previous) * 100;
}

export type ChangeKind = "count" | "rate" | "score";
export type Change = { direction: "up" | "down" | "same" | "none"; text: string };

/**
 * Words for a tile's change vs the previous period: direction word, amount and
 * the comparison, so the meaning never rests on colour or the arrow alone.
 * Counts show the difference and the percent; rates show points; scores the
 * difference out of 10.
 */
export function changeText(
  t: OverviewStrings,
  kind: ChangeKind,
  value: number | null,
  previous: number | null | undefined,
  days: number,
): Change {
  if (value === null || previous === null || previous === undefined)
    return { direction: "none", text: t.tiles.noCompare(days) };
  if (kind === "count" && value === 0 && previous === 0)
    return { direction: "none", text: t.tiles.noCompare(days) };
  const diff = Math.round((value - previous) * 10) / 10;
  if (diff === 0) return { direction: "same", text: t.tiles.same(days) };
  const direction = diff > 0 ? "up" : "down";
  const size = formatNumber(t.lang, Math.abs(diff), 1);
  let amount: string;
  if (kind === "rate") amount = t.tiles.points(size);
  else if (kind === "count") {
    const percent = percentChange(value, previous);
    amount = t.tiles.upCount(
      size,
      percent === null ? null : formatPercent(t.lang, Math.round(Math.abs(percent))),
    );
  } else amount = size;
  const word = direction === "up" ? t.tiles.up : t.tiles.down;
  return { direction, text: `${word} ${amount} ${t.tiles.vsPrevious(days)}` };
}

// ---- chart rows -------------------------------------------------------------------

/** Fewer results than this get a "Based on N results" note (web only; contracts.md section 5). */
export const SMALL_SAMPLE = 5;

/** Team rows with their small-sample note; the rate is always shown when there is one. */
export function teamRows(t: OverviewStrings, rows: OverviewStats["by_team"]) {
  return rows.map((row) => ({ ...row, note: smallSampleNote(t, row.taken) }));
}

export const bandLabel = (lang: OverviewLang, band: { from: number; to: number }) =>
  `${formatNumber(lang, band.from)}–${formatNumber(lang, band.to)}`;

/** "Based on 2 results" when a rate rests on fewer than SMALL_SAMPLE results; else null. */
export function smallSampleNote(t: OverviewStrings, taken: number | null) {
  if (taken === null || taken <= 0 || taken >= SMALL_SAMPLE) return null;
  return t.tiles.basedOn(taken);
}

/** Days of the week starting ``weekStart`` that fall inside the period (1 to 7). */
export function daysInPeriod(weekStart: string, from: string, to: string) {
  const start = weekStart > from ? weekStart : from;
  const weekEnd = addDays(weekStart, 6);
  const end = weekEnd < to ? weekEnd : to;
  return start > end ? 0 : daysBetween(start, end);
}

/** "14 Dec", or "14 Dec (2 days)" for a week the period only partly covers. */
export function weekLabel(
  t: OverviewStrings,
  weekStart: string,
  period: { from: string; to: string },
  withYear = false,
) {
  const day = formatDay(t.lang, weekStart, withYear);
  const days = daysInPeriod(weekStart, period.from, period.to);
  return days > 0 && days < 7 ? t.charts.partialWeek(day, days) : day;
}

/** A long test title cut to ``max`` characters for the chart axis (full title in tooltip and table). */
export function shortTitle(title: string, max = 28) {
  const clean = title.trim().replace(/\s+/g, " ");
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

export const hasAnyResults = (stats: OverviewStats) =>
  (stats.tiles.exams_taken.value ?? 0) > 0 || stats.recent.length > 0;

// ---- colour rules (017 report --ok / --bad); colour is never the only signal -------

export type Tone = "pass" | "below" | "neutral";

/** A test's bar: pass colour at or above its pass mark, below colour under it. */
export function testTone(average: number | null, passMark: number | null): Tone {
  if (average === null || passMark === null) return "neutral";
  return average >= passMark ? "pass" : "below";
}

/** A score band is "at or above the pass mark" when it starts at or above it. */
export function bandTone(band: { from: number }, passMark: number | null | undefined): Tone {
  if (passMark === null || passMark === undefined) return "neutral";
  return band.from >= passMark ? "pass" : "neutral";
}

/** Where the pass-mark line sits on the band axis: the band holding it, and where in that band. */
export function passMarkBand(
  bands: { from: number; to: number }[],
  passMark: number | null | undefined,
): { index: number; position: "start" | "middle" | "end" } | null {
  if (passMark === null || passMark === undefined || bands.length === 0) return null;
  const index = bands.findIndex((band) => passMark >= band.from && passMark < band.to);
  if (index >= 0) return { index, position: passMark === bands[index].from ? "start" : "middle" };
  const last = bands.length - 1;
  return passMark >= bands[last].to ? { index: last, position: "end" } : null;
}

export type ChangeTone = "good" | "bad" | "neutral";

/**
 * Green or red only when the direction is clearly good or bad: a higher pass
 * rate or average is good. Exams taken stays neutral either way.
 */
export function changeTone(key: TileKey, direction: Change["direction"]): ChangeTone {
  if (key !== "pass_rate" && key !== "average_score") return "neutral";
  if (direction === "up") return "good";
  if (direction === "down") return "bad";
  return "neutral";
}

/** Share of a bar from 0 to 1, clamped (score out of 10, rate out of 100). */
export const barShare = (value: number | null, max: number) =>
  value === null || max <= 0 ? 0 : Math.min(1, Math.max(0, value / max));

// ---- value placement on a bar with a pass-mark tick -------------------------------

/** Below this share the value sits just after the bar instead of inside its end. */
export const INSIDE_SHARE = 0.2;
/** Closer than this (share of the track) to the pass mark counts as touching it. */
export const NEAR_MARK = 0.1;
/** Furthest start (share of the track) for a value placed after the bar. */
export const MAX_OUTSIDE = 0.85;

export type ValuePlacement =
  /** Inside the bar, its end at ``end``; ``beforeMark`` keeps a gap before the tick. */
  | { kind: "inside"; end: number; beforeMark: boolean }
  /** After the bar, starting at ``start``; ``afterMark`` keeps a gap after the tick. */
  | { kind: "outside"; start: number; afterMark: boolean };

/**
 * Where a bar's value goes so it never sits under the pass-mark tick and never
 * runs past the track into the side column. Shares are 0 to 1 of the track.
 */
export function valuePlacement(share: number, mark: number | null | undefined): ValuePlacement {
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  const bar = round(share);
  const tick = mark === null || mark === undefined ? null : round(mark);
  const near = tick !== null && round(Math.abs(tick - bar)) < NEAR_MARK;
  if (!near)
    return bar >= INSIDE_SHARE
      ? { kind: "inside", end: bar, beforeMark: false }
      : { kind: "outside", start: bar, afterMark: false };
  const after = Math.max(bar, tick);
  if (after <= MAX_OUTSIDE) return { kind: "outside", start: after, afterMark: true };
  // Too close to the end: inside the bar, ending before the tick (or at the bar
  // end when the bar stops short of it).
  return { kind: "inside", end: Math.min(bar, tick), beforeMark: true };
}

// ---- layout -----------------------------------------------------------------------------

/**
 * Width of a bar chart's label column in ``ch``: the longest label, between
 * ``min`` and ``max`` (longer labels are cut with an ellipsis and keep their
 * full text in the title, tooltip and table).
 */
export function labelColumnCh(labels: string[], min = 6, max = 30) {
  const longest = labels.reduce((width, label) => Math.max(width, label.trim().length), 0);
  return Math.min(max, Math.max(min, longest + 1));
}

// ---- needs action ------------------------------------------------------------------------

/**
 * What the Needs action card shows: one "nothing is waiting" row when every
 * visible count is 0, otherwise only the non-zero rows, highest first.
 * ``hidden`` when the admin can act on none of them.
 */
export function needsView(needs: OverviewStats["needs_action"]) {
  const visible = needsEntries(needs);
  if (visible.length === 0) return { kind: "hidden" as const, rows: [] };
  const rows = visible.filter((entry) => entry.count > 0).sort((a, b) => b.count - a.count);
  return rows.length === 0 ? { kind: "clear" as const, rows } : { kind: "rows" as const, rows };
}
