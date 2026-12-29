/** Routine tasks: `npm run test:auction-houses`. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { activitySentence } from "./model/activity.ts";
import { auctionBody } from "./model/auction-terms.ts";
import { payouts, postedLine } from "./model/handing-in.ts";
import { ownerKeeps } from "./model/helper-shares.ts";
import { aboutRoutine, explain } from "./model/messages.ts";
import {
  dayAfter,
  differences,
  keptNow,
  putBack,
  startFrom,
  versionBody,
  type Now,
} from "./model/next-version.ts";
import { keptPoints, shareOf, withBonus } from "./model/points.ts";
import {
  averageOf,
  changeRow,
  closesIn,
  eachVersion,
  firstMeasure,
  isHidden,
  measuresOf,
  nameProblem,
  opensOn,
  routineName,
  scaleOf,
  valueOf,
} from "./model/routines.ts";
import { sharesNow } from "./model/shares.ts";
import {
  MAX_FILES,
  OWN_WORK,
  checkAssignment,
  emptyDraft,
  pickFiles,
  refusedField,
  type FormSettings,
} from "./model/task-form.ts";
import {
  HouseError,
  type Member,
  type Person,
  type RoutineNext,
  type RoutineTotals,
  type RoutineVersion,
  type Shares,
} from "./model/types.ts";

const who = (id: string): Person => ({
  id,
  kind: "employee",
  name: `Person ${id}`,
  avatar_url: null,
  team_id: null,
  arms: null,
});
const version = (number: number, change: Partial<RoutineVersion> = {}): RoutineVersion => ({
  task_id: `t${number}`,
  number,
  title: "Newsletter",
  kind: "single",
  state: "done",
  published_at: "2026-11-01T08:00:00Z",
  people: [who("a")],
  points: 40,
  unit_points: null,
  points_hidden: false,
  bids: 3,
  days: 4,
  late_days: 0,
  tracked_seconds: 9000,
  returns: 0,
  tickets: 0,
  accepted_at: "2026-11-05T08:00:00Z",
  changes: [],
  ...change,
});
const totals = (change: Partial<RoutineTotals> = {}): RoutineTotals => ({
  finished: 2,
  points: 96.5,
  average_points: 48.25,
  average_unit_points: null,
  average_days: 4.5,
  average_bids: 3,
  on_time: 1,
  with_deadline: 2,
  tracked_seconds: 27000,
  returns: 1,
  tickets: 3,
  ...change,
});

test("a version counts only once it is accepted, and what is not known is never 0", () => {
  assert.equal(valueOf(version(1), "hours"), 2.5);
  assert.equal(valueOf(version(2, { state: "working", points: null }), "points"), null);
  assert.equal(valueOf(version(2, { state: "auction" }), "bids"), 3);
  assert.equal(averageOf(totals(), "points"), 48.25);
  assert.equal(averageOf(totals(), "hours"), 3.75);
  assert.equal(averageOf(totals({ finished: 0 }), "hours"), null);
  assert.equal(eachVersion(1, totals()), 0.5);
  assert.equal(eachVersion(0, totals({ finished: 0 })), null);
});

test("pennants are measured from zero, and the average shares their scale", () => {
  const scale = scaleOf(
    {
      versions: [
        version(1, { points: 20 }),
        version(2, { points: 80 }),
        version(3, { state: "held" }),
      ],
      totals: totals({ average_points: 50 }),
    },
    "points",
  );
  assert.deepEqual([scale(0), scale(20), scale(50), scale(80)], [0, 0.25, 0.625, 1]);
  // The list shows only the latest versions, whose average can be higher than all of them.
  assert.equal(
    scaleOf(
      { versions: [version(9, { points: 10 })], totals: totals({ average_points: 40 }) },
      "points",
    )(40),
    1,
  );
  assert.equal(
    scaleOf(
      { versions: [version(1, { bids: 0 })], totals: totals({ average_bids: 0 }) },
      "bids",
    )(0),
    0,
  );
});

test("points each exist only for a quantity, and a hidden price opens on the days", () => {
  const bulk = { versions: [version(1, { kind: "bulk", unit_points: 0.15 })] };
  assert.ok(!measuresOf({ versions: [version(1)] }).includes("unit_points"));
  assert.ok(measuresOf(bulk).includes("unit_points"));
  assert.equal(firstMeasure(bulk), "unit_points");
  assert.equal(firstMeasure({ versions: [version(1)] }), "points");
  const veiled = version(1, { points: null, points_hidden: true });
  assert.equal(firstMeasure({ versions: [veiled] }), "days");
  assert.deepEqual([isHidden(veiled, "points"), isHidden(veiled, "days")], [true, false]);
});

test("a page opens on the last finished version, else on the newest", () => {
  assert.equal(opensOn([version(1), version(2), version(3, { state: "auction" })]), 2);
  assert.equal(opensOn([version(1, { state: "held" }), version(2, { state: "auction" })]), 2);
});

test("what changed is said in values, or only as changed", () => {
  assert.deepEqual(changeRow({ field: "max_points", from: 70, to: 60 }).to, {
    as: "number",
    n: 60,
  });
  assert.deepEqual(changeRow({ field: "length_hours", from: 48, to: null }).to, null);
  assert.equal(changeRow({ field: "negotiable", from: false, to: true }).to?.as, "name");
  assert.deepEqual(changeRow({ field: "metrics", from: null, to: null }).to, { as: "changed" });
  assert.deepEqual(changeRow({ field: "description", from: "Old", to: "New" }), {
    ...changeRow({ field: "description", from: null, to: null }),
  });
  assert.deepEqual(changeRow({ field: "audience", from: "teams", to: "teams" }).to, {
    as: "changed",
  });
});

test("an empty name follows the title in the language it is written in", () => {
  assert.deepEqual(routineName({ en: " ", ar: "" }, " Weekly newsletter "), {
    en: "Weekly newsletter",
    ar: "",
  });
  assert.deepEqual(routineName({ en: "", ar: "" }, "النشرة الأسبوعية"), {
    en: "",
    ar: "النشرة الأسبوعية",
  });
  assert.deepEqual(routineName({ en: "", ar: "نشرة" }, "Weekly"), { en: "", ar: "نشرة" });
  assert.equal(nameProblem({ en: "", ar: "" }, "Weekly"), null);
  assert.ok(nameProblem({ en: "", ar: "" }));
  assert.ok(nameProblem({ en: "", ar: "" }, "x".repeat(121)));
  assert.ok(nameProblem({ en: "x".repeat(121), ar: "" }, "Weekly"));
});

/* ---------- publishing it again ---------- */

const SETTINGS: FormSettings = {
  "auction.length_hours": 24,
  "auction.audience": "house",
  "deadline.negotiable": true,
  "acceptance.steps": [],
  "work.dependencies_block_start": false,
  "metrics.list": [{ id: "m1", name: { en: "Difficulty", ar: "" }, active: true }],
  "points.precision": "whole",
};
const next = (change: Partial<RoutineNext> = {}): RoutineNext => ({
  routine: { id: "r1", name: { en: "Newsletter", ar: "" }, number: 4 },
  from: { task_id: "t3", number: 3 },
  overlap: "warn",
  unfinished: null,
  title: "Weekly newsletter",
  description: "Layout and test",
  labels: ["mail"],
  priority: "high",
  estimated_minutes: 90,
  days: 5,
  metrics: [{ metric_id: "m1", score: 6 }],
  checklist: ["Send a test"],
  files: [
    { id: "f1", file_name: "a.fig", size_bytes: 10 },
    { id: "f2", file_name: "b.png", size_bytes: 20 },
  ],
  task_settings: { "acceptance.steps": ["employee:a"], "helpers.keep_percent": 40 },
  kind: "single",
  min_points: 30,
  max_points: 60,
  bulk: null,
  parts: [],
  whole_bids: true,
  negotiable: false,
  length_hours: 48,
  audience: "house",
  team_ids: [],
  employee_ids: [],
  last_points: [],
  points_hidden: false,
  ...change,
});
const TODAY = "2026-12-28";
const same = (one: RoutineNext): Now => {
  const start = startFrom(one, SETTINGS, TODAY);
  return { draft: start.draft, rules: start.rules, kept: start.files, added: 0 };
};

test("days become a date by the calendar", () => {
  assert.equal(dayAfter("2026-12-28", 5), "2027-01-02");
  assert.equal(dayAfter("2026-03-28", 0), "2026-03-28");
});

test("the next version starts as the last one was, and publishing it unchanged sends the same terms", () => {
  const one = next(),
    start = startFrom(one, SETTINGS, TODAY);
  assert.equal(start.draft.deadline, "2027-01-02");
  assert.equal(start.draft.hours, "1.5");
  assert.deepEqual(start.carried, { "helpers.keep_percent": 40 });
  assert.deepEqual(differences(start, same(one), SETTINGS, true), []);
  const body = versionBody(
    auctionBody(start.draft, SETTINGS, start.rules),
    one,
    start.files,
    start.carried,
  );
  assert.deepEqual(body.next_version, { routine_id: "r1", number: 4, file_ids: ["f1", "f2"] });
  assert.deepEqual(body.task_settings, {
    "helpers.keep_percent": 40,
    "auction.length_hours": 48,
    "deadline.negotiable": false,
    "acceptance.steps": ["employee:a"],
  });
  assert.ok("auction" in body);
  if ("auction" in body)
    assert.deepEqual(body.auction, {
      length_hours: 48,
      audience: "house",
      min_points: 30,
      max_points: 60,
      negotiable: false,
    });
});

test("an unusual length is typed, and a quantity without a most has no limit", () => {
  const start = startFrom(
    next({
      length_hours: 30,
      kind: "bulk",
      bulk: { units: 600, unit: { en: "photos", ar: "صورة" }, least: 50, most: null },
      min_points: 0.1,
      max_points: 0.25,
    }),
    SETTINGS,
    TODAY,
  );
  assert.equal(start.draft.lengthText, "30");
  assert.deepEqual(
    [start.draft.units, start.draft.least, start.draft.most, start.draft.max],
    ["600", "50", "", "0.25"],
  );
  assert.equal(startFrom(next(), SETTINGS, TODAY).draft.lengthText, null);
});

test("only what differs is listed, and putting it back leaves nothing", () => {
  const one = next(),
    start = startFrom(one, SETTINGS, TODAY),
    now = same(one);
  now.draft = { ...now.draft, max: "50", deadline: "2027-01-05", checklist: [] };
  now.rules = { ...now.rules };
  delete now.rules["auction.length_hours"];
  now.kept = now.kept.slice(1);
  const found = differences(start, now, SETTINGS, true);
  assert.deepEqual(
    found.map((each) => each.key),
    ["files", "max_points", "length_hours", "deadline", "checklist"],
  );
  assert.deepEqual(found[1]!.from, { as: "number", n: 60 });
  assert.deepEqual(found[2]!.to, { as: "hours", n: 24 });
  let back = { draft: now.draft, rules: now.rules };
  for (const each of found) back = putBack(back, start, each.undo);
  assert.deepEqual(
    differences(start, { ...back, kept: start.files, added: 0 }, SETTINGS, true),
    [],
  );
});

test("given to a person, the terms of the auction are not compared", () => {
  const one = next(),
    now = same(one);
  now.draft = { ...now.draft, max: "10", title: "Another" };
  assert.deepEqual(
    differences(startFrom(one, SETTINGS, TODAY), now, SETTINGS, false).map((each) => each.key),
    ["title"],
  );
});

test("copied files follow a version published meanwhile and count for the limit", () => {
  const kept = next().files;
  assert.deepEqual(
    keptNow(kept, [{ id: "n1", file_name: "a.fig", size_bytes: 10 }]).map((file) => file.id),
    ["n1", "f2"],
  );
  const picked = pickFiles(
    [],
    [
      { name: "x", size: 1 },
      { name: "y", size: 1 },
    ],
    MAX_FILES - 1,
  );
  assert.deepEqual([picked.files.length, picked.extra], [1, ["y"]]);
});

/* ---------- nobody gives work to themselves, hidden points, archiving ---------- */

test("nobody gives work to themselves", () => {
  const me: Member = { ...who("me"), open_tasks: 0, at_limit: false, is_you: true, banned: false };
  assert.equal(
    checkAssignment(
      { ...emptyDraft(), personId: "me", points: "10" },
      { settings: SETTINGS, members: [me] },
    ).person,
    OWN_WORK,
  );
  assert.equal(refusedField("OWN_ASSIGNMENT"), "person");
  assert.equal(refusedField("UNKNOWN_FILE"), "attachments");
});

test("a hidden amount stays hidden through every sum", () => {
  assert.deepEqual(
    [withBonus(null, 10), shareOf(null, 30), keptPoints(null, [30])],
    [null, null, null],
  );
  const shares: Shares<number | null> = {
    total: null,
    hidden: false,
    owner: { person: who("a"), percent: 70, points: null },
    helpers: [
      {
        person: who("b"),
        now: { id: "s", percent: 30, points: null, job: null, state: "accepted", reason: null },
        offer: null,
      },
    ],
  };
  assert.deepEqual(ownerKeeps(shares), { percent: 70, points: null });
  assert.equal(
    sharesNow(shares, [{ person: who("b"), percent: "20", job: "" }]).owner!.points,
    null,
  );
  const { total, people } = payouts(shares, who("a"), null, 10);
  assert.deepEqual([total, people.map((one) => one.points)], [null, [null, null]]);
  assert.ok(!/0|null/.test(postedLine(people).en));
});

test("the history leaves hidden points out and names a routine", () => {
  const said = (action: string, details: Record<string, unknown>) =>
    activitySentence({ id: "1", action, actor: null, created_at: "", details }).en;
  assert.equal(said("awarded", { employee: "Nour", points: null }), "Awarded the task to Nour");
  assert.equal(
    said("accepted", { total: null, bonus_percent: 10 }),
    "Accepted the work and posted the points",
  );
  assert.equal(said("created", { version: 3 }), "Created version 3 of a routine task");
  assert.equal(said("created", {}), "Created the task");
  assert.equal(
    said("routine_made", { routine: "Newsletter" }),
    "Made this a routine task: Newsletter",
  );
});

test("what archiving closes is read from the refusal", () => {
  assert.deepEqual(
    closesIn({ units: 200, parts: 0, waiting: [{ id: "t9", title: "Print" }, null] }),
    { units: 200, parts: 0, waiting: [{ id: "t9", title: "Print" }] },
  );
  assert.equal(closesIn({}), null);
  assert.equal(closesIn({ units: null, parts: 0, waiting: [] }), null);
});

test("every new refusal is said in both languages", () => {
  for (const code of [
    "ROUTINE_NOT_FOUND",
    "ROUTINE_STOPPED",
    "VERSION_EXISTS",
    "VERSION_UNFINISHED",
    "UNKNOWN_FILE",
    "ALREADY_ROUTINE",
    "PIECE_OF_TASK",
    "OWN_ASSIGNMENT",
    "POINTS_SEALED",
    "BIDS_SEALED",
    "CONFIRM_CLOSES",
  ]) {
    const said = explain(new HouseError(code, "server words"));
    assert.ok(said.en && said.en !== "server words", code);
    assert.match(said.ar, /[\u0600-\u06ff]/, code);
  }
  assert.match(
    explain(aboutRoutine(new HouseError("KIND_OFF", ""))).en,
    /Routine tasks are turned off/,
  );
});
