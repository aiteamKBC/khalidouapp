// Bulk assignment helpers (spec 015 section 6). Run by `npm run test:assessments-admin`.
import assert from "node:assert/strict";
import test from "node:test";
import { assignAr } from "./i18n/questionnaires-assign-ar.ts";
import { assignEn } from "./i18n/questionnaires-assign-en.ts";
import { BULK_LIMITS, bulkBody, bulkIssues, changedReach, dayToIso } from "./model/assignments.ts";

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
  assert.deepEqual(bulkBody({ teamIds: ["x", "y", "x"] }, ["t1"], ""), {
    instrument_ids: ["t1"],
    team_ids: ["x", "y"],
  });
  assert.deepEqual(bulkBody({ everyone: true }, ["t1"], ""), {
    instrument_ids: ["t1"],
    everyone: true,
  });
});

test("problems: tests, people, team and the due date", () => {
  assert.deepEqual(bulkIssues({ employeeIds: ["a"] }, ["t1"], "", TODAY), []);
  assert.deepEqual(bulkIssues({ employeeIds: ["a"] }, [], "", TODAY), ["tests_none"]);
  const many = Array.from({ length: BULK_LIMITS.tests + 1 }, (_, index) => `t${index}`);
  assert.deepEqual(bulkIssues({ teamId: "x" }, many, "", TODAY), ["tests_many"]);
  const crowd = Array.from({ length: BULK_LIMITS.people + 1 }, (_, index) => `p${index}`);
  assert.deepEqual(bulkIssues({ employeeIds: crowd }, ["t1"], "", TODAY), ["people_many"]);
  assert.deepEqual(bulkIssues({ employeeIds: [] }, ["t1"], "", TODAY), ["people_none"]);
  assert.deepEqual(bulkIssues({ teamId: "" }, ["t1"], "", TODAY), ["team_none"]);
  assert.deepEqual(bulkIssues({ teamIds: [] }, ["t1"], "", TODAY), ["team_none"]);
  assert.deepEqual(bulkIssues({ everyone: true }, ["t1"], "", TODAY), []);
  assert.deepEqual(bulkIssues({ teamId: "x" }, ["t1"], "2026-12-13", TODAY), ["due_past"]);
  assert.deepEqual(bulkIssues({ teamId: "x" }, ["t1"], TODAY, TODAY), []);
  assert.deepEqual(bulkIssues({ teamId: "x" }, ["t1"], "2026-1", TODAY), ["due_format"]);
});

test("reach wording, singular and plural", () => {
  assert.equal(assignEn.reach.nobody, "This reaches nobody");
  assert.equal(assignEn.reach.reaches(assignEn.people(1)), "This reaches 1 person");
  assert.equal(assignEn.reach.reaches(assignEn.people(12)), "This reaches 12 people");
  assert.equal(assignEn.people(2), "2 people");
  assert.equal(assignEn.tests(1), "1 test");
  assert.equal(assignEn.tests(3), "3 tests");
  assert.match(assignAr.reach.reaches(assignAr.people(12)), /^يصل هذا إلى .*12/);
});

test("the changed reach from a 409", () => {
  assert.equal(changedReach({ reach: 4 }), 4);
  assert.equal(changedReach({ reach: 0 }), 0);
  assert.equal(changedReach({ reach: "4" }), null);
  assert.equal(changedReach({ reach: -1 }), null);
  assert.equal(changedReach(undefined), null);
});
