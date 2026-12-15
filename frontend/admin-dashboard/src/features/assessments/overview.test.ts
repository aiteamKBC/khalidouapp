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
  companyToday,
  daysBetween,
  defaultPeriod,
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

// 21:30 UTC on 15 Dec is already 16 Dec in Cairo (UTC+2).
const NOW = new Date("2026-12-15T09:00:00Z");
const LATE = new Date("2026-12-15T22:30:00Z");
const TEAM = "3f2a5c1e-8d4b-4a6f-9e21-0b7c6d5e4f3a";
const HR = { canSeeCandidates: true, leaderTeamIds: null };

test("default period is the last 30 days ending today in company time", () => {
  assert.deepEqual(defaultPeriod(NOW), { from: "2026-11-16", to: "2026-12-15" });
  assert.equal(daysBetween("2026-11-16", "2026-12-15"), 30);
  assert.equal(companyToday(LATE), "2026-12-16");
  assert.deepEqual(defaultPeriod(LATE), { from: "2026-11-17", to: "2026-12-16" });
  assert.deepEqual(resolveFilters({}, HR, NOW), { date_from: "2026-11-16", date_to: "2026-12-15" });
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
  assert.deepEqual(resolveFilters({ type: "candidate", team: TEAM }, leader, NOW), {
    date_from: "2026-11-16",
    date_to: "2026-12-15",
    team_id: TEAM,
  });
  const other = "11111111-2222-4333-8444-555555555555";
  assert.equal(resolveFilters({ team: other }, leader, NOW).team_id, undefined);
  assert.equal(resolveFilters({ type: "employee" }, leader, NOW).person_type, "employee");
  assert.equal(
    resolveFilters({ team: other, type: "candidate" }, HR, NOW).person_type,
    "candidate",
  );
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

test("teams below the minimum show not enough data, never 0", () => {
  const rows = teamRows([
    { team_id: "a", name: "AI", taken: 7, pass_rate: 71.4, enough_data: true },
    { team_id: "b", name: "QA", taken: 2, pass_rate: null, enough_data: false },
    { team_id: "c", name: "Ops", taken: 2, pass_rate: 0, enough_data: false },
  ]);
  assert.deepEqual(
    rows.map((row) => row.rate),
    [71.4, null, null],
  );
  assert.equal(overviewEn.charts.notEnoughDetail(2), "Not enough data (2 results)");
});

test("tile links carry the filters; pass rate adds outcome=pass", () => {
  const filters = {
    date_from: "2026-12-01",
    date_to: "2026-12-10",
    team_id: TEAM,
    person_type: "employee" as const,
  };
  assert.deepEqual(tileLink("exams_taken", filters), {
    to: "/assessments/results",
    search: { from: "2026-12-01", to: "2026-12-10", team: TEAM, type: "employee" },
  });
  assert.deepEqual(tileLink("pass_rate", filters).search, {
    from: "2026-12-01",
    to: "2026-12-10",
    team: TEAM,
    type: "employee",
    outcome: "pass",
  });
  assert.deepEqual(tileLink("average_score", { date_from: "2026-11-16", date_to: "2026-12-15" }), {
    to: "/assessments/results",
    search: { from: "2026-11-16", to: "2026-12-15" },
  });
  assert.deepEqual(tileLink("waiting_marking", filters), { to: "/assessments/marking" });
  assert.deepEqual(tileLink("candidates_in_progress", filters), { to: "/assessments/candidates" });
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
  assert.equal(formatDay("en", "2026-11-16"), "16 Nov 2026");
  const arabicDay = formatDay("ar", "2026-11-16");
  assert.match(arabicDay, /16/);
  assert.match(arabicDay, /2026/);
  assert.doesNotMatch(arabicDay, /[٠-٩]/);
  assert.equal(
    periodPhrase(overviewEn, { date_from: "2026-11-16", date_to: "2026-12-15" }, NOW),
    "last 30 days",
  );
  assert.equal(
    periodPhrase(overviewEn, { date_from: "2026-12-01", date_to: "2026-12-10" }, NOW),
    "1 Dec 2026 to 10 Dec 2026",
  );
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
