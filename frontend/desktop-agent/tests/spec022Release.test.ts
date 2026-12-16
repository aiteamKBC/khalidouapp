import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the tracker version is 2.0.24 in package.json and the lock file", () => {
  const pkg = JSON.parse(read("../package.json"));
  const lock = JSON.parse(read("../package-lock.json"));
  assert.equal(pkg.version, "2.0.24");
  assert.equal(lock.version, "2.0.24");
  assert.equal(lock.packages[""].version, "2.0.24");
});

test("every idle prompt goes through the exam hold; idle rules are not changed", () => {
  const main = read("../electron/main.ts");
  // The old direct pattern (attention + forced foreground + overlay) is gone...
  assert.doesNotMatch(
    main,
    /setIdleAlertAttention\(true\);\s*showMainWindow\(\{ forceForeground: true, centerOnPointerDisplay: true \}\);\s*mainWindow\?\.webContents\.send\("agent:idle-alert", runtimeStatus\.lastIdleAlert\)/,
  );
  // ...and the four prompts use presentIdleAlert().
  assert.equal(main.match(/^\s*presentIdleAlert\(\);$/gm)?.length, 5);
  assert.match(main, /if \(heartbeatAsksForExamHoldPoll\(result\)\) void examHold\.poll\(\);/);
});

test("spec 022 IPC channels exist in main and preload", () => {
  const main = read("../electron/main.ts");
  const preload = read("../electron/preload.ts");
  for (const channel of [
    "agent:assessments-summary",
    "agent:assessments-catalogue",
    "agent:assessments-request-exam",
    "agent:assessments-cancel-request",
    "agent:open-exam-window",
    "agent:profile",
    "agent:profile-update",
    "agent:profile-correction",
    "agent:jd-get",
    "agent:jd-approve",
    "agent:jd-request-changes",
    "agent:jd-request-edit",
    "agent:jd-save-pdf",
    "agent:open-portal-assessments",
  ]) {
    assert.ok(main.includes(`ipcMain.handle("${channel}"`), channel);
    assert.ok(preload.includes(`"${channel}"`), channel);
  }
  assert.ok(main.includes('"agent:exam-window-state"'));
  assert.ok(preload.includes('"agent:exam-window-state"'));
  // The device token and window key never reach the renderer.
  assert.doesNotMatch(preload, /token|windowKey|window_key/i);
});
