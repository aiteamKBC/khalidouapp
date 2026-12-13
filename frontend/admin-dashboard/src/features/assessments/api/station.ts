// Exam-station HTTP client. Separate from the admin and portal clients on
// purpose: it never reads or sends their tokens.
//   - X-Exam-Device: the device credential, the only thing kept in storage.
//   - Authorization: the station session token, held in this module's memory
//     only (never localStorage/sessionStorage/cookies), dropped on sign-out.
import { API_BASE_URL, ApiClientError } from "@/api/client";
import type { CandidateExamList } from "../model/candidates";
import type { Language, StationDevice } from "../model/contracts";
import { stationPersonOf } from "../model/stationCandidate";
import type { StationAttemptView, StationIntroView, StationSignInView } from "../model/stationView";

export const DEVICE_STORAGE_KEY = "khaliduo.examDevice";
const TIMEOUT_MS = 20_000;

export type StationPairResult = { device_id: string; device_name: string; credential: string };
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
};

let sessionToken: string | null = null;

export const hasStationSession = () => sessionToken !== null;
export const clearStationSession = () => {
  sessionToken = null;
};

export function readDeviceCredential(): string | null {
  try {
    const value = window.localStorage.getItem(DEVICE_STORAGE_KEY);
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export function forgetDeviceCredential() {
  try {
    window.localStorage.removeItem(DEVICE_STORAGE_KEY);
  } catch {
    // Storage blocked: nothing to forget.
  }
}

function saveDeviceCredential(credential: string) {
  window.localStorage.setItem(DEVICE_STORAGE_KEY, credential);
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
  /** Send the device credential (every call but /pair). */
  device?: boolean;
  /** Send the station session token. */
  session?: boolean;
  keepalive?: boolean;
  raw?: boolean;
};

async function send(path: string, options: Options): Promise<Response> {
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.device !== false) {
    const credential = readDeviceCredential();
    if (!credential)
      throw new ApiClientError("This device is not registered.", "EXAM_DEVICE_UNKNOWN", 401);
    headers.set("X-Exam-Device", credential);
  }
  if (options.session) {
    if (!sessionToken)
      throw new ApiClientError("Your session ended. Sign in again.", "EXAM_SESSION_ENDED", 401);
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

async function call<T>(path: string, options: Options = {}): Promise<T> {
  const res = await send(path, options);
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
    // A session the server no longer accepts is gone for good on this device.
    if (code === "EXAM_SESSION_ENDED" || code === "EXAM_CODE_LOCKED") clearStationSession();
    throw new ApiClientError(body?.error?.message ?? `API ${res.status}`, code, res.status);
  }
  return (body?.data ?? (undefined as T)) as T;
}

// ---- device ---------------------------------------------------------------

export async function stationPair(pairingCode: string) {
  const result = await call<StationPairResult>("/exam-station/pair", {
    method: "POST",
    body: { pairing_code: pairingCode },
    device: false,
  });
  saveDeviceCredential(result.credential);
  return { device_id: result.device_id, device_name: result.device_name };
}

export const stationDevice = (signal?: AbortSignal) =>
  call<StationDevice>("/exam-station/device", { signal });

// ---- session ----------------------------------------------------------------

export async function stationSignIn(email: string, password: string) {
  clearStationSession();
  const result = await call<StationSignInView>("/exam-station/sign-in", {
    method: "POST",
    body: { email, password },
  });
  sessionToken = result.session_token;
  return {
    employee_name: result.employee_name,
    expires_at: result.expires_at,
    attempt_id: result.attempt_id ?? null,
    person: stationPersonOf(result.person),
  };
}

/** Always forgets the token locally, even when the server can't be reached. */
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

// ---- candidate (spec 014) -------------------------------------------------------
// A candidate's session gets its exam list from his one candidate code. These
// responses never carry a score; the screens copy only the fields they show.

export const stationCandidateUnlock = (code: string) =>
  call<CandidateExamList>("/exam-station/candidate/unlock", {
    method: "POST",
    body: { code },
    session: true,
  });

export const stationCandidateExams = (signal?: AbortSignal) =>
  call<CandidateExamList>("/exam-station/candidate/exams", { signal, session: true });

export const stationCandidateOpen = (requestId: string) =>
  call<StationIntroView>(`/exam-station/candidate/exams/${encodeURIComponent(requestId)}/open`, {
    method: "POST",
    session: true,
  });

// ---- attempt ------------------------------------------------------------------

export const stationRedeem = (code: string) =>
  call<StationIntroView>("/exam-station/redeem", { method: "POST", body: { code }, session: true });

/** The intro of an attempt opened earlier with a code but not started yet (resume). */
export const stationIntro = (signal?: AbortSignal) =>
  call<StationIntroView>("/exam-station/attempt/intro", { signal, session: true });

export const stationStart = (language: Language, expectedRevision: number) =>
  call<StationAttemptView>("/exam-station/attempt/start", {
    method: "POST",
    body: { language, expected_revision: expectedRevision },
    session: true,
  });

export const stationAttempt = (signal?: AbortSignal) =>
  call<StationAttemptView>("/exam-station/attempt", { signal, session: true });

export const stationSave = (body: StationAnswerBody) =>
  call<StationSaveResult>("/exam-station/attempt/answers", { method: "PUT", body, session: true });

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
