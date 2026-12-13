// Written for the answer sheet; not run in this change.
import assert from "node:assert/strict";
import test from "node:test";
import { firstUseOfPassages, localDay, pdfFileName, tally } from "./model/answer-sheet.ts";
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

test("tally counts outcomes", () => {
  assert.deepEqual(
    tally({
      items: [
        item(1, "correct"),
        item(2, "wrong"),
        item(3, "blank"),
        item(4, "correct"),
        item(5, "marked"),
        item(6, "unscored"),
      ],
    }),
    { correct: 2, wrong: 1, blank: 1, marked: 1 },
  );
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
