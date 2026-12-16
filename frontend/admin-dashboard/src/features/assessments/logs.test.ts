// Spec 021 part 3: the Logs list model (URL search, API params, CSV request).
import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVITY_TYPES,
  ERROR_TYPES,
  activeLogFilters,
  clientErrorsOf,
  contextLines,
  csvRequest,
  defaultRangeOf,
  detailLines,
  listPath,
  logsParams,
  parseLogsSearch,
  repeatCount,
  resetLogFilters,
  timelineOrder,
  withLogFilters,
  withTab,
} from "./model/logs.ts";

const PERSON = "11111111-2222-4333-8444-555555555555";
const TEST = "AAAAAAAA-2222-4333-8444-555555555555";

test("search keeps only well-formed values and leaves defaults out", () => {
  assert.deepEqual(parseLogsSearch({}), {});
  assert.deepEqual(parseLogsSearch({ tab: "activity", page: "1" }), {});
  assert.deepEqual(
    parseLogsSearch({
      tab: "errors",
      q: "  time   out ",
      person: PERSON,
      test: TEST,
      type: "code_wrong",
      from: "2026-12-01",
      to: "2026-12-16",
      flat: "1",
      page: "3",
    }),
    {
      tab: "errors",
      q: "time out",
      person: PERSON,
      test: TEST.toLowerCase(),
      type: "code_wrong",
      from: "2026-12-01",
      to: "2026-12-16",
      flat: true,
      page: 3,
    },
  );
  // A type of another tab, a bad id, a bad range and status off the reports tab drop.
  assert.deepEqual(
    parseLogsSearch({
      tab: "activity",
      type: "code_wrong",
      person: "nope",
      from: "2026-12-16",
      to: "2026-12-01",
      status: "open",
      flat: "1",
    }),
    {},
  );
  assert.deepEqual(parseLogsSearch({ tab: "reports", status: "looking" }), {
    tab: "reports",
    status: "looking",
  });
  assert.deepEqual(parseLogsSearch({ tab: "reports", status: "done" }), { tab: "reports" });
  assert.deepEqual(parseLogsSearch({ tab: "bogus", timeline: PERSON }), { timeline: PERSON });
  // Range longer than 366 days drops.
  assert.deepEqual(parseLogsSearch({ from: "2025-01-01", to: "2026-12-31" }), {});
});

test("API params per tab", () => {
  assert.deepEqual(logsParams({}), { kind: "activity", page: 1, page_size: 25 });
  assert.deepEqual(logsParams({ tab: "errors", type: "lockout", page: 2 }), {
    kind: "error",
    grouped: "true",
    event_type: "lockout",
    page: 2,
    page_size: 25,
  });
  assert.equal(logsParams({ tab: "errors", flat: true }).grouped, "false");
  assert.deepEqual(
    logsParams({
      tab: "reports",
      status: "open",
      person: PERSON,
      test: TEST,
      attempt: PERSON,
      from: "2026-12-01",
      to: "2026-12-02",
      q: "picture",
      type: "lockout",
    }),
    {
      employee_id: PERSON,
      instrument_id: TEST,
      attempt_id: PERSON,
      status: "open",
      date_from: "2026-12-01",
      date_to: "2026-12-02",
      search: "picture",
      page: 1,
      page_size: 25,
    },
  );
  assert.equal(listPath({}), "/assessments/logs/events");
  assert.equal(listPath({ tab: "reports" }), "/assessments/logs/reports");
});

test("CSV covers the current filter without paging", () => {
  assert.deepEqual(csvRequest({ tab: "errors", page: 4, q: "x" }), {
    path: "/assessments/logs/events.csv",
    params: { kind: "error", grouped: "true", search: "x" },
  });
  assert.deepEqual(csvRequest({ tab: "reports", status: "resolved" }), {
    path: "/assessments/logs/reports.csv",
    params: { status: "resolved" },
  });
});

test("filters and tabs", () => {
  const search = {
    tab: "errors" as const,
    type: "lockout",
    person: PERSON,
    flat: true as const,
    page: 3,
  };
  assert.deepEqual(activeLogFilters(search), ["person", "type"]);
  assert.deepEqual(withLogFilters(search, { q: "x" }), {
    tab: "errors",
    type: "lockout",
    person: PERSON,
    flat: true,
    q: "x",
  });
  assert.equal(withLogFilters(search, { q: "x" }).page, undefined);
  assert.deepEqual(resetLogFilters(search), { tab: "errors", flat: true });
  assert.deepEqual(withTab(search, "reports"), { tab: "reports", person: PERSON });
  assert.deepEqual(withTab({ tab: "reports", status: "open" }, "activity"), {});
});

test("type lists match the server and never overlap", () => {
  assert.equal(ACTIVITY_TYPES.length, 23);
  assert.equal(ERROR_TYPES.length, 10);
  assert.equal(new Set([...ACTIVITY_TYPES, ...ERROR_TYPES]).size, 33);
});

test("cells", () => {
  assert.deepEqual(detailLines({ status: 500, route: "/exam-station/exams", empty: "", x: null }), [
    { key: "route", value: "/exam-station/exams" },
    { key: "status", value: "500" },
  ]);
  assert.deepEqual(detailLines({ nested: { a: 1 } }), [{ key: "nested", value: '{"a":1}' }]);
  assert.equal(repeatCount({ count: 1 }), null);
  assert.equal(repeatCount({ count: 4 }), 4);
  assert.equal(repeatCount({}), null);
  const context = { question_number: 4, online: false, client_errors: [{ kind: "fetch" }] };
  assert.deepEqual(contextLines(context), [
    { key: "online", value: "false" },
    { key: "question_number", value: "4" },
  ]);
  assert.deepEqual(clientErrorsOf(context), [{ kind: "fetch" }]);
  assert.deepEqual(clientErrorsOf({}), []);
  const order = timelineOrder([
    { id: "b", at: "2026-12-16T10:00:00Z" },
    { id: "a", at: "2026-12-16T09:00:00Z" },
    { id: "c", at: "2026-12-16T10:00:00Z" },
  ]);
  assert.deepEqual(
    order.map((item) => item.id),
    ["a", "b", "c"],
  );
});

test("the server's default 30 days show in the date filter only when it chose them", () => {
  const meta = (range: unknown) => ({ page: 1, page_size: 25, total: 0, total_pages: 0, range });
  assert.deepEqual(
    defaultRangeOf(meta({ date_from: "2026-11-17", date_to: "2026-12-16", default_range: true })),
    { from: "2026-11-17", to: "2026-12-16" },
  );
  assert.equal(
    defaultRangeOf(meta({ date_from: "2026-12-01", date_to: "2026-12-02", default_range: false })),
    null,
  );
  assert.equal(defaultRangeOf(meta(undefined)), null);
  assert.equal(defaultRangeOf(undefined), null);
});
