import assert from "node:assert/strict";
import test from "node:test";
import { ar } from "../src/i18n/ar.ts";
import { en } from "../src/i18n/en.ts";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

test("English and Arabic have the same keys", () => {
  assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort());
});

test("every string is filled and keeps the same placeholders", () => {
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    assert.ok(en[key].trim().length > 0, `en ${key}`);
    assert.ok(ar[key].trim().length > 0, `ar ${key}`);
    assert.deepEqual(placeholders(ar[key]), placeholders(en[key]), key);
  }
});

test("the ticket refusal messages exist for every code the tracker shows", () => {
  for (const code of [
    "OWN_DEVICE_EXAMS_OFF",
    "EMPLOYEE_NOT_ACTIVE",
    "DEVICE_NOT_ASSIGNED",
    "DEVICE_CHANGE_PENDING",
    "TRACKER_TOO_OLD",
    "EXAM_DEVICE_NOT_CONFIRMED",
    "NETWORK",
    "NOT_SIGNED_IN",
    "UNKNOWN",
  ]) {
    assert.ok(`as.refusal.${code}` in en, code);
  }
});

test("exam times can be shown in the company time zone; an unknown zone falls back", async () => {
  const { formatDate, formatDateTime } = await import("../src/i18n/index.ts");
  // 22:30 UTC on 1 March is already 2 March, 00:30 in Cairo (UTC+2).
  const value = "2027-03-01T22:30:00+00:00";
  assert.match(formatDateTime("en", value, "Africa/Cairo"), /2 Mar.*00:30/);
  assert.match(formatDateTime("en", value, "UTC"), /1 Mar.*22:30/);
  assert.equal(formatDate("en", value, "Africa/Cairo"), "2 Mar 2027");
  assert.equal(formatDateTime("en", value, "Not/AZone"), formatDateTime("en", value));
  assert.equal(formatDateTime("en", "not a date", "UTC"), "");
});
