// Spec 021, section 2: exits of the exam page (pure model and wording).
import assert from "node:assert/strict";
import test from "node:test";
import { ar } from "./i18n/ar.ts";
import { en } from "./i18n/en.ts";
import {
  EXIT_ID_MAX,
  EXIT_THRESHOLD_MS,
  awayParts,
  enqueueExit,
  exitDialogText,
  exitFailure,
  exitId,
  exitMessage,
  exitNeedsDialog,
  exitRetryMs,
  initialExitTracker,
  markLeaving,
  observeExit,
  restoreExitQueue,
  restoreExitTracker,
  settleExit,
  stayedOnPage,
  type ExitResult,
} from "./model/stationExits.ts";
import { initialStation, stationReducer } from "./model/stationMachine.ts";

const T0 = Date.UTC(2026, 11, 16, 9, 0, 0);

test("an exit starts when the page is hidden and ends when it is visible and focused", () => {
  let step = observeExit(initialExitTracker(), { hidden: true }, T0, "abc");
  assert.equal(step.finished, null);
  assert.ok(step.state.open);
  assert.equal(step.state.seq, 1);
  // Visible again but the window has no focus yet: still away.
  step = observeExit(step.state, { hidden: false, focused: false }, T0 + 4_000, "def");
  assert.equal(step.finished, null);
  assert.ok(step.state.open);
  step = observeExit(step.state, { focused: true }, T0 + 5_000, "ghi");
  assert.deepEqual(step.finished, {
    client_exit_id: exitId(T0, 1, "abc"),
    left_at: new Date(T0).toISOString(),
    returned_at: new Date(T0 + 5_000).toISOString(),
  });
  assert.equal(step.state.open, null);
});

test("a blur and a hidden of the same exit are one exit", () => {
  let state = initialExitTracker();
  const reports = [];
  for (const [signal, at] of [
    [{ focused: false }, 0],
    [{ hidden: true }, 100],
    [{ hidden: false, focused: false }, 3_000],
    [{ focused: true }, 3_500],
  ] as const) {
    const step = observeExit(state, signal, T0 + at, "n");
    state = step.state;
    if (step.finished) reports.push(step.finished);
  }
  assert.equal(reports.length, 1);
  assert.equal(state.seq, 1);
  assert.equal(reports[0].returned_at, new Date(T0 + 3_500).toISOString());
});

test("a blur alone is an exit; focus without leaving is nothing", () => {
  let step = observeExit(initialExitTracker(), { focused: true }, T0, "n");
  assert.equal(step.finished, null);
  assert.equal(step.state.open, null);
  step = observeExit(step.state, { focused: false }, T0 + 1, "n");
  step = observeExit(step.state, { focused: true }, T0 + 1_001, "n");
  assert.ok(step.finished);
  // A second exit gets the next number and a new id.
  const second = observeExit(step.state, { hidden: true }, T0 + 2_000, "n");
  assert.equal(second.state.seq, 2);
  assert.notEqual(second.state.open?.id, step.finished?.client_exit_id);
});

test("exit ids are stable, short and differ by time, number and random part", () => {
  const id = exitId(T0, 3, "Q7-z!x");
  assert.equal(id, exitId(T0, 3, "Q7-z!x"));
  assert.ok(id.length <= EXIT_ID_MAX);
  assert.match(id, /^[a-zA-Z0-9-]+$/);
  assert.notEqual(id, exitId(T0 + 1, 3, "Q7-z!x"));
  assert.notEqual(id, exitId(T0, 4, "Q7-z!x"));
  assert.notEqual(id, exitId(T0, 3, "other"));
  assert.ok(exitId(T0, 1, "a".repeat(200)).length <= EXIT_ID_MAX);
});

test("a reload during an exit ends it now with the same id, and the count carries on", () => {
  const away = observeExit(initialExitTracker(), { hidden: true }, T0, "r1").state;
  const saved = JSON.parse(JSON.stringify({ seq: away.seq, open: away.open }));
  const restored = restoreExitTracker(saved, T0 + 9_000);
  assert.equal(restored.state.seq, 1);
  assert.equal(restored.state.open, null);
  assert.equal(restored.finished?.client_exit_id, away.open?.id);
  assert.equal(restored.finished?.returned_at, new Date(T0 + 9_000).toISOString());
  assert.deepEqual(restoreExitTracker(null, T0), { state: initialExitTracker(), finished: null });
  assert.deepEqual(restoreExitTracker({ seq: "x", open: { id: 5 } }, T0), {
    state: initialExitTracker(),
    finished: null,
  });
});

// ---- reloads are not exits (the page hides itself while it unloads) --------------------

/** What the old page leaves in sessionStorage, as the hook writes it. */
const stored = (state: ReturnType<typeof initialExitTracker>) =>
  JSON.parse(JSON.stringify({ seq: state.seq, open: state.open, leaving: state.leaving }));

test("an ordinary F5 (spec order: pagehide, then hidden) is never an exit", () => {
  let state = markLeaving(initialExitTracker(), T0); // beforeunload
  state = markLeaving(state, T0 + 40); // pagehide, not persisted
  state = observeExit(state, { hidden: true }, T0 + 45, "f5").state;
  assert.equal(state.open?.unload, true);
  // The new page began loading before the old one hid (a reload's usual order)...
  assert.equal(restoreExitTracker(stored(state), T0 + 900, T0 - 20).finished, null);
  // ...or shortly after it: under the threshold, still dropped.
  const quick = restoreExitTracker(stored(state), T0 + 3_500, T0 + 40 + EXIT_THRESHOLD_MS - 1);
  assert.equal(quick.finished, null);
  assert.equal(quick.state.seq, 1, "the exit number still moves on");
});

test("a browser that hides the page just before pagehide: the exit joins the unload", () => {
  let state = observeExit(initialExitTracker(), { hidden: true }, T0, "h1").state;
  assert.equal(state.open?.unload, undefined);
  state = markLeaving(state, T0 + 300);
  assert.equal(state.open?.unload, true);
  assert.equal(restoreExitTracker(stored(state), T0 + 2_000, T0 + 1_200).finished, null);
});

test("a long gap after the page went away ends the exit at the new page's load start", () => {
  let state = markLeaving(initialExitTracker(), T0);
  state = observeExit(state, { hidden: true }, T0 + 10, "c1").state;
  // The tab was closed and the exam opened again two minutes later.
  const restored = restoreExitTracker(stored(state), T0 + 125_000, T0 + 120_000);
  assert.equal(restored.finished?.client_exit_id, state.open?.id);
  assert.equal(restored.finished?.left_at, new Date(T0 + 10).toISOString());
  assert.equal(restored.finished?.returned_at, new Date(T0 + 120_000).toISOString());
  assert.equal(restored.finished?.away_ms, 119_990);
});

test("a real exit open before the reload ends at load start, not when the page is ready", () => {
  const away = observeExit(initialExitTracker(), { focused: false }, T0, "r2", 500).state;
  const left = markLeaving(away, T0 + 60_000); // reloaded long after leaving
  assert.equal(left.open?.unload, undefined);
  const restored = restoreExitTracker(stored(left), T0 + 64_000, T0 + 61_000);
  assert.equal(restored.finished?.returned_at, new Date(T0 + 61_000).toISOString());
  assert.equal(restored.finished?.away_ms, 61_000);
  // An exit opened after the new page began loading lasts 0 s.
  const late = markLeaving(initialExitTracker(), T0);
  const hidden = observeExit({ ...late, leaving: null }, { hidden: true }, T0 + 50, "z").state;
  assert.equal(restoreExitTracker(stored(hidden), T0 + 900, T0 - 10).finished?.away_ms, 0);
});

test("staying on the page clears the mark; a later exit is an ordinary one", () => {
  let state = markLeaving(initialExitTracker(), T0); // beforeunload, then "Stay"
  state = stayedOnPage(state);
  assert.equal(state.leaving, null);
  state = observeExit(state, { hidden: true }, T0 + 5_000, "s").state;
  assert.equal(state.open?.unload, undefined);
  // An unload exit closed on the same page (cancelled reload) is still reported.
  let cancelled = markLeaving(initialExitTracker(), T0);
  cancelled = observeExit(cancelled, { focused: false }, T0 + 10, "b", 100).state;
  const back = observeExit(cancelled, { focused: true }, T0 + 4_010, "b", 4_100);
  assert.equal(back.finished?.away_ms, 4_000);
  assert.equal(back.state.leaving, null);
});

test("away_ms comes from the monotonic clock, whatever the wall clock does", () => {
  let step = observeExit(initialExitTracker(), { hidden: true }, T0, "m", 1_000);
  // The computer's clock jumps back 25 minutes while the person is away.
  step = observeExit(step.state, { hidden: false, focused: true }, T0 - 1_500_000, "m", 21_000);
  assert.equal(step.finished?.away_ms, 20_000);
  assert.equal(step.finished?.returned_at, new Date(T0).toISOString(), "never before left_at");
  // Queued exits with away_ms survive storage; a broken value is left out.
  const queued = restoreExitQueue(JSON.parse(JSON.stringify([step.finished])));
  assert.equal(queued[0].away_ms, 20_000);
  assert.deepEqual(restoreExitQueue([{ ...step.finished, away_ms: -1 }]), []);
});

test("the queue keeps one entry per id, drops settled ones and survives storage", () => {
  const a = {
    client_exit_id: "a",
    left_at: "2026-12-16T09:00:00.000Z",
    returned_at: "2026-12-16T09:00:05.000Z",
  };
  const b = { ...a, client_exit_id: "b" };
  let queue = enqueueExit([], a);
  queue = enqueueExit(queue, b);
  queue = enqueueExit(queue, { ...a, returned_at: "2026-12-16T09:09:00.000Z" });
  assert.deepEqual(queue, [a, b]);
  assert.deepEqual(settleExit(queue, "a"), [b]);
  assert.deepEqual(restoreExitQueue(JSON.parse(JSON.stringify(queue))), [a, b]);
  assert.deepEqual(restoreExitQueue([a, a, { client_exit_id: "c" }, null, "x"]), [a]);
  assert.deepEqual(restoreExitQueue("nope"), []);
});

test("failures: retry network and server trouble, stop on submit or ended session", () => {
  assert.equal(exitFailure("NETWORK_ERROR", 0), "retry");
  assert.equal(exitFailure("API_ERROR", 503), "retry");
  assert.equal(exitFailure("RATE_LIMITED", 429), "retry");
  assert.equal(exitFailure("EXAM_ATTEMPT_SUBMITTED", 409), "submitted");
  assert.equal(exitFailure("EXAM_SESSION_ENDED", 401), "ended");
  assert.equal(exitFailure("VALIDATION_ERROR", 422), "drop");
  assert.equal(exitRetryMs(1), 2_000);
  assert.equal(exitRetryMs(2), 4_000);
  assert.equal(exitRetryMs(20), 60_000);
});

const result = (over: Partial<ExitResult> = {}): ExitResult => ({
  counted: true,
  seconds_away: 65,
  used: 1,
  limit: 3,
  final_warning: false,
  forced: false,
  ...over,
});

test("the dialog shows for counted exits with a limit only", () => {
  assert.equal(exitNeedsDialog(result()), true);
  assert.equal(exitNeedsDialog(result({ counted: false })), false);
  assert.equal(exitNeedsDialog(result({ limit: null })), false);
  assert.equal(exitNeedsDialog(result({ forced: true })), false);
});

test("dialog wording in English, with the final warning", () => {
  assert.equal(
    exitMessage(en, result()),
    "You left the exam page. Exits used: 1 of 3. After 3 your exam will be submitted automatically. You were away for 1 minute 5 seconds.",
  );
  const last = exitDialogText(en, result({ used: 2, final_warning: true, seconds_away: 4 }));
  assert.equal(last.title, "You left the exam page.");
  assert.equal(
    last.body,
    "Exits used: 2 of 3. After 3 your exam will be submitted automatically. You were away for 4 seconds.",
  );
  assert.equal(last.finalWarning, "This is your final warning.");
  assert.equal(exitDialogText(en, result()).finalWarning, null);
  assert.equal(en.exits.duration(2, 0), "2 minutes");
  assert.equal(en.exits.duration(0, 1), "1 second");
  assert.equal(
    en.exits.forced(3),
    "Your exam was submitted because you left the exam page 3 times.",
  );
  assert.equal(
    en.exits.rule(3),
    "If you leave this page 3 times, your exam is submitted automatically.",
  );
  // Same words as the server's rule line (domain/assessments/exam_exits.py).
  assert.equal(
    en.exits.rule(1),
    "If you leave this page 1 time, your exam is submitted automatically.",
  );
  assert.equal(
    en.exits.forced(1),
    "Your exam was submitted because you left the exam page 1 time.",
  );
  assert.equal(ar.exits.rule(1), "إذا غادرت هذه الصفحة مرة واحدة، يُسلَّم اختبارك تلقائياً.");
  assert.equal(ar.exits.rule(11), "إذا غادرت هذه الصفحة 11 مرة، يُسلَّم اختبارك تلقائياً.");
  assert.equal(en.exits.understand, "I understand");
  assert.equal(en.exits.continue, "Continue");
});

test("dialog wording in Arabic", () => {
  const text = exitMessage(ar, result({ used: 2, final_warning: true, seconds_away: 2 }));
  assert.equal(
    text,
    "غادرت صفحة الاختبار. مرات المغادرة: 2 من 3. عند بلوغ 3 يُسلَّم اختبارك تلقائياً. كنت خارج الصفحة مدة ثانيتين. هذا تحذيرك الأخير.",
  );
  assert.equal(ar.exits.duration(1, 5), "دقيقة واحدة و5 ثوانٍ");
  assert.equal(ar.exits.duration(3, 40), "3 دقائق و40 ثانية");
  assert.equal(ar.exits.forced(3), "سُلِّم اختبارك لأنك غادرت صفحة الاختبار 3 مرات.");
  assert.equal(ar.exits.rule(2), "إذا غادرت هذه الصفحة مرتين، يُسلَّم اختبارك تلقائياً.");
  assert.deepEqual(Object.keys(ar.exits).sort(), Object.keys(en.exits).sort());
});

test("away time splits into minutes and seconds", () => {
  assert.deepEqual(awayParts(0), { minutes: 0, seconds: 0 });
  assert.deepEqual(awayParts(125.4), { minutes: 2, seconds: 5 });
  assert.deepEqual(awayParts(-3), { minutes: 0, seconds: 0 });
  assert.deepEqual(awayParts(Number.NaN), { minutes: 0, seconds: 0 });
});

test("a forced submit ends the exam on the thank-you screen with the limit kept", () => {
  let state = stationReducer(initialStation(), {
    type: "SIGNED_IN",
    name: "Sara",
    person: "candidate",
  });
  state = { ...state, phase: "exam" };
  state = stationReducer(state, { type: "FORCED", exits: 3 });
  assert.equal(state.phase, "finished");
  assert.equal(state.finish, "forced");
  assert.equal(state.forcedExits, 3);
  // Back to the list: the forced note is gone and the exam can't be reopened from here.
  state = stationReducer(state, { type: "BACK_TO_LIST" });
  assert.equal(state.phase, "list");
  assert.equal(state.forcedExits, null);
  // Not during an exam: nothing happens.
  assert.equal(stationReducer(state, { type: "FORCED", exits: 3 }), state);
});

test("the reload check uses the server's exit threshold", async () => {
  const { thresholdMsOf } = await import("./model/stationExits.ts");
  assert.equal(thresholdMsOf({ limit: 3, exempt: false, threshold_seconds: 5 }), 5_000);
  assert.equal(thresholdMsOf({ limit: null, exempt: false, threshold_seconds: 2.5 }), 2_500);
  // An older server without the field, or a nonsense value: the 3 s default.
  assert.equal(thresholdMsOf({ limit: 3, exempt: false }), EXIT_THRESHOLD_MS);
  assert.equal(thresholdMsOf({ limit: 3, exempt: false, threshold_seconds: 0 }), EXIT_THRESHOLD_MS);
  assert.equal(thresholdMsOf(null), EXIT_THRESHOLD_MS);
});
