import assert from "node:assert/strict";
import test from "node:test";
import type { StationIntroView } from "./model/stationView";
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
  idleSignOutApplies,
  initialStation,
  stationReducer,
  stationStep,
  type StationEvent,
  type StationState,
} from "./model/stationMachine.ts";
import {
  CODE_INVALID_MESSAGE,
  VOIDED_MESSAGE,
  stationErrorOutcome,
} from "./model/stationErrors.ts";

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

// ---- station flow --------------------------------------------------------------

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

test("full happy path pairing → X1 → X6 → X1", () => {
  let state = run([{ type: "DEVICE_UNKNOWN" }]);
  assert.equal(state.phase, "pairing");
  state = run([{ type: "PAIRED", deviceName: "Device 1" }], state);
  assert.equal(state.phase, "signIn");
  state = run([{ type: "SIGNED_IN", employeeName: "Sara" }], state);
  assert.equal(state.phase, "code");
  const firstSession = state.sessionKey;
  const phases = [
    { type: "CODE_ACCEPTED", intro },
    { type: "STARTED" },
    { type: "REVIEW" },
    { type: "BACK_TO_EXAM" },
    { type: "REVIEW" },
    { type: "SUBMITTED" },
  ] as StationEvent[];
  const seen = phases.map((event) => (state = stationReducer(state, event)).phase);
  assert.deepEqual(seen, ["confirm", "exam", "review", "exam", "review", "finished"]);
  assert.equal(state.finish, "submitted");
  state = stationReducer(state, { type: "FINISH_DONE" });
  assert.equal(state.phase, "signIn");
  assert.equal(state.employeeName, null);
  assert.equal(state.intro, null);
  assert.notEqual(state.sessionKey, firstSession);
  assert.equal(state.deviceName, "Device 1");
});

test("every sign-in starts a new session key; sign-out drops the employee", () => {
  const start = run([{ type: "DEVICE_OK", deviceName: "Device 2" }]);
  const a = run(
    [
      { type: "SIGNED_IN", employeeName: "A" },
      { type: "CODE_ACCEPTED", intro },
    ],
    start,
  );
  const out = stationReducer(a, { type: "SIGN_OUT" });
  assert.equal(out.phase, "signIn");
  assert.equal(out.intro, null);
  const b = stationReducer(out, { type: "SIGNED_IN", employeeName: "B" });
  assert.equal(b.intro, null);
  assert.equal(b.employeeName, "B");
  assert.ok(b.sessionKey > a.sessionKey && out.sessionKey > a.sessionKey);
  assert.ok(b.sessionKey > out.sessionKey);
});

test("events out of order are ignored", () => {
  const signIn = run([{ type: "DEVICE_OK", deviceName: "D" }]);
  assert.equal(stationReducer(signIn, { type: "STARTED" }).phase, "signIn");
  assert.equal(stationReducer(signIn, { type: "CODE_ACCEPTED", intro }).phase, "signIn");
  assert.equal(stationReducer(signIn, { type: "SUBMITTED" }).phase, "signIn");
  const code = stationReducer(signIn, { type: "SIGNED_IN", employeeName: "A" });
  assert.equal(stationReducer(code, { type: "SIGNED_IN", employeeName: "B" }).employeeName, "A");
});

test("time up, session end, idle and device loss", () => {
  const exam = run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "A" },
    { type: "CODE_ACCEPTED", intro },
    { type: "STARTED" },
  ]);
  const up = stationReducer(exam, { type: "TIME_UP" });
  assert.equal(up.phase, "finished");
  assert.equal(up.finish, "time_up");
  const ended = stationReducer(exam, { type: "SESSION_ENDED" });
  assert.equal(ended.phase, "signIn");
  assert.match(ended.notice ?? "", /session ended/i);
  // Idle sign-out never interrupts a running exam.
  assert.equal(idleSignOutApplies("exam"), false);
  assert.equal(stationReducer(exam, { type: "IDLE_TIMEOUT" }).phase, "exam");
  const confirm = run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "A" },
    { type: "CODE_ACCEPTED", intro },
  ]);
  const idle = stationReducer(confirm, { type: "IDLE_TIMEOUT" });
  assert.equal(idle.phase, "signIn");
  assert.equal(idle.intro, null);
  const lost = stationReducer(exam, { type: "DEVICE_UNKNOWN" });
  assert.equal(lost.phase, "pairing");
  assert.equal(lost.employeeName, null);
  assert.equal(stationReducer(exam, { type: "DEVICE_DISABLED" }).phase, "disabled");
  // Resume goes from the code screen straight to the exam.
  const code = run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "A" },
  ]);
  assert.equal(stationReducer(code, { type: "RESUMED" }).phase, "exam");
});

test("station error codes map to the spec's messages and actions", () => {
  assert.deepEqual(stationErrorOutcome("EXAM_CODE_INVALID", 422, "code"), {
    message: CODE_INVALID_MESSAGE,
    action: "stay",
  });
  assert.equal(CODE_INVALID_MESSAGE, "This code can't be used. Ask HR for a new one.");
  assert.equal(stationErrorOutcome("EXAM_CODE_LOCKED", 429, "code").action, "signIn");
  assert.equal(stationErrorOutcome("EXAM_SESSION_ENDED", 401).action, "signIn");
  assert.equal(stationErrorOutcome("EXAM_DEVICE_UNKNOWN", 401).action, "pairing");
  assert.equal(stationErrorOutcome("EXAM_DEVICE_DISABLED", 403).action, "disabled");
  assert.equal(stationErrorOutcome("EXAM_ATTEMPT_EXPIRED", 409).action, "timeUp");
  assert.match(stationErrorOutcome("UNAUTHORIZED", 401, "signIn").message, /email or password/);
  assert.match(stationErrorOutcome(null, 0).message, /reach Khaliduo/);
});

// ---- agent G: resume, voided attempts, steps, real grid columns ------------------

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

test("sign-in with an open attempt resumes it; a ready one goes back to the details", () => {
  const signedIn = run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "A", attemptId: "a1" },
  ]);
  assert.equal(signedIn.resumeAttempt, true);
  const ready = stationReducer(signedIn, { type: "CODE_ACCEPTED", intro, resumed: true });
  assert.equal(ready.phase, "confirm");
  assert.equal(ready.resumed, true);
  assert.deepEqual(ready.exam, intro.exam);
  assert.equal(ready.resumeAttempt, false);
  const running = stationReducer(signedIn, { type: "RESUMED", exam: intro.exam });
  assert.equal(running.phase, "exam");
  assert.equal(running.exam?.title, "Python");
  assert.equal(running.resumed, true);
  // A fresh code is not a resume.
  const fresh = run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "A", attemptId: null },
    { type: "CODE_ACCEPTED", intro },
  ]);
  assert.equal(fresh.resumeAttempt, false);
  assert.equal(fresh.resumed, false);
  assert.equal(examLine(fresh.exam), "Python, level 2");
});

test("a voided attempt goes back to the code screen and says why", () => {
  const confirm = run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "A" },
    { type: "CODE_ACCEPTED", intro },
  ]);
  const voided = stationReducer(confirm, { type: "VOIDED", notice: VOIDED_MESSAGE });
  assert.equal(voided.phase, "code");
  assert.equal(voided.intro, null);
  assert.equal(voided.exam, null);
  assert.equal(voided.employeeName, "A");
  assert.equal(voided.sessionKey, confirm.sessionKey);
  assert.match(voided.notice ?? "", /15 minutes/);
  // Nothing to void before sign-in.
  const signIn = run([{ type: "DEVICE_OK", deviceName: "D" }]);
  assert.equal(stationReducer(signIn, { type: "VOIDED", notice: "x" }).phase, "signIn");
});

test("every screen before the exam names its step", () => {
  assert.deepEqual(
    (["signIn", "code", "confirm", "exam", "review", "finished", "pairing"] as const).map(
      stationStep,
    ),
    [1, 2, 3, 4, 4, null, null],
  );
});

test("the merged backend's error codes have a plain message and the right action", () => {
  assert.deepEqual(stationErrorOutcome("EXAM_ATTEMPT_VOIDED", 409), {
    message: VOIDED_MESSAGE,
    action: "voided",
  });
  assert.equal(stationErrorOutcome("EXAM_ATTEMPT_ACTIVE", 409, "code").action, "resume");
  assert.equal(stationErrorOutcome("EXAM_ATTEMPT_EXISTS", 409, "code").action, "stay");
  assert.equal(stationErrorOutcome("ASSESSMENT_EXAM_UNAVAILABLE", 409, "code").action, "stay");
  assert.equal(stationErrorOutcome("HCI_REVISION_CONFLICT", 409, "start").action, "refresh");
  assert.match(
    stationErrorOutcome("ASSESSMENT_AUTHOR_CANNOT_TAKE", 409, "code").message,
    /wrote this exam/,
  );
  assert.equal(stationErrorOutcome("EXAM_CODE_LOCKED", 429, "code").action, "signIn");
  // A 429 without a code is a rate limit, never a lock.
  assert.equal(stationErrorOutcome(null, 429, "code").action, "stay");
});
