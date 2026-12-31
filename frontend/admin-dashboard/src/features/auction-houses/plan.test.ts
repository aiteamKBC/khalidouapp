import assert from "node:assert/strict";
import test from "node:test";
import {
  complete,
  leadPercent,
  previewTeam,
  suggested,
  validWeight,
  valueOfShare,
  type Preview,
} from "./model/plan.ts";

test("single-task weights are 1 to 100 and leave all fractional cents accounted for", () => {
  for (let weight = 1; weight <= 100; weight++) {
    assert.ok(validWeight(weight));
    const sum = [51, 27, 22].reduce((total, n) => total + valueOfShare(weight, n), 0);
    assert.equal(Math.round(sum * 100), weight * 100);
  }
  for (const invalid of [0, 101, -1, NaN, Infinity, 2.5, null]) assert.ok(!validWeight(invalid));
  assert.equal(suggested({ effort: 7, urgency: 9 }, 2), suggested({ effort: 7 }, 2));
});

test("roles require distinct participants, space for the lead, and a unique name match", () => {
  const member = { employee_id: "b", job: "UX", percent: 30 };
  const team = { lead_job: "Testing", members: [member] };
  assert.equal(leadPercent(team.members), 70);
  assert.ok(complete(team, "a", 70, 1));
  assert.ok(!complete(team, "b", 20, 2));
  assert.ok(!complete(team, "a", 71, 2));
  assert.ok(!complete({ ...team, members: [member, member] }, "a", 10, 2));
  const draft = {
    lead: "Sam",
    lead_job: "Testing",
    participants: [{ name: "Ada", job: "UX", percent: 30 }],
  } as Preview;
  const names = [
    { name: "Sam", id: "a" },
    { name: "sam", id: "b" },
    { name: "Ada", id: "c" },
  ];
  const result = previewTeam(draft, names);
  assert.equal(result.lead, null);
  assert.equal(result.crew.members[0]?.employee_id, "c");
});
