import { test } from "node:test";
import assert from "node:assert/strict";
import { activitySentence } from "./model/activity.ts";
import type { Column } from "./model/types.ts";

const COLUMNS: Column[] = [{ id: "c-7", name: { en: "Building", ar: "" }, meaning: "working" }];
const say = (action: string, details: Record<string, unknown> = {}) =>
  activitySentence({ id: "1", action, actor: null, created_at: "2027-01-01T10:00:00Z", details }, COLUMNS);

test("changes name what they touched", () => {
  assert.equal(say("checklist_item_added", { item: "Write copy" }).en, "Added to the checklist: Write copy");
  assert.equal(say("attachment_added", { file_name: "brief.pdf" }).en, "Added a file: brief.pdf");
  assert.equal(say("task_blocked", { reason: "No access" }).ar, "تحديد المهمة كمتوقفة: No access");
});

test("one checklist action covers ticking, renaming and reordering", () => {
  assert.equal(say("checklist_item_completed", { item: "A", completed: true }).en, "Ticked: A");
  assert.equal(say("checklist_item_completed", { item: "A", completed: false }).en, "Unticked: A");
  assert.equal(say("checklist_item_completed", { item: "A", title: "B" }).en, "Renamed a checklist item: B");
  assert.equal(say("checklist_item_completed", { item: "A", position: 0 }).en, "Reordered the checklist: A");
});

test("a move names the column, or the meaning, never the code", () => {
  assert.deepEqual(say("stage_changed", { to: "c-7" }), { en: "Moved to Building", ar: "نقل إلى Building" });
  assert.equal(say("stage_changed", { to: "working" }).en, "Moved to Being worked on");
  assert.equal(say("stage_changed", { to: "in_progress" }).en, "Moved the card");
});

test("unknown actions and wrong details still read as words", () => {
  for (const sentence of [say("some_new_code", { x: 1 }), say("checklist_item_added", { item: 7 }), say("moved")]) {
    assert.match(sentence.en, /^[A-Z]/);
    assert.doesNotMatch(sentence.en, /_|undefined|object/);
    assert.match(sentence.ar, /[\u0600-\u06ff]/);
  }
});
