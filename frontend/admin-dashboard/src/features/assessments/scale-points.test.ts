// Spec 021 part 1: a label on every scale point. Expected values are written
// out by hand from specs/021-exam-rules-and-logs/contracts.md section 1.
import assert from "node:assert/strict";
import test from "node:test";
import type { EditorItem, ScaleLabels } from "./model/admin-types";
import { blankItem, blocking, itemProblems } from "./model/admin-editor.ts";
import {
  POINTS_ARABIC_INCOMPLETE,
  POINTS_INCOMPLETE,
  copyLabelsToEveryScale,
  otherScaleCount,
  pointText,
  resizePoints,
  scaleDisplay,
  setEndLabel,
  setPointLabel,
  withEndsOnly,
  withEveryPoint,
} from "./model/scale-points.ts";

const TEN = [
  "Hate it",
  "Strongly dislike",
  "Dislike",
  "Slightly dislike",
  "Neutral",
  "Slightly enjoy",
  "Somewhat enjoy",
  "Enjoy",
  "Really enjoy",
  "Love it",
];
const TEN_AR = TEN.map((_, index) => `تسمية ${index + 1}`);

const ends: ScaleLabels = { min: "Never", max: "Always", min_ar: "أبداً", max_ar: "دائماً" };

function scaleItem(id: string, labels: ScaleLabels | null, extra: Partial<EditorItem> = {}) {
  return {
    ...blankItem("scale", []),
    original_id: id,
    prompt: "How much do you enjoy teamwork?",
    prompt_ar: "إلى أي حد؟",
    scale_labels: labels,
    ...extra,
  } satisfies EditorItem;
}

test("switch on keeps the two ends as the first and last rows", () => {
  const on = withEveryPoint(ends, 10, true);
  assert.deepEqual(on.points, ["Never", "", "", "", "", "", "", "", "", "Always"]);
  assert.deepEqual(on.points_ar, ["أبداً", "", "", "", "", "", "", "", "", "دائماً"]);
  assert.equal(on.min, "Never");
  // Without Arabic offered, no Arabic rows are made.
  assert.equal(withEveryPoint(ends, 10, false).points_ar, undefined);
});

test("switch off returns to the ends, which kept the first and last labels", () => {
  let labels = withEveryPoint(ends, 10, false);
  labels = setPointLabel(labels, 0, "Hate it", false, 10);
  labels = setPointLabel(labels, 6, "Somewhat enjoy", false, 10);
  labels = setPointLabel(labels, 9, "Love it", false, 10);
  assert.equal(labels.min, "Hate it");
  assert.equal(labels.max, "Love it");
  const off = withEndsOnly(labels);
  assert.deepEqual(off, { min: "Hate it", max: "Love it", min_ar: "أبداً", max_ar: "دائماً" });
  assert.ok(!("points" in off) && !("points_ar" in off));
});

test("first and last rows and the end fields stay in step", () => {
  let labels = withEveryPoint(ends, 10, true);
  labels = setEndLabel(labels, "max", "Every time", false);
  assert.equal(labels.points?.[9], "Every time");
  labels = setEndLabel(labels, "min", "لا", true);
  assert.equal(labels.points_ar?.[0], "لا");
  labels = setPointLabel(labels, 9, "كل مرة", true, 10);
  assert.equal(labels.max_ar, "كل مرة");
  // A smaller scale keeps its ends at the ends.
  const five = resizePoints({ ...withEveryPoint(ends, 10, false), points: TEN }, 5);
  assert.deepEqual(five.points, [
    "Never",
    "Strongly dislike",
    "Dislike",
    "Slightly dislike",
    "Always",
  ]);
});

test("editor blockers mirror the publish rule", () => {
  const all = scaleItem("S1", { ...ends, points: TEN, points_ar: TEN_AR });
  assert.deepEqual(itemProblems(all, ["en", "ar"], []), []);
  const endsOnly = scaleItem("S2", ends);
  assert.deepEqual(itemProblems(endsOnly, ["en"], []), []);
  const partial = scaleItem("S3", { ...ends, points: ["Never", ...Array(8).fill(""), "Always"] });
  const problems = itemProblems(partial, ["en"], []);
  assert.deepEqual(
    problems.map((problem) => [problem.level, problem.message]),
    [["error", POINTS_INCOMPLETE]],
  );
  assert.equal(blocking(problems), true);
  const blankArabic = scaleItem("S4", {
    ...ends,
    points: TEN,
    points_ar: [...TEN_AR.slice(0, 9), ""],
  });
  assert.deepEqual(
    itemProblems(blankArabic, ["en", "ar"], []).map((problem) => [problem.level, problem.message]),
    [["warning", POINTS_ARABIC_INCOMPLETE]],
  );
  assert.deepEqual(itemProblems(blankArabic, ["en"], []), []);
});

test("copy to every scale question copies to scales of the same size only", () => {
  const source = scaleItem("S1", { ...ends, points: TEN, points_ar: TEN_AR });
  const other = scaleItem("S2", ends);
  const small = scaleItem("S3", ends, { scale_max: 5 });
  const choice = { ...blankItem("single_choice", []), original_id: "C1" };
  const items = [source, other, small, choice];
  assert.equal(otherScaleCount(items, "S1"), 2);
  const result = copyLabelsToEveryScale(items, "S1");
  assert.equal(result.copied, 1);
  assert.equal(result.skipped, 1);
  assert.deepEqual(result.items[1].scale_labels?.points, TEN);
  assert.deepEqual(result.items[1].scale_labels?.points_ar, TEN_AR);
  assert.equal(result.items[1].scale_labels?.min, "Never");
  // A copy, not a shared list: editing one question leaves the other alone.
  assert.notEqual(result.items[1].scale_labels?.points, source.scale_labels?.points);
  assert.equal(result.items[2], small);
  assert.equal(result.items[3], choice);
});

test("player shows each label under its number, in the attempt language", () => {
  const english = scaleDisplay({ min: "Hate it", max: "Love it", points: TEN }, 1, 10, "en");
  assert.equal(english.mode, "points");
  assert.deepEqual(english.points[6], { value: 7, label: "Somewhat enjoy" });
  const arabic = scaleDisplay({ ...ends, points: TEN, points_ar: TEN_AR }, 1, 10, "ar");
  assert.deepEqual(arabic.points[6], { value: 7, label: "تسمية 7" });
  // The server already sends Arabic points for an Arabic attempt (no points_ar).
  const served = scaleDisplay({ min: "تسمية 1", max: "تسمية 10", points: TEN_AR }, 1, 10, "ar");
  assert.equal(served.points[9].label, "تسمية 10");
});

test("player keeps the ends-only and plain scales as they were", () => {
  const endsOnly = scaleDisplay(ends, 1, 10, "en");
  assert.equal(endsOnly.mode, "ends");
  assert.deepEqual(
    endsOnly.points.map((point) => point.label),
    ["Never", "", "", "", "", "", "", "", "", "Always"],
  );
  assert.equal(scaleDisplay(ends, 1, 10, "ar").points[0].label, "أبداً");
  assert.equal(scaleDisplay(null, 1, 10, "en").mode, "plain");
  assert.equal(scaleDisplay(null, 1, 10, "en").points.length, 10);
});

test("point text reads number, label", () => {
  assert.equal(pointText(7, "Somewhat enjoy", "en"), "7, Somewhat enjoy");
  assert.equal(pointText(7, "تسمية 7", "ar"), "7، تسمية 7");
  assert.equal(pointText(5, "", "en"), "5");
});
