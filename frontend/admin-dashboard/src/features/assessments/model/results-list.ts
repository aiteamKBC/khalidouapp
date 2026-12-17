// Spec 019 part C: the Results list (contracts.md section 6). URL state,
// the API params and the export scope all come from the same search, so the
// table and the 018 export always cover the same filters. Pure; tested in
// results-list.test.ts.

import type { PageFilters, PersonType } from "./exports.ts";
import {
  cleanSearch,
  compact,
  pageOrNothing,
  parseRange,
  uuidOrNothing,
  type SortDirection,
} from "./list-search.ts";
import { parseSubmitReasonFilter, type SubmitReasonFilter } from "./exit-rule.ts";

export type ResultOutcome = "pass" | "not_yet";
export type ResultState = "released" | "awaiting_marking" | "held_for_review";
export type ResultSort = "submitted_at" | "name" | "test" | "score";

export const RESULT_SORTS: readonly ResultSort[] = ["submitted_at", "name", "test", "score"];
export const RESULT_STATES: readonly ResultState[] = [
  "released",
  "awaiting_marking",
  "held_for_review",
];
export const DEFAULT_RESULT_SORT: ResultSort = "submitted_at";
export const DEFAULT_DIRECTION: SortDirection = "desc";
/** Rows per page (same as the Candidates list). */
export const RESULTS_PAGE_SIZE = 25;

/** URL search of /assessments/results (contracts.md section 6). */
export type ResultsSearch = {
  q?: string;
  team?: string;
  test?: string;
  type?: PersonType;
  outcome?: ResultOutcome;
  state?: ResultState;
  /** Spec 021: only "forced" (force-submitted after leaving the exam page). */
  submit_reason?: SubmitReasonFilter;
  from?: string;
  to?: string;
  sort?: ResultSort;
  dir?: SortDirection;
  page?: number;
  person?: string;
  /** Legacy only: ?view=grid / ?tab=grid, which the route redirects to the team grid. */
  view?: "grid";
};

const isSort = (value: unknown): value is ResultSort => RESULT_SORTS.includes(value as ResultSort);
const isState = (value: unknown): value is ResultState =>
  RESULT_STATES.includes(value as ResultState);

/**
 * Route validateSearch: keeps only well-formed values (invalid ones drop to
 * the default). The default sort and direction are left out of the URL.
 * Legacy: ``search`` is read as ``q``; ``view=grid`` / ``tab=grid`` are kept
 * as ``view: "grid"`` so the route can redirect to the team grid.
 */
export function parseResultsSearch(raw: Record<string, unknown>): ResultsSearch {
  const sort = isSort(raw.sort) && raw.sort !== DEFAULT_RESULT_SORT ? raw.sort : undefined;
  const dir = raw.dir === "asc" ? "asc" : undefined;
  return compact<ResultsSearch>({
    q: cleanSearch(raw.q) ?? cleanSearch(raw.search),
    team: uuidOrNothing(raw.team),
    test: uuidOrNothing(raw.test),
    type: raw.type === "employee" || raw.type === "candidate" ? raw.type : undefined,
    outcome: raw.outcome === "pass" || raw.outcome === "not_yet" ? raw.outcome : undefined,
    state: isState(raw.state) ? raw.state : undefined,
    submit_reason: parseSubmitReasonFilter(raw.submit_reason),
    ...parseRange(raw.from, raw.to),
    sort,
    dir,
    page: pageOrNothing(raw.page),
    person: uuidOrNothing(raw.person),
    view: raw.view === "grid" || raw.tab === "grid" ? "grid" : undefined,
  });
}

export const resultSort = (search: ResultsSearch) => ({
  sort: search.sort ?? DEFAULT_RESULT_SORT,
  dir: search.dir ?? DEFAULT_DIRECTION,
});

/** Names and tests start A to Z; dates and scores start newest or highest. */
export const resultFirstDirection = (column: ResultSort): SortDirection =>
  column === "name" || column === "test" ? "asc" : "desc";

/** Writes a sort into the search (defaults left out) and goes back to page 1. */
export function withResultSort(
  search: ResultsSearch,
  next: { sort: ResultSort; dir: SortDirection },
): ResultsSearch {
  return compact<ResultsSearch>({
    ...search,
    sort: next.sort === DEFAULT_RESULT_SORT ? undefined : next.sort,
    dir: next.dir === DEFAULT_DIRECTION ? undefined : next.dir,
    page: undefined,
  });
}

export type ResultFilterKey =
  "q" | "team" | "test" | "type" | "outcome" | "state" | "submit_reason" | "from" | "to";

export const RESULT_FILTER_KEYS: readonly ResultFilterKey[] = [
  "q",
  "team",
  "test",
  "type",
  "outcome",
  "state",
  "submit_reason",
  "from",
  "to",
];

/** Who may filter by person type: HR with candidates switched on. */
export type ResultsViewer = { canSeeCandidates: boolean };

/** Filters in use, in bar order. Leaders' person type is ignored (they never see candidates). */
export function activeResultFilters(
  search: ResultsSearch,
  viewer: ResultsViewer,
): ResultFilterKey[] {
  return RESULT_FILTER_KEYS.filter(
    (key) => search[key] !== undefined && (key !== "type" || viewer.canSeeCandidates),
  );
}

/**
 * The filters as one value: ticked rows are cleared when it changes. The name
 * search is left out on purpose: HR picks people one by one by searching for
 * each and ticking them, so a new search keeps earlier ticks. A page or sort
 * change keeps them too; the open person is not a filter.
 */
export const resultFilterKey = (search: ResultsSearch) =>
  JSON.stringify(RESULT_FILTER_KEYS.filter((key) => key !== "q").map((key) => search[key] ?? null));

/** Changes filters: the page goes back to 1; sort and the open person stay. */
export const withResultFilters = (
  search: ResultsSearch,
  patch: Partial<Pick<ResultsSearch, ResultFilterKey>>,
): ResultsSearch => compact<ResultsSearch>({ ...search, ...patch, page: undefined });

/** "Reset filters": every filter goes; the sort stays. */
export const resetResultFilters = (search: ResultsSearch): ResultsSearch =>
  compact<ResultsSearch>({ sort: search.sort, dir: search.dir });

// ---- API params (GET /assessments/results) ---------------------------------------

export type ResultsParams = {
  search?: string;
  team_id?: string;
  instrument_id?: string;
  person_type?: PersonType;
  outcome?: ResultOutcome;
  state?: ResultState;
  submit_reason?: SubmitReasonFilter;
  date_from?: string;
  date_to?: string;
  sort: ResultSort;
  direction: SortDirection;
  page: number;
  page_size: number;
};

/** The list request. A leader never asks for candidates (the server answers 403). */
export function resultsParams(search: ResultsSearch, viewer: ResultsViewer): ResultsParams {
  const { sort, dir } = resultSort(search);
  return compact<ResultsParams>({
    search: search.q,
    team_id: search.team,
    instrument_id: search.test,
    person_type: viewer.canSeeCandidates || search.type === "employee" ? search.type : undefined,
    outcome: search.outcome,
    state: search.state,
    submit_reason: search.submit_reason,
    date_from: search.from,
    date_to: search.to,
    sort,
    direction: dir,
    page: search.page ?? 1,
    page_size: RESULTS_PAGE_SIZE,
  });
}

// ---- export scope (spec 018 dialog) -----------------------------------------------

/**
 * The page's filters as the 018 export dialog takes them: the same team, test,
 * type, outcome, dates and search as the table. ``state`` is not an export
 * filter: the export always covers released results only.
 */
export function resultsExportFilters(search: ResultsSearch, viewer: ResultsViewer): PageFilters {
  const params = resultsParams(search, viewer);
  return compact<PageFilters>({
    teamId: params.team_id,
    instrumentId: params.instrument_id,
    dateFrom: params.date_from,
    dateTo: params.date_to,
    personType: params.person_type,
    outcome: params.outcome,
    search: params.search,
  });
}

/** True when the table shows unreleased rows the export will leave out. */
export const exportSkipsState = (search: ResultsSearch) =>
  search.state !== undefined && search.state !== "released";
