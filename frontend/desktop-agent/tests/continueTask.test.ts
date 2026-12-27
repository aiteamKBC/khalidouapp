import assert from "node:assert/strict";
import test from "node:test";
import { continueOffer, workName } from "../src/continueTask.ts";

type Status = Parameters<typeof continueOffer>[0];
const last = { id: "poster", title: "Poster", house: { en: "Design", ar: "التصميم" } };
const status = (over: Partial<Status> = {}): Status => ({
  auctionHouses: true,
  continueTask: last,
  selectedTask: null,
  trackingStatus: "active",
  trackingPaused: false,
  tasks: [{ id: "poster", stage: "assigned" }] as Status["tasks"],
  ...over,
});

test("the last task is offered only while the timer counts with nothing selected", () => {
  assert.equal(continueOffer(status()), last);
  assert.equal(continueOffer(status({ auctionHouses: false })), null);
  assert.equal(continueOffer(status({ trackingPaused: true })), null);
  assert.equal(continueOffer(status({ trackingStatus: "idle" })), null);
  assert.equal(continueOffer(status({ selectedTask: status().tasks[0] })), null);
  assert.equal(continueOffer(status({ tasks: [] })), null);
  assert.equal(
    continueOffer(status({ tasks: [{ id: "poster", stage: "ready_for_review" }] as Status["tasks"] })),
    null,
  );
});

test("house work names its house, old work reads as before", () => {
  assert.equal(workName({ task_id: "t", task_name: "Poster", project_name: "Design" }, "None", ","), "Poster, Design");
  assert.equal(workName({ task_id: "t", project_id: "p", task_name: "Old", project_name: "Web" }, "None", ","), "Old");
  assert.equal(workName({ task_name: "No task" }, "دون مهمة", "،"), "دون مهمة");
  assert.equal(workName({}, "None", ","), null);
});
