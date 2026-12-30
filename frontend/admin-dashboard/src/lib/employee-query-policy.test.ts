import test from "node:test";
import assert from "node:assert/strict";
import {
  employeePlaceholderInScope,
  employeeWorkspaceNeeds,
  entryTab,
} from "../features/employee-workspace/model/query-policy.ts";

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

test("links to the old tasks open the overview; the other sections still open", () => {
  for (const view of ["tasks", "auctions", "request-task", "task-history", "unknown", "", null])
    assert.equal(entryTab(view), "overview", String(view));
  for (const view of ["fingerprints", "screenshots", "assessments", "profile"])
    assert.equal(entryTab(view), view);
});

test("each portal view reads only what it shows, and never old tasks or projects", () => {
  const at = (more: Partial<Parameters<typeof employeeWorkspaceNeeds>[0]>) =>
    employeeWorkspaceNeeds({
      tab: "overview",
      drawer: "none",
      trackerMode: false,
      trackerView: "tracker",
      ...more,
    });
  assert.deepEqual(at({}), { timeRequests: true, leaveRequests: true });
  assert.deepEqual(at({ tab: "attendance" }), { timeRequests: false, leaveRequests: false });
  assert.deepEqual(at({ trackerMode: true }), { timeRequests: false, leaveRequests: false });
  assert.deepEqual(at({ tab: "attendance", drawer: "holiday" }), {
    timeRequests: false,
    leaveRequests: true,
  });
});
