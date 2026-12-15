// Spec 019 Overview: pure helpers for the statistics page (contracts.md
// sections 2 and 3). No I/O, no framework; tested in overview.test.ts.
import { overviewAr } from "../i18n/admin-overview-ar.ts";
import { overviewEn, type OverviewStrings } from "../i18n/admin-overview-en.ts";

export type OverviewLang = "en" | "ar";
export type PersonType = "employee" | "candidate";

// ---- response (contracts.md section 2) -----------------------------------------

export type TileValue = { value: number | null; previous?: number | null };

export type OverviewStats = {
  period: { date_from: string; date_to: string; previous_from: string; previous_to: string };
  scope: "company" | "teams";
  min_team_results: number;
  tiles: {
    exams_taken: TileValue;
    pass_rate: TileValue;
    average_score: TileValue;
    waiting_marking: TileValue;
    candidates_in_progress: TileValue | null;
  };
  needs_action: {
    requests: number | null;
    codes_ready: number | null;
    to_mark: number | null;
    held_results: number | null;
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
  by_team: {
    team_id: string;
    name: string;
    taken: number;
    pass_rate: number | null;
    enough_data: boolean;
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

export type OverviewSearch = {
  from?: string;
  to?: string;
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
  }
  if (typeof raw.team === "string" && UUID.test(raw.team)) result.team = raw.team.toLowerCase();
  if (raw.type === "employee" || raw.type === "candidate") result.type = raw.type;
  return result;
}

/** Sent to the server; no dates means "the default period" (the server decides it). */
export type OverviewFilters = {
  date_from?: string;
  date_to?: string;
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
  }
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
  Boolean(search.from || search.to || search.team || search.type);

/** "last 30 days" for the server's default period, otherwise the two dates. */
export function periodPhrase(
  t: OverviewStrings,
  filters: OverviewFilters,
  period: { from: string; to: string } | null,
) {
  if (!(filters.date_from && filters.date_to) || !period)
    return t.filters.lastDays(DEFAULT_PERIOD_DAYS);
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
  if (key === "pass_rate") search.outcome = "pass";
  return { to: "/assessments/results", search };
}

export type NeedsKey = "requests" | "codes_ready" | "to_mark" | "held_results";

/** Held results: the results list filtered to held_for_review (Results reads it in part C). */
export const HELD_RESULTS_STATE = "held_for_review";

export const NEEDS_LINKS: Record<NeedsKey, OverviewLink> = {
  requests: { to: "/assessments/requests" },
  codes_ready: { to: "/assessments/sessions" },
  to_mark: { to: "/assessments/marking" },
  held_results: { to: "/assessments/results", search: { state: HELD_RESULTS_STATE } },
};

/** Needs-action entries this admin can act on (null = hidden), in page order. */
export function needsEntries(needs: OverviewStats["needs_action"]) {
  return (["requests", "codes_ready", "to_mark", "held_results"] as const)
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

/** A YYYY-MM-DD day in the page language ("16 Nov 2026" / "16 نوفمبر 2026"). */
export function formatDay(lang: OverviewLang, day: string, withYear = true): string {
  if (!isDay(day)) return day;
  return new Intl.DateTimeFormat(locale(lang), {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    numberingSystem: "latn",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A timestamp as a day in the viewer's time zone (like the other admin screens). */
export function formatInstant(lang: OverviewLang, iso: string, withYear = false): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  return new Intl.DateTimeFormat(locale(lang), {
    ...(withYear ? { year: "numeric" } : {}),
    day: "numeric",
    month: "short",
    numberingSystem: "latn",
  }).format(new Date(time));
}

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

/** Teams below the minimum show "Not enough data", never a bar of 0. */
export function teamRows(rows: OverviewStats["by_team"]) {
  return rows.map((row) => ({
    ...row,
    rate: row.enough_data && row.pass_rate !== null ? row.pass_rate : null,
  }));
}

export const bandLabel = (lang: OverviewLang, band: { from: number; to: number }) =>
  `${formatNumber(lang, band.from)}–${formatNumber(lang, band.to)}`;

/**
 * Pass rate and average rest on few results: say how many, the way the team
 * chart's minimum does ("Based on 2 results"). Null when there are enough.
 */
export function smallSampleNote(t: OverviewStrings, taken: number | null, minimum: number) {
  if (taken === null || taken <= 0 || taken >= minimum) return null;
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
