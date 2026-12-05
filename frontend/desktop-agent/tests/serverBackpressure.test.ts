import assert from "node:assert/strict";
import test, { after } from "node:test";
import vm from "node:vm";
import { createServerBackpressure, serverBusyRetryDelayMs } from "../electron/services/serverBackpressure.ts";
import { context, databaseContext, functions, moduleSource, cleanupTemporaryDirectories } from "./support/mainHarness.ts";

after(cleanupTemporaryDirectories);
const busy = (value?: unknown) => ({ response: { status: 429, headers: { "retry-after": value } } });

test("busy retries honor seconds and HTTP dates without the five-minute failure penalty", () => {
  const now = Date.parse("2026-12-05T13:00:00Z");
  assert.equal(serverBusyRetryDelayMs(busy("2"), now, () => 0), 2_500);
  assert.equal(serverBusyRetryDelayMs(busy("2"), now, () => 1), 3_500);
  assert.equal(serverBusyRetryDelayMs(busy("Sat, 05 Dec 2026 13:00:05 GMT"), now, () => 0), 5_500);
  assert.equal(serverBusyRetryDelayMs(busy("120"), now, () => 0), 120_500);
  for (const value of [undefined, "", "invalid", "-1", Infinity]) {
    assert.equal(serverBusyRetryDelayMs(busy(value), now, () => 0), 2_500);
  }
  for (const error of [new Error("offline"), null, { response: { status: 401 } }, { response: { status: 500 } }]) {
    assert.equal(serverBusyRetryDelayMs(error, now, () => 0), null);
  }
});

function clockRig() {
  let now = 0, wallNow = Date.parse("2026-12-05T13:00:00Z"), scope: string | null = "owner-A";
  let ready = 0, id = 0;
  const timers = new Map<number, { callback: () => void; at: number }>();
  const backpressure = createServerBackpressure({
    now: () => now, wallNow: () => wallNow, scope: () => scope, random: () => 0,
    ready: () => ready++,
    setTimer: ((callback: () => void, ms: number) => { timers.set(++id, { callback, at: now + ms }); return id; }) as never,
    clearTimer: ((timer: number) => { timers.delete(timer); }) as never,
  });
  return { backpressure, timers, ready: () => ready,
    scope: (value: string | null) => { scope = value; },
    wallJump: (ms: number) => { wallNow += ms; },
    advance: (ms: number) => {
      now += ms;
      for (const [key, timer] of [...timers]) if (timer.at <= now) { timers.delete(key); timer.callback(); }
    },
  };
}

test("one scoped wakeup resumes the queue at Retry-After, independent of wall-clock jumps", () => {
  const rig = clockRig();
  assert.equal(rig.backpressure.defer(busy("2")), 2_500);
  assert.equal(rig.timers.size, 1);
  rig.wallJump(3_600_000);
  rig.advance(2_499);
  assert.equal(rig.ready(), 0);
  rig.advance(1);
  assert.equal(rig.ready(), 1);
  assert.equal(rig.backpressure.remainingMs(), 0);
});

test("a later busy response extends the minimum wait and invalidates the older timer", () => {
  const rig = clockRig();
  rig.backpressure.defer(busy("2"));
  const stale = [...rig.timers.values()][0].callback;
  rig.advance(1_000);
  rig.backpressure.defer(busy("2"));
  stale();
  assert.equal(rig.timers.size, 1);
  rig.advance(1_500);
  assert.equal(rig.ready(), 0);
  rig.advance(1_000);
  assert.equal(rig.ready(), 1);
});

test("logout, a new owner and cleared timers cannot replay an older account's wakeup", () => {
  const rig = clockRig();
  rig.backpressure.defer(busy("2"));
  const stale = [...rig.timers.values()][0].callback;
  rig.scope("owner-B");
  rig.backpressure.defer(busy("2"));
  stale();
  assert.equal(rig.ready(), 0);
  rig.backpressure.clear();
  rig.advance(10_000);
  assert.equal(rig.ready(), 0);
  rig.scope(null);
  assert.equal(rig.backpressure.defer(busy("2")), null);
});

test("the real queue persists a short busy retry even after many failures, then drains once", async () => {
  const c = await databaseContext() as vm.Context & Record<string, any>;
  let sent = 0;
  Object.assign(c, {
    apiResponseStatus: (error: any) => error?.response?.status,
    apiErrorCode: () => undefined,
    sendQueuedRequest: async () => { sent++; if (sent === 1) throw busy("2"); return {}; },
  });
  moduleSource(c, "electron/services/runtimePolicies.ts");
  moduleSource(c, "electron/services/pendingSyncPolicy.ts");
  functions(c, "syncPendingQueuesOnce", "syncPendingQueues");
  c.queueBackpressure = c.createServerBackpressure({
    now: c.trackingElapsedMs, wallNow: c.trackingNowMs, scope: () => "owner-A",
    ready: () => {}, random: () => 0,
    setTimer: () => 1, clearTimer: () => {},
  });
  c.enqueuePendingEvent({ id: "busy-event", method: "POST", endpoint: "/agent/sessions/A/events",
    payload: { event_id: "busy-event" }, idempotencyKey: "busy-event" });
  // Prior network attempts must not turn a two-second server wait into 300s.
  vm.runInContext("database.run(\"update pending_events set attempts = 12\")", c);
  await c.syncPendingQueuesOnce(false);
  assert.equal(sent, 1);
  assert.equal(c.getDuePendingEvents(10).length, 0);
  await c.syncPendingQueues(true);
  assert.equal(sent, 1, "even a forced pass must honor the active server minimum");
  c.setClock(c.now() + 2_500);
  assert.equal(c.getDuePendingEvents(10).length, 1);
  await c.syncPendingQueues(false);
  assert.equal(sent, 2);
  assert.equal(c.getDuePendingEvents(10, { force: true }).length, 0);
});

test("network and authentication failures keep the original durable-outbox backoff", async () => {
  const c = await databaseContext() as vm.Context & Record<string, any>;
  c.enqueuePendingEvent({ id: "network-event", method: "POST", endpoint: "/agent/sessions/A/events",
    payload: {}, idempotencyKey: "network-event" });
  c.markPendingEventFailed("network-event", 12);
  c.setClock(c.now() + 299_999);
  assert.equal(c.getDuePendingEvents(10).length, 0);
  c.setClock(c.now() + 1);
  assert.equal(c.getDuePendingEvents(10).length, 1);
});

test("a screenshot's busy retry remains durable and due after seconds, with its row retained", async () => {
  const c = await databaseContext() as vm.Context & Record<string, any>;
  c.enqueuePendingScreenshot({ screenshotId: "busy-shot", metadata: { screenshotId: "busy-shot" },
    filePath: "synthetic-owned-capture.jpg" });
  c.markPendingScreenshotFailed("busy-shot", 12, false, 2_500);
  c.setClock(c.now() + 2_499);
  assert.equal(c.getDuePendingScreenshots(10).length, 0);
  c.setClock(c.now() + 1);
  const rows = c.getDuePendingScreenshots(10);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].screenshotId, "busy-shot");
  assert.equal(rows[0].attempts, 13);
});

test("delayed checkpoint replay uses the server's short retry without deleting original evidence", async () => {
  const c = context({
    getOwnedIgnoredHeartbeats: () => [{ id: "retained-row", payloadJson: '{"event_id":"retained"}' }],
    replayHeartbeatHistory: async () => { throw busy("2"); },
  }) as vm.Context & Record<string, any>;
  functions(c, "syncRetainedHeartbeatHistory");
  assert.equal(await c.syncRetainedHeartbeatHistory({}, () => true), 0);
  const delay = c.heartbeatHistoryRetryAt.get("A") - c.now();
  assert.ok(delay >= 2_500 && delay <= 3_500);
});
