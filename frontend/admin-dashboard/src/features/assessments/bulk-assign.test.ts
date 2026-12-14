// Bulk assignment helpers (spec 015 section 6). Run by `npm run test:assessments-admin`.
import assert from "node:assert/strict";
import test from "node:test";
import {
  BULK_LIMITS,
  bulkBody,
  bulkProblems,
  changedReach,
  dayToIso,
  peopleCount,
  reachText,
  testsCount,
} from "./model/assignments.ts";

const TODAY = "2026-12-14";

test("the body names people or one team, without repeats, and the due day's end", () => {
  assert.deepEqual(bulkBody({ employeeIds: ["a", "b", "a"] }, ["t1", "t2", "t1"], ""), {
    instrument_ids: ["t1", "t2"],
    employee_ids: ["a", "b"],
  });
  const team = bulkBody({ teamId: "team-1" }, ["t1"], "2026-12-20");
  assert.equal(team.team_id, "team-1");
  assert.equal("employee_ids" in team, false);
  assert.equal(team.due_at, dayToIso("2026-12-20", true));
});

test("problems: tests, people, team and the due date", () => {
  assert.deepEqual(bulkProblems({ employeeIds: ["a"] }, ["t1"], "", TODAY), []);
  assert.deepEqual(bulkProblems({ employeeIds: ["a"] }, [], "", TODAY), [
    "Choose at least one test.",
  ]);
  const many = Array.from({ length: BULK_LIMITS.tests + 1 }, (_, index) => `t${index}`);
  assert.deepEqual(bulkProblems({ teamId: "x" }, many, "", TODAY), ["Choose at most 20 tests."]);
  const crowd = Array.from({ length: BULK_LIMITS.people + 1 }, (_, index) => `p${index}`);
  assert.deepEqual(bulkProblems({ employeeIds: crowd }, ["t1"], "", TODAY), [
    "Choose at most 500 people at a time.",
  ]);
  assert.deepEqual(bulkProblems({ employeeIds: [] }, ["t1"], "", TODAY), [
    "Choose at least one person.",
  ]);
  assert.deepEqual(bulkProblems({ teamId: "" }, ["t1"], "", TODAY), ["Choose a team."]);
  assert.deepEqual(bulkProblems({ teamId: "x" }, ["t1"], "2026-12-13", TODAY), [
    "Choose a due date from today on.",
  ]);
  assert.deepEqual(bulkProblems({ teamId: "x" }, ["t1"], TODAY, TODAY), []);
  assert.deepEqual(bulkProblems({ teamId: "x" }, ["t1"], "2026-1", TODAY), [
    "Enter the due date as a full date.",
  ]);
});

test("reach wording and the changed reach from a 409", () => {
  assert.equal(reachText(0), "This reaches nobody");
  assert.equal(reachText(1), "This reaches 1 person");
  assert.equal(reachText(12), "This reaches 12 people");
  assert.equal(peopleCount(2), "2 people");
  assert.equal(testsCount(1), "1 test");
  assert.equal(testsCount(3), "3 tests");
  assert.equal(changedReach({ reach: 4 }), 4);
  assert.equal(changedReach({ reach: 0 }), 0);
  assert.equal(changedReach({ reach: "4" }), null);
  assert.equal(changedReach({ reach: -1 }), null);
  assert.equal(changedReach(undefined), null);
});
