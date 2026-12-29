// Spec 023, M2: the terms of an auction, what the create form sends, and its files. Invented data only.
// node --experimental-strip-types --test src/features/auction-houses/auction-terms.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  auctionBody,
  checkNewAuction,
  checkTerms,
  costOf,
  kindOf,
  kindsIn,
  lengthChoices,
  missingFields,
  quantityOf,
  termsBody,
} from "./model/auction-terms.ts";
import {
  MAX_FILES,
  MAX_FILE_BYTES,
  changeRule,
  createBody,
  emptyDraft,
  pickFiles,
  refusedField,
  taskForm,
  type Draft,
  type FormSettings,
  type PartDraft,
} from "./model/task-form.ts";
import type { TaskDetail } from "./model/types.ts";

const SETTINGS: FormSettings = {
  "points.precision": "whole",
  "points.use_minimum": true,
  "points.use_maximum": true,
  "auction.length_hours": 36,
  "auction.audience": "house",
  "deadline.negotiable": true,
  "assignment.direct": true,
};
const draft = (change: Partial<Draft> = {}): Draft => ({
  ...emptyDraft(),
  title: "Shelf label",
  min: "20",
  max: "60",
  ...change,
});
const keys = (value: object) => Object.keys(value).sort();
const problems = (change: Partial<Draft>, settings: FormSettings = SETTINGS) =>
  keys(checkTerms(draft(change), { settings }));

test("both limits are asked for, and only those the house uses", () => {
  assert.deepEqual(problems({ min: "", max: "" }), ["max", "min"]);
  assert.deepEqual(problems({ min: "" }, { ...SETTINGS, "points.use_minimum": false }), []);
  assert.deepEqual(
    problems(
      { min: "", max: "" },
      { ...SETTINGS, "points.use_minimum": false, "points.use_maximum": false },
    ),
    [],
  );
});

test("the maximum may equal the minimum but not be lower", () => {
  assert.deepEqual(problems({ min: "60" }), []);
  assert.deepEqual(problems({ min: "61" }), ["max"]);
});

test("points follow the house's precision", () => {
  assert.deepEqual(problems({ min: "20.5" }), ["min"]);
  assert.deepEqual(problems({ min: "20.5" }, { ...SETTINGS, "points.precision": "half" }), []);
  assert.deepEqual(problems({ min: "20.3" }, { ...SETTINGS, "points.precision": "half" }), ["min"]);
  assert.deepEqual(problems({ min: "0" }), ["min"]);
});

test("a length is whole hours from 1 to 720", () => {
  for (const lengthText of ["", "0", "1.5", "721", "two"])
    assert.deepEqual(problems({ lengthText }), ["length"], lengthText);
  for (const lengthText of ["1", "720", "٤٨"])
    assert.deepEqual(problems({ lengthText }), [], lengthText);
  assert.deepEqual(lengthChoices(SETTINGS), [12, 24, 36, 48, 72]);
});

test("chosen teams or people cannot be empty", () => {
  const teams = { ...SETTINGS, "auction.audience": "teams" },
    people = { ...SETTINGS, "auction.audience": "people" };
  assert.deepEqual(problems({}, teams), ["audience"]);
  assert.deepEqual(problems({ teamIds: ["t"] }, teams), []);
  // A team chosen before switching to people does not count.
  assert.deepEqual(problems({ teamIds: ["t"] }, people), ["audience"]);
  assert.deepEqual(problems({ employeeIds: ["a"] }, people), []);
  assert.deepEqual(
    problems({ employeeIds: Array.from({ length: 501 }, (_, i) => String(i)) }, people),
    ["audience"],
  );
});

test("publishing asks for the task's own fields too, but never for a person", () => {
  const settings = { ...SETTINGS, "task_form.attachments": "required" };
  assert.deepEqual(keys(checkNewAuction(draft({ title: " " }), { settings, members: [] })), [
    "attachments",
    "title",
  ]);
  assert.deepEqual(checkNewAuction(draft(), { settings, members: [], fileCount: 1 }), {});
});

test("what was on screen is what is sent", () => {
  assert.deepEqual(termsBody(draft(), SETTINGS, {}, false), {
    length_hours: 36,
    audience: "house",
    min_points: 20,
    max_points: 60,
  });
  const people = changeRule(SETTINGS, {}, "auction.audience", "people");
  assert.deepEqual(
    termsBody(
      draft({ lengthText: "5", employeeIds: ["a"], teamIds: ["t"] }),
      { ...SETTINGS, "points.use_minimum": false },
      people,
      true,
    ),
    { length_hours: 5, audience: "people", max_points: 60, negotiable: true, employee_ids: ["a"] },
  );
});

test("a negotiable date is sent only with a deadline", () => {
  const rules = changeRule(SETTINGS, {}, "deadline.negotiable", false);
  const without = auctionBody(draft(), SETTINGS, rules);
  assert.equal("auction" in without && "negotiable" in without.auction, false);
  assert.equal(without.task_settings, undefined);
  const dated = auctionBody(draft({ deadline: "2027-01-10" }), SETTINGS, rules);
  assert.equal("auction" in dated && dated.auction.negotiable, false);
  assert.deepEqual(dated.task_settings, { "deadline.negotiable": false });
});

test("a task is either published or given, never both", () => {
  assert.equal(
    "assignment" in auctionBody(draft({ personId: "a", points: "5" }), SETTINGS, {}),
    false,
  );
  assert.equal("auction" in createBody(draft({ personId: "a", points: "5" }), SETTINGS, {}), false);
});

test("the task and its files travel in one request", async () => {
  const body = auctionBody(draft(), SETTINGS, {});
  const form = taskForm(body, [new File(["one"], "brief.txt"), new File(["two"], "صورة.png")]);
  assert.deepEqual([...form.keys()], ["task", "files", "files"]);
  assert.deepEqual(JSON.parse(String(form.get("task"))), body);
  assert.deepEqual(
    form.getAll("files").map((file) => (file as File).name),
    ["brief.txt", "صورة.png"],
  );
  assert.equal(await (form.getAll("files")[1] as File).text(), "two");
  assert.deepEqual([...taskForm(body, []).keys()], ["task"]);
});

test("files that cannot be sent are named, and the rest are kept", () => {
  const file = (name: string, size = 10) => ({ name, size });
  const picked = pickFiles(
    [file("old")],
    [file("big", MAX_FILE_BYTES + 1), file("limit", MAX_FILE_BYTES), file("none", 0)],
  );
  assert.deepEqual(
    picked.files.map((one) => one.name),
    ["old", "limit"],
  );
  assert.deepEqual([picked.big, picked.empty, picked.extra], [["big"], ["none"], []]);
  const full = pickFiles(
    Array.from({ length: MAX_FILES - 1 }, (_, i) => file(`f${i}`)),
    [file("last"), file("over")],
  );
  assert.equal(full.files.length, MAX_FILES);
  assert.deepEqual(full.extra, ["over"]);
});

test("a refusal lands beside the field it is about", () => {
  assert.equal(refusedField("FIELD_REQUIRED", { field: "attachments" }), "attachments");
  assert.equal(refusedField("FIELD_REQUIRED", { field: "min_points" }), "min");
  assert.equal(refusedField("AUDIENCE_NOT_IN_HOUSE"), "audience");
});

test("an existing task lists what the house still requires", () => {
  const task = {
    description: " ",
    attachments: [],
    metrics: [],
    deadline: "2027-01-10",
    priority: null,
    labels: [],
    estimated_minutes: 0,
    checklist_items: [],
    dependencies: [],
  } as unknown as TaskDetail;
  assert.deepEqual(missingFields(task, {}), []);
  const settings = Object.fromEntries(
    ["description", "attachments", "deadline", "estimate"].map((field) => [
      `task_form.${field}`,
      "required",
    ]),
  );
  assert.deepEqual(missingFields(task, settings), ["description", "attachments"]);
});

/* ---------- M4: many of the same, and in parts ---------- */

const KINDS: FormSettings = {
  ...SETTINGS,
  "bulk.allowed": true,
  "split.allowed": true,
  "split.whole_bids": true,
  "bulk.unit_name": { en: "photos", ar: "صورة" },
  "bulk.min_quantity": 50,
  "bulk.max_quantity": 400,
};
const bulkDraft = (change: Partial<Draft> = {}) =>
  draft({ kind: "bulk", units: "1000", min: "0.1", max: "0.25", ...change });
const partDraft = (change: Partial<PartDraft> = {}): PartDraft => ({
  title: "Header",
  description: null,
  min: "20",
  max: "40",
  deadline: "",
  ...change,
});
const splitDraft = (parts: PartDraft[], change: Partial<Draft> = {}) =>
  draft({ kind: "split", parts, ...change });

test("only the kinds the house allows can be published", () => {
  assert.deepEqual(kindsIn(KINDS), ["single", "bulk", "split"]);
  assert.deepEqual(kindsIn({ ...KINDS, "bulk.allowed": false }), ["single", "split"]);
  assert.equal(kindOf(bulkDraft(), { ...KINDS, "bulk.allowed": false }), "single");
});

test("a quantity starts from the house's usual values", () => {
  assert.deepEqual(quantityOf(bulkDraft(), KINDS), {
    units: 1000,
    unit: { en: "photos", ar: "صورة" },
    least: "50",
    most: "400",
  });
  const body = termsBody(bulkDraft(), KINDS, {}, false);
  assert.deepEqual(body.bulk, {
    units: 1000,
    unit: { en: "photos", ar: "صورة" },
    least: 50,
    most: 400,
  });
  assert.deepEqual([body.min_points, body.max_points, body.parts], [0.1, 0.25, undefined]);
  assert.equal(termsBody(bulkDraft({ most: "1000" }), KINDS, {}, false).bulk?.most, null);
  assert.deepEqual(costOf(bulkDraft(), KINDS), { low: 100, high: 250 });
});

test("a quantity is checked, always with two decimals", () => {
  const said = (change: Partial<Draft>) =>
    problems({ kind: "bulk", units: "1000", min: "0.1", max: "0.25", ...change }, KINDS);
  assert.deepEqual(said({}), []);
  for (const units of ["", "1", "10.5", "100001"])
    assert.ok(said({ units }).includes("units"), units);
  assert.deepEqual(said({ min: "0.125" }), ["min"]);
  assert.deepEqual(said({ least: "0" }), ["least"]);
  assert.deepEqual(said({ least: "300", most: "200" }), ["most"]);
  assert.deepEqual(said({ unit: { en: " ", ar: "" } }), ["unit"]);
  assert.deepEqual(
    said({ units: "100000", most: "", max: "10.01" }),
    ["max"],
    "over 1,000,000 points",
  );
});

test("every part has its own problems, and there are at least two", () => {
  const said = (parts: PartDraft[], change: Partial<Draft> = {}) =>
    keys(checkTerms(splitDraft(parts, change), { settings: KINDS }));
  assert.deepEqual(said([partDraft(), partDraft({ title: "Footer" })]), []);
  assert.deepEqual(said([partDraft()]), ["parts"]);
  assert.deepEqual(
    said([partDraft({ title: " " }), partDraft({ min: "41" }), partDraft({ max: "" })]),
    ["part.1.title", "part.2.max", "part.3.max"],
  );
  assert.deepEqual(
    said([partDraft({ deadline: "2027-01-05" }), partDraft()], { start: "2027-01-10" }),
    ["part.1.deadline"],
  );
});

test("parts are sent in order, with the choice about whole-task bids and no range of their own", () => {
  const parts = [
    partDraft({ description: " Menu ", deadline: "2027-01-05" }),
    partDraft({ title: "Footer", min: "10", max: "20" }),
  ];
  const body = termsBody(splitDraft(parts, { wholeBids: false }), KINDS, {}, false);
  assert.deepEqual(body.parts, [
    {
      title: "Header",
      min_points: 20,
      max_points: 40,
      description: "Menu",
      deadline: "2027-01-05",
    },
    { title: "Footer", min_points: 10, max_points: 20 },
  ]);
  assert.deepEqual(
    [body.whole_bids, body.min_points, body.max_points, body.bulk],
    [false, undefined, undefined, undefined],
  );
  assert.deepEqual(costOf(splitDraft(parts), KINDS), { low: 30, high: 60 });
  assert.deepEqual(costOf(splitDraft([...parts, partDraft({ max: "" })]), KINDS), {
    low: 50,
    high: null,
  });
});

test("a refused part or quantity lands in its own box", () => {
  assert.equal(refusedField("FIELD_REQUIRED", { field: "min_points", part: 2 }), "part.2.min");
  assert.equal(
    refusedField("DEADLINE_BEFORE_START", { field: "deadline", part: 1 }),
    "part.1.deadline",
  );
  assert.equal(refusedField("POINTS_TOO_LARGE", { field: "max_points" }), "max");
  assert.equal(refusedField("UNITS_FIXED", { field: "units", limit: 200 }), "units");
});
