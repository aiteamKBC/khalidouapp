import { test } from "node:test";
import assert from "node:assert/strict";
import type { Card, Column, HouseBadge, Meaning, OwnVersion, TaskDetail } from "./model/types.ts";
import {
  cardFrom,
  columnOf,
  dropOn,
  due,
  duration,
  fileSize,
  groupByHouse,
  newestVersions,
  replaceCard,
  sharedPart,
  tookDays,
  versionName,
} from "./model/work.ts";

const column = (id: string, meaning: Meaning): Column => ({
  id,
  name: { en: id, ar: "" },
  meaning,
});
const COLUMNS = [
  column("bids", "auction"),
  column("todo", "held"),
  column("doing", "working"),
  column("polish", "working"),
  column("sent", "submitted"),
  column("check", "review"),
  column("end", "done"),
];
const at = (id: string) => COLUMNS.find((one) => one.id === id)!;
const card = (change: Partial<Card> = {}): Card => ({
  id: "t1",
  house_id: "h1",
  title: "Task",
  meaning: "held",
  column_id: "todo",
  position: 0,
  priority: null,
  labels: [],
  blocked: false,
  deadline: null,
  points: 10,
  checklist: { done: 0, total: 0 },
  holder: null,
  can_move: true,
  auction: null,
  mine: null,
  helpers: 0,
  open_tickets: 0,
  lot: null,
  routine: null,
  requested: false,
  points_hidden: false,
  came_back: false,
  ...change,
});

test("the holder moves between given and working columns, including two working ones", () => {
  assert.equal(dropOn(card(), at("doing"), COLUMNS).kind, "move");
  const working = card({ meaning: "working", column_id: "doing" });
  assert.equal(dropOn(working, at("polish"), COLUMNS).kind, "move");
  assert.equal(dropOn(working, at("todo"), COLUMNS).kind, "move");
});

test("dropping a card where it already is does nothing", () => {
  assert.equal(dropOn(card(), at("todo"), COLUMNS).kind, "same");
  // Its own column was removed, so it is drawn in the first one that fits.
  assert.equal(dropOn(card({ column_id: "gone" }), at("todo"), COLUMNS).kind, "same");
});

test("a move that is a decision is refused in words, in both languages", () => {
  for (const id of ["bids", "sent", "check", "end"]) {
    const drop = dropOn(card(), at(id), COLUMNS);
    assert.equal(drop.kind, "refused", id);
    if (drop.kind !== "refused") continue;
    assert.match(drop.reason.en, /^[A-Z].+\.$/);
    assert.match(drop.reason.ar, /[\u0600-\u06ff]/);
  }
});

test("each refusal gives its own reason", () => {
  const reason = (change: Partial<Card>) => {
    const drop = dropOn(card(change), at("doing"), COLUMNS);
    return drop.kind === "refused" ? drop.reason.en : drop.kind;
  };
  assert.match(reason({ can_move: false }), /person doing the work/);
  assert.match(reason({ can_move: false, blocked: true }), /blocked/);
  assert.match(reason({ meaning: "submitted", column_id: "sent", can_move: false }), /handed in/);
  assert.match(reason({ meaning: "auction", column_id: "bids", can_move: false }), /open for bids/);
});

test("a card whose column changed meaning goes to one that fits", () => {
  assert.equal(columnOf({ column_id: "polish", meaning: "working" }, COLUMNS)?.id, "polish");
  assert.equal(columnOf({ column_id: "sent", meaning: "working" }, COLUMNS)?.id, "doing");
});

test("deadline wording: late, today, tomorrow and days left", () => {
  assert.deepEqual(due(-1, "working"), {
    tone: "late",
    text: { en: "1 day late", ar: "متأخرة يوم واحد" },
  });
  assert.equal(due(-2, "held")?.text.ar, "متأخرة يومين");
  assert.equal(due(-5, "held")?.text.en, "5 days late");
  assert.deepEqual(due(0, "held"), {
    tone: "soon",
    text: { en: "Due today", ar: "التسليم اليوم" },
  });
  assert.equal(due(1, "held")?.text.en, "Due tomorrow");
  assert.deepEqual(due(2, "held"), { tone: "calm", text: { en: "2 days left", ar: "باقي يومان" } });
  assert.equal(due(3, "held")?.text.ar, "باقي 3 أيام");
  assert.equal(due(12, "held")?.text.ar, "باقي 12 يومًا");
});

test("work that was handed in is never called late", () => {
  for (const meaning of ["submitted", "review", "done"] as const)
    assert.equal(due(-3, meaning), null);
});

test("durations and file sizes", () => {
  assert.equal(duration(0).en, "0 min");
  assert.equal(duration(59 * 60 + 59).en, "59 min");
  assert.equal(duration(2 * 3600).en, "2 h");
  assert.equal(duration(2 * 3600 + 5 * 60).en, "2 h 5 min");
  assert.equal(fileSize(10), "1 KB");
  assert.equal(fileSize(1.5 * 1024 * 1024), "1.5 MB");
});

test("my work is grouped by house, what can be acted on first, and nothing is lost", () => {
  const house = (id: string): HouseBadge => ({
    id,
    name: { en: id, ar: "" },
    everyone: false,
    teams: [],
  });
  const groups = groupByHouse(
    [house("h1"), house("empty"), house("h2")],
    [
      card({ id: "done", meaning: "done" }),
      card({ id: "later", deadline: "2027-02-01" }),
      card({ id: "undated" }),
      card({ id: "sooner", deadline: "2027-01-05" }),
      card({ id: "doing", meaning: "working" }),
      card({ id: "second", house_id: "h2" }),
      card({ id: "stray", house_id: "unknown" }),
    ],
  );
  assert.deepEqual(
    groups.map((group) => [group.house.id, group.cards.map((one) => one.id)]),
    [
      ["h1", ["doing", "sooner", "later", "undated", "done"]],
      ["h2", ["second"]],
      ["other", ["stray"]],
    ],
  );
});

test("replacing a card keeps the others and never adds one", () => {
  const cards = [card({ id: "a" }), card({ id: "b" })];
  assert.deepEqual(
    replaceCard(cards, card({ id: "b", title: "New" })).map((one) => one.title),
    ["Task", "New"],
  );
  assert.equal(replaceCard(cards, card({ id: "c" })).length, 2);
});

test("a card shows the reader's own part only when the points are divided", () => {
  const helper = { role: "helper", percent: 30, points: 16.5 } as const;
  assert.deepEqual(sharedPart(card({ points: 55, mine: helper })), helper);
  const holder = { role: "holder", percent: 70, points: 38.5 } as const;
  assert.deepEqual(sharedPart(card({ points: 55, mine: holder, helpers: 1 })), holder);
  assert.equal(
    sharedPart(card({ points: 55, mine: { role: "holder", percent: 100, points: 55 } })),
    null,
  );
  assert.equal(sharedPart(card({ helpers: 2 })), null);
});

test("a card keeps its version and whether its points are hidden when the task is read again", () => {
  const routine = { id: "r1", name: { en: "Monthly videos", ar: "" }, number: 4 };
  const whole = {
    ...card({ routine, points: null, points_hidden: true }),
    description: "Only in the task",
  } as unknown as TaskDetail;
  assert.deepEqual(cardFrom(whole), card({ routine, points: null, points_hidden: true }));
});

test("a person's own versions stand newest first and keep their exact points", () => {
  const own = (number: number, points: number): OwnVersion => ({
    number,
    points,
    units: null,
    days: null,
    accepted_at: "2027-01-10T12:00:00Z",
  });
  const sent = [own(2, 16.5), own(10, 31.35), own(1, 0.15)];
  assert.deepEqual(
    newestVersions(sent).map((one) => [one.number, one.points]),
    [
      [10, 31.35],
      [2, 16.5],
      [1, 0.15],
    ],
  );
  assert.equal(sent[0]!.number, 2, "the server's answer is not changed");
  assert.deepEqual(newestVersions([]), []);
});

test("a version and how long it took are said in both languages", () => {
  assert.deepEqual(versionName(12), { en: "Version 12", ar: "النسخة 12" });
  const said: [number, string, string][] = [
    [0, "Took under a day", "استغرقت أقل من يوم"],
    [0.9, "Took under a day", "استغرقت أقل من يوم"],
    [1, "Took 1 day", "استغرقت يومًا واحدًا"],
    [2, "Took 2 days", "استغرقت يومين"],
    [3, "Took 3 days", "استغرقت 3 أيام"],
    [4.5, "Took 4.5 days", "استغرقت 4.5 يوم"],
    [11, "Took 11 days", "استغرقت 11 يومًا"],
  ];
  for (const [days, en, ar] of said) assert.deepEqual(tookDays(days), { en, ar });
});
