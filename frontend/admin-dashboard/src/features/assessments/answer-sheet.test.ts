// Written for the answer sheet; not run in this change.
import assert from "node:assert/strict";
import test from "node:test";
import {
  firstUseOfPassages,
  localDay,
  markText,
  pdfFileName,
  tally,
  tallyText,
} from "./model/answer-sheet.ts";
import type { AnswerSheetItem } from "./model/admin-types.ts";

const item = (
  number: number,
  outcome: AnswerSheetItem["outcome"],
  passage_id: string | null = null,
) => ({ number, outcome, passage_id }) as AnswerSheetItem;

test("PDF name is person, test and local day, without unsafe characters", () => {
  const day = localDay("2026-12-13T11:54:00+00:00");
  assert.match(day, /^2026-12-1[34]$/);
  assert.equal(
    pdfFileName({
      person: { id: "1", name: "Zyad  Walid", code: "CAND-0001", kind: "candidate" },
      exam: {
        instrument_id: "2",
        code: "VER",
        title: 'Verbal: "Reasoning"/A',
        subject: null,
        level: null,
        time_limit_minutes: 30,
      },
      submitted_at: "2026-12-13T11:54:00+00:00",
    }),
    `Zyad Walid - Verbal Reasoning A - ${day}`,
  );
});

test("PDF name falls back when everything is empty", () => {
  assert.equal(
    pdfFileName({
      person: { id: "1", name: "", code: "", kind: "employee" },
      exam: {
        instrument_id: "2",
        code: "X",
        title: "",
        subject: null,
        level: null,
        time_limit_minutes: null,
      },
      submitted_at: null,
    }),
    "Answer sheet",
  );
});

test("tally: the four counts always add up to the number of questions", () => {
  const items = [
    item(1, "correct"),
    item(2, "wrong"),
    item(3, "blank"),
    item(4, "correct"),
    item(5, "marked"),
    item(6, "unscored"),
    item(7, "awaiting_marking"),
    { ...item(8, "marked"), mark_source: "ai" as const },
  ];
  const counts = tally({ items });
  assert.deepEqual(counts, { correct: 2, wrong: 1, blank: 1, marked: 4, byAi: 1 });
  assert.equal(counts.correct + counts.wrong + counts.blank + counts.marked, items.length);
  assert.equal(
    tallyText(counts, items.length),
    "2 correct, 1 wrong, 1 not answered, 3 marked by a person, 1 marked by AI, out of 8 questions.",
  );
});

test("a person-marked test with keys: 18 keyed split three ways, 2 marked by a person", () => {
  const items = [
    ...Array.from({ length: 12 }, (_, i) => item(i + 1, "correct")),
    ...Array.from({ length: 5 }, (_, i) => item(i + 13, "wrong")),
    item(18, "blank"),
    item(19, "marked"),
    item(20, "marked"),
  ];
  assert.equal(
    tallyText(tally({ items }), items.length),
    "12 correct, 5 wrong, 1 not answered, 2 marked by a person, out of 20 questions.",
  );
});

test("markText shows any saved mark with its range", () => {
  assert.equal(markText({ mark: 1, mark_min: 0, mark_max: 1 }), "Marked 1 (0 to 1)");
  assert.equal(markText({ mark: null, mark_min: 0, mark_max: 1 }), "");
});

test("a passage is shown once, above its first question", () => {
  const map = firstUseOfPassages({
    items: [item(1, "correct", "P1"), item(2, "wrong", "P1"), item(3, "blank", "P2")],
  });
  assert.deepEqual(
    [...map.entries()],
    [
      [1, "P1"],
      [3, "P2"],
    ],
  );
});

// ---- spec 015: leaving the exam page (HR only) ----------------------------------

test("left the exam page: count and total time away", async () => {
  const { leftPageText } = await import("./model/answer-sheet.ts");
  assert.equal(
    leftPageText({ count: 4, seconds: 130 }),
    "Left the exam page 4 times, 2 min 10 s in total",
  );
  assert.equal(leftPageText({ count: 1, seconds: 45 }), "Left the exam page once, 45 s in total");
  assert.equal(
    leftPageText({ count: 2, seconds: 120 }),
    "Left the exam page 2 times, 2 min in total",
  );
  assert.equal(
    leftPageText({ count: 3, seconds: 3900 }),
    "Left the exam page 3 times, 1 h 5 min in total",
  );
  assert.equal(leftPageText({ count: 0, seconds: 0 }), "Did not leave the exam page");
});

test("left the exam page: nothing shown without the HR field", async () => {
  const { leftPageText } = await import("./model/answer-sheet.ts");
  assert.equal(leftPageText(null), null);
  assert.equal(leftPageText(undefined), null);
});

test("time away is whole seconds and never negative", async () => {
  const { awayText } = await import("./model/answer-sheet.ts");
  assert.equal(awayText(0), "0 s");
  assert.equal(awayText(59.6), "1 min");
  assert.equal(awayText(-5), "0 s");
  assert.equal(awayText(Number.NaN), "0 s");
  assert.equal(awayText(3600), "1 h");
});
