// Spec 020 part 4: the Employees list (specs/020-choices-and-remark/contracts.md
// section 4). URL state, the API params and the export scope all come from the
// same search, so the table and the 018 export cover the same people. Pure;
// tested in employees-list.test.ts.

import type { Iso, Uuid } from "./contracts";
import type { ExamDeviceInfo } from "./own-device.ts";
import type { PageFilters } from "./exports.ts";
import {
  cleanSearch,
  compact,
  pageOrNothing,
  parseRange,
  uuidOrNothing,
  type SortDirection,
} from "./list-search.ts";

export type EmployeeStatus = "waiting" | "all_done" | "never";
export type EmployeeSort = "name" | "team" | "done" | "average" | "last_exam";

export const EMPLOYEE_STATUSES: readonly EmployeeStatus[] = ["waiting", "all_done", "never"];
export const EMPLOYEE_SORTS: readonly EmployeeSort[] = [
  "name",
  "team",
  "done",
  "average",
  "last_exam",
];
export const DEFAULT_EMPLOYEE_SORT: EmployeeSort = "name";
export const DEFAULT_EMPLOYEE_DIRECTION: SortDirection = "asc";
/** Rows per page (as Results and Candidates). */
export const EMPLOYEES_PAGE_SIZE = 25;

/** One row of GET /assessments/employees. */
export type EmployeeRow = {
  employee_id: Uuid;
  name: string;
  team: { id: Uuid; name: string } | null;
  job_title: string | null;
  exams_done: number;
  exams_total: number;
  passed: number;
  average_score: number | null;
  last_exam_at: Iso | null;
  waiting: number;
  /** Spec 022: the computer his own-device exams open on; null = none. */
  assigned_device?: { name: string; agent_version: string } | null;
  /** Spec 022: how his exam device is decided ("unchosen" = HR has to mark one). */
  exam_device?: ExamDeviceInfo;
};

/** The one exam device filter: several active computers, none marked yet. */
export type ExamDeviceFilter = "unchosen";
export const isExamDeviceFilter = (value: unknown): value is ExamDeviceFilter =>
  value === "unchosen";

/** URL search of /assessments/employees. */
export type EmployeesSearch = {
  q?: string;
  team?: string;
  test?: string;
  status?: EmployeeStatus;
  from?: string;
  to?: string;
  /** Spec 022: only people whose exam device HR still has to choose. */
  exam?: ExamDeviceFilter;
  sort?: EmployeeSort;
  dir?: SortDirection;
  page?: number;
  person?: string;
};

const isSort = (value: unknown): value is EmployeeSort =>
  EMPLOYEE_SORTS.includes(value as EmployeeSort);
export const isEmployeeStatus = (value: unknown): value is EmployeeStatus =>
  EMPLOYEE_STATUSES.includes(value as EmployeeStatus);

/** Route validateSearch: only well-formed values; defaults left out of the URL. */
export function parseEmployeesSearch(raw: Record<string, unknown>): EmployeesSearch {
  const sort = isSort(raw.sort) && raw.sort !== DEFAULT_EMPLOYEE_SORT ? raw.sort : undefined;
  return compact<EmployeesSearch>({
    q: cleanSearch(raw.q),
    team: uuidOrNothing(raw.team),
    test: uuidOrNothing(raw.test),
    status: isEmployeeStatus(raw.status) ? raw.status : undefined,
    ...parseRange(raw.from, raw.to),
    exam: isExamDeviceFilter(raw.exam) ? raw.exam : undefined,
    sort,
    dir: raw.dir === "asc" || raw.dir === "desc" ? raw.dir : undefined,
    page: pageOrNothing(raw.page),
    person: uuidOrNothing(raw.person),
  });
}

/** Names and teams start A to Z; counts, averages and dates start highest or newest. */
export const employeeFirstDirection = (column: EmployeeSort): SortDirection =>
  column === "name" || column === "team" ? "asc" : "desc";

export const employeeSort = (search: EmployeesSearch) => {
  const sort = search.sort ?? DEFAULT_EMPLOYEE_SORT;
  return { sort, dir: search.dir ?? employeeFirstDirection(sort) };
};

/** Writes a sort into the search (its natural direction left out) and goes back to page 1. */
export function withEmployeeSort(
  search: EmployeesSearch,
  next: { sort: EmployeeSort; dir: SortDirection },
): EmployeesSearch {
  return compact<EmployeesSearch>({
    ...search,
    sort: next.sort === DEFAULT_EMPLOYEE_SORT ? undefined : next.sort,
    dir: next.dir === employeeFirstDirection(next.sort) ? undefined : next.dir,
    page: undefined,
  });
}

export type EmployeeFilterKey = "q" | "team" | "test" | "status" | "from" | "to" | "exam";
export const EMPLOYEE_FILTER_KEYS: readonly EmployeeFilterKey[] = [
  "q",
  "team",
  "test",
  "status",
  "from",
  "to",
  "exam",
];

/**
 * The filters the 018 export understands. The exam device filter is a list
 * view only: the export endpoint does not take it (see employeesExportFilters).
 */
export const exportableEmployeeFilters = (search: EmployeesSearch): EmployeeFilterKey[] =>
  activeEmployeeFilters(search).filter((key) => key !== "exam");

export const activeEmployeeFilters = (search: EmployeesSearch): EmployeeFilterKey[] =>
  EMPLOYEE_FILTER_KEYS.filter((key) => search[key] !== undefined);

/**
 * The filters as one value: ticked rows are cleared when it changes. The name
 * search is left out on purpose (HR ticks people one search at a time).
 */
export const employeeFilterKey = (search: EmployeesSearch) =>
  JSON.stringify(
    EMPLOYEE_FILTER_KEYS.filter((key) => key !== "q").map((key) => search[key] ?? null),
  );

/** Changes filters: the page goes back to 1; sort and the open person stay. */
export const withEmployeeFilters = (
  search: EmployeesSearch,
  patch: Partial<Pick<EmployeesSearch, EmployeeFilterKey>>,
): EmployeesSearch => compact<EmployeesSearch>({ ...search, ...patch, page: undefined });

/** "Reset filters": every filter goes; the sort stays. */
export const resetEmployeeFilters = (search: EmployeesSearch): EmployeesSearch =>
  compact<EmployeesSearch>({ sort: search.sort, dir: search.dir });

// ---- API params (GET /assessments/employees) --------------------------------------

export type EmployeesParams = {
  search?: string;
  team_id?: string;
  status?: EmployeeStatus;
  instrument_id?: string;
  date_from?: string;
  date_to?: string;
  exam_device?: ExamDeviceFilter;
  sort: EmployeeSort;
  direction: SortDirection;
  page: number;
  page_size: number;
};

export function employeesParams(search: EmployeesSearch): EmployeesParams {
  const { sort, dir } = employeeSort(search);
  return compact<EmployeesParams>({
    search: search.q,
    team_id: search.team,
    status: search.status,
    instrument_id: search.test,
    date_from: search.from,
    date_to: search.to,
    exam_device: search.exam,
    sort,
    direction: dir,
    page: search.page ?? 1,
    page_size: EMPLOYEES_PAGE_SIZE,
  });
}

// ---- export scope (spec 018 dialog, source "employees") --------------------------

/** The page's filters as the export dialog takes them (the server resolves the people). */
export function employeesExportFilters(search: EmployeesSearch): PageFilters {
  return compact<PageFilters>({
    teamId: search.team,
    instrumentId: search.test,
    dateFrom: search.from,
    dateTo: search.to,
    status: search.status,
    search: search.q,
  });
}

// ---- cells -------------------------------------------------------------------------

/** "3 of 5", or null for a dash when nothing was given or taken. */
export function examsDone(row: Pick<EmployeeRow, "exams_done" | "exams_total">) {
  if (row.exams_total === 0) return null;
  return { done: row.exams_done, total: row.exams_total };
}

/** True when the person has no released exam in the chosen period. */
export const neverAssessed = (row: Pick<EmployeeRow, "exams_done">) => row.exams_done === 0;

// ---- Overview link ("Employees assessed: N of M") --------------------------------

/** The Employees list of people not assessed in the Overview's period and team. */
export function notAssessedSearch(input: {
  from: string;
  to: string;
  team?: string;
}): EmployeesSearch {
  return compact<EmployeesSearch>({
    status: "never",
    team: uuidOrNothing(input.team),
    ...parseRange(input.from, input.to),
  });
}
