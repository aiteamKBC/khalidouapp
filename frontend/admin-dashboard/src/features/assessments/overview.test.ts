// Spec 019 Overview helpers. node:test like the other assessment model tests:
// node --experimental-strip-types --test src/features/assessments/overview.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { overviewAr } from "./i18n/admin-overview-ar.ts";
import { overviewEn } from "./i18n/admin-overview-en.ts";
import {
  HELD_RESULTS_STATE,
  NEEDS_LINKS,
  changeText,
  MAX_PERIOD_DAYS,
  MAX_OUTSIDE,
  formatInstant,
  valuePlacement,
  SMALL_SAMPLE,
  activePreset,
  bandTone,
  barShare,
  changeTone,
  labelColumnCh,
  needsView,
  passMarkBand,
  testTone,
  withPreset,
  clampRange,
  daysBetween,
  daysInPeriod,
  periodEndingOn,
  rangeLimits,
  shortTitle,
  shownPeriod,
  smallSampleNote,
  weekLabel,
  formatDay,
  formatNumber,
  hasActiveFilters,
  isDay,
  needsEntries,
  parseOverviewSearch,
  percentChange,
  periodPhrase,
  resolveFilters,
  teamRows,
  tileLink,
} from "./model/overview.ts";

const TEAM = "3f2a5c1e-8d4b-4a6f-9e21-0b7c6d5e4f3a";
const HR = { canSeeCandidates: true, leaderTeamIds: null };
const SERVED = {
  date_from: "2026-11-16",
  date_to: "2026-12-15",
  previous_from: "2026-10-17",
  previous_to: "2026-11-15",
};

test("no dates in the URL: the server picks the period and the page shows it", () => {
  // The client never works out "today" (no hard-coded time zone).
  assert.deepEqual(resolveFilters({}, HR), {});
  assert.equal(shownPeriod({}, undefined), null);
  assert.deepEqual(shownPeriod({}, SERVED), { from: "2026-11-16", to: "2026-12-15" });
  assert.equal(
    periodPhrase(overviewEn, {}, { from: "2026-11-16", to: "2026-12-15" }),
    "last 30 days",
  );
  // Explicit URL dates win over whatever the server answered for.
  const explicit = resolveFilters({ from: "2026-12-01", to: "2026-12-10" }, HR);
  assert.deepEqual(explicit, { date_from: "2026-12-01", date_to: "2026-12-10" });
  assert.deepEqual(shownPeriod(explicit, SERVED), { from: "2026-12-01", to: "2026-12-10" });
  assert.deepEqual(periodEndingOn("2026-12-15", 90), { from: "2026-09-17", to: "2026-12-15" });
  assert.equal(daysBetween("2026-11-16", "2026-12-15"), 30);
});

test("periods are limited to 366 days", () => {
  assert.equal(MAX_PERIOD_DAYS, 366);
  assert.deepEqual(parseOverviewSearch({ from: "2025-01-01", to: "2026-01-01" }), {
    from: "2025-01-01",
    to: "2026-01-01",
  });
  assert.equal(daysBetween("2025-01-01", "2026-01-01"), 366);
  assert.deepEqual(parseOverviewSearch({ from: "2025-01-01", to: "2026-01-02" }), {});
  // Moving one end pulls the other along, keeping order and the limit.
  assert.deepEqual(clampRange("2024-01-01", "2026-12-15", "from"), {
    from: "2024-01-01",
    to: "2024-12-31",
  });
  assert.deepEqual(clampRange("2024-01-01", "2026-12-15", "to"), {
    from: "2025-12-15",
    to: "2026-12-15",
  });
  assert.deepEqual(clampRange("2026-12-20", "2026-12-15", "from"), {
    from: "2026-12-20",
    to: "2026-12-20",
  });
  assert.deepEqual(clampRange("2026-12-20", "2026-12-15", "to"), {
    from: "2026-12-15",
    to: "2026-12-15",
  });
  assert.deepEqual(rangeLimits("2026-11-16", "2026-12-15"), {
    fromMin: "2025-12-15",
    fromMax: "2026-12-15",
    toMin: "2026-11-16",
    toMax: "2027-11-16",
  });
  for (const range of [rangeLimits("2026-11-16", "2026-12-15")])
    assert.equal(daysBetween(range.fromMin, "2026-12-15"), MAX_PERIOD_DAYS);
});

test("invalid search values are dropped", () => {
  assert.deepEqual(
    parseOverviewSearch({ from: "2026-02-30", to: "2026-03-01", team: "AI", type: "boss" }),
    {},
  );
  // Reversed or half ranges drop both ends.
  assert.deepEqual(parseOverviewSearch({ from: "2026-12-10", to: "2026-12-01" }), {});
  assert.deepEqual(parseOverviewSearch({ from: "2026-12-10" }), {});
  assert.deepEqual(parseOverviewSearch({ from: 20261201, to: ["x"] }), {});
  assert.deepEqual(
    parseOverviewSearch({
      from: "2026-12-01",
      to: "2026-12-10",
      team: TEAM.toUpperCase(),
      type: "candidate",
    }),
    { from: "2026-12-01", to: "2026-12-10", team: TEAM, type: "candidate" },
  );
  assert.equal(isDay("2024-02-29"), true);
  assert.equal(isDay("2026-13-01"), false);
  assert.equal(hasActiveFilters({}), false);
  assert.equal(hasActiveFilters({ type: "employee" }), true);
});

test("leaders never ask for candidates or for another team", () => {
  const leader = { canSeeCandidates: false, leaderTeamIds: [TEAM] };
  assert.deepEqual(resolveFilters({ type: "candidate", team: TEAM }, leader), { team_id: TEAM });
  const other = "11111111-2222-4333-8444-555555555555";
  assert.equal(resolveFilters({ team: other }, leader).team_id, undefined);
  assert.equal(resolveFilters({ type: "employee" }, leader).person_type, "employee");
  assert.equal(resolveFilters({ team: other, type: "candidate" }, HR).person_type, "candidate");
});

test("change text: up, down, same and nothing to compare", () => {
  const up = changeText(overviewEn, "count", 42, 30, 30);
  assert.equal(up.direction, "up");
  assert.equal(up.text, "Up 12 (40%) vs previous 30 days");
  const down = changeText(overviewEn, "rate", 50, 61.9, 30);
  assert.equal(down.direction, "down");
  assert.equal(down.text, "Down 11.9 points vs previous 30 days");
  assert.equal(changeText(overviewEn, "score", 6.8, 6.1, 7).text, "Up 0.7 vs previous 7 days");
  assert.deepEqual(changeText(overviewEn, "rate", 61.9, 61.9, 30), {
    direction: "same",
    text: "Same as the previous 30 days",
  });
  assert.equal(changeText(overviewEn, "rate", 61.9, null, 30).direction, "none");
  assert.equal(changeText(overviewEn, "rate", null, 50, 30).direction, "none");
  assert.equal(changeText(overviewEn, "count", 0, 0, 30).direction, "none");
  // From zero: the difference, no percent.
  assert.equal(changeText(overviewEn, "count", 5, 0, 30).text, "Up 5 vs previous 30 days");
  assert.equal(percentChange(5, 0), null);
  assert.equal(percentChange(15, 10), 50);
  const arabic = changeText(overviewAr, "count", 42, 30, 30).text;
  assert.match(arabic, /^ارتفاع 12 \(40%\)/);
  assert.doesNotMatch(arabic, /[٠-٩]/, "Arabic keeps Latin digits");
});

test("team rows always show the rate and note fewer than 5 results", () => {
  const rows = teamRows(overviewEn, [
    { team_id: "a", name: "AI", taken: 7, pass_rate: 71.4 },
    { team_id: "b", name: "QA", taken: 2, pass_rate: 50 },
    { team_id: "c", name: "Ops", taken: 4, pass_rate: 0 },
    { team_id: "d", name: "HR", taken: 5, pass_rate: 80 },
  ]);
  assert.deepEqual(
    rows.map((row) => [row.pass_rate, row.note]),
    [
      [71.4, null],
      [50, "Based on 2 results"],
      [0, "Based on 4 results"],
      [80, null],
    ],
  );
});

test("tile links carry the filters; pass rate adds outcome=pass", () => {
  const filters = {
    date_from: "2026-12-01",
    date_to: "2026-12-10",
    team_id: TEAM,
    person_type: "employee" as const,
  };
  const period = { from: "2026-12-01", to: "2026-12-10" };
  assert.deepEqual(tileLink("exams_taken", filters, period), {
    to: "/assessments/results",
    search: {
      from: "2026-12-01",
      to: "2026-12-10",
      team: TEAM,
      type: "employee",
      state: "released",
    },
  });
  assert.deepEqual(tileLink("pass_rate", filters, period).search, {
    from: "2026-12-01",
    to: "2026-12-10",
    team: TEAM,
    type: "employee",
    state: "released",
    outcome: "pass",
  });
  // Default period: the link carries the period the server counted.
  assert.deepEqual(tileLink("average_score", {}, { from: "2026-11-16", to: "2026-12-15" }), {
    to: "/assessments/results",
    search: { from: "2026-11-16", to: "2026-12-15", state: "released" },
  });
  assert.deepEqual(tileLink("waiting_marking", filters, period), { to: "/assessments/marking" });
  assert.deepEqual(tileLink("candidates_in_progress", filters, period), {
    to: "/assessments/candidates",
  });
});

test("needs action hides null entries and links to the right pages", () => {
  const entries = needsEntries({ requests: 3, codes_ready: null, to_mark: 0, held_results: 1 });
  assert.deepEqual(
    entries.map((entry) => [entry.key, entry.count, entry.link.to]),
    [
      ["requests", 3, "/assessments/requests"],
      ["to_mark", 0, "/assessments/marking"],
      ["held_results", 1, "/assessments/results"],
    ],
  );
  assert.equal(NEEDS_LINKS.codes_ready.to, "/assessments/sessions");
  assert.deepEqual(NEEDS_LINKS.held_results.search, { state: HELD_RESULTS_STATE });
  assert.deepEqual(
    needsEntries({ requests: null, codes_ready: null, to_mark: null, held_results: null }),
    [],
  );
});

test("numbers and dates: Latin digits in both languages", () => {
  assert.equal(formatNumber("en", 61.94), "61.9");
  assert.equal(formatNumber("ar", 61.94), "61.9");
  assert.equal(formatNumber("ar", 1234, 0), "1,234");
  assert.equal(formatDay("en", "2026-11-16"), "16/11/2026");
  assert.equal(formatDay("en", "2026-11-16", false), "16/11");
  const arabicDay = formatDay("ar", "2026-11-16");
  assert.equal(arabicDay, "16/11/2026");
  assert.match(arabicDay, /16/);
  assert.match(arabicDay, /2026/);
  assert.doesNotMatch(arabicDay, /[٠-٩]/);
  assert.equal(
    periodPhrase(
      overviewEn,
      { date_from: "2026-12-01", date_to: "2026-12-10" },
      { from: "2026-12-01", to: "2026-12-10" },
    ),
    "01/12/2026 to 10/12/2026",
  );
});

test("fewer than 5 results behind a rate are said in words", () => {
  assert.equal(SMALL_SAMPLE, 5);
  assert.equal(smallSampleNote(overviewEn, 2), "Based on 2 results");
  assert.equal(smallSampleNote(overviewEn, 1), "Based on 1 result");
  assert.equal(smallSampleNote(overviewEn, 4), "Based on 4 results");
  assert.equal(smallSampleNote(overviewAr, 2), "بناءً على 2 نتائج");
  assert.equal(smallSampleNote(overviewEn, 5), null);
  assert.equal(smallSampleNote(overviewEn, 0), null);
  assert.equal(smallSampleNote(overviewEn, null), null);
});

test("weeks the period only partly covers are labelled with their days", () => {
  const period = { from: "2026-11-16", to: "2026-12-15" };
  // 16 Nov 2026 is a Monday: a full week. 14 Dec: only 14 and 15 Dec are inside.
  assert.equal(daysInPeriod("2026-11-16", period.from, period.to), 7);
  assert.equal(daysInPeriod("2026-12-14", period.from, period.to), 2);
  assert.equal(weekLabel(overviewEn, "2026-11-16", period), "16/11");
  assert.equal(weekLabel(overviewEn, "2026-12-14", period), "14/12 (2 days)");
  assert.equal(weekLabel(overviewEn, "2026-12-14", period, true), "14/12/2026 (2 days)");
  // A period starting mid-week: the first week counts from the start.
  assert.equal(daysInPeriod("2026-11-09", "2026-11-14", "2026-12-15"), 2);
  assert.equal(
    weekLabel(overviewEn, "2026-11-09", { from: "2026-11-14", to: "2026-12-15" }),
    "09/11 (2 days)",
  );
  assert.equal(
    weekLabel(overviewEn, "2026-11-09", { from: "2026-11-15", to: "2026-12-15" }),
    "09/11 (1 day)",
  );
  const arabic = weekLabel(overviewAr, "2026-12-14", period);
  assert.match(arabic, /\(2 أيام\)$/);
  assert.doesNotMatch(arabic, /[\u0660-\u0669]/);
});

test("long test titles are cut for the chart axis", () => {
  assert.equal(shortTitle("Logic advanced"), "Logic advanced");
  const cut = shortTitle("Customer service written communication, advanced level");
  assert.equal(cut.length <= 28, true);
  assert.match(cut, /…$/);
  assert.equal(shortTitle("  spaced   title "), "spaced title");
});

test("survey card strings: Arabic matches English and keeps Latin digits", () => {
  assert.equal(overviewEn.survey.participation(12, 40), "12 of 40 took part");
  assert.equal(overviewEn.survey.participation(3, 0), "3 took part");
  assert.equal(overviewEn.survey.responses(1), "1 response");
  assert.equal(overviewEn.survey.responses(5), "5 responses");
  assert.equal(overviewEn.survey.phase.open, "Open now");
  assert.deepEqual(Object.keys(overviewAr.survey.phase), Object.keys(overviewEn.survey.phase));
  assert.equal(overviewAr.survey.participation(12, 40), "شارك 12 من 40");
  assert.equal(overviewAr.survey.responses(5), "5 ردود");
  assert.deepEqual(keyPaths(overviewAr.survey), keyPaths(overviewEn.survey));
});

test("presets: parsed from the URL, explicit dates win, sent as preset", () => {
  assert.deepEqual(parseOverviewSearch({ range: "7d" }), { range: "7d" });
  assert.deepEqual(parseOverviewSearch({ range: "year" }), { range: "year" });
  assert.deepEqual(parseOverviewSearch({ range: "14d" }), {});
  assert.deepEqual(parseOverviewSearch({ range: "7d", from: "2026-12-01", to: "2026-12-10" }), {
    from: "2026-12-01",
    to: "2026-12-10",
  });
  assert.deepEqual(resolveFilters({ range: "90d" }, HR), { preset: "90d" });
  assert.deepEqual(resolveFilters({ range: "90d", from: "2026-12-01", to: "2026-12-10" }, HR), {
    date_from: "2026-12-01",
    date_to: "2026-12-10",
  });
  assert.equal(activePreset({}), "30d");
  assert.equal(activePreset({ range: "year" }), "year");
  assert.equal(activePreset({ from: "2026-12-01", to: "2026-12-10" }), null);
  assert.deepEqual(withPreset({ from: "2026-12-01", to: "2026-12-10", team: TEAM }, "7d"), {
    from: undefined,
    to: undefined,
    range: "7d",
    team: TEAM,
  });
  // The default preset keeps the URL clean.
  assert.equal(withPreset({ range: "7d" }, "30d").range, undefined);
  assert.equal(hasActiveFilters({ range: "7d" }), true);
  assert.equal(periodPhrase(overviewEn, { preset: "year" }, null), "this year");
  assert.equal(periodPhrase(overviewEn, { preset: "7d" }, null), "last 7 days");
  assert.equal(periodPhrase(overviewAr, {}, null), "آخر 30 يومًا");
});

test("needs action: collapse when all zero, otherwise non-zero rows highest first", () => {
  assert.equal(
    needsView({ requests: null, codes_ready: null, to_mark: null, held_results: null }).kind,
    "hidden",
  );
  const clear = needsView({ requests: 0, codes_ready: null, to_mark: 0, held_results: 0 });
  assert.deepEqual(clear, { kind: "clear", rows: [] });
  const view = needsView({ requests: 1, codes_ready: 5, to_mark: 0, held_results: 3 });
  assert.equal(view.kind, "rows");
  assert.deepEqual(
    view.rows.map((row) => [row.key, row.count]),
    [
      ["codes_ready", 5],
      ["held_results", 3],
      ["requests", 1],
    ],
  );
});

test("colour rules: pass or below by pass mark, neutral without one", () => {
  assert.equal(testTone(6.4, 6), "pass");
  assert.equal(testTone(6, 6), "pass");
  assert.equal(testTone(5.9, 6), "below");
  assert.equal(testTone(7, null), "neutral");
  assert.equal(testTone(null, 6), "neutral");
  assert.equal(bandTone({ from: 6 }, 6), "pass");
  assert.equal(bandTone({ from: 5 }, 6), "neutral");
  assert.equal(bandTone({ from: 9 }, null), "neutral");
  const bands = Array.from({ length: 10 }, (_, index) => ({ from: index, to: index + 1 }));
  assert.deepEqual(passMarkBand(bands, 6), { index: 6, position: "start" });
  assert.deepEqual(passMarkBand(bands, 6.5), { index: 6, position: "middle" });
  assert.deepEqual(passMarkBand(bands, 10), { index: 9, position: "end" });
  assert.equal(passMarkBand(bands, null), null);
  assert.equal(changeTone("pass_rate", "up"), "good");
  assert.equal(changeTone("average_score", "down"), "bad");
  assert.equal(changeTone("pass_rate", "same"), "neutral");
  assert.equal(changeTone("exams_taken", "up"), "neutral");
  assert.equal(changeTone("exams_taken", "down"), "neutral");
  assert.equal(barShare(6.5, 10), 0.65);
  assert.equal(barShare(120, 100), 1);
  assert.equal(barShare(null, 10), 0);
});

test("label column fits the longest label, within limits", () => {
  assert.equal(labelColumnCh(["AI", "QA"]), 6);
  assert.equal(labelColumnCh(["Logic advanced", "AI"]), 15);
  assert.equal(labelColumnCh(["x".repeat(80)]), 30);
  assert.equal(labelColumnCh([]), 6);
  assert.equal(labelColumnCh(["  padded  "], 2, 30), 7);
});

test("bar value placement keeps off the pass-mark tick and inside the track", () => {
  // Far from the mark: inside the bar end, or just after a very short bar.
  assert.deepEqual(valuePlacement(0.64, 0.3), { kind: "inside", end: 0.64, beforeMark: false });
  assert.deepEqual(valuePlacement(0.1, 0.6), { kind: "outside", start: 0.1, afterMark: false });
  assert.deepEqual(valuePlacement(0.5, null), { kind: "inside", end: 0.5, beforeMark: false });
  // Just below the mark: after both the bar end and the tick.
  assert.deepEqual(valuePlacement(0.55, 0.6), { kind: "outside", start: 0.6, afterMark: true });
  // Just above the mark: after the bar end, which is past the tick.
  assert.deepEqual(valuePlacement(0.65, 0.6), { kind: "outside", start: 0.65, afterMark: true });
  // Both near 1.0: inside, ending before the tick.
  assert.deepEqual(valuePlacement(0.95, 1), { kind: "inside", end: 0.95, beforeMark: true });
  assert.deepEqual(valuePlacement(1, 0.95), { kind: "inside", end: 0.95, beforeMark: true });
  // Exactly NEAR_MARK apart (0.9 vs 1.0, despite float error) is not "near": the
  // value stays inside the bar end, a full 10% short of the tick.
  assert.deepEqual(valuePlacement(0.9, 1), { kind: "inside", end: 0.9, beforeMark: false });
  assert.deepEqual(valuePlacement(0.91, 1), { kind: "inside", end: 0.91, beforeMark: true });
  // Very short bar next to a low mark: after the tick, well inside the track.
  assert.deepEqual(valuePlacement(0.02, 0.08), { kind: "outside", start: 0.08, afterMark: true });
  // Never placed after the bar beyond MAX_OUTSIDE.
  for (let share = 0; share <= 1; share += 0.05)
    for (let mark = 0; mark <= 1; mark += 0.05) {
      const place = valuePlacement(share, mark);
      if (place.kind === "outside") assert.ok(place.start <= MAX_OUTSIDE, `${share} ${mark}`);
    }
});

test("timestamps use the Results list's day/month/year helper", () => {
  assert.equal(formatInstant("en", "not a date"), "—");
  assert.match(formatInstant("ar", "2026-12-14T10:00:00Z"), /^\d{2}\/12\/2026$/);
});

/** Key paths of a strings object; functions count as leaves. */
function keyPaths(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, child]) => keyPaths(child, prefix ? `${prefix}.${key}` : key))
    .sort();
}

test("Arabic strings have exactly the English keys", () => {
  assert.deepEqual(keyPaths(overviewAr), keyPaths(overviewEn));
  for (const path of keyPaths(overviewEn)) {
    const pick = (root: unknown) =>
      path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], root);
    assert.equal(typeof pick(overviewAr), typeof pick(overviewEn), path);
    if (typeof pick(overviewEn) === "string" && path !== "lang")
      assert.ok(String(pick(overviewAr)).trim(), `${path} is empty in Arabic`);
  }
  assert.equal(overviewAr.lang, "ar");
});
