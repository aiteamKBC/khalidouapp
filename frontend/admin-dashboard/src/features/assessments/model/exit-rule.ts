// Spec 021 section 2, admin side: the "leaving the exam page" rule as HR sees
// it (test setting, force-submitted results, the answer sheet's exit block,
// the per-attempt exemption). Pure; tested in exit-rule.test.ts. The exam
// page's own exit tracking lives in stationExits.ts.

import type { AssessmentKind } from "./contracts.ts";

/** Kinds sat at the exam page that carry the rule; other kinds are always "count only". */
export const EXIT_RULE_KINDS: readonly AssessmentKind[] = ["exam", "reasoning", "conduct"];

export const hasExitRule = (kind: AssessmentKind | null | undefined) =>
  kind !== null && kind !== undefined && EXIT_RULE_KINDS.includes(kind);

/** Exits allowed before the exam is submitted: 1 to 10. */
export const EXIT_LIMIT_OPTIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Default for a new exam, reasoning or conduct test (set by the server). */
export const DEFAULT_EXIT_LIMIT = 3;

/** Select value for "Count only, never submit" (a null limit). */
export const COUNT_ONLY = "count";

export const exitLimitValue = (limit: number | null | undefined) =>
  typeof limit === "number" && EXIT_LIMIT_OPTIONS.includes(limit) ? String(limit) : COUNT_ONLY;

export function parseExitLimit(value: string): number | null {
  const limit = Number(value);
  return Number.isInteger(limit) && EXIT_LIMIT_OPTIONS.includes(limit) ? limit : null;
}

/**
 * What PATCH sends for the setting: a number only for kinds with the rule
 * (the server refuses one for other kinds), null otherwise. Nothing when the
 * server does not report the setting yet.
 */
export function exitLimitPatch(
  reported: number | null | undefined,
  kind: AssessmentKind,
  chosen: number | null,
): { exam_exit_limit?: number | null } {
  if (reported === undefined) return {};
  return { exam_exit_limit: hasExitRule(kind) ? chosen : null };
}

export const exitLimitText = (limit: number | null | undefined) =>
  typeof limit === "number"
    ? `Submitted after ${limit} exit${limit === 1 ? "" : "s"}`
    : "Count only, never submit";

// ---- submit reason ---------------------------------------------------------------

export type SubmitReason = "person" | "time_up" | "forced";

/** Rows carrying the 021 fields. Older servers send neither (read as not forced). */
export type SubmitReasonFields = {
  submit_reason?: SubmitReason | null;
  forced?: boolean;
};

export const isForced = (row: SubmitReasonFields | null | undefined) =>
  Boolean(row && (row.forced === true || row.submit_reason === "forced"));

/** Answer sheet and export wording; blank for older attempts. */
export function submitReasonText(reason: SubmitReason | null | undefined): string {
  if (reason === "person") return "Person";
  if (reason === "time_up") return "Time ran out";
  if (reason === "forced") return "Forced: left the exam page";
  return "";
}

/** The only submit_reason filter the lists offer. */
export const FORCED_FILTER = "forced" as const;
export type SubmitReasonFilter = typeof FORCED_FILTER;

export const parseSubmitReasonFilter = (value: unknown): SubmitReasonFilter | undefined =>
  value === FORCED_FILTER ? FORCED_FILTER : undefined;

/** Marking queue request params: page, plus submit_reason only when filtering. */
export const markingParams = (page: number, reason?: SubmitReasonFilter) =>
  reason ? { page, submit_reason: reason } : { page };

// ---- answer sheet exit block ------------------------------------------------------------

export type ExitEntry = {
  left_at: string;
  returned_at: string;
  seconds_away: number;
  counted: boolean;
  /** Spec 022: a Khaliduo tracker window took focus (never counted). */
  tracker_window?: boolean;
};

/** The "Counted" cell of one exit row. */
export const exitCountedText = (exit: Pick<ExitEntry, "counted" | "tracker_window">) =>
  exit.tracker_window ? "Tracker window (not counted)" : exit.counted ? "Yes" : "No, too short";

/** HR only on the answer sheet; absent or null for anyone else. */
export type ExitLog = {
  limit: number | null;
  exempt: boolean;
  /** HR's reason for "No forced submit", unsealed for HR; absent on older servers. */
  exempt_reason?: string | null;
  acknowledged_at: string | null;
  submit_reason: SubmitReason | null;
  exits: ExitEntry[];
  /**
   * Leaves the page counted in its own autosave totals beyond the exits it
   * sent (blocked requests, a changed page). 0 or absent when they agree.
   */
  unsent_leaves?: number;
};

/** "45 s", "2 min 5 s", "1 h 3 min". Negative or broken values read "0 s". */
export function awayText(seconds: number | null | undefined): string {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  if (minutes > 0) return rest > 0 ? `${minutes} min ${rest} s` : `${minutes} min`;
  return `${rest} s`;
}

/** Counted exits (the ones that move toward the limit). */
export const countedExits = (log: ExitLog) => log.exits.filter((exit) => exit.counted).length;

/** One line above the exit table: "2 of 3 counted exits", "4 counted exits (count only)". */
export function exitSummary(log: ExitLog): string {
  const used = countedExits(log);
  const all = log.exits.length;
  const counted = typeof log.limit === "number" ? `${used} of ${log.limit}` : String(used);
  const exits = `${counted} counted exit${(log.limit ?? used) === 1 ? "" : "s"}`;
  const tracker = log.exits.filter((exit) => exit.tracker_window).length;
  const ignored = all - used - tracker;
  const parts = [exits];
  if (ignored > 0) parts.push(`${ignored} short exit${ignored === 1 ? "" : "s"} not counted`);
  if (tracker > 0) parts.push(`${tracker} tracker window${tracker === 1 ? "" : "s"} not counted`);
  return parts.join(", ");
}

/** The note under the summary when the page counted more leaves than it sent, else null. */
export function unsentLeavesText(log: Pick<ExitLog, "unsent_leaves">): string | null {
  const count = Math.floor(Number(log.unsent_leaves) || 0);
  if (count <= 0) return null;
  return `The page also reported ${count} leave${count === 1 ? "" : "s"} that ${
    count === 1 ? "was" : "were"
  } not sent as ${count === 1 ? "an exit" : "exits"}.`;
}

// ---- exemption -----------------------------------------------------------------------------

export const EXEMPTION_REASON_MIN = 3;
export const EXEMPTION_REASON_MAX = 500;

/** Null when the reason can be sent, else what to fix. */
export function exemptionReasonProblem(reason: string): string | null {
  const length = reason.trim().length;
  if (length < EXEMPTION_REASON_MIN)
    return `Write a reason of at least ${EXEMPTION_REASON_MIN} characters.`;
  if (length > EXEMPTION_REASON_MAX)
    return `Keep the reason to ${EXEMPTION_REASON_MAX} characters or fewer.`;
  return null;
}

/** Statuses of a person's exam row before the attempt starts. A voided
 * attempt (opened, never started) leaves the approved exam ready again. */
const NOT_STARTED = new Set(["assigned", "approved", "opened", "voided"]);

/**
 * HR may set or remove the exemption before the attempt starts, on a kind
 * with the rule: on the exam request before the person opens it, on the
 * attempt once he has opened it (the server keeps both in step).
 */
export const canExempt = (row: {
  track: "exam" | "open";
  status: string;
  attempt_id: string | null;
  request_id?: string | null;
  instrument: { kind: AssessmentKind | null };
}) =>
  row.track === "exam" &&
  (row.attempt_id !== null || Boolean(row.request_id)) &&
  NOT_STARTED.has(row.status) &&
  hasExitRule(row.instrument.kind);

/** What the exemption is set on: the opened attempt, else the exam request. */
export type ExemptionRef = { attemptId?: string | null; requestId?: string | null };

/** The exemption route under /assessments, or null when there is nothing to change. */
export function exemptionPath(ref: ExemptionRef): string | null {
  if (ref.attemptId) return `/attempts/${ref.attemptId}/exit-exemption`;
  if (ref.requestId) return `/exam-requests/${ref.requestId}/exit-exemption`;
  return null;
}
