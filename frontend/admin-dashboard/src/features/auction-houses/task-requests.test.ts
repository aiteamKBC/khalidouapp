// Spec 023: work employees ask for without an auction: what is checked, what is sent, and when it goes back.
// node --experimental-strip-types --test src/features/auction-houses/task-requests.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { noticeOpens } from "./model/notices.ts";
import { emptyDraft, type Draft, type FormSettings } from "./model/task-form.ts";
import {
  ACCEPTORS,
  answerBody,
  answerOf,
  askBody,
  changedRules,
  changedTerms,
  checkAnswer,
  checkAsk,
  goesBack,
  lostMetrics,
  requestRules,
  scoredOf,
  setRule,
  termInWords,
  termsOf,
  whyNotAsk,
} from "./model/task-requests.ts";
import type { Catalogue, ManagedRequest, RequestTerms, Setting } from "./model/types.ts";

const speed = { id: "speed", name: { en: "Speed", ar: "السرعة" }, required: false, active: true };
const SETTINGS: FormSettings = {
  "metrics.list": [speed],
  "points.precision": "half",
  "requests.employee_accepts": "changed",
  "helpers.allowed": true,
  [ACCEPTORS]: [],
};
const terms = (change: Partial<RequestTerms> = {}): RequestTerms => ({
  title: "Fix the sign",
  points: 40,
  deadline: "2031-01-10",
  start_date: null,
  description: "By the lift",
  estimated_minutes: 90,
  priority: "high",
  labels: ["print"],
  metrics: { speed: 7 },
  checklist: ["One", "Two"],
  ...change,
});
const request = (change: Partial<ManagedRequest> = {}): ManagedRequest => ({
  task_id: "t1",
  title: "Fix the sign",
  house: { id: "h1", name: { en: "Design", ar: "" }, teams: [], everyone: false },
  person: { id: "p1", kind: "employee", name: "Lina", avatar_url: null, team_id: null, arms: null },
  state: "waiting",
  version: 1,
  asked_points: 40,
  points: 40,
  deadline: "2031-01-10",
  sent_at: "",
  decided_at: null,
  closed_at: null,
  asked: terms(),
  terms: terms(),
  changes: [],
  rule_changes: [],
  metrics: [{ id: "speed", name: speed.name }],
  files: [],
  note: null,
  reply: null,
  decided_by: null,
  tracked_seconds: 0,
  own: false,
  task_settings: {},
  asker: { open_tasks: 0, at_limit: false, banned: false },
  can: { decide: true, decline: true },
  ...change,
});
const filled = (change: Partial<Draft> = {}): Draft => ({
  ...emptyDraft(),
  title: "Fix the sign",
  ...change,
});

/* ---------- asking ---------- */

test("only the title is needed, and points are checked when they are there", () => {
  assert.deepEqual(checkAsk(filled(), SETTINGS, 0), {});
  assert.ok(checkAsk(filled({ title: " " }), SETTINGS, 0).title);
  assert.ok(checkAsk(filled({ points: "-3" }), SETTINGS, 0).points);
  assert.equal(checkAsk(filled({ points: "12.5" }), SETTINGS, 0).points, undefined);
  assert.ok(
    checkAsk(filled({ points: "12.5" }), { ...SETTINGS, "points.precision": "whole" }, 0).points,
  );
});

test("a house that takes no request from this person says why, in both languages", () => {
  assert.match(whyNotAsk({ reason: "limit", waiting: 1, limit: 1 }).en, /1 request waiting/);
  assert.match(whyNotAsk({ reason: "limit", waiting: 3, limit: 3 }).en, /3 requests waiting/);
  assert.match(whyNotAsk({ reason: "limit", waiting: 3, limit: 3 }).ar, /3/);
  assert.match(whyNotAsk({ reason: "banned" }).en, /banned/);
});

test("the house's form rules hold, but never the tasks to wait for", () => {
  assert.ok(checkAsk(filled(), { ...SETTINGS, "task_form.deadline": "required" }, 0).deadline);
  assert.ok(
    checkAsk(filled(), { ...SETTINGS, "task_form.attachments": "required" }, 0).attachments,
  );
  assert.equal(
    checkAsk(filled(), { ...SETTINGS, "task_form.attachments": "required" }, 1).attachments,
    undefined,
  );
  assert.deepEqual(
    checkAsk(filled(), { ...SETTINGS, "task_form.dependencies": "required" }, 0),
    {},
  );
});

test("a request names its house and leaves out points nobody wrote", () => {
  const body = askBody("h1", filled(), SETTINGS);
  assert.equal(body.house_id, "h1");
  assert.equal("points" in body, false);
  assert.equal(askBody("h1", filled({ points: "12.5" }), SETTINGS).points, 12.5);
  for (const key of ["depends_on", "task_settings", "house_settings"])
    assert.equal(key in body, false, key);
});

/* ---------- answering ---------- */

test("an answer without a change says exactly what was asked, and the work can start", () => {
  const body = answerBody(request(), answerOf(request()), SETTINGS);
  assert.deepEqual(termsOf(body), terms());
  assert.equal(goesBack(request(), body, SETTINGS), false);
  assert.equal(
    goesBack(request(), body, { ...SETTINGS, "requests.employee_accepts": "always" }),
    true,
  );
});

test("any changed term or rule goes back, and a reason for the limit or a note does not", () => {
  const start = answerOf(request());
  const back = (answer: typeof start) =>
    goesBack(request(), answerBody(request(), answer, SETTINGS), SETTINGS);
  const changes: Partial<Draft>[] = [
    { points: "30" },
    { title: "Another" },
    { deadline: "2031-02-01" },
    { deadline: "" },
    { scores: { speed: 8 } },
    { checklist: ["Two", "One"] },
    { priority: null },
  ];
  for (const draft of changes)
    assert.equal(
      back({ ...start, draft: { ...start.draft, ...draft } }),
      true,
      JSON.stringify(draft),
    );
  assert.equal(back({ ...start, rules: { "helpers.allowed": false } }), true);
  assert.equal(back({ ...start, rules: { "helpers.allowed": true } }), false);
  assert.equal(back({ ...start, reason: "They know it best", note: "Thank you" }), false);
});

test("empty is one thing however it is written, and keys have no order", () => {
  assert.deepEqual(
    changedTerms(
      terms({ description: null, labels: [], metrics: {} }),
      terms({ description: "", labels: [], metrics: {} }),
    ),
    [],
  );
  assert.deepEqual(
    changedTerms(terms({ metrics: { a: 1, b: 2 } }), terms({ metrics: { b: 2, a: 1 } })),
    [],
  );
  assert.deepEqual(changedTerms(terms(), terms({ points: 41, checklist: [] })), [
    "points",
    "checklist",
  ]);
  assert.deepEqual(
    changedRules({ "helpers.allowed": true, [ACCEPTORS]: ["employee:x"] }, SETTINGS),
    [ACCEPTORS],
  );
});

test("what an answer needs before it can be sent", () => {
  const start = answerOf(request());
  assert.deepEqual(checkAnswer(request(), start, SETTINGS, false), {});
  assert.ok(
    checkAnswer(request(), { ...start, draft: { ...start.draft, points: "" } }, SETTINGS, false)
      .points,
  );
  assert.ok(checkAnswer(request(), start, SETTINGS, true).reason);
  assert.equal(
    checkAnswer(request(), { ...start, reason: "Urgent" }, SETTINGS, true).reason,
    undefined,
  );
  assert.ok(checkAnswer(request(), { ...start, note: "x".repeat(2001) }, SETTINGS, false).note);
});

test("the person who asked cannot be one who accepts", () => {
  const chosen = (step: string) =>
    checkAnswer(
      request(),
      { ...answerOf(request()), rules: { [ACCEPTORS]: [step] } },
      SETTINGS,
      false,
    ).acceptors;
  assert.ok(chosen("employee:p1"));
  assert.equal(chosen("employee:p2"), undefined);
});

test("choosing the house's own value again forgets the change", () => {
  const changed = setRule({}, SETTINGS, "helpers.allowed", false);
  assert.deepEqual(changed, { "helpers.allowed": false });
  assert.deepEqual(setRule(changed, SETTINGS, "helpers.allowed", true), {});
});

test("only rules that mean something without an auction are offered", () => {
  const rule = (key: string, group: string, levels: Setting["levels"]) =>
    ({ key, group, levels }) as Setting;
  const catalogue = {
    groups: [],
    settings: [
      rule("helpers.allowed", "helpers", ["company", "house", "task"]),
      rule("helpers.must_accept", "helpers", ["company", "house"]),
      rule("auction.length_hours", "auction", ["company", "house", "task"]),
      rule(ACCEPTORS, "acceptance", ["company", "house", "task"]),
      rule("bonus.enabled", "bonus", ["company", "house", "task"]),
    ],
  } as unknown as Catalogue;
  assert.deepEqual(
    requestRules(catalogue).map((item) => item.key),
    ["helpers.allowed", "bonus.enabled"],
  );
});

test("a metric the house stopped using is named, not lost in silence", () => {
  const off: FormSettings = { ...SETTINGS, "metrics.list": [{ ...speed, active: false }] };
  assert.deepEqual(lostMetrics(request(), SETTINGS), []);
  assert.deepEqual(
    lostMetrics(request(), off).map((one) => one.id),
    ["speed"],
  );
  assert.deepEqual(
    scoredOf(request()).map((one) => one.score),
    [7],
  );
});

test("terms read as words, and nothing is null", () => {
  const words = {
    date: (value: string) => `on ${value}`,
    priority: () => "High",
    l: (name: { en: string }) => name.en,
    t: (en: string) => en,
  };
  const said = (name: keyof RequestTerms, change: Partial<RequestTerms> = {}) =>
    termInWords(name, terms(change), request().metrics, words);
  assert.equal(said("points", { points: 16.5 }), "16.5");
  assert.equal(said("deadline"), "on 2031-01-10");
  assert.equal(said("estimated_minutes"), "1.5 h");
  assert.equal(said("metrics"), "Speed 7");
  for (const empty of [
    said("points", { points: null }),
    said("deadline", { deadline: null }),
    said("labels", { labels: [] }),
  ])
    assert.equal(empty, null);
});

test("notices about a request open it, and an agreed one opens its task", () => {
  for (const type of [
    "house_requested",
    "house_request_offered",
    "house_request_declined",
    "house_request_refused",
    "house_request_withdrawn",
  ])
    assert.equal(noticeOpens(type), "request", type);
  for (const type of ["house_request_agreed", "house_request_accepted"])
    assert.equal(noticeOpens(type), "task", type);
});
