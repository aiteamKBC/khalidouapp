// Pure flow of the exam page (/exam), spec 015. Any browser, no exam device.
//
// Employee:  signIn → code → list → confirm → exam ⇄ review → finished → list …
// Candidate: signIn → list → confirm → exam ⇄ review → finished → list …
// Either:    signIn with a running attempt → resume → exam (or confirm);
//            list with every exam taken → allDone (exam session signed out).
//
// Every sign-in starts a new `sessionKey`; screens and caches are keyed by it,
// so nothing from an earlier person can be rendered for the next one.

import type { StationPerson } from "./candidates";
import { SESSION_ENDED_MESSAGE, VOIDED_MESSAGE } from "./stationErrors.ts";
import type { StationAccess, StationExamHeader, StationIntroView } from "./stationView";

export type StationPhase =
  | "signIn"
  /** Finding the running attempt that sign-in reported. */
  | "resume"
  /** Employee only: the code HR gave him. */
  | "code"
  | "list"
  | "confirm"
  | "exam"
  | "review"
  | "finished"
  /** Every exam on the list is taken; the exam session is signed out. */
  | "allDone";

/** "forced": the server submitted it after too many exits of the page (spec 021). */
export type FinishReason = "submitted" | "time_up" | "forced";

export type StationState = {
  phase: StationPhase;
  sessionKey: number;
  /** Who signed in, as the server names him. */
  name: string | null;
  /** "employee" until sign-in says otherwise. */
  person: StationPerson;
  /** An employee's code list is open in this session (always true for a candidate). */
  listOpen: boolean;
  /** Spec 022: "own_device" when the tracker's ticket opened the session (there is no code step). */
  access: StationAccess;
  intro: StationIntroView | null;
  /** The exam being taken, named on every screen (also after a resume). */
  exam: StationExamHeader | null;
  /** This screen was reached by resuming, not by opening the exam just now. */
  resumed: boolean;
  finish: FinishReason | null;
  /** The exit limit reached when the exam was force-submitted (spec 021). */
  forcedExits: number | null;
  /** One calm sentence for the next screen. */
  notice: string | null;
  /** The list screen was reached from a finished exam. */
  afterSubmit: boolean;
};

export type StationEvent =
  | {
      type: "SIGNED_IN";
      name: string;
      /** Absent or anything else: an employee. */
      person?: StationPerson;
      /** A running attempt carried over to this session. */
      attemptId?: string | null;
      /** An employee's code list carried over to this session. */
      listOpen?: boolean;
      /** Spec 022: absent or anything else: "code". */
      access?: StationAccess;
    }
  /** A running exam was found: straight back to it. */
  | { type: "RESUMED"; exam?: StationExamHeader | null }
  /** An exam opened earlier and not started: back to its details. */
  | { type: "READY"; intro: StationIntroView }
  /** Nothing to resume after all. */
  | { type: "RESUME_NONE"; notice?: string | null }
  /** The server says an exam is already open: go and find it. */
  | { type: "RESUME_CHECK" }
  /** The employee's code was accepted; the list is open. */
  | { type: "LIST_OPENED" }
  /** An exam chosen from the list was opened. */
  | { type: "OPENED"; intro: StationIntroView }
  /** The server wants the employee's code (again). */
  | { type: "CODE_REQUIRED"; notice?: string }
  | { type: "VOIDED"; notice?: string }
  | { type: "STARTED" }
  | { type: "REVIEW" }
  | { type: "BACK_TO_EXAM" }
  | { type: "SUBMITTED" }
  | { type: "TIME_UP" }
  /** The server submitted the exam after `exits` exits of the page (spec 021). */
  | { type: "FORCED"; exits: number }
  /** From the finished or details screen back to the list. */
  | { type: "BACK_TO_LIST"; notice?: string | null }
  | { type: "ALL_DONE" }
  | { type: "SESSION_ENDED"; notice?: string }
  | { type: "SIGN_OUT"; notice?: string }
  | { type: "IDLE_TIMEOUT" }
  /** From the all-done screen back to sign-in. */
  | { type: "FINISH_DONE" };

export const initialStation = (): StationState => ({
  phase: "signIn",
  sessionKey: 0,
  name: null,
  person: "employee",
  listOpen: false,
  access: "code",
  intro: null,
  exam: null,
  resumed: false,
  finish: null,
  forcedExits: null,
  notice: null,
  afterSubmit: false,
});

/** Back to sign-in with every detail of the person dropped, under a new session key. */
const signedOut = (state: StationState, notice: string | null): StationState => ({
  ...initialStation(),
  sessionKey: state.sessionKey + 1,
  notice,
});

const SESSION_PHASES: StationPhase[] = [
  "resume",
  "code",
  "list",
  "confirm",
  "exam",
  "review",
  "finished",
];
const IDLE_PHASES: StationPhase[] = ["signIn", "code", "list", "confirm", "finished", "allDone"];

/** Phases where an exam session is open on the server. */
export const hasSession = (phase: StationPhase) => SESSION_PHASES.includes(phase);
/** Idle sign-out applies everywhere but a running exam. */
export const idleSignOutApplies = (phase: StationPhase) => IDLE_PHASES.includes(phase);
export const IDLE_SIGN_OUT_MS = 2 * 60_000;
export const IDLE_MESSAGE =
  "You were signed out after 2 minutes without activity. Sign in again to continue.";

/** Where a signed-in person starts: a candidate at his list, an employee at the code unless his list is open. */
const landing = (state: StationState): StationPhase =>
  state.person === "candidate" || state.listOpen ? "list" : "code";

const dropExam = (state: StationState): StationState => ({
  ...state,
  intro: null,
  exam: null,
  resumed: false,
  finish: null,
  forcedExits: null,
});

export const EMPLOYEE_STEPS = ["Sign in", "Exam code", "Your exams", "Check details", "Exam"];
export const CANDIDATE_STEPS = ["Sign in", "Your exams", "Check details", "Exam"];

/**
 * 1-based step of a phase for this person, or null where no step applies.
 * A candidate, and an employee whose tracker opened the page (spec 022), has
 * no code step.
 */
export function stationStep(
  phase: StationPhase,
  person: StationPerson,
  access: StationAccess = "code",
): number | null {
  const noCode = person === "candidate" || access === "own_device";
  const offset = noCode ? -1 : 0;
  switch (phase) {
    case "signIn":
      return 1;
    case "code":
      return noCode ? null : 2;
    case "list":
      return 3 + offset;
    case "confirm":
      return 4 + offset;
    case "exam":
    case "review":
      return 5 + offset;
    default:
      return null;
  }
}

/** The step labels and current step for whoever is signed in. */
export const stepsFor = (
  state: Pick<StationState, "phase" | "person"> & { access?: StationAccess },
) => {
  const noCode = state.person === "candidate" || state.access === "own_device";
  return {
    labels: noCode ? CANDIDATE_STEPS : EMPLOYEE_STEPS,
    /** The no-code labels (a candidate's, also an own-device employee's). */
    noCode,
    step: stationStep(state.phase, state.person, state.access),
  };
};

export function stationReducer(state: StationState, event: StationEvent): StationState {
  switch (event.type) {
    case "SIGNED_IN": {
      if (state.phase !== "signIn") return state;
      const person: StationPerson = event.person === "candidate" ? "candidate" : "employee";
      const next: StationState = {
        ...initialStation(),
        sessionKey: state.sessionKey + 1,
        name: event.name,
        person,
        listOpen: person === "candidate" || event.listOpen === true,
        access: event.access === "own_device" ? "own_device" : "code",
      };
      return { ...next, phase: event.attemptId ? "resume" : landing(next) };
    }
    case "RESUMED":
      return ["resume", "code", "list"].includes(state.phase)
        ? {
            ...dropExam(state),
            phase: "exam",
            exam: event.exam ?? state.exam,
            resumed: true,
            notice: null,
          }
        : state;
    case "READY":
      return ["resume", "code", "list"].includes(state.phase)
        ? {
            ...dropExam(state),
            phase: "confirm",
            intro: event.intro,
            exam: event.intro.exam,
            resumed: true,
            notice: null,
          }
        : state;
    case "RESUME_NONE":
      return state.phase === "resume"
        ? { ...dropExam(state), phase: landing(state), notice: event.notice ?? null }
        : state;
    case "RESUME_CHECK":
      return ["code", "list", "confirm"].includes(state.phase)
        ? { ...dropExam(state), phase: "resume", notice: null }
        : state;
    case "LIST_OPENED":
      return state.phase === "code" && state.person === "employee"
        ? { ...state, phase: "list", listOpen: true, notice: null }
        : state;
    case "OPENED":
      return state.phase === "list"
        ? {
            ...dropExam(state),
            phase: "confirm",
            intro: event.intro,
            exam: event.intro.exam,
            notice: null,
            afterSubmit: false,
          }
        : state;
    case "CODE_REQUIRED":
      return state.person === "employee" &&
        ["resume", "list", "confirm", "finished"].includes(state.phase)
        ? {
            ...dropExam(state),
            phase: "code",
            listOpen: false,
            notice: event.notice ?? null,
            afterSubmit: false,
          }
        : state;
    case "VOIDED":
      return ["resume", "list", "confirm", "exam", "review"].includes(state.phase)
        ? { ...dropExam(state), phase: landing(state), notice: event.notice ?? VOIDED_MESSAGE }
        : state;
    case "STARTED":
      return state.phase === "confirm" ? { ...state, phase: "exam" } : state;
    case "REVIEW":
      return state.phase === "exam" ? { ...state, phase: "review" } : state;
    case "BACK_TO_EXAM":
      return state.phase === "review" ? { ...state, phase: "exam" } : state;
    case "SUBMITTED":
    case "TIME_UP":
      return state.phase === "exam" || state.phase === "review"
        ? {
            ...state,
            phase: "finished",
            finish: event.type === "SUBMITTED" ? "submitted" : "time_up",
            afterSubmit: true,
          }
        : state;
    case "FORCED":
      return state.phase === "exam" || state.phase === "review"
        ? {
            ...state,
            phase: "finished",
            finish: "forced",
            forcedExits: event.exits,
            afterSubmit: true,
          }
        : state;
    case "BACK_TO_LIST":
      return state.phase === "finished" || state.phase === "confirm"
        ? {
            ...dropExam(state),
            phase: landing(state),
            notice: event.notice ?? null,
            afterSubmit: state.phase === "finished",
          }
        : state;
    case "ALL_DONE":
      return ["resume", "list", "finished"].includes(state.phase)
        ? { ...dropExam(state), phase: "allDone", notice: null, afterSubmit: false }
        : state;
    case "SESSION_ENDED":
      return hasSession(state.phase)
        ? signedOut(state, event.notice ?? SESSION_ENDED_MESSAGE)
        : state;
    case "SIGN_OUT":
      return hasSession(state.phase) || state.phase === "allDone"
        ? signedOut(state, event.notice ?? null)
        : state;
    case "IDLE_TIMEOUT":
      if (!idleSignOutApplies(state.phase)) return state;
      return signedOut(state, hasSession(state.phase) ? IDLE_MESSAGE : null);
    case "FINISH_DONE":
      return state.phase === "allDone" ? signedOut(state, null) : state;
  }
}
