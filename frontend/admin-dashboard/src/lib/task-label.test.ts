import assert from "node:assert/strict";
import test from "node:test";
import { linkedWork, rowLabel, workLabel } from "./task-label.ts";

const house = { taskId: "t1", taskName: "Draw the poster", projectName: "Design" };
const old = { taskId: "t2", projectId: "p1", taskName: "Old task", projectName: "Website" };
const none = { taskName: "No task" };

test("a house task names its house; an old task reads as before", () => {
  assert.equal(workLabel(house), "Draw the poster, Design");
  assert.equal(workLabel(house, "ar"), "Draw the poster، Design");
  assert.equal(workLabel(old), "Old task");
  assert.equal(workLabel({ projectId: "p1", projectName: "Website" }), "Website");
});

test("without the server's names nothing is added", () => {
  assert.equal(workLabel({}), undefined);
  assert.equal(rowLabel({ type: "idle" }), undefined);
  assert.deepEqual(linkedWork(undefined, {}), { task: undefined, project: undefined });
});

test("no task is translated, but a task that happens to have that name is not", () => {
  assert.equal(workLabel(none), "No task");
  assert.equal(workLabel(none, "ar"), "دون مهمة");
  assert.equal(workLabel({ ...house, taskName: "No task" }, "ar"), "No task، Design");
  assert.equal(linkedWork(undefined, { taskId: "t1", taskName: "No task" }, "ar").task, "No task");
});

test("no task never hides that a row is idle", () => {
  assert.equal(rowLabel({ ...none, type: "worked" }), "No task");
  assert.equal(rowLabel({ ...none, type: "idle" }), undefined);
  assert.equal(rowLabel({ ...house, type: "idle" }), "Draw the poster, Design");
});

test("a session or screenshot uses the task list first, then the server's names", () => {
  const known = { name: "Old task", projectName: "Website" };
  assert.deepEqual(linkedWork(known, { taskId: "t2" }), { task: "Old task", project: "Website" });
  assert.deepEqual(
    linkedWork(undefined, { taskId: "t1", taskName: "Draw the poster", houseName: "Design" }),
    { task: "Draw the poster", project: "Design" },
  );
  assert.deepEqual(linkedWork(undefined, none, "ar"), { task: "دون مهمة", project: undefined });
});
