// Employee assessment screens: one translation file per language, same keys,
// Arabic switches direction, and server text falls back to English visibly.
import assert from "node:assert/strict";
import test from "node:test";
import { ar } from "./i18n/ar.ts";
import { en } from "./i18n/en.ts";
import { closesFor, pick, spokenFor, stringsFor } from "./i18n/index.ts";

const ARABIC = /[؀-ۿ]/;

function walk(english: unknown, arabic: unknown, path: string) {
  assert.equal(typeof arabic, typeof english, `${path}: type differs`);
  if (typeof english === "function") {
    const sample = (english as (...a: unknown[]) => unknown)(3, 7);
    const translated = (arabic as (...a: unknown[]) => unknown)(3, 7);
    assert.equal(typeof translated, typeof sample, `${path}()`);
    if (typeof translated === "string" && path !== "scalePoint")
      assert.match(translated, ARABIC, `${path}() is not Arabic`);
    return;
  }
  if (english && typeof english === "object") {
    assert.deepEqual(
      Object.keys(arabic as object).sort(),
      Object.keys(english).sort(),
      `${path}: keys differ`,
    );
    for (const key of Object.keys(english))
      walk(
        (english as Record<string, unknown>)[key],
        (arabic as Record<string, unknown>)[key],
        path ? `${path}.${key}` : key,
      );
    return;
  }
  if (typeof english === "string" && !["dir", "lang"].includes(path))
    assert.match(arabic as string, ARABIC, `${path} is not Arabic`);
}

test("ar.ts has every en.ts key, translated", () => {
  walk(en, ar, "");
});

test("Arabic mode is right to left", () => {
  assert.equal(stringsFor("ar").dir, "rtl");
  assert.equal(stringsFor("en").dir, "ltr");
  assert.equal(stringsFor(null).dir, "ltr");
});

test("numbers stay Western digits in Arabic strings", () => {
  assert.equal(ar.partOf(1, 7), "الجزء 1 من 7");
  assert.equal(ar.questionOf(4, 30), "السؤال 4 من 30");
  assert.match(ar.timeLimit(30), /^الحد الزمني: 30 دقيقة/);
  assert.match(ar.timeLimit(5), /5 دقائق/);
});

test("server text falls back to English and says so", () => {
  assert.deepEqual(pick("Hello", "مرحباً", "ar"), { text: "مرحباً", fallback: false, lang: "ar" });
  assert.deepEqual(pick("Hello", "", "ar"), { text: "Hello", fallback: true, lang: "en" });
  assert.deepEqual(pick("Hello", "مرحباً", "en"), { text: "Hello", fallback: false, lang: "en" });
  assert.deepEqual(pick("", "", "ar"), { text: "", fallback: false, lang: "en" });
});

test("closing and timer wording in both languages", () => {
  const now = Date.parse("2026-12-13T10:00:00Z");
  assert.equal(closesFor(en, "2026-12-16T12:00:00Z", now), "Closes in 3 days");
  assert.equal(closesFor(ar, "2026-12-16T12:00:00Z", now), "يُغلق بعد 3 أيام");
  assert.equal(closesFor(ar, null, now), "بلا تاريخ إغلاق");
  assert.equal(spokenFor(en, 5 * 60_000), "About 5 minutes left");
  assert.equal(spokenFor(ar, 30_000), "بقي أقل من دقيقة");
});

test("no developer wording in the purpose lines", () => {
  for (const strings of [en, ar])
    for (const line of Object.values(strings.purpose)) {
      assert.doesNotMatch(line, /spec|local test|\(/i);
    }
});
