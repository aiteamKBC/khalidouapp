import assert from "node:assert/strict";
import test, { after } from "node:test";
import { databaseContext, functions, moduleSource, cleanupTemporaryDirectories, FIXED_NOW } from "./support/mainHarness.ts";

after(cleanupTemporaryDirectories);

const busy = () => ({ response: { status: 429, headers: { "retry-after": "2" } } });
const session = { id: "A", started_at: "2026-09-10T10:00:00Z", ended_at: null,
  status: "active", active_seconds: 600, idle_seconds: 0 };
const owner = { companyId: "test-company", employeeId: "test-employee", deviceId: "device" };
const segment = { sessionId: "A", owner, startedAt: FIXED_NOW - 15_000,
  lastObservedAt: FIXED_NOW, applicationName: "Editor", processName: "editor", siteDomain: null };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, failed) => { resolve = done; reject = failed; });
  return { promise, resolve, reject };
}

async function setup(overrides: Record<string, unknown> = {}) {
  const direct: Array<{ options: any; context: any }> = [];
  const queued: any[] = [];
  const timers = new Map<number, { at: number; callback: () => void }>();
  let timerId = 0;
  let c: any;
  c = await databaseContext({
    setTimeout: (callback: () => void, ms = 0) => {
      const id = ++timerId;
      timers.set(id, { callback, at: (c?.now() ?? FIXED_NOW) + ms });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
    apiResponseStatus: (error: any) => error?.response?.status,
    apiErrorCode: () => null,
    syncRuntimeFromSession: () => {},
    sendActivityEvent: async (options: any, context: any) => {
      direct.push({ options, context });
      return { session, workday: null };
    },
    sendQueuedRequest: async (_method: string, endpoint: string, payload: any) => {
      queued.push({ endpoint, payload: JSON.parse(JSON.stringify(payload)) });
      return {};
    },
    ...overrides,
  });
  moduleSource(c, "electron/services/runtimePolicies.ts");
  moduleSource(c, "electron/services/pendingSyncPolicy.ts");
  moduleSource(c, "electron/services/sessionSnapshotGuard.ts");
  moduleSource(c, "electron/services/trackingStatusReconcile.ts");
  functions(c, "sendStateEvent", "uploadForegroundActivitySegment", "syncPendingQueuesOnce",
    "syncPendingQueues", "requestImmediateQueueSync");
  c.setPendingSyncListener(() => c.requestImmediateQueueSync());
  const rows = () => Array.from(c.getDuePendingEvents(100, { force: true }), (row: any) => ({
    id: row.id, attempts: row.attempts, payload: JSON.parse(row.payloadJson),
  }));
  const runDue = async () => {
    let iterations = 0;
    while (true) {
      const next = [...timers].find(([, timer]) => timer.at <= c.now());
      if (!next) return;
      assert.ok(iterations++ < 50, "a blocked direct sender must not spin the queue");
      timers.delete(next[0]);
      next[1].callback();
      if (c.pendingQueueSyncPromise) await c.pendingQueueSyncPromise;
      await Promise.resolve();
    }
  };
  const advance = async (ms: number) => { c.setClock(c.now() + ms); await runDue(); };
  return { c, direct, queued, rows, runDue, advance, timers };
}

test("heartbeat cooldown retains foreground and state evidence without bypass HTTP requests", async () => {
  const h = await setup();
  h.c.queueBackpressure.defer(busy());
  await h.c.uploadForegroundActivitySegment(segment, FIXED_NOW);
  assert.equal(await h.c.sendStateEvent("manual_pause_started", "idle"), false);
  const saved = h.rows();
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.map(row => row.payload.event_type), ["foreground_activity", "manual_pause_started"]);
  assert.equal(saved[0].payload.event_timestamp, new Date(segment.startedAt).toISOString());
  assert.equal(saved[0].payload.payload.duration_seconds, 15);
  await h.runDue();
  assert.equal(h.direct.length, 0);
  assert.equal(h.queued.length, 0);
  await h.advance(5_000);
  assert.deepEqual(h.queued.map(row => row.payload), saved.map(row => row.payload));
  assert.equal(h.rows().length, 0);
});

for (const kind of ["state", "foreground"]) {
  test(`a busy direct ${kind} attempt starts shared cooldown and keeps the exact row`, async () => {
    const sent: any[] = [];
    const h = await setup({ sendActivityEvent: async (value: any) => { sent.push(value); throw busy(); } });
    if (kind === "state") await h.c.sendStateEvent("idle_started", "idle");
    else await h.c.uploadForegroundActivitySegment(segment, FIXED_NOW);
    assert.equal(sent.length, 1);
    const saved = h.rows();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, sent[0].eventId);
    assert.equal(saved[0].attempts, 1);
    assert.ok(h.c.queueBackpressure.remainingMs() >= 2_500);
    assert.equal(h.c.inFlightPendingEventUploads.size, 0);
    await h.runDue();
    assert.equal(h.queued.length, 0);
    await h.advance(5_000);
    assert.deepEqual(h.queued.map(row => row.payload), saved.map(row => row.payload));
    assert.equal(h.rows().length, 0);
  });
}

for (const kind of ["state", "foreground"]) {
test(`the immediate worker cannot duplicate a direct ${kind} request or overtake it within the session`, async () => {
  const reply = deferred<any>();
  const sent: any[] = [];
  const h = await setup({ sendActivityEvent: async (value: any) => { sent.push(value); return reply.promise; } });
  const first = kind === "state"
    ? h.c.sendStateEvent("idle_started", "idle")
    : h.c.uploadForegroundActivitySegment(segment, FIXED_NOW);
  assert.equal(sent.length, 1);
  assert.equal(h.c.inFlightPendingEventUploads.size, 1);
  if (kind === "state") await h.c.uploadForegroundActivitySegment(segment, FIXED_NOW);
  else assert.equal(await h.c.sendStateEvent("manual_pause_started", "idle"), false);
  h.c.enqueuePendingEvent({ id: "independent", method: "POST", endpoint: "/agent/sessions/B/events",
    payload: { event_id: "independent" }, idempotencyKey: "independent" });
  await h.runDue();
  assert.deepEqual(h.queued.map(row => row.payload.event_id), ["independent"],
    "another session may progress while this session's predecessor owns direct delivery");
  reply.resolve({ session, workday: null });
  await first;
  await h.runDue();
  assert.equal(sent.length, 1);
  assert.deepEqual(h.queued.map(row => row.payload.event_type).filter(Boolean),
    [kind === "state" ? "foreground_activity" : "manual_pause_started"]);
  assert.equal(h.rows().length, 0);
  assert.equal(h.c.inFlightPendingEventUploads.size, 0);
});
}

test("a slow reserved head cannot hide an independent session beyond the 25-event batch", async () => {
  const reply = deferred<any>();
  const sent: any[] = [];
  const h = await setup({ sendActivityEvent: async (value: any) => { sent.push(value); return reply.promise; } });
  const first = h.c.uploadForegroundActivitySegment(segment, FIXED_NOW);
  const firstId = h.rows()[0].id;
  const successors = Array.from({ length: 30 }, (_, index) => `successor-${index}`);
  for (const id of successors) {
    h.c.enqueuePendingEvent({ id, method: "POST", endpoint: "/agent/sessions/A/events",
      payload: { event_id: id }, idempotencyKey: id });
  }
  h.c.enqueuePendingEvent({ id: "independent-beyond-window", method: "POST", endpoint: "/agent/sessions/B/events",
    payload: { event_id: "independent-beyond-window" }, idempotencyKey: "independent-beyond-window" });
  await h.runDue();
  assert.deepEqual(h.queued.map(row => row.payload.event_id), ["independent-beyond-window"]);
  assert.deepEqual(h.rows().map(row => row.id), [firstId, ...successors],
    "the reserved group remains completely intact while another session progresses");
  assert.equal(sent.length, 1);
  reply.resolve({ session, workday: null });
  await first;
  await h.runDue();
  assert.deepEqual(h.queued.map(row => row.payload.event_id), ["independent-beyond-window", ...successors],
    "release drains the original causal order across multiple bounded batches");
  assert.equal(h.rows().length, 0);
  assert.equal(h.c.inFlightPendingEventUploads.size, 0);
});

test("a backed-off predecessor blocks both direct paths until ordered replay can deliver it", async () => {
  const h = await setup();
  h.c.enqueuePendingEvent({ id: "older", method: "POST", endpoint: "/agent/sessions/A/events",
    payload: { event_id: "older", event_type: "idle_started" }, idempotencyKey: "older" });
  h.c.markPendingEventFailed("older", 0);
  await h.c.sendStateEvent("idle_ended", "active");
  await h.c.uploadForegroundActivitySegment(segment, FIXED_NOW);
  await h.runDue();
  assert.equal(h.direct.length, 0);
  assert.equal(h.queued.length, 0);
  await h.advance(20_001);
  await h.c.syncPendingQueues();
  assert.deepEqual(h.queued.map(row => row.payload.event_type), ["idle_started", "idle_ended", "foreground_activity"]);
  assert.equal(h.rows().length, 0);
});

test("a state transition awaiting its predecessor cannot send using a replacement identity", async () => {
  const predecessor = deferred<boolean>();
  const h = await setup();
  const oldContext = h.c.captureSyncContext();
  const pending = h.c.sendStateEvent("idle_ended", "active", {}, { waitForDelivery: predecessor.promise });
  h.c.enrollmentGeneration++;
  h.c.loadIdentity = () => ({ companyId: "next-company", employeeId: "next-person", deviceId: "next-device" });
  h.c.getDeviceToken = () => "next-token";
  predecessor.resolve(true);
  assert.equal(await pending, false);
  await h.runDue();
  assert.equal(h.direct.length, 0);
  assert.equal(h.queued.length, 0);
  assert.equal(h.rows().length, 0, "the replacement owner cannot see the previous owner's row");
  h.c.loadIdentity = () => oldContext.owner;
  h.c.getDeviceToken = () => oldContext.token;
  assert.equal(h.rows().length, 1, "the original owner retains its transition");
  assert.equal(h.c.inFlightPendingEventUploads.size, 0);
});

test("a late foreground acknowledgement leaves original-owner evidence for idempotent replay", async () => {
  const reply = deferred<any>();
  const sent: any[] = [];
  const h = await setup({ sendActivityEvent: async (value: any, context: any) => {
    sent.push({ value, token: context.token }); return reply.promise;
  } });
  const oldContext = h.c.captureSyncContext();
  const pending = h.c.uploadForegroundActivitySegment(segment, FIXED_NOW);
  h.c.enrollmentGeneration++;
  h.c.loadIdentity = () => ({ companyId: "next-company", employeeId: "next-person", deviceId: "next-device" });
  h.c.getDeviceToken = () => "next-token";
  reply.resolve({ session, workday: null });
  await pending;
  await h.runDue();
  assert.equal(sent[0].token, oldContext.token);
  assert.equal(h.queued.length, 0);
  h.c.loadIdentity = () => oldContext.owner;
  h.c.getDeviceToken = () => oldContext.token;
  assert.equal(h.rows()[0].id, sent[0].value.eventId);
  await h.c.syncPendingQueues();
  assert.equal(h.queued[0].payload.event_id, sent[0].value.eventId);
  assert.equal(h.rows().length, 0);
});

test("a lost direct acknowledgement retries the same event once its durable backoff expires", async () => {
  const applied = new Set<string>();
  const h = await setup({ sendActivityEvent: async (value: any) => {
    applied.add(value.eventId);
    throw Object.assign(new Error("reply lost after commit"), { code: "ECONNRESET" });
  } });
  await h.c.sendStateEvent("idle_ended", "active");
  const saved = h.rows()[0];
  h.c.sendQueuedRequest = async (_method: string, _endpoint: string, payload: any) => {
    applied.add(payload.event_id); return {};
  };
  await h.runDue();
  assert.equal(h.rows().length, 1);
  await h.advance(20_001);
  await h.c.syncPendingQueues();
  assert.deepEqual([...applied], [saved.id]);
  assert.equal(h.rows().length, 0);
});

for (const kind of ["state", "foreground"]) {
  test(`a ${kind} persistence failure remains visible and never starts a network send`, async () => {
    const h = await setup();
    h.c.writeDurableFile = () => { throw new Error("disk unavailable"); };
    const attempt = kind === "state"
      ? h.c.sendStateEvent("idle_started", "idle")
      : h.c.uploadForegroundActivitySegment(segment, FIXED_NOW);
    await assert.rejects(attempt, /disk unavailable/);
    assert.equal(h.direct.length, 0);
    assert.equal(h.queued.length, 0);
    assert.equal(h.c.inFlightPendingEventUploads.size, 0);
    assert.equal(h.timers.size, 0, "a failed durable save cannot announce deliverable evidence");
  });
}
