import assert from "node:assert/strict";
import test from "node:test";
import {
  currentWork,
  linkedWork,
  meetingLabel,
  rowLabel,
  screenshotLabel,
  workLabel,
} from "./task-label.ts";

const house = { taskId: "t1", taskName: "Draw the poster", projectName: "Design" };
/** From before the houses: the task still has its name, and no house. */
const old = { taskId: "t2", taskName: "Old task", projectName: null };
const none = { taskId: null, taskName: "No task", projectName: null };

test("a house task names its house; an old task has only its own name", () => {
  assert.equal(workLabel(house), "Draw the poster, Design");
  assert.equal(workLabel(house, "ar"), "Draw the poster، Design");
  assert.equal(workLabel(old), "Old task");
  assert.equal(workLabel({ projectName: "Website" }), "Website");
});

test("without the server's names nothing is added", () => {
  assert.equal(workLabel({}), undefined);
  assert.equal(rowLabel({ type: "idle" }), undefined);
  assert.deepEqual(linkedWork({}), { task: undefined, house: undefined });
});

test("no task is translated, but a task that happens to have that name is not", () => {
  assert.equal(workLabel(none), "No task");
  assert.equal(workLabel(none, "ar"), "دون مهمة");
  assert.equal(workLabel({ ...house, taskName: "No task" }, "ar"), "No task، Design");
  assert.equal(linkedWork({ taskId: "t1", taskName: "No task" }, "ar").task, "No task");
  assert.equal(meetingLabel({ ...house, taskName: "No task" }, "ar"), "Design · No task");
});

test("no task never hides that a row is idle", () => {
  assert.equal(rowLabel({ ...none, type: "worked" }), "No task");
  assert.equal(rowLabel({ ...none, type: "idle" }), undefined);
  assert.equal(rowLabel({ ...house, type: "idle" }), "Draw the poster, Design");
});

test("live activity takes the task and the house from the server's names", () => {
  assert.deepEqual(linkedWork({ taskId: "t1", taskName: "Draw the poster", houseName: "Design" }), {
    task: "Draw the poster",
    house: "Design",
  });
  assert.deepEqual(linkedWork({ taskId: "t2", taskName: "Old task", houseName: null }), {
    task: "Old task",
    house: undefined,
  });
  assert.deepEqual(linkedWork(none), { task: "No task", house: undefined });
  assert.deepEqual(linkedWork(none, "ar"), { task: "دون مهمة", house: undefined });
});

test("a screenshot says its house and task, its old task, or no task", () => {
  assert.equal(
    screenshotLabel({ taskId: "t1", taskName: "Draw the poster", houseName: "Design" }),
    "Design - Draw the poster",
  );
  assert.equal(screenshotLabel({ taskId: "t2", taskName: "Old task" }), "Old task");
  assert.equal(screenshotLabel(none), "No task");
  assert.equal(screenshotLabel(none, "ar"), "دون مهمة");
  assert.equal(screenshotLabel({}), "No task");
});

test("a meeting says its house and task, its old task, or no task", () => {
  assert.equal(meetingLabel(house), "Design · Draw the poster");
  assert.equal(meetingLabel(old), "Old task");
  assert.equal(meetingLabel(none), "No task");
  assert.equal(meetingLabel(none, "ar"), "دون مهمة");
  assert.equal(meetingLabel({}), "No task");
});

test("the tracker page says what is being worked on now, or no task", () => {
  const past = { ...house, isCurrent: false };
  assert.equal(currentWork([past, { ...old, isCurrent: true }]), "Old task");
  assert.equal(currentWork([{ ...house, isCurrent: true }]), "Draw the poster, Design");
  assert.equal(currentWork([past, { ...none, isCurrent: true }]), "No task");
  assert.equal(currentWork([past]), "No task");
  assert.equal(currentWork([], "ar"), "دون مهمة");
});
