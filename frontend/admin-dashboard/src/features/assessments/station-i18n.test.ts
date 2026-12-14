import assert from "node:assert/strict";
import test from "node:test";
import { ar } from "./i18n/ar.ts";
import { en } from "./i18n/en.ts";
import { stringsFor } from "./i18n/index.ts";

const ARABIC_LETTER = /[\u0600-\u06FF]/;
type Group = Record<string, unknown>;

/**
 * Calls a translation function with sample input. Every station function
 * takes numbers, names, times or flags and builds a sentence, so 3 works for
 * each argument (a string argument just shows "3").
 */
function sampleCall(fn: (...args: never[]) => unknown) {
  return (fn as (...args: unknown[]) => unknown)(3, 3, 3);
}

function compare(english: Group, arabic: Group, path: string) {
  assert.deepEqual(
    Object.keys(arabic).sort(),
    Object.keys(english).sort(),
    `${path}: Arabic and English keys differ`,
  );
  for (const key of Object.keys(english)) {
    const here = `${path}.${key}`;
    const a = english[key];
    const b = arabic[key];
    assert.equal(typeof b, typeof a, `${here}: type differs`);
    if (typeof a === "string") {
      assert.ok(ARABIC_LETTER.test(b as string), `${here}: no Arabic letters in "${b}"`);
    } else if (typeof a === "function") {
      for (const fn of [a, b] as ((...args: never[]) => unknown)[]) {
        const out = sampleCall(fn);
        assert.equal(typeof out, "string", `${here}: did not return a string`);
        assert.ok((out as string).length > 0, `${here}: returned an empty string`);
      }
      assert.ok(
        ARABIC_LETTER.test(sampleCall(b as (...args: never[]) => unknown) as string),
        `${here}: Arabic function returned no Arabic letters`,
      );
    } else if (Array.isArray(a)) {
      assert.ok(Array.isArray(b), `${here}: not an array in Arabic`);
      assert.equal((b as unknown[]).length, a.length, `${here}: array length differs`);
      for (const item of b as string[])
        assert.ok(ARABIC_LETTER.test(item), `${here}: no Arabic letters in "${item}"`);
    } else if (a && typeof a === "object") {
      compare(a as Group, b as Group, here);
    }
  }
}

test("every station key exists in Arabic with the same type", () => {
  compare(en.station as unknown as Group, ar.station as unknown as Group, "station");
});

test("station strings keep the separator readable in both languages", () => {
  assert.equal(en.station.listSeparator, ", ");
  // The Arabic separator is the Arabic comma; it has no letters, so check it directly.
  assert.ok(ar.station.listSeparator.includes("،"));
});

test("plural helpers give Western digits and natural Arabic", () => {
  assert.equal(ar.station.minutes(1), "دقيقة واحدة");
  assert.equal(ar.station.minutes(2), "دقيقتان");
  assert.equal(ar.station.minutes(40), "40 دقيقة");
  assert.equal(ar.station.questionCount(30), "30 سؤالاً");
  assert.match(ar.station.startBy("10:15", 2), /مدة دقيقتين/);
  assert.equal(
    en.station.startBy("10:15", 2),
    "Press Start before 10:15, or this exam closes. If nothing happens on this screen for 2 minutes, you are signed out; sign in again to come back.",
  );
});

test("spec 015 screens have their exact wording in both languages", () => {
  assert.equal(en.station.continueAs("Sara"), "Continue as Sara");
  assert.match(ar.station.continueAs("Sara"), /Sara/);
  assert.equal(en.station.useAnotherAccount, "Use another account");
  assert.equal(en.station.candidateThanks, "Thank you, your answers were submitted");
  assert.equal(en.station.error.EXAM_SIGN_IN_LOCKED, "Too many attempts. Try again in 15 minutes.");
  assert.equal(
    en.station.error.EXAM_SESSION_ENDED,
    "Your exam session ended. Sign in again to continue.",
  );
  assert.ok(ARABIC_LETTER.test(ar.station.error.EXAM_SIGN_IN_LOCKED));
  assert.equal(en.station.steps.length, ar.station.steps.length);
  assert.equal(en.station.candidateSteps.length, ar.station.candidateSteps.length);
});

test("no station string mentions a device, pairing or a candidate code", () => {
  const all: string[] = [];
  const collect = (group: Group) => {
    for (const value of Object.values(group)) {
      if (typeof value === "string") all.push(value);
      else if (typeof value === "function") all.push(sampleCall(value as never) as string);
      else if (Array.isArray(value)) all.push(...(value as string[]));
      else if (value && typeof value === "object") collect(value as Group);
    }
  };
  collect(en.station as unknown as Group);
  for (const text of all) assert.doesNotMatch(text, /device|pairing|candidate code/i, text);
  const arabic: string[] = [];
  const collectAr = (group: Group) => {
    for (const value of Object.values(group)) {
      if (typeof value === "string") arabic.push(value);
      else if (value && typeof value === "object" && !Array.isArray(value))
        collectAr(value as Group);
    }
  };
  collectAr(ar.station as unknown as Group);
  // جهاز = device, رمز المتقدّم = candidate code
  for (const text of arabic) assert.doesNotMatch(text, /جهاز|رمز المتقدّم/, text);
});

test("Arabic strings run right to left", () => {
  assert.equal(stringsFor("ar").dir, "rtl");
  assert.equal(stringsFor("ar").lang, "ar");
  assert.equal(stringsFor("en").dir, "ltr");
  assert.equal(stringsFor(null).station.brand, en.station.brand);
});
