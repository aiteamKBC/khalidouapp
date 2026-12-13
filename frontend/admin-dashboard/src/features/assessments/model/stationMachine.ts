// Pure exam-station flow:
// checking → pairing | disabled | signIn (X1) → code (X2) → confirm (X3)
// → exam (X4) ⇄ review (X5) → finished (X6) → signIn (X1).
// Every sign-in starts a new `sessionKey`; screens and caches are keyed by it,
// so nothing from an earlier employee can be rendered for the next one.
//
// Spec 014 candidates (person = "candidate") take a different path after X1:
// signIn → candidateCode → candidateNotice (once per sign-in) → candidateList
// → confirm (X3) → exam (X4) ⇄ review (X5) → finished → candidateList …
// The employee path above is unchanged: candidate phases are reachable only
// when sign-in said the person is a candidate.

import type { StationPerson } from "./candidates";
import type { StationExamHeader, StationIntroView } from "./stationView";

export type StationPhase =
  | "checking"
  | "pairing"
  | "disabled"
  | "signIn"
  | "code"
  | "confirm"
  | "exam"
  | "review"
  | "finished"
  // spec 014, candidates only
  | "candidateCode"
  | "candidateNotice"
  | "candidateList";

export type FinishReason = "submitted" | "time_up";

export type StationState = {
  phase: StationPhase;
  sessionKey: number;
  deviceName: string | null;
  employeeName: string | null;
  intro: StationIntroView | null;
  /** The exam being taken, named on every screen (also after a resume). */
  exam: StationExamHeader | null;
  /** Sign-in reported an open attempt for this employee to resume. */
  resumeAttempt: boolean;
  /** This screen was reached by resuming, not by entering a code just now. */
  resumed: boolean;
  finish: FinishReason | null;
  /** One calm sentence shown on the sign-in or pairing screen. */
  notice: string | null;
  /** Who signed in; "employee" until sign-in says otherwise. */
  person: StationPerson;
  /** The candidate pressed "I understand" on the notice in this sign-in. */
  noticeSeen: boolean;
};

export type StationEvent =
  | { type: "DEVICE_OK"; deviceName: string }
  | { type: "DEVICE_UNKNOWN"; notice?: string }
  | { type: "DEVICE_DISABLED" }
  | { type: "PAIRED"; deviceName: string }
  | {
      type: "SIGNED_IN";
      employeeName: string;
      attemptId?: string | null;
      /** Absent from older servers: an employee. */
      person?: StationPerson;
    }
  | { type: "RESUMED"; exam?: StationExamHeader | null }
  | { type: "CODE_ACCEPTED"; intro: StationIntroView; resumed?: boolean }
  | { type: "VOIDED"; notice: string }
  | { type: "STARTED" }
  | { type: "REVIEW" }
  | { type: "BACK_TO_EXAM" }
  | { type: "SUBMITTED" }
  | { type: "TIME_UP" }
  | { type: "SESSION_ENDED"; notice?: string }
  | { type: "SIGN_OUT"; notice?: string }
  | { type: "IDLE_TIMEOUT" }
  | { type: "FINISH_DONE" }
  // spec 014, candidates only
  /** The candidate code was accepted; the exam list is open. */
  | { type: "CANDIDATE_UNLOCKED" }
  /** "I understand" on the notice. */
  | { type: "NOTICE_ACCEPTED" }
  /** The server wants the candidate code again (403 CANDIDATE_CODE_REQUIRED). */
  | { type: "CODE_REQUIRED"; notice?: string }
  /** From the thank-you screen (or the details screen) back to the exam list. */
  | { type: "BACK_TO_LIST" };

export const initialStation = (): StationState => ({
  phase: "checking",
  sessionKey: 0,
  deviceName: null,
  employeeName: null,
  intro: null,
  exam: null,
  resumeAttempt: false,
  resumed: false,
  finish: null,
  notice: null,
  person: "employee",
  noticeSeen: false,
});

/** Back to X1 with every employee detail dropped. */
const signedOut = (state: StationState, notice: string | null): StationState => ({
  phase: "signIn",
  sessionKey: state.sessionKey,
  deviceName: state.deviceName,
  employeeName: null,
  intro: null,
  exam: null,
  resumeAttempt: false,
  resumed: false,
  finish: null,
  notice,
  person: "employee",
  noticeSeen: false,
});

const CANDIDATE_PHASES: StationPhase[] = ["candidateCode", "candidateNotice", "candidateList"];
const IDLE_PHASES: StationPhase[] = ["signIn", "code", "confirm", ...CANDIDATE_PHASES];
const SESSION_PHASES: StationPhase[] = [
  "code",
  "confirm",
  "exam",
  "review",
  "finished",
  ...CANDIDATE_PHASES,
];

/** Idle sign-out applies only before the exam starts (X1–X3, and a candidate's code, notice and list). */
export const idleSignOutApplies = (phase: StationPhase) => IDLE_PHASES.includes(phase);
/**
 * Same, for a whole state: a candidate's thank-you screen keeps the session
 * (his list is one tap away), so it signs out after the same idle time. The
 * employee's thank-you screen signs out by itself and is not affected.
 */
export const idleSignOutAppliesTo = (state: Pick<StationState, "phase" | "person">) =>
  idleSignOutApplies(state.phase) || (state.person === "candidate" && state.phase === "finished");
export const hasSession = (phase: StationPhase) => SESSION_PHASES.includes(phase);
export const IDLE_SIGN_OUT_MS = 2 * 60_000;

export const CANDIDATE_VOIDED_MESSAGE =
  "That exam closed because it wasn't started within 15 minutes. It is back in your list.";
export const CANDIDATE_CODE_AGAIN_MESSAGE =
  "Enter your candidate code again to see your exams. If it has run out, ask HR for a new one.";

/** The four steps the employee walks through, for "where am I" on every screen. */
export const STATION_STEPS = ["Sign in", "Exam code", "Check details", "Exam"] as const;

/** 1-based step of a phase, or null where no step applies (pairing, finished). */
export function stationStep(phase: StationPhase): number | null {
  switch (phase) {
    case "signIn":
      return 1;
    case "code":
      return 2;
    case "confirm":
      return 3;
    case "exam":
    case "review":
      return 4;
    default:
      return null;
  }
}
export const FINISHED_SIGN_OUT_SECONDS = 15;

/** The five steps a candidate walks through. */
export const CANDIDATE_STATION_STEPS = [
  "Sign in",
  "Candidate code",
  "Your exams",
  "Check details",
  "Exam",
] as const;

/** 1-based candidate step of a phase, or null where no step applies. */
export function candidateStationStep(phase: StationPhase): number | null {
  switch (phase) {
    case "signIn":
      return 1;
    case "candidateCode":
      return 2;
    case "candidateNotice":
    case "candidateList":
      return 3;
    case "confirm":
      return 4;
    case "exam":
    case "review":
      return 5;
    default:
      return null;
  }
}

/** The step labels and current step for whoever is signed in. */
export const stepsFor = (state: Pick<StationState, "phase" | "person">) =>
  state.person === "candidate"
    ? { labels: CANDIDATE_STATION_STEPS, step: candidateStationStep(state.phase) }
    : { labels: STATION_STEPS, step: stationStep(state.phase) };

const isCandidate = (state: StationState) => state.person === "candidate";

/** Back to the candidate's exam list with the exam dropped. */
const toList = (state: StationState, notice: string | null): StationState => ({
  ...state,
  phase: "candidateList",
  intro: null,
  exam: null,
  resumeAttempt: false,
  resumed: false,
  finish: null,
  notice,
});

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
    case "SIGNED_IN": {
      if (state.phase !== "signIn") return state;
      const person: StationPerson = event.person === "candidate" ? "candidate" : "employee";
      return {
        ...signedOut(state, null),
        phase: person === "candidate" ? "candidateCode" : "code",
        sessionKey: state.sessionKey + 1,
        employeeName: event.employeeName,
        resumeAttempt: Boolean(event.attemptId),
        person,
      };
    }
    case "RESUMED":
      return state.phase === "code" ||
        (isCandidate(state) && (state.phase === "candidateCode" || state.phase === "candidateList"))
        ? {
            ...state,
            phase: "exam",
            exam: event.exam ?? state.exam,
            resumeAttempt: false,
            resumed: true,
            notice: null,
          }
        : state;
    case "CODE_ACCEPTED":
      // Employee: from X2. Candidate: from his list, after the notice.
      return (state.phase === "code" && !isCandidate(state)) ||
        (state.phase === "candidateList" && isCandidate(state) && state.noticeSeen)
        ? {
            ...state,
            phase: "confirm",
            intro: event.intro,
            exam: event.intro.exam,
            resumeAttempt: false,
            resumed: Boolean(event.resumed),
            notice: null,
          }
        : state;
    case "VOIDED":
      // A candidate's exam returns to his list while his code is valid.
      if (isCandidate(state))
        return ["confirm", "exam", "review", "candidateList"].includes(state.phase)
          ? toList(state, CANDIDATE_VOIDED_MESSAGE)
          : state;
      return ["code", "confirm", "exam", "review"].includes(state.phase)
        ? {
            ...state,
            phase: "code",
            intro: null,
            exam: null,
            resumeAttempt: false,
            resumed: false,
            notice: event.notice,
          }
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
      if (!idleSignOutAppliesTo(state)) return state;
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
    case "CANDIDATE_UNLOCKED":
      return state.phase === "candidateCode" && isCandidate(state)
        ? {
            ...state,
            phase: state.noticeSeen ? "candidateList" : "candidateNotice",
            resumeAttempt: false,
            notice: null,
          }
        : state;
    case "NOTICE_ACCEPTED":
      return state.phase === "candidateNotice" && isCandidate(state)
        ? { ...state, phase: "candidateList", noticeSeen: true, notice: null }
        : state;
    case "CODE_REQUIRED":
      return isCandidate(state) &&
        ["candidateNotice", "candidateList", "confirm", "finished"].includes(state.phase)
        ? {
            ...toList(state, event.notice ?? CANDIDATE_CODE_AGAIN_MESSAGE),
            phase: "candidateCode",
          }
        : state;
    case "BACK_TO_LIST":
      return isCandidate(state) && (state.phase === "finished" || state.phase === "confirm")
        ? toList(state, null)
        : state;
  }
}
