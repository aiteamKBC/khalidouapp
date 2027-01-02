import assert from "node:assert/strict";
import test from "node:test";
import type { CatalogueExam, CatalogueSubject, ExamRequest, OpenOverview } from "./model/contracts";
import {
  initialLanguage,
  langAttr,
  looksArabic,
  needsLanguageChoice,
  planLanguages,
  scaleAnchors,
  textDirection,
} from "./model/employeeLanguage.ts";
import {
  EXAM_TAKE_HREF,
  batchSummary,
  canCancel,
  canRequest,
  readyExamLine,
  examStateText,
  levelLadder,
  openNow,
  pageCount,
  pauseReason,
  pausesCapture,
  periodText,
  surveyBody,
  requestErrorMessage,
  resultVerdict,
  scoreText,
} from "./model/employeeAssessments.ts";

test("Arabic text is detected and laid out right to left", () => {
  assert.equal(looksArabic("ما هو ناتج ٢ + ٣؟"), true);
  assert.equal(looksArabic("What is 2 + 3?"), false);
  assert.equal(looksArabic("Python دالة"), false);
  assert.equal(textDirection("ما هو الناتج؟", null), "rtl");
  assert.equal(textDirection("print(x)", "ar"), "ltr");
  assert.equal(textDirection("", "ar"), "rtl");
  assert.equal(textDirection("Hello", "en"), "ltr");
  assert.equal(langAttr("rtl"), "ar");
});

test("language is chosen once per attempt", () => {
  assert.equal(initialLanguage(["en"], null), "en");
  assert.equal(initialLanguage(["en", "ar"], null), null);
  assert.equal(initialLanguage(["en", "ar"], "ar"), "ar");
  assert.equal(initialLanguage(["en"], "ar"), "en");
  assert.equal(initialLanguage([], null), "en");
  assert.equal(needsLanguageChoice(["en", "ar"]), true);
  assert.equal(needsLanguageChoice(["ar"]), false);
});

test("plan language shows the chosen bodies, falling back to what exists", () => {
  assert.deepEqual(planLanguages("both", { en: {}, ar: {} }), ["en", "ar"]);
  assert.deepEqual(planLanguages("ar", { en: {}, ar: {} }), ["ar"]);
  assert.deepEqual(planLanguages("ar", { en: {} }), ["en"]);
  assert.deepEqual(planLanguages("both", null), []);
});

test("scale anchors use the Arabic pair only when it exists", () => {
  const labels = { min: "Never", max: "Always", min_ar: "أبداً", max_ar: "دائماً" };
  assert.deepEqual(scaleAnchors(labels, "ar"), { min: "أبداً", max: "دائماً" });
  assert.deepEqual(scaleAnchors(labels, "en"), { min: "Never", max: "Always" });
  assert.deepEqual(scaleAnchors({ min: "Low", max: "High" }, "ar"), { min: "Low", max: "High" });
  assert.equal(scaleAnchors(null, "en"), null);
});

const exam = (patch: Partial<CatalogueExam>): CatalogueExam => ({
  instrument_id: "i",
  code: "PY",
  title: "Python",
  level: 1,
  state: "available",
  requires_level: null,
  time_limit_minutes: 30,
  pass_mark: 8,
  languages: ["en"],
  open_request: null,
  last_result: null,
  ...patch,
});

test("catalogue ladder order, request rules and locked reason", () => {
  const subject: CatalogueSubject = {
    subject_id: "s",
    code: "PY",
    name: "Python",
    name_ar: "",
    exams: [
      exam({ level: 3, title: "C" }),
      exam({ level: 1, title: "A" }),
      exam({ level: null, title: "Z" }),
    ],
  };
  assert.deepEqual(
    levelLadder(subject).map((item) => item.title),
    ["A", "C", "Z"],
  );
  assert.equal(canRequest(exam({})), true);
  assert.equal(canRequest(exam({ open_request: "pending_hr" })), false);
  assert.equal(canRequest(exam({ open_request: "declined" })), true);
  assert.equal(canRequest(exam({ state: "locked", requires_level: 2 })), false);
  assert.equal(examStateText(exam({ state: "locked", requires_level: 2 })), "Pass level 2 first");
  assert.equal(examStateText(exam({ state: "passed" })), "Passed");
  assert.equal(canCancel("pending_leader"), true);
  assert.equal(canCancel("approved"), false);
  assert.match(requestErrorMessage("ASSESSMENT_REQUEST_OPEN"), /already have an open request/);
  assert.equal(requestErrorMessage("SOMETHING_ELSE"), "");
});

test("scores are never invented", () => {
  assert.equal(scoreText(7.25), "7.3");
  assert.equal(scoreText(0), "0.0");
  assert.equal(scoreText(null), null);
  const base = { exam: { level: 2 } } as Parameters<typeof resultVerdict>[0];
  assert.equal(resultVerdict({ ...base, state: "released", passed: false }).label, "Not yet");
  assert.equal(
    resultVerdict({ ...base, state: "awaiting_marking", passed: null }).label,
    "Being marked",
  );
});

test("open now lists the open survey and open assignments, soonest first", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const overview: OpenOverview = {
    assignments: [
      {
        id: "a",
        title: "Conduct",
        kind: "conduct",
        status: "assigned",
        closes_at: "2026-12-20T00:00:00Z",
      },
      { id: "b", title: "Done", kind: "questionnaire", status: "submitted", closes_at: null },
      {
        id: "c",
        title: "Wellbeing",
        kind: "wellbeing",
        status: "in_progress",
        closes_at: "2026-12-14T00:00:00Z",
      },
    ],
    survey: {
      window_id: "w",
      kind: "staff_survey",
      opens_at: "2026-12-10T00:00:00Z",
      closes_at: "2026-12-17T00:00:00Z",
      answered: false,
    },
    checkin: null,
  };
  assert.deepEqual(
    openNow(overview, now).map((item) => item.key),
    ["assignment:c", "survey:w", "assignment:a"],
  );
  assert.deepEqual(
    openNow({ ...overview, survey: { ...overview.survey!, answered: true } }, now).map(
      (item) => item.key,
    ),
    ["assignment:c", "assignment:a"],
  );
  assert.equal(pausesCapture("wellbeing"), "wellbeing");
  assert.equal(pausesCapture("staff_survey"), "survey");
  assert.equal(pausesCapture("conduct"), null);
});

// ---- agent G: alignment with the merged backend ------------------------------

test("paged meta follows the server's total_pages", () => {
  assert.equal(pageCount({ page: 1, page_size: 25, total: 51, total_pages: 3 }), 3);
  assert.equal(pageCount({ page: 1, page_size: 25, total: 0, total_pages: 0 }), 1);
  assert.equal(pageCount({ page_size: 10, total: 11 }), 2);
  assert.equal(pageCount(undefined), 1);
});

test("survey answers go out per section, blanks left out", () => {
  assert.deepEqual(
    surveyBody({ JS: { Q1: 6, Q2: null, Q3: "" }, PU: { Q1: 3 }, EMPTY: { Q1: null } }, "t1"),
    { answers: { JS: { Q1: 6 }, PU: { Q1: 3 } }, team_id: "t1" },
  );
  // No team means no team_id key at all.
  assert.deepEqual(surveyBody({ JS: { Q1: "na" } }, ""), { answers: { JS: { Q1: "na" } } });
});

test("check-ins pause screenshots under the wellbeing reason; unopened rows stay hidden", () => {
  assert.equal(pauseReason("checkin", true), "wellbeing");
  assert.equal(pauseReason("questionnaire", false), null);
  assert.equal(pauseReason("staff_survey"), "survey");
  const now = Date.parse("2026-12-21T12:00:00Z");
  const rows = openNow(
    {
      survey: null,
      checkin: null,
      assignments: [
        {
          id: "c",
          title: "Check-in",
          kind: "checkin",
          status: "assigned",
          closes_at: "2026-12-27T09:00:00Z",
          available: true,
          pauses_screenshots: true,
        },
        {
          id: "later",
          title: "Not open yet",
          kind: "questionnaire",
          status: "assigned",
          closes_at: "2027-01-27T09:00:00Z",
          available: false,
        },
      ],
    },
    now,
  );
  assert.deepEqual(
    rows.map((row) => [row.key, row.kind === "assignment" ? row.pause : null]),
    [["assignment:c", "wellbeing"]],
  );
});

test("plan periods read as a month", () => {
  assert.equal(periodText("2026-12-01"), "December 2026");
  assert.equal(periodText(""), "");
});

// ---- spec 013 review fixes: pause gate -------------------------------------------
import {
  capturePauseBody as reviewPauseBody,
  capMinutes as reviewCapMinutes,
  capturePauseGate as reviewPauseGate,
  mayRenewPause as reviewMayRenew,
} from "./model/employeeAssessments.ts";

test("questions show only once the pause is confirmed; the cap hides them", () => {
  assert.equal(reviewPauseGate(null, { confirmed: false, limit: false }), "off");
  assert.equal(reviewPauseGate("survey", { confirmed: false, limit: false }), "waiting");
  assert.equal(reviewPauseGate("survey", { confirmed: true, limit: false }), "ready");
  assert.equal(reviewPauseGate("wellbeing", { confirmed: true, limit: true }), "limit");
  assert.equal(reviewCapMinutes(1800), 30);
  assert.equal(reviewCapMinutes(20), 1);
});

test("a check-in pause names the check-in on screen; the staff survey does not", () => {
  assert.deepEqual(reviewPauseBody("wellbeing", "a-1"), {
    reason: "wellbeing",
    assignment_id: "a-1",
  });
  assert.deepEqual(reviewPauseBody("survey", "a-1"), { reason: "survey" });
  assert.deepEqual(reviewPauseBody("wellbeing"), { reason: "wellbeing" });
});

test("the page renews the pause only while visible and focused", () => {
  assert.equal(reviewMayRenew("visible", true), true);
  assert.equal(reviewMayRenew("visible", false), false);
  assert.equal(reviewMayRenew("hidden", true), false);
});

test("Take the exam opens the exam page signed in with the portal session", () => {
  const url = new URL(EXAM_TAKE_HREF, "https://example.invalid");
  assert.equal(url.pathname, "/exam");
  assert.equal(url.searchParams.get("continue"), "portal");
  // Only a marker: no token, email or code travels in the address.
  assert.deepEqual([...url.searchParams.keys()], ["continue"]);
});

test("a ready exam says its level and how it became ready", () => {
  const row = {
    exam: { instrument_id: "i", code: "PY-1", title: "Python", subject: "Python", level: 2 },
    origin: "employee",
    hr: { name: "HR", decided_at: "2026-12-14T09:00:00Z" },
  } as unknown as ExamRequest;
  assert.match(readyExamLine(row), /^Level 2, Approved /);
  assert.equal(
    readyExamLine({ ...row, origin: "hr_assign", exam: { ...row.exam, level: null } }),
    "Assigned by HR",
  );
});

test("sending several requests reports what was sent", () => {
  const ok = { title: "A", ok: true, message: "" };
  const bad = { title: "B", ok: false, message: "This level is locked." };
  assert.equal(batchSummary([ok]), "Request sent for approval.");
  assert.equal(batchSummary([ok, ok]), "2 requests sent for approval.");
  assert.equal(batchSummary([ok, bad]), "1 sent for approval, 1 not sent.");
  assert.equal(batchSummary([bad]), "The request was not sent.");
  assert.equal(batchSummary([bad, bad]), "None of the requests were sent.");
});

test("spec 022: the ready list says when a windowed exam opens or that it closed", async () => {
  const { readyWindowText } = await import("./model/employeeAssessments.ts");
  const base = { window_state: "open" as const } as Parameters<typeof readyWindowText>[0];
  assert.equal(readyWindowText(base), "");
  assert.match(
    readyWindowText({ ...base, window_state: "not_yet", available_from: "2027-01-14T09:00:00Z" }),
    /^opens \d{1,2} Jan, \d{2}:\d{2}$/,
  );
  assert.equal(readyWindowText({ ...base, window_state: "closed" }), "closed");
  assert.match(
    readyWindowText({ ...base, available_until: "2027-01-20T09:00:00Z" }),
    /^open until /,
  );
});
