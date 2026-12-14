// Spec 016: pure helpers of the assessment report page.
import assert from "node:assert/strict";
import test from "node:test";
import {
  attemptLocked,
  defaultSelection,
  downloadFailure,
  fallbackReportFileName,
  filenameFromContentDisposition,
  reportSearch,
  selectionKey,
  shownSelection,
  summaryAction,
  summaryState,
  toggleAttempt,
  type AssessmentReport,
  type ReportAttempt,
  type ReportSummary,
} from "./model/report.ts";

const attempt = (id: string, released = true, selected = released): ReportAttempt => ({
  attempt_id: id,
  instrument_code: `T-${id}`,
  title: `Test ${id}`,
  level: 1,
  submitted_at: "2026-12-10T09:00:00Z",
  state: released ? "released" : "awaiting_marking",
  released,
  selected,
});

// Newest first, as the server sends them: c is still waiting for marking.
const attempts = [attempt("a"), attempt("b"), attempt("c", false)];

const summary = (stale: boolean): ReportSummary => ({
  id: "s1",
  language: "en",
  model: "gpt",
  generated_at: "2026-12-12T10:00:00Z",
  generated_by: "Hana",
  attempt_ids: ["a", "b"],
  stale,
  text: { overview: "o", strengths: [], needs_checking: [], next_step: "n" },
  history: [],
});

// ---- Content-Disposition --------------------------------------------------------

test("filename* (UTF-8, percent-encoded) wins over the plain filename", () => {
  const header =
    "attachment; filename=\"Sara - Assessment report - 2026-12-14.pdf\"; filename*=UTF-8''%D8%B3%D8%A7%D8%B1%D8%A9%20-%20Assessment%20report%20-%202026-12-14.pdf";
  assert.equal(filenameFromContentDisposition(header), "سارة - Assessment report - 2026-12-14.pdf");
});

test("plain quoted and unquoted filenames are read", () => {
  assert.equal(
    filenameFromContentDisposition(
      'attachment; filename="Omar Ali - Assessment report - 2026-12-14.html"',
    ),
    "Omar Ali - Assessment report - 2026-12-14.html",
  );
  assert.equal(filenameFromContentDisposition("attachment; filename=report.pdf"), "report.pdf");
  assert.equal(
    filenameFromContentDisposition('attachment; filename="say \\"hi\\".pdf"'),
    "say hi.pdf",
  );
});

test("path parts and unsafe characters are removed; nothing usable gives null", () => {
  assert.equal(
    filenameFromContentDisposition('attachment; filename="../../etc/pass:wd.pdf"'),
    "passwd.pdf",
  );
  assert.equal(filenameFromContentDisposition("attachment"), null);
  assert.equal(filenameFromContentDisposition(null), null);
  assert.equal(filenameFromContentDisposition('attachment; filename=""'), null);
});

test("a malformed filename* falls back to the plain filename", () => {
  assert.equal(
    filenameFromContentDisposition("attachment; filename*=UTF-8''%E0%A4%A; filename=plain.pdf"),
    "plain.pdf",
  );
});

test("the fallback name follows the server's pattern", () => {
  assert.equal(
    fallbackReportFileName("Omar / Ali", "pdf", new Date(2026, 11, 4)),
    "Omar Ali - Assessment report - 2026-12-04.pdf",
  );
});

// ---- selection --------------------------------------------------------------------

test("the default pick is every released attempt; unreleased ones are never picked", () => {
  assert.deepEqual(defaultSelection(attempts), ["a", "b"]);
  assert.deepEqual(
    shownSelection([attempt("a"), attempt("b", true, false), attempt("c", false, true)]),
    ["a"],
  );
});

test("unticking one attempt sends an explicit pick; ticking it back returns to the default", () => {
  const without = toggleAttempt(attempts, ["a", "b"], "b");
  assert.deepEqual(without, ["a"]);
  assert.equal(toggleAttempt(attempts, ["a"], "b"), null);
});

test("the new pick keeps the list's newest-first order", () => {
  const list = [attempt("a"), attempt("b"), attempt("d")];
  assert.deepEqual(toggleAttempt(list, ["d"], "a"), ["a", "d"]);
});

test("the last ticked attempt and unreleased attempts cannot change", () => {
  assert.deepEqual(toggleAttempt(attempts, ["a"], "a"), ["a"]);
  assert.equal(toggleAttempt(attempts, ["a", "b"], "c"), null);
  assert.equal(attemptLocked(attempts[0], ["a"]), true);
  assert.equal(attemptLocked(attempts[0], ["a", "b"]), false);
  assert.equal(attemptLocked(attempts[2], ["a", "b"]), true);
});

test("the same set of attempts gives the same cache key", () => {
  assert.equal(selectionKey(["b", "a"]), selectionKey(["a", "b"]));
  assert.equal(selectionKey(null), "default");
});

test("query parameters repeat attempt_ids and add confirm_stale only when true", () => {
  assert.equal(reportSearch({ attemptIds: null, language: "ar" }), "language=ar");
  assert.equal(
    reportSearch(
      { attemptIds: ["a", "b"], language: "en" },
      { format: "pdf", confirm_stale: false },
    ),
    "attempt_ids=a&attempt_ids=b&language=en&format=pdf",
  );
  assert.equal(
    reportSearch({ attemptIds: ["a"], language: "en" }, { format: "html", confirm_stale: true }),
    "attempt_ids=a&language=en&format=html&confirm_stale=true",
  );
});

// ---- summary state ----------------------------------------------------------------

const report = (
  summaryValue: ReportSummary | null,
  configured = true,
  list: ReportAttempt[] = attempts,
) =>
  ({ summary: summaryValue, ai: { configured }, attempts: list }) as Pick<
    AssessmentReport,
    "summary" | "ai" | "attempts"
  >;

test("summary state: none, fresh or stale as the server says", () => {
  assert.equal(summaryState(report(null)), "none");
  assert.equal(summaryState(report(summary(false))), "fresh");
  assert.equal(summaryState(report(summary(true))), "stale");
});

test("summary action: generate, regenerate, AI not set up, nothing released", () => {
  assert.equal(summaryAction(report(null)), "generate");
  assert.equal(summaryAction(report(summary(true))), "regenerate");
  assert.equal(summaryAction(report(summary(false), false)), "unavailable");
  assert.equal(summaryAction(report(null, true, [attempt("c", false)])), "nothing_released");
});

// ---- download failures ------------------------------------------------------------

test("download failures: stale asks to confirm, missing PDF engine explains, others error", () => {
  assert.equal(downloadFailure(409, "REPORT_SUMMARY_STALE"), "confirm_stale");
  assert.equal(downloadFailure(503, "REPORT_PDF_UNAVAILABLE"), "pdf_unavailable");
  assert.equal(downloadFailure(409, "OTHER"), "error");
  assert.equal(downloadFailure(500, undefined), "error");
});
