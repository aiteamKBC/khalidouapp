// Spec 019 part C: the Candidates list (contracts.md section 7). URL state and
// API params. Pure; tested in results-list.test.ts.

import type { CandidateListStatus } from "./candidates.ts";
import type { PageFilters } from "./exports.ts";
import {
  cleanSearch,
  compact,
  pageOrNothing,
  parseRange,
  uuidOrNothing,
  type SortDirection,
} from "./list-search.ts";

export type CandidateSort = "created_at" | "name" | "interview_date" | "expires_at";

export const CANDIDATE_SORTS: readonly CandidateSort[] = [
  "created_at",
  "name",
  "interview_date",
  "expires_at",
];
export const CANDIDATE_STATUSES: readonly CandidateListStatus[] = [
  "open",
  "hired",
  "not_hired",
  "all",
];
export const DEFAULT_CANDIDATE_STATUS: CandidateListStatus = "open";
export const DEFAULT_CANDIDATE_SORT: CandidateSort = "created_at";

/** URL search of /assessments/candidates (contracts.md section 7). */
export type CandidatesSearch = {
  q?: string;
  status?: CandidateListStatus;
  team?: string;
  from?: string;
  to?: string;
  sort?: CandidateSort;
  dir?: SortDirection;
  page?: number;
};

const isSort = (value: unknown): value is CandidateSort =>
  CANDIDATE_SORTS.includes(value as CandidateSort);
const isStatus = (value: unknown): value is CandidateListStatus =>
  CANDIDATE_STATUSES.includes(value as CandidateListStatus);

/** Route validateSearch: invalid values drop; "open" and the default sort are left out. */
export function parseCandidatesSearch(raw: Record<string, unknown>): CandidatesSearch {
  return compact<CandidatesSearch>({
    q: cleanSearch(raw.q) ?? cleanSearch(raw.search),
    status:
      isStatus(raw.status) && raw.status !== DEFAULT_CANDIDATE_STATUS ? raw.status : undefined,
    team: uuidOrNothing(raw.team),
    ...parseRange(raw.from, raw.to),
    sort: isSort(raw.sort) && raw.sort !== DEFAULT_CANDIDATE_SORT ? raw.sort : undefined,
    dir: raw.dir === "asc" ? "asc" : undefined,
    page: pageOrNothing(raw.page),
  });
}

export const candidateSort = (search: CandidatesSearch) => ({
  sort: search.sort ?? DEFAULT_CANDIDATE_SORT,
  dir: search.dir ?? ("desc" as SortDirection),
});

/** Names start A to Z; dates start newest (latest) first. */
export const candidateFirstDirection = (column: CandidateSort): SortDirection =>
  column === "name" ? "asc" : "desc";

export function withCandidateSort(
  search: CandidatesSearch,
  next: { sort: CandidateSort; dir: SortDirection },
): CandidatesSearch {
  return compact<CandidatesSearch>({
    ...search,
    sort: next.sort === DEFAULT_CANDIDATE_SORT ? undefined : next.sort,
    dir: next.dir === "desc" ? undefined : next.dir,
    page: undefined,
  });
}

export type CandidateFilterKey = "q" | "status" | "team" | "from" | "to";
export const CANDIDATE_FILTER_KEYS: readonly CandidateFilterKey[] = [
  "q",
  "status",
  "team",
  "from",
  "to",
];

export const activeCandidateFilters = (search: CandidatesSearch): CandidateFilterKey[] =>
  CANDIDATE_FILTER_KEYS.filter((key) => search[key] !== undefined);

/** The filters as one value: ticked rows are cleared when it changes. */
/** As resultFilterKey: searching keeps ticks (pick people one by one); other filters clear them. */
export const candidateFilterKey = (search: CandidatesSearch) =>
  JSON.stringify(
    CANDIDATE_FILTER_KEYS.filter((key) => key !== "q").map((key) => search[key] ?? null),
  );

export const withCandidateFilters = (
  search: CandidatesSearch,
  patch: Partial<Pick<CandidatesSearch, CandidateFilterKey>>,
): CandidatesSearch => {
  const next = { ...search, ...patch, page: undefined };
  if (next.status === DEFAULT_CANDIDATE_STATUS) next.status = undefined;
  return compact<CandidatesSearch>(next);
};

export const resetCandidateFilters = (search: CandidatesSearch): CandidatesSearch =>
  compact<CandidatesSearch>({ sort: search.sort, dir: search.dir });

export type CandidatesParams = {
  status: CandidateListStatus;
  search?: string;
  team_id?: string;
  date_from?: string;
  date_to?: string;
  sort: CandidateSort;
  direction: SortDirection;
  page: number;
};

export function candidatesParams(search: CandidatesSearch): CandidatesParams {
  const { sort, dir } = candidateSort(search);
  return compact<CandidatesParams>({
    status: search.status ?? DEFAULT_CANDIDATE_STATUS,
    search: search.q,
    team_id: search.team,
    date_from: search.from,
    date_to: search.to,
    sort,
    direction: dir,
    page: search.page ?? 1,
  });
}

/**
 * What the 018 candidate export takes from this list: the applied team only.
 * Status, the search (which also matches e-mail and position) and the created
 * dates mean something else in the export, so they narrow the list only.
 */
export const candidatesExportFilters = (search: CandidatesSearch): PageFilters =>
  compact<PageFilters>({ teamId: search.team });

/** True when list filters are in use that the export does not apply (the default "open" counts). */
export const candidatesExportIgnores = (search: CandidatesSearch) =>
  Boolean(search.q || search.status !== "all" || search.from || search.to);
