import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MIB, screenshotStorageHealth, updateDownloadFits } from "../electron/services/storageBudget.ts";
import { readStorageSnapshot } from "../electron/services/storageMonitor.ts";

test("disk reserve admits normal batches and stops images before work-record space", () => {
  const disk = { freeBytes: 2048 * MIB, outboxBytes: 0, databaseBytes: MIB, checked: true };
  assert.equal(screenshotStorageHealth(disk, 16 * MIB).state, "ok");
  assert.equal(screenshotStorageHealth({ ...disk, freeBytes: 700 * MIB }).state, "warning");
  assert.equal(screenshotStorageHealth({ ...disk, freeBytes: 520 * MIB }, 16 * MIB).state, "paused");
  assert.equal(screenshotStorageHealth({ ...disk, freeBytes: 0 }).state, "paused");
  // Large atomic DB snapshots require a larger reserve than the default.
  assert.equal(screenshotStorageHealth({ ...disk, freeBytes: 800 * MIB, databaseBytes: 400 * MIB }).state, "paused");
  assert.equal(screenshotStorageHealth({ ...disk, freeBytes: null }).state, "unavailable");
});

test("offline backlog is retained; the entire display batch must fit before staging", () => {
  const disk = { freeBytes: 2048 * MIB, outboxBytes: 500 * MIB, databaseBytes: MIB, checked: true };
  assert.equal(screenshotStorageHealth(disk, 12 * MIB).state, "ok");
  assert.equal(screenshotStorageHealth(disk, 13 * MIB).state, "paused");
  assert.equal(disk.outboxBytes, 500 * MIB);
  assert.equal(screenshotStorageHealth({ ...disk, outboxBytes: 10 * MIB }).state, "ok");
});

test("read-only storage inspection counts partial files and leaves all evidence intact", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "khaliduo-storage-test-"));
  try {
    const outbox = path.join(root, "pending-screenshots");
    await fs.mkdir(outbox);
    await fs.writeFile(path.join(root, "offline.sqlite"), Buffer.alloc(100));
    await fs.writeFile(path.join(outbox, "pending.jpg"), Buffer.alloc(200));
    await fs.writeFile(path.join(outbox, "pending.jpg.tmp"), Buffer.alloc(50));
    const snapshot = await readStorageSnapshot(root, outbox);
    assert.equal(snapshot.checked, true);
    assert.equal(snapshot.databaseBytes, 100);
    assert.equal(snapshot.outboxBytes, 250);
    assert.deepEqual((await fs.readdir(outbox)).sort(), ["pending.jpg", "pending.jpg.tmp"]);
    assert.equal((await readStorageSnapshot(path.join(root, "missing"), outbox)).checked, false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("update download reserves installation and tracking space", () => {
  assert.equal(updateDownloadFits(800 * MIB, 120 * MIB), false);
  assert.equal(updateDownloadFits(1024 * MIB, 120 * MIB), true);
  assert.equal(updateDownloadFits(1500 * MIB, 400 * MIB), false);
  assert.equal(updateDownloadFits(NaN, 120 * MIB), false);
});
