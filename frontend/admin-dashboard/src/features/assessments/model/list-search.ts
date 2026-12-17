// Spec 019 part C: helpers shared by the Results and Candidates lists (URL
// search parsing, sorting, dates). Pure: no I/O, no framework; tested in
// results-list.test.ts.

export type SortDirection = "asc" | "desc";

/** Longest date range the server accepts (a longer one is refused with 400). */
export const MAX_RANGE_DAYS = 366;
/** Longest name search the server accepts. */
export const MAX_SEARCH = 120;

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

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

/** A UUID in lower case, or undefined. */
export const uuidOrNothing = (value: unknown) => (isUuid(value) ? value.toLowerCase() : undefined);

/** Inclusive day count from ``from`` to ``to``. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/**
 * A search term from the URL: trimmed, inner spaces collapsed, at most
 * MAX_SEARCH characters; undefined when empty or not text.
 */
export function cleanSearch(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim().replace(/\s+/g, " ").slice(0, MAX_SEARCH).trim();
  return clean ? clean : undefined;
}

/** A page number from the URL: a whole number of at least 2 (1 is the default, left out). */
export function pageOrNothing(value: unknown): number | undefined {
  const number =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(number) && number > 1 && number <= 100_000 ? number : undefined;
}

/**
 * A date range from the URL. Either end may be missing. Both ends must be real
 * days, in order and at most MAX_RANGE_DAYS apart; otherwise the bad part drops.
 */
export function parseRange(from: unknown, to: unknown): { from?: string; to?: string } {
  const start = isDay(from) ? from : undefined;
  const end = isDay(to) ? to : undefined;
  if (start && end && (start > end || daysBetween(start, end) > MAX_RANGE_DAYS)) return {};
  return { ...(start ? { from: start } : {}), ...(end ? { to: end } : {}) };
}

/**
 * Keeps a range valid after one end changed: the other end moves so the start
 * is not after the end and the range is at most MAX_RANGE_DAYS long.
 */
export function clampRange(
  from: string | undefined,
  to: string | undefined,
  changed: "from" | "to",
): { from?: string; to?: string } {
  let start = from;
  let end = to;
  if (start && end) {
    if (start > end) {
      if (changed === "from") end = start;
      else start = end;
    }
    if (daysBetween(start, end) > MAX_RANGE_DAYS) {
      if (changed === "from") end = addDays(start, MAX_RANGE_DAYS - 1);
      else start = addDays(end, -(MAX_RANGE_DAYS - 1));
    }
  }
  return { ...(start ? { from: start } : {}), ...(end ? { to: end } : {}) };
}

/**
 * Clicking a column header: a new column starts in its natural direction
 * (names and tests A to Z, dates and scores newest or highest first); the same
 * column flips.
 */
export function nextSort<K extends string>(
  current: { sort: K; dir: SortDirection },
  column: K,
  firstDirection: (column: K) => SortDirection,
): { sort: K; dir: SortDirection } {
  if (current.sort === column) return { sort: column, dir: current.dir === "asc" ? "desc" : "asc" };
  return { sort: column, dir: firstDirection(column) };
}

/** aria-sort for a header. */
export const ariaSort = <K extends string>(
  current: { sort: K; dir: SortDirection },
  column: K,
): "ascending" | "descending" | "none" =>
  current.sort === column ? (current.dir === "asc" ? "ascending" : "descending") : "none";

/** A timestamp or YYYY-MM-DD as day/month/year with Latin digits ("15/12/2026"). */
export function formatDayNumeric(value: string | null | undefined): string {
  if (!value) return "—";
  if (isDay(value)) {
    const [year, month, day] = value.split("-");
    return `${day}/${month}/${year}`;
  }
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "—";
  const date = new Date(time);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** A timestamp as day/month/year and 24-hour time, viewer's zone ("16/12/2026 22:30"). */
export function formatDayTime(value: string | null | undefined): string {
  if (!value) return "—";
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "—";
  const date = new Date(time);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${formatDayNumeric(value)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export type ScoreBar = {
  /** Fill width, 0 to 100 (% of the 0–10 track). */
  fill: number;
  /** Pass-mark tick position, 0 to 100, or null without a pass mark. */
  tick: number | null;
  tone: "pass" | "bad" | "plain";
};

/** A small score bar: fill to the score on a 0–10 track, tick at the pass mark. */
export function scoreBar(
  score: number | null | undefined,
  passMark: number | null | undefined,
): ScoreBar | null {
  if (score === null || score === undefined || !Number.isFinite(score)) return null;
  const share = (value: number) => Math.min(100, Math.max(0, (value / 10) * 100));
  const mark =
    passMark === null || passMark === undefined || !Number.isFinite(passMark) ? null : passMark;
  return {
    fill: share(score),
    tick: mark === null ? null : share(mark),
    tone: mark === null ? "plain" : score >= mark ? "pass" : "bad",
  };
}

/** Drops undefined keys so the URL stays short and equal searches compare equal. */
export function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== ""),
  ) as T;
}
