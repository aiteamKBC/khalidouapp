// Spec 023, M1: who sees the section, the house list figures, the task form's checks and what it sends.
// Invented data only.
// node --experimental-strip-types --test src/features/auction-houses/auction-houses.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  entryTo,
  parseBoardSearch,
  parseSettingsSearch,
  reviewsOnly,
  showsAuctionHouses,
  showsReviews,
} from "./model/access.ts";
import { houseIdentity } from "./model/house-identity.ts";
import { houseFigures, managedBy, scopeHelps, summaryFigures } from "./model/house-list.ts";
import { explain, isMissing } from "./model/messages.ts";
import type { Manager } from "./model/types.ts";
import {
  addItems,
  assignmentBody,
  changeRule,
  checkAssignment,
  checkFields,
  checkNewTask,
  createBody,
  draftFrom,
  emptyDraft,
  fieldMode,
  limitState,
  metricsIn,
  refusedField,
  toNumber,
  updateBody,
  type Draft,
  type FormSettings,
} from "./model/task-form.ts";
import type { AdminStatus, HouseCard, Member, Person, TaskDetail } from "./model/types.ts";

const METRICS = [
  { id: "m1", name: { en: "Difficulty", ar: "الصعوبة" }, active: true },
  { id: "m2", name: { en: "Urgency", ar: "الاستعجال" }, active: false },
];
const SETTINGS: FormSettings = {
  "metrics.list": METRICS,
  "points.precision": "whole",
  "work.max_open_tasks": 2,
  "work.limit_action": "warn",
  "work.dependencies_block_start": false,
  "assignment.direct": true,
};
const person = (id: string, open_tasks = 0, at_limit = false): Member => ({
  id,
  kind: "employee",
  name: `Person ${id}`,
  avatar_url: null,
  team_id: null,
  arms: null,
  open_tasks,
  at_limit,
  is_you: false,
  banned: false,
});
const members = [person("a"), person("full", 2, true)];
const filled = (change: Partial<Draft> = {}): Draft => ({
  ...emptyDraft(),
  title: "Shelf label",
  personId: "a",
  points: "40",
  ...change,
});
const keys = (errors: object) => Object.keys(errors).sort();

const admin = (id: string): Manager => ({
  id,
  kind: "admin",
  name: id,
  avatar_url: null,
  team_id: null,
  arms: null,
  employee_id: `person-${id}`,
  has_account: true,
});
const house = (id: string, managers: Manager[], change: Partial<HouseCard> = {}): HouseCard => ({
  id,
  name: { en: id, ar: "" },
  everyone: false,
  teams: [],
  status: "active",
  managers,
  can_manage: true,
  counts: { auction: 0, held: 2, working: 3, submitted: 1, review: 1, done: 9 },
  open_auctions: 0,
  waiting_decisions: 0,
  next_close: null,
  closing_soon_hours: 6,
  ...change,
});

const account = (change: Partial<AdminStatus> = {}): AdminStatus => ({
  enabled: true,
  account_id: "me",
  is_admin: false,
  house_count: 0,
  review_count: 0,
  request_count: 0,
  reviews: false,
  strikes: false,
  ...change,
});
test("the section exists only while the flag is on and the account runs a house", () => {
  assert.equal(showsAuctionHouses(undefined), false);
  assert.equal(
    showsAuctionHouses(account({ enabled: false, is_admin: true, house_count: 3 })),
    false,
  );
  assert.equal(showsAuctionHouses(account()), false);
  assert.equal(showsAuctionHouses(account({ is_admin: true })), true);
  assert.equal(showsAuctionHouses(account({ house_count: 1 })), true);
});

test("an account that only accepts work reaches the review page and nothing else", () => {
  const acceptor = account({ reviews: true, review_count: 2 });
  assert.equal(showsAuctionHouses(acceptor), false);
  assert.equal(reviewsOnly(acceptor), true);
  assert.deepEqual(entryTo(acceptor, "/auction-houses/reviews"), { kind: "open" });
  assert.deepEqual(entryTo(acceptor, "/auction-houses/"), { kind: "reviews" });
  assert.deepEqual(entryTo(acceptor, "/auction-houses/task/t1"), { kind: "reviews", task: "t1" });
  for (const path of [
    "/auction-houses/settings",
    "/auction-houses/h1",
    "/auction-houses/h1/new",
    "/auction-houses/task/t1/bids",
  ])
    assert.deepEqual(entryTo(acceptor, path), { kind: "missing" });
});

test("a manager keeps every page, and everyone else has none", () => {
  const manager = account({ house_count: 1, reviews: true });
  assert.equal(reviewsOnly(manager), false);
  assert.equal(showsReviews(manager), true);
  assert.deepEqual(entryTo(manager, "/auction-houses/settings"), { kind: "open" });
  assert.deepEqual(entryTo(account(), "/auction-houses/reviews"), { kind: "missing" });
  assert.equal(showsReviews(account({ enabled: false, reviews: true })), false);
});

test("addresses keep what they know and drop the rest", () => {
  assert.deepEqual(parseBoardSearch({ task: "t1", other: 1 }), { task: "t1" });
  assert.deepEqual(parseBoardSearch({ task: 4 }), {});
  assert.deepEqual(parseSettingsSearch({ house: "h", group: "award", new: "true", x: 1 }), {
    house: "h",
    group: "award",
    new: true,
  });
  assert.deepEqual(parseSettingsSearch({ new: "no", task: " " }), {});
  assert.deepEqual(parseSettingsSearch({ view: "crests" }), { view: "crests" });
  assert.deepEqual(parseSettingsSearch({ view: "payroll" }), {});
});

test("the choice of houses appears only when it changes the list", () => {
  const mine = house("one", [admin("me")]),
    other = house("two", [admin("you")]);
  assert.equal(scopeHelps([mine, other], "me"), true);
  assert.equal(scopeHelps([mine], "me"), false);
  assert.equal(scopeHelps([other], "me"), false);
  // An employee record with the same id is not this dashboard account.
  assert.equal(managedBy({ managers: [{ ...admin("me"), kind: "employee" }] }, "me"), false);
});

const team = (name: string): HouseCard["teams"][number] => ({
  id: name,
  name,
  arms: { color: "blue", shape: "bend" },
  member_count: 1,
});

test("the company and all twelve disciplines have distinct card illustrations", () => {
  assert.equal(houseIdentity(house("General", [], { everyone: true })), "general");
  for (const [name, expected] of [
    ["Creative Design Team", "design"],
    ["AI Team", "ai"],
    ["Currriculum Development", "curriculum"],
    ["Quality Team", "quality"],
    ["Enrollment Team", "enrollment"],
    ["Accountant", "accounting"],
    ["Business Analysis Team", "analysis"],
    [" Coaches Team", "coaching"],
    ["HR Team", "hr"],
    ["Sales Team", "sales"],
    ["Engagement Team", "engagement"],
    ["Marketing Team", "marketing"],
  ]) {
    assert.equal(houseIdentity(house("Studio", [], { teams: [team(name)] })), expected);
  }
});

test("the team takes precedence over a renamed house, with bilingual title fallback", () => {
  const design = house("Quality", [], { teams: [team(" creative   DESIGN team ")] });
  assert.equal(houseIdentity(design), "design");
  const unknown = [team("Illustration")];
  assert.equal(
    houseIdentity(house("Curriculum Development", [], { teams: unknown })),
    "curriculum",
  );
  assert.equal(
    houseIdentity(
      house("Studio", [], {
        name: { en: "", ar: "فريق الذكاء الاصطناعي" },
        teams: unknown,
      }),
    ),
    "ai",
  );
});

test("partnerships, missing teams and unrelated names keep the original shield", () => {
  assert.equal(houseIdentity(house("AI", [])), undefined);
  assert.equal(houseIdentity(house("Mail", [], { teams: [team("Retail Team")] })), undefined);
  assert.equal(houseIdentity(house("AI", [], { teams: [team("AI"), team("HR")] })), undefined);
});

test("figures speak about work until an auction is open", () => {
  const quiet = house("one", []);
  assert.deepEqual(
    houseFigures(quiet).map(({ id, value }) => [id, value]),
    [
      ["waiting", 2],
      ["underway", 3],
      ["review", 2],
    ],
  );
  assert.deepEqual(
    houseFigures({ ...quiet, open_auctions: 4 }).map(({ id, value }) => [id, value]),
    [
      ["auctions", 4],
      ["underway", 5],
      ["review", 2],
    ],
  );
  const summary = { open_auctions: 0, closing_soon: 0, points_this_month: 70 };
  assert.deepEqual(
    summaryFigures({ summary, houses: [quiet, quiet] }).map(({ id, value }) => [id, value]),
    [
      ["underway", 10],
      ["review", 4],
      ["points", 70],
    ],
  );
  assert.deepEqual(
    summaryFigures({ summary: { ...summary, open_auctions: 1 }, houses: [quiet] }).map(
      ({ id }) => id,
    ),
    ["auctions", "closing", "points"],
  );
  // An auction that closed still needs someone, even when no other one is open.
  assert.deepEqual(
    summaryFigures({ summary, houses: [house("two", [], { waiting_decisions: 2 })] }).map(
      ({ id, value }) => [id, value],
    ),
    [
      ["auctions", 0],
      ["closing", 0],
      ["decisions", 2],
      ["points", 70],
    ],
  );
});

test("numbers are read in English and Arabic digits, and nothing else passes", () => {
  assert.equal(toNumber(" 12.5 "), 12.5);
  assert.equal(toNumber("٤٠"), 40);
  assert.equal(toNumber("١٢٫٥"), 12.5);
  for (const text of ["", ".", "-3", "1,000", "1e3", "ten"])
    assert.equal(toNumber(text), null, text);
});

test("a new task needs a title, a person and points", () => {
  assert.deepEqual(keys(checkNewTask(emptyDraft(), { settings: SETTINGS, members })), [
    "person",
    "points",
    "title",
  ]);
  assert.deepEqual(checkNewTask(filled(), { settings: SETTINGS, members }), {});
});

test("points follow the house's precision", () => {
  const points = (value: string, precision: string) =>
    Boolean(
      checkAssignment(filled({ points: value }), {
        settings: { ...SETTINGS, "points.precision": precision },
        members,
      }).points,
    );
  assert.equal(points("12.5", "whole"), true);
  assert.equal(points("12.5", "half"), false);
  assert.equal(points("12.3", "half"), true);
  assert.equal(points("0", "whole"), true);
  assert.equal(points("1000001", "whole"), true);
});

test("a person at the limit needs a reason, or cannot be chosen when the house blocks", () => {
  const full = filled({ personId: "full" });
  assert.deepEqual(keys(checkAssignment(full, { settings: SETTINGS, members })), ["reason"]);
  assert.deepEqual(
    checkAssignment({ ...full, reason: "Knows the client" }, { settings: SETTINGS, members }),
    {},
  );
  const block = { ...SETTINGS, "work.limit_action": "block" };
  assert.deepEqual(
    keys(checkAssignment({ ...full, reason: "Knows the client" }, { settings: block, members })),
    ["person"],
  );
  assert.equal(limitState({ ...SETTINGS, "work.max_open_tasks": null }, members[1]!), "ok");
  // The task being given again is one of the two they hold.
  assert.equal(limitState(block, members[1]!, true), "ok");
  // The server counted under its lock and asked, even though our copy says there is room.
  assert.deepEqual(
    keys(checkAssignment(filled(), { settings: SETTINGS, members, reasonNeeded: true })),
    ["reason"],
  );
});

test("every field the house requires is asked for", () => {
  const fields = [
    "description",
    "attachments",
    "metrics",
    "deadline",
    "priority",
    "labels",
    "estimate",
    "checklist",
    "dependencies",
  ] as const;
  const settings = {
    ...SETTINGS,
    ...Object.fromEntries(fields.map((field) => [`task_form.${field}`, "required"])),
  };
  assert.deepEqual(keys(checkNewTask(filled(), { settings, members })), [...fields].sort());
  const complete = filled({
    description: "x",
    labelText: "print",
    priority: "high",
    scores: { m1: 0 },
    deadline: "2027-01-10",
    hours: "1.5",
    checkText: "Draft",
    dependsOn: ["t2"],
  });
  assert.deepEqual(checkNewTask(complete, { settings, members, fileCount: 1 }), {});
});

test("a field nobody set in the house is optional", () => {
  assert.equal(fieldMode({}, "labels"), "shown");
  assert.equal(fieldMode({ "task_form.labels": "off" }, "labels"), "off");
});

test("dates and hours are checked together with what they mean", () => {
  const check = { settings: SETTINGS, members };
  assert.deepEqual(
    keys(checkNewTask(filled({ start: "2027-01-10", deadline: "2027-01-09" }), check)),
    ["deadline"],
  );
  assert.deepEqual(
    checkNewTask(filled({ start: "2027-01-10", deadline: "2027-01-10" }), check),
    {},
  );
  assert.deepEqual(keys(checkNewTask(filled({ hours: "soon" }), check)), ["estimate"]);
});

test("a new task sends what was typed, including the item still in the box", () => {
  const draft = filled({
    title: "  Shelf label ",
    points: "٤٠",
    labels: ["print"],
    labelText: "print\nfood",
    checklist: ["Draft"],
    checkText: "Export",
    hours: "1.5",
    scores: { m1: 7, m2: 3 },
    dependsOn: ["t2"],
  });
  assert.deepEqual(createBody(draft, SETTINGS, {}), {
    title: "Shelf label",
    assignment: { employee_id: "a", points: 40 },
    labels: ["print", "food"],
    checklist: ["Draft", "Export"],
    estimated_minutes: 90,
    metrics: [{ metric_id: "m1", score: 7 }],
    depends_on: ["t2"],
  });
});

test("a hidden field is never sent", () => {
  const settings = {
    ...SETTINGS,
    "task_form.description": "off",
    "task_form.deadline": "off",
    "task_form.metrics": "off",
  };
  const body = createBody(
    filled({ description: "x", start: "2027-01-01", deadline: "2027-01-02", scores: { m1: 1 } }),
    settings,
    {},
  );
  assert.deepEqual(keys(body), ["assignment", "title"]);
});

test("a changed rule goes to this task or to the house, and undoing it sends nothing", () => {
  const list = METRICS.map((metric) => ({ ...metric, active: true }));
  let rules = changeRule(SETTINGS, {}, "metrics.list", list);
  assert.equal(
    metricsIn(SETTINGS, rules).every((metric) => metric.active),
    true,
  );
  rules = changeRule(SETTINGS, rules, "work.dependencies_block_start", true);
  rules = { ...rules, "work.dependencies_block_start": { value: true, scope: "house" } };
  const body = createBody(filled({ scores: { m2: 3 } }), SETTINGS, rules);
  assert.deepEqual(body.task_settings, { "metrics.list": list });
  assert.deepEqual(body.house_settings, { "work.dependencies_block_start": true });
  assert.deepEqual(body.metrics, [{ metric_id: "m2", score: 3 }]);
  rules = changeRule(SETTINGS, rules, "metrics.list", METRICS);
  assert.equal("metrics.list" in rules, false);
});

const task: TaskDetail = {
  id: "t1",
  house_id: "h1",
  title: "Shelf label",
  meaning: "held",
  column_id: "c2",
  position: 0,
  priority: "high",
  labels: ["print"],
  blocked: false,
  deadline: "2027-01-10",
  points: 40,
  checklist: { done: 0, total: 0 },
  holder: members[0]!,
  can_move: false,
  auction: null,
  mine: null,
  helpers: 0,
  open_tickets: 0,
  lot: null,
  parts: [],
  routine: null,
  requested: false,
  points_hidden: false,
  archive_closes: null,
  came_back: false,
  returned: null,
  shares: { total: 40, owner: null, helpers: [], hidden: false },
  delivery: {
    state: "none",
    form: { documentation: "off", creativity: "off", max_files: 1, max_file_mb: 1 },
    waiting_for: [],
    submissions: [],
    chain: [],
    tickets: [],
    posted: null,
  },
  house: { id: "h1", name: { en: "Design", ar: "" }, everyone: false, teams: [] },
  columns: [],
  description: "Text",
  start_date: null,
  estimated_minutes: 100,
  blocked_reason: null,
  tracked_seconds: 0,
  metrics: [{ id: "m1", name: METRICS[0]!.name, score: 5 }],
  checklist_items: [],
  comments: [],
  comment_private: false,
  attachments: [],
  dependencies: [],
  activity: [],
  can: {
    move: false,
    tick_checklist: true,
    edit_checklist: true,
    block: true,
    comment: true,
    attach: true,
    track: false,
    hand_in: false,
    share: false,
    edit_shares: true,
    skip_step: false,
    edit: true,
    edit_terms: true,
    assign: true,
    archive: true,
    publish: false,
    run_auction: false,
    rest: false,
    make_routine: false,
    take_back: false,
    strike: false,
  },
};

test("who accepts can differ for one task or become the house's own", () => {
  const settings = { ...SETTINGS, "acceptance.steps": [] };
  const rules = changeRule(settings, {}, "acceptance.steps", ["employee:a"]);
  assert.deepEqual(createBody(filled(), settings, rules).task_settings, {
    "acceptance.steps": ["employee:a"],
  });
  assert.deepEqual(changeRule(settings, rules, "acceptance.steps", []), {});
});

test("editing sends only what changed", () => {
  const before = draftFrom(task);
  assert.deepEqual(updateBody(before, before, SETTINGS), {});
  assert.deepEqual(
    updateBody(before, { ...before, description: " ", priority: null, deadline: "" }, SETTINGS),
    { description: null, priority: null, deadline: null },
  );
  assert.deepEqual(
    updateBody(before, { ...before, labelText: "food", scores: { m1: 6 } }, SETTINGS),
    { labels: ["print", "food"], metrics: [{ metric_id: "m1", score: 6 }] },
  );
});

test("a rule that became required later does not block another correction", () => {
  const settings = { ...SETTINGS, "task_form.description": "required" };
  const before = { ...draftFrom(task), description: "" };
  assert.deepEqual(checkFields({ ...before, title: "Better title" }, { settings, before }), {});
  const had = draftFrom(task);
  assert.deepEqual(keys(checkFields({ ...had, description: "" }, { settings, before: had })), [
    "description",
  ]);
});

test("a pasted list becomes items without blanks", () => {
  assert.deepEqual(addItems(["a"], " b \r\n\n c", false), ["a", "b", "c"]);
  assert.deepEqual(addItems(["a"], "a", true), ["a"]);
});

test("a refusal lands beside its field and is said in both languages", () => {
  assert.equal(refusedField("LIMIT_REASON_REQUIRED"), "reason");
  assert.equal(refusedField("NOT_IN_HOUSE"), "person");
  assert.equal(refusedField("FIELD_REQUIRED", { field: "task_form.deadline" }), "deadline");
  assert.equal(refusedField("FIELD_REQUIRED", { field: "estimated_minutes" }), "estimate");
  assert.equal(refusedField("API_ERROR"), null);
  const said = explain({
    code: "OPEN_TASK_LIMIT",
    message: "",
    details: { open_tasks: 5, limit: 4 },
  });
  assert.match(said.en, /5 open tasks .* 4/);
  assert.match(said.ar, /5.*4/);
  assert.equal(explain({ code: "NEW_CODE", message: "Server words" }).en, "Server words");
  assert.match(explain({ code: "NEW_CODE", message: "Server words" }).ar, /[\u0600-\u06ff]/);
  assert.ok(explain(undefined).en);
});

test("changing what the holder agreed to needs a written reason", () => {
  const held = { settings: SETTINGS, members, holderId: filled().personId!, agreed: 40 };
  const change = filled({ points: "45" });
  assert.deepEqual(checkAssignment(filled({ points: "40" }), held), {});
  assert.deepEqual(keys(checkAssignment(change, held)), ["why"]);
  assert.deepEqual(checkAssignment({ ...change, why: "More rooms" }, held), {});
  assert.equal(assignmentBody({ ...change, why: " More rooms " }, true).reason, "More rooms");
  assert.equal("reason" in assignmentBody({ ...change, why: "left over" }), false);
  // Another person starts fresh, so nothing they agreed to changes.
  assert.deepEqual(checkAssignment(change, { ...held, holderId: "someone-else" }), {});
});

test("only something that is gone takes the way to try again off the page", () => {
  for (const code of ["NOT_FOUND", "HOUSE_NOT_FOUND", "TASK_NOT_FOUND", "ROUTINE_NOT_FOUND"])
    assert.equal(isMissing({ code }), true);
  for (const error of [{ code: "NETWORK_ERROR" }, { code: "HOUSE_ARCHIVED" }, {}, null, undefined])
    assert.equal(isMissing(error), false);
});
