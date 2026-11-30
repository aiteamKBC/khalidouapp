import test from "node:test";
import assert from "node:assert/strict";
import { employeePlaceholderInScope } from "../features/employee-workspace/model/query-policy.ts";

test("a pending employee request never displays another identity or company's previous data", () => {
  const privateData = { workedSeconds: 12345 };
  assert.equal(
    employeePlaceholderInScope(
      privateData,
      ["employee-portal", "company:A", "summary"],
      "company:B",
    ),
    undefined,
  );
  assert.equal(
    employeePlaceholderInScope(
      privateData,
      ["employee-portal", "other-company:A", "summary"],
      "company:A",
    ),
    undefined,
  );
  assert.equal(
    employeePlaceholderInScope(
      privateData,
      ["employee-portal", "current-session", "summary"],
      "current-session",
    ),
    undefined,
  );
  assert.equal(
    employeePlaceholderInScope(privateData, ["another-feature", "company:A"], "company:A"),
    undefined,
  );
});
test("a refresh for the same employee retains that employee's existing data", () => {
  const privateData = { workedSeconds: 12345 };
  assert.equal(
    employeePlaceholderInScope(
      privateData,
      ["employee-portal", "company:A", "summary"],
      "company:A",
    ),
    privateData,
  );
});
