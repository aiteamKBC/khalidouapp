import assert from "node:assert/strict";
import test from "node:test";
import { installAcknowledgedNativeSeams } from "../../../e2e/fixtures/nativeSeamAcknowledgement.ts";

test("native-seam success does not require recovery or another installation", async () => {
  let installs = 0;
  await installAcknowledgedNativeSeams(async () => { installs++; }, async () => {
    assert.fail("successful acknowledgement must not enter recovery");
  });
  assert.equal(installs, 1);
});

test("lost native-seam acknowledgement requires observed completion and never repeats writes", async () => {
  let completed = false;
  let installs = 0;
  let reads = 0;
  await installAcknowledgedNativeSeams(async () => {
    installs++;
    completed = true;
    throw new Error("electronApplication.evaluate: Resulting promise was garbage collected.");
  }, async () => { reads++; return completed; });
  assert.equal(installs, 1);
  assert.equal(reads, 1);
});

test("native-seam failure before completion remains a failure", async () => {
  const failure = new Error("electronApplication.evaluate: Resulting promise was garbage collected.");
  let installs = 0;
  await assert.rejects(installAcknowledgedNativeSeams(async () => {
    installs++; throw failure;
  }, async () => false), error => error === failure);
  assert.equal(installs, 1);
});

test("application and assertion errors never enter native-seam recovery", async () => {
  const failure = new Error("Expected native dialog setup to finish");
  await assert.rejects(installAcknowledgedNativeSeams(async () => { throw failure; }, async () => {
    assert.fail("application errors must not be recovered");
  }), error => error === failure);
});

test("an unavailable completion read preserves the original native-seam failure", async () => {
  const failure = new Error("electronApplication.evaluate: Resulting promise was garbage collected.");
  await assert.rejects(installAcknowledgedNativeSeams(async () => { throw failure; }, async () => {
    throw new Error("execution context unavailable");
  }), error => error === failure);
});
