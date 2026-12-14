// Owner request 14 Dec: per-question weights and marking guides sent with the keys.
import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_WAITING_TEXT,
  aiIssueText,
  aiOutcomeText,
  aiSummaryText,
  itemSettings,
} from "./model/admin-results.ts";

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
  for (const issue of ["not_set_up", "failed", "invalid_reply", "disagreement"]) {
    const text = aiIssueText(issue);
    assert.ok(text && !text.includes("_"), issue);
  }
  assert.equal(aiIssueText(null), null);
  assert.equal(aiIssueText("something_new"), "A person marks this answer.");
});

// Owner request 14 Dec: "Mark with AI now" shows the outcome of each answer.
test("each answer of a run reads plainly", () => {
  assert.equal(
    aiOutcomeText({ result: "marked", mark: 3 }, "Question 6", 4),
    "Question 6: marked 3 of 4 by AI.",
  );
  assert.equal(
    aiOutcomeText({ result: "sent_to_person", issue: "failed" }, "Question 7"),
    "Question 7: sent to a person. The AI could not be reached after 3 tries, so a person marks this answer.",
  );
  assert.equal(
    aiOutcomeText({ result: "skipped" }, "Question 8"),
    "Question 8: already marked, nothing changed.",
  );
  assert.equal(AI_WAITING_TEXT, "Waiting for AI marking.");
});
