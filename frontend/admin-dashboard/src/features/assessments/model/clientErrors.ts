// Spec 021 part 3: the last client errors a page saw, attached to a "Report a
// problem" and (on the exam page) sent as `client_error` entries. A small ring
// buffer of window errors, unhandled promise rejections and failed requests.
//
// Never holds answers or secrets: messages are cut short, request addresses
// lose their query string, and only the request path is kept. Pure apart from
// `captureWindowErrors`, which takes the event target to listen on (tested
// with a stand-in). Tested in client-errors.test.ts.

export type ClientErrorKind = "error" | "rejection" | "fetch";

export type ClientError = {
  at: string;
  kind: ClientErrorKind;
  message: string;
  source: string;
  status?: number;
};

/** The server keeps at most 20 per report (contract section 3). */
export const CLIENT_ERRORS_MAX = 20;
const MESSAGE_MAX = 300;
const SOURCE_MAX = 200;

/** A request or script address without its query or fragment, cut to fit. */
export function cleanSource(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  const bare = value.split(/[?#]/, 1)[0] ?? "";
  return bare.slice(0, SOURCE_MAX);
}

/** Message text on one line, cut to fit. */
export function cleanMessage(value: unknown): string {
  const text =
    typeof value === "string"
      ? value
      : value instanceof Error
        ? value.message || value.name
        : value === undefined || value === null
          ? ""
          : String(value);
  return text.replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX);
}

export function clientError(
  kind: ClientErrorKind,
  message: unknown,
  source?: unknown,
  status?: number,
  at: Date = new Date(),
): ClientError {
  return {
    at: at.toISOString(),
    kind,
    message: cleanMessage(message),
    source: cleanSource(source),
    ...(typeof status === "number" && Number.isFinite(status) ? { status } : {}),
  };
}

export type ClientErrorLog = {
  add: (entry: ClientError) => void;
  /** Oldest first, at most `size`. */
  list: () => ClientError[];
  clear: () => void;
  /** Called after each add (the exam page sends them on). */
  subscribe: (listener: (entry: ClientError) => void) => () => void;
};

/** A fixed-size ring: the newest `size` errors, oldest dropped first. */
export function createClientErrorLog(size = CLIENT_ERRORS_MAX): ClientErrorLog {
  const limit = Math.max(1, Math.floor(size));
  let entries: ClientError[] = [];
  const listeners = new Set<(entry: ClientError) => void>();
  return {
    add(entry) {
      entries = [...entries, entry].slice(-limit);
      for (const listener of listeners) {
        try {
          listener(entry);
        } catch {
          // A listener never breaks the page.
        }
      }
    },
    list: () => [...entries],
    clear() {
      entries = [];
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The page's one log (the exam page and the questionnaire player share it). */
export const clientErrors = createClientErrorLog();

/** Statuses worth keeping for a failed request: none, a timeout, too many, any 5xx. */
export const failedStatus = (status: number) =>
  status === 0 || status === 408 || status === 429 || status >= 500;

type ErrorTarget = {
  addEventListener: (type: string, listener: (event: unknown) => void) => void;
  removeEventListener: (type: string, listener: (event: unknown) => void) => void;
};

/**
 * Listens for window errors and unhandled rejections on `target`; returns the
 * stop function. Calling it twice on the same target installs once.
 */
const installed = new WeakMap<object, { count: number; stop: () => void }>();

export function captureWindowErrors(
  target: ErrorTarget,
  log: ClientErrorLog = clientErrors,
): () => void {
  const existing = installed.get(target);
  if (existing) {
    existing.count += 1;
    return release(target);
  }
  const onError = (event: unknown) => {
    const value = event as { message?: unknown; error?: unknown; filename?: unknown };
    log.add(clientError("error", value.message || value.error, value.filename));
  };
  const onRejection = (event: unknown) => {
    log.add(clientError("rejection", (event as { reason?: unknown }).reason));
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  installed.set(target, {
    count: 1,
    stop: () => {
      target.removeEventListener("error", onError);
      target.removeEventListener("unhandledrejection", onRejection);
    },
  });
  return release(target);
}

function release(target: object) {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const entry = installed.get(target);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count <= 0) {
      entry.stop();
      installed.delete(target);
    }
  };
}

/** Sends at most `limit` entries per `windowMs` (the server allows 20 a minute). */
export function sendLimiter(limit = 20, windowMs = 60_000) {
  let sent: number[] = [];
  return (now = Date.now()) => {
    sent = sent.filter((time) => now - time < windowMs);
    if (sent.length >= limit) return false;
    sent.push(now);
    return true;
  };
}
