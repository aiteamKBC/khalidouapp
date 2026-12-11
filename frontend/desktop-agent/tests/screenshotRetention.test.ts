import assert from "node:assert/strict";
import test, { after } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import vm from "node:vm";
import { randomUUID } from "node:crypto";
import { createScreenshotRetention, type ScreenshotRetentionRow } from "../electron/services/screenshotRetention.ts";
import { databaseContext, cleanupTemporaryDirectories, functions, FIXED_NOW } from "./support/mainHarness.ts";

const NOW = Date.parse("2026-12-11T13:00:00Z");
const DAY = 86_400_000;
const directories: string[] = [];
after(async () => { cleanupTemporaryDirectories(); for (const directory of directories) await fs.rm(directory, { recursive: true, force: true }); });
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "khaliduo-expiry-test-")); directories.push(root);
  const current = path.join(root, "pending-screenshots"), legacy = path.join(root, "legacy");
  await fs.mkdir(current); await fs.mkdir(legacy);
  const rows: ScreenshotRetentionRow[] = [];
  const retained = new Set<string>();
  const cleaner = createScreenshotRetention({ directories: [current, legacy],
    readRows: (after, limit) => rows.filter((row) => row.rowId > after).slice(0, limit),
    retireRows: (ids) => { for (let i = rows.length - 1; i >= 0; i--) if (ids.includes(rows[i].screenshotId)) rows.splice(i, 1); return ids.length; },
    isInFlight: (id) => retained.has(id),
  });
  async function image(age: number, directory = current, queued = true) {
    const id = randomUUID(), file = path.join(directory, id + ".jpg");
    const metadata = { screenshotId: id, capturedAt: new Date(NOW - age).toISOString() };
    await fs.writeFile(file, "synthetic-image");
    await fs.writeFile(file + ".metadata.json", JSON.stringify({ version: 1, metadata }));
    if (queued) rows.push({ rowId: rows.length + 1, screenshotId: id, metadataJson: JSON.stringify(metadata), filePath: file });
    return { id, file };
  }
  return { root, current, legacy, rows, retained, cleaner, image };
}
async function exists(file: string) { return fs.stat(file).then(() => true, () => false); }

test("30-day expiry keeps the exact boundary and fresh evidence while removing old queued and legacy images", async () => {
  const f = await fixture();
  const old = await f.image(31 * DAY), boundary = await f.image(30 * DAY), fresh = await f.image(29 * DAY);
  const legacy = await f.image(45 * DAY, f.legacy, false);
  await fs.utimes(fresh.file, new Date(NOW - 90 * DAY), new Date(NOW - 90 * DAY));
  const report = await f.cleaner.run(NOW, true);
  assert.equal(report?.removed_screenshots, 2);
  assert.equal(report?.removed_queue_rows, 1);
  assert.equal(report?.complete, true);
  for (const file of [old.file, legacy.file]) { assert.equal(await exists(file), false); assert.equal(await exists(file + ".metadata.json"), false); }
  for (const file of [fresh.file, boundary.file]) assert.equal(await exists(file), true);
  assert.equal(f.rows.length, 2);
});

test("an unknown-owner image without metadata expires by its old file timestamp; unrelated files stay intact", async () => {
  const f = await fixture(), id = randomUUID(), file = path.join(f.current, id + ".jpg");
  await fs.writeFile(file, "synthetic-old-orphan");
  await fs.utimes(file, new Date(NOW - 31 * DAY), new Date(NOW - 31 * DAY));
  const unrelated = path.join(f.current, "identity.json"); await fs.writeFile(unrelated, "private-identity-fixture");
  const report = await f.cleaner.run(NOW, true);
  assert.equal(report?.removed_screenshots, 1);
  assert.equal(await exists(file), false);
  assert.equal(await fs.readFile(unrelated, "utf8"), "private-identity-fixture");
});

test("an untrusted clock cannot expire records; in-flight files are retained for a later sweep", async () => {
  const f = await fixture(), old = await f.image(31 * DAY);
  assert.equal(await f.cleaner.run(NOW, false), null);
  assert.equal(await exists(old.file), true);
  f.retained.add(old.id);
  assert.equal((await f.cleaner.run(NOW, true))?.removed_screenshots, 0);
  assert.equal(f.rows.length, 1);
  f.retained.clear();
  assert.equal((await f.cleaner.run(NOW, true))?.removed_screenshots, 1);
});

test("a directory junction cannot redirect image expiry outside the owned folder", async () => {
  const f = await fixture(), outside = path.join(f.root, "outside"), linked = path.join(f.root, "linked");
  await fs.mkdir(outside);
  const id = randomUUID(), file = path.join(outside, id + ".jpg");
  await fs.writeFile(file, "must-stay"); await fs.utimes(file, new Date(NOW - 99 * DAY), new Date(NOW - 99 * DAY));
  await fs.symlink(outside, linked, process.platform === "win32" ? "junction" : "dir");
  const cleaner = createScreenshotRetention({ directories: [linked], readRows: () => [], retireRows: () => 0, isInFlight: () => false });
  assert.equal((await cleaner.run(NOW, true))?.failures, 1);
  assert.equal(await fs.readFile(file, "utf8"), "must-stay");
});

test("failed file removal preserves its queue row and retries without touching time evidence", async () => {
  const f = await fixture(), old = await f.image(31 * DAY);
  const unlink = fs.unlink;
  fs.unlink = async (file) => { if (String(file) === old.file) throw Object.assign(new Error("locked"), { code: "EPERM" }); return unlink(file); };
  try { const report = await f.cleaner.run(NOW, true); assert.equal(report?.failures, 1); assert.equal(report?.complete, false); assert.equal(f.rows.length, 1); }
  finally { fs.unlink = unlink; }
  assert.equal((await f.cleaner.run(NOW, true))?.removed_queue_rows, 1);
});

test("global image expiry removes old previous-account and unowned rows without altering work tables", async () => {
  const c = await databaseContext() as any;
  const root = path.join(c.testDirectory, "pending-screenshots"); await fs.mkdir(root);
  for (const owner of [null, { companyId: "other-company", employeeId: "other-employee", deviceId: "other-device" }]) {
    const id = randomUUID(), file = path.join(root, id + ".jpg"); await fs.writeFile(file, "old");
    c.enqueuePendingScreenshot({ owner, screenshotId: id, metadata: { capturedAt: new Date(NOW - 31 * DAY).toISOString() }, filePath: file });
  }
  c.enqueuePendingEvent({ id: "keep-time", method: "POST", endpoint: "/agent/sessions/A/heartbeat", payload: { active_seconds: 120 }, idempotencyKey: "keep-time" });
  c.createLocalTrackingSession({ sessionId: "keep-local", deviceId: "device", startedAt: new Date(NOW).toISOString(), status: "active" });
  const tables = ["pending_events", "local_sessions", "local_session_events", "device_identity", "application_settings", "sync_state"];
  const snapshots = () => tables.map((table) => JSON.stringify(vm.runInContext(`rows('select * from ${table}')`, c)));
  const before = snapshots();
  const cleaner = createScreenshotRetention({ directories: [root], readRows: c.screenshotRetentionRows, retireRows: c.retireExpiredScreenshotRows, isInFlight: () => false });
  assert.equal((await cleaner.run(NOW, true))?.removed_queue_rows, 2);
  assert.equal(vm.runInContext("rows('select * from pending_screenshots').length", c), 0);
  assert.deepEqual(snapshots(), before);
  vm.runInContext("database = null", c); await c.initializeLocalDatabase();
  assert.equal(vm.runInContext("rows('select * from pending_screenshots').length", c), 0);
  assert.deepEqual(snapshots(), before);
});

test("main-process maintenance performs real expiry after server calibration and defers a skewed Windows clock", async () => {
  const c = await databaseContext() as any;
  const directory = path.join(c.testDirectory, "pending-screenshots"); await fs.mkdir(directory);
  const id = randomUUID(), file = path.join(directory, id + ".jpg"); await fs.writeFile(file, "old");
  c.enqueuePendingScreenshot({ owner: null, screenshotId: id, metadata: { capturedAt: new Date(FIXED_NOW - 31 * DAY).toISOString() }, filePath: file });
  Object.assign(c, { createScreenshotRetention, screenshotRetention: null, screenshotRetentionCheck: null,
    lastScreenshotRetentionAt: -Infinity, getPendingScreenshotDirectory: () => directory });
  functions(c, "maintainScreenshotRetention");
  c.trackingClockSynchronized = () => false;
  await c.maintainScreenshotRetention(); assert.equal(await exists(file), true);
  c.trackingClockSynchronized = () => true;
  c.setClock(FIXED_NOW + 60 * DAY); c.trackingNowMs = () => FIXED_NOW;
  await c.maintainScreenshotRetention(); assert.equal(await exists(file), true);
  c.setClock(FIXED_NOW);
  await c.maintainScreenshotRetention();
  assert.equal(await exists(file), false);
  assert.equal(c.screenshotCleanupReport.removed_queue_rows, 1);
  assert.equal(c.screenshotCleanupReport.retention_days, 30);
});
