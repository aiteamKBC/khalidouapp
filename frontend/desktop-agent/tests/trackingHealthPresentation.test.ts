import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { TrackingHealthMonitor } from "../electron/services/trackingHealth.ts";
import { unconfirmedTrackingHealth } from "../src/trackingHealthPresentation.ts";

test("a stale runtime cannot keep a green recording or synced badge", () => {
  const now = Date.parse("2026-11-27T12:00:00Z");
  const healthy = new TrackingHealthMonitor().sample({
    identityKey: "device:1", enrolled: true, trackingExpected: true,
    trackingPaused: false, trackingStatus: "active", hasTrackingSession: true,
    lastTrackingTickAgeMs: 1000, connectionStatus: "online",
    lastSuccessfulSyncAt: new Date(now).toISOString(),
    sync: { databaseReady: true, pendingEvents: 0, pendingScreenshots: 0,
      pendingSessions: 0, oldestPendingAt: null, localCheckpointAt: null },
  }, now, 0);
  const stale = unconfirmedTrackingHealth(healthy);
  assert.equal(stale.tracking.state, "interrupted");
  assert.equal(stale.sync.state, "checking");
  assert.equal(stale.lastServerContactAt, healthy.lastServerContactAt);
  assert.equal(healthy.tracking.state, "recording", "the previous confirmed snapshot stays intact");
});

test("the status panel shows current confirmation and the old-record review separately", () => {
  const filename = new URL("../src/ui/shell/TrackingHealthPanel.tsx", import.meta.url);
  const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    fileName: filename.pathname,
  }).outputText;
  const require = createRequire(import.meta.url);
  const module = { exports: {} as { TrackingHealthPanel: (props: unknown) => Parameters<typeof renderToStaticMarkup>[0] } };
  vm.runInNewContext(compiled, {
    exports: module.exports, module,
    require: (name: string) => name.endsWith(".css") ? {} : require(name),
  });
  const now = Date.parse("2026-11-27T12:00:00Z");
  const health = new TrackingHealthMonitor().sample({
    identityKey: "device:1", enrolled: true, trackingExpected: true,
    trackingPaused: false, trackingStatus: "active", hasTrackingSession: true,
    lastTrackingTickAgeMs: 1000, connectionStatus: "online",
    lastSuccessfulSyncAt: new Date(now).toISOString(),
    sync: { databaseReady: true, pendingEvents: 0, pendingScreenshots: 0,
      pendingSessions: 0, oldestPendingAt: null, localCheckpointAt: null, retainedRecords: 83 },
  }, now, 0);
  const html = renderToStaticMarkup(module.exports.TrackingHealthPanel({
    health, syncing: false, error: null, onSync: () => {},
  }));
  assert.match(html, /Current work up to date/);
  assert.match(html, /83 earlier device records need review/);
  assert.match(html, /<details[^>]*aria-label="Earlier device records"/);
  assert.match(html, /stay on this device for review/);
  assert.doesNotMatch(html, /83 screenshots waiting to upload/);
});
