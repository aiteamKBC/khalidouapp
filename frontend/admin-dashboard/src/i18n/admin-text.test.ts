import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { adminArabic } from "./admin-ar.ts";
import { AdminTextContext, createAdminText, english, useAdminText } from "./admin-text.ts";
import { adminAreaProps, parseAdminLanguage } from "../features/assessments/i18n/admin.ts";
import { formatDurationSeconds, formatMinutes } from "../lib/format.ts";

const arabic = createAdminText(adminArabic);

test("English is the fallback and the saved admin choice changes language and direction together", () => {
  for (const saved of [null, undefined, "invalid", "en"]) {
    assert.deepEqual(adminAreaProps(parseAdminLanguage(saved)), { dir: "ltr", lang: "en" });
  }
  assert.deepEqual(adminAreaProps(parseAdminLanguage("ar")), { dir: "rtl", lang: "ar" });
});

test("the shared UI stays in English outside the Arabic admin tree", () => {
  function Overview() {
    const tx = useAdminText();
    return createElement("h1", { dir: tx.rtl ? "rtl" : "ltr" }, tx("Overview"));
  }
  assert.equal(renderToStaticMarkup(createElement(Overview)), '<h1 dir="ltr">Overview</h1>');
  assert.equal(
    renderToStaticMarkup(
      createElement(AdminTextContext.Provider, { value: arabic }, createElement(Overview)),
    ),
    '<h1 dir="rtl">نظرة عامة</h1>',
  );
  assert.equal(renderToStaticMarkup(createElement(Overview)), '<h1 dir="ltr">Overview</h1>');
});

test("each Arabic message preserves all the dynamic slots in the English copy", () => {
  const slots = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort();
  for (const [key, value] of Object.entries(adminArabic)) {
    assert.ok(value.trim(), key);
    assert.deepEqual(slots(value), slots(key), key);
    assert.equal(english.label(key), key);
  }
});

test("search text, identifiers and placeholder-like input are interpolated once, unchanged", () => {
  const value = "Active {0} $& جهاز-17";
  assert.equal(
    arabic('No devices match "{0}".', value),
    "لا توجد أجهزة تطابق «Active {0} $& جهاز-17».",
  );
  assert.equal(
    english('No devices match "{0}".', value),
    'No devices match "Active {0} $& جهاز-17".',
  );
  assert.equal(arabic.label("unknown status"), "unknown status");
  assert.equal(arabic.label("constructor"), "constructor");
});

test("localized time units preserve durations and day boundaries", () => {
  assert.equal(english.time(formatMinutes(75)), "1h 15m");
  assert.equal(arabic.time(formatMinutes(75)), "1 س 15 د");
  assert.equal(arabic.time(formatDurationSeconds(25)), "25 ث");
  assert.equal(arabic.time("12:15 AM (+1 day)"), "12:15 ص (اليوم التالي)");
  assert.equal(arabic.time("5m ago"), "منذ 5 د");
});
