import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createCoalescedOperation } from "../electron/services/coalescedOperation.ts";
import { context, databaseContext, functions, moduleSource, cleanupTemporaryDirectories } from "./support/mainHarness.ts";

after(cleanupTemporaryDirectories);

const session = (id: string, activeSeconds = 600) => ({
  id, started_at: "2026-09-10T10:00:00Z", ended_at: null,
  status: "active", active_seconds: activeSeconds, idle_seconds: 0,
});
const drain = () => new Promise<void>(resolve => setImmediate(resolve));

function setup() {
  const sent: any[] = [];
  const replies: Array<{ resolve: (value: any) => void; reject: (error: any) => void }> = [];
  const queued: any[] = [];
  const c: any = context({
    recalculateWorkedTime: () => {},
    sendHeartbeat: (value: any) => {
      sent.push(value);
      return new Promise((resolve, reject) => replies.push({ resolve, reject }));
    },
    syncRuntimeFromSession: () => {},
    shouldWaitForInputBeforeRestart: () => false,
    reconcileTrackingStatusAfterSync: () => null,
    apiResponseStatus: (error: any) => error?.response?.status,
    isDeviceIdentityMismatch: () => false,
    axios: { isAxiosError: () => false },
    enqueuePendingEvent: (value: any) => queued.push(value),
  });
  moduleSource(c, "electron/services/runtimePolicies.ts");
  moduleSource(c, "electron/services/sessionSnapshotGuard.ts");
  functions(c, "currentTimezone", "localDateKey", "heartbeatTickOnce", "heartbeatTick");
  const tick = () => c.heartbeatTick({ refreshMetadata: false });
  return { c, sent, replies, queued, tick };
}

test("slow heartbeat delivery has one sender and one latest trailing checkpoint", async () => {
  const h = setup();
  const first = h.tick();
  h.c.runtimeStatus.activeSeconds = 610;
  const second = h.tick();
  h.c.runtimeStatus.activeSeconds = 625;
  const third = h.tick();
  assert.equal(h.sent.length, 1, "a slow network must not multiply concurrent heartbeats");
  h.replies[0].resolve({ session: session("A") });
  await first;
  await drain();
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[1].activeSeconds, 625, "coalescing sends the latest observed cumulative counters");
  h.replies[1].resolve({ session: session("A", 625) });
  await Promise.all([second, third]);
  assert.equal(h.sent.length, 2, "intermediate timer calls do not become a request backlog");
});

test("a caller completes after its checkpoint even when later checkpoints remain pending", async () => {
  const h = setup();
  const first = h.tick();
  const second = h.tick();
  h.replies[0].resolve({ session: session("A") });
  await first;
  await drain();
  const third = h.tick();
  h.replies[1].resolve({ session: session("A") });
  await second;
  await drain();
  assert.equal(h.sent.length, 3);
  h.replies[2].resolve({ session: session("A") });
  await third;
});

test("a new session sends immediately and an older queued callback cannot send for it", async () => {
  const h = setup();
  const old = h.tick();
  const oldTrailing = h.tick();
  h.c.currentSessionId = "B";
  const current = h.tick();
  assert.deepEqual(h.sent.map(row => row.sessionId), ["A", "B"]);
  h.replies[1].resolve({ session: session("B") });
  await current;
  h.replies[0].resolve({ session: session("A") });
  await Promise.all([old, oldTrailing]);
  assert.equal(h.sent.length, 2);
  assert.equal(h.c.currentSessionId, "B");
});

test("re-enrollment invalidates an old trailing checkpoint even if the session id matches", async () => {
  const h = setup();
  const old = h.tick();
  const oldTrailing = h.tick();
  h.c.enrollmentGeneration++;
  const current = h.tick();
  assert.equal(h.sent.length, 2);
  h.replies[1].resolve({ session: session("A") });
  await current;
  h.replies[0].resolve({ session: session("A") });
  await Promise.all([old, oldTrailing]);
  assert.equal(h.sent.length, 2, "the old identity cannot schedule a new-account send");
});

test("Stop or sign-out while a request is pending prevents its trailing send", async () => {
  for (const stop of ["pause", "logout"]) {
    const h = setup();
    const first = h.tick();
    const trailing = h.tick();
    if (stop === "pause") h.c.trackingPausedByUser = true;
    else h.c.runtimeStatus.enrolled = false;
    h.replies[0].resolve({ session: session("A") });
    await Promise.all([first, trailing]);
    assert.equal(h.sent.length, 1, stop);
  }
});

test("a failed heartbeat keeps its exact evidence and releases the sender for newer work", async () => {
  const h = setup();
  const first = h.tick();
  const trailing = h.tick();
  h.replies[0].reject(new Error("network unavailable"));
  await first;
  await drain();
  assert.equal(h.queued.length, 1);
  assert.equal(h.queued[0].payload.event_id, h.sent[0].eventId);
  assert.equal(h.queued[0].payload.timestamp, h.sent[0].timestamp);
  assert.equal(h.sent.length, 2);
  h.replies[1].resolve({ session: session("A") });
  await trailing;
  const fresh = h.tick();
  assert.equal(h.sent.length, 3);
  h.replies[2].resolve({ session: session("A") });
  await fresh;
});

test("live heartbeat checkpoints stay durable during Retry-After instead of bypassing server backpressure", async () => {
  const h = setup();
  const first = h.tick();
  h.replies[0].reject({ response: { status: 429, headers: { "retry-after": "120" } } });
  await first;
  h.c.runtimeStatus.activeSeconds = 660;
  await h.tick();
  assert.equal(h.sent.length, 1, "the live timer must respect the same wait as the outbox");
  assert.equal(h.queued.length, 2, "both observed checkpoints remain available for durable replay");
  assert.equal(h.queued[1].payload.active_seconds, 660);
});

test("backpressured live observations reach the real owned SQLite outbox without an HTTP call", async () => {
  const c: any = await databaseContext({
    recalculateWorkedTime: () => {},
    sendHeartbeat: async () => assert.fail("Retry-After must prevent the live HTTP call"),
  });
  functions(c, "currentTimezone", "localDateKey", "heartbeatTickOnce", "heartbeatTick");
  c.queueBackpressure.defer({ response: { status: 429, headers: { "retry-after": "120" } } });
  await c.heartbeatTick({ refreshMetadata: false });
  c.runtimeStatus.activeSeconds = 640;
  await c.heartbeatTick({ refreshMetadata: false });
  const rows = c.getDuePendingEvents(10, { force: true });
  assert.equal(rows.length, 2);
  assert.deepEqual(Array.from(rows, (row: any) => JSON.parse(row.payloadJson).active_seconds), [600, 640]);
  assert.ok(rows.every((row: any) => row.endpoint === "/agent/sessions/A/heartbeat"));
  assert.notEqual(rows[0].id, rows[1].id);
});

test("an operation failure settles its waiter and still runs the latest queued operation", async () => {
  const delivery = createCoalescedOperation();
  let fail!: (error: Error) => void;
  const failure = new Error("persistence unavailable");
  const first = delivery.run("owner-A", () => new Promise<void>((_, reject) => { fail = reject; }));
  const rejected = assert.rejects(first, error => error === failure);
  let obsolete = 0, latest = 0;
  const second = delivery.run("owner-A", async () => { obsolete++; });
  const third = delivery.run("owner-A", async () => { latest++; });
  fail(failure);
  await Promise.all([rejected, second, third]);
  assert.equal(obsolete, 0);
  assert.equal(latest, 1);
  await delivery.run("owner-A", async () => { latest++; });
  assert.equal(latest, 2, "the completed scope is reusable after a failure");
});
