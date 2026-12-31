import { test } from "node:test";
import assert from "node:assert/strict";
import { activitySentence } from "./model/activity.ts";

const say = (action: string, details: Record<string, unknown> = {}) =>
  activitySentence({ id: "1", action, actor: null, created_at: "2027-01-01T10:00:00Z", details });

test("changes name what they touched", () => {
  assert.equal(
    say("checklist_added", { title: "Write copy" }).en,
    "Added to the checklist: Write copy",
  );
  assert.equal(say("attachment_added", { file_name: "brief.pdf" }).en, "Added a file: brief.pdf");
  assert.equal(say("blocked", { reason: "No access" }).ar, "تحديد المهمة كمتوقفة: No access");
  assert.equal(say("updated", { fields: ["title", "deadline"] }).en, "Changed: title, deadline");
  assert.equal(
    say("updated", { fields: ["rules"], reason: "New client" }).en,
    "Changed: rules. Reason: New client",
  );
});

test("one checklist action covers ticking, renaming and reordering", () => {
  assert.equal(say("checklist_changed", { title: "A", change: "ticked" }).en, "Ticked: A");
  assert.equal(say("checklist_changed", { title: "A", change: "unticked" }).en, "Unticked: A");
  assert.equal(
    say("checklist_changed", { title: "B", change: "renamed" }).en,
    "Renamed a checklist item: B",
  );
  assert.equal(
    say("checklist_changed", { title: "A", change: "reordered" }).en,
    "Reordered the checklist: A",
  );
});

test("an award names the person only when the answer does", () => {
  assert.equal(
    say("assigned", { employee: "Example Person", points: 12.5 }).en,
    "Gave the task to Example Person for 12.5 points",
  );
  assert.equal(say("assigned").en, "Gave the task to its holder");
  assert.equal(say("points_changed", { points: 30 }).en, "Changed the agreed points to 30");
});

test("a move names what the column means, never a code", () => {
  assert.equal(say("moved", { from: "held", to: "working" }).en, "Moved to Being worked on");
  assert.equal(say("moved", { to: "in_progress" }).en, "Moved the card");
});

test("delivery and tickets read as sentences with exact figures", () => {
  assert.equal(say("handed_in", { revision: 1 }).en, "Handed in the work");
  assert.equal(say("handed_in", { revision: 3 }).en, "Handed in the work again, version 3");
  assert.equal(
    say("step_skipped", { reason: "On leave" }).en,
    "Skipped a step of the acceptance: On leave",
  );
  assert.equal(
    say("ticket_opened", { number: 2, title: "Wrong size" }).en,
    "Opened ticket 2: Wrong size",
  );
  assert.equal(
    say("ticket_fixed", { number: 2, title: "Wrong size" }).ar,
    "إصلاح التذكرة 2: Wrong size",
  );
  assert.equal(
    say("accepted", { total: 52.25, bonus_percent: 10 }).en,
    "Accepted the work and posted 52.25 points, with a 10% bonus",
  );
  assert.equal(
    say("accepted", { total: 40, bonus_percent: 0 }).en,
    "Accepted the work and posted 40 points",
  );
  assert.equal(
    say("share_offered", { employee: "Example Person", percent: 25 }).en,
    "Offered a share to Example Person: 25%",
  );
  assert.equal(say("share_offered", { employee_id: "e1", percent: 25 }).en, "Offered a share: 25%");
  assert.equal(
    say("share_refused", { employee_id: "e1", percent: 25, reason: "Too much" }).en,
    "Refused the share: 25%. Too much",
  );
  assert.equal(
    say("shares_changed", {
      reason: "Agreed",
      shares: [{ employee: "Example Person", percent: 25 }],
    }).en,
    "Changed the shares to Example Person 25%: Agreed",
  );
  assert.equal(
    say("shares_changed", { reason: "Agreed", shares: [] }).en,
    "Ended every helper's share: Agreed",
  );
  assert.equal(
    say("share_offered", { employee: "Example Person", percent: 25 }).ar,
    "عرض حصة على Example Person: 25%",
  );
});

test("a request for work reads as sentences", () => {
  assert.equal(say("requested").en, "Asked to do this task");
  assert.match(say("request_agreed", { points: 40 }).en, /^Agreed to the request.*40/);
  assert.match(
    say("request_offered", { points: 30 }).en,
    /^Answered the request.*30.*waits for a yes$/,
  );
  assert.equal(say("request_declined", { reason: "Not now" }).en, "Declined the request: Not now");
  assert.match(say("request_refused", { reason: "Too few" }).ar, /Too few/);
});

test("unknown actions and wrong details still read as words", () => {
  for (const sentence of [
    say("some_new_code", { x: 1 }),
    say("toString"),
    say("checklist_added", { title: 7 }),
    say("moved"),
  ]) {
    assert.match(sentence.en, /^[A-Z]/);
    assert.doesNotMatch(sentence.en, /_|undefined|object/);
    assert.match(sentence.ar, /[\u0600-\u06ff]/);
  }
});
