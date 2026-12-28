// Spec 023, M7: the addresses of the leaderboard and the statistics in the dashboard.
// node --experimental-strip-types --test src/features/auction-houses/performance-pages.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { parsePageSearch, withoutRefused } from "./model/access.ts";
import { averageOver } from "./model/performance.ts";
import { csvName, statisticsCsv } from "./model/statistics-csv.ts";
import type { StatRow } from "./model/types.ts";

test("an address keeps the month, the house and the person, and nothing else", () => {
  assert.deepEqual(parsePageSearch({ period: "2026-12", house: "h1", who: "p1", tab: "x" }), { period: "2026-12", house: "h1", who: "p1" });
  assert.deepEqual(parsePageSearch({ period: "all" }), { period: "all" });
  assert.deepEqual(parsePageSearch({}), {});
});

test("a month that cannot exist is this month", () => {
  for (const period of ["2026-13", "2026-00", "2026-1", "December", "", 202612, null])
    assert.deepEqual(parsePageSearch({ period, house: " " }), {});
});

test("an old link to a house that is gone falls back to all houses, in the same month", () => {
  assert.deepEqual(withoutRefused({ period: "2026-11", house: "h9", who: "p1" }, "HOUSE_NOT_FOUND"), { period: "2026-11", who: "p1" });
  assert.deepEqual(withoutRefused({ period: "2031-01", house: "h1" }, "BAD_PERIOD"), { house: "h1" });
});

test("a refusal that leaving something out cannot cure is shown, never asked again without end", () => {
  assert.equal(withoutRefused({}, "HOUSE_NOT_FOUND"), null);
  assert.equal(withoutRefused({ house: "h1" }, "BAD_PERIOD"), null);
  assert.equal(withoutRefused({ house: "h1", period: "2026-11" }, "NETWORK_ERROR"), null);
});

const row = (name: string, points: number, hidden = false): StatRow => ({
  person: { id: name, kind: "employee", name, avatar_url: null, team_id: null, arms: null }, team: null, points,
  average: hidden ? null : 20.25, ratio: hidden ? null : points / 20.25, band: hidden ? null : "on",
  measures: { bids: 3, won: 1, done: 2, on_time: 1, with_deadline: 2, returns: 0, tickets: 0, strikes: hidden ? null : 1, tracked_seconds: hidden ? null : 3661 },
});

test("the file has every row, exact points, Arabic names, and no cell that a spreadsheet would run", () => {
  const names = ["نور سامي", "=HYPERLINK(\"http://x\")", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1", "Fouad, Salma"];
  const file = statisticsCsv(names.map((name, i) => row(name, i ? 0.15 : 16.5)), "ar");
  assert.equal(file.charCodeAt(0), 0xfeff);
  assert.ok(file.includes("نور سامي,,16.5,20.25"));
  assert.ok(file.includes("+1,,0.15,"));
  assert.ok(file.includes("\"'=HYPERLINK(\"\"http://x\"\")\""));
  assert.ok(file.includes("\"Fouad, Salma\""));
  assert.equal(/(^|,|\n)"?[=+\-@\t\r](?!\n)/m.test(file.slice(1).replaceAll("\r\n", "\n")), false);
  assert.equal(statisticsCsv(Array.from({ length: 250 }, (_, i) => row(`P${i}`, i)), "en").trimEnd().split("\r\n").length, 251);
});

test("a number nobody may see is an empty cell, never 0", () => {
  assert.ok(statisticsCsv([row("Lina", 12, true)], "en").includes("Lina,,12,,,,3,1,2,1,2,0,0,,\r\n"));
});

test("the name of the file holds the period and the house, and no person", () => {
  assert.equal(csvName("2026-12", { name: { en: "The Studio", ar: "الاستوديو" } }, "en"), "statistics-2026-12-The-Studio.csv");
  assert.equal(csvName("all", null, "ar"), "statistics-all-time.csv");
});

test("the page says whom the average counts, and nothing when it makes no difference", () => {
  const rows = [row("Nour", 33), row("Salma", 12.5), row("Dina", 0)];
  assert.match(averageOver(rows, { points: 45.5, average: 22.75 })!.en, /who have points/);
  assert.match(averageOver(rows, { points: 45.5, average: 15.17 })!.en, /everyone who takes part/);
  assert.equal(averageOver(rows.slice(0, 2), { points: 45.5, average: 22.75 }), null);
  assert.equal(averageOver(rows, { points: 45.5, average: null }), null);
});
