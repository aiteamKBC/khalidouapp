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

/** Company time zone (lib/company-date.ts); the server counts days in it too. */
export const COMPANY_TIME_ZONE = "Africa/Cairo";
export const DEFAULT_PERIOD_DAYS = 30;
export const WIDE_PERIOD_DAYS = 90;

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

/** Today's date in the company time zone. */
export function companyToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** Inclusive day count from ``from`` to ``to``. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** The last ``days`` days ending today (inclusive), as the server's default. */
export function defaultPeriod(now: Date = new Date(), days = DEFAULT_PERIOD_DAYS) {
  const to = companyToday(now);
  return { from: addDays(to, -(days - 1)), to };
}

// ---- URL state (contracts.md section 3) -----------------------------------------

export type OverviewSearch = {
  from?: string;
  to?: string;
  team?: string;
  type?: PersonType;
};

/**
 * Route validateSearch: keeps only well-formed values. A date range must have
 * both ends in order; otherwise both drop and the default period applies.
 */
export function parseOverviewSearch(raw: Record<string, unknown>): OverviewSearch {
  const result: OverviewSearch = {};
  if (isDay(raw.from) && isDay(raw.to) && raw.from <= raw.to) {
    result.from = raw.from;
    result.to = raw.to;
  }
  if (typeof raw.team === "string" && UUID.test(raw.team)) result.team = raw.team.toLowerCase();
  if (raw.type === "employee" || raw.type === "candidate") result.type = raw.type;
  return result;
}

export type OverviewFilters = {
  date_from: string;
  date_to: string;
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
  now: Date = new Date(),
): OverviewFilters {
  const period =
    search.from && search.to ? { from: search.from, to: search.to } : defaultPeriod(now);
  const filters: OverviewFilters = { date_from: period.from, date_to: period.to };
  if (search.team && (!options.leaderTeamIds || options.leaderTeamIds.includes(search.team)))
    filters.team_id = search.team;
  if (search.type && (options.canSeeCandidates || search.type === "employee"))
    filters.person_type = search.type;
  return filters;
}

export const hasActiveFilters = (search: OverviewSearch) =>
  Boolean(search.from || search.to || search.team || search.type);

/** "last 30 days" for the default period, otherwise the two dates. */
export function periodPhrase(t: OverviewStrings, filters: OverviewFilters, now: Date = new Date()) {
  const fallback = defaultPeriod(now);
  if (filters.date_from === fallback.from && filters.date_to === fallback.to)
    return t.filters.lastDays(DEFAULT_PERIOD_DAYS);
  return t.filters.range(formatDay(t.lang, filters.date_from), formatDay(t.lang, filters.date_to));
}

// ---- tile links (contracts.md section 3) ----------------------------------------

export type TileKey =
  "exams_taken" | "pass_rate" | "average_score" | "waiting_marking" | "candidates_in_progress";

export type OverviewLink = { to: string; search?: Record<string, string> };

/** Where each tile goes. Results links carry the page's filters. */
export function tileLink(key: TileKey, filters: OverviewFilters): OverviewLink {
  if (key === "waiting_marking") return { to: "/assessments/marking" };
  if (key === "candidates_in_progress") return { to: "/assessments/candidates" };
  const search: Record<string, string> = { from: filters.date_from, to: filters.date_to };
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

/** A timestamp as a company-time day. */
export function formatInstant(lang: OverviewLang, iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  return new Intl.DateTimeFormat(locale(lang), {
    timeZone: COMPANY_TIME_ZONE,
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

export const hasAnyResults = (stats: OverviewStats) =>
  (stats.tiles.exams_taken.value ?? 0) > 0 || stats.recent.length > 0;
