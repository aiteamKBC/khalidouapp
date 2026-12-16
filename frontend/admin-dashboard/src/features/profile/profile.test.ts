// Spec 022 Profile: pure helpers and the English/Arabic strings.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ar } from "./i18n/ar.ts";
import { en } from "./i18n/en.ts";
import { formatDay } from "./i18n/index.ts";
import {
  ARABIC_LOCALE,
  arabicDays,
  formatDisplayDay,
  formatDisplayDayTime,
} from "../../lib/display-dates.ts";
import { jdAdminAr } from "../job-descriptions/i18n/admin-ar.ts";
import {
  ABOUT_ME_MAX,
  CORRECTION_FIELDS,
  checkAboutMe,
  checkCorrection,
  cleanAboutMe,
  daysWaiting,
  filterQueue,
  hoursAndMinutes,
  initials,
  jobDescriptionWaiting,
  orderedDays,
  safeDownloadPath,
  sortQueue,
  type Profile,
  type QueueItem,
} from "./model/profile.ts";

test("about me is trimmed, empty becomes null, 1,000 characters is the limit", () => {
  assert.equal(cleanAboutMe("  hello  "), "hello");
  assert.equal(cleanAboutMe("   "), null);
  assert.equal(ABOUT_ME_MAX, 1000);
  assert.deepEqual(checkAboutMe("x".repeat(1000), null), {
    count: 1000,
    remaining: 0,
    tooLong: false,
    changed: true,
  });
  assert.equal(checkAboutMe("x".repeat(1001), null).tooLong, true);
  assert.equal(checkAboutMe("x".repeat(1001), null).remaining, -1);
  // Spaces around the text do not count and do not make a change.
  assert.equal(checkAboutMe("  same ", "same").changed, false);
  assert.equal(checkAboutMe("", null).changed, false);
  assert.equal(checkAboutMe("", "old").changed, true);
});

test("a correction needs a value of 1..500 and a comment up to 1,000", () => {
  assert.deepEqual(checkCorrection("  ", ""), {
    ok: false,
    valueMissing: true,
    valueTooLong: false,
    commentTooLong: false,
  });
  assert.equal(checkCorrection("x".repeat(500), "").ok, true);
  assert.equal(checkCorrection("x".repeat(501), "").valueTooLong, true);
  assert.equal(checkCorrection("ok", "y".repeat(1001)).commentTooLong, true);
  assert.equal(CORRECTION_FIELDS.length, 16);
  assert.ok(!CORRECTION_FIELDS.includes("salary" as never));
});

test("schedule helpers", () => {
  assert.deepEqual(orderedDays([6, 0, 3, 3, 9, -1]), [0, 3, 6]);
  assert.deepEqual(hoursAndMinutes(2400), { hours: 40, minutes: 0 });
  assert.deepEqual(hoursAndMinutes(2430), { hours: 40, minutes: 30 });
  assert.equal(hoursAndMinutes(null), null);
  assert.equal(hoursAndMinutes(-5), null);
});

const item = (
  id: string,
  status: "open" | "done",
  created: string,
  handled: string | null = null,
) =>
  ({
    kind: id.startsWith("j") ? "jd_edit" : "profile_correction",
    id,
    status,
    employee: { id: `e-${id}`, name: id },
    created_at: created,
    handled_at: handled,
    summary: "",
    link: "/",
  }) as QueueItem;

test("queue: waiting first and oldest first, then most recently handled", () => {
  const rows = [
    item("c-new", "open", "2026-12-10T10:00:00Z"),
    item("done-old", "done", "2026-11-01T10:00:00Z", "2026-11-02T10:00:00Z"),
    item("j-old", "open", "2026-12-01T10:00:00Z"),
    item("done-new", "done", "2026-11-20T10:00:00Z", "2026-12-12T10:00:00Z"),
  ];
  assert.deepEqual(
    sortQueue(rows).map((row) => row.id),
    ["j-old", "c-new", "done-new", "done-old"],
  );
  assert.deepEqual(
    filterQueue(sortQueue(rows), "open", "any").map((row) => row.id),
    ["j-old", "c-new"],
  );
  assert.deepEqual(
    filterQueue(rows, "all", "jd_edit").map((row) => row.id),
    ["j-old"],
  );
  assert.deepEqual(filterQueue(rows, "done", "jd_edit"), []);
});

test("days waiting, initials, safe download paths", () => {
  const now = Date.parse("2026-12-16T09:00:00Z");
  assert.equal(daysWaiting("2026-12-16T08:00:00Z", now), 0);
  assert.equal(daysWaiting("2026-12-13T08:00:00Z", now), 3);
  assert.equal(daysWaiting(null, now), null);
  assert.equal(daysWaiting("nonsense", now), null);
  assert.equal(initials("Mona Test"), "MT");
  assert.equal(initials("منى"), "م");
  assert.equal(initials("  "), "?");
  assert.equal(safeDownloadPath("/api/v1/x.pdf"), "/api/v1/x.pdf");
  assert.equal(safeDownloadPath("//evil.test/x.pdf"), null);
  assert.equal(safeDownloadPath("https://evil.test/x.pdf"), null);
});

test("the Profile tab dot follows job_description.pending", () => {
  const base = { job_description: null } as unknown as Profile;
  assert.equal(jobDescriptionWaiting(undefined), false);
  assert.equal(jobDescriptionWaiting(base), false);
  assert.equal(
    jobDescriptionWaiting({ ...base, job_description: { pending: { number: 2 } } }),
    true,
  );
  assert.equal(jobDescriptionWaiting({ ...base, job_description: { pending: null } }), false);
});

function shape(value: unknown): unknown {
  if (typeof value === "function") return "fn";
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value as object)
        .sort()
        .map((key) => [key, shape((value as Record<string, unknown>)[key])]),
    );
  return typeof value;
}

test("Arabic has every English string, right to left", () => {
  assert.deepEqual(shape(ar), shape(en));
  assert.equal(ar.dir, "rtl");
  assert.equal(en.dir, "ltr");
  for (const field of CORRECTION_FIELDS) {
    assert.ok(en.fields[field]);
    assert.ok(ar.fields[field]);
  }
  assert.equal(en.work.serviceText(3, 11), "3 years, 11 months");
  assert.equal(en.work.serviceText(0, 0), "0 months");
  assert.equal(en.work.serviceText(1, 0), "1 year");
  assert.equal(ar.work.serviceText(2, 1), "سنتان وشهر");
});

test("Profile and job descriptions share one date format and one Arabic locale", () => {
  assert.equal(ar.locale, ARABIC_LOCALE);
  assert.equal(ARABIC_LOCALE, "ar-EG-u-nu-latn");
  // A plain day reads the same in every zone; English is "16 Dec 2026".
  assert.equal(formatDisplayDay("2026-12-16", "en"), "16 Dec 2026");
  assert.equal(formatDay(en, "2026-12-16"), formatDisplayDay("2026-12-16", "en"));
  // Arabic keeps Latin digits (no ٠-٩).
  const arabic = formatDay(ar, "2026-12-16") ?? "";
  assert.match(arabic, /16/);
  assert.match(arabic, /2026/);
  assert.doesNotMatch(arabic, /[\u0660-\u0669]/);
  assert.equal(formatDisplayDay(null), null);
  assert.equal(formatDisplayDay("not a date"), null);
  assert.equal(en.documents.approved("16 Dec 2026"), "Approved on 16 Dec 2026");
});

test("HR timestamps are shown in the company time zone", () => {
  // 23:30 UTC on 15 Dec is 16 Dec in Cairo (UTC+2).
  const iso = "2026-12-15T23:30:00Z";
  assert.equal(formatDisplayDay(iso, "en", "Africa/Cairo"), "16 Dec 2026");
  assert.equal(formatDisplayDay(iso, "en", "UTC"), "15 Dec 2026");
  assert.equal(formatDisplayDayTime(iso, "en", "Africa/Cairo"), "16 Dec 2026, 01:30");
  assert.doesNotMatch(formatDisplayDayTime(iso, "ar", "Africa/Cairo") ?? "", /[\u0660-\u0669]/);
  // An unknown zone falls back to the viewer's zone instead of failing.
  assert.ok(formatDisplayDay(iso, "en", "Not/AZone"));
});

test("Arabic day counts use the Arabic plural rules", () => {
  assert.equal(arabicDays(1), "يوم واحد");
  assert.equal(arabicDays(2), "يومان");
  assert.equal(arabicDays(3), "3 أيام");
  assert.equal(arabicDays(10), "10 أيام");
  assert.equal(arabicDays(11), "11 يومًا");
  assert.equal(arabicDays(99), "99 يومًا");
  assert.equal(arabicDays(100), "100 يوم");
  assert.equal(arabicDays(103), "103 أيام");
  assert.equal(ar.queue.daysText(0), "اليوم");
  assert.equal(ar.queue.daysText(2), "يومان");
  assert.equal(jdAdminAr.list.row.days(11), "11 يومًا");
});
