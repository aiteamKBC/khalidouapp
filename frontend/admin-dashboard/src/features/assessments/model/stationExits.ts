// Spec 021, section 2: leaving the exam page, one report per exit.
//
// An exit starts when the page is hidden or the window loses focus, and ends
// only when the page is visible and focused again; a blur and a hidden of the
// same exit are one exit. Going offline is not an exit, and focus moving
// inside the page never blurs the window, so it is not one either. Every
// finished exit goes to the server (which decides whether it counts) with an
// id made when the exit began, so a retry or a reload never reports it twice.
// Pure: callers pass the browser signals, the wall clock, the page's monotonic
// clock and the random part.
//
// Reloading is not leaving: browsers hide the page while it unloads, which
// opens an exit. An exit opened while the page is going away (after
// beforeunload/pagehide, or just before pagehide) is an "unload" exit. After
// the reload it ends at the new page's load start, or is dropped when the gap
// from pagehide to that load start is under the threshold (an ordinary F5).
//
// Clock: each exit carries `away_ms` from the monotonic clock (immune to the
// computer's wall clock being wrong or changed); the sender adds `sent_at`
// and the server moves both times by its own receipt time minus `sent_at`.

import type { Strings } from "../i18n/en.ts";

/** A finished exit as POST /exam-station/attempt/exits takes it (`sent_at` is added when sending). */
export type ExitReport = {
  client_exit_id: string;
  left_at: string;
  returned_at: string;
  /** Time away on the monotonic clock, whole ms. */
  away_ms?: number;
};

/** The server's default threshold: shorter exits are never counted. */
export const EXIT_THRESHOLD_MS = 3_000;
/** An exit opened this soon before pagehide belongs to the unload. */
export const UNLOAD_SLACK_MS = 1_000;

/** POST /exam-station/attempt/exits answer. */
export type ExitResult = {
  counted: boolean;
  seconds_away: number;
  used: number;
  limit: number | null;
  final_warning: boolean;
  forced: boolean;
};

/** The exit rule on the intro and the attempt (null limit: count only). */
export type ExitRule = {
  limit: number | null;
  exempt: boolean;
  acknowledged?: boolean;
  /** ASSESSMENT_EXIT_THRESHOLD_SECONDS from the server (older servers omit it). */
  threshold_seconds?: number;
};

/** The reload check's threshold: the server's setting, else the 3 s default. */
export function thresholdMsOf(rule: ExitRule | null | undefined): number {
  const seconds = rule?.threshold_seconds;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? Math.round(seconds * 1000)
    : EXIT_THRESHOLD_MS;
}

/** The server keeps ids up to 64 characters. */
export const EXIT_ID_MAX = 64;

export type OpenExit = {
  id: string;
  /** Wall clock (ms since 1970) when the exit began. */
  leftAt: number;
  /** Monotonic clock when it began (performance.now()); absent after a reload. */
  leftMono?: number;
  /** Opened while the page was going away (reload or close). */
  unload?: boolean;
};

export type ExitTracker = {
  hidden: boolean;
  blurred: boolean;
  /** Exits made in this tab for this attempt; part of each id. */
  seq: number;
  /** The exit going on now, or null while the person is on the page. */
  open: OpenExit | null;
  /** Wall clock of the latest beforeunload/pagehide, null while the page stays. */
  leaving: number | null;
};

/** What the browser reported: either signal may be left out. */
export type ExitSignal = { hidden?: boolean; focused?: boolean };

export const initialExitTracker = (): ExitTracker => ({
  hidden: false,
  blurred: false,
  seq: 0,
  open: null,
  leaving: null,
});

/**
 * A stable id for one exit: when it began, its number in this tab and a
 * random part (another tab or computer never picks the same one).
 */
export function exitId(leftAt: number, seq: number, nonce: string) {
  const random = nonce.replace(/[^a-z0-9]/gi, "").slice(0, 16) || "x";
  return `x-${Math.max(0, Math.floor(leftAt)).toString(36)}-${seq.toString(36)}-${random}`.slice(
    0,
    EXIT_ID_MAX,
  );
}

const isAway = (state: Pick<ExitTracker, "hidden" | "blurred">) => state.hidden || state.blurred;

/**
 * Apply one browser signal at `now` (ms since 1970; `mono`: performance.now()).
 * Returns the new state and, when the person has just come back, the
 * finished exit to report.
 */
export function observeExit(
  state: ExitTracker,
  signal: ExitSignal,
  now: number,
  nonce: string,
  mono?: number,
): { state: ExitTracker; finished: ExitReport | null } {
  const next: ExitTracker = {
    ...state,
    hidden: signal.hidden ?? state.hidden,
    blurred: signal.focused === undefined ? state.blurred : !signal.focused,
  };
  const was = state.open !== null;
  const is = isAway(next);
  if (!was && is) {
    const seq = state.seq + 1;
    const open: OpenExit = { id: exitId(now, seq, nonce), leftAt: now };
    if (mono !== undefined && Number.isFinite(mono)) open.leftMono = mono;
    if (state.leaving !== null) open.unload = true;
    return { state: { ...next, seq, open }, finished: null };
  }
  if (was && !is && state.open) {
    // Back on the same page: whatever was going away did not happen.
    return {
      state: { ...next, open: null, leaving: null },
      finished: closeExit(state.open, now, mono),
    };
  }
  if (!is && state.leaving !== null) return { state: { ...next, leaving: null }, finished: null };
  return { state: next, finished: null };
}

/**
 * The page is going away (beforeunload, or pagehide that is not a
 * back/forward-cache save) at `now`. The latest call wins, so the gap is
 * measured from pagehide. An exit opened just before (some browsers hide the
 * page first) belongs to the unload too.
 */
export function markLeaving(state: ExitTracker, now: number): ExitTracker {
  const open = state.open;
  const joins = open !== null && !open.unload && now - open.leftAt <= UNLOAD_SLACK_MS;
  return { ...state, leaving: now, open: joins && open ? { ...open, unload: true } : open };
}

/** The page stayed after all (cancelled reload, back/forward cache, input on the page). */
export const stayedOnPage = (state: ExitTracker): ExitTracker =>
  state.leaving === null || state.open !== null ? state : { ...state, leaving: null };

function closeExit(open: OpenExit, now: number, mono?: number): ExitReport {
  const returned = Math.max(open.leftAt, now);
  const report: ExitReport = {
    client_exit_id: open.id,
    left_at: new Date(open.leftAt).toISOString(),
    returned_at: new Date(returned).toISOString(),
  };
  if (open.leftMono !== undefined && mono !== undefined && Number.isFinite(mono))
    report.away_ms = Math.max(0, Math.round(mono - open.leftMono));
  else if (mono !== undefined) report.away_ms = Math.max(0, Math.round(returned - open.leftAt));
  return report;
}

/**
 * After a reload (`loadStart`: the new page's performance.timeOrigin, wall
 * ms). The count of exits carries on. An exit still going on ends at the load
 * start; an unload exit (the page itself was reloading or closing) is dropped
 * when the new page started loading less than `thresholdMs` after pagehide,
 * so an ordinary F5 is never an exit.
 */
export function restoreExitTracker(
  saved: unknown,
  now: number,
  loadStart: number = now,
  thresholdMs: number = EXIT_THRESHOLD_MS,
): { state: ExitTracker; finished: ExitReport | null } {
  const value = saved as Partial<ExitTracker> | null;
  const seq = Number(value?.seq);
  const state = {
    ...initialExitTracker(),
    seq: Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0,
  };
  const open = value?.open;
  if (
    !open ||
    typeof open.id !== "string" ||
    open.id.length === 0 ||
    open.id.length > EXIT_ID_MAX ||
    !Number.isFinite(open.leftAt)
  )
    return { state, finished: null };
  const leftAt = Number(open.leftAt);
  const start = Number.isFinite(loadStart) ? loadStart : now;
  if (open.unload === true) {
    const leaving = Number.isFinite(value?.leaving) ? Number(value?.leaving) : leftAt;
    if (start - Math.max(leaving, leftAt) < thresholdMs) return { state, finished: null };
  }
  // Ends when the new page began loading (never before it began, never after now).
  const returned = Math.min(Math.max(start, leftAt), Math.max(now, leftAt));
  // Both ends are wall-clock times of this computer: their difference is the time away.
  return { state, finished: closeExit({ id: open.id, leftAt }, returned, returned) };
}

// ---- queue of exits not sent yet -------------------------------------------------

const ISO = /^\d{4}-\d{2}-\d{2}T/;

const isReport = (value: unknown): value is ExitReport => {
  const item = value as Partial<ExitReport> | null;
  return (
    (item?.away_ms === undefined ||
      (typeof item.away_ms === "number" && Number.isFinite(item.away_ms) && item.away_ms >= 0)) &&
    typeof item?.client_exit_id === "string" &&
    item.client_exit_id.length > 0 &&
    item.client_exit_id.length <= EXIT_ID_MAX &&
    typeof item.left_at === "string" &&
    ISO.test(item.left_at) &&
    typeof item.returned_at === "string" &&
    ISO.test(item.returned_at)
  );
};

/** Add an exit to the queue; one already waiting under the same id stays as it was. */
export function enqueueExit(queue: readonly ExitReport[], exit: ExitReport): ExitReport[] {
  if (queue.some((item) => item.client_exit_id === exit.client_exit_id)) return [...queue];
  return [...queue, exit];
}

/** The server has this exit: drop it from the queue. */
export function settleExit(queue: readonly ExitReport[], id: string): ExitReport[] {
  return queue.filter((item) => item.client_exit_id !== id);
}

/** What sessionStorage held; anything unreadable is left out. */
export function restoreExitQueue(saved: unknown): ExitReport[] {
  if (!Array.isArray(saved)) return [];
  return saved.filter(isReport).reduce<ExitReport[]>((queue, item) => enqueueExit(queue, item), []);
}

/** Wait before sending again after a failure: 2 s, 4 s, 8 s … up to a minute. */
export function exitRetryMs(failures: number) {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, Math.min(failures, 10) - 1));
}

/** What to do with a queued exit the server answered with an error. */
export function exitFailure(
  code: string | null,
  status: number,
): "retry" | "drop" | "submitted" | "ended" {
  if (code === "EXAM_ATTEMPT_SUBMITTED" || code === "EXAM_ATTEMPT_EXPIRED") return "submitted";
  if (code === "EXAM_SESSION_ENDED" || status === 401) return "ended";
  if (status === 0 || status === 408 || status === 429 || status >= 500) return "retry";
  // Anything else the server refused will be refused again.
  return "drop";
}

// ---- what the person is told ---------------------------------------------------

/** Show the blocking dialog after this answer (never for count-only tests). */
export const exitNeedsDialog = (result: ExitResult) =>
  result.counted && result.limit !== null && !result.forced;

/** Split seconds away into minutes and seconds for the dialog sentence. */
export function awayParts(seconds: number) {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  return { minutes: Math.floor(total / 60), seconds: total % 60 };
}

/**
 * The blocking dialog's words, in the attempt language: the heading, then the
 * sentence with the count, the limit and the time away, then the final
 * warning when one exit is left.
 */
export function exitDialogText(t: Strings, result: ExitResult) {
  const limit = result.limit ?? 0;
  const { minutes, seconds } = awayParts(result.seconds_away);
  return {
    title: t.exits.left,
    body: [
      t.exits.used(result.used, limit),
      t.exits.after(limit),
      t.exits.away(t.exits.duration(minutes, seconds)),
    ].join(" "),
    finalWarning: result.final_warning ? t.exits.finalWarning : null,
  };
}

/** The whole message as one line (screen readers, tests). */
export function exitMessage(t: Strings, result: ExitResult) {
  const text = exitDialogText(t, result);
  return [text.title, text.body, text.finalWarning].filter(Boolean).join(" ");
}
