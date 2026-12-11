import assert from "node:assert/strict";
import test, { after } from "node:test";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  context,
  databaseContext,
  evaluate,
  functions,
  moduleSource,
  sourceFunctions,
  cleanupTemporaryDirectories,
} from "./support/mainHarness.ts";
import { randomUUID } from "node:crypto";

after(cleanupTemporaryDirectories);

test("screenshot HTTP requests pin the captured credential and reject a superseded sender", async () => {
  let identity = owner("A");
  const calls: any[] = [];
  const c = context({
    loadIdentity: () => identity,
    getDeviceToken: () => `token-${identity.employeeId}`,
    getApiBaseUrl: () => "https://test.invalid/api/v1",
    axios: {
      post: async (...args: any[]) => {
        calls.push(args);
        return { data: { data: {} } };
      },
    },
  }) as vm.Context & Record<string, any>;
  sourceFunctions(
    c,
    "electron/services/agentApi.ts",
    "getAuthHeaders",
    "initiateScreenshot",
    "completeScreenshot",
  );
  const captured = c.captureSyncContext();
  const metadata = {
    screenshotId: randomUUID(),
    owner: identity,
    displayCount: 1,
  };
  await c.initiateScreenshot(metadata, captured);
  assert.equal(calls[0][2].headers.Authorization, "Bearer token-A");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1].capture_owner)), {
    company_id: "company",
    employee_id: "A",
    device_id: "device-A",
  });
  identity = owner("B");
  await assert.rejects(
    c.completeScreenshot({ screenshotId: metadata.screenshotId }, captured),
    /no longer active/,
  );
  await assert.rejects(
    c.initiateScreenshot(metadata, c.captureSyncContext()),
    /ownership/,
  );
  assert.equal(calls.length, 1);
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const owner = (employee: string) => ({
  companyId: "company",
  employeeId: employee,
  deviceId: `device-${employee}`,
});
async function rig(displays = 1) {
  let identity = owner("A");
  const c = await databaseContext({
    loadIdentity: () => identity,
    getDeviceToken: () => `token-${identity.employeeId}`,
  });
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 20, height: 20 }),
    toJPEG: () => Buffer.from("synthetic-jpeg"),
  };
  Object.assign(c, {
    trackingConfig: { screenshot_enabled: true, capture_during_idle: false },
    foregroundActivitySegment: null,
    observedIdleSeconds: () => 0,
    readForegroundActivity: async () => null,
    isWhatsAppScreenshotActivity: () => false,
    screen: {
      getAllDisplays: () =>
        Array.from({ length: displays }, (_, i) => ({
          id: i + 1,
          size: { width: 20, height: 20 },
        })),
    },
    desktopCapturer: {
      getSources: async () =>
        Array.from({ length: displays }, (_, i) => ({
          name: `Screen ${i}`,
          display_id: String(i),
          thumbnail: image,
        })),
    },
    getPendingScreenshotDirectory: () =>
      path.join(c.testDirectory as string, "screenshots"),
    reportScreenshotSkip: async () => {},
    showScreenshotCapturedNotification: () => {},
    initiateScreenshot: async () => {},
    uploadScreenshot: async () => {},
    completeScreenshot: async () => {},
    apiResponseStatus: (e: { status?: number }) => e?.status,
    apiErrorCode: (e: { code?: string }) => e?.code,
    cleanupTerminalScreenshotFiles: () => {},
  });
  moduleSource(c, "electron/services/runtimePolicies.ts");
  moduleSource(c, "electron/services/screenshotCaptureGuard.ts");
  functions(
    c,
    "screenshotCaptureBlockReason",
    "captureAndUploadScreenshot",
    "syncPendingQueuesOnce",
  );
  return {
    c: c as vm.Context & Record<string, any>,
    change: (employee: string) => {
      identity = owner(employee);
      c.enrollmentGeneration += 1;
      c.screenshotCaptureGeneration += 1;
    },
    identity: () => identity,
  };
}

test("low disk pauses only new screenshots and leaves recorded time and existing rows intact", async () => {
  const { c } = await rig(2);
  let acquisitions = 0;
  c.desktopCapturer.getSources = async () => { acquisitions++; return []; };
  c.storageSnapshot.freeBytes = 100 * 1024 ** 2;
  const activeSeconds = c.runtimeStatus.activeSeconds;
  await c.captureAndUploadScreenshot();
  assert.equal(acquisitions, 0);
  assert.equal(c.runtimeStatus.activeSeconds, activeSeconds);
  assert.equal(c.runtimeStatus.trackingStatus, "active");
});

test("disk pressure arriving during capture rejects the whole display batch before staging", async () => {
  const { c } = await rig(2);
  let probes = 0, uploads = 0;
  c.refreshStorageBudget = async () => {
    if (++probes === 2) c.storageSnapshot.outboxBytes = 512 * 1024 ** 2;
  };
  c.initiateScreenshot = async () => { uploads++; };
  await c.captureAndUploadScreenshot();
  assert.equal(uploads, 0);
  assert.equal(vm.runInContext("rows('select * from pending_screenshots').length", c), 0);
});

test("the displayed storage warning includes the next whole batch, not just already queued bytes", async () => {
  const { c } = await rig(2);
  let probes = 0;
  c.refreshStorageBudget = async () => {
    if (++probes === 2) c.storageSnapshot.outboxBytes = 512 * 1024 ** 2 - 100;
  };
  await c.captureAndUploadScreenshot();
  assert.equal(c.currentStorageHealth().state, "paused");
  c.storageSnapshot.outboxBytes = 0;
  assert.equal(c.currentStorageHealth().state, "ok");
});

test("a changed owner during the final disk check cannot stage or upload another identity's image", async () => {
  const { c, change } = await rig(2);
  let probes = 0;
  c.refreshStorageBudget = async () => { if (++probes === 2) change("B"); };
  await c.captureAndUploadScreenshot();
  assert.equal(vm.runInContext("rows('select * from pending_screenshots').length", c), 0);
});

test("a previous account sessionless screenshot is retained instead of replayed under the next account", async () => {
  const { c, change } = await rig();
  c.currentSessionId = null;
  c.initiateScreenshot = async () => {
    throw Object.assign(new Error("offline"), { status: 503 });
  };
  await c.captureAndUploadScreenshot();
  assert.equal(
    vm.runInContext("rows('select * from pending_screenshots').length", c),
    1,
  );
  change("B");
  let sent = 0;
  c.initiateScreenshot = async () => {
    sent += 1;
  };
  await c.syncPendingQueuesOnce(true);
  assert.equal(sent, 0, "B must never send A's pixels");
  assert.equal(
    vm.runInContext(
      "rows(\"select * from pending_screenshots where status in ('pending','failed')\").length",
      c,
    ),
    1,
  );
});

test("a previous account heartbeat survives the next account and its 404 cleanup path", async () => {
  const { c, change } = await rig();
  c.enqueuePendingEvent({
    id: "old-heartbeat",
    method: "POST",
    endpoint: "/agent/sessions/A/heartbeat",
    payload: { active_seconds: 600 },
    idempotencyKey: "old-heartbeat",
  });
  change("B");
  let sent = 0;
  c.sendQueuedRequest = async () => {
    sent += 1;
    throw Object.assign(new Error("not owned"), { status: 404 });
  };
  moduleSource(c, "electron/services/pendingSyncPolicy.ts");
  await c.syncPendingQueuesOnce(true);
  assert.equal(sent, 0);
  assert.equal(
    vm.runInContext("rows('select * from pending_events').length", c),
    1,
  );
});

test("a multi-display batch cannot continue its network requests after an identity change", async () => {
  const { c, change, identity } = await rig(2);
  const sent: string[] = [];
  c.initiateScreenshot = async () => {
    sent.push(identity().employeeId);
    change("B");
  };
  await c.captureAndUploadScreenshot();
  assert.deepEqual(sent, ["A"]);
});

test("every acquired screenshot is durable before the first network request resolves", async () => {
  const { c } = await rig(2);
  const started = deferred<void>(),
    response = deferred<void>();
  c.initiateScreenshot = async () => {
    started.resolve();
    await response.promise;
  };
  const sending = c.captureAndUploadScreenshot();
  await started.promise;
  try {
    const rows = vm.runInContext(
      "rows('select file_path from pending_screenshots')",
      c,
    );
    assert.equal(rows.length, 2);
    assert(
      rows.every((row: { file_path: string }) => fs.existsSync(row.file_path)),
    );
  } finally {
    response.resolve();
    await sending;
  }
});

test("an immediate queue wakeup cannot upload a capture already being sent by the foreground batch", async () => {
  const { c } = await rig(2);
  const started = deferred<void>(), release = deferred<void>();
  let initiations = 0;
  c.initiateScreenshot = async () => {
    initiations++;
    if (initiations === 1) { started.resolve(); await release.promise; }
  };
  const sending = c.captureAndUploadScreenshot();
  await started.promise;
  try {
    await c.syncPendingQueuesOnce(true);
    assert.equal(initiations, 1, "the worker must leave both leased captures to their original sender");
    assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 2);
  } finally {
    release.resolve();
    await sending;
  }
  assert.equal(initiations, 2, "each display has exactly one initiation");
  assert.equal(c.inFlightScreenshotUploads.size, 0);
});

test("a failed direct capture releases its lease so the durable worker can recover it", async () => {
  const { c } = await rig();
  let initiations = 0;
  c.initiateScreenshot = async () => {
    if (++initiations === 1) throw Object.assign(new Error("offline"), { status: 503 });
  };
  await c.captureAndUploadScreenshot();
  assert.equal(c.inFlightScreenshotUploads.size, 0);
  assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 1);
  await c.syncPendingQueuesOnce(true);
  assert.equal(initiations, 2);
  assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 0);
});

test("a short disk write cannot acknowledge a snapshot that loses queued work on reopen", async () => {
  const c = (await databaseContext()) as vm.Context & Record<string, any>;
  c.fs = {
    ...fs,
    writeSync: (
      fd: number,
      buffer: Buffer,
      offset = 0,
      length = buffer.length - offset,
      position = null,
    ) => fs.writeSync(fd, buffer, offset, Math.min(length, 37), position),
  };
  c.enqueuePendingEvent({
    id: "must-survive",
    method: "POST",
    endpoint: "/agent/sessions/A/heartbeat",
    payload: {},
    idempotencyKey: "must-survive",
  });
  c.fs = fs;
  vm.runInContext("database = null", c);
  await c.initializeLocalDatabase();
  assert.equal(
    vm.runInContext("rows('select * from pending_events').length", c),
    1,
  );
});

test("legacy uncommitted database evidence is preserved when reopening the accepted snapshot", async () => {
  const c = (await databaseContext()) as vm.Context & Record<string, any>;
  const temporary = path.join(c.testDirectory, "offline.sqlite.tmp");
  fs.writeFileSync(temporary, Buffer.from("uncommitted-recovery-evidence"));
  evaluate(c, "database = null");
  await c.initializeLocalDatabase();
  const retained = fs
    .readdirSync(c.testDirectory)
    .find((name: string) => name.startsWith("offline.sqlite.uncommitted-"));
  assert.ok(retained);
  assert.equal(
    fs.readFileSync(path.join(c.testDirectory, retained), "utf8"),
    "uncommitted-recovery-evidence",
  );
});

test("a temporarily unreadable queued image remains retryable instead of being deleted", async () => {
  const { c } = await rig();
  c.initiateScreenshot = async () => {
    throw new Error("offline");
  };
  await c.captureAndUploadScreenshot();
  c.fs = {
    ...fs,
    readFileSync: (filename: string, ...args: any[]) => {
      if (String(filename).endsWith(".jpg"))
        throw Object.assign(new Error("temporarily locked"), {
          code: "EACCES",
        });
      return (fs.readFileSync as any)(filename, ...args);
    },
  };
  await c.syncPendingQueuesOnce(true);
  assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 1);
  assert.equal(
    vm.runInContext(
      "rows(\"select * from pending_screenshots where status='dead'\").length",
      c,
    ),
    0,
  );
});

test("a late paid-pause resume response cannot replace a newer account session", async () => {
  const reply = deferred<any>();
  const c = context({ resumePaidPause: () => reply.promise }) as vm.Context &
    Record<string, any>;
  moduleSource(c, "electron/services/dailyCounters.ts");
  functions(
    c,
    "currentTimezone",
    "localDateKey",
    "syncRuntimeFromSession",
    "resumeTracking",
  );
  c.runtimeStatus.trackingPaused = true;
  c.runtimeStatus.paidPauseEndsAt = "2026-09-10T12:15:00Z";
  const resuming = c.resumeTracking();
  c.enrollmentGeneration += 1;
  c.currentSessionId = "B";
  c.runtimeStatus.sessionStartedAt = "2026-09-10T12:00:00Z";
  reply.resolve({
    session: {
      id: "A",
      started_at: "2026-09-10T10:00:00Z",
      ended_at: null,
      status: "active",
      active_seconds: 600,
      idle_seconds: 0,
    },
    pause: null,
    workday: null,
  });
  await resuming;
  assert.equal(c.currentSessionId, "B");
});

for (const phase of ["upload", "complete"]) {
  test(`a multi-display capture stops after identity changes during ${phase}`, async () => {
    const { c, change } = await rig(2);
    const calls: string[] = [];
    c.initiateScreenshot = async (_metadata: unknown, ctx: any) => {
      calls.push(`initiate:${ctx.owner.employeeId}`);
    };
    c.uploadScreenshot = async (
      _id: string,
      _bytes: Buffer,
      _type: string,
      ctx: any,
    ) => {
      calls.push(`upload:${ctx.owner.employeeId}`);
      if (phase === "upload") change("B");
    };
    c.completeScreenshot = async (_metadata: unknown, ctx: any) => {
      calls.push(`complete:${ctx.owner.employeeId}`);
      change("B");
    };
    await c.captureAndUploadScreenshot();
    assert.deepEqual(
      calls,
      phase === "upload"
        ? ["initiate:A", "upload:A"]
        : ["initiate:A", "upload:A", "complete:A"],
    );
    assert.equal(
      vm.runInContext(
        "rows(\"select * from pending_screenshots where status='pending'\").length",
        c,
      ),
      2,
    );
  });
}

test("the original account can replay its retained work when it returns", async () => {
  const { c, change } = await rig();
  c.enqueuePendingEvent({
    id: "A-event",
    method: "POST",
    endpoint: "/agent/sessions/A/events",
    payload: {},
    idempotencyKey: "A-event",
  });
  change("B");
  assert.equal(c.getDuePendingEvents(25, { force: true }).length, 0);
  change("A");
  let token: string | null = null;
  c.sendQueuedRequest = async (
    _method: string,
    _endpoint: string,
    _payload: unknown,
    ctx: any,
  ) => {
    token = ctx.token;
    return {};
  };
  await c.syncPendingQueuesOnce(true);
  assert.equal(token, "token-A");
  assert.equal(
    vm.runInContext("rows('select * from pending_events').length", c),
    0,
  );
});

test("legacy records require server ownership proof and a late proof cannot reassign them", async () => {
  const { c, change } = await rig();
  const sessionId = randomUUID();
  c.enqueuePendingEvent({
    id: "legacy",
    owner: null,
    method: "POST",
    endpoint: `/agent/sessions/${sessionId}/events`,
    payload: {},
    idempotencyKey: "legacy",
  });
  moduleSource(c, "electron/services/legacySyncOwnership.ts");
  const reply = deferred<any>();
  c.resolveSyncOwnership = () => reply.promise;
  const ctx = c.captureSyncContext();
  const verifying = c.reconcileLegacySyncOwnership(ctx, () =>
    c.syncContextIsCurrent(ctx),
  );
  change("B");
  reply.resolve({ session_ids: [sessionId], screenshot_ids: [] });
  await verifying;
  assert.equal(
    vm.runInContext(
      "rows('select owner_key from pending_events')[0].owner_key",
      c,
    ),
    null,
  );
  c.resolveSyncOwnership = async () => ({
    session_ids: [],
    screenshot_ids: [],
  });
  await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(c.getDuePendingEvents(25, { force: true }).length, 0);
  change("A");
  c.resolveSyncOwnership = async () => ({
    session_ids: [sessionId],
    screenshot_ids: [],
  });
  await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(c.getDuePendingEvents(25, { force: true }).length, 1);
});

test("a legacy sessionless image without ownership proof remains preserved and unclaimed", async () => {
  const { c, change } = await rig();
  const id = randomUUID();
  c.enqueuePendingScreenshot({
    screenshotId: id,
    owner: null,
    metadata: { screenshotId: id, sessionId: null },
    filePath: "legacy.jpg",
  });
  moduleSource(c, "electron/services/legacySyncOwnership.ts");
  c.resolveSyncOwnership = async () => ({
    session_ids: [],
    screenshot_ids: [],
  });
  for (const employee of ["B", "A"]) {
    change(employee);
    await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
    assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 0);
  }
  assert.equal(
    vm.runInContext("rows('select * from pending_screenshots').length", c),
    1,
  );
});

test("legacy ownership scanning reaches owned work beyond an unprovable first page", async () => {
  const { c } = await rig();
  const own = randomUUID();
  for (let i = 0; i < 31; i++)
    c.enqueuePendingEvent({
      id: `legacy-${i}`,
      owner: null,
      method: "POST",
      endpoint: `/agent/sessions/${i === 30 ? own : randomUUID()}/events`,
      payload: {},
      idempotencyKey: `legacy-${i}`,
    });
  moduleSource(c, "electron/services/legacySyncOwnership.ts");
  c.resolveSyncOwnership = async (ids: string[]) => ({
    session_ids: ids.includes(own) ? [own] : [],
    screenshot_ids: [],
  });
  await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(c.getDuePendingEvents(25, { force: true }).length, 0);
  await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(c.getDuePendingEvents(25, { force: true })[0].id, "legacy-30");
});

test("an unverified 83-image archive backs off after a full scan without delaying current uploads", async () => {
  const { c } = await rig();
  for (let i = 0; i < 83; i++) {
    const id = randomUUID();
    c.enqueuePendingScreenshot({ screenshotId: id, owner: null,
      metadata: { screenshotId: id, sessionId: null }, filePath: "retained.jpg" });
  }
  moduleSource(c, "electron/services/legacySyncOwnership.ts");
  let lookups = 0;
  c.resolveSyncOwnership = async () => { lookups++; return { session_ids: [], screenshot_ids: [] }; };
  const context = c.captureSyncContext();
  for (let pass = 0; pass < 4; pass++) await c.reconcileLegacySyncOwnership(context, () => true);
  assert.equal(lookups, 3, "three bounded pages cover the archive; an unchanged archive must not spin forever");
  let delivered = 0;
  c.enqueuePendingEvent({ id: "current-work", method: "POST", endpoint: "/agent/sessions/A/events",
    payload: {}, idempotencyKey: "current-work" });
  c.sendQueuedRequest = async () => { delivered++; return {}; };
  await c.syncPendingQueuesOnce(false);
  assert.equal(delivered, 1);
  assert.equal(lookups, 3);
  assert.equal(c.trackingSyncSnapshot("device-A", null).retainedRecords, 83);
  await c.syncPendingQueuesOnce(true);
  assert.equal(lookups, 4, "an explicit sync can recheck without waiting for the cooldown");
});

test("ownership rechecks resume after five minutes and a changed sign-in bypasses the old cooldown", async () => {
  const { c, change } = await rig();
  const id = randomUUID();
  c.enqueuePendingScreenshot({ screenshotId: id, owner: null,
    metadata: { screenshotId: id, sessionId: null }, filePath: "retained.jpg" });
  moduleSource(c, "electron/services/legacySyncOwnership.ts");
  let lookups = 0;
  c.resolveSyncOwnership = async () => { lookups++; return { session_ids: [], screenshot_ids: [] }; };
  await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  c.setClock(c.now() + 299_999);
  await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(lookups, 1);
  c.setClock(c.now() + 1);
  await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(lookups, 2);
  change("B");
  await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(lookups, 3);
  assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 0);
  assert.equal(c.trackingSyncSnapshot("device-B", null).retainedRecords, 1);
});

test("ownership progress restarts a shrinking scan before its offset can strand later owned images", async () => {
  const { c } = await rig();
  const identifiers = Array.from({ length: 61 }, () => randomUUID());
  for (const id of identifiers) c.enqueuePendingScreenshot({ screenshotId: id, owner: null,
    metadata: { screenshotId: id, sessionId: null }, filePath: "retained.jpg" });
  const proved = new Set([identifiers[0], identifiers[30]]);
  moduleSource(c, "electron/services/legacySyncOwnership.ts");
  c.resolveSyncOwnership = async (_sessions: string[], shots: string[]) => ({
    session_ids: [], screenshot_ids: shots.filter((id) => proved.has(id)),
  });
  for (let pass = 0; pass < 4; pass++) await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 2);
  assert.equal(c.trackingSyncSnapshot("device-A", null).retainedRecords, 59);
});

test("a matching server reference cannot claim a contradictory local device or keep its scan spinning", async () => {
  const { c } = await rig();
  const id = randomUUID();
  c.createLocalTrackingSession({ sessionId: id, deviceId: "another-device",
    startedAt: new Date(c.now()).toISOString(), status: "active" });
  evaluate(c, "database.run('update local_sessions set owner_key = null'); persist();");
  moduleSource(c, "electron/services/legacySyncOwnership.ts");
  let lookups = 0;
  c.resolveSyncOwnership = async () => { lookups++; return { session_ids: [id], screenshot_ids: [] }; };
  for (let pass = 0; pass < 2; pass++) await c.reconcileLegacySyncOwnership(c.captureSyncContext(), () => true);
  assert.equal(lookups, 1, "only an actual binding counts as recovery progress");
  assert.equal(c.trackingSyncSnapshot("device-A", null).retainedRecords, 1);
  assert.equal(vm.runInContext("rows('select owner_key from local_sessions')[0].owner_key", c), null);
});

test("a delayed foreground segment remains bound to its original account", async () => {
  const { c, change } = await rig();
  functions(c, "uploadForegroundActivitySegment");
  const segment = {
    owner: owner("A"),
    sessionId: "A",
    startedAt: c.now() - 10000,
    lastObservedAt: c.now(),
    applicationName: "Synthetic test",
    processName: "test.exe",
    siteDomain: null,
  };
  change("B");
  let sent = 0;
  c.sendActivityEvent = async () => {
    sent += 1;
  };
  await c.uploadForegroundActivitySegment(segment, c.now());
  assert.equal(sent, 0);
  assert.equal(c.getDuePendingEvents(25, { force: true }).length, 0);
  assert.equal(c.trackingSyncSnapshot("device-B", null).retainedRecords, 1);
  change("A");
  assert.equal(c.getDuePendingEvents(25, { force: true }).length, 1);
});

test("a durable screenshot manifest restores its original owner after losing the queue insertion", async () => {
  const { c, change } = await rig();
  c.currentSessionId = null;
  c.initiateScreenshot = async () => {
    throw new Error("offline");
  };
  await c.captureAndUploadScreenshot();
  evaluate(
    c,
    "database.run('delete from pending_screenshots'); persist(); database = null;",
  );
  change("B");
  await c.initializeLocalDatabase();
  c.restoreScreenshotOutbox(c.getPendingScreenshotDirectory());
  assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 0);
  change("A");
  assert.equal(c.getDuePendingScreenshots(10, { force: true }).length, 1);
});

for (const fault of ["zero-write", "lying-write", "fsync"]) {
  test(`${fault} cannot replace the last good local snapshot or report a healthy save`, async () => {
    const c = (await databaseContext()) as vm.Context & Record<string, any>;
    c.enqueuePendingEvent({
      id: "accepted",
      method: "POST",
      endpoint: "/agent/sessions/A/events",
      payload: {},
      idempotencyKey: "accepted",
    });
    const target = path.join(c.testDirectory, "offline.sqlite"),
      before = fs.readFileSync(target);
    c.fs = {
      ...fs,
      ...(fault === "zero-write" ? { writeSync: () => 0 } : {}),
      ...(fault === "lying-write"
        ? { writeSync: (_fd: number, bytes: Buffer) => bytes.length }
        : {}),
      ...(fault === "fsync"
        ? {
            fsyncSync: () => {
              throw new Error("fault injection");
            },
          }
        : {}),
    };
    assert.throws(() =>
      c.enqueuePendingEvent({
        id: "unacknowledged",
        method: "POST",
        endpoint: "/agent/sessions/A/events",
        payload: {},
        idempotencyKey: "unacknowledged",
      }),
    );
    assert.deepEqual(fs.readFileSync(target), before);
    assert.equal(vm.runInContext("persistenceHealthy", c), false);
    c.fs = fs;
    c.enqueuePendingEvent({
      id: "unacknowledged",
      method: "POST",
      endpoint: "/agent/sessions/A/events",
      payload: {},
      idempotencyKey: "unacknowledged",
    });
    evaluate(c, "database = null");
    await c.initializeLocalDatabase();
    assert.equal(
      vm.runInContext("rows('select * from pending_events').length", c),
      2,
    );
  });
}
