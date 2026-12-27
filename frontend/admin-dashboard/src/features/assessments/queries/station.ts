// Query and action adapters for the exam page (/exam), spec 015.
//
// Isolation: the exam page never uses the app-wide QueryClient. Each sign-in
// gets a brand-new QueryClient (StationQueryScope in stationScope.tsx, keyed by the session key),
// and the previous one is cleared when the key changes or the page
// unmounts. Combined with the in-memory session token in api/station.ts this
// means a second person starts from an empty cache and empty component
// state; nothing about answers is written to browser storage.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import { employeeMe, readEmployeeToken } from "@/api/employee-portal";
import * as api from "../api/station";
import type { Language } from "../model/contracts";
import type { StationAttemptView, StationIntroView, StationLeave } from "../model/stationView";
import { anchorFromServer, type ClockAnchor } from "../model/stationClock";
import {
  connectionChanged,
  decide,
  edited,
  initialAutosave,
  saveFailed,
  saveStarted,
  saveSucceeded,
  type AutosaveState,
  type SaveStop,
} from "../model/stationAutosave";
import { isOfflineStatus, stationErrorOutcome } from "../model/stationErrors";
import { answeredWithin, START_ANSWER_MS } from "../model/stationStart";
import { toggleFlag } from "../model/stationAnswers";
import { createTicketRedeemer } from "../model/stationTicket";
import {
  leaveTotals,
  observeLeave,
  restoreLeave,
  savedLeave,
  type LeaveState,
} from "../model/stationLeave";
import {
  enqueueExit,
  exitFailure,
  exitRetryMs,
  markLeaving,
  observeExit,
  restoreExitQueue,
  EXIT_THRESHOLD_MS,
  restoreExitTracker,
  settleExit,
  stayedOnPage,
  type ExitReport,
  type ExitResult,
  type ExitTracker,
} from "../model/stationExits";

export const stationErrorCode = (error: unknown) =>
  error instanceof ApiClientError ? error.code : null;
export const stationErrorStatus = (error: unknown) =>
  error instanceof ApiClientError ? error.status : 0;
export const stationOutcome = (
  error: unknown,
  context: Parameters<typeof stationErrorOutcome>[2],
) => stationErrorOutcome(stationErrorCode(error), stationErrorStatus(error), context);

// ---- session ----------------------------------------------------------------------

/** Ends the exam session on the server (never the Khaliduo portal session). */
export const endStationSession = () => api.stationSignOut();
/** Forgets the exam session in this tab only; the server keeps it for a later sign-in. */
export const dropStationSession = () => api.clearStationSession();
/** The session this tab had before a page reload, if it is still valid. */
export const restoreStationSession = () => api.restoreStationSession();

// Spec 022: one redeem per ticket while it is in flight (React may mount the
// page twice); nothing is kept once it settles.
const ticketRedeemer = createTicketRedeemer(api.stationSignInTicket);
export const redeemTrackerTicket = (ticket: string) => ticketRedeemer.run(ticket);
/** Records whether an employee's list is open, for the next page reload. */
export const rememberStationList = (listOpen: boolean) => api.rememberStationList(listOpen);

export function useStationSignIn() {
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      api.stationSignIn(email.trim(), password),
  });
}

/**
 * The employee signed in to the Khaliduo portal in this tab, if any. Only the
 * name is kept; the token is read again when he chooses "Continue as".
 * Anything wrong (no token, expired, offline) simply means no offer.
 */
export function usePortalIdentity() {
  return useQuery({
    queryKey: ["station", "portal-identity"],
    queryFn: async ({ signal }) => {
      const token = readEmployeeToken();
      if (!token) return null;
      try {
        const me = await employeeMe(token, signal);
        return me.name ? { name: me.name } : null;
      } catch {
        return null;
      }
    },
    staleTime: Infinity,
    retry: false,
  });
}

/** POST /sign-in/portal with the portal token held in this tab. */
export function usePortalSignIn() {
  return useMutation({
    mutationFn: () => {
      const token = readEmployeeToken();
      if (!token)
        return Promise.reject(
          new ApiClientError("Email or password is incorrect.", "UNAUTHORIZED", 401),
        );
      return api.stationSignInPortal(token);
    },
  });
}

/** Reads the details of the attempt again (after "something changed"). */
export const loadStationIntro = (signal?: AbortSignal) => api.stationIntro(signal);

export type ResumeResult =
  /** Nothing open: back to the list (or the code). */
  | { kind: "none" }
  /** An exam is running: go straight back to it (the timer kept going). */
  | { kind: "exam"; attempt: StationAttemptView }
  /** Opened but not started: back to the details screen. */
  | { kind: "ready"; intro: StationIntroView }
  /** It wasn't started in time and was closed. */
  | { kind: "voided" }
  /** Time ran out while away; the saved answers were submitted. */
  | { kind: "expired" };

/** What this person has open, if anything. */
export async function findOpenAttempt(signal?: AbortSignal): Promise<ResumeResult> {
  try {
    const attempt = await api.stationAttempt(signal);
    if (attempt.status === "in_progress") return { kind: "exam", attempt };
    if (attempt.status === "ready") return { kind: "ready", intro: await api.stationIntro(signal) };
    return { kind: "none" };
  } catch (error) {
    const code = stationErrorCode(error);
    if (code === "EXAM_NO_ATTEMPT") return { kind: "none" };
    if (code === "EXAM_ATTEMPT_VOIDED") return { kind: "voided" };
    if (code === "EXAM_ATTEMPT_EXPIRED") return { kind: "expired" };
    // Network trouble or an ended session: the screen says so, never "no exam".
    throw error;
  }
}

const ATTEMPT_KEY = ["station", "attempt"] as const;

/**
 * After sign-in (when the server reported a running attempt) or when opening
 * an exam is refused because one is already open: find it and say where to go.
 */
export function useOpenAttempt(enabled: boolean) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["station", "open-attempt"],
    queryFn: async ({ signal }) => {
      const result = await findOpenAttempt(signal);
      if (result.kind === "exam") client.setQueryData(ATTEMPT_KEY, result.attempt);
      return result;
    },
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

/** Pressing Start always gets an answer: a stalled reply fails like a lost connection. */
const startAnswer = <T>(work: Promise<T>) =>
  answeredWithin(
    work,
    START_ANSWER_MS,
    () => new ApiClientError("The server took too long to respond.", "NETWORK_TIMEOUT", 0),
  );

export function useStartAttempt() {
  const client = useQueryClient();
  return useMutation({
    // Offline: fail at once with a message instead of pausing until reconnect.
    networkMode: "always",
    mutationFn: ({
      language,
      revision,
      exitRuleAcknowledged = false,
    }: {
      language: Language;
      revision: number;
      exitRuleAcknowledged?: boolean;
    }) => startAnswer(api.stationStart(language, revision, exitRuleAcknowledged)),
    onSuccess: (attempt) => client.setQueryData(ATTEMPT_KEY, attempt),
  });
}

export function useStationAttempt(enabled = true) {
  return useQuery({
    queryKey: ATTEMPT_KEY,
    queryFn: ({ signal }) => api.stationAttempt(signal),
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

export function useStationFigure(assetId: string | null | undefined) {
  return useQuery({
    queryKey: ["station", "figure", assetId],
    queryFn: ({ signal }) => api.stationFigure(String(assetId), signal),
    enabled: Boolean(assetId),
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

// ---- exam session (X4/X5): answers, flags, autosave, server clock -------------

type AnswerMap = Record<string, string | number | null>;

type AutosaveAction =
  | { type: "edit"; now: number }
  | { type: "start" }
  | { type: "ok"; now: number }
  | { type: "fail"; now: number; offline: boolean; stop: SaveStop | null }
  | { type: "online"; online: boolean; now: number };

function autosaveReducer(state: AutosaveState, action: AutosaveAction): AutosaveState {
  switch (action.type) {
    case "edit":
      return edited(state, action.now);
    case "start":
      return saveStarted(state);
    case "ok":
      return saveSucceeded(state, action.now);
    case "fail":
      return saveFailed(state, action.now, { offline: action.offline, stop: action.stop });
    case "online":
      return connectionChanged(state, action.online, action.now);
  }
}

function stopFor(error: unknown): SaveStop | null {
  const code = stationErrorCode(error);
  if (code === "EXAM_SESSION_ENDED" || code === "UNAUTHORIZED") return "ended";
  if (code === "EXAM_ATTEMPT_VOIDED" || code === "EXAM_NO_ATTEMPT") return "ended";
  if (code === "EXAM_ATTEMPT_EXPIRED") return "expired";
  if (code?.endsWith("REVISION_CONFLICT")) return "conflict";
  return null;
}

// ---- leaving the exam page (spec 015, section 5) -----------------------------------
// Counted while an attempt runs and sent with each save and the submit. Never
// shown to the person. Kept per attempt in this tab (memory and
// sessionStorage), so signing in again or reloading continues the count; the
// server keeps the larger total anyway.

const leaveByAttempt = new Map<string, LeaveState>();
const leaveKey = (attemptId: string) => `khaliduo.exam.leave.${attemptId}`;

function loadLeave(attemptId: string): LeaveState {
  const inMemory = leaveByAttempt.get(attemptId);
  if (inMemory) return inMemory;
  try {
    return restoreLeave(JSON.parse(sessionStorage.getItem(leaveKey(attemptId)) ?? "null"));
  } catch {
    return restoreLeave(null);
  }
}

function keepLeave(attemptId: string, state: LeaveState) {
  leaveByAttempt.set(attemptId, state);
  try {
    sessionStorage.setItem(
      leaveKey(attemptId),
      JSON.stringify(savedLeave(state, performance.now())),
    );
  } catch {
    // Storage full or blocked: the in-memory count still goes to the server.
  }
}

/** Counts leaves of the exam page for this attempt; returns the running totals on demand. */
export function useLeaveCounter(attemptId: string): () => StationLeave {
  const state = useRef<LeaveState>(loadLeave(attemptId));
  useEffect(() => {
    // Spec 021: hiding while the page itself unloads (reload, close) is not a
    // leave, as it is not an exit; the person staying clears the mark.
    let leaving = false;
    const record = (signal: { hidden?: boolean; focused?: boolean }) => {
      if (leaving && (signal.hidden === true || signal.focused === false)) return;
      state.current = observeLeave(state.current, signal, performance.now());
      keepLeave(attemptId, state.current);
    };
    // A reload during a leave: keep the time away so far.
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) leaving = true;
      keepLeave(attemptId, state.current);
    };
    const onBeforeUnload = () => {
      leaving = true;
    };
    const onStay = () => {
      leaving = false;
    };
    const onVisibility = () =>
      record(document.hidden ? { hidden: true } : { hidden: false, focused: document.hasFocus() });
    const onBlur = () => record({ focused: false });
    const onFocus = () => {
      leaving = false;
      record({ focused: true });
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pageshow", onStay);
    window.addEventListener("pointerdown", onStay, { passive: true });
    window.addEventListener("keydown", onStay);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pageshow", onStay);
      window.removeEventListener("pointerdown", onStay);
      window.removeEventListener("keydown", onStay);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [attemptId]);
  return useCallback(() => leaveTotals(state.current, performance.now()), []);
}

// ---- exits of the exam page (spec 021, section 2) ----------------------------------
// Every finished exit goes to POST /attempt/exits with the id made when it
// began. Exits not sent yet wait in this tab's sessionStorage (per attempt)
// and are sent again after a failure, on reconnect and after a reload. The
// server decides what counts; its answer drives the dialog and forced submit.

type StoredExits = {
  tracker: Pick<ExitTracker, "seq" | "open" | "leaving">;
  queue: ExitReport[];
};
const exitsKey = (attemptId: string) => `khaliduo.exam.exits.${attemptId}`;

function readExits(attemptId: string): { tracker: unknown; queue: ExitReport[] } {
  try {
    const raw = JSON.parse(
      sessionStorage.getItem(exitsKey(attemptId)) ?? "null",
    ) as Partial<StoredExits> | null;
    return { tracker: raw?.tracker ?? null, queue: restoreExitQueue(raw?.queue) };
  } catch {
    return { tracker: null, queue: [] };
  }
}

function writeExits(attemptId: string, tracker: ExitTracker, queue: ExitReport[]) {
  try {
    const value: StoredExits = {
      tracker: { seq: tracker.seq, open: tracker.open, leaving: tracker.leaving },
      queue,
    };
    sessionStorage.setItem(exitsKey(attemptId), JSON.stringify(value));
  } catch {
    // Storage full or blocked: the queue in memory is still sent.
  }
}

/** Forget this attempt's exits in this tab (the attempt is over). */
export function forgetStationExits(attemptId: string) {
  try {
    sessionStorage.removeItem(exitsKey(attemptId));
  } catch {
    // Nothing stored.
  }
}

function exitNonce() {
  try {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(36)).join("");
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
}

export type ExitHandlers = {
  /** The server's answer to one exit, in the order the exits happened. */
  onResult: (result: ExitResult) => void;
  /** The attempt was already submitted (time ran out, or an earlier exit). */
  onSubmitted: () => void;
  /** The exam session is no longer valid. */
  onEnded: (error: unknown) => void;
  /**
   * Save answers not saved yet before an exit is sent (the exit may force the
   * submit with the saved answers). Waited for at most EXIT_SAVE_WAIT_MS.
   */
  beforeSend?: () => Promise<unknown>;
};

/** How long an exit waits for the pending autosave before it is sent anyway. */
export const EXIT_SAVE_WAIT_MS = 3_000;

function waitAtMost(work: Promise<unknown> | undefined, ms: number) {
  if (!work) return Promise.resolve();
  let timer: number | undefined;
  return Promise.race([
    work.catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, ms);
    }),
  ]).finally(() => window.clearTimeout(timer));
}

/** Tracks exits of the exam page for this attempt and reports each one. */
export function useExitReporter(
  attemptId: string,
  handlers: ExitHandlers,
  thresholdMs: number = EXIT_THRESHOLD_MS,
) {
  const handlerRef = useRef(handlers);
  handlerRef.current = handlers;
  useEffect(() => {
    let active = true;
    const stored = readExits(attemptId);
    // A reload: an exit open when the old page went away ends when this page
    // began loading; the page's own unload (an ordinary F5) is dropped.
    const restored = restoreExitTracker(
      stored.tracker,
      Date.now(),
      performance.timeOrigin,
      thresholdMs,
    );
    let tracker = restored.state;
    let queue = restored.finished ? enqueueExit(stored.queue, restored.finished) : stored.queue;
    let sending = false;
    let failures = 0;
    let retry: number | undefined;
    const keep = () => writeExits(attemptId, tracker, queue);
    keep();

    const stop = () => {
      active = false;
      window.clearTimeout(retry);
    };

    const flush = async () => {
      if (!active || sending) return;
      window.clearTimeout(retry);
      sending = true;
      try {
        while (active && queue.length) {
          const next = queue[0];
          try {
            // The exit may force the submit: the latest answers go first.
            await waitAtMost(handlerRef.current.beforeSend?.(), EXIT_SAVE_WAIT_MS);
            if (!active) return;
            const result = await api.stationReportExit(next, attemptId);
            failures = 0;
            queue = settleExit(queue, next.client_exit_id);
            keep();
            if (!active) return;
            handlerRef.current.onResult(result);
            if (result.forced) {
              stop();
              forgetStationExits(attemptId);
              return;
            }
          } catch (error) {
            const what = exitFailure(stationErrorCode(error), stationErrorStatus(error));
            if (what === "drop") {
              queue = settleExit(queue, next.client_exit_id);
              keep();
              continue;
            }
            if (what === "submitted") {
              stop();
              forgetStationExits(attemptId);
              handlerRef.current.onSubmitted();
              return;
            }
            if (what === "ended") {
              stop();
              handlerRef.current.onEnded(error);
              return;
            }
            failures += 1;
            retry = window.setTimeout(() => void flush(), exitRetryMs(failures));
            return;
          }
        }
      } finally {
        sending = false;
      }
    };

    const record = (signal: { hidden?: boolean; focused?: boolean }) => {
      if (!active) return;
      const step = observeExit(tracker, signal, Date.now(), exitNonce(), performance.now());
      tracker = step.state;
      if (step.finished) queue = enqueueExit(queue, step.finished);
      keep();
      if (step.finished) void flush();
    };
    const onVisibility = () =>
      record(document.hidden ? { hidden: true } : { hidden: false, focused: document.hasFocus() });
    const onBlur = () => record({ focused: false });
    const onFocus = () => record({ focused: true });
    // Back online: send what waited. Going offline alone is not an exit.
    const onOnline = () => {
      failures = 0;
      void flush();
    };
    // The page going away (reload, close): an exit opened now is the unload's.
    const onBeforeUnload = () => {
      tracker = markLeaving(tracker, Date.now());
      keep();
    };
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) tracker = markLeaving(tracker, Date.now());
      keep();
    };
    // Still here (cancelled reload, back/forward cache, input on the page).
    const onStay = () => {
      if (tracker.leaving === null) return;
      tracker = stayedOnPage(tracker);
      keep();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onStay);
    window.addEventListener("pointerdown", onStay, { passive: true });
    window.addEventListener("keydown", onStay);
    void flush();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onStay);
      window.removeEventListener("pointerdown", onStay);
      window.removeEventListener("keydown", onStay);
    };
  }, [attemptId, thresholdMs]);
}

/** Spec 021: record the "I understand" tick before Start. */
export function useAcknowledgeExits() {
  return useMutation({
    networkMode: "always",
    mutationFn: () => startAnswer(api.stationAcknowledgeExits()),
  });
}

export type ExamSessionCallbacks = {
  /** The exam session is no longer valid. */
  onEnded: (error: unknown) => void;
  /** Server says the attempt expired. */
  onExpired: () => void;
};

export function useExamSession(attempt: StationAttemptView, callbacks: ExamSessionCallbacks) {
  const [answers, setAnswers] = useState<AnswerMap>(() => ({ ...(attempt.answers as AnswerMap) }));
  const [flags, setFlags] = useState<string[]>(() => [...attempt.flags]);
  const [autosave, dispatch] = useReducer(autosaveReducer, undefined, () => initialAutosave());
  const [anchor, setAnchor] = useState<ClockAnchor | null>(() =>
    anchorFromServer(attempt.server_time, performance.now()),
  );
  const [deadline, setDeadline] = useState(attempt.deadline);
  // Re-evaluates the autosave decision after a wait or a flush request.
  const [tick, setTick] = useState(0);
  const order = useMemo(() => attempt.items.map((item) => item.original_id), [attempt.items]);

  const latest = useRef({ answers, flags });
  latest.current = { answers, flags };
  const revision = useRef(attempt.revision);
  const inFlight = useRef<Promise<unknown> | null>(null);
  const flushWanted = useRef(false);
  const alive = useRef(true);
  const finishing = useRef(false);
  const callbackRef = useRef(callbacks);
  callbackRef.current = callbacks;
  const leave = useLeaveCounter(attempt.attempt_id);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const saveNow = useCallback(() => {
    if (inFlight.current || finishing.current) return inFlight.current;
    const snapshot = latest.current;
    dispatch({ type: "start" });
    const work = api
      .stationSave({
        answers: snapshot.answers,
        flags: snapshot.flags,
        expected_revision: revision.current,
        leave: leave(),
      })
      .then((result) => {
        if (!alive.current) return;
        revision.current = result.revision;
        const next = anchorFromServer(result.server_time, performance.now());
        if (next) setAnchor(next);
        if (result.deadline) setDeadline(result.deadline);
        dispatch({ type: "ok", now: Date.now() });
      })
      .catch((error: unknown) => {
        if (!alive.current) return;
        const stop = stopFor(error);
        const status = stationErrorStatus(error);
        dispatch({
          type: "fail",
          now: Date.now(),
          offline: !stop && isOfflineStatus(status),
          stop,
        });
        if (stop === "ended") callbackRef.current.onEnded(error);
        if (stop === "expired") callbackRef.current.onExpired();
      })
      .finally(() => {
        inFlight.current = null;
      });
    inFlight.current = work;
    return work;
  }, [leave]);

  // Reloading or closing the page: send answers not saved yet so they survive
  // (the request outlives the page). Skipped while a save is in flight, since
  // its revision would clash; that save already carries all but the last edit.
  const autosaveRef = useRef(autosave);
  autosaveRef.current = autosave;
  useEffect(() => {
    const onPageHide = () => {
      const state = autosaveRef.current;
      if (state.stopped || finishing.current || inFlight.current) return;
      if (state.edits <= state.savedEdits) return;
      void api
        .stationSave(
          {
            answers: latest.current.answers,
            flags: latest.current.flags,
            expected_revision: revision.current,
            leave: leave(),
          },
          true,
        )
        .catch(() => undefined);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [leave]);

  // Drive autosave from the pure decision function.
  useEffect(() => {
    const decision = decide(autosave, Date.now(), flushWanted.current);
    if (decision.kind === "save") {
      flushWanted.current = false;
      void saveNow();
      return;
    }
    if (decision.kind === "wait") {
      const timer = window.setTimeout(() => setTick((value) => value + 1), decision.ms);
      return () => window.clearTimeout(timer);
    }
    if (decision.kind === "idle") flushWanted.current = false;
  }, [autosave, saveNow, tick]);

  useEffect(() => {
    const on = () => dispatch({ type: "online", online: true, now: Date.now() });
    const off = () => dispatch({ type: "online", online: false, now: Date.now() });
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const answer = useCallback((id: string, value: string | number | null) => {
    setAnswers((old) => ({ ...old, [id]: value }));
    dispatch({ type: "edit", now: Date.now() });
  }, []);

  const flag = useCallback(
    (id: string) => {
      setFlags((old) => toggleFlag(old, id, order));
      dispatch({ type: "edit", now: Date.now() });
    },
    [order],
  );

  /**
   * Spec 021: before an exit is reported (it may force the submit), wait for
   * the save in flight and send edits not saved yet. Never throws.
   */
  const saveBeforeExit = useCallback(async () => {
    if (finishing.current) return;
    if (inFlight.current) await inFlight.current.catch(() => undefined);
    const state = autosaveRef.current;
    if (state.stopped || state.edits <= state.savedEdits) return;
    await (saveNow() ?? Promise.resolve()).catch(() => undefined);
  }, [saveNow]);

  /** Save straight away (navigation, review). */
  const flush = useCallback(() => {
    flushWanted.current = true;
    setTick((value) => value + 1);
  }, []);

  /** Final submission with the latest answers; waits for a save in flight. */
  const submit = useCallback(async () => {
    if (inFlight.current) await inFlight.current.catch(() => undefined);
    finishing.current = true;
    try {
      await api.stationSubmit({
        answers: latest.current.answers,
        flags: latest.current.flags,
        expected_revision: revision.current,
        leave: leave(),
      });
    } catch (error) {
      finishing.current = false;
      throw error;
    }
  }, [leave]);

  /** At the deadline: one last best-effort submit, then stop saving. */
  const finishAtDeadline = useCallback(async () => {
    if (finishing.current) return;
    if (inFlight.current) await inFlight.current.catch(() => undefined);
    finishing.current = true;
    try {
      await api.stationSubmit({
        answers: latest.current.answers,
        flags: latest.current.flags,
        expected_revision: revision.current,
        leave: leave(),
      });
    } catch {
      // The server submits the saved answers itself at the deadline.
    }
  }, [leave]);

  return {
    answers,
    flags,
    autosave,
    anchor,
    deadline,
    answer,
    flag,
    flush,
    saveBeforeExit,
    submit,
    finishAtDeadline,
  };
}
