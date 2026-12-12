// Pure autosave decisions for the exam station. The component owns timers and
// requests; this module decides when to send and what to tell the employee.
// Edits are counted so a reply for an older snapshot never marks newer
// answers as saved.

export const DEBOUNCE_MS = 800;
export const MAX_BACKOFF_MS = 30_000;

export type SaveStop = "conflict" | "ended" | "expired";

export type AutosaveState = {
  /** Number of local edits so far. */
  edits: number;
  /** Edits confirmed by the server. */
  savedEdits: number;
  /** Edits included in the request now in flight, or null. */
  sendingEdits: number | null;
  lastEditAt: number | null;
  lastSavedAt: number | null;
  failures: number;
  retryAt: number | null;
  offline: boolean;
  stopped: SaveStop | null;
};

export type AutosaveDecision =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "save" }
  | { kind: "wait"; ms: number };

export type SaveLabel = "saved" | "saving" | "unsaved" | "retrying" | "offline" | "stopped";

export const initialAutosave = (savedAt: number | null = null): AutosaveState => ({
  edits: 0,
  savedEdits: 0,
  sendingEdits: null,
  lastEditAt: null,
  lastSavedAt: savedAt,
  failures: 0,
  retryAt: null,
  offline: false,
  stopped: null,
});

/** 1 s, 2 s, 4 s, 8 s, 16 s, then 30 s between retries. */
export function backoffDelay(failures: number) {
  if (failures <= 0) return 0;
  return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (failures - 1));
}

export const hasUnsaved = (state: AutosaveState) => state.edits > state.savedEdits;

export function edited(state: AutosaveState, now: number): AutosaveState {
  return { ...state, edits: state.edits + 1, lastEditAt: now };
}

export function saveStarted(state: AutosaveState): AutosaveState {
  return { ...state, sendingEdits: state.edits };
}

export function saveSucceeded(state: AutosaveState, now: number): AutosaveState {
  const sent = state.sendingEdits ?? state.savedEdits;
  return {
    ...state,
    savedEdits: Math.max(state.savedEdits, sent),
    sendingEdits: null,
    lastSavedAt: now,
    failures: 0,
    retryAt: null,
    offline: false,
  };
}

export function saveFailed(
  state: AutosaveState,
  now: number,
  failure: { offline?: boolean; stop?: SaveStop | null } = {},
): AutosaveState {
  const failures = state.failures + 1;
  return {
    ...state,
    sendingEdits: null,
    failures,
    retryAt: failure.stop ? null : now + backoffDelay(failures),
    offline: Boolean(failure.offline),
    stopped: failure.stop ?? state.stopped,
  };
}

export function connectionChanged(state: AutosaveState, online: boolean, now: number) {
  if (online && state.offline)
    // Coming back online retries straight away.
    return { ...state, offline: false, retryAt: now };
  if (!online) return { ...state, offline: true };
  return state;
}

/**
 * What to do now. `flush` is set on navigation, review and submit: it skips the
 * debounce but still respects an in-flight request and a retry backoff.
 */
export function decide(state: AutosaveState, now: number, flush = false): AutosaveDecision {
  if (state.stopped) return { kind: "idle" };
  if (state.sendingEdits !== null) return { kind: "busy" };
  if (!hasUnsaved(state)) return { kind: "idle" };
  if (state.retryAt !== null && now < state.retryAt) {
    return flush && !state.offline ? { kind: "save" } : { kind: "wait", ms: state.retryAt - now };
  }
  if (state.retryAt !== null) return { kind: "save" };
  if (flush) return { kind: "save" };
  const since = state.lastEditAt === null ? DEBOUNCE_MS : now - state.lastEditAt;
  return since >= DEBOUNCE_MS ? { kind: "save" } : { kind: "wait", ms: DEBOUNCE_MS - since };
}

export function saveLabel(state: AutosaveState): SaveLabel {
  if (state.stopped) return "stopped";
  if (state.sendingEdits !== null) return "saving";
  if (!hasUnsaved(state)) return "saved";
  if (state.offline) return "offline";
  if (state.failures > 0) return "retrying";
  return "unsaved";
}

export function saveMessage(state: AutosaveState, formatTime: (ms: number) => string) {
  switch (saveLabel(state)) {
    case "saved":
      return state.lastSavedAt === null
        ? "Answers save automatically"
        : `Saved at ${formatTime(state.lastSavedAt)}`;
    case "saving":
      return "Saving…";
    case "unsaved":
      return "Not saved yet";
    case "retrying":
      return "Not saved yet. Trying again…";
    case "offline":
      return "Not saved yet. No connection, your answers stay on this screen.";
    case "stopped":
      return state.stopped === "conflict"
        ? "Not saved. This exam was changed elsewhere, ask HR for help."
        : "This exam session has ended.";
  }
}
