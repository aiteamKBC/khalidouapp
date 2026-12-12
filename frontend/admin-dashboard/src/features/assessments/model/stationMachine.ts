// Pure exam-station flow:
// checking → pairing | disabled | signIn (X1) → code (X2) → confirm (X3)
// → exam (X4) ⇄ review (X5) → finished (X6) → signIn (X1).
// Every sign-in starts a new `sessionKey`; screens and caches are keyed by it,
// so nothing from an earlier employee can be rendered for the next one.

import type { StationIntro } from "./contracts";

export type StationPhase =
  | "checking"
  | "pairing"
  | "disabled"
  | "signIn"
  | "code"
  | "confirm"
  | "exam"
  | "review"
  | "finished";

export type FinishReason = "submitted" | "time_up";

export type StationState = {
  phase: StationPhase;
  sessionKey: number;
  deviceName: string | null;
  employeeName: string | null;
  intro: StationIntro | null;
  finish: FinishReason | null;
  /** One calm sentence shown on the sign-in or pairing screen. */
  notice: string | null;
};

export type StationEvent =
  | { type: "DEVICE_OK"; deviceName: string }
  | { type: "DEVICE_UNKNOWN"; notice?: string }
  | { type: "DEVICE_DISABLED" }
  | { type: "PAIRED"; deviceName: string }
  | { type: "SIGNED_IN"; employeeName: string }
  | { type: "RESUMED" }
  | { type: "CODE_ACCEPTED"; intro: StationIntro }
  | { type: "STARTED" }
  | { type: "REVIEW" }
  | { type: "BACK_TO_EXAM" }
  | { type: "SUBMITTED" }
  | { type: "TIME_UP" }
  | { type: "SESSION_ENDED"; notice?: string }
  | { type: "SIGN_OUT"; notice?: string }
  | { type: "IDLE_TIMEOUT" }
  | { type: "FINISH_DONE" };

export const initialStation = (): StationState => ({
  phase: "checking",
  sessionKey: 0,
  deviceName: null,
  employeeName: null,
  intro: null,
  finish: null,
  notice: null,
});

/** Back to X1 with every employee detail dropped. */
const signedOut = (state: StationState, notice: string | null): StationState => ({
  phase: "signIn",
  sessionKey: state.sessionKey,
  deviceName: state.deviceName,
  employeeName: null,
  intro: null,
  finish: null,
  notice,
});

const IDLE_PHASES: StationPhase[] = ["signIn", "code", "confirm"];
const SESSION_PHASES: StationPhase[] = ["code", "confirm", "exam", "review", "finished"];

/** Idle sign-out applies only before the exam starts (X1–X3). */
export const idleSignOutApplies = (phase: StationPhase) => IDLE_PHASES.includes(phase);
export const hasSession = (phase: StationPhase) => SESSION_PHASES.includes(phase);
export const IDLE_SIGN_OUT_MS = 2 * 60_000;
export const FINISHED_SIGN_OUT_SECONDS = 15;

export function stationReducer(state: StationState, event: StationEvent): StationState {
  switch (event.type) {
    case "DEVICE_OK":
      return state.phase === "checking" || state.phase === "pairing" || state.phase === "disabled"
        ? { ...signedOut(state, null), deviceName: event.deviceName }
        : { ...state, deviceName: event.deviceName };
    case "DEVICE_UNKNOWN":
      return {
        ...initialStation(),
        sessionKey: state.sessionKey + 1,
        phase: "pairing",
        notice: event.notice ?? null,
      };
    case "DEVICE_DISABLED":
      return { ...initialStation(), sessionKey: state.sessionKey + 1, phase: "disabled" };
    case "PAIRED":
      return state.phase === "pairing"
        ? { ...signedOut(state, null), deviceName: event.deviceName }
        : state;
    case "SIGNED_IN":
      if (state.phase !== "signIn") return state;
      return {
        ...signedOut(state, null),
        phase: "code",
        sessionKey: state.sessionKey + 1,
        employeeName: event.employeeName,
      };
    case "RESUMED":
      return state.phase === "code" ? { ...state, phase: "exam", notice: null } : state;
    case "CODE_ACCEPTED":
      return state.phase === "code"
        ? { ...state, phase: "confirm", intro: event.intro, notice: null }
        : state;
    case "STARTED":
      return state.phase === "confirm" ? { ...state, phase: "exam" } : state;
    case "REVIEW":
      return state.phase === "exam" ? { ...state, phase: "review" } : state;
    case "BACK_TO_EXAM":
      return state.phase === "review" ? { ...state, phase: "exam" } : state;
    case "SUBMITTED":
      return state.phase === "exam" || state.phase === "review"
        ? { ...state, phase: "finished", finish: "submitted" }
        : state;
    case "TIME_UP":
      return state.phase === "exam" || state.phase === "review"
        ? { ...state, phase: "finished", finish: "time_up" }
        : state;
    case "SESSION_ENDED":
      return hasSession(state.phase)
        ? {
            ...signedOut(state, event.notice ?? "Your session ended. Sign in again."),
            sessionKey: state.sessionKey + 1,
          }
        : state;
    case "SIGN_OUT":
      return hasSession(state.phase)
        ? { ...signedOut(state, event.notice ?? null), sessionKey: state.sessionKey + 1 }
        : state;
    case "IDLE_TIMEOUT":
      if (!idleSignOutApplies(state.phase)) return state;
      return {
        ...signedOut(
          state,
          state.phase === "signIn" ? null : "You were signed out after 2 minutes without activity.",
        ),
        sessionKey: state.sessionKey + 1,
      };
    case "FINISH_DONE":
      return state.phase === "finished"
        ? { ...signedOut(state, null), sessionKey: state.sessionKey + 1 }
        : state;
  }
}
