// AI import prompts (written, not run in this change). The column list must
// match backend/app/services/assessment_import.py COLUMNS.
import assert from "node:assert/strict";
import test from "node:test";
import {
  promptFileName,
  spreadsheetPrompt,
  TEMPLATE_COLUMNS,
  wordCode,
  wordPrompt,
} from "./model/import-prompts.ts";

const exam = { code: "PYS-02", title: "Python basics", track: "exam", kind: "exam" } as const;
const survey = { code: "", title: "", track: "open", kind: "questionnaire" } as const;

test("spreadsheet prompt carries the exact header row and the brief", () => {
  const text = spreadsheetPrompt(exam);
  assert.ok(text.includes(TEMPLATE_COLUMNS.join(",")));
  assert.equal(TEMPLATE_COLUMNS.length, 56);
  assert.ok(text.includes("- Title: Python basics"));
  assert.ok(text.includes("- Code: PYS-02"));
  assert.ok(text.includes("single_choice, numeric, scale, free_text"));
  assert.ok(text.includes("one capital letter from A to H"));
  assert.ok(text.includes("choice_a .. choice_h"));
  assert.ok(text.includes("letter-only option"));
});

test("spreadsheet prompt offers a label for every scale point (spec 021)", () => {
  const text = spreadsheetPrompt(survey);
  assert.ok(TEMPLATE_COLUMNS.includes("label_1"));
  assert.ok(TEMPLATE_COLUMNS.includes("label_10_ar"));
  assert.ok(
    TEMPLATE_COLUMNS.indexOf("label_10_ar") < TEMPLATE_COLUMNS.indexOf("allow_na") &&
      TEMPLATE_COLUMNS.indexOf("label_max_ar") < TEMPLATE_COLUMNS.indexOf("label_1"),
  );
  assert.ok(text.includes("label_1 .. label_10"));
  assert.ok(text.includes("Fill all ten or leave all ten empty"));
  assert.ok(wordPrompt(survey).includes("Score | English anchor | Arabic"));
});

test("a questionnaire prompt asks for no answer keys and keeps placeholders", () => {
  const text = spreadsheetPrompt(survey);
  assert.ok(text.includes("leave empty for every row"));
  assert.ok(text.includes("[write the test title]"));
  assert.ok(!text.includes("one capital letter from A to H"));
});

test("word prompt uses a letters-only question code and a separate key file", () => {
  assert.equal(wordCode("PYS-02"), "PYS");
  assert.equal(wordCode("a"), "");
  const text = wordPrompt(exam);
  assert.ok(text.includes("PYS - Python basics.docx"));
  assert.ok(text.includes("PYS01 Which keyword"));
  assert.ok(text.includes("A. func; B. def; C. function; D. lambda"));
  assert.ok(text.includes("ID | Key | Rationale"));
  assert.ok(text.includes("2 to 8 options"));
  assert.ok(!text.includes("A to D"));
  const rating = wordPrompt(survey);
  assert.ok(rating.includes("ID | English | Arabic"));
  assert.ok(rating.includes("Reverse scoring:"));
  assert.ok(rating.includes("ABC - [Test title].docx"));
});

test("prompt file names are safe", () => {
  assert.equal(promptFileName("word", "PYS-02"), "PYS-02-word-ai-prompt.txt");
  assert.equal(promptFileName("spreadsheet", " a b "), "a-b-spreadsheet-ai-prompt.txt");
  assert.equal(promptFileName("spreadsheet", ""), "test-spreadsheet-ai-prompt.txt");
});
