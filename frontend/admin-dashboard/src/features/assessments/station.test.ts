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
import {
  CANDIDATE_CODE_AGAIN_MESSAGE,
  CANDIDATE_VOIDED_MESSAGE,
  candidateStationStep,
  idleSignOutAppliesTo,
  stepsFor,
} from "./model/stationMachine.ts";
import {
  candidateExamCard,
  candidateFinishedView,
  candidateListView,
  candidateNoticeView,
  codeValidity,
  stationPersonOf,
} from "./model/stationCandidate.ts";
import type { CandidateExamList, CandidateStationExam } from "./model/candidates";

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

// ---- spec 014: candidates on the exam device ------------------------------------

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

const candidateList: CandidateExamList = {
  candidate_name: "Omar",
  code_expires_at: "2026-12-12T18:00:00Z",
  notice: {
    heading: "Before your first exam",
    collected: "Your answers and scores.",
    who_sees: "HR and the leader of the team you applied to.",
    deletion: "Deleted six months after a not hired decision.",
  },
  exams: [
    {
      request_id: "r1",
      title: "Excel basics",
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
      subject: null,
      level: null,
      time_limit_minutes: 25,
      item_count: 1,
      languages: ["en"],
      state: "in_progress",
    },
  ],
};

const candidateSignedIn = () =>
  run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "Omar", person: "candidate" },
  ]);

test("employee flow is unchanged: sign-in without person (or person employee) goes to the exam code", () => {
  for (const person of [undefined, "employee"] as const) {
    let state = run([
      { type: "DEVICE_OK", deviceName: "D" },
      { type: "SIGNED_IN", employeeName: "Sara", person },
    ]);
    assert.equal(state.phase, "code");
    assert.equal(state.person, "employee");
    const seen = (
      [
        { type: "CODE_ACCEPTED", intro },
        { type: "STARTED" },
        { type: "REVIEW" },
        { type: "SUBMITTED" },
      ] as StationEvent[]
    ).map((event) => (state = stationReducer(state, event)).phase);
    assert.deepEqual(seen, ["confirm", "exam", "review", "finished"]);
    // X6 still signs out; there is no list to go back to.
    assert.equal(stationReducer(state, { type: "BACK_TO_LIST" }).phase, "finished");
    assert.equal(stationReducer(state, { type: "FINISH_DONE" }).phase, "signIn");
  }
  // Candidate-only events do nothing for an employee.
  const code = run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "Sara" },
  ]);
  for (const event of [
    { type: "CANDIDATE_UNLOCKED" },
    { type: "NOTICE_ACCEPTED" },
    { type: "CODE_REQUIRED" },
    { type: "BACK_TO_LIST" },
  ] as StationEvent[])
    assert.deepEqual(stationReducer(code, event), code);
  // A voided employee attempt still goes back to the exam code with the 013 message.
  const confirm = stationReducer(code, { type: "CODE_ACCEPTED", intro });
  const voided = stationReducer(confirm, { type: "VOIDED", notice: VOIDED_MESSAGE });
  assert.equal(voided.phase, "code");
  assert.equal(voided.notice, VOIDED_MESSAGE);
  // The employee's steps and idle rules are the spec 013 ones.
  assert.deepEqual(stepsFor(confirm).labels, ["Sign in", "Exam code", "Check details", "Exam"]);
  assert.equal(stepsFor(confirm).step, 3);
  const finished = run([{ type: "STARTED" }, { type: "SUBMITTED" }], confirm);
  assert.equal(idleSignOutAppliesTo(finished), false);
  assert.equal(stationReducer(finished, { type: "IDLE_TIMEOUT" }).phase, "finished");
});

test("candidate flow: code, notice, list, details, exam, review, thank-you, list", () => {
  let state = candidateSignedIn();
  assert.equal(state.phase, "candidateCode");
  assert.equal(state.person, "candidate");
  const seen = (
    [
      { type: "CANDIDATE_UNLOCKED" },
      { type: "NOTICE_ACCEPTED" },
      { type: "CODE_ACCEPTED", intro },
      { type: "STARTED" },
      { type: "REVIEW" },
      { type: "BACK_TO_EXAM" },
      { type: "REVIEW" },
      { type: "SUBMITTED" },
      { type: "BACK_TO_LIST" },
    ] as StationEvent[]
  ).map((event) => (state = stationReducer(state, event)).phase);
  assert.deepEqual(seen, [
    "candidateNotice",
    "candidateList",
    "confirm",
    "exam",
    "review",
    "exam",
    "review",
    "finished",
    "candidateList",
  ]);
  // Back on the list: the exam is dropped, the person and session are kept.
  assert.equal(state.intro, null);
  assert.equal(state.exam, null);
  assert.equal(state.finish, null);
  assert.equal(state.employeeName, "Omar");
  assert.equal(state.sessionKey, candidateSignedIn().sessionKey);
  // The next exam opens from the list without the notice again.
  state = stationReducer(state, { type: "CODE_ACCEPTED", intro });
  assert.equal(state.phase, "confirm");
  // Time running out also ends on the candidate thank-you, then the list.
  state = run([{ type: "STARTED" }, { type: "TIME_UP" }], state);
  assert.equal(state.phase, "finished");
  assert.equal(state.finish, "time_up");
  assert.equal(stationReducer(state, { type: "BACK_TO_LIST" }).phase, "candidateList");
});

test("a candidate can't skip the code or the notice, and uses no employee exam code", () => {
  const code = candidateSignedIn();
  assert.equal(stationReducer(code, { type: "CODE_ACCEPTED", intro }).phase, "candidateCode");
  assert.equal(stationReducer(code, { type: "NOTICE_ACCEPTED" }).phase, "candidateCode");
  const notice = stationReducer(code, { type: "CANDIDATE_UNLOCKED" });
  assert.equal(stationReducer(notice, { type: "CODE_ACCEPTED", intro }).phase, "candidateNotice");
  // From the details screen he may go back to his list without starting.
  const confirm = run([{ type: "NOTICE_ACCEPTED" }, { type: "CODE_ACCEPTED", intro }], notice);
  assert.equal(stationReducer(confirm, { type: "BACK_TO_LIST" }).phase, "candidateList");
});

test("code required (expired or never entered) goes back to the candidate code screen", () => {
  const list = run(
    [{ type: "CANDIDATE_UNLOCKED" }, { type: "NOTICE_ACCEPTED" }],
    candidateSignedIn(),
  );
  for (const start of [
    list,
    stationReducer(candidateSignedIn(), { type: "CANDIDATE_UNLOCKED" }), // notice
    stationReducer(list, { type: "CODE_ACCEPTED", intro }), // confirm
    run([{ type: "CODE_ACCEPTED", intro }, { type: "STARTED" }, { type: "SUBMITTED" }], list),
  ]) {
    const back = stationReducer(start, { type: "CODE_REQUIRED" });
    assert.equal(back.phase, "candidateCode");
    assert.equal(back.notice, CANDIDATE_CODE_AGAIN_MESSAGE);
    assert.equal(back.intro, null);
    assert.equal(back.employeeName, "Omar");
    assert.equal(back.sessionKey, start.sessionKey);
  }
  // Never interrupts a running exam.
  const exam = run([{ type: "CODE_ACCEPTED", intro }, { type: "STARTED" }], list);
  assert.equal(stationReducer(exam, { type: "CODE_REQUIRED" }).phase, "exam");
  // The server's code maps to that action.
  assert.equal(stationErrorOutcome("CANDIDATE_CODE_REQUIRED", 403).action, "codeRequired");
  assert.equal(stationErrorOutcome("CANDIDATE_EXAM_TAKEN", 409).action, "stay");
  // A wrong candidate code counts like a wrong exam code; five sign out.
  assert.equal(stationErrorOutcome("EXAM_CODE_INVALID", 422, "code").action, "stay");
  assert.equal(stationErrorOutcome("EXAM_CODE_LOCKED", 429, "code").action, "signIn");
});

test("the notice is shown once per sign-in, again after signing in again", () => {
  let state = run(
    [{ type: "CANDIDATE_UNLOCKED" }, { type: "NOTICE_ACCEPTED" }],
    candidateSignedIn(),
  );
  assert.equal(state.noticeSeen, true);
  // Code asked again in the same sign-in: straight back to the list.
  state = run([{ type: "CODE_REQUIRED" }, { type: "CANDIDATE_UNLOCKED" }], state);
  assert.equal(state.phase, "candidateList");
  // Idle sign-out on the list, then the same code again: notice again.
  const idle = stationReducer(state, { type: "IDLE_TIMEOUT" });
  assert.equal(idle.phase, "signIn");
  assert.equal(idle.person, "employee");
  assert.equal(idle.noticeSeen, false);
  assert.match(idle.notice ?? "", /2 minutes/);
  const again = run(
    [
      { type: "SIGNED_IN", employeeName: "Omar", person: "candidate" },
      { type: "CANDIDATE_UNLOCKED" },
    ],
    idle,
  );
  assert.equal(again.phase, "candidateNotice");
  assert.ok(again.sessionKey > state.sessionKey);
});

test("candidate idle sign-out covers code, notice, list and thank-you, never the exam", () => {
  const code = candidateSignedIn();
  const notice = stationReducer(code, { type: "CANDIDATE_UNLOCKED" });
  const list = stationReducer(notice, { type: "NOTICE_ACCEPTED" });
  const exam = run([{ type: "CODE_ACCEPTED", intro }, { type: "STARTED" }], list);
  const done = stationReducer(exam, { type: "SUBMITTED" });
  for (const state of [code, notice, list, done]) {
    assert.equal(idleSignOutAppliesTo(state), true, state.phase);
    assert.equal(stationReducer(state, { type: "IDLE_TIMEOUT" }).phase, "signIn");
  }
  assert.equal(idleSignOutAppliesTo(exam), false);
  assert.equal(stationReducer(exam, { type: "IDLE_TIMEOUT" }).phase, "exam");
});

test("a voided candidate exam goes back to his list, not to a code", () => {
  const confirm = run(
    [{ type: "CANDIDATE_UNLOCKED" }, { type: "NOTICE_ACCEPTED" }, { type: "CODE_ACCEPTED", intro }],
    candidateSignedIn(),
  );
  const voided = stationReducer(confirm, { type: "VOIDED", notice: VOIDED_MESSAGE });
  assert.equal(voided.phase, "candidateList");
  assert.equal(voided.notice, CANDIDATE_VOIDED_MESSAGE);
  assert.equal(voided.intro, null);
});

test("a candidate with a running exam resumes it from the code screen or the list", () => {
  const code = run([
    { type: "DEVICE_OK", deviceName: "D" },
    { type: "SIGNED_IN", employeeName: "Omar", person: "candidate", attemptId: "a1" },
  ]);
  assert.equal(code.resumeAttempt, true);
  assert.equal(stationReducer(code, { type: "RESUMED", exam: intro.exam }).phase, "exam");
  const list = run([{ type: "CANDIDATE_UNLOCKED" }, { type: "NOTICE_ACCEPTED" }], code);
  const resumed = stationReducer(list, { type: "RESUMED", exam: intro.exam });
  assert.equal(resumed.phase, "exam");
  assert.equal(resumed.resumed, true);
});

test("candidate steps name where he is", () => {
  assert.deepEqual(
    (
      [
        "signIn",
        "candidateCode",
        "candidateNotice",
        "candidateList",
        "confirm",
        "exam",
        "review",
        "finished",
      ] as const
    ).map((phase) => candidateStationStep(phase)),
    [1, 2, 3, 3, 4, 5, 5, null],
  );
  assert.equal(stepsFor(candidateSignedIn()).labels.length, 5);
  // The spec 013 steps don't know candidate phases.
  assert.equal(stationStep("candidateList"), null);
});

test("sign-in person defaults to employee", () => {
  assert.equal(stationPersonOf(undefined), "employee");
  assert.equal(stationPersonOf(null), "employee");
  assert.equal(stationPersonOf("employee"), "employee");
  assert.equal(stationPersonOf("Candidate"), "employee");
  assert.equal(stationPersonOf("candidate"), "candidate");
});

test("the exam list: one card per exam, open ones first, taken ones can't be chosen", () => {
  const view = candidateListView(candidateList);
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
  assert.deepEqual(view.cards[1].facts, ["Python", "Level 2", "40 minutes", "30 questions"]);
  assert.deepEqual(view.cards[0].facts, ["25 minutes", "1 question"]);
  const allTaken = candidateListView({
    ...candidateList,
    exams: candidateList.exams.map((exam) => ({ ...exam, state: "taken" as const })),
  });
  assert.equal(allTaken.left, 0);
  assert.equal(candidateListView({ ...candidateList, exams: [] }).total, 0);
});

test("no score reaches a candidate screen, even when the server sends one", () => {
  const leaky = {
    ...candidateList.exams[0],
    score_total: "8.5",
    passed: true,
    sections: [{ name: "A", score: "4" }],
    feedback: "Good",
    result: { score: 9 },
  } as CandidateStationExam;
  const card = candidateExamCard(leaky);
  const list = candidateListView({ ...candidateList, exams: [leaky] });
  const notice = candidateNoticeView({
    ...candidateList.notice,
    score_total: "8.5",
  } as CandidateExamList["notice"]);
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
    assert.equal(done.action, "Back to my exams");
    assert.doesNotMatch(
      [done.title, done.lead ?? "", done.action].join(" "),
      /score|pass|result|mark|feedback|level/i,
    );
  }
  assert.equal(candidateFinishedView("submitted").lead, null);
});

test("code validity in plain words", () => {
  const end = "2026-12-12T18:00:00Z";
  const at = (iso: string) => Date.parse(iso);
  assert.deepEqual(codeValidity(end, at("2026-12-12T14:40:00Z"), "18:00"), {
    expired: false,
    text: "Your code works for 3 hours and 20 minutes more, until 18:00.",
  });
  assert.equal(
    codeValidity(end, at("2026-12-12T17:00:00Z")).text,
    "Your code works for 1 hour more.",
  );
  assert.equal(
    codeValidity(end, at("2026-12-12T17:59:00Z")).text,
    "Your code works for 1 minute more.",
  );
  assert.match(codeValidity(end, at("2026-12-12T17:59:30Z")).text, /less than a minute/);
  assert.equal(codeValidity(end, at("2026-12-12T18:00:00Z")).expired, true);
  assert.deepEqual(codeValidity(null, 0), { expired: false, text: "" });
});
