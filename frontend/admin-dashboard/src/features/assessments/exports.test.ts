// Spec 018 bulk export helpers. Run by `npm run test:assessments-admin`
// (node:test, like the other assessment model tests).
import assert from "node:assert/strict";
import test from "node:test";
import type { AssessmentAccess } from "./model/contracts.ts";
import {
  EMPTY_FILTERS,
  FORMAT_OPTIONS,
  POLL_MS,
  SUMMARY_LIMIT,
  ZIP_WARNING,
  backgroundText,
  buildScope,
  canDownload,
  canExport,
  exportErrorText,
  exportFilters,
  fallbackExportFileName,
  filtersLabel,
  isExpired,
  listPollInterval,
  missingCount,
  missingIds,
  missingText,
  pageTickState,
  pollInterval,
  previewText,
  progressIndeterminate,
  progressPercent,
  scopeKey,
  scopeProblems,
  staleCount,
  staleText,
  statusText,
  statusTone,
  summariesConfirmText,
  tickedLabel,
  toggleTicked,
  type ExportJob,
  type ExportPreview,
} from "./model/exports.ts";

const access = (over: Partial<AssessmentAccess>): AssessmentAccess => ({
  enabled: true,
  is_hr: false,
  is_leader: false,
  leader_team_ids: [],
  capabilities: [],
  ...over,
});

const job = (over: Partial<ExportJob> = {}): ExportJob => ({
  id: "job-1",
  kind: "export",
  format: "xlsx",
  status: "ready",
  progress_done: 0,
  progress_total: 0,
  people_count: 3,
  attempt_count: 7,
  row_count: 7,
  file_name: null,
  error: null,
  created_at: "2026-12-16T09:00:00Z",
  finished_at: null,
  expires_at: "2026-12-17T09:00:00Z",
  download_ready: true,
  ...over,
});

const preview = (over: Partial<ExportPreview> = {}): ExportPreview => ({
  people_count: 12,
  attempt_count: 30,
  missing_summaries: 0,
  stale_summaries: 0,
  sync: true,
  ...over,
});

const NOW = new Date("2026-12-16T12:00:00Z").getTime();

// ---- who sees Export ------------------------------------------------------------

test("only HR and general admin see Export; leaders and disabled access never do", () => {
  assert.equal(canExport(access({ is_hr: true })), true);
  assert.equal(canExport(access({ is_hr: true, is_leader: true })), true);
  assert.equal(
    canExport(
      access({
        is_leader: true,
        leader_team_ids: ["t1"],
        capabilities: ["assessments.results.team"],
      }),
    ),
    false,
  );
  assert.equal(canExport(access({ is_hr: true, enabled: false })), false);
  assert.equal(canExport(undefined), false);
});

// ---- scope -----------------------------------------------------------------------

test("filters map to the contract and 'all' or empty means no filter", () => {
  assert.deepEqual(exportFilters({}, "results"), EMPTY_FILTERS);
  assert.deepEqual(
    exportFilters(
      {
        teamId: "team-1",
        employeeId: "all",
        instrumentId: "test-1",
        dateFrom: "2026-11-01",
        dateTo: "2026-11-30",
        personType: "employee",
        outcome: "not_yet",
      },
      "results",
    ),
    {
      team_id: "team-1",
      instrument_id: "test-1",
      date_from: "2026-11-01",
      date_to: "2026-11-30",
      person_type: "employee",
      outcome: "not_yet",
    },
  );
  // Junk values are dropped, never sent.
  const junk = exportFilters(
    { dateFrom: "1/11/2026", personType: "robot", outcome: "fail", instrumentId: "" },
    "results",
  );
  assert.deepEqual(junk, EMPTY_FILTERS);
});

test("candidates always export candidates", () => {
  assert.equal(exportFilters({ personType: "employee" }, "candidates").person_type, "candidate");
  assert.equal(exportFilters({}, "candidates").person_type, "candidate");
});

test("ticked rows send unique people and keep the attempt filters", () => {
  const scope = buildScope({
    source: "results",
    choice: "ticked",
    ticked: ["a", "b", "a"],
    filters: { instrumentId: "test-1", outcome: "pass", employeeId: "c" },
  });
  assert.deepEqual(scope.people, ["a", "b"]);
  assert.equal(scope.filters.instrument_id, "test-1");
  assert.equal(scope.filters.outcome, "pass");
});

test("everything matching sends people null, or the one picked employee", () => {
  assert.equal(
    buildScope({ source: "results", choice: "filters", ticked: ["a"], filters: {} }).people,
    null,
  );
  assert.deepEqual(
    buildScope({ source: "results", choice: "filters", ticked: [], filters: { employeeId: "e1" } })
      .people,
    ["e1"],
  );
  assert.equal(
    buildScope({ source: "candidates", choice: "filters", ticked: [], filters: {} }).people,
    null,
  );
});

test("scope problems: nobody ticked, too many, and reversed dates", () => {
  const ok = buildScope({ source: "results", choice: "filters", ticked: [], filters: {} });
  assert.deepEqual(scopeProblems(ok), []);
  assert.deepEqual(scopeProblems({ ...ok, people: [] }), ["Tick at least one person."]);
  const crowd = Array.from({ length: 2001 }, (_, index) => `p${index}`);
  assert.deepEqual(scopeProblems({ ...ok, people: crowd }), ["Tick at most 2,000 people."]);
  assert.deepEqual(
    scopeProblems({
      ...ok,
      filters: { ...ok.filters, date_from: "2026-12-10", date_to: "2026-12-01" },
    }),
    ["The start date is after the end date."],
  );
});

test("ticking rows and the page's select-all", () => {
  assert.deepEqual(toggleTicked(["a"], ["b", "c"], true), ["a", "b", "c"]);
  assert.deepEqual(toggleTicked(["a", "b", "c"], ["b", "c"], false), ["a"]);
  assert.equal(pageTickState([], ["a", "b"]), false);
  assert.equal(pageTickState(["a"], ["a", "b"]), "indeterminate");
  // Two rows of the same person count once.
  assert.equal(pageTickState(["a", "b"], ["a", "b", "a"]), true);
  assert.equal(pageTickState(["a"], []), false);
});

test("the preview cache key ignores tick order", () => {
  const one = buildScope({ source: "results", choice: "ticked", ticked: ["b", "a"], filters: {} });
  const two = buildScope({ source: "results", choice: "ticked", ticked: ["a", "b"], filters: {} });
  assert.equal(scopeKey(one), scopeKey(two));
});

test("scope labels", () => {
  assert.equal(tickedLabel(1), "Ticked rows (1 person)");
  assert.equal(tickedLabel(4), "Ticked rows (4 people)");
  assert.equal(filtersLabel("results"), "Everything matching the filters");
  assert.equal(filtersLabel("candidates"), "All candidates");
});

// ---- wording -----------------------------------------------------------------------

test("'N people, M attempts'", () => {
  assert.equal(previewText(preview()), "12 people, 30 attempts");
  assert.equal(previewText(preview({ people_count: 1, attempt_count: 1 })), "1 person, 1 attempt");
});

test("more than 25 people explains the background build; 25 or fewer says nothing", () => {
  assert.equal(backgroundText(25), null);
  assert.equal(backgroundText(30, true), null);
  const text = backgroundText(26);
  assert.ok(text?.startsWith("More than 25 people, so the file is built in the background."));
  assert.ok(text?.includes("a notification arrives"));
  assert.ok(text?.includes("expires after 24 hours"));
  assert.equal(backgroundText(10, false), text);
});

test("the ZIP says plainly that each report has the correct answers; others say no answers", () => {
  const zip = FORMAT_OPTIONS.find((option) => option.value === "zip");
  assert.equal(zip?.label, "Full reports (ZIP)");
  assert.equal(zip?.warning, ZIP_WARNING);
  assert.match(ZIP_WARNING, /^Each report contains the correct answers/);
  for (const option of FORMAT_OPTIONS.filter((entry) => entry.value !== "zip")) {
    assert.equal(option.warning, undefined);
    assert.match(option.hint, /No answers\.$/);
  }
  assert.deepEqual(
    FORMAT_OPTIONS.map((option) => option.label),
    ["Excel (.xlsx)", "CSV", "Comparison PDF", "Full reports (ZIP)"],
  );
});

test("missing and stale summary lines, counts or id lists", () => {
  assert.equal(missingText(0), null);
  assert.equal(missingText(1), "1 person has no AI summary yet.");
  assert.equal(missingText(7), "7 people have no AI summary yet.");
  assert.equal(staleText(0), null);
  assert.equal(staleText(2), "2 summaries are stale and will be marked Stale.");
  assert.equal(missingCount(preview({ missing_summaries: ["a", "b"] })), 2);
  assert.equal(staleCount(preview({ stale_summaries: 3 })), 3);
  assert.deepEqual(missingIds(preview({ missing_summaries: ["a", "b"] })), ["a", "b"]);
  assert.equal(missingIds(preview({ missing_summaries: 4 })), null);
  assert.deepEqual(
    missingIds(preview({ missing_summaries: 2, missing_summary_people: ["x", "y"] })),
    ["x", "y"],
  );
  const many = Array.from({ length: 80 }, (_, index) => `p${index}`);
  assert.equal(missingIds(preview({ missing_summaries: many }))?.length, SUMMARY_LIMIT);
});

test("the summaries confirm says only the first 50 are generated when more are missing", () => {
  assert.ok(!summariesConfirmText(12).includes("only the first"));
  assert.ok(summariesConfirmText(12).includes("12 people"));
  const text = summariesConfirmText(80);
  assert.ok(text.includes("50 people"));
  assert.ok(text.includes("80 people are missing one, so only the first 50 are generated now."));
});

test("file name fallback follows the server's names", () => {
  const day = new Date(2026, 11, 16);
  assert.equal(fallbackExportFileName("xlsx", day), "Assessment results - 2026-12-16.xlsx");
  assert.equal(fallbackExportFileName("csv", day), "Assessment results - 2026-12-16.csv");
  assert.equal(fallbackExportFileName("pdf", day), "Assessment comparison - 2026-12-16.pdf");
  assert.equal(fallbackExportFileName("zip", day), "Assessment reports - 2026-12-16.zip");
});

test("error codes become plain lines", () => {
  assert.match(exportErrorText("EXPORT_TOO_LARGE", "x"), /more than 2,000 people/);
  assert.match(exportErrorText("EXPORT_EXPIRED", "x"), /expired/);
  assert.equal(exportErrorText(undefined, "fallback"), "fallback");
  assert.match(exportErrorText("EXPORT_EMPTY", "x"), /nothing to export/);
  assert.match(exportErrorText("REPORT_AI_NOT_CONFIGURED", "x"), /^AI summaries are not set up/);
  assert.match(exportErrorText("CANDIDATES_DISABLED", "x"), /Candidates are switched off/);
  for (const code of ["EXPORT_SCOPE_INVALID", "EXPORT_NOT_READY", "EXPORT_NOT_FOUND"])
    assert.notEqual(exportErrorText(code, "x"), "x");
});

// ---- jobs and polling -------------------------------------------------------------

test("a job polls every 2 s while queued or running and stops otherwise", () => {
  assert.equal(pollInterval(job({ status: "queued" })), POLL_MS);
  assert.equal(pollInterval(job({ status: "running" })), 2000);
  for (const status of ["ready", "failed", "expired"] as const)
    assert.equal(pollInterval(job({ status })), false);
  assert.equal(pollInterval(undefined), false);
});

test("the recent list polls only while one of its jobs works", () => {
  assert.equal(listPollInterval([job(), job({ status: "running" })]), 2000);
  assert.equal(listPollInterval([job(), job({ status: "failed" })]), false);
  assert.equal(listPollInterval([]), false);
  assert.equal(listPollInterval(undefined), false);
});

test("status text, progress and tone", () => {
  const running = job({ status: "running", progress_done: 12, progress_total: 80 });
  assert.equal(statusText(running, NOW), "Building 12 of 80…");
  assert.equal(progressPercent(running), 15);
  assert.equal(statusTone(running, NOW), "in_progress");
  assert.equal(
    statusText(
      job({ kind: "summaries", status: "running", progress_done: 3, progress_total: 50 }),
      NOW,
    ),
    "Writing summaries: 3 of 50…",
  );
  assert.equal(
    statusText(job({ status: "running", progress_total: 0 }), NOW),
    "Building the file…",
  );
  // Exports report 0 then the total: no fake "0 of 80".
  const jumping = job({ status: "running", progress_done: 0, progress_total: 80 });
  assert.equal(statusText(jumping, NOW), "Building the file…");
  assert.equal(progressIndeterminate(jumping), true);
  assert.equal(progressIndeterminate(running), false);
  assert.equal(progressIndeterminate(job()), false);
  assert.equal(
    statusText(job({ kind: "summaries", status: "ready", row_count: 9 }), NOW),
    "Summaries written: 9",
  );
  assert.equal(progressPercent(job({ progress_total: 0 })), 0);
  assert.equal(statusText(job({ status: "queued" }), NOW), "Waiting to start…");
  assert.equal(statusText(job(), NOW), "Ready");
  assert.equal(
    statusText(job({ status: "failed", error: "PDF engine missing" }), NOW),
    "Failed: PDF engine missing",
  );
  assert.equal(statusText(job({ status: "expired" }), NOW), "Expired");
  assert.equal(statusTone(job({ status: "failed" }), NOW), "rejected");
});

test("download only when ready, file kept and not past its 24 hours", () => {
  assert.equal(canDownload(job(), NOW), true);
  assert.equal(canDownload(job({ download_ready: false }), NOW), false);
  assert.equal(canDownload(job({ status: "running" }), NOW), false);
  assert.equal(canDownload(job({ kind: "summaries" }), NOW), false);
  const old = job({ expires_at: "2026-12-16T11:00:00Z" });
  assert.equal(canDownload(old, NOW), false);
  assert.equal(isExpired(old, NOW), true);
  assert.equal(statusText(old, NOW), "Expired");
  assert.equal(isExpired(job(), NOW), false);
});
