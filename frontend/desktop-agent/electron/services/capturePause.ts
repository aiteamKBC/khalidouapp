// Screenshot pause while the employee answers the anonymous staff survey or the
// monthly wellbeing check-in (spec 013, R09). The server owns the decision:
// GET /agent/capture-pause returns { paused, paused_until, server_time } for this
// device's employee, and a pause lives at most 120 s unless the open survey or
// check-in renews it.
//
// Rules this module enforces:
//   - While paused, a screenshot is skipped: not blurred, not queued.
//   - Fail OPEN to normal capture: a pause ends at the server's paused_until,
//     measured on a monotonic clock from when the poll was sent, and never
//     lasts longer than the server TTL past the last answer.
//   - A failed poll keeps the last known pause only until its own end; it never
//     starts or extends one.
//   - Malformed data means "not paused".
//   - Tracking time, idle and attendance are not touched here.

export const CAPTURE_PAUSE_POLL_MS = 30_000;
export const CAPTURE_PAUSE_MAX_MS = 120_000;
const MIN_RETRY_MS = 1_000;

export type CapturePauseServerState = {
  paused?: unknown;
  paused_until?: unknown;
  server_time?: unknown;
} | null;

export type CapturePauseState = {
  /** Monotonic-clock time when capture may resume; null = not paused. */
  pausedUntilMs: number | null;
};

export const NOT_PAUSED: CapturePauseState = Object.freeze({ pausedUntilMs: null });

function parseTime(value: unknown): number | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Turn one server answer into a local pause.
 *
 * `requestedAtMs` is the monotonic time the poll was sent (so network latency
 * can only shorten the pause), `wallClockMs` the local wall clock, used only
 * when the server sent no server_time.
 */
export function applyServerState(
  raw: CapturePauseServerState,
  requestedAtMs: number,
  wallClockMs: number,
): CapturePauseState {
  if (!raw || typeof raw !== "object" || raw.paused !== true) return NOT_PAUSED;
  const until = parseTime(raw.paused_until);
  if (until === null) return NOT_PAUSED;
  const reference = parseTime(raw.server_time) ?? wallClockMs;
  const remaining = Math.min(until - reference, CAPTURE_PAUSE_MAX_MS);
  if (!(remaining > 0)) return NOT_PAUSED;
  return { pausedUntilMs: requestedAtMs + remaining };
}

/** A failed poll: keep the last known pause only until its own end. */
export function applyFetchFailure(
  previous: CapturePauseState,
  nowMs: number,
): CapturePauseState {
  return isCapturePaused(previous, nowMs) ? previous : NOT_PAUSED;
}

export function isCapturePaused(state: CapturePauseState, nowMs: number): boolean {
  return state.pausedUntilMs !== null && nowMs < state.pausedUntilMs;
}

/** Poll at most every 30 s; while paused, also re-check right when it ends. */
export function nextPollDelayMs(state: CapturePauseState, nowMs: number): number {
  if (!isCapturePaused(state, nowMs) || state.pausedUntilMs === null) {
    return CAPTURE_PAUSE_POLL_MS;
  }
  return Math.max(MIN_RETRY_MS, Math.min(CAPTURE_PAUSE_POLL_MS, state.pausedUntilMs - nowMs));
}

/**
 * A heartbeat answer may ask for an immediate poll: the employee just opened
 * the staff survey or a check-in and the page waits for this device to
 * confirm the pause before showing any question. Anything but `true` = no.
 */
export function heartbeatAsksForPausePoll(raw: unknown): boolean {
  return (
    typeof raw === "object" &&
    raw !== null &&
    (raw as { capture_pause_check?: unknown }).capture_pause_check === true
  );
}

type Timer = ReturnType<typeof setTimeout>;

export type CapturePauseMonitorOptions = {
  fetchState: () => Promise<CapturePauseServerState>;
  /** Monotonic clock in ms. */
  now?: () => number;
  wallClock?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => Timer;
  clearTimer?: (timer: Timer) => void;
};

/** Small polling loop around the pure rules above. */
export function createCapturePauseMonitor(options: CapturePauseMonitorOptions) {
  const now = options.now ?? (() => performance.now());
  const wallClock = options.wallClock ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
  let state: CapturePauseState = NOT_PAUSED;
  let timer: Timer | null = null;
  let running = false;
  let inFlight = false;
  let generation = 0;

  function schedule() {
    if (!running) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void poll();
    }, nextPollDelayMs(state, now()));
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
        state = applyServerState(raw, requestedAt, wallClock());
      }
    } catch {
      if (startedGeneration === generation) state = applyFetchFailure(state, now());
    } finally {
      inFlight = false;
      schedule();
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      void poll();
    },
    stop() {
      running = false;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
    /** Identity change (sign-out, re-enrolment): forget any pause at once. */
    reset() {
      generation += 1;
      state = NOT_PAUSED;
    },
    poll,
    isPaused(): boolean {
      return isCapturePaused(state, now());
    },
    snapshot(): CapturePauseState {
      return state;
    },
  };
}
