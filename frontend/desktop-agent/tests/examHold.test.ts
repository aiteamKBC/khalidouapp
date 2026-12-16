import assert from "node:assert/strict";
import test from "node:test";
import {
  EXAM_HOLD_POLL_MS,
  EXAM_WINDOW_GRACE_MS,
  NOT_HELD,
  NO_CONFIRMATION,
  applyExamHoldFetchFailure,
  applyExamHoldServerState,
  attentionDecision,
  createExamHoldMonitor,
  createFocusEventTracker,
  heartbeatAsksForExamHoldPoll,
  examWindowHoldEndMs,
  isExamHeld,
  isExamWindowHoldActive,
  nextExamHoldPollMs,
  releaseDecision,
} from "../electron/services/examHold.ts";

const SERVER = "2030-03-12T12:00:00.000Z";
const WALL = Date.parse(SERVER);
const plus = (seconds: number) => new Date(WALL + seconds * 1000).toISOString();

test("an active server hold lasts exactly until hold_until on the monotonic clock", () => {
  const state = applyExamHoldServerState({ active: true, hold_until: plus(3_900), server_time: SERVER }, 1_000, WALL);
  assert.equal(state.holdUntilMs, 1_000 + 3_900_000);
  assert.equal(isExamHeld(state, 1_000, false), true);
  assert.equal(isExamHeld(state, 3_900_999, false), true);
  // Never longer than hold_until.
  assert.equal(isExamHeld(state, 3_901_000, false), false);
});

test("the hold bound comes from server_time, not a skewed local clock", () => {
  const behind = applyExamHoldServerState({ active: true, hold_until: plus(600), server_time: SERVER }, 0, WALL - 7_200_000);
  const ahead = applyExamHoldServerState({ active: true, hold_until: plus(600), server_time: SERVER }, 0, WALL + 7_200_000);
  assert.equal(behind.holdUntilMs, 600_000);
  assert.equal(ahead.holdUntilMs, 600_000);
});

test("inactive, expired or malformed answers mean no hold", () => {
  for (const raw of [
    null,
    {},
    { active: false, hold_until: plus(60), server_time: SERVER },
    { active: "true", hold_until: plus(60), server_time: SERVER },
    { active: true, hold_until: null, server_time: SERVER },
    { active: true, hold_until: "soon", server_time: SERVER },
    { active: true, hold_until: SERVER, server_time: SERVER },
    { active: true, hold_until: plus(-30), server_time: SERVER },
  ]) {
    assert.deepEqual(applyExamHoldServerState(raw, 0, WALL), NOT_HELD, JSON.stringify(raw));
  }
});

test("a failed poll means no hold: the alerts behave as today", () => {
  assert.deepEqual(applyExamHoldFetchFailure(), NOT_HELD);
});

test("an open exam window alone holds nothing; it needs a confirmed exam", () => {
  assert.equal(isExamHeld(NOT_HELD, 0, true), false);
  assert.equal(isExamHeld(NOT_HELD, 0, true, NO_CONFIRMATION), false);
  assert.equal(isExamHeld(NOT_HELD, 0, false), false);
});

test("an open exam window holds at most 10 minutes after the last active answer, never past hold_until", () => {
  // Confirmed at t=1 s, hold_until far away: the window holds for 10 minutes after the confirmation.
  const long = { activeAtMs: 1_000, holdUntilMs: 1_000 + 3_600_000 };
  assert.equal(examWindowHoldEndMs(long), 1_000 + EXAM_WINDOW_GRACE_MS);
  assert.equal(isExamWindowHoldActive(long, 1_000 + EXAM_WINDOW_GRACE_MS - 1, true), true);
  assert.equal(isExamWindowHoldActive(long, 1_000 + EXAM_WINDOW_GRACE_MS, true), false);
  assert.equal(isExamHeld(NOT_HELD, 1_000 + EXAM_WINDOW_GRACE_MS - 1, true, long), true, "a failed poll keeps the window's bounded hold");
  assert.equal(isExamHeld(NOT_HELD, 1_000 + EXAM_WINDOW_GRACE_MS, true, long), false, "never unbounded");
  // hold_until sooner than the grace: the window stops at hold_until.
  const short = { activeAtMs: 0, holdUntilMs: 120_000 };
  assert.equal(examWindowHoldEndMs(short), 120_000);
  assert.equal(isExamWindowHoldActive(short, 119_999, true), true);
  assert.equal(isExamWindowHoldActive(short, 120_000, true), false);
  // A closed window adds nothing.
  assert.equal(isExamWindowHoldActive(long, 2_000, false), false);
  assert.equal(examWindowHoldEndMs(NO_CONFIRMATION), null);
});

test("polls every 30 s while held, at the hold end, and stops when nothing is held", () => {
  assert.equal(nextExamHoldPollMs({ holdUntilMs: 100_000 }, 0, false), EXAM_HOLD_POLL_MS);
  assert.equal(nextExamHoldPollMs({ holdUntilMs: 100_000 }, 90_000, false), 10_000);
  assert.equal(nextExamHoldPollMs(NOT_HELD, 0, true), EXAM_HOLD_POLL_MS);
  assert.equal(nextExamHoldPollMs(NOT_HELD, 0, false), null);
  // Window open after a failed poll: re-check right when its grace ends.
  const confirmation = { activeAtMs: 0, holdUntilMs: 3_600_000 };
  assert.equal(nextExamHoldPollMs(NOT_HELD, EXAM_WINDOW_GRACE_MS - 5_000, true, confirmation), 5_000);
  assert.equal(nextExamHoldPollMs(NOT_HELD, EXAM_WINDOW_GRACE_MS + 1, true, confirmation), EXAM_HOLD_POLL_MS);
});

test("only exam_hold_check === true on the heartbeat asks for a poll", () => {
  assert.equal(heartbeatAsksForExamHoldPoll({ exam_hold_check: true }), true);
  for (const raw of [null, undefined, {}, { exam_hold_check: "true" }, { exam_hold_check: 1 }, "x"]) {
    assert.equal(heartbeatAsksForExamHoldPoll(raw), false);
  }
});

test("prompts are held while held, shown as today when released, nothing when none pending", () => {
  assert.equal(attentionDecision(true), "hold");
  assert.equal(attentionDecision(false), "show");
  assert.equal(releaseDecision({ held: true, promptPending: true }), "keep");
  assert.equal(releaseDecision({ held: false, promptPending: true }), "show");
  assert.equal(releaseDecision({ held: false, promptPending: false }), "none");
});

function fakeTimers() {
  let now = 0;
  const timers: { at: number; callback: () => void; id: number }[] = [];
  let next = 1;
  return {
    now: () => now,
    setTimer: (callback: () => void, delay: number) => {
      const timer = { at: now + delay, callback, id: next++ };
      timers.push(timer);
      return timer as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (timer: ReturnType<typeof setTimeout>) => {
      const index = timers.indexOf(timer as unknown as (typeof timers)[number]);
      if (index >= 0) timers.splice(index, 1);
    },
    advance(ms: number) {
      now += ms;
    },
    pending: () => timers.length,
    async runDue() {
      const due = timers.filter((timer) => timer.at <= now);
      for (const timer of due) {
        timers.splice(timers.indexOf(timer), 1);
        timer.callback();
      }
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test("monitor: held from the server answer, released when the hold ends and the poll fails", async () => {
  const clock = fakeTimers();
  const changes: boolean[] = [];
  let answer: () => Promise<unknown> = async () => ({ active: true, hold_until: plus(60), server_time: SERVER });
  const monitor = createExamHoldMonitor({
    fetchState: () => answer() as Promise<never>,
    examWindowOpen: () => false,
    onChange: (held) => changes.push(held),
    now: clock.now,
    wallClock: () => WALL,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  await monitor.poll();
  assert.equal(monitor.isHeld(), true);
  assert.deepEqual(changes, [true]);
  assert.equal(monitor.examMayBeActive(), true);
  answer = async () => {
    throw new Error("offline");
  };
  clock.advance(30_000);
  await clock.runDue();
  assert.equal(monitor.isHeld(), false, "a failed poll releases the hold");
  assert.deepEqual(changes, [true, false]);
  // The exam may still be running: prompts shown now are reported as focus events.
  assert.equal(monitor.examMayBeActive(), true);
  clock.advance(31_000);
  assert.equal(monitor.examMayBeActive(), false);
  assert.equal(clock.pending(), 0, "no polling once nothing is held");
});

test("monitor: an open exam window with no exam in progress holds nothing but keeps polling", async () => {
  const clock = fakeTimers();
  let open = true;
  const changes: boolean[] = [];
  const monitor = createExamHoldMonitor({
    fetchState: async () => ({ active: false, hold_until: null, server_time: SERVER }),
    examWindowOpen: () => open,
    onChange: (held) => changes.push(held),
    now: clock.now,
    wallClock: () => WALL,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  monitor.examWindowChanged();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(monitor.isHeld(), false);
  assert.equal(clock.pending(), 1, "polls every 30 s while the window is open");
  open = false;
  monitor.examWindowChanged();
  assert.equal(monitor.isHeld(), false);
  assert.deepEqual(changes, []);
  monitor.reset();
  assert.equal(monitor.examMayBeActive(), false);
});

test("monitor: an open exam window holds after an active answer, for at most 10 minutes of failed polls", async () => {
  const clock = fakeTimers();
  const open = true;
  const changes: boolean[] = [];
  // hold_until two hours away: only the 10-minute grace bounds the window's hold.
  let answer: () => Promise<unknown> = async () => ({ active: true, hold_until: plus(7_200), server_time: SERVER });
  const monitor = createExamHoldMonitor({
    fetchState: () => answer() as Promise<never>,
    examWindowOpen: () => open,
    onChange: (held) => changes.push(held),
    now: clock.now,
    wallClock: () => WALL,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  await monitor.poll();
  assert.equal(monitor.isHeld(), true);
  answer = async () => {
    throw new Error("offline");
  };
  // 30 s later the poll fails: the server hold is gone, the open window still holds.
  clock.advance(30_000);
  await clock.runDue();
  assert.equal(monitor.serverHoldActive(), false);
  assert.equal(monitor.isHeld(), true);
  // Keep failing until the grace ends (ticks of at most 30 s, the last one right at the end).
  for (let i = 0; i < 40 && clock.now() < EXAM_WINDOW_GRACE_MS; i += 1) {
    clock.advance(30_000);
    await clock.runDue();
  }
  assert.equal(clock.now(), EXAM_WINDOW_GRACE_MS, "re-checked exactly at the end of the grace");
  assert.equal(monitor.isHeld(), false, "never held more than 10 minutes after the last active answer");
  assert.deepEqual(changes, [true, false]);
});

test("monitor: an inactive answer ends the window's hold at once", async () => {
  const clock = fakeTimers();
  let answer: unknown = { active: true, hold_until: plus(3_600), server_time: SERVER };
  const monitor = createExamHoldMonitor({
    fetchState: async () => answer as never,
    examWindowOpen: () => true,
    onChange: () => undefined,
    now: clock.now,
    wallClock: () => WALL,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  await monitor.poll();
  assert.equal(monitor.isHeld(), true);
  answer = { active: false, hold_until: null, server_time: SERVER };
  clock.advance(30_000);
  await clock.runDue();
  assert.equal(monitor.isHeld(), false, "the exam ended: the open window holds nothing");
});

test("focus events are sent when shown and when hidden, and a failed send is retried", async () => {
  const sent: { id: string; hidden: string | null }[] = [];
  let fail = true;
  let tick = 0;
  const tracker = createFocusEventTracker({
    post: async (event) => {
      if (fail) throw new Error("offline");
      sent.push({ id: event.client_event_id, hidden: event.hidden_at });
    },
    newId: () => "evt-1",
    nowIso: () => new Date(WALL + 1000 * tick++).toISOString(),
  });
  const id = tracker.shown("idle_alert");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tracker.pendingCount(), 1);
  tracker.hidden(id);
  await new Promise((resolve) => setImmediate(resolve));
  fail = false;
  await tracker.flush();
  assert.equal(tracker.pendingCount(), 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, "evt-1");
  assert.ok(sent[0].hidden, "the retried event carries hidden_at");
  assert.equal(tracker.openCount(), 0);
});

test("clear() drops open and queued focus events so none is sent with the next identity", async () => {
  const sent: string[] = [];
  let fail = true;
  let id = 0;
  const tracker = createFocusEventTracker({
    post: async (event) => {
      if (fail) throw new Error("offline");
      sent.push(event.client_event_id);
    },
    newId: () => `evt-${++id}`,
    nowIso: () => new Date(WALL).toISOString(),
  });
  const shown = tracker.shown("idle_alert");
  tracker.shown("update");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tracker.pendingCount(), 2);
  assert.equal(tracker.openCount(), 2);
  tracker.clear();
  assert.equal(tracker.pendingCount(), 0);
  assert.equal(tracker.openCount(), 0);
  // A late hidden() for an event of the previous identity sends nothing.
  tracker.hidden(shown);
  fail = false;
  await tracker.flush();
  assert.deepEqual(sent, []);
  // The tracker still works for the next identity.
  tracker.shown("other");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ["evt-3"]);
});
