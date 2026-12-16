// Spec 020: single-choice options 2-8 (A-H), letter-only options, keys that
// follow their option, and the section-name display rule.
import assert from "node:assert/strict";
import test from "node:test";
import type { EditorChoice, EditorItem } from "./model/admin-types";
import {
  KEYS_NOT_FOLLOWED,
  MAX_CHOICES,
  addChoice,
  blankItem,
  blocking,
  followKey,
  followKeys,
  itemProblems,
  itemsForSave,
  keyFollowProblems,
  moveChoice,
  optionUncovered,
  publishBlock,
  removeChoice,
  withKind,
} from "./model/admin-editor.ts";
import { choiceText, isLetterRow, sectionLabel } from "./model/choice-display.ts";

const option = (id: string, text: string): EditorChoice => ({
  id,
  text,
  text_ar: "",
  stimulus_asset_id: null,
});

const question = (texts: string[], patch: Partial<EditorItem> = {}): EditorItem => ({
  ...blankItem("single_choice", []),
  original_id: "Q1",
  prompt: "Which one?",
  choices: texts.map((text, index) => option(String.fromCharCode(65 + index), text)),
  ...patch,
});

const errors = (item: EditorItem) =>
  itemProblems(item, ["en"], [])
    .filter((problem) => problem.level === "error")
    .map((problem) => problem.message);

test("2, 5 and 8 options are valid; 1 and 9 are not", () => {
  for (const count of [2, 5, 8]) {
    const item = question(Array.from({ length: count }, (_, index) => `t${index}`));
    assert.deepEqual(errors(item), [], `${count} options`);
    assert.deepEqual(item.choices.map((choice) => choice.id).join(""), "ABCDEFGH".slice(0, count));
  }
  assert.ok(errors(question(["only"])).some((message) => /2 to 8 options/.test(message)));
  const nine = question(Array.from({ length: 8 }, () => "t"));
  nine.choices.push(option("I", "t"));
  assert.ok(errors(nine).some((message) => /2 to 8 options \(A to H\)/.test(message)));
});

test("add and remove respect 2 to 8 and keep letters in order", () => {
  let choices = question(["a", "b"]).choices;
  assert.equal(removeChoice(choices, 0).length, 2, "never below two");
  for (let index = 0; index < 10; index += 1) choices = addChoice(choices);
  assert.equal(choices.length, MAX_CHOICES);
  assert.deepEqual(
    choices.map((choice) => choice.id),
    ["A", "B", "C", "D", "E", "F", "G", "H"],
  );
  const fewer = removeChoice(choices, 1);
  assert.deepEqual(
    fewer.map((choice) => [choice.id, choice.text]),
    [
      ["A", "a"],
      ["B", ""],
      ["C", ""],
      ["D", ""],
      ["E", ""],
      ["F", ""],
      ["G", ""],
    ],
  );
});

test("reordering re-letters by position and the key follows its option", () => {
  const item = question(["red", "green", "blue", "black"]);
  // Move "blue" (C) up twice: it becomes A.
  const moved = { ...item, choices: moveChoice(moveChoice(item.choices, 2, -1), 1, -1) };
  assert.deepEqual(
    moved.choices.map((choice) => [choice.id, choice.text]),
    [
      ["A", "blue"],
      ["B", "red"],
      ["C", "green"],
      ["D", "black"],
    ],
  );
  assert.equal(followKey(moved, "C"), "A", "the key on blue follows blue");
  assert.equal(followKey(moved, "A"), "B", "red moved down a letter");
  assert.equal(followKey(moved, "D"), "D");
  // Untouched options: keys are left exactly as saved.
  assert.equal(followKey(item, "C"), undefined);
  const rows = [
    { item_id: "Q1", answer: "C", rationale: "blue" },
    { item_id: "Q2", answer: "12", rationale: "" },
  ];
  const next = followKeys(rows, [moved]);
  assert.equal(next.changed, true);
  assert.deepEqual(next.rows, [
    { item_id: "Q1", answer: "A", rationale: "blue" },
    { item_id: "Q2", answer: "12", rationale: "" },
  ]);
  assert.equal(followKeys(rows, [item]).changed, false);
  // Moving past either end changes nothing.
  assert.deepEqual(
    moveChoice(item.choices, 0, -1).map((choice) => choice.text),
    ["red", "green", "blue", "black"],
  );
});

test("removing the key's option clears the key and shows a blocker", () => {
  const item = question(["red", "green", "blue", "black"]);
  const removed = { ...item, choices: removeChoice(item.choices, 1) };
  assert.deepEqual(
    removed.choices.map((choice) => [choice.id, choice.text]),
    [
      ["A", "red"],
      ["B", "blue"],
      ["C", "black"],
    ],
  );
  assert.equal(followKey(removed, "B"), null);
  assert.equal(followKey(removed, "C"), "B", "blue keeps its key under its new letter");
  const next = followKeys([{ item_id: "Q1", answer: "B", rationale: "" }], [removed]);
  assert.deepEqual(next, { rows: [], changed: true });
  const problems = keyFollowProblems([removed], { Q1: "B" });
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /Option B was the answer key and was removed/);
  assert.match(problems[0].message, /before publishing/);
  assert.deepEqual(keyFollowProblems([removed], { Q1: "C" }), []);
  // A newly added option never inherits a key.
  const added = { ...item, choices: addChoice(item.choices) };
  assert.equal(added.choices[4].origin, "");
  assert.equal(followKey(added, "D"), "D");
});

test("editor-only fields never reach the server", () => {
  const item = question(["a", "b", "c"]);
  const moved = { ...item, choices: moveChoice(item.choices, 0, 1) };
  assert.ok(moved.choices.every((choice) => "origin" in choice));
  const [saved] = itemsForSave([moved]);
  assert.ok(saved.choices.every((choice) => !("origin" in choice)));
  // Rows keep a stable key (uid) through moves; it never reaches the server either.
  const fresh = blankItem("single_choice", []);
  const uids = fresh.choices.map((choice) => choice.uid);
  assert.equal(new Set(uids).size, uids.length);
  const swapped = moveChoice(fresh.choices, 0, 1);
  assert.deepEqual(
    swapped.map((choice) => choice.uid),
    [uids[1], uids[0], ...uids.slice(2)],
  );
  const [stripped] = itemsForSave([{ ...fresh, choices: swapped }]);
  assert.ok(stripped.choices.every((choice) => !("uid" in choice)));
  assert.deepEqual(
    saved.choices.map((choice) => [choice.id, choice.text]),
    [
      ["A", "b"],
      ["B", "a"],
      ["C", "c"],
    ],
  );
});

test("letter-only options need a picture on the question", () => {
  const letters = question(["", "", "", "", ""]);
  assert.ok(errors(letters).includes("Options without text need a picture that shows them."));
  assert.ok(blocking(itemProblems(letters, ["en"], [])));
  // One empty option among worded ones also needs the picture.
  assert.ok(errors(question(["red", ""])).some((message) => /need a picture/.test(message)));
  const pictured = question(["", "", "", "", ""], { stimulus_asset_id: "asset-1" });
  assert.deepEqual(errors(pictured), []);
  // A letter-only option needs no Arabic text; a worded one warns without it.
  const arabic = itemProblems(
    question(["", "red"], { stimulus_asset_id: "asset-1", prompt_ar: "أي واحد؟" }),
    ["en", "ar"],
    [],
  );
  assert.deepEqual(
    arabic.map((problem) => [problem.level, problem.message]),
    [["warning", "Option B has no Arabic text."]],
  );
});

test("options with their own pictures are covered without a question picture", () => {
  const pictures = question(["", "", ""]);
  pictures.choices = pictures.choices.map((choice) => ({
    ...choice,
    stimulus_asset_id: `asset-${choice.id}`,
  }));
  assert.equal(pictures.stimulus_asset_id, null);
  assert.deepEqual(errors(pictures), []);
  assert.equal(optionUncovered(pictures, pictures.choices[0]), false);
  // One option still without text or any picture blocks publishing.
  pictures.choices[2] = { ...pictures.choices[2], stimulus_asset_id: null };
  assert.ok(errors(pictures).includes("Options without text need a picture that shows them."));
  assert.equal(optionUncovered(pictures, pictures.choices[2]), true);
});

test("changing written to single choice keeps text, picture, section and Arabic", () => {
  const written: EditorItem = {
    ...blankItem("free_text", []),
    original_id: "Q7",
    prompt: "Describe the chart",
    prompt_ar: "صف الرسم",
    section: "Charts",
    stimulus_asset_id: "asset-7",
  };
  const choice = withKind(written, "single_choice");
  assert.equal(choice.kind, "single_choice");
  assert.equal(choice.original_id, "Q7");
  assert.equal(choice.prompt, "Describe the chart");
  assert.equal(choice.prompt_ar, "صف الرسم");
  assert.equal(choice.section, "Charts");
  assert.equal(choice.stimulus_asset_id, "asset-7");
  assert.deepEqual(
    choice.choices.map((entry) => entry.id),
    ["A", "B", "C", "D"],
  );
});

test("letter row: only when every option has no text and no picture", () => {
  const blank = (id: string) => ({ id, text: "", text_ar: "", stimulus_asset_id: null });
  assert.equal(isLetterRow(["A", "B", "C"].map(blank), "en"), true);
  assert.equal(isLetterRow(["A", "B", "C"].map(blank), "ar"), true);
  assert.equal(isLetterRow([blank("A"), { ...blank("B"), text: "  " }], null), true);
  assert.equal(isLetterRow([blank("A"), { ...blank("B"), text: "Blue" }], "en"), false);
  // Arabic text alone also makes it a worded option in Arabic.
  assert.equal(isLetterRow([blank("A"), { ...blank("B"), text_ar: "أزرق" }], "ar"), false);
  assert.equal(isLetterRow([blank("A"), { ...blank("B"), stimulus_asset_id: "img" }], "en"), false);
  assert.equal(isLetterRow([], "en"), false);
  assert.equal(choiceText({ id: "A", text: "Blue", text_ar: "أزرق" }, "ar"), "أزرق");
  assert.equal(choiceText({ id: "A", text: "Blue", text_ar: "" }, "ar"), "Blue");
});

test("section label: hidden when blank or switched off", () => {
  assert.equal(sectionLabel("Numbers"), "Numbers");
  assert.equal(sectionLabel("  Numbers  "), "Numbers");
  assert.equal(sectionLabel(""), null);
  assert.equal(sectionLabel("   "), null);
  assert.equal(sectionLabel(undefined), null);
  assert.equal(sectionLabel("Numbers", false), null);
});

test("publish is refused while answer keys may point at the wrong options", () => {
  const ok = { dirty: false, keysNotFollowed: false, problems: [] };
  assert.equal(publishBlock(ok), null);
  assert.equal(
    publishBlock({ ...ok, keysNotFollowed: true }),
    "Check and save the answer keys first.",
  );
  assert.equal(
    publishBlock({ ...ok, dirty: true, keysNotFollowed: true }),
    "Save the draft first.",
  );
  const broken = itemProblems(question(["", ""]), ["en"], []);
  assert.match(publishBlock({ ...ok, problems: broken }) ?? "", /Fix the problems/);
  // Warnings alone never block.
  assert.equal(
    publishBlock({ ...ok, problems: [{ item_id: "Q1", level: "warning", message: "w" }] }),
    null,
  );
  assert.match(KEYS_NOT_FOLLOWED, /Check Answer keys/);
});
