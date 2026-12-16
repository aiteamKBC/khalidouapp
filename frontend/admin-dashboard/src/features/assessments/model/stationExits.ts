// Spec 021, section 2: leaving the exam page, one report per exit.
//
// An exit starts when the page is hidden or the window loses focus, and ends
// only when the page is visible and focused again; a blur and a hidden of the
// same exit are one exit. Going offline is not an exit, and focus moving
// inside the page never blurs the window, so it is not one either. Every
// finished exit goes to the server (which decides whether it counts) with an
// id made when the exit began, so a retry or a reload never reports it twice.
// Pure: callers pass the browser signals, the wall clock and the random part.

import type { Strings } from "../i18n/en.ts";

/** A finished exit as POST /exam-station/attempt/exits takes it. */
export type ExitReport = {
  client_exit_id: string;
  left_at: string;
  returned_at: string;
};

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
export type ExitRule = { limit: number | null; exempt: boolean; acknowledged?: boolean };

/** The server keeps ids up to 64 characters. */
export const EXIT_ID_MAX = 64;

export type ExitTracker = {
  hidden: boolean;
  blurred: boolean;
  /** Exits made in this tab for this attempt; part of each id. */
  seq: number;
  /** The exit going on now, or null while the person is on the page. */
  open: { id: string; leftAt: number } | null;
};

/** What the browser reported: either signal may be left out. */
export type ExitSignal = { hidden?: boolean; focused?: boolean };

export const initialExitTracker = (): ExitTracker => ({
  hidden: false,
  blurred: false,
  seq: 0,
  open: null,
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
 * Apply one browser signal at `now` (ms since 1970). Returns the new state
 * and, when the person has just come back, the finished exit to report.
 */
export function observeExit(
  state: ExitTracker,
  signal: ExitSignal,
  now: number,
  nonce: string,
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
    return {
      state: { ...next, seq, open: { id: exitId(now, seq, nonce), leftAt: now } },
      finished: null,
    };
  }
  if (was && !is && state.open) {
    return { state: { ...next, open: null }, finished: closeExit(state.open, now) };
  }
  return { state: next, finished: null };
}

function closeExit(open: { id: string; leftAt: number }, now: number): ExitReport {
  return {
    client_exit_id: open.id,
    left_at: new Date(open.leftAt).toISOString(),
    returned_at: new Date(Math.max(open.leftAt, now)).toISOString(),
  };
}

/**
 * After a reload: an exit that was still going on when the page went away
 * ends now (the person is back on the page); the count of exits carries on.
 */
export function restoreExitTracker(
  saved: unknown,
  now: number,
): { state: ExitTracker; finished: ExitReport | null } {
  const value = saved as Partial<ExitTracker> | null;
  const seq = Number(value?.seq);
  const state = {
    ...initialExitTracker(),
    seq: Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0,
  };
  const open = value?.open;
  if (
    open &&
    typeof open.id === "string" &&
    open.id.length > 0 &&
    open.id.length <= EXIT_ID_MAX &&
    Number.isFinite(open.leftAt)
  )
    return { state, finished: closeExit({ id: open.id, leftAt: Number(open.leftAt) }, now) };
  return { state, finished: null };
}

// ---- queue of exits not sent yet -------------------------------------------------

const ISO = /^\d{4}-\d{2}-\d{2}T/;

const isReport = (value: unknown): value is ExitReport => {
  const item = value as Partial<ExitReport> | null;
  return (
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
