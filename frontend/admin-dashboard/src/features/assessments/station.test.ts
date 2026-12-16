import assert from "node:assert/strict";
import test from "node:test";
import type { StationExamList, StationIntroView, StationListExam } from "./model/stationView";
import { examLine } from "./model/stationView.ts";
import {
  anchorFromServer,
  crossedMilestone,
  formatCountdown,
  remainingMs,
  serverNow,
  timerTone,
} from "./model/stationClock.ts";
import {
  cellStates,
  gridColumnCount,
  gridMove,
  isAnswered,
  sheetSummary,
  toggleFlag,
} from "./model/stationAnswers.ts";
import {
  backoffDelay,
  connectionChanged,
  decide,
  edited,
  initialAutosave,
  saveFailed,
  saveLabel,
  saveStarted,
  saveSucceeded,
} from "./model/stationAutosave.ts";
import {
  CANDIDATE_STEPS,
  EMPLOYEE_STEPS,
  IDLE_MESSAGE,
  hasSession,
  idleSignOutApplies,
  initialStation,
  stationReducer,
  stationStep,
  stepsFor,
  type StationEvent,
  type StationState,
} from "./model/stationMachine.ts";
import {
  CODE_INVALID_MESSAGE,
  CODE_LOCKED_MESSAGE,
  CODE_REQUIRED_MESSAGE,
  NOT_ON_LIST_MESSAGE,
  PORTAL_ENDED_MESSAGE,
  SESSION_ENDED_MESSAGE,
  SIGN_IN_LOCKED_MESSAGE,
  VOIDED_MESSAGE,
  WRONG_PASSWORD_MESSAGE,
  stationErrorOutcome,
} from "./model/stationErrors.ts";
import {
  candidateFinishedView,
  candidateNoticeView,
  examCard,
  examListView,
  stationPersonOf,
} from "./model/stationList.ts";
import {
  LEAVE_COUNT_CAP,
  initialLeave,
  leaveTotals,
  observeLeave,
  type LeaveState,
} from "./model/stationLeave.ts";
import { en } from "./i18n/en.ts";

// ---- timer -----------------------------------------------------------------

test("remaining time follows the server clock, not the device clock", () => {
  // Server says 10:00:00; device wall clock is irrelevant. Deadline 10:30:00.
  const anchor = anchorFromServer("2026-12-12T10:00:00Z", 5_000);
  assert.ok(anchor);
  assert.equal(serverNow(anchor, 5_000), Date.parse("2026-12-12T10:00:00Z"));
  assert.equal(remainingMs("2026-12-12T10:30:00Z", anchor, 5_000), 30 * 60_000);
  // 90 s of monotonic time later.
  assert.equal(remainingMs("2026-12-12T10:30:00Z", anchor, 95_000), 28.5 * 60_000);
});

test("remaining time never goes negative and a backwards monotonic reading adds no time", () => {
  const anchor = anchorFromServer("2026-12-12T10:29:59Z", 1_000)!;
  assert.equal(remainingMs("2026-12-12T10:30:00Z", anchor, 10_000), 0);
  assert.equal(remainingMs("2026-12-12T10:30:00Z", anchor, 0), 1_000);
});

test("unknown deadline or anchor gives null, never a fake zero", () => {
  const anchor = anchorFromServer("2026-12-12T10:00:00Z", 0);
  assert.equal(remainingMs(null, anchor, 0), null);
  assert.equal(remainingMs("2026-12-12T10:30:00Z", null, 0), null);
  assert.equal(anchorFromServer("not a time", 0), null);
});

test("countdown format rounds up and shows hours only when needed", () => {
  assert.equal(formatCountdown(42 * 60_000 + 7_000), "42:07");
  assert.equal(formatCountdown(3_725_000), "1:02:05");
  assert.equal(formatCountdown(500), "0:01");
  assert.equal(formatCountdown(0), "0:00");
  assert.equal(formatCountdown(null), "--:--");
});

test("tone and milestones fire once per crossing", () => {
  assert.equal(timerTone(10 * 60_000), "calm");
  assert.equal(timerTone(5 * 60_000), "warn");
  assert.equal(timerTone(60_000), "critical");
  assert.equal(timerTone(0), "over");
  assert.equal(crossedMilestone(15 * 60_000 + 500, 15 * 60_000 - 500), "15m");
  assert.equal(crossedMilestone(14 * 60_000, 13 * 60_000), null);
  assert.equal(crossedMilestone(61_000, 59_000), "1m");
  assert.equal(crossedMilestone(1_000, 0), "over");
  assert.equal(crossedMilestone(0, 0), null);
  // A long jump (device asleep) reports the latest milestone only.
  assert.equal(crossedMilestone(20 * 60_000, 30_000), "1m");
});

// ---- answer sheet -----------------------------------------------------------

test("answered, unanswered and flagged states", () => {
  const ids = ["q1", "q2", "q3", "q4"];
  const answers = { q1: "a", q2: "", q3: "na", q4: 0 };
  assert.equal(isAnswered(" "), false);
  assert.equal(isAnswered(0), true);
  assert.deepEqual(cellStates(ids, answers, ["q2"]), [
    { id: "q1", answered: true, flagged: false },
    { id: "q2", answered: false, flagged: true },
    { id: "q3", answered: true, flagged: false },
    { id: "q4", answered: true, flagged: false },
  ]);
  assert.deepEqual(sheetSummary(ids, answers, ["q2", "q4"]), {
    total: 4,
    answered: 3,
    unanswered: 1,
    flagged: 2,
    unansweredIds: ["q2"],
    flaggedIds: ["q2", "q4"],
  });
});

test("flag toggling keeps question order and never duplicates", () => {
  const order = ["q1", "q2", "q3"];
  assert.deepEqual(toggleFlag([], "q3", order), ["q3"]);
  assert.deepEqual(toggleFlag(["q3"], "q1", order), ["q1", "q3"]);
  assert.deepEqual(toggleFlag(["q1", "q3"], "q1", order), ["q3"]);
});

test("grid keyboard movement stays inside the grid", () => {
  assert.equal(gridMove(0, "ArrowLeft", 12, 5), 0);
  assert.equal(gridMove(0, "ArrowRight", 12, 5), 1);
  assert.equal(gridMove(2, "ArrowDown", 12, 5), 7);
  assert.equal(gridMove(9, "ArrowDown", 12, 5), 11);
  assert.equal(gridMove(3, "ArrowUp", 12, 5), 0);
  assert.equal(gridMove(6, "End", 12, 5), 11);
  assert.equal(gridMove(6, "Home", 12, 5), 0);
  assert.equal(gridMove(6, "Enter", 12, 5), null);
});

// ---- autosave ----------------------------------------------------------------

test("autosave debounces edits, then saves", () => {
  let state = edited(initialAutosave(), 1_000);
  assert.deepEqual(decide(state, 1_200), { kind: "wait", ms: 600 });
  assert.deepEqual(decide(state, 1_800), { kind: "save" });
  assert.equal(saveLabel(state), "unsaved");
  // Navigation flushes without waiting.
  assert.deepEqual(decide(state, 1_100, true), { kind: "save" });
  state = saveStarted(state);
  assert.deepEqual(decide(state, 2_000, true), { kind: "busy" });
  assert.equal(saveLabel(state), "saving");
});

test("a reply for an older snapshot never marks newer edits saved", () => {
  let state = saveStarted(edited(initialAutosave(), 0));
  state = edited(state, 500); // typed while the request was in flight
  state = saveSucceeded(state, 900);
  assert.equal(state.savedEdits, 1);
  assert.equal(state.edits, 2);
  assert.equal(saveLabel(state), "unsaved");
  state = saveSucceeded(saveStarted(state), 2_000);
  assert.equal(saveLabel(state), "saved");
  assert.equal(state.lastSavedAt, 2_000);
});

test("failures back off exponentially up to 30 s and say so honestly", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 9].map(backoffDelay),
    [1000, 2000, 4000, 8000, 16000, 30000, 30000],
  );
  let state = saveFailed(saveStarted(edited(initialAutosave(), 0)), 1_000);
  assert.equal(saveLabel(state), "retrying");
  assert.deepEqual(decide(state, 1_500), { kind: "wait", ms: 500 });
  assert.deepEqual(decide(state, 2_000), { kind: "save" });
  state = saveFailed(saveStarted(state), 2_000, { offline: true });
  assert.equal(saveLabel(state), "offline");
  assert.deepEqual(decide(state, 2_500, true), { kind: "wait", ms: 1_500 });
  state = connectionChanged(state, true, 2_600);
  assert.deepEqual(decide(state, 2_600), { kind: "save" });
});

test("a stopped autosave never sends again", () => {
  const state = saveFailed(saveStarted(edited(initialAutosave(), 0)), 10, { stop: "ended" });
  assert.equal(saveLabel(state), "stopped");
  assert.deepEqual(decide(state, 100_000, true), { kind: "idle" });
});

test("arrow keys follow the columns really rendered, also on a phone", () => {
  assert.equal(gridColumnCount("36px 36px 36px 36px 36px"), 5);
  assert.equal(gridColumnCount("36px 36px 36px"), 3);
  assert.equal(gridColumnCount("repeat(5, 36px)"), 5);
  assert.equal(gridColumnCount("[start] 36px [mid] 36px"), 2);
  assert.equal(gridColumnCount("minmax(0px, 1fr) 36px"), 2);
  assert.equal(gridColumnCount("none", 5), 5);
  assert.equal(gridColumnCount(null, 4), 4);
  // 12 questions on a 3-column phone grid: down from 2 goes to 5, not 7.
  assert.equal(gridMove(1, "ArrowDown", 12, gridColumnCount("36px 36px 36px")), 4);
});

// ---- exam page flow (spec 015) ----------------------------------------------------

const intro: StationIntroView = {
  start_by: "2026-12-12T10:15:00Z",
  attempt_id: "a1",
  employee_name: "Sara",
  exam: { title: "Python", code: "PY2", subject: "Python", level: 2 },
  time_limit_minutes: 40,
  item_count: 30,
  languages: ["en", "ar"],
  rules: [],
  revision: 1,
};

const run = (events: StationEvent[], start: StationState = initialStation()) =>
  events.reduce(stationReducer, start);

const employeeIn = (extra: Partial<Extract<StationEvent, { type: "SIGNED_IN" }>> = {}) =>
  run([{ type: "SIGNED_IN", name: "Sara", ...extra }]);
const candidateIn = (extra: Partial<Extract<StationEvent, { type: "SIGNED_IN" }>> = {}) =>
  run([{ type: "SIGNED_IN", name: "Omar", person: "candidate", ...extra }]);

test("the page starts at sign-in; there is no device step of any kind", () => {
  const state = initialStation();
  assert.equal(state.phase, "signIn");
  assert.equal("deviceName" in state, false);
  // Signing in leads to a code or a list, never to a device or candidate-code step.
  assert.deepEqual(
    [employeeIn().phase, employeeIn({ listOpen: true }).phase, candidateIn().phase],
    ["code", "list", "list"],
  );
});

test("employee: sign in → code → list → details → exam → review → finished → list", () => {
  let state = employeeIn();
  assert.equal(state.phase, "code");
  assert.equal(state.person, "employee");
  assert.equal(state.name, "Sara");
  assert.equal(state.sessionKey, 1);
  state = run([{ type: "LIST_OPENED" }], state);
  assert.equal(state.phase, "list");
  assert.equal(state.listOpen, true);
  state = run([{ type: "OPENED", intro }], state);
  assert.equal(state.phase, "confirm");
  assert.equal(examLine(state.exam), "Python, level 2");
  assert.equal(state.resumed, false);
  state = run([{ type: "STARTED" }, { type: "REVIEW" }, { type: "BACK_TO_EXAM" }], state);
  assert.equal(state.phase, "exam");
  state = run([{ type: "REVIEW" }, { type: "SUBMITTED" }], state);
  assert.equal(state.phase, "finished");
  assert.equal(state.finish, "submitted");
  state = run([{ type: "BACK_TO_LIST" }], state);
  assert.equal(state.phase, "list");
  assert.equal(state.exam, null);
  assert.equal(state.afterSubmit, true);
  // Same session the whole way: the list needs one code, not one per exam.
  assert.equal(state.sessionKey, 1);
  state = run([{ type: "ALL_DONE" }], state);
  assert.equal(state.phase, "allDone");
  assert.equal(hasSession(state.phase), false);
  state = run([{ type: "FINISH_DONE" }], state);
  assert.equal(state.phase, "signIn");
  assert.equal(state.name, null);
  assert.equal(state.sessionKey, 2);
});

test("employee whose code list carried over goes straight to the list", () => {
  assert.equal(employeeIn({ listOpen: true }).phase, "list");
  assert.equal(employeeIn({ listOpen: false }).phase, "code");
});

test("candidate: sign in → list → details → exam → thank-you → list, never a code", () => {
  let state = candidateIn();
  assert.equal(state.phase, "list");
  assert.equal(state.person, "candidate");
  assert.equal(state.listOpen, true);
  // The employee code step can't be reached by a candidate.
  assert.equal(run([{ type: "CODE_REQUIRED" }], state).phase, "list");
  assert.equal(run([{ type: "LIST_OPENED" }], state).phase, "list");
  state = run([{ type: "OPENED", intro }, { type: "STARTED" }, { type: "TIME_UP" }], state);
  assert.equal(state.phase, "finished");
  assert.equal(state.finish, "time_up");
  state = run([{ type: "BACK_TO_LIST" }], state);
  assert.equal(state.phase, "list");
  assert.equal(state.afterSubmit, true);
  // Opening the next exam clears the after-submit mark.
  assert.equal(run([{ type: "OPENED", intro }], state).afterSubmit, false);
});

test("sign-in with a running attempt resumes it, with its time", () => {
  let state = employeeIn({ attemptId: "a1" });
  assert.equal(state.phase, "resume");
  state = run([{ type: "RESUMED", exam: intro.exam }], state);
  assert.equal(state.phase, "exam");
  assert.equal(state.resumed, true);
  assert.equal(examLine(state.exam), "Python, level 2");

  const ready = run([{ type: "READY", intro }], candidateIn({ attemptId: "a1" }));
  assert.equal(ready.phase, "confirm");
  assert.equal(ready.resumed, true);

  // Nothing to resume after all: on to where the person starts.
  assert.equal(run([{ type: "RESUME_NONE" }], employeeIn({ attemptId: "x" })).phase, "code");
  assert.equal(
    run([{ type: "RESUME_NONE" }], employeeIn({ attemptId: "x", listOpen: true })).phase,
    "list",
  );
  const away = run(
    [{ type: "RESUME_NONE", notice: en.station.expiredAway }],
    candidateIn({ attemptId: "x" }),
  );
  assert.equal(away.phase, "list");
  assert.equal(away.notice, en.station.expiredAway);
});

test("an exam already open when opening another: the page finds it and goes back to it", () => {
  let state = candidateIn();
  state = run([{ type: "RESUME_CHECK" }], state);
  assert.equal(state.phase, "resume");
  assert.equal(run([{ type: "RESUMED" }], state).phase, "exam");
  // Never from inside an exam.
  const exam = run([{ type: "OPENED", intro }, { type: "STARTED" }], candidateIn());
  assert.equal(run([{ type: "RESUME_CHECK" }], exam).phase, "exam");
});

test("code required sends an employee back to the code; the list is closed", () => {
  const listed = run([{ type: "LIST_OPENED" }], employeeIn());
  const back = run([{ type: "CODE_REQUIRED", notice: CODE_REQUIRED_MESSAGE }], listed);
  assert.equal(back.phase, "code");
  assert.equal(back.listOpen, false);
  assert.equal(back.notice, CODE_REQUIRED_MESSAGE);
  // Not from a running exam: the answers stay on screen.
  const exam = run([{ type: "OPENED", intro }, { type: "STARTED" }], listed);
  assert.equal(run([{ type: "CODE_REQUIRED" }], exam).phase, "exam");
});

test("a voided exam goes back to the list and says why", () => {
  const confirm = run([{ type: "OPENED", intro }], candidateIn());
  const back = run([{ type: "VOIDED" }], confirm);
  assert.equal(back.phase, "list");
  assert.equal(back.notice, VOIDED_MESSAGE);
  assert.equal(back.intro, null);
});

test("session ended (HR closed it, or a sign-in elsewhere took over) goes back to sign-in", () => {
  const exam = run(
    [{ type: "LIST_OPENED" }, { type: "OPENED", intro }, { type: "STARTED" }],
    employeeIn(),
  );
  const ended = run([{ type: "SESSION_ENDED" }], exam);
  assert.equal(ended.phase, "signIn");
  assert.equal(ended.notice, "Your exam session ended. Sign in again to continue.");
  assert.equal(ended.name, null);
  assert.equal(ended.exam, null);
  assert.equal(ended.sessionKey, exam.sessionKey + 1);
  // Signing in again resumes the running exam (its time kept on the server).
  const again = run([{ type: "SIGNED_IN", name: "Sara", attemptId: "a1" }], ended);
  assert.equal(again.phase, "resume");
});

test("sign-out drops the person; every sign-in starts a new session key", () => {
  const first = employeeIn();
  const out = run([{ type: "SIGN_OUT" }], first);
  assert.equal(out.phase, "signIn");
  assert.equal(out.name, null);
  assert.equal(out.person, "employee");
  const second = run([{ type: "SIGNED_IN", name: "Omar", person: "candidate" }], out);
  assert.notEqual(second.sessionKey, first.sessionKey);
  assert.equal(second.name, "Omar");
});

test("events out of order are ignored", () => {
  const start = initialStation();
  assert.equal(run([{ type: "STARTED" }], start), start);
  assert.equal(run([{ type: "SUBMITTED" }], start), start);
  assert.equal(run([{ type: "ALL_DONE" }], start), start);
  const listed = candidateIn();
  assert.equal(run([{ type: "SIGNED_IN", name: "x" }], listed), listed);
  assert.equal(run([{ type: "FINISH_DONE" }], listed), listed);
});

test("idle sign-out everywhere but a running exam", () => {
  for (const phase of ["signIn", "code", "list", "confirm", "finished", "allDone"] as const)
    assert.equal(idleSignOutApplies(phase), true, phase);
  for (const phase of ["exam", "review", "resume"] as const)
    assert.equal(idleSignOutApplies(phase), false, phase);
  const idle = run([{ type: "IDLE_TIMEOUT" }], candidateIn());
  assert.equal(idle.phase, "signIn");
  assert.equal(idle.notice, IDLE_MESSAGE);
  const exam = run([{ type: "OPENED", intro }, { type: "STARTED" }], candidateIn());
  assert.equal(run([{ type: "IDLE_TIMEOUT" }], exam), exam);
  // On the sign-in screen it just clears the form, with nothing to say.
  assert.equal(run([{ type: "IDLE_TIMEOUT" }]).notice, null);
});

test("steps name where each person is", () => {
  assert.deepEqual(stepsFor({ phase: "code", person: "employee" }), {
    labels: EMPLOYEE_STEPS,
    noCode: false,
    step: 2,
  });
  assert.deepEqual(
    ["signIn", "code", "list", "confirm", "exam", "review", "finished"].map((phase) =>
      stationStep(phase as StationState["phase"], "employee"),
    ),
    [1, 2, 3, 4, 5, 5, null],
  );
  assert.deepEqual(
    ["signIn", "list", "confirm", "exam", "finished", "allDone"].map((phase) =>
      stationStep(phase as StationState["phase"], "candidate"),
    ),
    [1, 2, 3, 4, null, null],
  );
  assert.equal(stepsFor({ phase: "list", person: "candidate" }).labels, CANDIDATE_STEPS);
  // Spec 022: the tracker opened the page; an employee never saw a code step.
  assert.deepEqual(stepsFor({ phase: "list", person: "employee", access: "own_device" }), {
    labels: CANDIDATE_STEPS,
    noCode: true,
    step: 2,
  });
  assert.deepEqual(
    ["signIn", "code", "list", "confirm", "exam"].map((phase) =>
      stationStep(phase as StationState["phase"], "employee", "own_device"),
    ),
    [1, null, 2, 3, 4],
  );
  const tracked = stationReducer(initialStation(), {
    type: "SIGNED_IN",
    name: "Invented Person",
    listOpen: true,
    access: "own_device",
  });
  assert.equal(tracked.access, "own_device");
  assert.equal(tracked.phase, "list");
  assert.equal(stationReducer(initialStation(), { type: "SIGNED_IN", name: "X" }).access, "code");
  assert.equal(CANDIDATE_STEPS.includes("Exam code"), false);
  assert.equal(en.station.steps.length, EMPLOYEE_STEPS.length);
  assert.equal(en.station.candidateSteps.length, CANDIDATE_STEPS.length);
});

test("sign-in person defaults to employee", () => {
  assert.equal(stationPersonOf("candidate"), "candidate");
  assert.equal(stationPersonOf("employee"), "employee");
  assert.equal(stationPersonOf(undefined), "employee");
  assert.equal(stationPersonOf("admin"), "employee");
});

// ---- errors -------------------------------------------------------------------------

test("sign-in errors stay on the sign-in screen with one wording for every refusal", () => {
  assert.deepEqual(stationErrorOutcome("UNAUTHORIZED", 401, "signIn"), {
    message: WRONG_PASSWORD_MESSAGE,
    action: "stay",
  });
  assert.equal(WRONG_PASSWORD_MESSAGE, "Email or password is incorrect.");
  assert.deepEqual(stationErrorOutcome("EXAM_SIGN_IN_LOCKED", 429, "signIn"), {
    message: "Too many attempts. Try again in 15 minutes.",
    action: "stay",
  });
  assert.equal(SIGN_IN_LOCKED_MESSAGE, "Too many attempts. Try again in 15 minutes.");
  // A 401 with no code at sign-in is the same wrong-password answer.
  assert.equal(stationErrorOutcome(null, 401, "signIn").message, WRONG_PASSWORD_MESSAGE);
  // The portal session can't be used: say so and fall back to the form.
  assert.deepEqual(stationErrorOutcome("UNAUTHORIZED", 401, "portal"), {
    message: PORTAL_ENDED_MESSAGE,
    action: "stay",
  });
});

test("exam errors map to the spec's messages and actions", () => {
  const cases: [string, string, string][] = [
    ["EXAM_SESSION_ENDED", SESSION_ENDED_MESSAGE, "signIn"],
    ["UNAUTHORIZED", SESSION_ENDED_MESSAGE, "signIn"],
    ["EXAM_CODE_REQUIRED", CODE_REQUIRED_MESSAGE, "codeRequired"],
    ["EXAM_CODE_INVALID", CODE_INVALID_MESSAGE, "stay"],
    ["EXAM_CODE_LOCKED", CODE_LOCKED_MESSAGE, "stay"],
    ["EXAM_NOT_ON_LIST", NOT_ON_LIST_MESSAGE, "list"],
    ["EXAM_ATTEMPT_EXPIRED", "Time is up. Your saved answers were submitted.", "timeUp"],
    ["EXAM_ATTEMPT_VOIDED", VOIDED_MESSAGE, "voided"],
    ["EXAM_ATTEMPT_ACTIVE", "You already have an exam open. Opening it now.", "resume"],
  ];
  for (const [code, message, action] of cases)
    assert.deepEqual(stationErrorOutcome(code, 400, "list"), { message, action }, code);
  assert.equal(SESSION_ENDED_MESSAGE, "Your exam session ended. Sign in again to continue.");
  assert.equal(NOT_ON_LIST_MESSAGE, "This exam is not on your list.");
  assert.equal(CODE_REQUIRED_MESSAGE, "Enter the code HR gave you.");
  assert.equal(stationErrorOutcome(null, 0).action, "stay");
  assert.match(stationErrorOutcome(null, 0).message, /Can't reach Khaliduo/);
  assert.equal(stationErrorOutcome(null, 401, "exam").action, "signIn");
  assert.equal(stationErrorOutcome(null, 422, "code").message, CODE_INVALID_MESSAGE);
});

test("no message mentions a device, a pairing or a candidate code", () => {
  const codes = Object.keys(en.station.error).filter((key) => /^[A-Z_]+$/.test(key));
  const words = [
    ...codes.map((code) => stationErrorOutcome(code, 400).message),
    ...Object.values(en.station.error),
    ...Object.values(en.station).filter((value): value is string => typeof value === "string"),
  ];
  for (const text of words) assert.doesNotMatch(text, /device|pairing|candidate code/i, text);
  for (const code of ["EXAM_DEVICE_UNKNOWN", "EXAM_DEVICE_DISABLED", "EXAM_PAIRING_INVALID"])
    assert.equal(stationErrorOutcome(code, 400).message, stationErrorOutcome(null, 400).message);
});

test("the English error strings are the model's own wording", () => {
  for (const code of Object.keys(en.station.error).filter((key) => /^[A-Z_]+$/.test(key)))
    assert.equal(
      en.station.error[code as keyof typeof en.station.error],
      stationErrorOutcome(code, 400).message,
      code,
    );
  assert.equal(en.station.error.wrongPassword, WRONG_PASSWORD_MESSAGE);
  assert.equal(en.station.error.portalEnded, PORTAL_ENDED_MESSAGE);
  assert.equal(en.station.error.idle, IDLE_MESSAGE);
});

// ---- the exam list --------------------------------------------------------------------

const RESULT_KEYS = [
  "score",
  "score_total",
  "passed",
  "pass_mark",
  "sections",
  "section_scores",
  "result",
  "feedback",
  "answer_key",
];

/** Every key anywhere inside a value, for "no score field" checks. */
function keysDeep(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => keysDeep(item, into));
  else if (value && typeof value === "object")
    for (const [key, inner] of Object.entries(value)) {
      into.add(key);
      keysDeep(inner, into);
    }
  return into;
}

const exams: StationListExam[] = [
  {
    request_id: "r1",
    title: "Excel basics",
    title_ar: "",
    subject: "Excel",
    level: 1,
    time_limit_minutes: 30,
    item_count: 20,
    languages: ["en"],
    state: "taken",
  },
  {
    request_id: "r2",
    title: "Python",
    title_ar: "بايثون",
    subject: "Python",
    level: 2,
    time_limit_minutes: 40,
    item_count: 30,
    languages: ["en", "ar"],
    state: "available",
  },
  {
    request_id: "r3",
    title: "English",
    title_ar: "",
    subject: null,
    level: null,
    time_limit_minutes: 25,
    item_count: 1,
    languages: ["en"],
    state: "in_progress",
  },
];

const candidateList: StationExamList = {
  name: "Omar",
  person: "candidate",
  notice: {
    heading: "Before your first exam",
    collected: "Your answers and scores.",
    who_sees: "HR and the leader of the team you applied to.",
    deletion: "Deleted six months after a not hired decision.",
  },
  exams,
  all_done: false,
};

test("the exam list: one card per exam, open ones first, taken ones can't be chosen", () => {
  const view = examListView(candidateList);
  assert.deepEqual(
    view.cards.map((card) => [card.requestId, card.action]),
    [
      ["r3", "Resume"],
      ["r2", "Start"],
      ["r1", null],
    ],
  );
  assert.equal(view.left, 2);
  assert.equal(view.total, 3);
  assert.equal(view.allDone, false);
  assert.equal(view.person, "candidate");
  assert.deepEqual(view.cards[1].facts, ["Python", "Level 2", "40 minutes", "30 questions"]);
  assert.equal(view.cards[1].titleAr, "بايثون");
  assert.deepEqual(view.cards[0].facts, ["25 minutes", "1 question"]);
  assert.equal(examListView({ ...candidateList, exams: [] }).total, 0);
  assert.equal(examListView({ ...candidateList, exams: [] }).allDone, false);
});

test("all done: the server's flag, or a list where every exam is taken", () => {
  assert.equal(examListView({ ...candidateList, all_done: true }).allDone, true);
  const taken = exams.map((exam) => ({ ...exam, state: "taken" as const }));
  const view = examListView({ ...candidateList, exams: taken });
  assert.equal(view.left, 0);
  assert.equal(view.allDone, true);
});

test("employees get no candidate notice", () => {
  const employee: StationExamList = { ...candidateList, person: "employee", notice: null };
  assert.equal(candidateNoticeView(employee.notice), null);
  assert.equal(examListView(employee).person, "employee");
  assert.deepEqual(
    candidateNoticeView(candidateList.notice)?.whoSees,
    candidateList.notice?.who_sees,
  );
});

test("no score reaches a candidate screen, even when the server sends one", () => {
  const leaky = {
    ...exams[0],
    score_total: "8.5",
    passed: true,
    sections: [{ name: "A", score: "4" }],
    feedback: "Good",
    result: { score: 9 },
  } as StationListExam;
  const card = examCard(leaky);
  const list = examListView({ ...candidateList, exams: [leaky] });
  const notice = candidateNoticeView({
    ...candidateList.notice,
    score_total: "8.5",
  } as unknown as StationExamList["notice"]);
  for (const view of [
    card,
    list,
    notice,
    candidateFinishedView("submitted"),
    candidateFinishedView("time_up"),
  ]) {
    const keys = keysDeep(view);
    for (const key of RESULT_KEYS) assert.equal(keys.has(key), false, key);
  }
  // Nor in any words on the thank-you screen.
  for (const reason of ["submitted", "time_up"] as const) {
    const done = candidateFinishedView(reason);
    assert.equal(done.title, "Thank you, your answers were submitted");
    assert.equal(done.title, en.station.candidateThanks);
    assert.equal(done.action, "Back to my exams");
    assert.doesNotMatch(
      [done.title, done.lead ?? "", done.action].join(" "),
      /score|pass|result|mark|feedback|level/i,
    );
  }
  assert.equal(candidateFinishedView("submitted").lead, null);
  // The all-done screen a candidate sees has no result either.
  assert.doesNotMatch(
    [en.station.allDoneTitle, en.station.allDoneLeadCandidate, en.station.allDoneSignedOut].join(
      " ",
    ),
    /score|pass|result|mark|feedback/i,
  );
});

// ---- leaving the exam page (spec 015, section 5) ------------------------------------

const play = (signals: [LeaveSignalLike, number][], start: LeaveState = initialLeave()) =>
  signals.reduce((state, [signal, now]) => observeLeave(state, signal, now), start);
type LeaveSignalLike = { hidden?: boolean; focused?: boolean };

test("leaving: a blur and a hidden of one leave count once", () => {
  // Alt-Tab away: blur first, then the tab is hidden; back after 12 s.
  const state = play([
    [{ focused: false }, 1_000],
    [{ hidden: true }, 1_050],
    [{ hidden: false, focused: false }, 13_000],
    [{ focused: true }, 13_000],
  ]);
  assert.deepEqual(leaveTotals(state, 20_000), { count: 1, seconds: 12 });
});

test("leaving: each separate leave counts, seconds add up", () => {
  const state = play([
    [{ hidden: true }, 0],
    [{ hidden: false, focused: true }, 4_500],
    [{ focused: false }, 10_000],
    [{ focused: true }, 12_600],
  ]);
  assert.deepEqual(leaveTotals(state, 60_000), { count: 2, seconds: 7 });
});

test("leaving: a leave still going on is included in the running totals", () => {
  const state = play([[{ focused: false }, 1_000]]);
  assert.deepEqual(leaveTotals(state, 1_000), { count: 1, seconds: 0 });
  assert.deepEqual(leaveTotals(state, 31_900), { count: 1, seconds: 30 });
});

test("leaving: back only when both visible and focused", () => {
  // Visible again but another window still has focus: still away.
  const state = play([
    [{ hidden: true }, 0],
    [{ focused: false }, 100],
    [{ hidden: false, focused: false }, 5_000],
  ]);
  assert.notEqual(state.awaySince, null);
  const back = play([[{ focused: true }, 9_000]], state);
  assert.equal(back.awaySince, null);
  assert.deepEqual(leaveTotals(back, 50_000), { count: 1, seconds: 9 });
});

test("leaving: repeated signals while present or away change nothing", () => {
  const present = play([
    [{ focused: true }, 0],
    [{ hidden: false }, 10],
  ]);
  assert.deepEqual(leaveTotals(present, 99_000), { count: 0, seconds: 0 });
  const away = play([
    [{ hidden: true }, 0],
    [{ hidden: true }, 50],
    [{ focused: false }, 60],
  ]);
  assert.equal(away.count, 1);
});

test("leaving: totals never go down and the count stops at the server's cap", () => {
  let state = initialLeave();
  let previous = leaveTotals(state, 0);
  for (let i = 0; i < 20; i += 1) {
    state = observeLeave(state, { hidden: i % 2 === 0 }, i * 1_000);
    const now = leaveTotals(state, i * 1_000);
    assert.ok(now.count >= previous.count && now.seconds >= previous.seconds);
    previous = now;
  }
  const full: LeaveState = { ...initialLeave(), count: LEAVE_COUNT_CAP };
  assert.equal(observeLeave(full, { hidden: true }, 0).count, LEAVE_COUNT_CAP);
  // A clock that goes backwards adds no negative time.
  const odd = play([
    [{ hidden: true }, 5_000],
    [{ hidden: false, focused: true }, 1_000],
  ]);
  assert.deepEqual(leaveTotals(odd, 1_000), { count: 1, seconds: 0 });
});

// Lead, spec 015: the count survives a reload of the tab.
test("leave totals survive a reload and bad saved values start at zero", async () => {
  const { initialLeave, observeLeave, savedLeave, restoreLeave, leaveTotals } =
    await import("./model/stationLeave.ts");
  let state = observeLeave(initialLeave(), { hidden: true }, 1_000);
  state = observeLeave(state, { hidden: false, focused: true }, 4_000);
  state = observeLeave(state, { focused: false }, 10_000);
  const saved = savedLeave(state, 12_500);
  assert.deepEqual(saved, { count: 2, awayMs: 5_500 });
  const restored = restoreLeave(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(leaveTotals(restored, 0), { count: 2, seconds: 5 });
  for (const bad of [null, "x", { count: -1, awayMs: 3 }, { count: "a" }])
    assert.deepEqual(leaveTotals(restoreLeave(bad), 0), { count: 0, seconds: 0 });
});
