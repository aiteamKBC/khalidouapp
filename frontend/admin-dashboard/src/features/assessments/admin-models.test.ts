import assert from "node:assert/strict";
import test from "node:test";
import type { AssessmentAccess, ExamRequest, ResultsGrid, SurveyInsights } from "./model/contracts";
import type { EditorItem } from "./model/admin-types";
import {
  decisionFor,
  has,
  profileTabVisible,
  requestStages,
  visibleSections,
} from "./model/admin-access.ts";
import { inStage, reasonProblem, stageOf, errorText } from "./model/admin-requests.ts";
import {
  EXAM_CODE_TTL_MS,
  EXAM_PATH,
  codeGroups,
  countdown,
  examCountText,
  examsLeftText,
  sessionPersonText,
  spokenCode,
} from "./model/admin-codes.ts";
import {
  addColumn,
  addRow,
  blankItem,
  blankTable,
  blocking,
  draftProblems,
  itemProblems,
  nextItemId,
  removeColumn,
  setCell,
  tableProblems,
  withKind,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
} from "./model/admin-editor.ts";
import {
  cellTone,
  formatScore,
  markProblem,
  shapeGrid,
  dimensionLabel,
  shapeInsights,
} from "./model/admin-results.ts";
import {
  emptyPlanBody,
  formatMonth,
  periodOf,
  planErrorText,
  plannedHours,
} from "./model/admin-plans.ts";
import { noticeProblems, participationText, SUGGESTED_NOTICE } from "./model/admin-survey.ts";

const HR: AssessmentAccess = {
  enabled: true,
  is_hr: true,
  is_leader: false,
  leader_team_ids: [],
  capabilities: [
    "assessments.requests.hr_decide",
    "assessments.exams.assign",
    "assessments.codes.reveal",
    "assessments.attempts.reset",
    "assessments.bank.create",
    "assessments.bank.copy",
    "assessments.bank.edit_any",
    "assessments.keys.view_all",
    "assessments.results.all",
    "assessments.marking",
    "assessments.schedule.manage",
    "assessments.survey.insights",
    "assessments.mapping.manage",
    "assessments.subjects.manage",
    "assessments.criteria.all",
    "assessments.plans.all",
  ],
};
const LEADER: AssessmentAccess = {
  enabled: true,
  is_hr: false,
  is_leader: true,
  leader_team_ids: ["team-a"],
  capabilities: [
    "assessments.requests.leader_decide",
    "assessments.bank.create",
    "assessments.bank.copy",
    "assessments.results.team",
    "assessments.criteria.team",
    "assessments.plans.team",
  ],
};

const request = (status: ExamRequest["status"], team = "team-a"): ExamRequest => ({
  id: `r-${status}`,
  employee: { id: "e1", name: "Sara" },
  team: { id: team, name: "AI Team" },
  exam: { instrument_id: "i1", code: "PYS-01", title: "Python", subject: "Python", level: 1 },
  origin: "employee",
  status,
  note: "",
  decline_reason: "",
  leader: null,
  hr: null,
  created_at: "2026-12-01T09:00:00Z",
  revision: 1,
});

test("capability gating: leader never sees HR-only sections", () => {
  const keys = visibleSections(LEADER).map((section) => section.key);
  assert.deepEqual(keys, [
    "overview",
    "requests",
    "bank",
    "assignments",
    "import",
    "marking",
    "results",
    "plans",
    // Spec 020: leaders see the Employees list, scoped to the teams they lead.
    "employees",
    // Spec 024: a leader makes schedules with their own tests, for their teams.
    "schedule",
  ]);
  // Owner decision 2026-12-13: candidates and access & mapping are HR only.
  for (const hidden of ["sessions", "insights", "team_analysis", "candidates", "settings", "logs"])
    assert.ok(!keys.includes(hidden as never), hidden);
  // Spec 015: the Exam devices section is gone.
  // Spec 020 adds the Employees list (13 sections).
  // Spec 021 adds Logs, spec 024 adds Team analysis (both HR only): 15 sections.
  assert.equal(visibleSections(HR).length, 15);
  assert.ok(!visibleSections(HR).some((section) => section.path === "/assessments/devices"));
});

test("capability gating: disabled feature or plain admin shows nothing", () => {
  assert.deepEqual(visibleSections({ ...HR, enabled: false }), []);
  assert.deepEqual(visibleSections({ ...HR, is_hr: false, is_leader: false }), []);
  assert.deepEqual(visibleSections(undefined), []);
  assert.equal(has({ ...HR, enabled: false }, "assessments.marking"), false);
});

test("request stages: first tab is the one waiting for this admin", () => {
  assert.equal(requestStages(HR)[0].stage, "hr");
  // GET /exam-requests answers a leader for stage "leader" only (403 otherwise).
  assert.deepEqual(
    requestStages(LEADER).map((option) => option.stage),
    ["leader"],
  );
  assert.deepEqual(requestStages(undefined), []);
});

test("decisions: leader only on his own team's pending_leader; HR only on pending_hr", () => {
  assert.equal(decisionFor(LEADER, request("pending_leader")), "leader");
  assert.equal(decisionFor(LEADER, request("pending_leader", "team-b")), null);
  assert.equal(decisionFor(LEADER, request("pending_hr")), null);
  assert.equal(decisionFor(HR, request("pending_hr")), "hr");
  assert.equal(decisionFor(HR, request("pending_leader")), null);
  assert.equal(decisionFor(HR, request("approved")), null);
  assert.equal(decisionFor(LEADER, { status: "pending_leader", team: null }), null);
});

test("stage filtering drops rows that moved to another stage", () => {
  const rows = [
    request("pending_leader"),
    request("pending_hr"),
    request("approved"),
    request("declined"),
    request("completed"),
    request("cancelled"),
  ];
  assert.deepEqual(
    inStage(rows, "leader").map((row) => row.status),
    ["pending_leader"],
  );
  assert.deepEqual(
    inStage(rows, "hr").map((row) => row.status),
    ["pending_hr"],
  );
  assert.deepEqual(
    inStage(rows, "closed").map((row) => row.status),
    ["declined", "completed", "cancelled"],
  );
  assert.equal(stageOf("completed"), "closed");
});

test("decline reason is required, approval reason optional", () => {
  assert.ok(reasonProblem("  ", true));
  assert.ok(reasonProblem("no", true));
  assert.equal(reasonProblem("Not ready yet", true), null);
  assert.equal(reasonProblem("", false), null);
  assert.ok(reasonProblem("x".repeat(1001), false));
  assert.match(errorText("ASSESSMENT_AUTHOR_CANNOT_TAKE", "x"), /wrote this test/);
  assert.equal(errorText("OTHER", "fallback"), "fallback");
});

test("code countdown: 15 minute window", () => {
  const now = Date.parse("2026-12-12T10:00:00Z");
  const full = countdown("2026-12-12T10:15:00Z", now, EXAM_CODE_TTL_MS);
  assert.equal(full.label, "15:00");
  assert.equal(full.fraction, 1);
  assert.equal(full.expired, false);
  const part = countdown("2026-12-12T10:00:59.200Z", now, EXAM_CODE_TTL_MS);
  assert.equal(part.label, "1:00"); // partial seconds round up, never show 0:00 early
  assert.equal(part.urgent, true);
  const half = countdown("2026-12-12T10:07:30Z", now, EXAM_CODE_TTL_MS);
  assert.equal(half.fraction, 0.5);
  const gone = countdown("2026-12-12T09:59:00Z", now, EXAM_CODE_TTL_MS);
  assert.deepEqual(
    [gone.label, gone.expired, gone.fraction, gone.urgent],
    ["0:00", true, 0, false],
  );
  assert.equal(countdown("not a date", now, EXAM_CODE_TTL_MS).expired, true);
  // Server clock ahead of the TTL (clock skew) never exceeds a full bar.
  assert.equal(countdown("2026-12-12T10:20:00Z", now, EXAM_CODE_TTL_MS).fraction, 1);
});

test("codes are grouped for reading aloud", () => {
  assert.deepEqual(codeGroups("48217730"), ["4821", "7730"]);
  assert.deepEqual(codeGroups("482177"), ["482", "177"]);
  assert.deepEqual(codeGroups("AB12"), ["AB12"]);
  assert.equal(spokenCode("482177"), "4 8 2, 1 7 7");
  // A dashed code keeps its own groups; the dash is never shown as a character.
  assert.deepEqual(codeGroups("UMBZ-B865"), ["UMBZ", "B865"]);
  assert.equal(spokenCode("AB2C-D3EF"), "A B 2 C, D 3 E F");
});

const item = (patch: Partial<EditorItem>): EditorItem => ({
  ...blankItem("single_choice", []),
  ...patch,
});

test("editor: single choice needs 2-8 options lettered A-H", () => {
  const blank = blankItem("single_choice", []);
  // A new question still starts with four options.
  assert.deepEqual(
    blank.choices.map((choice) => choice.id),
    ["A", "B", "C", "D"],
  );
  const filled = item({
    prompt: "2 + 2?",
    choices: blank.choices.map((choice) => ({ ...choice, text: choice.id })),
  });
  assert.deepEqual(itemProblems(filled, ["en"], []), []);
  const bad = item({
    prompt: "x",
    choices: [
      { id: "A", text: "1", text_ar: "", stimulus_asset_id: null },
      { id: "E", text: "", text_ar: "", stimulus_asset_id: null },
    ],
  });
  const messages = itemProblems(bad, ["en"], []).map((problem) => problem.message);
  assert.ok(messages.some((message) => /lettered A, B, C … in order/.test(message)));
  assert.ok(messages.some((message) => /without text need a picture/.test(message)));
  const nine = item({
    prompt: "x",
    choices: ["A", "B", "C", "D", "E", "F", "G", "H", "A"].map((id) => ({
      id,
      text: "t",
      text_ar: "",
      stimulus_asset_id: null,
    })),
  });
  const nineMessages = itemProblems(nine, ["en"], []).map((problem) => problem.message);
  assert.ok(nineMessages.some((message) => /2 to 8 options/.test(message)));
  assert.ok(nineMessages.some((message) => /same letter/.test(message)));
  // Letter-only options are fine once the question has a picture (spec 020).
  const pictured = item({
    prompt: "Pick the chart",
    prompt_ar: "اختر الرسم",
    stimulus_asset_id: "asset-q",
    choices: blank.choices,
  });
  assert.deepEqual(itemProblems(pictured, ["en", "ar"], []), []);
});

test("editor: scale needs worded anchors within 1-10", () => {
  const scale = { ...blankItem("scale", []), prompt: "I feel heard" };
  const messages = itemProblems(scale, ["en"], []).map((problem) => problem.message);
  assert.ok(messages.some((message) => /Name both scale ends/.test(message)));
  const ok = { ...scale, scale_labels: { min: "Never", max: "Always", min_ar: "", max_ar: "" } };
  assert.deepEqual(itemProblems(ok, ["en"], []), []);
  const arabic = itemProblems(ok, ["en", "ar"], []);
  assert.ok(arabic.every((problem) => problem.level === "warning"));
  assert.ok(arabic.some((problem) => /Arabic scale/.test(problem.message)));
  const wide = { ...ok, scale_min: 0, scale_max: 11 };
  assert.ok(
    itemProblems(wide, ["en"], []).some((problem) => /between 1 and 10/.test(problem.message)),
  );
  const reversed = { ...ok, scale_min: 7, scale_max: 3 };
  assert.ok(blocking(itemProblems(reversed, ["en"], [])));
});

test("editor: table bounds", () => {
  let table = blankTable(2, 1);
  for (let index = 0; index < 20; index += 1) table = addColumn(table);
  assert.equal(table.headers.length, TABLE_MAX_COLUMNS);
  assert.ok(table.rows.every((row) => row.length === TABLE_MAX_COLUMNS));
  for (let index = 0; index < 80; index += 1) table = addRow(table);
  assert.equal(table.rows.length, TABLE_MAX_ROWS);
  assert.deepEqual(tableProblems(table), []);
  table = removeColumn(table, 0);
  assert.equal(table.headers.length, TABLE_MAX_COLUMNS - 1);
  assert.equal(removeColumn(blankTable(1, 1), 0).headers.length, 1);
  table = setCell(table, -1, 0, "Year");
  table = setCell(table, 0, 1, "2026");
  assert.equal(table.headers[0], "Year");
  assert.equal(table.rows[0][1], "2026");
  const ragged = { headers: ["a", "b"], rows: [["1"]] };
  assert.ok(tableProblems(ragged).some((problem) => /different number of cells/.test(problem)));
  const long = { headers: ["a"], rows: [["x".repeat(501)]] };
  assert.ok(tableProblems(long).some((problem) => /500/.test(problem)));
  const tooWide = { headers: Array.from({ length: 13 }, () => "h"), rows: [] };
  assert.ok(tableProblems(tooWide).some((problem) => /12 columns/.test(problem)));
});

test("editor: draft-level problems", () => {
  assert.ok(blocking(draftProblems([], [], ["en"])));
  const one = { ...blankItem("free_text", []), prompt: "Explain" };
  const twice = draftProblems([one, { ...one }], [], ["en"]);
  assert.ok(twice.some((problem) => /used twice/.test(problem.message)));
  const orphan = { ...one, passage_id: "P9" };
  assert.ok(draftProblems([orphan], [], ["en"]).some((problem) => /passage/.test(problem.message)));
  assert.deepEqual(
    draftProblems([orphan], [{ id: "P9", text: "Read this", text_ar: "" }], ["en"]),
    [],
  );
  assert.equal(nextItemId([{ original_id: "Q1" }, { original_id: "Q2" }]), "Q3");
  assert.equal(nextItemId([{ original_id: "Q2" }]), "Q3");
  const switched = withKind({ ...one, prompt: "Keep me" }, "scale");
  assert.equal(switched.prompt, "Keep me");
  assert.equal(switched.scale_max, 10);
});

test("results grid: columns grouped by subject and level, rows by team then name", () => {
  const grid: ResultsGrid = {
    columns: [
      {
        subject_id: "py",
        subject: "Python",
        level: 2,
        instrument_id: "py2",
        code: "PY2",
        title: "P2",
      },
      { subject_id: "ai", subject: "AI", level: 1, instrument_id: "ai1", code: "AI1", title: "A1" },
      {
        subject_id: "py",
        subject: "Python",
        level: 1,
        instrument_id: "py1",
        code: "PY1",
        title: "P1",
      },
    ],
    rows: [
      {
        employee: { id: "2", name: "Zaid" },
        team: "AI Team",
        cells: { py1: { level: 1, score_total: 8.5, passed: true, attempts: 1 }, py2: null },
      },
      {
        employee: { id: "1", name: "Amal" },
        team: "AI Team",
        cells: {
          py1: { level: 1, score_total: 6, passed: false, attempts: 2 },
          ai1: { level: 1, score_total: null, passed: null, attempts: 1 },
        },
      },
    ],
  };
  const shaped = shapeGrid(grid);
  assert.deepEqual(
    shaped.groups.map((group) => group.subject),
    ["AI", "Python"],
  );
  assert.deepEqual(
    shaped.groups[1].columns.map((column) => column.instrument_id),
    ["py1", "py2"],
  );
  assert.deepEqual(
    shaped.rows.map((row) => row.employee.name),
    ["Amal", "Zaid"],
  );
  assert.deepEqual(
    shaped.rows[0].cells.map((cell) => cell.tone),
    ["pending", "not_yet", "none"],
  );
  assert.deepEqual(
    shaped.rows[1].cells.map((cell) => cell.tone),
    ["none", "passed", "none"],
  );
  assert.deepEqual(shaped.totals.py1, { passed: 1, attempted: 2 });
  assert.deepEqual(shaped.totals.py2, { passed: 0, attempted: 0 });
  assert.equal(cellTone(undefined), "none");
  assert.equal(formatScore(null), "—");
  assert.equal(formatScore(8), "8.0");
});

test("insights: every row keeps its response count, small groups flagged, no minimum", () => {
  // Shape of GET /assessments/survey/insights (assessment_survey.insights).
  const insights: SurveyInsights = {
    window_id: "w",
    period: "2026-11",
    status: "closed",
    opens_at: "2026-11-10T09:00:00+00:00",
    closes_at: "2026-11-17T09:00:00+00:00",
    as_of: "2026-11-18T10:00:00+00:00",
    eligible_count: 40,
    participation_count: 30,
    response_count: 30,
    minimum_group_size: 1,
    dimension_labels: [
      { key: "JS:trust", instrument_code: "JS", dimension: "trust" },
      { key: "OJ:workload", instrument_code: "OJ", dimension: "workload" },
    ],
    company: { response_count: 30, dimensions: { "OJ:workload": 6.2, "JS:trust": 7 } },
    teams: [
      { team_id: "t2", name: "Quality Team", response_count: 2, dimensions: { "JS:trust": 5 } },
      {
        team_id: "t1",
        name: "AI Team",
        response_count: 9,
        dimensions: { "OJ:workload": 5.5, "JS:trust": null },
      },
    ],
  };
  const shaped = shapeInsights(insights);
  assert.deepEqual(shaped.dimensions, ["JS:trust", "OJ:workload"]);
  assert.equal(dimensionLabel("JS:job_satisfaction"), "Job satisfaction (JS)");
  assert.equal(dimensionLabel("OJ:workload", insights.dimension_labels), "Workload (OJ)");
  assert.equal(dimensionLabel("plain_key"), "Plain key");
  assert.deepEqual(
    shaped.rows.map((row) => [row.name, row.responseCount, row.small]),
    [
      ["Whole company", 30, false],
      ["AI Team", 9, false],
      ["Quality Team", 2, true],
    ],
  );
  assert.deepEqual(shaped.rows[2].values, [5, null]);
});

test("survey notice guidance", () => {
  assert.deepEqual(noticeProblems(SUGGESTED_NOTICE), []);
  assert.ok(
    noticeProblems("Your answers are 100% anonymous and no name or ID is kept.").some((p) =>
      /Don't promise/.test(p),
    ),
  );
  assert.ok(
    noticeProblems("Please answer honestly, it helps us a lot.").some((p) =>
      /no name or ID/.test(p),
    ),
  );
  assert.equal(participationText(12, 40), "12 of 40 took part");
});

test("human marks stay within the item's bounds", () => {
  assert.equal(markProblem("3.5", 0, 5), null);
  assert.equal(markProblem("0", 0, 5), null);
  assert.match(markProblem("", 0, 5)!, /Enter/);
  assert.match(markProblem("6", 0, 5)!, /0 to 5/);
  assert.match(markProblem("-1", 0, 5)!, /0 to 5/);
  assert.match(markProblem("2.25", 0, 5)!, /one decimal/);
  assert.match(markProblem("abc", 0, 5)!, /number/);
});

test("plan error codes become plain guidance", () => {
  // The server's lowercase codes (assessment_plans.generate / plan_rules).
  assert.match(planErrorText("not_configured"), /aren't configured/);
  assert.match(planErrorText("timeout"), /too long/);
  assert.match(planErrorText("invalid_output"), /format/);
  assert.match(planErrorText("invalid_json"), /readable/);
  assert.match(planErrorText("http_error"), /couldn't be reached/);
  assert.match(planErrorText("no_owner"), /review/);
  assert.match(planErrorText("no_employee"), /can't get a plan/);
  assert.match(planErrorText("SOMETHING"), /\(SOMETHING\)/);
  assert.equal(formatMonth("2026-12-01"), "December 2026");
  assert.equal(formatMonth("2026-03"), "March 2026");
  assert.match(planErrorText(null), /failed/);
  assert.equal(periodOf(Date.parse("2026-12-12T10:00:00Z")), "2026-12");
  const body = {
    ...emptyPlanBody(),
    study_actions: [
      { action: "a", estimated_hours: 3, focus_area: "x" },
      { action: "b", estimated_hours: -1, focus_area: "x" },
      { action: "c", estimated_hours: 1.5, focus_area: "x" },
    ],
  };
  assert.equal(plannedHours(body), 4.5);
});

test("profile tab: HR always, leader only for his own team's members", () => {
  assert.equal(profileTabVisible(HR, []), true);
  assert.equal(profileTabVisible(LEADER, ["team-a", "team-x"]), true);
  assert.equal(profileTabVisible(LEADER, ["team-b"]), false);
  assert.equal(profileTabVisible({ ...HR, enabled: false }, []), false);
  assert.equal(profileTabVisible(undefined, ["team-a"]), false);
});

test("sectionForPath maps nested and trailing-slash URLs to their section", async () => {
  const { sectionForPath } = await import("./model/admin-access.ts");
  assert.equal(sectionForPath("/assessments")?.key, "overview");
  assert.equal(sectionForPath("/assessments/sessions/")?.key, "sessions");
  // An old Exam devices bookmark falls back to the overview.
  assert.equal(sectionForPath("/assessments/devices")?.key, "overview");
  assert.equal(sectionForPath("/assessments/bank/abc")?.key, "bank");
  assert.equal(sectionForPath("/assessmentsx"), undefined);
});

// ---- spec 015: codes & sessions --------------------------------------------------

test("codes & sessions wording: exam counts, person kind and the exam link", () => {
  assert.equal(EXAM_PATH, "/exam");
  assert.equal(examCountText(1), "1 exam");
  assert.equal(examCountText(3), "3 exams");
  assert.equal(examsLeftText(2), "2 exams left");
  assert.equal(examsLeftText(1), "1 exam left");
  assert.equal(examsLeftText(0), "All taken");
  assert.equal(sessionPersonText("employee"), "Employee");
  assert.equal(sessionPersonText("candidate"), "Candidate");
});

test("codes & sessions is shown to whoever may reveal codes, never to a leader", () => {
  const hrOnlyReveal: AssessmentAccess = {
    ...LEADER,
    capabilities: [...LEADER.capabilities, "assessments.codes.reveal"],
  };
  assert.ok(visibleSections(HR).some((section) => section.key === "sessions"));
  assert.ok(visibleSections(hrOnlyReveal).some((section) => section.key === "sessions"));
  assert.ok(!visibleSections(LEADER).some((section) => section.key === "sessions"));
});
