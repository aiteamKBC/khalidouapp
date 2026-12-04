import assert from "node:assert/strict";
import test, { after } from "node:test";
import { databaseContext, functions, moduleSource, cleanupTemporaryDirectories, FIXED_NOW } from "./support/mainHarness.ts";

after(cleanupTemporaryDirectories);

async function setup() {
  const jobs: Array<() => void> = [];
  const c = await databaseContext({
    setTimeout: (job: () => void) => { jobs.push(job); return jobs.length; },
  }) as any;
  moduleSource(c, "electron/services/pendingSyncPolicy.ts");
  moduleSource(c, "electron/services/runtimePolicies.ts");
  functions(c, "syncPendingQueuesOnce", "syncPendingQueues", "requestImmediateQueueSync");
  c.setPendingSyncListener(() => c.requestImmediateQueueSync());
  c.cleanupTerminalScreenshotFiles = () => {};
  c.apiResponseStatus = (error: any) => error?.status;
  c.apiErrorCode = () => undefined;
  const enqueue = (id: string, owner?: object) => c.enqueuePendingEvent({
    id, method: "POST", endpoint: "/agent/sessions/A/events",
    payload: { event_id: id }, idempotencyKey: id,
    ...(owner ? { owner } : {}),
  });
  const runJobs = async () => {
    let runs = 0;
    while (jobs.length) {
      assert.ok(runs++ < 20, "delivery must not spin on an unavailable transport");
      jobs.shift()!();
      if (c.pendingQueueSyncPromise) await c.pendingQueueSyncPromise;
      await Promise.resolve();
    }
  };
  return { c, jobs, enqueue, runJobs };
}

test("a newly persisted backlog drains all batches without advancing the retry clock", async () => {
  const { c, jobs, enqueue, runJobs } = await setup();
  const delivered: string[] = [];
  c.sendQueuedRequest = async (_method: string, _endpoint: string, payload: any) => {
    delivered.push(payload.event_id);
    return {};
  };
  for (let i = 0; i < 70; i++) enqueue(`event-${i}`);
  assert.equal(jobs.length, 1, "writes coalesce into one immediate wake-up");
  await runJobs();
  assert.equal(delivered.length, 70);
  assert.equal(new Set(delivered).size, 70);
  assert.equal(c.getDuePendingEvents(100, { force: true }).length, 0);
  assert.equal(c.now(), FIXED_NOW, "no 15-second polling interval was needed");
});

test("a failed upload stays durable and does not start an immediate retry loop", async () => {
  const { c, jobs, enqueue, runJobs } = await setup();
  let calls = 0;
  c.sendQueuedRequest = async () => { calls++; throw Object.assign(new Error("offline"), { code: "ETIMEDOUT" }); };
  enqueue("offline-event");
  await runJobs();
  assert.equal(calls, 1);
  assert.equal(jobs.length, 0);
  assert.equal(c.getDuePendingEvents(100, { force: true }).length, 1);
});

test("a new event arriving during delivery is sent next with one worker", async () => {
  const { c, jobs, enqueue, runJobs } = await setup();
  let release!: () => void;
  let calls = 0, active = 0, maximum = 0;
  c.sendQueuedRequest = async () => {
    calls++; active++; maximum = Math.max(maximum, active);
    if (calls === 1) await new Promise<void>(resolve => { release = resolve; });
    active--; return {};
  };
  enqueue("first");
  jobs.shift()!();
  while (!release) await Promise.resolve();
  enqueue("second");
  release();
  await c.pendingQueueSyncPromise;
  await Promise.resolve();
  await runJobs();
  assert.equal(calls, 2);
  assert.equal(maximum, 1);
});

test("a persistence failure never announces the row as ready to upload", async () => {
  const { c, enqueue } = await setup();
  let signals = 0;
  c.setPendingSyncListener(() => signals++);
  c.writeDurableFile = () => { throw new Error("disk unavailable"); };
  assert.throws(() => enqueue("uncommitted"), /disk unavailable/);
  assert.equal(signals, 0);
});

test("a wake-up cannot upload a different owner's durable records", async () => {
  const { c, enqueue, runJobs } = await setup();
  let calls = 0;
  c.sendQueuedRequest = async () => { calls++; return {}; };
  enqueue("other-owner", { companyId: "other-company", employeeId: "other-person", deviceId: "other-device" });
  await runJobs();
  assert.equal(calls, 0);
});

test("retained heartbeats are removed only after an owned archive acknowledgement", async () => {
  const { c, enqueue } = await setup();
  functions(c, "syncRetainedHeartbeatHistory");
  // These are the real outbox and current-session ownership selectors.
  c.enqueuePendingEvent({ id: "late-A", method: "POST", endpoint: "/agent/sessions/A/heartbeat",
    payload: { event_id: "late-A", active_seconds: 60 }, idempotencyKey: "late-A" });
  c.markPendingEventIgnored("late-A");
  c.enqueuePendingEvent({ id: "late-B", method: "POST", endpoint: "/agent/sessions/B/heartbeat",
    payload: { event_id: "late-B" }, idempotencyKey: "late-B" });
  c.markPendingEventIgnored("late-B");
  c.replayHeartbeatHistory = async (sessionId: string, frames: any[]) => {
    assert.equal(sessionId, "A");
    assert.deepEqual(Array.from(frames, frame => frame.event_id), ["late-A"]);
    return { accepted_event_ids: [], retained: [{ event_id: "late-A" }] };
  };
  assert.equal(await c.syncRetainedHeartbeatHistory(c.captureSyncContext(), () => true), 0);
  assert.equal(c.getOwnedIgnoredHeartbeats("A", 25).length, 1);
  c.heartbeatHistoryRetryAt.clear();
  c.replayHeartbeatHistory = async () => ({ accepted_event_ids: ["late-A"], retained: [] });
  assert.equal(await c.syncRetainedHeartbeatHistory(c.captureSyncContext(), () => false), 0);
  assert.equal(c.getOwnedIgnoredHeartbeats("A", 25).length, 1, "a stale enrollment response cannot retire records");
  assert.equal(await c.syncRetainedHeartbeatHistory(c.captureSyncContext(), () => true), 1);
  assert.equal(c.getOwnedIgnoredHeartbeats("A", 25).length, 0);
  assert.equal(c.getOwnedIgnoredHeartbeats("B", 25).length, 1);
});
