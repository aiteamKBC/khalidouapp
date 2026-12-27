import { test } from "node:test";
import assert from "node:assert/strict";
import { activitySentence } from "./model/activity.ts";

const say = (action: string, details: Record<string, unknown> = {}) =>
  activitySentence({ id: "1", action, actor: null, created_at: "2027-01-01T10:00:00Z", details });

test("changes name what they touched", () => {
  assert.equal(say("checklist_added", { title: "Write copy" }).en, "Added to the checklist: Write copy");
  assert.equal(say("attachment_added", { file_name: "brief.pdf" }).en, "Added a file: brief.pdf");
  assert.equal(say("blocked", { reason: "No access" }).ar, "تحديد المهمة كمتوقفة: No access");
  assert.equal(say("updated", { fields: ["title", "deadline"] }).en, "Changed: title, deadline");
});

test("one checklist action covers ticking, renaming and reordering", () => {
  assert.equal(say("checklist_changed", { title: "A", change: "ticked" }).en, "Ticked: A");
  assert.equal(say("checklist_changed", { title: "A", change: "unticked" }).en, "Unticked: A");
  assert.equal(say("checklist_changed", { title: "B", change: "renamed" }).en, "Renamed a checklist item: B");
  assert.equal(say("checklist_changed", { title: "A", change: "reordered" }).en, "Reordered the checklist: A");
});

test("an award names the person only when the answer does", () => {
  assert.equal(say("assigned", { employee: "Example Person", points: 12.5 }).en, "Gave the task to Example Person for 12.5 points");
  assert.equal(say("assigned").en, "Gave the task to its holder");
  assert.equal(say("points_changed", { points: 30 }).en, "Changed the agreed points to 30");
});

test("a move names what the column means, never a code", () => {
  assert.equal(say("moved", { from: "held", to: "working" }).en, "Moved to Being worked on");
  assert.equal(say("moved", { to: "in_progress" }).en, "Moved the card");
});

test("unknown actions and wrong details still read as words", () => {
  for (const sentence of [say("some_new_code", { x: 1 }), say("toString"), say("checklist_added", { title: 7 }), say("moved")]) {
    assert.match(sentence.en, /^[A-Z]/);
    assert.doesNotMatch(sentence.en, /_|undefined|object/);
    assert.match(sentence.ar, /[\u0600-\u06ff]/);
  }
});
