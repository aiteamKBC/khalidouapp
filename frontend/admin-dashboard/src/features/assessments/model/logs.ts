// Spec 021 part 3: Assessments > Logs (specs/021-exam-rules-and-logs/contracts.md
// section 3). URL state, the API params and the CSV download all come from the
// same search, so the table and the file cover the same rows. Pure; tested in
// logs.test.ts.

import type { Iso, Uuid } from "./contracts";
import { cleanSearch, compact, pageOrNothing, parseRange, uuidOrNothing } from "./list-search.ts";

export type LogTab = "activity" | "errors" | "reports";
export type LogKind = "activity" | "error";
export type ReportStatus = "open" | "looking" | "resolved";
export type ProblemType =
  "page_not_loading" | "cannot_answer" | "picture_missing" | "timer_wrong" | "other";
export type ProblemWhere = "exam" | "exam_list" | "player";

export const LOG_TABS: readonly LogTab[] = ["activity", "errors", "reports"];
export const DEFAULT_LOG_TAB: LogTab = "activity";
export const REPORT_STATUSES: readonly ReportStatus[] = ["open", "looking", "resolved"];
export const PROBLEM_TYPES: readonly ProblemType[] = [
  "page_not_loading",
  "cannot_answer",
  "picture_missing",
  "timer_wrong",
  "other",
];
/** Rows per page (as the other 019/020 lists). */
export const LOGS_PAGE_SIZE = 25;

/** The server's activity event types (services/assessment_log.py), in filter order. */
export const ACTIVITY_TYPES = [
  "exam_sign_in",
  "code_revealed",
  "code_entered",
  "exam_list_opened",
  "exam_started",
  "exit_rule_acknowledged",
  "exam_exit",
  "answers_saved",
  "session_taken_over",
  "exam_submitted",
  "marking_started",
  "marking_finished",
  "result_released",
  "result_corrected",
  "result_remarked",
  "attempt_reset",
  "exit_exemption_set",
  "assignment_created",
  "assignment_removed",
  "request_made",
  "request_approved",
  "request_refused",
  "problem_reported",
  "own_device_ticket_issued",
  "own_device_session_started",
] as const;
export const ERROR_TYPES = [
  "save_failed",
  "session_invalid",
  "code_wrong",
  "lockout",
  "ai_marking_failed",
  "ai_summary_failed",
  "import_failed",
  "export_failed",
  "server_error",
  "client_error",
  "own_device_ticket_refused",
  "own_device_window_mismatch",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type ErrorType = (typeof ERROR_TYPES)[number];
export type EventType = ActivityType | ErrorType;

export type LogPerson = { id: Uuid; name: string; type: "employee" | "candidate" };
export type LogTest = { id: Uuid; code: string; title: string };
export type LogAdmin = { id: Uuid; name: string };

/** One row of GET /assessments/logs/events (grouped errors add count/first/last). */
export type LogEvent = {
  id: Uuid;
  occurred_at: Iso;
  kind: LogKind;
  event_type: string;
  summary: string;
  person: LogPerson | null;
  test: LogTest | null;
  attempt_id: Uuid | null;
  admin: LogAdmin | null;
  details: Record<string, unknown>;
  group_key: string | null;
  count?: number;
  first_at?: Iso;
  last_at?: Iso;
};

/**
 * `meta.range` of GET /assessments/logs/events: the days the list covers.
 * With no dates (and no attempt) the server uses the last 30 company days.
 */
export type LogRange = { date_from: string | null; date_to: string | null; default_range: boolean };

/** The server's default days, when it chose them (shown in the date filter). */
export function defaultRangeOf(meta: unknown): { from: string; to: string } | null {
  const range = (meta as { range?: Partial<LogRange> } | null | undefined)?.range;
  if (!range || range.default_range !== true) return null;
  if (typeof range.date_from !== "string" || typeof range.date_to !== "string") return null;
  return { from: range.date_from, to: range.date_to };
}

/** One row of GET /assessments/logs/reports. */
export type ProblemReport = {
  id: Uuid;
  created_at: Iso;
  where: ProblemWhere;
  problem_type: ProblemType;
  message: string;
  context: Record<string, unknown>;
  status: ReportStatus;
  note: string;
  handled_by: LogAdmin | null;
  handled_at: Iso | null;
  person: LogPerson | null;
  test: LogTest | null;
  attempt_id: Uuid | null;
};

export type TimelineItem = (LogEvent & { at: Iso }) | (ProblemReport & { at: Iso; kind: "report" });
export type Timeline = {
  attempt_id: Uuid;
  person: LogPerson | null;
  items: TimelineItem[];
  truncated: boolean;
};

/** URL search of /assessments/logs. */
export type LogsSearch = {
  tab?: LogTab;
  q?: string;
  person?: string;
  test?: string;
  attempt?: string;
  type?: string;
  status?: ReportStatus;
  from?: string;
  to?: string;
  /** Errors tab: one row per entry instead of grouped repeats. */
  flat?: true;
  page?: number;
  /** The attempt whose log is open in the timeline dialog. */
  timeline?: string;
};

export const isLogTab = (value: unknown): value is LogTab => LOG_TABS.includes(value as LogTab);
export const isReportStatus = (value: unknown): value is ReportStatus =>
  REPORT_STATUSES.includes(value as ReportStatus);

export const tabOf = (search: LogsSearch): LogTab => search.tab ?? DEFAULT_LOG_TAB;
export const kindOf = (tab: LogTab): LogKind | null =>
  tab === "activity" ? "activity" : tab === "errors" ? "error" : null;

/** Event types the filter offers on this tab (none on reports). */
export function typesFor(tab: LogTab): readonly string[] {
  if (tab === "activity") return ACTIVITY_TYPES;
  if (tab === "errors") return ERROR_TYPES;
  return [];
}

/** Route validateSearch: only well-formed values; defaults left out of the URL. */
export function parseLogsSearch(raw: Record<string, unknown>): LogsSearch {
  const tab = isLogTab(raw.tab) && raw.tab !== DEFAULT_LOG_TAB ? raw.tab : undefined;
  const current = tab ?? DEFAULT_LOG_TAB;
  const type =
    typeof raw.type === "string" && typesFor(current).includes(raw.type) ? raw.type : undefined;
  const flat = raw.flat === true || raw.flat === "1" || raw.flat === 1 || raw.flat === "true";
  return compact<LogsSearch>({
    tab,
    q: cleanSearch(raw.q),
    person: uuidOrNothing(raw.person),
    test: uuidOrNothing(raw.test),
    attempt: uuidOrNothing(raw.attempt),
    type,
    status: current === "reports" && isReportStatus(raw.status) ? raw.status : undefined,
    ...parseRange(raw.from, raw.to),
    flat: current === "errors" && flat ? true : undefined,
    page: pageOrNothing(raw.page),
    timeline: uuidOrNothing(raw.timeline),
  });
}

export type LogFilterKey = "q" | "person" | "test" | "attempt" | "type" | "status" | "from" | "to";
export const LOG_FILTER_KEYS: readonly LogFilterKey[] = [
  "q",
  "person",
  "test",
  "attempt",
  "type",
  "status",
  "from",
  "to",
];

export const activeLogFilters = (search: LogsSearch): LogFilterKey[] =>
  LOG_FILTER_KEYS.filter((key) => search[key] !== undefined);

/** Changes filters: the page goes back to 1; the tab stays. */
export const withLogFilters = (
  search: LogsSearch,
  patch: Partial<Pick<LogsSearch, LogFilterKey>>,
): LogsSearch => compact<LogsSearch>({ ...search, ...patch, page: undefined });

/** "Reset filters": every filter goes; the tab and the grouping stay. */
export const resetLogFilters = (search: LogsSearch): LogsSearch =>
  compact<LogsSearch>({ tab: search.tab, flat: search.flat });

/**
 * Another tab: the shared filters stay (person, test, attempt, dates, text);
 * the type (tab-specific), status (reports only), grouping and page go.
 */
export function withTab(search: LogsSearch, tab: LogTab): LogsSearch {
  return compact<LogsSearch>({
    ...search,
    tab: tab === DEFAULT_LOG_TAB ? undefined : tab,
    type: undefined,
    status: undefined,
    flat: undefined,
    page: undefined,
  });
}

// ---- API params --------------------------------------------------------------------

export type LogsParams = {
  kind?: LogKind;
  grouped?: "true" | "false";
  employee_id?: string;
  instrument_id?: string;
  attempt_id?: string;
  event_type?: string;
  status?: ReportStatus;
  date_from?: string;
  date_to?: string;
  search?: string;
  page?: number;
  page_size?: number;
};

function filterParams(search: LogsSearch): LogsParams {
  const tab = tabOf(search);
  const kind = kindOf(tab);
  return compact<LogsParams>({
    kind: kind ?? undefined,
    grouped: tab === "errors" ? (search.flat ? "false" : "true") : undefined,
    employee_id: search.person,
    instrument_id: search.test,
    attempt_id: search.attempt,
    event_type: kind ? search.type : undefined,
    status: tab === "reports" ? search.status : undefined,
    date_from: search.from,
    date_to: search.to,
    search: search.q,
  });
}

/** GET params for the current page of the current tab. */
export const logsParams = (search: LogsSearch): LogsParams => ({
  ...filterParams(search),
  page: search.page ?? 1,
  page_size: LOGS_PAGE_SIZE,
});

/** The list path of the current tab. */
export const listPath = (search: LogsSearch) =>
  tabOf(search) === "reports" ? "/assessments/logs/reports" : "/assessments/logs/events";

/** The CSV of the current filter (every page, no paging). */
export function csvRequest(search: LogsSearch): { path: string; params: LogsParams } {
  const reports = tabOf(search) === "reports";
  return {
    path: reports ? "/assessments/logs/reports.csv" : "/assessments/logs/events.csv",
    params: filterParams(search),
  };
}

export const csvFallbackName = (search: LogsSearch) => `assessment-logs-${tabOf(search)}.csv`;

// ---- cells ---------------------------------------------------------------------------

/** Technical detail as label/value lines, in a stable order (never answers: the server never sends them). */
export function detailLines(details: Record<string, unknown> | null | undefined) {
  return Object.entries(details ?? {})
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({
      key,
      value: typeof value === "object" ? JSON.stringify(value) : String(value),
    }));
}

/** "Shown N times" only for a grouped row that repeats. */
export const repeatCount = (row: Pick<LogEvent, "count">) =>
  typeof row.count === "number" && row.count > 1 ? row.count : null;

/** The report's attached context, the client errors apart. */
export function contextLines(context: Record<string, unknown> | null | undefined) {
  const { client_errors: _errors, ...rest } = context ?? {};
  return detailLines(rest);
}

export function clientErrorsOf(context: Record<string, unknown> | null | undefined) {
  const errors = (context ?? {}).client_errors;
  return Array.isArray(errors) ? (errors as Record<string, unknown>[]) : [];
}

/** Sorts timeline items oldest first (the server already does; kept for merged pages). */
export const timelineOrder = <T extends { at: string; id: string }>(items: readonly T[]) =>
  [...items].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
