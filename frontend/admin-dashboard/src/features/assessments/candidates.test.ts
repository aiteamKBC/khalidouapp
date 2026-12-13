// Spec 014 HR and team-leader candidate screens: pure view rules.
// Run: node --experimental-strip-types --test src/features/assessments/candidates.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import type { AssessmentAccess } from "./model/contracts";
import type { CandidateDetail, CandidateRow } from "./model/candidates";
import { sectionFor, sectionVisible, visibleSections } from "./model/admin-access.ts";
import {
  HR_ONLY_FIELDS,
  blankCandidateForm,
  canManageCandidates,
  candidateErrorText,
  candidatesEnabled,
  candidatesOnPeople,
  candidatesSectionVisible,
  createBody,
  daysLeft,
  deleteConfirmed,
  examLine,
  examsProgress,
  extendProblem,
  formFromDetail,
  formProblems,
  hasProblems,
  hasResult,
  isListStatus,
  needsReload,
  openExamCount,
  outcomeText,
  passText,
  patchBody,
  scoreText,
  scoreValue,
  secretGroups,
  spokenSecret,
  timeLeftText,
  visibleRow,
} from "./model/candidate-view.ts";

const access = (over: Partial<AssessmentAccess> & { candidates_enabled?: boolean } = {}) =>
  ({
    enabled: true,
    is_hr: false,
    is_leader: false,
    leader_team_ids: [],
    capabilities: [],
    ...over,
  }) as AssessmentAccess;

const hr = access({ is_hr: true, candidates_enabled: true });
const leader = access({ is_leader: true, leader_team_ids: ["t1"], candidates_enabled: true });

const row = (over: Partial<CandidateRow> = {}): CandidateRow => ({
  id: "c1",
  name: "Omar Said",
  position: "Support agent",
  applied_team: { id: "t1", name: "Support" },
  interview_date: "2026-12-20",
  exams_done: 1,
  exams_assigned: 3,
  account_expires_at: "2026-12-27T10:00:00Z",
  days_left: 9,
  outcome: null,
  outcome_at: null,
  email: "omar@example.com",
  phone: "0100",
  employee_code: "CAND-0001",
  delete_after: null,
  revision: 4,
  ...over,
});

const detail = (over: Partial<CandidateDetail> = {}): CandidateDetail => ({
  ...row(),
  exams: [],
  assessments: [],
  code: { expires_at: "2026-12-13T18:00:00Z", revealed_at: "2026-12-13T10:00:00Z" },
  password_issued_at: "2026-12-13T09:00:00Z",
  can_sign_in: true,
  ...over,
});

// ---- the switch and who sees what ------------------------------------------------

test("candidates switch: off unless the access summary says candidates_enabled true", () => {
  assert.equal(candidatesEnabled(undefined), false);
  assert.equal(candidatesEnabled(access({ is_hr: true })), false, "field missing = off");
  assert.equal(candidatesEnabled(access({ is_hr: true, candidates_enabled: false })), false);
  assert.equal(
    candidatesEnabled(access({ enabled: false, is_hr: true, candidates_enabled: true })),
    false,
    "assessments off wins",
  );
  assert.equal(candidatesEnabled(hr), true);
});

test("People page tab and Add candidate are HR only", () => {
  assert.equal(candidatesOnPeople(hr), true);
  assert.equal(candidatesOnPeople(leader), false);
  assert.equal(candidatesOnPeople(access({ is_hr: true })), false);
  assert.equal(canManageCandidates(hr), true);
  assert.equal(canManageCandidates(leader), false);
});

test("Assessments > Candidates: HR only (13 Dec), only while the switch is on", () => {
  assert.equal(candidatesSectionVisible(hr), true);
  assert.equal(candidatesSectionVisible(leader), false);
  assert.equal(candidatesSectionVisible(access({ candidates_enabled: true })), false);
  const section = sectionFor("candidates");
  assert.equal(section.path, "/assessments/candidates");
  assert.equal(sectionVisible(hr, section), true);
  assert.equal(sectionVisible(leader, section), false);
  assert.equal(sectionVisible(access({ is_hr: true }), section), false);
  assert.ok(visibleSections(hr).some((item) => item.key === "candidates"));
  assert.ok(!visibleSections(leader).some((item) => item.key === "candidates"));
  assert.ok(
    !visibleSections(access({ is_leader: true })).some((item) => item.key === "candidates"),
  );
});

test("a leader view drops every HR-only field, HR sees the row unchanged", () => {
  const full = detail();
  const safe = visibleRow(full, false) as Record<string, unknown>;
  for (const key of HR_ONLY_FIELDS) assert.equal(key in safe, false, `${key} must be hidden`);
  assert.equal(safe.name, "Omar Said");
  assert.equal(safe.position, "Support agent");
  assert.equal(visibleRow(full, true), full);
  assert.ok(HR_ONLY_FIELDS.includes("email"));
  assert.ok(HR_ONLY_FIELDS.includes("phone"));
  assert.ok(HR_ONLY_FIELDS.includes("code"));
  assert.ok(HR_ONLY_FIELDS.includes("password_issued_at"));
});

// ---- list -------------------------------------------------------------------------

test("status filter values match the API", () => {
  for (const value of ["open", "hired", "not_hired", "all"])
    assert.equal(isListStatus(value), true);
  assert.equal(isListStatus("deleted"), false);
});

test("outcome column: decision, open, or sign-in expired", () => {
  assert.deepEqual(outcomeText(row({ outcome: "hired" })), { label: "Hired", tone: "approved" });
  assert.deepEqual(outcomeText(row({ outcome: "not_hired" })), {
    label: "Not hired",
    tone: "rejected",
  });
  assert.equal(outcomeText(row()).label, "Open");
  assert.equal(outcomeText(row({ days_left: 0 })).label, "Sign-in expired");
});

test("exams done / assigned", () => {
  assert.equal(examsProgress(row()), "1 of 3");
  assert.equal(examsProgress(row({ exams_done: 0, exams_assigned: 0 })), "None assigned");
});

test("days left: plural, warning in the last two days, none after a decision", () => {
  assert.deepEqual(daysLeft(row({ days_left: 14 })), {
    label: "14 days",
    tone: "calm",
    fraction: 1,
  });
  assert.equal(daysLeft(row({ days_left: 7 })).fraction, 0.5);
  assert.equal(daysLeft(row({ days_left: 2 })).tone, "soon");
  assert.equal(daysLeft(row({ days_left: 1 })).label, "1 day");
  assert.deepEqual(daysLeft(row({ days_left: 0 })), {
    label: "Expired",
    tone: "over",
    fraction: 0,
  });
  assert.equal(daysLeft(row({ days_left: 30 })).fraction, 1, "extended past 14 is clamped");
  assert.equal(daysLeft(row({ outcome: "hired", days_left: 5 })).tone, "none");
});

// ---- results ------------------------------------------------------------------------

test("scores are out of 10 with one decimal", () => {
  assert.equal(scoreValue("8.5"), "8.5");
  assert.equal(scoreValue("7"), "7.0");
  assert.equal(scoreText("8.25"), "8.3 / 10");
  assert.equal(scoreText(null), "—");
  assert.equal(scoreText(""), "—");
  assert.equal(scoreText("abc"), "—");
});

test("pass / not yet", () => {
  assert.deepEqual(passText(true), { label: "Pass", tone: "passed" });
  assert.deepEqual(passText(false), { label: "Not yet", tone: "not_yet" });
  assert.equal(passText(null), null);
});

test("a result shows only once released", () => {
  assert.equal(hasResult({ state: "released", score_total: "6.0" }), true);
  assert.equal(hasResult({ state: "awaiting_marking", score_total: "6.0" }), false);
  assert.equal(hasResult({ state: "released", score_total: null }), false);
});

test("a code opens exams not started yet, voided ones included", () => {
  assert.equal(
    openExamCount([
      { state: "not_started" },
      { state: "voided" },
      { state: "released" },
      { state: "in_progress" },
      { state: "awaiting_marking" },
    ]),
    2,
  );
});

test("exam line", () => {
  assert.equal(
    examLine({ title: "English", code: "ENG-1", level: 2, subject: "Language" }),
    "ENG-1 English, level 2",
  );
  assert.equal(examLine({ title: "Typing", code: "", level: null }), "Typing");
});

// ---- the form ------------------------------------------------------------------------

test("form: name, email and position required; phone and date optional", () => {
  const problems = formProblems(blankCandidateForm());
  assert.ok(problems.name && problems.email && problems.position);
  assert.equal(problems.phone, undefined);
  assert.equal(problems.interview_date, undefined);
  const ok = {
    ...blankCandidateForm(),
    name: "Omar",
    email: "omar@example.com",
    position: "Agent",
  };
  assert.equal(hasProblems(formProblems(ok)), false);
  assert.ok(formProblems({ ...ok, email: "omar@" }).email);
  assert.ok(formProblems({ ...ok, interview_date: "2026-02-30" }).interview_date);
  assert.equal(formProblems({ ...ok, interview_date: "2026-02-28" }).interview_date, undefined);
});

test("create body trims, lowercases the email, drops empties and duplicate exams", () => {
  const body = createBody(
    {
      name: "  Omar   Said ",
      email: " Omar@Example.COM ",
      phone: " ",
      position: " Agent ",
      applied_team_id: "",
      interview_date: "",
    },
    ["i1", "i2", "i1"],
    "key-1",
  );
  assert.deepEqual(body, {
    name: "Omar Said",
    email: "omar@example.com",
    phone: null,
    position: "Agent",
    applied_team_id: null,
    interview_date: null,
    instrument_ids: ["i1", "i2"],
    request_key: "key-1",
  });
});

test("patch sends only changed fields with the revision it was made against", () => {
  const current = detail();
  assert.equal(patchBody(formFromDetail(current), current), null, "no change, no request");
  const patch = patchBody(
    { ...formFromDetail(current), position: "Team lead", applied_team_id: "" },
    current,
  );
  assert.deepEqual(patch, { expected_revision: 4, position: "Team lead", applied_team_id: null });
});

test("extend: whole days from 1 to 90", () => {
  assert.equal(extendProblem("7"), null);
  assert.equal(extendProblem("90"), null);
  assert.ok(extendProblem("0"));
  assert.ok(extendProblem("91"));
  assert.ok(extendProblem("2.5"));
  assert.ok(extendProblem(""));
});

test("delete needs the candidate's name typed", () => {
  assert.equal(deleteConfirmed("omar  said", "Omar Said"), true);
  assert.equal(deleteConfirmed("Omar", "Omar Said"), false);
  assert.equal(deleteConfirmed("  ", "  "), false);
});

// ---- secrets on screen ------------------------------------------------------------------

test("secrets are grouped for reading aloud", () => {
  assert.deepEqual(secretGroups("ABCD-EFGH-JKLM"), ["ABCD", "EFGH", "JKLM"]);
  assert.deepEqual(secretGroups("48217730"), ["4821", "7730"]);
  assert.equal(spokenSecret("AB-12"), "A B, 1 2");
});

test("candidate code time left is in hours and minutes", () => {
  const now = Date.parse("2026-12-13T10:00:00Z");
  assert.equal(timeLeftText("2026-12-13T18:00:00Z", now), "8 h left");
  assert.equal(timeLeftText("2026-12-13T17:59:00Z", now), "7 h 59 min left");
  assert.equal(timeLeftText("2026-12-13T10:12:00Z", now), "12 min left");
  assert.equal(timeLeftText("2026-12-13T09:59:00Z", now), "Expired");
  assert.equal(timeLeftText("not a date", now), "Expired");
});

// ---- errors ------------------------------------------------------------------------------

test("conflicts are explained calmly and reload the candidate", () => {
  assert.match(candidateErrorText("HCI_REVISION_CONFLICT", "stale"), /latest details are loaded/);
  assert.equal(needsReload("HCI_REVISION_CONFLICT"), true);
  assert.equal(needsReload("CANDIDATE_DECIDED"), true);
  assert.equal(needsReload("CANDIDATE_EMAIL_TAKEN"), false);
  assert.equal(
    candidateErrorText("CANDIDATE_EMAIL_TAKEN", "A past candidate holds this email until 1 June."),
    "A past candidate holds this email until 1 June.",
    "the server's message names the blocker and the date",
  );
  assert.match(candidateErrorText("CANDIDATE_SIGN_IN_CLOSED", undefined), /Extend/);
  assert.match(candidateErrorText("CANDIDATE_NO_OPEN_EXAMS", undefined), /Add an exam/);
  assert.equal(candidateErrorText("OTHER", "Boom"), "Boom");
});
