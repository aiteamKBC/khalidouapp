// Spec 015, section 5: leaving the exam page during a started attempt.
//
// The person is "away" while the tab is hidden or the window has lost focus.
// One leave is one change from present to away, so a blur and a hidden of the
// same leave count once. Seconds away add up until the person is back. The
// totals go to the server with each autosave and the submit; they are never
// shown to the person. Pure: callers pass the signals and the time.

import type { StationLeave } from "./stationView";

export type LeaveState = {
  hidden: boolean;
  blurred: boolean;
  count: number;
  /** Finished time away, in milliseconds. */
  awayMs: number;
  /** When the current leave began (ms), or null while present. */
  awaySince: number | null;
};

/** What the browser reported: either signal may be left out. */
export type LeaveSignal = { hidden?: boolean; focused?: boolean };

/** The server caps the count at 10 000; never send more. */
export const LEAVE_COUNT_CAP = 10_000;

export const initialLeave = (): LeaveState => ({
  hidden: false,
  blurred: false,
  count: 0,
  awayMs: 0,
  awaySince: null,
});

const isAway = (state: Pick<LeaveState, "hidden" | "blurred">) => state.hidden || state.blurred;

/** Apply one browser signal at `now` (ms, any steady clock). */
export function observeLeave(state: LeaveState, signal: LeaveSignal, now: number): LeaveState {
  const next = {
    ...state,
    hidden: signal.hidden ?? state.hidden,
    blurred: signal.focused === undefined ? state.blurred : !signal.focused,
  };
  const was = isAway(state);
  const is = isAway(next);
  if (!was && is)
    return { ...next, count: Math.min(LEAVE_COUNT_CAP, state.count + 1), awaySince: now };
  if (was && !is) {
    const since = state.awaySince ?? now;
    return { ...next, awayMs: state.awayMs + Math.max(0, now - since), awaySince: null };
  }
  return next;
}

/** Running totals at `now`, including a leave still going on. */
export function leaveTotals(state: LeaveState, now: number): StationLeave {
  const open = state.awaySince === null ? 0 : Math.max(0, now - state.awaySince);
  return { count: state.count, seconds: Math.floor((state.awayMs + open) / 1000) };
}

/** What survives a reload of the tab: the totals so far, a leave still going on included. */
export type SavedLeave = { count: number; awayMs: number };

export function savedLeave(state: LeaveState, now: number): SavedLeave {
  const open = state.awaySince === null ? 0 : Math.max(0, now - state.awaySince);
  return { count: state.count, awayMs: state.awayMs + open };
}

/** Start from what this tab saved before a reload; anything unreadable starts at zero. */
export function restoreLeave(saved: unknown): LeaveState {
  const value = saved as Partial<SavedLeave> | null;
  const count = Number(value?.count);
  const awayMs = Number(value?.awayMs);
  if (!Number.isFinite(count) || !Number.isFinite(awayMs) || count < 0 || awayMs < 0)
    return initialLeave();
  return {
    ...initialLeave(),
    count: Math.min(LEAVE_COUNT_CAP, Math.floor(count)),
    awayMs: Math.floor(awayMs),
  };
}
