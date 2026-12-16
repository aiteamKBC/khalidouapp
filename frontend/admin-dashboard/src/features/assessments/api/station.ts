// Exam page (/exam) HTTP client, spec 015. Separate from the admin and portal
// clients on purpose:
//   - Authorization: the exam session token, held in this module's memory and
//     in this tab's sessionStorage so a page reload keeps the person signed in
//     (owner, 14 Dec). Never localStorage or cookies: closing the tab, signing
//     out, an idle sign-out or a session the server ended forgets it.
//   - The employee portal token is sent once, and only to /sign-in/portal,
//     when the person chooses "Continue as <name>". It is never stored here
//     and this client never signs the portal session out.
import { API_BASE_URL, ApiClientError } from "@/api/client";
import type { Language } from "../model/contracts";
import { stationPersonOf } from "../model/stationList";
import { clientError, clientErrors, failedStatus, type ClientError } from "../model/clientErrors";
import type { ProblemBody } from "../model/problemReport";
import type { ExitReport, ExitResult } from "../model/stationExits";
import type {
  StationAttemptView,
  StationExamList,
  StationIntroView,
  StationLeave,
  StationSignInView,
} from "../model/stationView";

const TIMEOUT_MS = 20_000;

export type StationSaveResult = {
  revision: number;
  saved_at: string;
  server_time: string;
  deadline: string;
};
export type StationAnswerBody = {
  answers: Record<string, unknown>;
  flags: string[];
  expected_revision: number;
  /** Running totals for leaving the exam page (spec 015, section 5). */
  leave?: StationLeave;
};

/** What a sign-in tells the screens; the token itself stays in this module. */
export type StationSignedIn = Omit<StationSignInView, "session_token">;

let sessionToken: string | null = null;

const STORE_KEY = "khaliduo.exam.session";

/** What a reload needs to put the person back where they were. */
type StoredSession = StationSignedIn & { token: string };

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function writeStored(value: StoredSession) {
  try {
    tabStorage()?.setItem(STORE_KEY, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the session still works until the page reloads.
  }
}

function readStored(): StoredSession | null {
  try {
    const raw = tabStorage()?.getItem(STORE_KEY);
    const value = raw ? (JSON.parse(raw) as Partial<StoredSession>) : null;
    if (!value || typeof value.token !== "string" || !value.token) return null;
    return value as StoredSession;
  } catch {
    return null;
  }
}

export const hasStationSession = () => sessionToken !== null;
export const clearStationSession = () => {
  sessionToken = null;
  try {
    tabStorage()?.removeItem(STORE_KEY);
  } catch {
    // Nothing stored.
  }
};

/**
 * After a page reload: the session this tab signed in with, unless it has
 * expired. The server still decides; a session it no longer accepts is
 * forgotten on the first call.
 */
export function restoreStationSession(now = Date.now()): StationSignedIn | null {
  const stored = readStored();
  if (!stored) return null;
  const expires = Date.parse(stored.expires_at);
  if (Number.isFinite(expires) && expires <= now) {
    clearStationSession();
    return null;
  }
  sessionToken = stored.token;
  const { token: _token, ...view } = stored;
  return view;
}

/** Keeps the stored copy in step when an employee's code opens or closes his list. */
export function rememberStationList(listOpen: boolean) {
  const stored = readStored();
  if (!stored || stored.token !== sessionToken || stored.list_open === listOpen) return;
  writeStored({ ...stored, list_open: listOpen });
}

type Envelope<T> = {
  success?: boolean;
  data?: T;
  error?: { code?: string; message?: string };
};

type Options = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  /** Send the exam session token. */
  session?: boolean;
  /** Send this bearer token instead (portal sign-in only). */
  bearer?: string;
  keepalive?: boolean;
};

async function send(path: string, options: Options): Promise<Response> {
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.bearer) headers.set("Authorization", `Bearer ${options.bearer}`);
  else if (options.session) {
    if (!sessionToken)
      throw new ApiClientError(
        "This exam session has ended. Sign in again.",
        "EXAM_SESSION_ENDED",
        401,
      );
    headers.set("Authorization", `Bearer ${sessionToken}`);
  }
  const controller = new AbortController();
  const forward = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) forward();
  else options.signal?.addEventListener("abort", forward, { once: true });
  const timer = globalThis.setTimeout(() => controller.abort("timeout"), TIMEOUT_MS);
  try {
    return await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
      keepalive: options.keepalive,
      cache: "no-store",
      credentials: "omit",
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiClientError(
      controller.signal.reason === "timeout"
        ? "The server took too long to respond."
        : "Can't reach Khaliduo.",
      controller.signal.reason === "timeout" ? "NETWORK_TIMEOUT" : "NETWORK_ERROR",
      0,
    );
  } finally {
    globalThis.clearTimeout(timer);
    options.signal?.removeEventListener("abort", forward);
  }
}

/** Spec 021: a failed request joins the page's last client errors (path only). */
function noteFailure(path: string, code: string, status: number) {
  if (path === CLIENT_ERRORS_PATH || !failedStatus(status)) return;
  // Code, path and status only: never the request or response body.
  clientErrors.add(clientError("fetch", code, path, status, new Date(), "RequestFailed"));
}

const CLIENT_ERRORS_PATH = "/exam-station/client-errors";

async function call<T>(path: string, options: Options = {}): Promise<T> {
  let res: Response;
  try {
    res = await send(path, options);
  } catch (error) {
    if (error instanceof ApiClientError) noteFailure(path, error.code ?? "NETWORK_ERROR", 0);
    throw error;
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: Envelope<T> | null = null;
  try {
    body = text ? (JSON.parse(text) as Envelope<T>) : null;
  } catch {
    body = null;
  }
  if (!res.ok || body?.success === false) {
    const code = body?.error?.code ?? (res.status === 401 ? "UNAUTHORIZED" : "API_ERROR");
    noteFailure(path, code, res.status);
    // A session the server no longer accepts is gone for good in this tab.
    if (options.session && (code === "EXAM_SESSION_ENDED" || res.status === 401))
      clearStationSession();
    throw new ApiClientError(body?.error?.message ?? `API ${res.status}`, code, res.status);
  }
  return (body?.data ?? (undefined as T)) as T;
}

// ---- session ----------------------------------------------------------------

function signedIn(result: StationSignInView): StationSignedIn {
  sessionToken = result.session_token;
  const person = stationPersonOf(result.person);
  const view: StationSignedIn = {
    person,
    name: result.name ?? "",
    expires_at: result.expires_at,
    attempt_id: result.attempt_id ?? null,
    list_open: person === "candidate" || result.list_open === true,
    access: result.access === "own_device" ? "own_device" : "code",
  };
  writeStored({ ...view, token: result.session_token });
  return view;
}

/** POST /sign-in: employees and candidates, email and password. */
export async function stationSignIn(email: string, password: string) {
  clearStationSession();
  return signedIn(
    await call<StationSignInView>("/exam-station/sign-in", {
      method: "POST",
      body: { email, password },
    }),
  );
}

/** POST /sign-in/portal: an employee continues with his Khaliduo portal session. */
export async function stationSignInPortal(portalToken: string) {
  clearStationSession();
  return signedIn(
    await call<StationSignInView>("/exam-station/sign-in/portal", {
      method: "POST",
      bearer: portalToken,
    }),
  );
}

/**
 * Spec 022: the Khaliduo tracker's single-use ticket opens an own-device
 * session (no code). The tracker's exam window adds its window key header to
 * every request itself; this page never sees or sends the key.
 */
export async function stationSignInTicket(ticket: string) {
  clearStationSession();
  return signedIn(
    await call<StationSignInView>("/exam-station/sign-in/ticket", {
      method: "POST",
      body: { ticket },
    }),
  );
}

/**
 * Ends the exam session (never the portal session). Always forgets the token
 * locally, even when the server can't be reached.
 */
export async function stationSignOut() {
  const had = sessionToken;
  if (!had) return;
  try {
    await call<void>("/exam-station/sign-out", { method: "POST", session: true, keepalive: true });
  } catch {
    // The server ends idle sessions itself; the local token is gone either way.
  } finally {
    if (sessionToken === had) clearStationSession();
  }
}

// ---- list -------------------------------------------------------------------------

/** POST /redeem: the employee's code opens his list. */
export const stationRedeem = (code: string) =>
  call<StationExamList>("/exam-station/redeem", { method: "POST", body: { code }, session: true });

/** GET /exams: the person's list. */
export const stationExams = (signal?: AbortSignal) =>
  call<StationExamList>("/exam-station/exams", { signal, session: true });

/** POST /exams/{request_id}/open: the details screen of the chosen exam. */
export const stationOpen = (requestId: string) =>
  call<StationIntroView>(`/exam-station/exams/${encodeURIComponent(requestId)}/open`, {
    method: "POST",
    session: true,
  });

// ---- attempt ------------------------------------------------------------------

/** The intro of an attempt opened earlier but not started yet (resume). */
export const stationIntro = (signal?: AbortSignal) =>
  call<StationIntroView>("/exam-station/attempt/intro", { signal, session: true });

export const stationStart = (
  language: Language,
  expectedRevision: number,
  exitRuleAcknowledged = false,
) =>
  call<StationAttemptView>("/exam-station/attempt/start", {
    method: "POST",
    body: {
      language,
      expected_revision: expectedRevision,
      // Spec 021: the "I understand" tick also travels with Start.
      ...(exitRuleAcknowledged ? { exit_rule_acknowledged: true } : {}),
    },
    session: true,
  });

/** Spec 021: the person ticked "I understand" for the exit rule (first time wins). */
export const stationAcknowledgeExits = () =>
  call<unknown>("/exam-station/attempt/acknowledge-exits", { method: "POST", session: true });

/** Spec 021: one finished exit of the exam page; idempotent per client_exit_id. */
export const stationReportExit = (exit: ExitReport, attemptId: string, keepalive = false) =>
  call<ExitResult>("/exam-station/attempt/exits", {
    method: "POST",
    // The attempt named too: after a submit the server still answers 409 for it.
    // sent_at: this computer's clock now; the server corrects the exit's times by
    // its own receipt time minus this, so a wrong clock never moves the exit.
    body: { ...exit, sent_at: new Date().toISOString(), attempt_id: attemptId },
    session: true,
    keepalive,
  });

export const stationAttempt = (signal?: AbortSignal) =>
  call<StationAttemptView>("/exam-station/attempt", { signal, session: true });

export const stationSave = (body: StationAnswerBody, keepalive = false) =>
  call<StationSaveResult>("/exam-station/attempt/answers", {
    method: "PUT",
    body,
    session: true,
    keepalive,
  });

export const stationSubmit = (body: StationAnswerBody) =>
  call<{ status: "submitted" }>("/exam-station/attempt/submit", {
    method: "POST",
    body,
    session: true,
  });

export async function stationFigure(assetId: string, signal?: AbortSignal) {
  const res = await send(`/exam-station/attempt/figures/${encodeURIComponent(assetId)}`, {
    signal,
    session: true,
  });
  if (!res.ok) throw new ApiClientError("Image unavailable.", "FIGURE_UNAVAILABLE", res.status);
  return res.blob();
}

// ---- spec 021: problem reports and page errors ------------------------------------

/** POST /problem-reports: "Report a problem" on the exam page or the exam list. */
export const stationReportProblem = (body: ProblemBody) =>
  call<{ id: string; status: string }>("/exam-station/problem-reports", {
    method: "POST",
    body,
    session: true,
  });

/** POST /client-errors: one error the exam page saw (the server allows 20 a minute). */
export const stationClientError = (entry: ClientError, attemptId: string | null) =>
  call<{ logged: boolean }>(CLIENT_ERRORS_PATH, {
    method: "POST",
    body: { ...entry, ...(attemptId ? { attempt_id: attemptId } : {}) },
    session: true,
  });
