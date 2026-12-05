import assert from "node:assert/strict";
import test from "node:test";

import { context, FIXED_NOW, functions, moduleSource } from "./support/mainHarness.ts";

function setup(overrides: Record<string, unknown> = {}) {
  const c = context(overrides);
  moduleSource(c, "electron/services/dailyCounters.ts");
  moduleSource(c, "electron/services/trackingTick.ts");
  moduleSource(c, "electron/services/powerTransitionPolicy.ts");
  functions(c, "currentTimezone", "localDateKey", "hasTrackingSession", "heartbeatStatus",
    "syncRuntimeFromSession", "recalculateWorkedTime");
  return c;
}

const activeSnapshot = {
  id: "A", started_at: "2026-09-10T10:00:00Z", ended_at: null,
  status: "active", active_seconds: 600, idle_seconds: 0, task_id: null,
};

for (const nextSessionId of ["A", "B"]) {
  test(`a task/startup snapshot for ${nextSessionId} cannot resume work after local idle`, () => {
    const c = setup();
    c.runtimeStatus.trackingStatus = "idle";
    c.syncRuntimeFromSession({ ...activeSnapshot, id: nextSessionId });
    assert.equal(c.runtimeStatus.trackingStatus, "idle");
    c.setClock(FIXED_NOW + 10_000);
    c.recalculateWorkedTime();
    assert.equal(c.runtimeStatus.activeSeconds, 600);
    assert.equal(c.runtimeStatus.idleSeconds, nextSessionId === "A" ? 11 : 10);
  });
}

for (const [flag, state] of [["screenLocked", "locked"], ["systemSleeping", "sleeping"]]) {
  test(`an active snapshot cannot erase physical ${state}, including a newly adopted session`, () => {
    const c = setup({ [flag]: true, currentSessionId: null });
    c.syncRuntimeFromSession(activeSnapshot);
    assert.equal(c.runtimeStatus.trackingStatus, state);
    c.setClock(FIXED_NOW + 10_000);
    c.recalculateWorkedTime();
    assert.equal(c.runtimeStatus.activeSeconds, 600);
  });

  test(`the accumulator independently refuses active credit while physically ${state}`, () => {
    const c = setup({ [flag]: true });
    // A stale response or a timer can leave the work status active. Physical
    // absence must still prevent credit, independently of the transition fix.
    c.setClock(FIXED_NOW + 10_000);
    c.recalculateWorkedTime();
    assert.equal(c.runtimeStatus.activeSeconds, 600);
    assert.equal(c.runtimeStatus.normalSeconds, 600);
    assert.equal(c.runtimeStatus.workedTodaySeconds, 600);
  });

  test(`heartbeats report physical ${state} even when work status is stale active`, async () => {
    let postedStatus = "";
    const c = setup({
      [flag]: true,
      isPromotingLocalTrackingSessions: false,
      applyPauseState: () => {},
      applyWorkdayState: () => {},
      applyUpdateRequired: () => {},
      apiResponseStatus: (error: unknown) => { throw error; },
      sendHeartbeat: async (payload: { status: string }) => {
        postedStatus = payload.status;
        return { session: activeSnapshot };
      },
    });
    moduleSource(c, "electron/services/sessionSnapshotGuard.ts");
    moduleSource(c, "electron/services/idlePolicy.ts");
    moduleSource(c, "electron/services/trackingStatusReconcile.ts");
    functions(c, "heartbeatTickOnce", "heartbeatTick");
    await c.heartbeatTick({ refreshMetadata: false });
    assert.equal(postedStatus, state);
    assert.equal(c.runtimeStatus.trackingStatus, state);
    assert.equal(c.runtimeStatus.activeSeconds, 600);
  });

  test(`${state} checkpoints work up to the transition and resumes without counting the away span`, () => {
    const handlers: Record<string, () => void> = {};
    const c = setup({
      powerMonitor: { isOnBatteryPower: () => false,
        on: (name: string, callback: () => void) => { handlers[name] = callback; } },
      sendStateEvent: async (_event: string, status: string) => {
        c.runtimeStatus.trackingStatus = status;
      },
      invalidateInFlightScreenshotCaptures: () => {},
      resumeAfterIdleSessionClose: () => false,
    });
    functions(c, "wireSystemEvents");
    c.wireSystemEvents();
    const [leave, back] = state === "locked" ? ["lock-screen", "unlock-screen"] : ["suspend", "resume"];
    handlers[leave]();
    assert.equal(c.runtimeStatus.activeSeconds, 601, "bank work before the lock/suspend");
    c.setClock(FIXED_NOW + 3_600_000);
    c.recalculateWorkedTime();
    assert.equal(c.runtimeStatus.activeSeconds, 601);
    handlers[back]();
    c.setClock(FIXED_NOW + 3_601_000);
    c.recalculateWorkedTime();
    assert.equal(c.runtimeStatus.activeSeconds, 602, "only count the second after return");
  });
}

for (const state of ["idle", "locked", "sleeping"]) {
  test(`paid-pause expiry preserves ${state} until a real return`, () => {
    let expire = () => {};
    const c = setup({
      paidPauseTimer: null,
      setTimeout: (callback: () => void) => { expire = callback; return 1; },
      heartbeatTick: async () => {},
    });
    c.runtimeStatus.trackingStatus = state;
    functions(c, "clearPaidPauseTimer", "schedulePaidPauseAutoResume");
    c.schedulePaidPauseAutoResume(new Date(FIXED_NOW + 60_000).toISOString());
    c.setClock(FIXED_NOW + 60_000);
    expire();
    assert.equal(c.runtimeStatus.trackingPaused, false);
    assert.equal(c.runtimeStatus.paidPauseEndsAt, null);
    assert.equal(c.runtimeStatus.trackingStatus, state);
    c.setClock(FIXED_NOW + 61_000);
    c.recalculateWorkedTime();
    assert.equal(c.runtimeStatus.activeSeconds, 600);
  });
}

test("an explicit local return still accepts the active session snapshot", () => {
  const c = setup();
  c.runtimeStatus.trackingStatus = "active";
  c.syncRuntimeFromSession(activeSnapshot);
  c.setClock(FIXED_NOW + 1000);
  c.recalculateWorkedTime();
  assert.equal(c.runtimeStatus.trackingStatus, "active");
  assert.equal(c.runtimeStatus.activeSeconds, 602);
});

test("a closed session stays closed even while the computer is locked", () => {
  const c = setup({ screenLocked: true });
  c.syncRuntimeFromSession({ ...activeSnapshot, status: "ended", ended_at: "2026-09-10T12:00:00Z" });
  assert.equal(c.currentSessionId, null);
  assert.equal(c.runtimeStatus.trackingStatus, "offline");
});
