import assert from "node:assert/strict";
import test from "node:test";
import { createObservedIdleCounter } from "../electron/services/observedIdle.ts";
import { context, FIXED_NOW, functions, moduleSource } from "./support/mainHarness.ts";

test("observation counters reset across owners, sessions and process restarts", () => {
  let run = 0;
  const counter = createObservedIdleCounter(() => `run-${++run}`);
  counter.record("owner-A/session-A", "idle", 20);
  assert.deepEqual(counter.snapshot("owner-A/session-A"), { observation_run_id: "run-1", observed_idle_seconds: 20 });
  counter.record("owner-A/session-A", "active", 20);
  counter.record("owner-A/session-A", "idle", 61);
  counter.record("owner-A/session-A", "idle", 20, true);
  assert.equal(counter.snapshot("owner-A/session-A")!.observed_idle_seconds, 20);
  assert.deepEqual(counter.snapshot("owner-B/session-B"), { observation_run_id: "run-2", observed_idle_seconds: 0 });
  assert.equal(counter.snapshot(null), undefined);
  assert.equal(createObservedIdleCounter(() => "new-process").snapshot("owner-B/session-B")!.observed_idle_seconds, 0);
});

test("real accrual observes off-shift idle without adding payable idle or worked time", () => {
  const c = context() as any;
  moduleSource(c, "electron/services/trackingTick.ts");
  c.trackingTick = c.exports.trackingTick;
  moduleSource(c, "electron/services/powerTransitionPolicy.ts");
  c.shouldAccrueTrackedTime = c.exports.shouldAccrueTrackedTime;
  c.idleObservationCounter = createObservedIdleCounter(() => "same-run");
  c.trackingObservationIdentity = () => "owner/session";
  functions(c, "hasTrackingSession", "recordObservedIdleTick", "recalculateWorkedTime");
  c.runtimeStatus.trackingStatus = "idle";
  c.scheduledIdleIsCountable = () => false;
  c.lastDurationTickAt = FIXED_NOW;
  c.setClock(FIXED_NOW + 20_000);
  c.recalculateWorkedTime();
  assert.equal(c.idleObservationCounter.snapshot("owner/session").observed_idle_seconds, 20);
  assert.equal(c.runtimeStatus.idleSeconds, 0);
  assert.equal(c.runtimeStatus.eligibleIdleSeconds, 0);
  assert.equal(c.runtimeStatus.activeSeconds, 600);
  c.setClock(FIXED_NOW + 3600_000);
  c.recalculateWorkedTime();
  assert.equal(c.idleObservationCounter.snapshot("owner/session").observed_idle_seconds, 20, "frozen ticks remain unobserved");
  for (const flag of ["screenLocked", "systemSleeping", "trackingPausedByUser", "unpaidPauseActive"]) {
    c[flag] = true;
    c.setClock(c.now() + 20_000);
    c.recalculateWorkedTime();
    c[flag] = false;
  }
  assert.equal(c.idleObservationCounter.snapshot("owner/session").observed_idle_seconds, 20);
});
