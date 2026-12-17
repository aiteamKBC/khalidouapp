// Spec 021 section 2, admin side: the exit rule setting, the force-submitted
// chip and filters, the answer sheet's exit block and the exemption.
// node --experimental-strip-types --test src/features/assessments/exit-rule.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { overviewAr } from "./i18n/admin-overview-ar.ts";
import { overviewEn } from "./i18n/admin-overview-en.ts";
import { resultsAr } from "./i18n/admin-results-ar.ts";
import { resultsEn } from "./i18n/admin-results-en.ts";
import {
  COUNT_ONLY,
  EXIT_LIMIT_OPTIONS,
  awayText,
  canExempt,
  countedExits,
  exemptionPath,
  exemptionReasonProblem,
  exitLimitPatch,
  exitLimitText,
  exitLimitValue,
  exitSummary,
  hasExitRule,
  isForced,
  markingParams,
  parseExitLimit,
  parseSubmitReasonFilter,
  submitReasonText,
  unsentLeavesText,
  type ExitLog,
} from "./model/exit-rule.ts";
import { NEEDS_LINKS, needsEntries, needsView } from "./model/overview.ts";
import {
  activeResultFilters,
  parseResultsSearch,
  resetResultFilters,
  resultFilterKey,
  resultsExportFilters,
  resultsParams,
  withResultFilters,
} from "./model/results-list.ts";

const HR = { canSeeCandidates: true };

// ---- test setting ---------------------------------------------------------------------

test("only exam, reasoning and conduct carry the exit rule", () => {
  for (const kind of ["exam", "reasoning", "conduct"] as const)
    assert.equal(hasExitRule(kind), true);
  for (const kind of ["questionnaire", "staff_survey", "checkin", "wellbeing"] as const)
    assert.equal(hasExitRule(kind), false);
  assert.equal(hasExitRule(null), false);
  assert.equal(hasExitRule(undefined), false);
});

test("the setting offers 1 to 10 and count only", () => {
  assert.deepEqual(EXIT_LIMIT_OPTIONS, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(exitLimitValue(3), "3");
  assert.equal(exitLimitValue(null), COUNT_ONLY);
  assert.equal(exitLimitValue(undefined), COUNT_ONLY);
  assert.equal(exitLimitValue(11), COUNT_ONLY);
  assert.equal(parseExitLimit("10"), 10);
  assert.equal(parseExitLimit("1"), 1);
  assert.equal(parseExitLimit(COUNT_ONLY), null);
  assert.equal(parseExitLimit("0"), null);
  assert.equal(parseExitLimit("2.5"), null);
});

test("PATCH sends the limit only when the server reports it, null for other kinds", () => {
  assert.deepEqual(exitLimitPatch(undefined, "exam", 3), {});
  assert.deepEqual(exitLimitPatch(3, "exam", 5), { exam_exit_limit: 5 });
  assert.deepEqual(exitLimitPatch(3, "conduct", null), { exam_exit_limit: null });
  // Switching an exam to a questionnaire: a number would be refused (422).
  assert.deepEqual(exitLimitPatch(3, "questionnaire", 3), { exam_exit_limit: null });
  assert.deepEqual(exitLimitPatch(null, "wellbeing", null), { exam_exit_limit: null });
});

test("limit wording", () => {
  assert.equal(exitLimitText(1), "Submitted after 1 exit");
  assert.equal(exitLimitText(3), "Submitted after 3 exits");
  assert.equal(exitLimitText(null), "Count only, never submit");
});

// ---- chip ------------------------------------------------------------------------------

test("a row is force-submitted by the flag or the reason; older rows are not", () => {
  assert.equal(isForced({ forced: true }), true);
  assert.equal(isForced({ submit_reason: "forced" }), true);
  assert.equal(isForced({ submit_reason: "forced", forced: false }), true);
  assert.equal(isForced({ submit_reason: "person", forced: false }), false);
  assert.equal(isForced({ submit_reason: "time_up" }), false);
  assert.equal(isForced({ submit_reason: null }), false);
  assert.equal(isForced({}), false);
  assert.equal(isForced(null), false);
  assert.equal(isForced(undefined), false);
});

test("submit reason wording (answer sheet)", () => {
  assert.equal(submitReasonText("person"), "Person");
  assert.equal(submitReasonText("time_up"), "Time ran out");
  assert.equal(submitReasonText("forced"), "Forced: left the exam page");
  assert.equal(submitReasonText(null), "");
  assert.equal(submitReasonText(undefined), "");
});

test("chip and filter strings exist in English and Arabic, never empty", () => {
  for (const t of [resultsEn, resultsAr]) {
    assert.ok(t.row.forced.trim());
    assert.ok(t.row.forcedHint.trim());
    assert.ok(t.filters.submitReason.trim());
    assert.ok(t.filters.anySubmission.trim());
    assert.ok(t.filters.forced.trim());
    assert.ok(t.filterWords.forced.trim());
    assert.ok(t.export.reasonNote.trim());
  }
  assert.equal(resultsEn.row.forced, "Force-submitted");
  assert.notEqual(resultsAr.row.forced, resultsEn.row.forced);
  assert.match(resultsAr.row.forced, /[؀-ۿ]/);
});

// ---- Results filter -----------------------------------------------------------------------

test("results URL keeps submit_reason=forced and drops anything else", () => {
  assert.deepEqual(parseResultsSearch({ submit_reason: "forced" }), { submit_reason: "forced" });
  assert.deepEqual(parseResultsSearch({ submit_reason: "person" }), {});
  assert.deepEqual(parseResultsSearch({ submit_reason: "FORCED" }), {});
  assert.equal(parseSubmitReasonFilter("forced"), "forced");
  assert.equal(parseSubmitReasonFilter(undefined), undefined);
  assert.equal(parseSubmitReasonFilter(1), undefined);
});

test("the forced filter goes to the API, counts as a filter and resets", () => {
  const search = parseResultsSearch({ submit_reason: "forced", page: "3" });
  const params = resultsParams(search, HR);
  assert.equal(params.submit_reason, "forced");
  assert.equal(params.page, 3);
  assert.equal(resultsParams({}, HR).submit_reason, undefined);
  assert.ok(!("submit_reason" in resultsParams({}, HR)));
  assert.deepEqual(activeResultFilters(search, HR), ["submit_reason"]);
  assert.notEqual(resultFilterKey(search), resultFilterKey({}));
  assert.deepEqual(resetResultFilters({ ...search, sort: "name" }), { sort: "name" });
  // Changing it goes back to page 1.
  assert.equal(withResultFilters(search, { submit_reason: undefined }).page, undefined);
});

test("the export ignores the forced filter (it has no such column filter)", () => {
  const filters = resultsExportFilters({ submit_reason: "forced", outcome: "pass" }, HR);
  assert.deepEqual(filters, { outcome: "pass" });
});

test("marking queue params add submit_reason only when filtering", () => {
  assert.deepEqual(markingParams(2), { page: 2 });
  assert.deepEqual(markingParams(1, "forced"), { page: 1, submit_reason: "forced" });
});

// ---- overview ------------------------------------------------------------------------------

test("overview: force-submitted to review links to Results filtered forced", () => {
  assert.deepEqual(NEEDS_LINKS.forced_to_review, {
    to: "/assessments/results",
    search: { submit_reason: "forced" },
  });
  const base = { requests: null, codes_ready: null, to_mark: 0, held_results: null };
  // Older servers (absent) and admins who can't act (null) see no row.
  assert.deepEqual(
    needsEntries(base).map((entry) => entry.key),
    ["to_mark"],
  );
  assert.deepEqual(
    needsEntries({ ...base, forced_to_review: null }).map((entry) => entry.key),
    ["to_mark"],
  );
  const view = needsView({ ...base, forced_to_review: 2 });
  assert.equal(view.kind, "rows");
  assert.deepEqual(
    view.rows.map((entry) => [entry.key, entry.count]),
    [["forced_to_review", 2]],
  );
  assert.equal(needsView({ ...base, forced_to_review: 0 }).kind, "clear");
  for (const t of [overviewEn, overviewAr]) {
    assert.ok(t.needs.forced.trim());
    assert.ok(t.needs.forcedAction.trim());
  }
  assert.equal(overviewEn.needs.forced, "Force-submitted exams to review");
});

test("overview: open problem reports (HR only) link to the Logs reports tab, open ones", () => {
  assert.deepEqual(NEEDS_LINKS.open_problem_reports, {
    to: "/assessments/logs",
    search: { tab: "reports", status: "open" },
  });
  const base = { requests: null, codes_ready: null, to_mark: null, held_results: null };
  // Not HR (null) and older servers (absent): no row at all.
  assert.equal(needsView({ ...base, open_problem_reports: null }).kind, "hidden");
  assert.equal(needsView(base).kind, "hidden");
  assert.equal(needsView({ ...base, open_problem_reports: 0 }).kind, "clear");
  const view = needsView({ ...base, to_mark: 1, open_problem_reports: 4 });
  assert.deepEqual(
    view.rows.map((entry) => [entry.key, entry.count]),
    [
      ["open_problem_reports", 4],
      ["to_mark", 1],
    ],
  );
  for (const t of [overviewEn, overviewAr]) {
    assert.ok(t.needs.reports.trim());
    assert.ok(t.needs.reportsAction.trim());
  }
  assert.equal(overviewEn.needs.reports, "Problem reports to look at");
  assert.match(overviewAr.needs.reports, /[\u0600-\u06FF]/);
});

// ---- answer sheet exit block ------------------------------------------------------------------

const log = (patch: Partial<ExitLog> = {}): ExitLog => ({
  limit: 3,
  exempt: false,
  acknowledged_at: "2026-12-16T09:00:00Z",
  submit_reason: "forced",
  exits: [
    {
      left_at: "2026-12-16T09:05:00Z",
      returned_at: "2026-12-16T09:05:12Z",
      seconds_away: 12,
      counted: true,
    },
    {
      left_at: "2026-12-16T09:06:00Z",
      returned_at: "2026-12-16T09:06:01Z",
      seconds_away: 1,
      counted: false,
    },
    {
      left_at: "2026-12-16T09:07:00Z",
      returned_at: "2026-12-16T09:09:05Z",
      seconds_away: 125,
      counted: true,
    },
    {
      left_at: "2026-12-16T09:10:00Z",
      returned_at: "2026-12-16T09:10:04Z",
      seconds_away: 4,
      counted: true,
    },
  ],
  ...patch,
});

test("time away reads in seconds, minutes and hours", () => {
  assert.equal(awayText(0), "0 s");
  assert.equal(awayText(4), "4 s");
  assert.equal(awayText(60), "1 min");
  assert.equal(awayText(125), "2 min 5 s");
  assert.equal(awayText(3600), "1 h");
  assert.equal(awayText(3725), "1 h 2 min");
  assert.equal(awayText(-5), "0 s");
  assert.equal(awayText(Number.NaN), "0 s");
  assert.equal(awayText(null), "0 s");
  assert.equal(awayText(9.9), "9 s");
});

test("exit summary counts counted exits and names the short ones", () => {
  assert.equal(countedExits(log()), 3);
  assert.equal(exitSummary(log()), "3 of 3 counted exits, 1 short exit not counted");
  assert.equal(exitSummary(log({ limit: null })), "3 counted exits, 1 short exit not counted");
  assert.equal(exitSummary(log({ exits: [] })), "0 of 3 counted exits");
  assert.equal(exitSummary(log({ limit: 1, exits: [log().exits[0]] })), "1 of 1 counted exit");
});

test("leaves the page counted but never sent as exits are shown to HR", () => {
  assert.equal(unsentLeavesText({}), null);
  assert.equal(unsentLeavesText({ unsent_leaves: 0 }), null);
  assert.equal(
    unsentLeavesText({ unsent_leaves: 1 }),
    "The page also reported 1 leave that was not sent as an exit.",
  );
  assert.equal(
    unsentLeavesText({ unsent_leaves: 4 }),
    "The page also reported 4 leaves that were not sent as exits.",
  );
});

// ---- exemption --------------------------------------------------------------------------------

test("exemption reason: 3 to 500 characters after trimming", () => {
  assert.match(exemptionReasonProblem("") ?? "", /at least 3/);
  assert.match(exemptionReasonProblem("  ab  ") ?? "", /at least 3/);
  assert.equal(exemptionReasonProblem("abc"), null);
  assert.equal(exemptionReasonProblem("x".repeat(500)), null);
  assert.match(exemptionReasonProblem("x".repeat(501)) ?? "", /500/);
});

test("exemption only before start (request or opened attempt) on an exam kind", () => {
  const row = {
    track: "exam" as const,
    status: "opened",
    attempt_id: "a1",
    instrument: { kind: "exam" as const },
  };
  assert.equal(canExempt(row), true);
  assert.equal(canExempt({ ...row, status: "assigned" }), true);
  assert.equal(canExempt({ ...row, status: "in_progress" }), false);
  assert.equal(canExempt({ ...row, status: "submitted" }), false);
  assert.equal(canExempt({ ...row, attempt_id: null }), false);
  // Before the person opens it: the exam request carries the exemption.
  const ready = { ...row, attempt_id: null, request_id: "r1" };
  assert.equal(canExempt({ ...ready, status: "approved" }), true);
  assert.equal(canExempt({ ...ready, status: "assigned" }), true);
  assert.equal(canExempt({ ...ready, status: "voided" }), true);
  assert.equal(canExempt({ ...ready, status: "waiting_hr" }), false);
  assert.equal(canExempt({ ...ready, status: "awaiting_marking" }), false);
  assert.equal(canExempt({ ...row, track: "open" }), false);
  assert.equal(canExempt({ ...row, instrument: { kind: "questionnaire" } }), false);
  assert.equal(canExempt({ ...row, instrument: { kind: "reasoning" } }), true);
});

test("exemption route: the opened attempt first, else the exam request", () => {
  assert.equal(exemptionPath({ attemptId: "a1", requestId: "r1" }), "/attempts/a1/exit-exemption");
  assert.equal(
    exemptionPath({ attemptId: null, requestId: "r1" }),
    "/exam-requests/r1/exit-exemption",
  );
  assert.equal(exemptionPath({ requestId: "r1" }), "/exam-requests/r1/exit-exemption");
  assert.equal(exemptionPath({}), null);
});

test("spec 022: tracker-window exits are listed and never counted", async () => {
  const { exitCountedText, exitSummary } = await import("./model/exit-rule.ts");
  const at = "2027-01-14T09:00:00Z";
  const row = (counted: boolean, tracker_window = false) => ({
    left_at: at,
    returned_at: at,
    seconds_away: 12,
    counted,
    tracker_window,
  });
  assert.equal(exitCountedText(row(false, true)), "Tracker window (not counted)");
  assert.equal(exitCountedText(row(true)), "Yes");
  assert.equal(exitCountedText(row(false)), "No, too short");
  assert.equal(
    exitSummary({
      limit: 3,
      exempt: false,
      acknowledged_at: null,
      submit_reason: null,
      exits: [row(true), row(false), row(false, true)],
    }),
    "1 of 3 counted exits, 1 short exit not counted, 1 tracker window not counted",
  );
});
