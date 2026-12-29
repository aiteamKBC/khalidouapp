// Spec 023, M7: the addresses of the leaderboard and the statistics in the dashboard.
// node --experimental-strip-types --test src/features/auction-houses/performance-pages.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { parsePageSearch } from "./model/access.ts";
import { averageOver, bidsWon } from "./model/performance.ts";
import { csvName, leaderboardCsv, statisticsCsv } from "./model/statistics-csv.ts";
import type { LeaderRow, StatRow } from "./model/types.ts";

test("an address keeps the month, the house and the person, and nothing else", () => {
  assert.deepEqual(parsePageSearch({ period: "2026-12", house: "h1", who: "p1", tab: "x" }), {
    period: "2026-12",
    house: "h1",
    who: "p1",
  });
  assert.deepEqual(parsePageSearch({ period: "all" }), { period: "all" });
  assert.deepEqual(parsePageSearch({}), {});
});

test("a month that cannot exist is this month", () => {
  for (const period of ["2026-13", "2026-00", "2026-1", "December", "", 202612, null])
    assert.deepEqual(parsePageSearch({ period, house: " " }), {});
});

const row = (name: string, points: number, hidden = false): StatRow => ({
  person: { id: name, kind: "employee", name, avatar_url: null, team_id: null, arms: null },
  team: null,
  points,
  average: hidden ? null : 20.25,
  ratio: hidden ? null : points / 20.25,
  band: hidden ? null : "on",
  measures: {
    bids: 3,
    won: 1,
    done: 2,
    requested: 1,
    on_time: 1,
    with_deadline: 2,
    returns: 0,
    tickets: 0,
    strikes: hidden ? null : 1,
    tracked_seconds: hidden ? null : 3661,
  },
});

test("the file has every row, exact points, Arabic names, and no cell that a spreadsheet would run", () => {
  const names = [
    "نور سامي",
    '=HYPERLINK("http://x")',
    "+1",
    "-1",
    "@SUM(A1)",
    "\t=1",
    "\r=1",
    "Fouad, Salma",
  ];
  const file = statisticsCsv(
    names.map((name, i) => row(name, i ? 0.15 : 16.5)),
    "ar",
  );
  assert.equal(file.charCodeAt(0), 0xfeff);
  assert.ok(file.includes("نور سامي,,16.5,20.25"));
  assert.ok(file.includes("+1,,0.15,"));
  assert.ok(file.includes('"\'=HYPERLINK(""http://x"")"'));
  assert.ok(file.includes('"Fouad, Salma"'));
  // Without the "m" flag: there "^" also matches after a lone return inside a quoted cell, which starts no cell.
  assert.equal(/(^|,|\n)"?[=+\-@\t\r](?!\n)/.test(file.slice(1).replaceAll("\r\n", "\n")), false);
  assert.equal(
    statisticsCsv(
      Array.from({ length: 250 }, (_, i) => row(`P${i}`, i)),
      "en",
    )
      .trimEnd()
      .split("\r\n").length,
    251,
  );
});

test("a number nobody may see is an empty cell, never 0", () => {
  assert.ok(
    statisticsCsv([row("Lina", 12, true)], "en").includes("Lina,,12,,,,3,1,2,1,1,2,0,0,,\r\n"),
  );
});

test("a colleague's number of bids is not shown and not exported", () => {
  const one = row("Lina", 12);
  assert.equal(bidsWon(one.measures).en, "1 of 3");
  one.measures.bids = null;
  assert.equal(bidsWon(one.measures).en, "1");
  assert.ok(statisticsCsv([one], "en").includes(",,1,2,1,1,2,0,0,"));
});

test("the name of the file holds the period and the house, and no person", () => {
  assert.equal(
    csvName("2026-12", { name: { en: "The Studio", ar: "الاستوديو" } }, "en"),
    "statistics-2026-12-The-Studio.csv",
  );
  assert.equal(csvName("all", null, "ar"), "statistics-all-time.csv");
});

test("the page says whom the average counts, and nothing when it makes no difference", () => {
  const rows = [row("Nour", 33), row("Salma", 12.5), row("Dina", 0)];
  assert.match(averageOver(rows, { points: 45.5, average: 22.75 })!.en, /who have points/);
  assert.match(averageOver(rows, { points: 45.5, average: 15.17 })!.en, /everyone who takes part/);
  assert.equal(averageOver(rows.slice(0, 2), { points: 45.5, average: 22.75 }), null);
  assert.equal(averageOver(rows, { points: 45.5, average: null }), null);
});

test("the ranking as a file: every place, exact points, and nothing where nothing is known", () => {
  const line = (
    place: number,
    name: string,
    points: number,
    moved: number | null,
    gain: number | null,
  ): LeaderRow => ({
    place,
    person: row(name, 0).person,
    team: { en: "Design", ar: "" },
    points,
    moved,
    gain,
    trend: [],
  });
  const file = leaderboardCsv(
    [
      line(1, "Nour", 16.5, 2, 0.15),
      line(1, "=1+1", 16.5, null, null),
      line(3, "Salma", 0.15, -1, -3.25),
    ],
    "ar",
  );
  assert.equal(file.charCodeAt(0), 0xfeff);
  assert.deepEqual(file.trimEnd().split("\r\n").slice(1), [
    "1,Nour,Design,16.5,2,0.15",
    "1,'=1+1,Design,16.5,,",
    "3,Salma,Design,0.15,-1,-3.25",
  ]);
  assert.equal(csvName("2026-12", null, "en", "leaderboard"), "leaderboard-2026-12.csv");
});
