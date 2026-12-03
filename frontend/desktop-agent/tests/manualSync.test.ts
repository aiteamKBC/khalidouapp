import assert from "node:assert/strict";
import test from "node:test";
import { requestManualSync } from "../src/manualSync.ts";
import { OperationTimeoutError } from "../src/promiseTimeout.ts";

test("a long upload returns live progress without cancelling the pending sync", async () => {
  let finish!: () => void;
  let completed = false;
  const upload = new Promise<void>((resolve) => { finish = resolve; });
  const result = await requestManualSync({
    sync: () => upload.then(() => { completed = true; }),
    status: async () => ({ pendingScreenshots: 150, recording: true }),
    timeoutMs: 10,
  });
  assert.equal(result.continuing, true);
  assert.equal(result.status.pendingScreenshots, 150);
  assert.equal(result.status.recording, true);
  assert.equal(completed, false);
  finish();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(completed, true, "the original upload still finishes in the background");
});

test("a completed sync returns the fresh runtime status", async () => {
  const result = await requestManualSync({
    sync: async () => undefined,
    status: async () => ({ pendingScreenshots: 0 }),
    timeoutMs: 50,
  });
  assert.deepEqual(result, { continuing: false, status: { pendingScreenshots: 0 } });
});

test("an actual sync failure stays a failure", async () => {
  const failure = new Error("Local storage is unavailable");
  await assert.rejects(requestManualSync({
    sync: async () => { throw failure; },
    status: async () => ({ recording: false }),
    timeoutMs: 50,
  }), (error) => error === failure);
});

test("a stalled runtime cannot be reported as a continuing upload", async () => {
  await assert.rejects(requestManualSync({
    sync: () => new Promise(() => undefined),
    status: () => new Promise(() => undefined),
    timeoutMs: 10,
    statusTimeoutMs: 10,
  }), OperationTimeoutError);
});

test("a late sync rejection after the UI deadline remains handled", async () => {
  let fail!: (reason: Error) => void;
  const upload = new Promise<void>((_, reject) => { fail = reject; });
  await requestManualSync({ sync: () => upload, status: async () => ({}), timeoutMs: 10 });
  fail(new Error("Later upload failure"));
  await new Promise<void>((resolve) => setImmediate(resolve));
});
