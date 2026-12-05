type Failure = { response?: { status?: number; headers?: Record<string, unknown> } };

/** Only an explicit busy response replaces the normal durable-outbox backoff. */
export function serverBusyRetryDelayMs(error: unknown, wallNow: number, random = Math.random): number | null {
  const response = (error as Failure | null)?.response;
  if (response?.status !== 429) return null;
  const header = response.headers?.["retry-after"] ?? response.headers?.["Retry-After"];
  let milliseconds = 2_000;
  if (typeof header === "string" || typeof header === "number") {
    const value = String(header).trim();
    const seconds = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
    const date = seconds >= 0 ? NaN : Date.parse(value);
    const parsed = Number.isFinite(seconds) ? seconds * 1_000 : date - wallNow;
    // A Node timer must fit its signed 32-bit delay; malformed values use the
    // server's normal two-second admission-control interval.
    if (Number.isFinite(parsed) && parsed >= 0 && parsed < 2_147_000_000) milliseconds = parsed;
  }
  // The server's minimum comes first. Jitter prevents a fleet from retrying
  // together, and is independent of how many prior network failures occurred.
  return Math.max(1_000, milliseconds) + 500 + Math.floor(Math.max(0, Math.min(1, random())) * 1_000);
}

export function createServerBackpressure(deps: {
  now: () => number;
  wallNow: () => number;
  scope: () => string | null;
  ready: () => void;
  random?: () => number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
}) {
  let scope: string | null = null;
  let until = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  const setTimer = deps.setTimer ?? setTimeout;
  const clearTimer = deps.clearTimer ?? clearTimeout;
  function clear() {
    generation++;
    if (timer !== null) clearTimer(timer);
    timer = null;
    until = 0;
    scope = null;
  }
  function remainingMs() {
    if (scope !== deps.scope()) clear();
    return Math.max(0, until - deps.now());
  }
  function schedule() {
    if (timer !== null) clearTimer(timer);
    const scheduledGeneration = ++generation;
    timer = setTimer(() => {
      if (scheduledGeneration !== generation) return;
      timer = null;
      if (scope === null || scope !== deps.scope()) { clear(); return; }
      if (remainingMs() > 0) { schedule(); return; }
      until = 0;
      deps.ready();
    }, remainingMs());
  }
  function defer(error: unknown) {
    const delay = serverBusyRetryDelayMs(error, deps.wallNow(), deps.random);
    const currentScope = deps.scope();
    if (delay === null || currentScope === null) return null;
    if (scope !== currentScope) clear();
    scope = currentScope;
    until = Math.max(until, deps.now() + delay);
    schedule();
    return delay;
  }
  return { defer, remainingMs, clear };
}
