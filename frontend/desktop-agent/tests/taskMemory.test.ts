import assert from "node:assert/strict";
import test from "node:test";
import { TaskMemory, type TaskMoment } from "../electron/services/taskMemory.ts";

const moment = (over: Partial<TaskMoment> = {}): TaskMoment => ({
  owner: "1|device",
  day: "2026-12-27",
  session: { taskId: null, startedBeforeLaunch: false },
  openTaskIds: ["poster", "logo"],
  ...over,
});
const chose = (taskId: string | null) => {
  const memory = new TaskMemory();
  memory.chosen("1|device", "2026-12-27", taskId);
  return memory;
};

test("a new session on the same day takes back the chosen task", () => {
  const memory = chose("poster");
  assert.equal(memory.next(moment({ session: null })), null);
  assert.deepEqual(memory.next(moment()), { taskId: "poster" });
  assert.equal(memory.next(moment({ session: { taskId: "poster", startedBeforeLaunch: false } })), null);
});

test("a task that is no longer open, and a session with another task, are left alone", () => {
  const memory = chose("poster");
  assert.equal(memory.next(moment({ openTaskIds: ["logo"] })), null);
  assert.equal(memory.next(moment({ session: { taskId: "logo", startedBeforeLaunch: false } })), null);
});

test("no task, a new day and another sign-in forget the choice", () => {
  const none = chose(null);
  assert.equal(none.next(moment()), null);
  assert.equal(none.offersLastTask("1|device", "2026-12-27"), false);

  const nextDay = chose("poster");
  assert.equal(nextDay.next(moment({ day: "2026-12-28" })), null);
  assert.equal(nextDay.offersLastTask("1|device", "2026-12-28"), true);
  assert.equal(nextDay.next(moment()), null, "going back does not bring it back");

  const other = chose("poster");
  assert.equal(other.next(moment({ owner: "2|device" })), null);
  const signedOut = chose("poster");
  assert.equal(signedOut.offersLastTask(null, "2026-12-27"), false);
  assert.equal(signedOut.next(moment()), null);
});

test("after a restart a session that outlived the app gives up its task once", () => {
  const survived = moment({ session: { taskId: "poster", startedBeforeLaunch: true } });
  const memory = new TaskMemory();
  assert.equal(memory.next(moment({ session: null })), null, "waits until the timer counts");
  assert.deepEqual(memory.next(survived), { taskId: null });
  assert.deepEqual(memory.next(survived), { taskId: null }, "until the switch succeeded");
  assert.equal(memory.next(moment()), null);
  assert.equal(memory.offersLastTask("1|device", "2026-12-27"), true);
  assert.equal(memory.next(survived), null, "and never again in this run");
});

test("a choice made after the restart is never cleared, and signing in is not a restart", () => {
  const survived = moment({ session: { taskId: "poster", startedBeforeLaunch: true } });
  assert.equal(chose("poster").next(survived), null);

  const memory = new TaskMemory();
  memory.offersLastTask("1|device", "2026-12-27");
  assert.equal(memory.next({ ...survived, owner: "2|device" }), null);
});

test("a session started in this run keeps its task", () => {
  const memory = new TaskMemory();
  assert.equal(memory.next(moment({ session: { taskId: "poster", startedBeforeLaunch: false } })), null);
});
