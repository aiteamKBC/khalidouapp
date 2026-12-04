import assert from "node:assert/strict";
import test, { after } from "node:test";
import { recoverSessionCounterFloor } from "../electron/services/counterContinuity.ts";
import { databaseContext, functions, moduleSource, cleanupTemporaryDirectories } from "./support/mainHarness.ts";

after(cleanupTemporaryDirectories);
const startedAt = "2026-09-10T10:00:00Z";
const nowMs = Date.parse("2026-09-10T12:00:00Z");
const frame = { timestamp: "2026-09-10T11:59:00Z", active_seconds: 6000,
  idle_seconds: 1000, agent_version: "2.0.15", status: "active" };
const options = { sessionId: "A", startedAt, nowMs, minimumVersion: "1.1.96" };

test("the durable pre-restart checkpoint restores existing work without banking the restart delay", () => {
  assert.deepEqual(recoverSessionCounterFloor([frame], options), { activeSeconds: 6000, idleSeconds: 1000 });
});

for (const [name, changes] of [
  ["unsupported counter version", { agent_version: "1.1.95" }],
  ["unknown counter version", { agent_version: "unknown" }],
  ["unknown tracking state", { status: "corrupt-state" }],
  ["counter beyond its observed lifetime", { active_seconds: 20000 }],
  ["future checkpoint", { timestamp: "2027-01-01T00:00:00Z" }],
  ["checkpoint before the session", { timestamp: "2026-09-10T09:00:00Z" }],
  ["another session state", { state_snapshot: { session_id: "B" } }],
] as const) {
  test(`${name} cannot restore a work counter`, () => {
    assert.equal(recoverSessionCounterFloor([{ ...frame, ...changes }], options), null);
  });
}

test("an absent server trust floor cannot silently adopt local counters", () => {
  assert.equal(recoverSessionCounterFloor([frame], { ...options, minimumVersion: undefined }), null);
});

async function setup() {
  const c = await databaseContext() as any;
  c.currentSessionId = null;
  c.runtimeStatus.sessionStartedAt = null;
  c.runtimeStatus.trackingStatus = "starting";
  c.runtimeStatus.activeSeconds = c.runtimeStatus.idleSeconds = 0;
  c.trackingConfig = { counter_trust_min_version: "1.1.96" };
  c.recoverSessionCounterFloor = recoverSessionCounterFloor;
  moduleSource(c, "electron/services/dailyCounters.ts");
  functions(c, "currentTimezone", "localDateKey", "syncRuntimeFromSession");
  const enqueue = (owner?: object) => c.enqueuePendingEvent({
    id: "tail-A", method: "POST", endpoint: "/agent/sessions/A/heartbeat",
    payload: { ...frame, event_id: "tail-A" }, idempotencyKey: "tail-A", ...(owner ? { owner } : {}),
  });
  const session = { id: "A", started_at: startedAt, ended_at: null, status: "active",
    active_seconds: 5900, idle_seconds: 1000, task_id: null };
  return { c, enqueue, session };
}

test("actual startup adopts its owned durable tail before reporting a new heartbeat", async () => {
  const { c, enqueue, session } = await setup();
  enqueue();
  c.syncRuntimeFromSession(session);
  assert.equal(c.runtimeStatus.activeSeconds, 6000);
  assert.equal(c.runtimeStatus.idleSeconds, 1000);
  assert.equal(c.lastDurationTickAt, nowMs, "the closed-app span is never accrued");
});

test("another owner's tail cannot advance startup counters", async () => {
  const { c, enqueue, session } = await setup();
  enqueue({ companyId: "other-company", employeeId: "other-person", deviceId: "other-device" });
  c.syncRuntimeFromSession(session);
  assert.equal(c.runtimeStatus.activeSeconds, 5900);
});

test("a failed disk save is not checkpoint evidence", async () => {
  const { c, enqueue, session } = await setup();
  c.writeDurableFile = () => { throw new Error("disk unavailable"); };
  assert.throws(enqueue, /disk unavailable/);
  c.syncRuntimeFromSession(session);
  assert.equal(c.runtimeStatus.activeSeconds, 5900);
});

test("a closed session cannot adopt or resurrect pending work", async () => {
  const { c, enqueue, session } = await setup();
  enqueue();
  c.syncRuntimeFromSession({ ...session, ended_at: "2026-09-10T11:59:30Z", status: "ended" });
  assert.equal(c.runtimeStatus.activeSeconds, 5900);
  assert.equal(c.currentSessionId, null);
});
