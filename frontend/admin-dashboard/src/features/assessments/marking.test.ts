// Owner request 14 Dec: per-question weights and marking guides sent with the keys.
import assert from "node:assert/strict";
import test from "node:test";
import { aiIssueText, aiSummaryText, itemSettings } from "./model/admin-results.ts";

test("only weights other than 1 and guides of written questions are sent", () => {
  const sent = itemSettings(
    {
      Q1: { weight: "1", guide: "" },
      Q2: { weight: "2", guide: "" },
      // A guide typed on a choice question is never sent as a guide.
      Q3: { weight: "1", guide: "stray text" },
      W1: { weight: "3", guide: "  names two trade-offs  " },
      W2: { weight: "1", guide: "one example" },
      W3: { weight: "1", guide: "   " },
    },
    [{ original_id: "W1" }, { original_id: "W2" }, { original_id: "W3" }],
  );
  assert.deepEqual(sent, [
    { item_id: "Q2", weight: 2, marking_guide: "" },
    { item_id: "W1", weight: 3, marking_guide: "names two trade-offs" },
    { item_id: "W2", weight: 1, marking_guide: "one example" },
  ]);
});

// Owner decision 14 Dec: AI marking of written answers.
test("the marking page counts AI marks and answers sent to a person", () => {
  assert.equal(aiSummaryText({ ai_marked: 0, sent_to_person: 0, waiting: 0 }), null);
  assert.equal(
    aiSummaryText({ ai_marked: 12, sent_to_person: 3, waiting: 0 }),
    "AI marked 12 answers, 3 sent to a person.",
  );
  assert.equal(
    aiSummaryText({ ai_marked: 1, sent_to_person: 0, waiting: 2 }),
    "AI marked 1 answer, 0 sent to a person. 2 answers waiting for AI marking.",
  );
});

test("every reason an answer came to a person has plain wording", () => {
  for (const issue of ["not_set_up", "failed", "invalid_reply", "disagreement", "not_run"]) {
    const text = aiIssueText(issue);
    assert.ok(text && !text.includes("_"), issue);
  }
  assert.equal(aiIssueText(null), null);
  assert.equal(aiIssueText("something_new"), "A person marks this answer.");
});
