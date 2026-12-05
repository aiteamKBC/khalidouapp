import assert from "node:assert/strict";
import test from "node:test";
import { trackingStateCheckpoint } from "../electron/services/trackingStateSnapshot.ts";
import { context, functions, moduleSource } from "./support/mainHarness.ts";

test("all intent/power combinations repeat the actual state, independent of a stale echo", () => {
  for (const status of ["active", "idle", "locked", "sleeping", "starting", "offline"]) {
    for (const manual of [false, true]) for (const locked of [false, true]) for (const sleeping of [false, true]) {
      const checkpoint = trackingStateCheckpoint({sessionId:"server-session",trackingStatus:status,
        manualPauseActive:manual,screenLocked:locked,systemSleeping:sleeping});
      const expected = sleeping ? "sleeping" : locked ? "locked" : manual || status === "idle" ? "idle"
        : status === "offline" ? "offline" : "active";
      assert.equal(checkpoint.status,expected);
      assert.deepEqual(checkpoint.stateSnapshot,{schema_version:1,session_id:"server-session",
        manual_pause_active:manual,screen_locked:locked,system_sleeping:sleeping});
    }
  }
});

test("heartbeat delivery and its durable retry retain the same captured state and timestamp", async () => {
  for (const manual of [false, true]) for (const locked of [false, true]) for (const sleeping of [false, true]) {
    let sent: any, queued: any;
    const c: any = context({
      unpaidPauseActive: manual, screenLocked: locked, systemSleeping: sleeping,
      recalculateWorkedTime: () => {}, inputIntegrityObservation: () => undefined,
      sendHeartbeat: async (value: any) => { sent = value; throw new Error("simulated network outage"); },
      apiResponseStatus: () => undefined, isDeviceIdentityMismatch: () => false,
      axios: {isAxiosError: () => false}, enqueuePendingEvent: (value: any) => { queued = value; },
    });
    moduleSource(c, "electron/services/runtimePolicies.ts");
    moduleSource(c, "electron/services/sessionSnapshotGuard.ts");
    functions(c, "currentTimezone", "localDateKey", "heartbeatTickOnce", "heartbeatTick");
    await c.heartbeatTick({refreshMetadata: false});
    assert.ok(sent && queued, "the actual failed request must be persisted");
    assert.equal(sent.timestamp, queued.payload.timestamp);
    assert.equal(sent.status, queued.payload.status);
    assert.equal(JSON.stringify(sent.stateSnapshot), JSON.stringify(queued.payload.state_snapshot));
    assert.equal(sent.stateSnapshot.manual_pause_active, manual);
    assert.equal(sent.stateSnapshot.screen_locked, locked);
    assert.equal(sent.stateSnapshot.system_sleeping, sleeping);
  }
});
