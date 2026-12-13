// "Who is this for?" rule helpers (owner request 13 Dec 2026, part C).
// Written with the change; run by `npm run test:assessments-admin`.
import assert from "node:assert/strict";
import test from "node:test";
import type { AssessmentAccess } from "./model/contracts";
import {
  approvalChoices,
  audienceProblem,
  canAddRules,
  canAssignTests,
  cleanAudience,
  conditionChoices,
  confirmCount,
  countText,
  dayToIso,
  draftFromRule,
  draftProblems,
  draftToBody,
  emptyCondition,
  everyoneAudience,
  includedTeamIds,
  isEveryone,
  isSimpleAudience,
  leaderScopeProblem,
  limitsBody,
  limitsChanged,
  limitsDraft,
  limitsProblems,
  localDay,
  matchEmails,
  needsConfirmation,
  newRuleDraft,
  parseEmails,
  peopleAudience,
  reachesCandidates,
  ruleActions,
  rulesByTeam,
  stateText,
  teamsAudience,
  timingPhrase,
  type AudienceDefinition,
  type Rule,
  type TestLimits,
} from "./model/assignments.ts";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const T3 = "33333333-3333-4333-8333-333333333333";
const P1 = "44444444-4444-4444-8444-444444444444";

const HR: AssessmentAccess = {
  enabled: true,
  is_hr: true,
  is_leader: false,
  leader_team_ids: [],
  capabilities: [],
};
const LEADER: AssessmentAccess = { ...HR, is_hr: false, is_leader: true, leader_team_ids: [T1] };

const rule = (patch: Partial<Rule> = {}): Rule => ({
  id: "r1",
  revision: 3,
  status: "active",
  source: "manual",
  instrument: {
    id: "i1",
    code: "VER",
    title: "Verbal reasoning",
    track: "exam",
    kind: "exam",
    approval_mode: "leader_then_hr",
  },
  audience: teamsAudience([T1]),
  saved_audience: null,
  audience_phrase: "Sales",
  delivery: "on_request",
  available_from: null,
  available_until: null,
  due_at: null,
  due_days: null,
  remind_days_before: null,
  remind_overdue: false,
  repeat: "once",
  repeat_months: null,
  after_pass_instrument: null,
  include_future: false,
  reached_count: 12,
  completed_count: 4,
  overdue_count: 0,
  last_evaluated_at: "2026-12-13T10:00:00Z",
  created_by: "HR",
  created_at: "2026-12-13T10:00:00Z",
  updated_at: "2026-12-13T10:00:00Z",
  can_edit: true,
  ...patch,
});

// ---- access ------------------------------------------------------------------------

test("who may assign: HR, or a leader of at least one team, only while enabled", () => {
  assert.equal(canAssignTests(HR), true);
  assert.equal(canAssignTests(LEADER), true);
  assert.equal(canAssignTests({ ...LEADER, leader_team_ids: [] }), false);
  assert.equal(canAssignTests({ ...HR, enabled: false }), false);
  assert.equal(canAssignTests({ ...HR, is_hr: false }), false);
  assert.equal(canAssignTests(undefined), false);
});

test("adding rules: leaders only on tests they wrote; never the staff survey", () => {
  assert.equal(canAddRules(HR, { can_edit: false, kind: "exam" }), true);
  assert.equal(canAddRules(LEADER, { can_edit: false, kind: "exam" }), false);
  assert.equal(canAddRules(LEADER, { can_edit: true, kind: "exam" }), true);
  assert.equal(canAddRules(HR, { can_edit: true, kind: "staff_survey" }), false);
});

test("leaders never get Everyone or candidates to pick", () => {
  const leader = conditionChoices(false).map((choice) => choice.type);
  assert.ok(!leader.includes("everyone"));
  assert.ok(!leader.includes("candidates"));
  const hr = conditionChoices(true).map((choice) => choice.type);
  assert.ok(hr.includes("everyone") && hr.includes("candidates"));
  assert.deepEqual(
    conditionChoices(true, true).map((choice) => choice.type),
    ["teams", "people", "everyone"],
  );
  assert.deepEqual(
    conditionChoices(false, true).map((choice) => choice.type),
    ["teams", "people"],
  );
});

// ---- audiences ------------------------------------------------------------------------

test("simple audiences: one part, one simple condition, no exceptions", () => {
  assert.equal(isSimpleAudience(teamsAudience([T1])), true);
  assert.equal(isSimpleAudience(peopleAudience([P1])), true);
  assert.equal(isSimpleAudience(everyoneAudience()), true);
  assert.equal(
    isSimpleAudience({ include: [{ conditions: [emptyCondition("job_title")] }], exclude: [] }),
    false,
  );
  assert.equal(
    isSimpleAudience({
      ...teamsAudience([T1]),
      exclude: [{ conditions: [emptyCondition("team_role")] }],
    }),
    false,
  );
  assert.equal(
    isSimpleAudience({
      include: [
        {
          conditions: [
            { type: "teams", team_ids: [T1] },
            { type: "seniority", values: ["Senior"] },
          ],
        },
      ],
      exclude: [],
    }),
    false,
  );
});

test("audience problems mirror the server's parse", () => {
  assert.equal(audienceProblem(teamsAudience([T1])), null);
  assert.equal(audienceProblem(teamsAudience([])), "Choose at least one team.");
  assert.equal(audienceProblem({ include: [], exclude: [] }), "Choose who this is for.");
  assert.equal(audienceProblem(peopleAudience([])), "Choose at least one person.");
  assert.equal(
    audienceProblem({
      include: [{ conditions: [{ type: "everyone" }, { type: "teams", team_ids: [T1] }] }],
      exclude: [],
    }),
    "Everyone can't be combined with other conditions in one part.",
  );
  assert.equal(
    audienceProblem({
      include: [
        {
          conditions: [
            { type: "candidates", scope: "all" },
            { type: "teams", team_ids: [T1] },
          ],
        },
      ],
      exclude: [],
    }),
    "Candidates can't be combined with employee conditions in one part.",
  );
  // Candidates and named people may share a part.
  assert.equal(
    audienceProblem({
      include: [
        {
          conditions: [
            { type: "candidates", scope: "all" },
            { type: "people", employee_ids: [P1] },
          ],
        },
      ],
      exclude: [],
    }),
    null,
  );
  assert.match(
    audienceProblem({
      include: [{ conditions: [{ type: "joined_within_days", days: 0 }] }],
      exclude: [],
    })!,
    /Days must be/,
  );
  assert.match(
    audienceProblem({
      include: [{ conditions: [{ type: "employed_over_months", months: 601 }] }],
      exclude: [],
    })!,
    /Months must be/,
  );
  assert.equal(
    audienceProblem({
      include: [{ conditions: [{ type: "candidates", scope: "teams", team_ids: [] }] }],
      exclude: [],
    }),
    "Choose at least one team the candidates applied to.",
  );
  const many: AudienceDefinition = {
    include: Array.from({ length: 11 }, () => ({
      conditions: [{ type: "teams" as const, team_ids: [T1] }],
    })),
    exclude: [],
  };
  assert.match(audienceProblem(many)!, /at most 10 parts/);
  assert.match(
    audienceProblem(peopleAudience(Array.from({ length: 1001 }, (_, i) => `id-${i}`)))!,
    /at most 1000/,
  );
});

test("leader scope mirrors check_leader_scope", () => {
  assert.equal(leaderScopeProblem(teamsAudience([T1]), [T1]), null);
  assert.equal(leaderScopeProblem(peopleAudience([P1]), [T1]), null);
  assert.equal(leaderScopeProblem(teamsAudience([T2]), [T1]), "Choose only teams you lead.");
  assert.equal(
    leaderScopeProblem(everyoneAudience(), [T1]),
    "Only HR can assign a test to everyone.",
  );
  assert.equal(
    leaderScopeProblem(
      { include: [{ conditions: [{ type: "candidates", scope: "all" }] }], exclude: [] },
      [T1],
    ),
    "Only HR can assign a test to candidates.",
  );
  assert.equal(
    leaderScopeProblem(
      { include: [{ conditions: [{ type: "job_title", values: ["Coach"] }] }], exclude: [] },
      [T1],
    ),
    "Start each part with one of your teams or with named people.",
  );
  assert.equal(
    leaderScopeProblem(
      {
        include: [
          {
            conditions: [
              { type: "team_role", role: "members", team_ids: [T1] },
              { type: "stack", values: ["Python"] },
            ],
          },
        ],
        exclude: [],
      },
      [T1],
    ),
    null,
  );
  // An exception naming another team is still another team.
  assert.equal(
    leaderScopeProblem(
      { ...teamsAudience([T1]), exclude: [{ conditions: [{ type: "teams", team_ids: [T2] }] }] },
      [T1],
    ),
    "Choose only teams you lead.",
  );
  assert.match(leaderScopeProblem(teamsAudience([T1]), [])!, /do not lead a team/);
});

test("everyone and candidates are recognised anywhere in the audience", () => {
  assert.equal(isEveryone(everyoneAudience()), true);
  assert.equal(isEveryone(teamsAudience([T1])), false);
  assert.equal(isEveryone(undefined), false);
  assert.equal(
    reachesCandidates({
      ...teamsAudience([T1]),
      exclude: [{ conditions: [{ type: "candidates", scope: "all" }] }],
    }),
    true,
  );
  assert.equal(reachesCandidates(teamsAudience([T1])), false);
});

test("cleanAudience trims values, removes duplicates and empty optional team lists", () => {
  const cleaned = cleanAudience({
    include: [
      {
        conditions: [
          { type: "job_title", values: [" Coach ", "Coach", ""] },
          { type: "team_role", role: "leaders", team_ids: [] },
        ],
      },
      { conditions: [{ type: "teams", team_ids: [T1, T1, T2] }] },
    ],
    exclude: [
      { conditions: [{ type: "candidates", scope: "positions", positions: ["QA", "QA"] }] },
    ],
  });
  assert.deepEqual(cleaned, {
    include: [
      {
        conditions: [
          { type: "job_title", values: ["Coach"] },
          { type: "team_role", role: "leaders" },
        ],
      },
      { conditions: [{ type: "teams", team_ids: [T1, T2] }] },
    ],
    exclude: [{ conditions: [{ type: "candidates", scope: "positions", positions: ["QA"] }] }],
  });
});

// ---- confirmation -------------------------------------------------------------------

test("more than 50 people or everyone needs the count confirmed", () => {
  assert.equal(needsConfirmation(50), false);
  assert.equal(needsConfirmation(51), true);
  assert.equal(needsConfirmation(3, everyoneAudience()), true);
  assert.equal(needsConfirmation(null, teamsAudience([T1])), false);
  assert.equal(needsConfirmation(undefined, everyoneAudience()), true);
});

test("the 409 count wins over the one the screen showed", () => {
  assert.equal(confirmCount({ count: 120 }, 80), 120);
  assert.equal(confirmCount({}, 80), 80);
  assert.equal(confirmCount(undefined, null), null);
  assert.equal(confirmCount({ count: "120" }, 80), 80);
  assert.equal(confirmCount({ count: -1 }, 80), 80);
});

// ---- pasted emails --------------------------------------------------------------------

test("pasted emails: separators, names, case and duplicates", () => {
  const { emails, invalid } = parseEmails(
    "Sara Ali <Sara@Example.com>, omar@example.com; sara@example.com\nnot-an-email@ 12345",
  );
  assert.deepEqual(emails, ["sara@example.com", "omar@example.com"]);
  assert.deepEqual(invalid, ["not-an-email@", "12345"]);
  assert.deepEqual(parseEmails("   ").emails, []);
});

test("matching emails to people keeps order and lists who is missing", () => {
  const people = [
    { id: "a", email: "Sara@Example.com" },
    { id: "b", email: "omar@example.com" },
    { id: "c", email: null },
  ];
  assert.deepEqual(
    matchEmails(
      ["omar@example.com", "sara@example.com", "nobody@example.com", "omar@example.com"],
      people,
    ),
    {
      ids: ["b", "a"],
      missing: ["nobody@example.com"],
    },
  );
});

// ---- the rule form ----------------------------------------------------------------------

const ctx = { isHr: true, ledTeamIds: [], instrumentId: "i1" };

test("new rules: exams on request, open-track papers assigned", () => {
  assert.equal(newRuleDraft("exam").delivery, "on_request");
  assert.equal(newRuleDraft("open").delivery, "assigned");
  assert.deepEqual(newRuleDraft("exam", teamsAudience([T1])).audience, teamsAudience([T1]));
});

test("draft problems: audience, dates, due, reminders, repeat", () => {
  const draft = newRuleDraft("open", teamsAudience([T1]));
  assert.deepEqual(draftProblems(draft, ctx), []);
  assert.deepEqual(draftProblems({ ...draft, audience: teamsAudience([]) }, ctx), [
    "Choose at least one team.",
  ]);
  assert.deepEqual(draftProblems({ ...draft, useSaved: true }, ctx), ["Choose a saved audience."]);
  assert.deepEqual(
    draftProblems({ ...draft, availableFrom: "2026-12-20", availableUntil: "2026-12-19" }, ctx),
    ["The end date must be after the start date."],
  );
  assert.deepEqual(draftProblems({ ...draft, dueMode: "date", dueOn: "" }, ctx), [
    "Choose the due date.",
  ]);
  assert.deepEqual(draftProblems({ ...draft, dueMode: "days", dueDays: "0" }, ctx), [
    "Give the days until it is due, from 1 to 365.",
  ]);
  assert.deepEqual(draftProblems({ ...draft, remindDaysBefore: "3" }, ctx), [
    "Set a due date to send reminders before it.",
  ]);
  assert.deepEqual(draftProblems({ ...draft, repeat: "every_months", repeatMonths: "37" }, ctx), [
    "Repeat every 1 to 36 months.",
  ]);
  assert.deepEqual(draftProblems({ ...draft, repeat: "after_pass" }, ctx), [
    "Choose the test that must be passed first.",
  ]);
  assert.deepEqual(
    draftProblems({ ...draft, repeat: "after_pass", afterPassInstrumentId: "i1" }, ctx),
    ["Choose a different test to pass first."],
  );
  // Due dates are ignored for tests offered on request.
  assert.deepEqual(
    draftProblems({ ...draft, delivery: "on_request", dueMode: "date", dueOn: "" }, ctx),
    [],
  );
  // A leader is held to his teams.
  assert.deepEqual(
    draftProblems({ ...draft, audience: teamsAudience([T2]) }, { isHr: false, ledTeamIds: [T1] }),
    ["Choose only teams you lead."],
  );
});

test("draftToBody sends a coherent RuleTiming (no due fields on request)", () => {
  const draft = {
    ...newRuleDraft("open", teamsAudience([T1, T1])),
    dueMode: "days" as const,
    dueDays: "14",
    remindDaysBefore: "2",
    remindOverdue: true,
    repeat: "every_months" as const,
    repeatMonths: "3",
  };
  const body = draftToBody(draft);
  assert.deepEqual(body.audience, teamsAudience([T1]));
  assert.equal(body.saved_audience_id, undefined);
  assert.equal(body.delivery, "assigned");
  assert.equal(body.due_days, 14);
  assert.equal(body.due_at, null);
  assert.equal(body.remind_days_before, 2);
  assert.equal(body.remind_overdue, true);
  assert.equal(body.repeat_months, 3);
  assert.equal(body.after_pass_instrument_id, null);

  const onRequest = draftToBody({ ...draft, delivery: "on_request" });
  assert.equal(onRequest.due_days, null);
  assert.equal(onRequest.due_at, null);
  assert.equal(onRequest.remind_days_before, null);
  assert.equal(onRequest.remind_overdue, false);

  const saved = draftToBody({ ...draft, useSaved: true, savedAudienceId: "s1" });
  assert.equal(saved.saved_audience_id, "s1");
  assert.equal(saved.audience, undefined);

  // New joiners always means people who match later.
  assert.equal(
    draftToBody({ ...draft, repeat: "on_join_company", includeFuture: false }).include_future,
    true,
  );
  assert.equal(draftToBody({ ...draft, repeat: "once" }).repeat_months, null);
});

test("local days round-trip through ISO times; due dates end the day", () => {
  const start = dayToIso("2026-12-20")!;
  const end = dayToIso("2026-12-20", true)!;
  assert.equal(localDay(start), "2026-12-20");
  assert.equal(localDay(end), "2026-12-20");
  assert.ok(new Date(end).getTime() > new Date(start).getTime());
  assert.equal(dayToIso("20/12/2026"), null);
  assert.equal(localDay(null), "");
  assert.equal(localDay("nonsense"), "");
});

test("editing a rule starts from its saved values", () => {
  const draft = draftFromRule(
    rule({
      delivery: "assigned",
      due_days: 7,
      remind_days_before: 2,
      repeat: "after_pass",
      after_pass_instrument: { id: "i9", code: "L1", title: "Level 1" },
      saved_audience: { id: "s1", name: "All coaches" },
    }),
  );
  assert.equal(draft.useSaved, true);
  assert.equal(draft.savedAudienceId, "s1");
  assert.equal(draft.dueMode, "days");
  assert.equal(draft.dueDays, "7");
  assert.equal(draft.remindDaysBefore, "2");
  assert.equal(draft.afterPassInstrumentId, "i9");
  assert.equal(draftFromRule(rule()).dueMode, "none");
});

// ---- describing rules --------------------------------------------------------------------

const day = (iso: string) => iso.slice(0, 10);

test("timing phrases are plain and sentence case", () => {
  assert.equal(timingPhrase(rule(), day), "Any time");
  assert.equal(timingPhrase(rule({ delivery: "assigned" }), day), "No due date");
  assert.equal(
    timingPhrase(rule({ delivery: "assigned", due_at: "2027-01-05T21:59:00Z" }), day),
    "Due 2027-01-05",
  );
  assert.equal(
    timingPhrase(
      rule({ delivery: "assigned", due_days: 1, repeat: "every_months", repeat_months: 3 }),
      day,
    ),
    "Due 1 day after it is given; every 3 months",
  );
  assert.equal(
    timingPhrase(
      rule({ available_from: "2026-12-20T00:00:00Z", available_until: "2027-01-20T00:00:00Z" }),
      day,
    ),
    "2026-12-20 to 2027-01-20",
  );
  assert.equal(
    timingPhrase(rule({ repeat: "on_join_company", include_future: true }), day),
    "For new joiners",
  );
  assert.equal(
    timingPhrase(
      rule({ repeat: "after_pass", after_pass_instrument: { id: "x", code: "L1", title: "L" } }),
      day,
    ),
    "After passing L1",
  );
  assert.equal(
    timingPhrase(rule({ include_future: true }), day),
    "Includes people who match later",
  );
});

test("rule actions follow the status; ended rules can only be duplicated", () => {
  assert.deepEqual(ruleActions(rule()), {
    edit: true,
    pause: true,
    resume: false,
    end: true,
    duplicate: true,
  });
  assert.deepEqual(ruleActions(rule({ status: "paused" })), {
    edit: true,
    pause: false,
    resume: true,
    end: true,
    duplicate: true,
  });
  assert.deepEqual(ruleActions(rule({ status: "ended" })), {
    edit: false,
    pause: false,
    resume: false,
    end: false,
    duplicate: true,
  });
  assert.deepEqual(ruleActions(rule({ can_edit: false })), {
    edit: false,
    pause: false,
    resume: false,
    end: false,
    duplicate: false,
  });
});

test("counts never show a fake zero before the server has counted", () => {
  assert.equal(countText(0, null), "Not counted yet");
  assert.equal(countText(0, "2026-12-13T10:00:00Z"), "0");
  assert.equal(countText(5, null), "5");
});

test("person rule states read as words", () => {
  assert.equal(stateText("overdue"), "Overdue");
  assert.equal(stateText("not_started_yet"), "Not started yet");
  assert.equal(stateText(""), "Unknown");
});

// ---- rules by team -------------------------------------------------------------------------

test("rules are grouped by the teams their include part names", () => {
  const teams = [
    { id: T2, name: "Support" },
    { id: T1, name: "Sales" },
  ];
  const a = rule({ id: "a", audience: teamsAudience([T1, T2]) });
  const b = rule({
    id: "b",
    instrument: { ...rule().instrument, title: "Arithmetic" },
    audience: {
      include: [{ conditions: [{ type: "team_role", role: "members", team_ids: [T1] }] }],
      exclude: [],
    },
  });
  const c = rule({ id: "c", audience: everyoneAudience() });
  const d = rule({ id: "d", audience: peopleAudience([P1]) });
  const e = rule({ id: "e", audience: teamsAudience([T3]) }); // a team the viewer can't see
  const grouped = rulesByTeam([a, b, c, d, e], teams);
  assert.deepEqual(
    grouped.teams.map((row) => row.team.name),
    ["Sales", "Support"],
  );
  assert.deepEqual(
    grouped.teams[0].rules.map((r) => r.id),
    ["b", "a"],
  );
  assert.deepEqual(
    grouped.teams[1].rules.map((r) => r.id),
    ["a"],
  );
  assert.deepEqual(
    grouped.everyone.map((r) => r.id),
    ["c"],
  );
  assert.deepEqual(
    grouped.other.map((r) => r.id),
    ["d", "e"],
  );
  // Exceptions and leader-only roles don't place a test in a team.
  assert.deepEqual(
    includedTeamIds({
      include: [{ conditions: [{ type: "team_role", role: "leaders", team_ids: [T1] }] }],
      exclude: [{ conditions: [{ type: "teams", team_ids: [T2] }] }],
    }),
    [],
  );
});

// ---- per-test limits --------------------------------------------------------------------------

const LIMITS: TestLimits = {
  approval_mode: "leader_then_hr",
  level_order: true,
  max_attempts: 3,
  retake_wait_days: 7,
  prerequisite_instrument_id: "p1",
  result_release: "automatic",
};

test("a leader can't drop HR approval on an exam-device test", () => {
  assert.deepEqual(approvalChoices(false, "exam"), ["leader_then_hr", "hr"]);
  assert.deepEqual(approvalChoices(false, "open"), ["leader_then_hr", "hr", "leader", "none"]);
  assert.deepEqual(approvalChoices(true, "exam"), ["leader_then_hr", "hr", "leader", "none"]);
});

test("limits body sends only changes, with explicit clears", () => {
  const unchanged = limitsBody(LIMITS, limitsDraft(LIMITS), 4);
  assert.deepEqual(unchanged, { expected_revision: 4, clear: [] });
  assert.equal(limitsChanged(unchanged), false);

  const body = limitsBody(
    LIMITS,
    {
      ...limitsDraft(LIMITS),
      max_attempts: "",
      retake_wait_days: "0",
      prerequisite_instrument_id: "",
      result_release: "hr_review",
      level_order: false,
    },
    4,
  );
  assert.deepEqual(body, {
    expected_revision: 4,
    clear: ["max_attempts", "prerequisite_instrument_id"],
    retake_wait_days: 0,
    result_release: "hr_review",
    level_order: false,
  });
  assert.equal(limitsChanged(body), true);
});

test("limit problems", () => {
  assert.deepEqual(limitsProblems(limitsDraft(LIMITS), "i1"), []);
  assert.deepEqual(limitsProblems({ ...limitsDraft(LIMITS), max_attempts: "21" }, "i1"), [
    "Attempts must be a whole number from 1 to 20.",
  ]);
  assert.deepEqual(limitsProblems({ ...limitsDraft(LIMITS), retake_wait_days: "366" }, "i1"), [
    "The wait must be from 0 to 365 days.",
  ]);
  assert.deepEqual(
    limitsProblems({ ...limitsDraft(LIMITS), prerequisite_instrument_id: "i1" }, "i1"),
    ["A test can't require passing itself."],
  );
});
