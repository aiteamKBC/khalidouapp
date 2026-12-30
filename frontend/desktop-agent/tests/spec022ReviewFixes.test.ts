import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ar } from "../src/i18n/ar.ts";
import { en, type MessageKey } from "../src/i18n/en.ts";
import { spec022ErrorKey, spec022ErrorText } from "../src/ui/pages/spec022Errors.ts";
import { EXAM_NOTE_MAX, checkExamRequest, textLength } from "../electron/services/agentInputValidation.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const tEn = (key: MessageKey) => en[key];
const tAr = (key: MessageKey) => ar[key];

test("known error codes show the chosen language's string, never the English main-process text", () => {
  const result = { code: "NETWORK", message: "Khaliduo could not reach the server." };
  assert.equal(spec022ErrorText(result, tAr, "ar"), ar["common.offline"]);
  assert.equal(spec022ErrorText(result, tEn, "en"), en["common.offline"]);
  assert.equal(spec022ErrorText({ code: "OPENING" }, tAr, "ar"), ar["as.window.opening"]);
  assert.equal(spec022ErrorText({ code: "JD_CHANGED", message: "HR changed it" }, tAr, "ar"), ar["err.jdChanged"]);
  assert.equal(spec022ErrorText({ code: "INVALID_ID", message: "Check the details" }, tAr, "ar"), ar["err.checkDetails"]);
});

test("an unknown code shows the server text on the English screen only", () => {
  const result = { code: "SOMETHING_NEW", message: "A specific English explanation." };
  assert.equal(spec022ErrorText(result, tEn, "en"), "A specific English explanation.");
  assert.equal(spec022ErrorText(result, tAr, "ar"), ar["err.generic"]);
  assert.equal(spec022ErrorText({}, tAr, "ar", "common.offline"), ar["common.offline"]);
  assert.equal(spec022ErrorText(null, tEn, "en"), en["err.generic"]);
  assert.equal(spec022ErrorKey(undefined), null);
});

test("every validator code the renderer can see maps to a string", () => {
  const source = read("../electron/services/agentInputValidation.ts");
  const codes = new Set([...source.matchAll(/error: "([A-Z_]+)"/g)].map((match) => match[1]));
  assert.ok(codes.size > 5);
  for (const code of codes) assert.ok(spec022ErrorKey(code), code);
});

test("the note limit uses one unit (code points) in the validator and the screen", () => {
  const emoji = "\u{1F600}"; // one code point, two UTF-16 units
  const note = emoji.repeat(EXAM_NOTE_MAX);
  assert.equal(textLength(note), EXAM_NOTE_MAX);
  assert.ok(note.length > EXAM_NOTE_MAX, "a UTF-16 maxLength would have cut this note");
  const valid = checkExamRequest({ instrumentId: "00000000-0000-4000-8000-000000000000", note, requestKey: "abcdefgh" });
  assert.equal(valid.ok, true);
  const page = read("../src/ui/pages/AssessmentsPage.tsx");
  assert.doesNotMatch(page, /maxLength=/, "no UTF-16 maxLength on the note");
  for (const file of ["../src/ui/pages/ProfilePage.tsx", "../src/ui/pages/JobDescriptionPanel.tsx"]) {
    assert.doesNotMatch(read(file), /maxLength=|minLength=/, file);
  }
});

test("every spec 022 API call has an explicit 20 s bound", () => {
  const source = read("../electron/services/agentApi.ts");
  const start = source.indexOf("// ---- Spec 022:");
  const end = source.indexOf("export async function downloadMyJobDescriptionPdf");
  assert.ok(start > 0 && end > start);
  const section = source.slice(start, end);
  assert.match(section, /export const SPEC022_TIMEOUT_MS = 20_000;/);
  const calls = section.match(/axios\.(get|post|patch)/g) ?? [];
  const bounded = section.match(/timeout: SPEC022_TIMEOUT_MS/g) ?? [];
  assert.equal(calls.length, 15); // 14 of spec 022, 1 of spec 024 (own questionnaire results)
  assert.equal(bounded.length, calls.length);
});

test("sign-out clears exam state, focus events and the deferred install before closing the window", () => {
  const source = read("../electron/main.ts");
  const body = source.slice(source.indexOf("function resetExamState() {"));
  const fn = body.slice(0, body.indexOf("\n}\n"));
  for (const step of [
    "updateInstallDeferredForExam = false;",
    "destroyExamWindow();",
    "examHold.reset();",
    "examHoldStartupCheckPending = false;",
    "focusEvents.clear();",
    "idleAlertFocusEventId = null;",
    "updateFocusEventId = null;",
  ]) {
    assert.ok(fn.includes(step), step);
  }
  assert.ok(fn.indexOf("updateInstallDeferredForExam = false;") < fn.indexOf("destroyExamWindow();"));
});

test("an update waits for a server exam hold too, and quitting with the exam window open asks first", () => {
  const source = read("../electron/main.ts");
  assert.match(source, /\(isExamWindowOpen\(\) \|\| examHold\.serverHoldActive\(\)\) && runtimeStatus\.updateStatus === "ready"/);
  const quit = source.slice(source.indexOf('app.on("before-quit"'));
  const head = quit.slice(0, quit.indexOf("isQuitting = true;"));
  assert.match(head, /!isInstallingUpdate && !examQuitConfirmed && isExamWindowOpen\(\)/);
  assert.match(head, /confirmQuitWithExamWindow\(\)/);
  // The startup check is bounded and runs before tracking can prompt.
  assert.match(source, /const EXAM_HOLD_STARTUP_CHECK_MS = 5_000;/);
  assert.ok(source.indexOf("startExamHoldStartupCheck();") < source.indexOf("await startTrackingAutomatically();", source.indexOf("app.whenReady()")));
});

test("a held prompt does not lock the main window", () => {
  const source = read("../electron/main.ts");
  const fn = source.slice(source.indexOf("function lowerAttentionForExam() {"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  assert.match(body, /setMinimizable\(true\)/);
  assert.match(body, /setClosable\(true\)/);
});
