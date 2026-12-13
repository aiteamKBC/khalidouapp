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
  assert.match(ar.station.codeWorksFor(2, 15, "17:40"), /ساعتين و15 دقيقة/);
  assert.match(ar.station.codeWorksFor(0, 2, ""), /دقيقتين/);
  assert.equal(en.station.codeWorksFor(1, 1, ""), "Your code works for 1 hour and 1 minute more.");
});

test("Arabic strings run right to left", () => {
  assert.equal(stringsFor("ar").dir, "rtl");
  assert.equal(stringsFor("ar").lang, "ar");
  assert.equal(stringsFor("en").dir, "ltr");
  assert.equal(stringsFor(null).station.brand, en.station.brand);
});
