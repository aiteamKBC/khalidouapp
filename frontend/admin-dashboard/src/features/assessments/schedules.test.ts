// Spec 024 phase 1: schedules, the month calendar, ticking tests and outcomes.
// Expected values are worked out by hand from the contract.
import assert from "node:assert/strict";
import test from "node:test";
import type { AssessmentAccess } from "./model/contracts";
import {
  acceptedIds,
  addMonths,
  assignableCount,
  audienceDraft,
  audienceOf,
  calendarRows,
  dayIn,
  dayText,
  draftFromSchedule,
  filterPeople,
  heaviestWeek,
  isMonth,
  lastDay,
  listsFromError,
  loadStep,
  monthIn,
  monthText,
  newScheduleDraft,
  outcomeOf,
  parseScheduleTab,
  questionTotal,
  scheduleActions,
  scheduleProblems,
  scheduleTiming,
  sortSchedules,
  testInputs,
  untickable,
  weekdayNames,
  windowState,
  type Schedule,
  type ScheduleCalendar,
} from "./model/schedules.ts";

const CAIRO = "Africa/Cairo";
const HR = { isHr: true, ledTeamIds: [] };
const TESTS = [
  { id: "psy", code: "PSY", title: "Safety", once: false, itemCount: 7 },
  { id: "bft", code: "BFT", title: "Traits", once: true, itemCount: 44 },
];

const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  id: "s1",
  name: "Monthly check-ins",
  status: "active",
  audience: { include: [{ conditions: [{ type: "everyone" }] }], exclude: [] },
  audience_phrase: "Everyone",
  is_everyone: true,
  open_day: 5,
  open_days: 7,
  repeat: "every_months",
  repeat_months: 1,
  first_month: "2027-01",
  last_month: null,
  remind_days_before: 2,
  remind_overdue: false,
  next_opens_at: "2027-01-04T22:00:00Z",
  next_closes_at: "2027-01-11T22:00:00Z",
  reached_count: 43,
  question_count: 51,
  tests: [
    {
      rule_id: "r1",
      instrument_id: "psy",
      code: "PSY",
      title: "Safety",
      item_count: 7,
      once: false,
      status: "active",
    },
    {
      rule_id: "r2",
      instrument_id: "bft",
      code: "BFT",
      title: "Traits",
      item_count: 44,
      once: true,
      status: "active",
    },
  ],
  can_edit: true,
  revision: 3,
  ...patch,
});

test("months step over the year and bad text is left alone", () => {
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2027-01", -1), "2026-12");
  assert.equal(addMonths("2026-12", 25), "2029-01");
  assert.equal(addMonths("soon", 1), "soon");
  assert.ok(isMonth("2027-02"));
  assert.ok(!isMonth("2027-13"));
});

test("days are read in the company timezone, and a midnight close ends the day before", () => {
  // Cairo is UTC+2 in winter: 22:00 UTC is already the next day.
  assert.equal(dayIn(Date.parse("2027-01-04T22:00:00Z"), CAIRO), "2027-01-05");
  assert.equal(monthIn(Date.parse("2026-12-31T23:00:00Z"), CAIRO), "2027-01");
  assert.equal(lastDay("2027-01-11T22:00:00Z", CAIRO), "2027-01-11");
  assert.equal(dayIn(Date.parse("2027-01-04T22:00:00Z"), "No/Such"), "2027-01-04");
  assert.equal(dayText("2027-01-05", "en"), "5 Jan");
  assert.equal(dayText("2027-01-05", "en", true), "5 Jan 2027");
  assert.equal(monthText("2027-01", "en"), "January 2027");
  // Arabic keeps Western digits.
  assert.match(dayText("2027-01-05", "ar"), /^5 /);
  assert.equal(weekdayNames("en").join(" "), "Mon Tue Wed Thu Fri Sat Sun");
});

// January 2027 starts on a Friday and has 31 days: five weeks, Monday first.
const CALENDAR: ScheduleCalendar = {
  month: "2027-01",
  timezone: CAIRO,
  openings: [
    {
      schedule_id: "s2",
      name: "Company",
      opens_at: "2027-01-06T22:00:00Z", // Thu 7
      closes_at: "2027-01-08T22:00:00Z", // last day Fri 8
      test_count: 1,
      question_count: 10,
      people_count: 43,
      tests: [],
    },
    {
      schedule_id: "s1",
      name: "Check-ins",
      opens_at: "2027-01-04T22:00:00Z", // Tue 5
      closes_at: "2027-01-11T22:00:00Z", // last day Mon 11
      test_count: 2,
      question_count: 51,
      people_count: 43,
      tests: [],
    },
  ],
  weeks: [
    { start: "2027-01-01", end: "2027-01-03", max_questions: 0, groups: [] },
    {
      start: "2027-01-04",
      end: "2027-01-10",
      max_questions: 61,
      groups: [{ questions: 61, people: 43 }],
    },
    { start: "2027-01-11", end: "2027-01-17", max_questions: 0, groups: [] },
    { start: "2027-01-18", end: "2027-01-24", max_questions: 0, groups: [] },
    { start: "2027-01-25", end: "2027-01-31", max_questions: 0, groups: [] },
  ],
  people: [],
};

test("calendar: weeks, bars that cross a week, and overlapping bars on two lanes", () => {
  const rows = calendarRows(CALENDAR);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0].days[0], { day: "2026-12-28", inMonth: false });
  assert.deepEqual(rows[0].days[4], { day: "2027-01-01", inMonth: true });
  assert.equal(rows[4].days[6].day, "2027-01-31");
  assert.equal(rows[0].week?.start, "2027-01-01");
  const bars = rows[1].bars.map(({ opening, ...bar }) => ({ name: opening.name, ...bar }));
  assert.deepEqual(bars, [
    { name: "Check-ins", from: 2, to: 7, lane: 0, startsHere: true, endsHere: false },
    { name: "Company", from: 4, to: 5, lane: 1, startsHere: true, endsHere: true },
  ]);
  assert.equal(rows[1].lanes, 2);
  // It goes on into Monday 11 and ends there.
  assert.deepEqual(
    rows[2].bars.map(({ from, to, startsHere, endsHere }) => ({ from, to, startsHere, endsHere })),
    [{ from: 1, to: 1, startsHere: false, endsHere: true }],
  );
  assert.equal(rows[3].bars.length, 0);
  assert.equal(heaviestWeek(CALENDAR.weeks), 61);
});

test("load shades: none, then quarters of the heaviest week", () => {
  assert.equal(loadStep(0, 60), 0);
  assert.equal(loadStep(1, 60), 1);
  assert.equal(loadStep(15, 60), 1);
  assert.equal(loadStep(16, 60), 2);
  assert.equal(loadStep(60, 60), 4);
  assert.equal(loadStep(5, 0), 0);
});

test("people: heaviest month first, searched by name or team", () => {
  const people = [
    { employee_id: "a", name: "Ali", team_name: "Sales", weeks: [0, 7] },
    { employee_id: "b", name: "Mona", team_name: null, weeks: [44, 7] },
    { employee_id: "c", name: "Basma", team_name: "Sales", weeks: [7, 0] },
  ];
  const names = (search: string) => filterPeople(people, search).map((person) => person.name);
  assert.deepEqual(names(""), ["Mona", "Ali", "Basma"]);
  assert.deepEqual(names("sales"), ["Ali", "Basma"]);
  assert.deepEqual(names("mon"), ["Mona"]);
  assert.deepEqual(names("nobody"), []);
});

test("a new schedule: HR starts with everyone, a leader with teams", () => {
  assert.equal(newScheduleDraft("2027-01", true).who, "everyone");
  assert.equal(newScheduleDraft("2027-01", false).who, "teams");
});

test("form problems in screen order, and none when it is right", () => {
  const good = { ...newScheduleDraft("2027-01", true, TESTS), name: "Check-ins" };
  assert.deepEqual(scheduleProblems(good, HR), []);
  assert.deepEqual(
    scheduleProblems(
      {
        ...good,
        name: " ",
        tests: [],
        who: "teams",
        openDay: "29",
        openDays: "0",
        repeatMonths: "37",
        firstMonth: "",
        remindDaysBefore: "27",
      },
      HR,
    ),
    [
      "name",
      "tests_none",
      "audience",
      "open_day",
      "open_days",
      "repeat_months",
      "first_month",
      "remind",
    ],
  );
  assert.deepEqual(scheduleProblems({ ...good, lastMonth: "2026-12" }, HR), ["last_month"]);
  const many = Array.from({ length: 21 }, (_, index) => ({ ...TESTS[0], id: String(index) }));
  assert.deepEqual(scheduleProblems({ ...good, tests: many }, HR), ["tests_many"]);
  // Tests are changed on the card, not while editing.
  assert.deepEqual(scheduleProblems({ ...good, tests: [] }, { ...HR, editing: true }), []);
  // A leader can't reach everyone or another leader's team.
  const leader = { isHr: false, ledTeamIds: ["a"] };
  assert.deepEqual(scheduleProblems(good, leader), ["audience_scope"]);
  const own = { ...good, who: "teams" as const, teamIds: ["a"] };
  assert.deepEqual(scheduleProblems(own, leader), []);
  assert.deepEqual(scheduleProblems({ ...own, teamIds: ["a", "b"] }, leader), ["audience_scope"]);
});

test("the timing sent, with and without a repeat", () => {
  const draft = {
    ...newScheduleDraft("2027-01", true, TESTS),
    name: "  Check-ins ",
    openDay: "5",
    lastMonth: "2027-06",
  };
  assert.deepEqual(scheduleTiming(draft), {
    name: "Check-ins",
    audience: { include: [{ conditions: [{ type: "everyone" }] }], exclude: [] },
    open_day: 5,
    open_days: 7,
    repeat: "every_months",
    repeat_months: 1,
    first_month: "2027-01",
    last_month: "2027-06",
    remind_days_before: 2,
    remind_overdue: false,
  });
  const once = scheduleTiming({ ...draft, repeat: "once", remindDaysBefore: "" });
  assert.equal(once.repeat_months, null);
  assert.equal(once.last_month, null);
  assert.equal(once.remind_days_before, null);
});

test("each test goes once; in a schedule that never repeats every test is once", () => {
  assert.deepEqual(testInputs([...TESTS, TESTS[0]], "every_months"), [
    { instrument_id: "psy", once: false },
    { instrument_id: "bft", once: true },
  ]);
  assert.deepEqual(
    testInputs(TESTS, "once").map((row) => row.once),
    [true, true],
  );
  assert.equal(questionTotal(TESTS), 51);
});

test("an audience survives the round trip through the form", () => {
  for (const audience of [
    { include: [{ conditions: [{ type: "everyone" as const }] }], exclude: [] },
    { include: [{ conditions: [{ type: "teams" as const, team_ids: ["a", "b"] }] }], exclude: [] },
    { include: [{ conditions: [{ type: "people" as const, employee_ids: ["e"] }] }], exclude: [] },
  ])
    assert.deepEqual(audienceOf(audienceDraft(audience)), audience);
});

test("editing starts from the saved schedule without its removed tests", () => {
  const row = schedule();
  row.tests[1].status = "ended";
  const draft = draftFromSchedule(row);
  assert.equal(draft.name, "Monthly check-ins");
  assert.equal(draft.openDay, "5");
  assert.equal(draft.remindDaysBefore, "2");
  assert.deepEqual(
    draft.tests.map((entry) => entry.id),
    ["psy"],
  );
});

test("actions follow the status and the right to edit", () => {
  assert.deepEqual(scheduleActions(schedule()), {
    edit: true,
    pause: true,
    resume: false,
    end: true,
    addTests: true,
  });
  assert.equal(scheduleActions(schedule({ status: "paused" })).resume, true);
  for (const closed of [schedule({ status: "ended" }), schedule({ can_edit: false })])
    assert.ok(Object.values(scheduleActions(closed)).every((value) => !value));
});

test("order and window state", () => {
  const later = schedule({ id: "later", next_opens_at: "2027-02-01T00:00:00Z" });
  const ended = schedule({ id: "ended", status: "ended", next_opens_at: null });
  const paused = schedule({ id: "paused", status: "paused" });
  assert.deepEqual(
    sortSchedules([ended, paused, later, schedule()]).map((row) => row.id),
    ["s1", "later", "paused", "ended"],
  );
  const at = (iso: string) => Date.parse(iso);
  assert.equal(windowState(schedule(), at("2027-01-01T00:00:00Z")), "next");
  assert.equal(windowState(schedule(), at("2027-01-06T00:00:00Z")), "open");
  assert.equal(windowState(schedule({ next_opens_at: null }), 0), "none");
});

test("drafts can be ticked; the staff survey, retired tests and others' tests can't", () => {
  const hr = { enabled: true, is_hr: true } as AssessmentAccess;
  const leader = { enabled: true, is_hr: false, is_leader: true } as AssessmentAccess;
  const row = {
    kind: "questionnaire" as const,
    state: "draft" as const,
    can_edit: true,
    content_withheld: false,
  };
  assert.equal(untickable(hr, row), null);
  assert.equal(untickable(leader, row), null);
  assert.equal(untickable(hr, { ...row, kind: "staff_survey" }), "staff_survey");
  assert.equal(untickable(hr, { ...row, state: "retired" }), "retired");
  assert.equal(untickable(hr, { ...row, can_edit: false }), null);
  assert.equal(untickable(leader, { ...row, can_edit: false }), "not_yours");
});

test("the outcome names every test and keeps each reason", () => {
  const sent = testInputs([...TESTS, { ...TESTS[0], id: "mwb", title: "Well-being" }], "once");
  const result = {
    schedule: schedule(),
    published: ["bft"],
    skipped: [{ instrument_id: "psy", title: "", reason: "Already", code: "already_assigned" }],
    refused: [
      { instrument_id: "mwb", reason: "Draft", code: "draft_not_ready", problems: ["No key"] },
    ],
  };
  assert.deepEqual(acceptedIds(sent, result), ["bft"]);
  assert.deepEqual(acceptedIds(sent, { ...result, schedule: null }), []);
  const outcome = outcomeOf([...TESTS, { id: "mwb", title: "Well-being" }], {
    assignedIds: acceptedIds(sent, result),
    ...result,
  });
  assert.deepEqual(outcome.assigned, [{ id: "bft", title: "Traits" }]);
  assert.deepEqual(outcome.published, [{ id: "bft", title: "Traits" }]);
  assert.equal(outcome.skipped[0].title, "Safety");
  assert.deepEqual(outcome.refused[0], {
    id: "mwb",
    title: "Well-being",
    reason: "Draft",
    code: "draft_not_ready",
    problems: ["No key"],
  });
  assert.equal(assignableCount(3, result), 1);
  assert.equal(assignableCount(3, undefined), 0);
  assert.equal(listsFromError({ skipped: result.skipped }).skipped.length, 1);
  assert.deepEqual(listsFromError(undefined), { refused: [], skipped: [] });
});

test("the tab in the URL falls back to the list", () => {
  assert.equal(parseScheduleTab("calendar"), "calendar");
  assert.equal(parseScheduleTab("x"), "schedules");
});
