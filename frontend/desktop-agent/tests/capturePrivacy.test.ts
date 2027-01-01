import assert from "node:assert/strict";
import test from "node:test";
import { context, functions } from "./support/mainHarness.ts";

test("a stale response cannot restore screenshots after the owner switches them off", () => {
  const c = context({runtimeStatus:{enrolled:true},isSigningOut:false});
  functions(c,"screenshotCaptureBlockReason");
  c.applyCaptureConfig({screenshot_enabled:false,capture_revision:"rev2"},2);
  c.applyCaptureConfig({screenshot_enabled:true,capture_revision:"rev1"},1);
  assert.equal(c.trackingConfig.capture_revision, "rev2");
  assert.equal(c.screenshotCaptureBlockReason(), "capture_disabled");
  c.applyCaptureConfig({screenshot_enabled:true,capture_revision:"rev3"},3);
  c.captureLeaseUntil = 0;
  assert.equal(c.screenshotCaptureBlockReason(), "capture_disabled");
  c.resetCapturePolicy();
  assert.equal(c.trackingConfig.capture_revision, null);
  assert.equal(c.trackingConfig.screenshot_enabled,false);
});
