import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPTURE_PAUSE_MAX_MS,
  CAPTURE_PAUSE_POLL_MS,
  NOT_PAUSED,
  applyFetchFailure,
  applyServerState,
  createCapturePauseMonitor,
  heartbeatAsksForPausePoll,
  isCapturePaused,
  nextPollDelayMs,
} from "../electron/services/capturePause.ts";

const SERVER = "2030-03-12T12:00:00.000Z";
const plus = (seconds: number) => new Date(Date.parse(SERVER) + seconds * 1000).toISOString();
const WALL = Date.parse(SERVER);

test("a server pause lasts exactly until paused_until on the local monotonic clock", () => {
  const state = applyServerState(
    { paused: true, paused_until: plus(120), server_time: SERVER },
    5_000,
    WALL,
  );
  assert.equal(state.pausedUntilMs, 5_000 + 120_000);
  assert.equal(isCapturePaused(state, 5_000), true);
  assert.equal(isCapturePaused(state, 124_999), true);
  // Fail open the moment the server's paused_until passes.
  assert.equal(isCapturePaused(state, 125_000), false);
});

test("a skewed local wall clock does not move the pause when server_time is sent", () => {
  const behind = applyServerState(
    { paused: true, paused_until: plus(90), server_time: SERVER },
    0,
    WALL - 3_600_000,
  );
  const ahead = applyServerState(
    { paused: true, paused_until: plus(90), server_time: SERVER },
    0,
    WALL + 3_600_000,
  );
  assert.equal(behind.pausedUntilMs, 90_000);
  assert.equal(ahead.pausedUntilMs, 90_000);
});

test("without server_time the wall clock is used, and a pause never outlasts the TTL", () => {
  const far = applyServerState({ paused: true, paused_until: plus(3_600) }, 0, WALL);
  assert.equal(far.pausedUntilMs, CAPTURE_PAUSE_MAX_MS);
  const lateClock = applyServerState({ paused: true, paused_until: plus(30) }, 0, WALL + 60_000);
  assert.deepEqual(lateClock, NOT_PAUSED);
});

test("not paused, expired or malformed answers all mean normal capture", () => {
  const cases = [
    null,
    {},
    { paused: false, paused_until: plus(60), server_time: SERVER },
    { paused: "true", paused_until: plus(60), server_time: SERVER },
    { paused: true, paused_until: null, server_time: SERVER },
    { paused: true, paused_until: "not a date", server_time: SERVER },
    { paused: true, paused_until: SERVER, server_time: SERVER },
    { paused: true, paused_until: plus(-5), server_time: SERVER },
  ];
  for (const raw of cases) {
    assert.deepEqual(applyServerState(raw, 0, WALL), NOT_PAUSED, JSON.stringify(raw));
  }
});

test("a failed poll keeps the last pause only until its own end and never starts one", () => {
  const paused = { pausedUntilMs: 60_000 };
  assert.deepEqual(applyFetchFailure(paused, 10_000), paused);
  assert.deepEqual(applyFetchFailure(paused, 60_000), NOT_PAUSED);
  assert.deepEqual(applyFetchFailure(NOT_PAUSED, 10_000), NOT_PAUSED);
});

test("polls at most every 30 seconds and re-checks when a pause ends", () => {
  assert.equal(nextPollDelayMs(NOT_PAUSED, 0), CAPTURE_PAUSE_POLL_MS);
  assert.ok(CAPTURE_PAUSE_POLL_MS <= 30_000);
  assert.equal(nextPollDelayMs({ pausedUntilMs: 100_000 }, 0), 30_000);
  assert.equal(nextPollDelayMs({ pausedUntilMs: 100_000 }, 90_000), 10_000);
  assert.equal(nextPollDelayMs({ pausedUntilMs: 100_000 }, 99_900), 1_000);
  assert.equal(nextPollDelayMs({ pausedUntilMs: 100_000 }, 100_000), 30_000);
});

function fakeMonitor(responses: Array<() => Promise<unknown>>) {
  let clock = 0;
  const delays: number[] = [];
  let pending: (() => void) | null = null;
  const monitor = createCapturePauseMonitor({
    fetchState: () => {
      const next = responses.shift();
      if (!next) return Promise.reject(new Error("no more responses"));
      return next() as Promise<never>;
    },
    now: () => clock,
    wallClock: () => WALL + clock,
    setTimer: (callback, delayMs) => {
      delays.push(delayMs);
      pending = callback;
      return 0 as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => {
      pending = null;
    },
  });
  return {
    monitor,
    delays,
    advance(ms: number) {
      clock += ms;
    },
    async fire() {
      const callback = pending;
      pending = null;
      callback?.();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test("the monitor pauses, survives a network failure until paused_until, then resumes", async () => {
  const fake = fakeMonitor([
    async () => ({ paused: true, paused_until: plus(45), server_time: SERVER }),
    async () => {
      throw new Error("offline");
    },
    async () => {
      throw new Error("offline");
    },
  ]);
  fake.monitor.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fake.monitor.isPaused(), true);
  assert.equal(fake.delays.at(-1), 30_000);
  fake.advance(30_000);
  await fake.fire(); // offline: the known pause continues
  assert.equal(fake.monitor.isPaused(), true);
  assert.equal(fake.delays.at(-1), 15_000);
  fake.advance(15_000);
  assert.equal(fake.monitor.isPaused(), false); // fail open at paused_until
  await fake.fire(); // still offline: no new pause
  assert.equal(fake.monitor.isPaused(), false);
  fake.monitor.stop();
});

test("reset forgets a pause at once and ignores an answer already in flight", async () => {
  let release: (value: unknown) => void = () => {};
  const fake = fakeMonitor([
    () => new Promise((resolve) => (release = resolve)),
  ]);
  fake.monitor.start();
  fake.monitor.reset();
  release({ paused: true, paused_until: plus(60), server_time: SERVER });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fake.monitor.isPaused(), false);
  fake.monitor.stop();
});

test("a server answer that ends the pause resumes capture immediately", async () => {
  const fake = fakeMonitor([
    async () => ({ paused: true, paused_until: plus(120), server_time: SERVER }),
    async () => ({ paused: false, paused_until: null, server_time: plus(10) }),
  ]);
  fake.monitor.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fake.monitor.isPaused(), true);
  fake.advance(10_000);
  await fake.monitor.poll();
  assert.equal(fake.monitor.isPaused(), false);
  fake.monitor.stop();
});

test("only an explicit capture_pause_check: true in a heartbeat asks for an immediate poll", () => {
  assert.equal(heartbeatAsksForPausePoll({ capture_pause_check: true }), true);
  for (const raw of [
    null,
    undefined,
    {},
    { capture_pause_check: false },
    { capture_pause_check: "true" },
    { capture_pause_check: 1 },
    "capture_pause_check",
  ]) {
    assert.equal(heartbeatAsksForPausePoll(raw), false);
  }
});

test("an immediate poll picks up a new pause without waiting for the 30 s timer", async () => {
  let now = 0;
  const timers: Array<{ callback: () => void; delay: number }> = [];
  let answer: Record<string, unknown> | null = { paused: false, paused_until: null, server_time: SERVER };
  const monitor = createCapturePauseMonitor({
    fetchState: async () => answer,
    now: () => now,
    wallClock: () => WALL,
    setTimer: (callback, delay) => {
      timers.push({ callback, delay });
      return timers.length as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => undefined,
  });
  monitor.start();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(monitor.isPaused(), false);
  // The page opens; the next heartbeat says "poll now".
  now = 5_000;
  answer = { paused: true, paused_until: plus(120), server_time: SERVER };
  await monitor.poll();
  assert.equal(monitor.isPaused(), true);
  monitor.stop();
});
