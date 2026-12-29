import { test } from "node:test";
import assert from "node:assert/strict";
import {
  around,
  away,
  change,
  dialOf,
  farthest,
  groupRule,
  groupsOf,
  mayJoin,
  onTime,
  percent,
  pickedOf,
  runsOf,
  shiftMonth,
  shownRows,
  stepsOf,
  tidyTop,
} from "./model/performance.ts";
import { cell, csvName, hours, statisticsCsv } from "./model/statistics-csv.ts";
import type { LeaderRow, Person, StatRow } from "./model/types.ts";

const person = (id: string, name = id): Person => ({
  id,
  kind: "employee",
  name,
  avatar_url: null,
  team_id: null,
  arms: null,
});
const leader = (id: string, place: number, points: number): LeaderRow => ({
  place,
  person: person(id),
  team: null,
  points,
  moved: null,
  gain: null,
  trend: [],
});
const stat = (
  id: string,
  points: number,
  ratio: number | null,
  band: StatRow["band"],
  change: Partial<StatRow> = {},
): StatRow => ({
  person: person(id),
  team: null,
  points,
  average: ratio === null ? null : 20,
  ratio,
  band,
  measures: {
    bids: 4,
    won: 2,
    done: 3,
    requested: 1,
    on_time: 2,
    with_deadline: 3,
    returns: 1,
    tickets: 0,
    strikes: null,
    tracked_seconds: null,
  },
  ...change,
});

test("months cross the year in both directions, and the arrows stop at both ends", () => {
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-12", -12), "2025-12");
  const info = { now: "2026-12", first: "2026-11" };
  assert.deepEqual(around("2026-12", info), { before: "2026-11", after: null });
  assert.deepEqual(around("2026-11", info), { before: null, after: "2026-12" });
  assert.deepEqual(around("all", info), { before: null, after: null });
});

test("all houses together are offered only when the server gave them together", () => {
  assert.equal(mayJoin({ house_id: null }, null, false), true);
  assert.equal(mayJoin({ house_id: "a" }, null, true), false);
  assert.equal(mayJoin({ house_id: "b" }, "b", true), true);
});

test("people who share a place share a step", () => {
  const steps = stepsOf([
    leader("a", 1, 30),
    leader("b", 2, 16.5),
    leader("c", 2, 16.5),
    leader("d", 4, 10),
  ]);
  assert.deepEqual(
    steps.map((step) => [step.place, step.points, step.rows.map((row) => row.person.id)]),
    [
      [1, 30, ["a"]],
      [2, 16.5, ["b", "c"]],
    ],
  );
  assert.deepEqual(
    stepsOf([leader("a", 1, 5), leader("b", 1, 5), leader("c", 3, 4)]).map((step) => step.place),
    [1, 3],
  );
  assert.deepEqual(stepsOf([]), []);
  assert.equal(stepsOf([leader("a", 1, 5)]).length, 1);
});

test("the reader's own line is never lost below the fold of a long list", () => {
  const rows = Array.from({ length: 30 }, (_, i) => leader(`p${i}`, i + 1, 100 - i));
  assert.equal(shownRows(rows, "p25", 20).own?.place, 26);
  assert.equal(shownRows(rows, "p3", 20).own, null);
  assert.equal(shownRows(rows, null, 20).own, null);
  assert.equal(shownRows(rows, "stranger", 20).own, null);
});

test("three groups from four bands, and people without points last under behind", () => {
  const groups = groupsOf([
    stat("a", 40, 2, "far_above"),
    stat("b", 24, 1.2, "above"),
    stat("c", 20, 1, "on"),
    stat("d", 5, 0.25, "below"),
    stat("e", 0, 0, "below"),
    stat("f", 0, null, null),
  ])!;
  assert.deepEqual(
    [groups.ahead, groups.track, groups.behind].map((all) => all.map((row) => row.person.id)),
    [["a", "b"], ["c"], ["d", "e", "f"]],
  );
  // Without any average nobody is ahead or behind.
  assert.equal(groupsOf([stat("a", 0, null, null)]), null);
  assert.match(groupRule("ahead", { far_above: 150, above: 115, below: 85 }).en, /115%/);
});

test("the drawing follows the chosen person, or the first one", () => {
  const rows = [stat("a", 40, 2, "far_above"), stat("b", 24, 1.2, "above")];
  assert.equal(pickedOf(rows, "b")?.person.id, "b");
  assert.equal(pickedOf(rows, "gone")?.person.id, "a");
  assert.equal(pickedOf([], "a"), null);
});

test("distances from the average", () => {
  assert.equal(away(1), "0%");
  assert.equal(away(1.155), "+15.5%");
  assert.equal(away(0.6), "\u221240%");
  assert.equal(percent(1.1499), "114.9%");
  assert.equal(percent(1.15), "115%");
  assert.equal(farthest([stat("a", 90, 9, "far_above"), stat("b", 1, 0.1, "below")]), 2);
  assert.equal(farthest([stat("a", 20, 1, "on")]), 0.25);
  assert.equal(change(16.5, 16.2), 0.3);
});

test("the dial covers itself once, for any bands", () => {
  for (const bands of [
    { far_above: 150, above: 115, below: 85 },
    { far_above: 400, above: 300, below: 20 },
    { far_above: 100, above: 100, below: 100 },
  ]) {
    const { most, arcs } = dialOf(bands);
    assert.ok(most >= 2);
    assert.equal(arcs[0]!.from, 0);
    assert.equal(arcs[2]!.to, 1);
    assert.equal(arcs[0]!.to, arcs[1]!.from);
    assert.equal(arcs[1]!.to, arcs[2]!.from);
    assert.ok(arcs.every((arc) => arc.to >= arc.from));
  }
});

test("the scale is tidy and never cuts a value off", () => {
  for (const most of [0.1, 0.35, 1, 9.99, 16.5, 41, 99, 100, 640, 12_345.75]) {
    const top = tidyTop([most, 0]);
    assert.ok(top >= most && top <= most * 2.6, `${most} -> ${top}`);
  }
  assert.equal(tidyTop([0, 0]), 10);
});

test("a hidden average leaves a gap, not a line across it", () => {
  assert.deepEqual(runsOf([null, 3, 4, null, null, 5]), [[1, 2], [5]]);
  assert.deepEqual(runsOf([null, null]), []);
});

test("on time is said against the work that had a deadline", () => {
  assert.equal(onTime({ on_time: 7, with_deadline: 8 }).en, "7 of 8");
  assert.equal(onTime({ on_time: 0, with_deadline: 0 }).en, "–");
});

test("the file keeps exact numbers and runs no formula", () => {
  assert.equal(cell(16.5), "16.5");
  assert.equal(cell(-3), "-3");
  assert.equal(cell(null), "");
  for (const start of ["=", "+", "-", "@", "\t"]) assert.ok(cell(`${start}1`).startsWith("'"));
  assert.equal(cell("\r1"), '"\'\r1"');
  assert.equal(cell('Nour, "N"'), '"Nour, ""N"""');
  const text = statisticsCsv(
    [stat("a", 1234.75, 1.155, "above", { person: person("a", "=HYPERLINK(1)") })],
    "en",
  );
  assert.ok(text.startsWith("\ufeffEmployee,"));
  const line = text.split("\r\n")[1]!.split(",");
  const head = text.slice(1).split("\r\n")[0]!.split(",");
  // By name, so a new column cannot move the check onto its neighbour.
  const under = (name: string) => {
    assert.ok(head.includes(name), name);
    return line[head.indexOf(name)];
  };
  assert.equal(under("Employee"), "'=HYPERLINK(1)");
  assert.equal(under("Points"), "1234.75");
  assert.equal(under("Percent of the average"), "115.5%");
  assert.equal(under("From requests"), "1");
  // Hidden from this reader: empty, not zero.
  assert.equal(under("Strikes"), "");
  assert.equal(under("Active time on tasks"), "");
  assert.equal(line.length, head.length);
  assert.match(statisticsCsv([], "ar"), /الموظف/);
});

test("time and file names", () => {
  assert.equal(hours(100 * 3600 + 61), "100:01:01");
  assert.equal(hours(0), "00:00:00");
  assert.equal(
    csvName("2026-12", { name: { en: "Media / House", ar: "" } }, "ar"),
    "statistics-2026-12-Media-House.csv",
  );
  assert.equal(csvName("all", null, "en"), "statistics-all-time.csv");
});
