import test from "node:test";
import assert from "node:assert/strict";
import { mapTaskTimeMetrics, sumTaskTime } from "./task-time-metrics.ts";
import { formatDurationSeconds } from "./format.ts";

test("task metrics preserve two thirty-second tasks as exactly one minute", () => {
  const rows = mapTaskTimeMetrics([
    { task_id: "a", active_seconds: 30, idle_seconds: 0 },
    { task_id: "b", active_seconds: 30, idle_seconds: 0 },
  ]);
  assert.equal(rows[0].activeSeconds, 30);
  assert.deepEqual(sumTaskTime(rows, ["a", "b"]), {
    activeSeconds: 60,
    idleSeconds: 0,
    totalSeconds: 60,
  });
  assert.equal(formatDurationSeconds(sumTaskTime(rows, ["a", "b"]).totalSeconds), "1m");
});

test("task metric aggregation keeps a one-second task and scopes duplicate selections once", () => {
  const rows = mapTaskTimeMetrics([
    { task_id: "a", active_seconds: 1, idle_seconds: 0 },
    { task_id: "b", active_seconds: 600, idle_seconds: 600 },
  ]);
  assert.deepEqual(sumTaskTime(rows, ["a", "a"]), {
    activeSeconds: 1,
    idleSeconds: 0,
    totalSeconds: 1,
  });
  assert.equal(formatDurationSeconds(sumTaskTime(rows, ["a"]).totalSeconds), "1s");
  assert.deepEqual(sumTaskTime(rows, []), { activeSeconds: 0, idleSeconds: 0, totalSeconds: 0 });
});
