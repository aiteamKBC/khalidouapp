// Spec 020 part 3: pure helpers of the correction screen (contracts.md section 3).
import assert from "node:assert/strict";
import test from "node:test";
import {
  changedMarks,
  conflictText,
  correctedDate,
  draftOf,
  errorIdOf,
  formatMark,
  historyBatches,
  invalidFields,
  markProblems,
  reasonProblem,
  type CorrectionHistoryRow,
  type CorrectionView,
} from "./model/corrections.ts";

const view: CorrectionView = {
  attempt_id: "a1",
  revision: 4,
  released_at: "2026-12-10T09:00:00Z",
  corrected_at: null,
  score_total: 7.9,
  passed: false,
  feedback: "Good work.",
  items: [
    {
      item_id: "Q3",
      number: 3,
      kind: "single_choice",
      min_mark: 0,
      max_mark: 1,
      mark: 0,
      feedback: "",
      keyed: true,
    },
    {
      item_id: "W1",
      number: 6,
      kind: "free_text",
      min_mark: 0,
      max_mark: 4,
      mark: 3,
      feedback: "Clear.",
      keyed: false,
      mark_step: 0.25,
    },
  ],
};

test("the form starts from the saved marks and sends only what changed", () => {
  const draft = draftOf(view);
  assert.deepEqual(draft, {
    Q3: { mark: "0", feedback: "" },
    W1: { mark: "3", feedback: "Clear." },
  });
  assert.deepEqual(changedMarks(view, draft), []);
  assert.deepEqual(changedMarks(view, { ...draft, Q3: { mark: "1", feedback: "" } }), [
    { item_id: "Q3", mark: 1 },
  ]);
  // Feedback alone keeps the saved mark and sends the new feedback.
  assert.deepEqual(changedMarks(view, { ...draft, W1: { mark: "3", feedback: " Very clear. " } }), [
    { item_id: "W1", mark: 3, feedback: "Very clear." },
  ]);
});

test("marks must sit inside each question's range with two decimals at most", () => {
  const draft = draftOf(view);
  assert.deepEqual(markProblems(view, draft), { Q3: null, W1: null });
  const bad = markProblems(view, {
    Q3: { mark: "2", feedback: "" },
    W1: { mark: "2.555", feedback: "" },
  });
  assert.equal(bad.Q3, "Use a mark from 0 to 1.");
  assert.equal(bad.W1, "Use at most two decimal places.");
  assert.equal(
    markProblems(view, { ...draft, W1: { mark: "", feedback: "" } }).W1,
    "Enter a mark.",
  );
  assert.equal(markProblems(view, { ...draft, W1: { mark: "2.25", feedback: "" } }).W1, null);
});

test("a keyed mark is 1 or 0 and a person mark follows its marking step", () => {
  const draft = draftOf(view);
  const at = (patch: Record<string, string>) =>
    markProblems(view, {
      ...draft,
      ...Object.fromEntries(
        Object.entries(patch).map(([id, mark]) => [id, { mark, feedback: "" }]),
      ),
    });
  assert.equal(at({ Q3: "0.5" }).Q3, "Use 1 (right) or 0 (wrong).");
  assert.equal(at({ Q3: "1" }).Q3, null);
  assert.equal(at({ W1: "2.3" }).W1, "Use steps of 0.25 from 0.");
  assert.equal(at({ W1: "3.75" }).W1, null);
  const whole = { ...view, items: view.items.map((item) => ({ ...item, mark_step: undefined })) };
  assert.equal(
    markProblems(whole, { ...draft, W1: { mark: "2.5", feedback: "" } }).W1,
    "Use steps of 1 from 0.",
  );
  // An unchanged saved mark is never refused.
  const legacy = { ...view, items: [{ ...view.items[0], mark: 0.5 }] };
  assert.equal(markProblems(legacy, { Q3: { mark: "0.5", feedback: "" } }).Q3, null);
});

test("a failed submit lists invalid fields in screen order with their inputs", () => {
  const problems = { Q3: "Use 1 (right) or 0 (wrong).", W1: "Enter a mark." };
  assert.deepEqual(
    invalidFields(view, problems, "Give a reason").map((field) => field.id),
    ["correct-mark-Q3", "correct-mark-W1", "correct-reason"],
  );
  assert.deepEqual(invalidFields(view, { Q3: null, W1: null }, null), []);
  assert.equal(errorIdOf("correct-reason"), "correct-reason-error");
});

test("a reason of 3 to 1000 characters is required", () => {
  assert.notEqual(reasonProblem("  ok "), null);
  assert.equal(reasonProblem("Wrong rubric"), null);
  assert.notEqual(reasonProblem("x".repeat(1001)), null);
});

test("dates read dd/mm/yyyy and marks drop trailing zeros", () => {
  assert.equal(correctedDate("2026-12-05T12:00:00"), "05/12/2026");
  assert.equal(correctedDate(null), "");
  assert.equal(correctedDate("not a date"), "");
  assert.equal(formatMark(0.5), "0.5");
  assert.equal(formatMark(4), "4");
  assert.equal(formatMark(null), "—");
});

test("conflicts are explained and anything else falls back to the server message", () => {
  assert.match(conflictText("HCI_REVISION_CONFLICT") ?? "", /Refresh/);
  assert.match(conflictText("ASSESSMENT_REMARK_CHANGED") ?? "", /preview/);
  assert.equal(conflictText("SOMETHING_ELSE"), null);
  assert.equal(conflictText(undefined), null);
});

test("history rows group by save, keeping the server's newest-first order", () => {
  const row = (batch: string, item: string): CorrectionHistoryRow => ({
    batch_id: batch,
    kind: "correction",
    item_id: item,
    number: 1,
    old_mark: 0,
    new_mark: 1,
    old_total: 7,
    new_total: 8,
    by: { id: "u", name: "HR" },
    at: null,
    reason: "Fix",
  });
  const groups = historyBatches([row("b2", "Q1"), row("b2", "Q2"), row("b1", "W1")]);
  assert.deepEqual(
    groups.map((group) => group.map((entry) => entry.item_id)),
    [["Q1", "Q2"], ["W1"]],
  );
});
