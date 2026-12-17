// Spec 022: hold the idle alert while the employee takes an exam (R03/R09).
//
// The server owns the decision: GET /agent/exam-hold returns
// { active, hold_until, attempt_id, server_time } for this device's employee.
// The heartbeat answer carries `exam_hold_check: true` while an exam attempt is
// in progress, which starts the polling; while held we re-check every 30 s.
//
// What a hold changes: only the pop-up and focus-taking (idle alert overlay,
// always-on-top attention, update attention, tracking-start and manual-pause
// prompts). Idle is still measured and recorded exactly as without a hold.
//
// Rules this module enforces:
//   - A hold ends at the server's hold_until, measured on a monotonic clock from
//     when the poll was sent; it never lasts longer than hold_until.
//   - A failed poll means NO hold (fail open to today's alerts).
//   - Malformed data means no hold.
//   - The tracker's own exam window holds only while the server confirms an
//     exam: until the confirmed hold_until, and after a failed poll at most
//     EXAM_WINDOW_GRACE_MS after the last answer that said active. An open
//     window alone (no attempt, or the attempt ended) holds nothing.

export const EXAM_HOLD_POLL_MS = 30_000;
/** How long an open exam window keeps holding after the last "active" answer. */
export const EXAM_WINDOW_GRACE_MS = 10 * 60_000;
const MIN_RETRY_MS = 1_000;

export type ExamHoldServerState = {
  active?: unknown;
  hold_until?: unknown;
  attempt_id?: unknown;
  server_time?: unknown;
} | null;

export type ExamHoldState = {
  /** Monotonic-clock time when the hold ends; null = no server hold. */
  holdUntilMs: number | null;
};

export const NOT_HELD: ExamHoldState = Object.freeze({ holdUntilMs: null });

function parseTime(value: unknown): number | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Turn one server answer into a local hold. */
export function applyExamHoldServerState(
  raw: ExamHoldServerState,
  requestedAtMs: number,
  wallClockMs: number,
): ExamHoldState {
  if (!raw || typeof raw !== "object" || raw.active !== true) return NOT_HELD;
  const until = parseTime(raw.hold_until);
  if (until === null) return NOT_HELD;
  const reference = parseTime(raw.server_time) ?? wallClockMs;
  const remaining = until - reference;
  if (!(remaining > 0)) return NOT_HELD;
  return { holdUntilMs: requestedAtMs + remaining };
}

/** A failed poll: no hold. The alerts behave exactly as today. */
export function applyExamHoldFetchFailure(): ExamHoldState {
  return NOT_HELD;
}

export function isServerHoldActive(state: ExamHoldState, nowMs: number): boolean {
  return state.holdUntilMs !== null && nowMs < state.holdUntilMs;
}

/**
 * Last server confirmation that an exam is in progress, kept across failed
 * polls (a successful "not active" answer clears it).
 */
export type ExamConfirmation = {
  /** Monotonic time the last "active" answer was requested; null = none. */
  activeAtMs: number | null;
  /** That answer's hold end (monotonic). */
  holdUntilMs: number | null;
};

export const NO_CONFIRMATION: ExamConfirmation = Object.freeze({ activeAtMs: null, holdUntilMs: null });

/**
 * The tracker's exam window holds only while an exam is confirmed: never past
 * the confirmed hold_until and never more than EXAM_WINDOW_GRACE_MS after the
 * last "active" answer. Null = the window alone holds nothing.
 */
export function examWindowHoldEndMs(confirmation: ExamConfirmation): number | null {
  if (confirmation.activeAtMs === null || confirmation.holdUntilMs === null) return null;
  return Math.min(confirmation.activeAtMs + EXAM_WINDOW_GRACE_MS, confirmation.holdUntilMs);
}

export function isExamWindowHoldActive(
  confirmation: ExamConfirmation,
  nowMs: number,
  examWindowOpen: boolean,
): boolean {
  if (!examWindowOpen) return false;
  const end = examWindowHoldEndMs(confirmation);
  return end !== null && nowMs < end;
}

/**
 * Held while the server says so, or while the tracker's own exam window is
 * open and an exam was recently confirmed (see isExamWindowHoldActive).
 */
export function isExamHeld(
  state: ExamHoldState,
  nowMs: number,
  examWindowOpen: boolean,
  confirmation: ExamConfirmation = NO_CONFIRMATION,
): boolean {
  return isServerHoldActive(state, nowMs) || isExamWindowHoldActive(confirmation, nowMs, examWindowOpen);
}

/**
 * When to poll next: every 30 s while held (or the exam window is open), and
 * right at the end of a server hold; null = stop polling until the heartbeat
 * asks again.
 */
export function nextExamHoldPollMs(
  state: ExamHoldState,
  nowMs: number,
  examWindowOpen: boolean,
  confirmation: ExamConfirmation = NO_CONFIRMATION,
): number | null {
  if (isServerHoldActive(state, nowMs) && state.holdUntilMs !== null) {
    return Math.max(MIN_RETRY_MS, Math.min(EXAM_HOLD_POLL_MS, state.holdUntilMs - nowMs));
  }
  if (!examWindowOpen) return null;
  // Re-check right when the window's grace ends, so the release is on time.
  const graceEnd = examWindowHoldEndMs(confirmation);
  if (graceEnd !== null && graceEnd > nowMs) {
    return Math.max(MIN_RETRY_MS, Math.min(EXAM_HOLD_POLL_MS, graceEnd - nowMs));
  }
  return EXAM_HOLD_POLL_MS;
}

/** Heartbeat answer asks for an exam-hold poll. Anything but `true` = no. */
export function heartbeatAsksForExamHoldPoll(raw: unknown): boolean {
  return (
    typeof raw === "object" &&
    raw !== null &&
    (raw as { exam_hold_check?: unknown }).exam_hold_check === true
  );
}

/**
 * What to do with a focus-taking prompt (idle alert, tracking start, manual
 * pause reminder, update attention) right now.
 *   - "hold": keep it pending, do not take focus.
 *   - "show": show it as today.
 */
export function attentionDecision(held: boolean): "hold" | "show" {
  return held ? "hold" : "show";
}

/** When a hold ends, a pending prompt is shown as today; nothing pending = nothing. */
export function releaseDecision(input: {
  held: boolean;
  promptPending: boolean;
}): "show" | "none" | "keep" {
  if (input.held) return "keep";
  return input.promptPending ? "show" : "none";
}

type Timer = ReturnType<typeof setTimeout>;

export type ExamHoldMonitorOptions = {
  fetchState: () => Promise<ExamHoldServerState>;
  examWindowOpen: () => boolean;
  /** Called when the held/not-held decision changes. */
  onChange: (held: boolean) => void;
  now?: () => number;
  wallClock?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => Timer;
  clearTimer?: (timer: Timer) => void;
};

export function createExamHoldMonitor(options: ExamHoldMonitorOptions) {
  const now = options.now ?? (() => performance.now());
  const wallClock = options.wallClock ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
  let state: ExamHoldState = NOT_HELD;
  let timer: Timer | null = null;
  let inFlight = false;
  let generation = 0;
  let lastHeld = false;
  // End of the last exam the server confirmed. Unlike `state` it survives a
  // failed poll: it never holds anything, it only says "an exam may still be
  // running", so a prompt shown then is reported as a focus event.
  let knownExamUntilMs: number | null = null;
  // Last "active" answer; lets an open exam window keep holding for a bounded
  // time across failed polls (EXAM_WINDOW_GRACE_MS, never past hold_until).
  let confirmation: ExamConfirmation = NO_CONFIRMATION;

  function heldNow(): boolean {
    return isExamHeld(state, now(), options.examWindowOpen(), confirmation);
  }

  function evaluate() {
    const held = heldNow();
    if (held !== lastHeld) {
      lastHeld = held;
      options.onChange(held);
    }
  }

  function schedule() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    const delay = nextExamHoldPollMs(state, now(), options.examWindowOpen(), confirmation);
    if (delay === null) return;
    timer = setTimer(() => {
      timer = null;
      void poll();
    }, delay);
    (timer as { unref?: () => void }).unref?.();
  }

  async function poll() {
    if (inFlight) return;
    inFlight = true;
    const startedGeneration = generation;
    const requestedAt = now();
    try {
      const raw = await options.fetchState();
      if (startedGeneration === generation) {
        state = applyExamHoldServerState(raw, requestedAt, wallClock());
        knownExamUntilMs = state.holdUntilMs;
        confirmation =
          state.holdUntilMs !== null
            ? { activeAtMs: requestedAt, holdUntilMs: state.holdUntilMs }
            : NO_CONFIRMATION;
      }
    } catch {
      if (startedGeneration === generation) state = applyExamHoldFetchFailure();
    } finally {
      inFlight = false;
      evaluate();
      schedule();
    }
  }

  return {
    poll,
    /** The tracker's exam window opened or closed. */
    examWindowChanged() {
      evaluate();
      if (options.examWindowOpen()) void poll();
      else schedule();
    },
    /** Identity change: forget any hold at once. */
    reset() {
      generation += 1;
      state = NOT_HELD;
      knownExamUntilMs = null;
      confirmation = NO_CONFIRMATION;
      if (timer !== null) clearTimer(timer);
      timer = null;
      evaluate();
    },
    stop() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
    isHeld(): boolean {
      return heldNow();
    },
    /** True while the last successful answer said an exam is in progress. */
    serverHoldActive(): boolean {
      return isServerHoldActive(state, now());
    },
    /** An exam may be running (window open, or last confirmed hold not over). */
    examMayBeActive(): boolean {
      return options.examWindowOpen() || (knownExamUntilMs !== null && now() < knownExamUntilMs);
    },
    snapshot(): ExamHoldState {
      return state;
    },
  };
}

// ---- focus events ------------------------------------------------------------

export type FocusEventKind = "idle_alert" | "update" | "tracking_start" | "pause_reminder" | "other";

export type FocusEventPayload = {
  client_event_id: string;
  kind: FocusEventKind;
  shown_at: string;
  hidden_at: string | null;
};

/**
 * Records each focus-taking window/attention shown while an exam is active and
 * sends it to POST /agent/focus-events (upsert by client_event_id). A failed
 * send stays queued (at most `maxPending`) and is retried by `flush()`.
 */
export function createFocusEventTracker(options: {
  post: (event: FocusEventPayload) => Promise<unknown>;
  newId: () => string;
  nowIso: () => string;
  maxPending?: number;
}) {
  const maxPending = options.maxPending ?? 50;
  const open = new Map<string, FocusEventPayload>();
  const pending = new Map<string, FocusEventPayload>();
  let generation = 0;

  async function send(event: FocusEventPayload) {
    pending.set(event.client_event_id, event);
    while (pending.size > maxPending) {
      const oldest = pending.keys().next().value;
      if (oldest === undefined) break;
      pending.delete(oldest);
    }
    try {
      await options.post(event);
      if (pending.get(event.client_event_id) === event) pending.delete(event.client_event_id);
    } catch {
      // kept for flush()
    }
  }

  return {
    shown(kind: FocusEventKind): string {
      const event: FocusEventPayload = {
        client_event_id: options.newId(),
        kind,
        shown_at: options.nowIso(),
        hidden_at: null,
      };
      open.set(event.client_event_id, event);
      void send(event);
      return event.client_event_id;
    },
    hidden(id: string | null) {
      if (!id) return;
      const event = open.get(id);
      if (!event) return;
      open.delete(id);
      void send({ ...event, hidden_at: options.nowIso() });
    },
    async flush() {
      const startedGeneration = generation;
      for (const event of [...pending.values()]) {
        if (generation !== startedGeneration) return;
        await send(event);
      }
    },
    /** Identity change: drop every open and queued event (never sent with the next token). */
    clear() {
      generation += 1;
      open.clear();
      pending.clear();
    },
    pendingCount(): number {
      return pending.size;
    },
    openCount(): number {
      return open.size;
    },
  };
}
