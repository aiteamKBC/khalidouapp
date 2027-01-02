import test from "node:test";
import assert from "node:assert/strict";
import { buildRow, initialBatch } from "./model/batch.ts";
import type { TaskForm } from "./model/types";
import type { BatchSuggestion } from "./model/plan";

const form = {
  settings: {},
  members: [
    { id: "a", name: "Alex" },
    { id: "b", name: "Alex" },
    { id: "c", name: "Casey" },
    { id: "me", name: "Self", is_you: true },
  ],
} as unknown as TaskForm;
function row(lead: string, method = "direct") {
  const draft = {
    lead,
    method,
    execution: "solo",
    title: "Review",
    description: "Check copy",
    points: 80,
    checklist: ["first", "second"],
    participants: [],
  };
  return initialBatch({ drafts: [draft] } as unknown as BatchSuggestion, form, () => "stable")[0]!;
}
test("ambiguous, self and missing people cannot turn into public auctions", () => {
  for (const who of ["Alex", "Self", "Unknown", ""]) {
    assert.equal(buildRow(row(who), form), null);
  }
  const bid = row("Casey", "auction");
  assert.equal(buildRow(bid, form), null);
  const body = buildRow({ ...bid, lead: "house" }, form);
  assert.ok(body && "auction" in body);
  assert.deepEqual(body.auction, {
    audience: "house",
    min_points: 1,
    max_points: 80,
  });
});
test("batch terms keep size, price, consent and creation tokens separate", () => {
  const one = { ...row("Casey"), points: 50 };
  assert.deepEqual(buildRow(one, form), {
    title: "Review",
    description: "Check copy",
    checklist: ["first", "second"],
    estimated_points: 80,
    creation_token: "stable",
    execution_mode: "solo",
    assignment: { employee_id: "c", points: 50 },
  });
  for (const size of [0, 1.1, 101]) assert.equal(buildRow({ ...one, size }, form), null);
  assert.equal(buildRow({ ...one, mode: "either" }, form)?.execution_mode, "either");
  assert.equal(
    buildRow({ ...one, mode: "either" }, { ...form, settings: { "helpers.allowed": false } }),
    null,
  );
  assert.equal(buildRow({ ...one, mode: "team" }, form), null);
  assert.equal(buildRow({ ...one, lead: "me" }, form), null);
  assert.equal(buildRow(one, { ...form, settings: { "assignment.direct": false } }), null);
});
