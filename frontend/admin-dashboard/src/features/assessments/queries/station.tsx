// Query and action adapters for the exam station (/exam-station).
//
// Isolation: the station never uses the app-wide QueryClient. Each sign-in
// gets a brand-new QueryClient (StationQueryScope keyed by the session key),
// and the previous one is cleared when the key changes or the station
// unmounts. Combined with the in-memory session token in api/station.ts this
// means a second employee starts from an empty cache and empty component
// state; nothing about answers is written to browser storage.
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import * as api from "../api/station";
import type { Language, StationAttempt } from "../model/contracts";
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
import { toggleFlag } from "../model/stationAnswers";

export { readDeviceCredential, forgetDeviceCredential } from "../api/station";

export const stationErrorCode = (error: unknown) =>
  error instanceof ApiClientError ? error.code : null;
export const stationErrorStatus = (error: unknown) =>
  error instanceof ApiClientError ? error.status : 0;
export const stationOutcome = (
  error: unknown,
  context: Parameters<typeof stationErrorOutcome>[2],
) => stationErrorOutcome(stationErrorCode(error), stationErrorStatus(error), context);

const freshClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
      mutations: { retry: false },
    },
  });

/** A fresh cache per station session; cleared when the session ends. */
export function StationQueryScope({
  sessionKey,
  children,
}: {
  sessionKey: number;
  children: ReactNode;
}) {
  const client = useMemo(() => {
    void sessionKey;
    return freshClient();
  }, [sessionKey]);
  useEffect(() => () => client.clear(), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

// ---- device and session ------------------------------------------------------

export const checkStationDevice = (signal?: AbortSignal) => api.stationDevice(signal);
export const endStationSession = () => api.stationSignOut();
export const dropStationSession = () => api.clearStationSession();

export function usePairDevice() {
  return useMutation({ mutationFn: (code: string) => api.stationPair(code.trim()) });
}

export function useStationSignIn() {
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      api.stationSignIn(email.trim(), password),
  });
}

export function useRedeemCode() {
  return useMutation({ mutationFn: (code: string) => api.stationRedeem(code.trim()) });
}

/** Asks for a running attempt for this employee on this device (resume). */
export async function findRunningAttempt(): Promise<StationAttempt | null> {
  try {
    const attempt = await api.stationAttempt();
    return attempt.status === "in_progress" ? attempt : null;
  } catch {
    return null;
  }
}

const ATTEMPT_KEY = ["station", "attempt"] as const;

/** After sign-in: resume an exam already running for this employee, if any. */
export function useRunningAttempt() {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["station", "running"],
    queryFn: async () => {
      const attempt = await findRunningAttempt();
      if (attempt) client.setQueryData(ATTEMPT_KEY, attempt);
      return attempt ? attempt.attempt_id : null;
    },
    staleTime: Infinity,
  });
}

export function useStartAttempt() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ language, revision }: { language: Language; revision: number }) =>
      api.stationStart(language, revision),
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
  if (code === "EXAM_SESSION_ENDED" || code === "EXAM_CODE_LOCKED") return "ended";
  if (code === "EXAM_ATTEMPT_EXPIRED") return "expired";
  if (code === "EXAM_DEVICE_UNKNOWN" || code === "EXAM_DEVICE_DISABLED") return "ended";
  if (code?.endsWith("REVISION_CONFLICT")) return "conflict";
  return null;
}

export type ExamSessionCallbacks = {
  /** Session or device no longer valid. */
  onEnded: (error: unknown) => void;
  /** Server says the attempt expired. */
  onExpired: () => void;
};

export function useExamSession(attempt: StationAttempt, callbacks: ExamSessionCallbacks) {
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
  }, []);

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
      });
    } catch (error) {
      finishing.current = false;
      throw error;
    }
  }, []);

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
      });
    } catch {
      // The server submits the saved answers itself at the deadline.
    }
  }, []);

  return {
    answers,
    flags,
    autosave,
    anchor,
    deadline,
    answer,
    flag,
    flush,
    submit,
    finishAtDeadline,
  };
}
