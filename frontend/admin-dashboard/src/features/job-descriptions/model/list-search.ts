// Spec 022: URL state of People > Job descriptions. Filters, the "Not
// responded" view and the page live in the URL; the table, the CSV export and
// the bulk actions read the same search. Pure; tested in job-descriptions.test.ts.

import {
  cleanSearch,
  compact,
  pageOrNothing,
  uuidOrNothing,
} from "../../assessments/model/list-search.ts";
import { FILTER_STATES } from "./states.ts";
import type { FilterState } from "./types";

export const JD_PAGE_SIZE = 25;
export const MAX_DEPARTMENT = 200;

export type JdView = "not_responded";

export type JdSearch = {
  q?: string;
  state?: FilterState;
  department?: string;
  team?: string;
  view?: JdView;
  page?: number;
};

export type JdFilterKey = "q" | "state" | "department" | "team";
export const JD_FILTER_KEYS: readonly JdFilterKey[] = ["q", "state", "department", "team"];

const isState = (value: unknown): value is FilterState =>
  FILTER_STATES.includes(value as FilterState);

function departmentOrNothing(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim().replace(/\s+/g, " ").slice(0, MAX_DEPARTMENT).trim();
  return clean || undefined;
}

/** Route validateSearch: well-formed values only; the "Not responded" view drops `state`. */
export function parseJdSearch(raw: Record<string, unknown>): JdSearch {
  const view = raw.view === "not_responded" ? "not_responded" : undefined;
  return compact<JdSearch>({
    q: cleanSearch(raw.q),
    state: view ? undefined : isState(raw.state) ? raw.state : undefined,
    department: departmentOrNothing(raw.department),
    team: uuidOrNothing(raw.team),
    view,
    page: pageOrNothing(raw.page),
  });
}

export const activeJdFilters = (search: JdSearch): JdFilterKey[] =>
  JD_FILTER_KEYS.filter((key) => search[key] !== undefined);

/** Changing a filter goes back to page 1; the view stays. */
export const withJdFilters = (
  search: JdSearch,
  patch: Partial<Pick<JdSearch, JdFilterKey>>,
): JdSearch => compact<JdSearch>({ ...search, ...patch, page: undefined });

/** Choosing a state chip leaves the "Not responded" view. */
export const withJdState = (search: JdSearch, state: FilterState | undefined): JdSearch =>
  compact<JdSearch>({ ...search, state, view: undefined, page: undefined });

export const withJdView = (search: JdSearch, view: JdView | undefined): JdSearch =>
  compact<JdSearch>({ ...search, view, state: undefined, page: undefined });

/** "Reset filters": every filter goes; the view stays. */
export const resetJdFilters = (search: JdSearch): JdSearch =>
  compact<JdSearch>({ view: search.view });

/** The filters as one value: ticked rows are cleared when it changes. */
export const jdFilterKey = (search: JdSearch) =>
  JSON.stringify([
    search.state ?? null,
    search.department ?? null,
    search.team ?? null,
    search.view ?? null,
  ]);

export type JdParams = {
  q?: string;
  state?: FilterState;
  department?: string;
  team_id?: string;
  /** Waiting rows only, the longest wait first (the server sorts). */
  not_responded?: true;
  page: number;
  page_size: number;
};

/** GET /job-descriptions params. "Not responded" = waiting, longest wait first. */
export function jdParams(search: JdSearch): JdParams {
  const notResponded = search.view === "not_responded";
  return compact<JdParams>({
    q: search.q,
    state: notResponded ? "waiting" : search.state,
    department: search.department,
    team_id: search.team,
    not_responded: notResponded ? true : undefined,
    page: search.page ?? 1,
    page_size: JD_PAGE_SIZE,
  });
}

/** GET /job-descriptions/export.csv params: the same filters, every page. */
export function jdExportParams(search: JdSearch) {
  const { page: _page, page_size: _size, not_responded: _waiting, ...filters } = jdParams(search);
  return filters;
}
