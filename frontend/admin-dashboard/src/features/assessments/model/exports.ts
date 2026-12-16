// Spec 018: bulk export of assessment results (HR and general admin only; the
// server answers 403 to anyone else). Shapes follow
// specs/018-results-export/contracts.md. Pure types and helpers only (no I/O,
// no React), so they are tested in node.

import type { AssessmentAccess, Iso, Uuid } from "./contracts";

// ---- contract shapes ------------------------------------------------------------

/** Spec 020: "employees" is the Employees list (people resolved by the server). */
export type ExportSource = "results" | "candidates" | "employees";
export type ExportFormat = "xlsx" | "csv" | "pdf" | "zip";
export type ExportLanguage = "en" | "ar";
export type PersonType = "employee" | "candidate";
export type ExportOutcome = "pass" | "not_yet";

export type ExportFilters = {
  team_id: Uuid | null;
  instrument_id: Uuid | null;
  date_from: string | null; // YYYY-MM-DD
  date_to: string | null;
  person_type: PersonType | null;
  outcome: ExportOutcome | null;
  /** Spec 019: name contains (as the Results list). Left out when there is no search. */
  search?: string;
  /** Spec 020: the Employees list's status (source "employees" only). */
  status?: "waiting" | "all_done" | "never";
  /** Spec 022: "Several devices, none chosen" (source "employees" only). */
  exam_device?: "unchosen";
};

export type ExportScope = {
  source: ExportSource;
  /** Ticked people; null = everyone matching the filters. */
  people: Uuid[] | null;
  filters: ExportFilters;
};

export type ExportRequest = ExportScope & { format: ExportFormat; language: ExportLanguage };

export type ExportPreview = {
  people_count: number;
  attempt_count: number;
  /** A count, or the ids of the people with no AI summary yet. */
  missing_summaries: number | Uuid[];
  stale_summaries: number | Uuid[];
  /** Optional ids for "Generate missing summaries first" when the count is a number. */
  missing_summary_people?: Uuid[];
  sync: boolean;
};

export type ExportJobKind = "export" | "summaries";
export type ExportStatus = "queued" | "running" | "ready" | "failed" | "expired";

export type ExportJob = {
  id: Uuid;
  kind: ExportJobKind;
  format: ExportFormat | null;
  status: ExportStatus;
  progress_done: number;
  progress_total: number;
  people_count: number;
  attempt_count: number;
  row_count: number;
  file_name: string | null;
  error: string | null;
  created_at: Iso;
  finished_at: Iso | null;
  expires_at: Iso | null;
  download_ready: boolean;
};

// ---- limits (mirror the server settings; the server checks them again) ------------

/** Up to this many people are built in the request and download at once. */
export const SYNC_LIMIT = 25;
/** People per "Generate missing summaries" job. */
export const SUMMARY_LIMIT = 50;
/** People per export (400 EXPORT_TOO_LARGE above). */
export const EXPORT_LIMIT = 2000;
/** Hours a finished file stays downloadable. */
export const TTL_HOURS = 24;
/** How often a queued or running job is asked for its progress. */
export const POLL_MS = 2000;

// ---- who sees the button ------------------------------------------------------

/** HR and general admin only. Leaders never see Export; the server refuses them too. */
export const canExport = (access: AssessmentAccess | undefined) =>
  Boolean(access?.enabled && access.is_hr);

// ---- formats -----------------------------------------------------------------------

export type FormatOption = {
  value: ExportFormat;
  label: string;
  hint: string;
  /** Shown as a warning under the option. */
  warning?: string;
};

export const ZIP_WARNING =
  "Each report contains the correct answers to every question. Share it only with people allowed to see answer keys.";

export const FORMAT_OPTIONS: readonly FormatOption[] = [
  {
    value: "xlsx",
    label: "Excel (.xlsx)",
    hint: "Summary, Results and Notes sheets, one row per attempt. No answers.",
  },
  { value: "csv", label: "CSV", hint: "The Results sheet as plain text. No answers." },
  {
    value: "pdf",
    label: "Comparison PDF",
    hint: "Everyone side by side, then one page per person with their AI summary. No answers.",
  },
  {
    value: "zip",
    label: "Full reports (ZIP)",
    hint: "One full report PDF per person.",
    warning: ZIP_WARNING,
  },
];

export const formatLabel = (format: ExportFormat | null | undefined) =>
  format ? (FORMAT_OPTIONS.find((option) => option.value === format)?.label ?? format) : "—";

/** PDF and ZIP have text in a language; Excel and CSV use English column names. */
export const formatHasLanguage = (format: ExportFormat) => format === "pdf" || format === "zip";

const EXTENSION: Record<ExportFormat, string> = {
  xlsx: "xlsx",
  csv: "csv",
  pdf: "pdf",
  zip: "zip",
};
const FILE_STEM: Record<ExportFormat, string> = {
  xlsx: "Assessment results",
  csv: "Assessment results",
  pdf: "Assessment comparison",
  zip: "Assessment reports",
};

/** The server's naming, used when the download carries no Content-Disposition. */
export function fallbackExportFileName(format: ExportFormat | null, day: Date): string {
  const chosen = format ?? "xlsx";
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  return `${FILE_STEM[chosen]} - ${date}.${EXTENSION[chosen]}`;
}

// ---- wording ----------------------------------------------------------------------

export const peopleText = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;
export const attemptsText = (count: number) => `${count} ${count === 1 ? "attempt" : "attempts"}`;

/** "12 people, 30 attempts". */
export const previewText = (preview: Pick<ExportPreview, "people_count" | "attempt_count">) =>
  `${peopleText(preview.people_count)}, ${attemptsText(preview.attempt_count)}`;

/** Why a large export is built in the background (null when it downloads at once). */
export function backgroundText(peopleCount: number, sync?: boolean): string | null {
  const background = sync === undefined ? peopleCount > SYNC_LIMIT : !sync;
  if (!background) return null;
  return `More than ${SYNC_LIMIT} people, so the file is built in the background. You can close this window: a notification arrives when it's ready, and the link expires after ${TTL_HOURS} hours.`;
}

const countOf = (value: number | readonly unknown[] | null | undefined) =>
  Array.isArray(value) ? value.length : typeof value === "number" ? value : 0;

export const missingCount = (preview: ExportPreview) => countOf(preview.missing_summaries);
export const staleCount = (preview: ExportPreview) => countOf(preview.stale_summaries);

/** Ids of people with no summary, when the server sends them (first SUMMARY_LIMIT only). */
export function missingIds(preview: ExportPreview): Uuid[] | null {
  const ids = Array.isArray(preview.missing_summaries)
    ? preview.missing_summaries
    : preview.missing_summary_people;
  return ids && ids.length > 0 ? ids.slice(0, SUMMARY_LIMIT) : null;
}

/** "3 people have no AI summary yet" (null when everyone has one). */
export function missingText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? "1 person has no AI summary yet."
    : `${count} people have no AI summary yet.`;
}

/** What the summaries confirm says it will do; only the first 50 are written per job. */
export function summariesConfirmText(count: number): string {
  const writes = Math.min(count, SUMMARY_LIMIT);
  const base = `This writes an AI summary for ${peopleText(writes)}, using all their released results. It runs in the background and can take a few minutes.`;
  return count > SUMMARY_LIMIT
    ? `${base} ${count} people are missing one, so only the first ${SUMMARY_LIMIT} are generated now. Run it again for the rest.`
    : base;
}

export function staleText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? "1 summary is stale and will be marked Stale."
    : `${count} summaries are stale and will be marked Stale.`;
}

/** Explains 0 people; Export stays disabled. */
export const EMPTY_SCOPE_TEXT =
  "Nobody matches. Only released results are exported, and candidates past their deletion date are left out. Change the filters or tick other people.";

// ---- jobs ------------------------------------------------------------------------

export const isRunning = (job: Pick<ExportJob, "status"> | null | undefined) =>
  job?.status === "queued" || job?.status === "running";

/** React Query refetchInterval: every 2 s while queued or running, then stop. */
export const pollInterval = (job: Pick<ExportJob, "status"> | null | undefined): number | false =>
  isRunning(job) ? POLL_MS : false;

/** The recent-exports list polls only while one of its jobs is still working. */
export const listPollInterval = (
  jobs: readonly Pick<ExportJob, "status">[] | null | undefined,
): number | false => ((jobs ?? []).some(isRunning) ? POLL_MS : false);

/** True when the file can be fetched now (ready, not past its expiry). */
export function canDownload(
  job: Pick<ExportJob, "status" | "download_ready" | "expires_at" | "kind">,
  now = Date.now(),
): boolean {
  if (job.kind !== "export" || job.status !== "ready" || !job.download_ready) return false;
  return !job.expires_at || new Date(job.expires_at).getTime() > now;
}

export const isExpired = (job: Pick<ExportJob, "status" | "expires_at">, now = Date.now()) =>
  job.status === "expired" ||
  (job.status === "ready" && Boolean(job.expires_at) && new Date(job.expires_at!).getTime() <= now);

/** Whole percent for the progress bar (0 when the total is not known yet). */
export const progressPercent = (job: Pick<ExportJob, "progress_done" | "progress_total">) =>
  job.progress_total > 0
    ? Math.min(100, Math.round((job.progress_done / job.progress_total) * 100))
    : 0;

/** Running with no count yet: show a moving bar, not an empty one. */
export const progressIndeterminate = (
  job: Pick<ExportJob, "status" | "progress_done" | "progress_total">,
) => job.status === "running" && (job.progress_total <= 0 || job.progress_done <= 0);

/** "Building 12 of 80…", "Writing summaries: 3 of 50…", "Ready", … */
export function statusText(
  job: Pick<
    ExportJob,
    "status" | "kind" | "progress_done" | "progress_total" | "error" | "expires_at" | "row_count"
  >,
  now = Date.now(),
): string {
  if (isExpired(job, now)) return "Expired";
  const summaries = job.kind === "summaries";
  switch (job.status) {
    case "queued":
      return summaries ? "Waiting to write summaries…" : "Waiting to start…";
    case "running":
      // An export reports no steps (0, then the total), so it says "Building the file…".
      if (progressIndeterminate(job))
        return summaries ? "Writing summaries…" : "Building the file…";
      return summaries
        ? `Writing summaries: ${job.progress_done} of ${job.progress_total}…`
        : `Building ${job.progress_done} of ${job.progress_total}…`;
    case "ready":
      return summaries ? `Summaries written: ${job.row_count}` : "Ready";
    case "failed":
      return job.error ? `Failed: ${job.error}` : "Failed";
    default:
      return "Expired";
  }
}

/** The Badge status token for a job (StatusBadge colours). */
export function statusTone(job: Pick<ExportJob, "status" | "expires_at">, now = Date.now()) {
  if (isExpired(job, now)) return "archived";
  if (job.status === "ready") return "approved";
  if (job.status === "failed") return "rejected";
  if (job.status === "running") return "in_progress";
  return "pending";
}

/** What HR reads when starting or downloading fails, by server code. */
export function exportErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "EXPORT_TOO_LARGE":
      return `That's more than ${EXPORT_LIMIT.toLocaleString("en")} people. Narrow the filters or tick fewer people.`;
    case "EXPORT_EXPIRED":
      return `This file has expired (links last ${TTL_HOURS} hours). Export again to get a new one.`;
    case "EXPORT_EMPTY":
      return "Nobody matches, so there is nothing to export. Change the filters or tick other people.";
    case "EXPORT_SCOPE_INVALID":
      return "These filters can't be exported. Check the dates and choices, then try again.";
    case "EXPORT_NOT_READY":
      return "The file isn't ready yet. Wait for it to finish, then download.";
    case "EXPORT_NOT_FOUND":
      return "This export isn't available. Only the admin who started it can download it.";
    case "CANDIDATES_DISABLED":
      return "Candidates are switched off, so candidate results can't be exported.";
    case "REPORT_AI_NOT_CONFIGURED":
      return "AI summaries are not set up, so they can't be generated. Export without them, or ask an admin to set up AI.";
    default:
      return fallback;
  }
}

// ---- scope ------------------------------------------------------------------------

export const EMPTY_FILTERS: ExportFilters = {
  team_id: null,
  instrument_id: null,
  date_from: null,
  date_to: null,
  person_type: null,
  outcome: null,
};

export type ScopeChoice = "ticked" | "filters";

/** The page's filter values; "all"/"" mean no filter. */
export type PageFilters = {
  teamId?: string;
  employeeId?: string;
  instrumentId?: string;
  dateFrom?: string;
  dateTo?: string;
  personType?: string;
  outcome?: string;
  /** Spec 019: the Results page's name search. */
  search?: string;
  /** Spec 020: the Employees list's status. */
  status?: string;
  /** Spec 022: the Employees list's "Several devices, none chosen". */
  examDevice?: string;
};

const ANY = new Set(["", "all"]);
const value = (raw: string | undefined) => (raw === undefined || ANY.has(raw) ? null : raw);
const isDay = (raw: string | null) => raw !== null && /^\d{4}-\d{2}-\d{2}$/.test(raw);

/** Only well-formed filter values; unknown person types and outcomes are dropped. */
export function exportFilters(page: PageFilters, source: ExportSource): ExportFilters {
  const personType = value(page.personType);
  const outcome = value(page.outcome);
  const from = value(page.dateFrom);
  const to = value(page.dateTo);
  const search = (page.search ?? "").trim().replace(/\s+/g, " ").slice(0, SEARCH_MAX).trim();
  const status = value(page.status);
  if (source === "employees")
    // Spec 020: staff only, no outcome; the status says who is listed.
    return {
      team_id: value(page.teamId),
      instrument_id: value(page.instrumentId),
      date_from: isDay(from) ? from : null,
      date_to: isDay(to) ? to : null,
      person_type: "employee",
      outcome: null,
      ...(search ? { search } : {}),
      ...(status === "waiting" || status === "all_done" || status === "never" ? { status } : {}),
      ...(value(page.examDevice) === "unchosen" ? { exam_device: "unchosen" } : {}),
    };
  return {
    team_id: value(page.teamId),
    instrument_id: value(page.instrumentId),
    date_from: isDay(from) ? from : null,
    date_to: isDay(to) ? to : null,
    // Candidates always export candidates (the server forces it as well).
    person_type:
      source === "candidates"
        ? "candidate"
        : personType === "employee" || personType === "candidate"
          ? personType
          : null,
    outcome: outcome === "pass" || outcome === "not_yet" ? outcome : null,
    ...(search ? { search } : {}),
  };
}

/** Longest search the server takes (spec 019, same rule as the Results list). */
const SEARCH_MAX = 120;

/**
 * The request scope. Ticked rows send those people (filters still narrow
 * their attempts). Without ticks, a picked employee becomes a one-person list,
 * since the contract has no employee filter.
 */
export function buildScope(input: {
  source: ExportSource;
  choice: ScopeChoice;
  ticked: readonly Uuid[];
  filters: PageFilters;
}): ExportScope {
  const filters = exportFilters(input.filters, input.source);
  const employee = value(input.filters.employeeId);
  const people =
    input.choice === "ticked"
      ? [...new Set(input.ticked)]
      : employee && input.source === "results"
        ? [employee]
        : null;
  return { source: input.source, people, filters };
}

/** Problems that stop a preview being asked for at all. */
export function scopeProblems(scope: ExportScope): string[] {
  const problems: string[] = [];
  if (scope.people !== null && scope.people.length === 0)
    problems.push("Tick at least one person.");
  if (scope.people !== null && scope.people.length > EXPORT_LIMIT)
    problems.push(`Tick at most ${EXPORT_LIMIT.toLocaleString("en")} people.`);
  const { date_from: from, date_to: to } = scope.filters;
  if (from && to && from > to) problems.push("The start date is after the end date.");
  return problems;
}

/** The scope radio labels. */
export const tickedLabel = (count: number) => `Ticked rows (${peopleText(count)})`;
export const filtersLabel = (source: ExportSource) =>
  source === "candidates"
    ? "All candidates"
    : source === "employees"
      ? "Everyone the list shows"
      : "Everything matching the filters";

/** Add or remove ids (one row, or every row of the page). */
export function toggleTicked(current: readonly Uuid[], ids: readonly Uuid[], on: boolean): Uuid[] {
  const set = new Set(current);
  for (const id of ids) {
    if (on) set.add(id);
    else set.delete(id);
  }
  return [...set];
}

/** Header checkbox state for the ids on the current page. */
export function pageTickState(
  ticked: readonly Uuid[],
  pageIds: readonly Uuid[],
): boolean | "indeterminate" {
  const unique = [...new Set(pageIds)];
  if (unique.length === 0) return false;
  const set = new Set(ticked);
  const on = unique.filter((id) => set.has(id)).length;
  return on === 0 ? false : on === unique.length ? true : "indeterminate";
}

/** A stable cache key for a scope (people sorted, so tick order doesn't refetch). */
export const scopeKey = (scope: ExportScope) =>
  JSON.stringify({ ...scope, people: scope.people ? [...scope.people].sort() : null });
