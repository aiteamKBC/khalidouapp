import assert from "node:assert/strict";
import test, { after } from "node:test";
import initSqlJs from "sql.js";
import {
  databaseContext,
  cleanupTemporaryDirectories,
} from "./support/mainHarness.ts";

after(cleanupTemporaryDirectories);

test("repeated queue health reads leave the SQLite WASM stack unchanged", async () => {
  const SQL = await initSqlJs() as Awaited<ReturnType<typeof initSqlJs>> & { stackSave(): number };
  const c = await databaseContext();
  c.enqueuePendingEvent({
    id: "retained-event", method: "POST", endpoint: "/agent/sessions/A/heartbeat",
    payload: { active_seconds: 60 }, idempotencyKey: "retained-event",
  });
  const stackBefore = SQL.stackSave();
  for (let read = 0; read < 1000; read++) {
    const health = c.trackingSyncSnapshot("device", null);
    assert.equal(health.databaseReady, true);
    assert.equal(health.pendingEvents, 1);
  }
  assert.equal(SQL.stackSave(), stackBefore, "status polling must not exhaust the WASM stack over time");
  assert.equal(c.getDuePendingEvents(25, { force: true })[0].id, "retained-event");
});

test("failed reads release their statements and preserve later bound row values", async () => {
  const SQL = await initSqlJs() as Awaited<ReturnType<typeof initSqlJs>> & { stackSave(): number };
  const c = await databaseContext();
  const stackBefore = SQL.stackSave();
  for (let read = 0; read < 1000; read++) {
    assert.throws(() => c.rows("select abs(-9223372036854775808)"), /integer overflow/);
  }
  assert.equal(SQL.stackSave(), stackBefore, "failed reads must not accumulate stack allocations either");
  assert.deepEqual(JSON.parse(JSON.stringify(c.rows(
    "select ? as label, ? as seconds, ? as missing", ["عمل محفوظ", 42, null],
  ))), [{ label: "عمل محفوظ", seconds: 42, missing: null }]);
  assert.equal(c.trackingSyncSnapshot("device", null).databaseReady, true);
});
