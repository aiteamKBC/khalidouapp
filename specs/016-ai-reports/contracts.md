# Spec 016: AI assessment reports and downloadable survey insights

Owner brief of 15 Dec 2026 (parts 0 to 3). This file is the contract between
the lead and the parallel agents. AGENTS.md rules apply. Branch:
`feat/016-ai-reports`. Never use `backend/.env` or a non-local database.

## Decisions already taken

- Part 0 (answer sheet display by question, not marker mode) is DONE on this
  branch, commit c7b24e1. `assessment_results._sheet_item` classifies; sheet
  items now carry `mark_differs` (HR only) and every saved mark. Reuse
  `assessment_results.answer_sheet` logic; do not fork the classification.
- PDF engine: **WeasyPrint** on the server (owner choice). The PDF and the
  HTML download come from **one print template** with its own A4 design; it
  does not copy the web page. The web page just scrolls.
- Locally and on Windows CI, WeasyPrint needs Pango from MSYS2
  (`C:\msys64\mingw64\bin`). The renderer sets `WEASYPRINT_DLL_DIRECTORIES`
  to that folder on Windows when the variable is unset and the folder exists,
  **before** importing weasyprint. Import weasyprint lazily inside the render
  function so the API starts even when Pango is missing; a missing engine
  gives 503 `REPORT_PDF_UNAVAILABLE` on PDF only (HTML still works).
- Migration `20261215_000088` (one Alembic head), model
  `AssessmentReportSummary` (`assessment_report_summaries`). Agents never add
  migrations.
- Settings: `OPENAI_REPORT_MODEL` (empty = `OPENAI_PLAN_MODEL`; both empty =
  not set up), `OPENAI_REPORT_TIMEOUT_SECONDS` (default 60). Key stays
  `OPENAI_API_KEY`, backend only, never logged, never VITE_*.
- Dependencies: `Jinja2==3.1.6`, `weasyprint==70.0` (requirements.txt),
  `pypdf==7.4.0` (requirements-test.txt).

## Access

HR and general admin only (`AssessmentAccess.require_hr()`; general admin has
HR authority). Team leaders, employees and candidates get **403 from the
API**, not only a hidden button. Every summary generation and every download
is audit-logged (`record_audit_log`): who, whom (employee id), format,
attempt ids, language. Never log answers, keys, marking guides or AI text.

## Backend API (prefix /api/v1)

### GET /assessments/people/{employee_id}/report
Query: `attempt_ids` (repeatable; default all released attempts),
`language` (`en`|`ar`, default `en`).
Works for employees and candidates (a candidate is an employee row).
Response `data`:
```
{
  person: {id, name, kind: "employee"|"candidate", role, team},
     # role: candidate position applied for, else employee job_title ("" if none)
  language,
  attempts: [ {attempt_id, instrument_code, title, level, submitted_at,
               state, released: bool, selected: bool} ],
     # every submitted exam attempt of the person (newest first);
     # only released ones can be selected
  tiles: [ {attempt_id, code, title, score_total, pass_mark, passed,
            sections: [{name, score}]} ],          # selected, released only
  review_notes: [ {kind, attempt_id, code, item_number|null, text} ],
     # computed by the backend, never by AI. kind:
     # "no_key"        question with no answer key (marked by a person/AI)
     # "mark_differs"  saved mark disagrees with key (Part 0 rule)
     # "awaiting"      attempt still waiting for marking
     # "unreleased"    attempt not yet released (held or awaiting)
     # text in the report language
  sheets: [ <answer sheet dict, exactly as answer_sheet() builds it for HR> ],
  summary: null | {
     id, language, model, generated_at, generated_by (name),
     attempt_ids, stale: bool,
     text: { overview, strengths:[str], needs_checking:[str], next_step },
     history: [ {id, generated_at, generated_by, language} ]   # older rows
  },
  ai: { configured: bool },
  footer: { disclaimer, confidentiality }   # fixed strings, report language
}
```
`stale` = the stored fingerprint differs from the current fingerprint of the
same attempts, or the selected attempt set / language differs from the stored
one.

### POST /assessments/people/{employee_id}/report/summary
Body `{attempt_ids: [uuid], language: "en"|"ar"}` (at least one released
attempt). Calls OpenAI synchronously (timeout setting), validates, stores a
new row, supersedes the previous live row (kept as history), audits, returns
the GET view. Errors: 409 `REPORT_NOTHING_RELEASED`, 503
`REPORT_AI_NOT_CONFIGURED`, 502 `REPORT_AI_FAILED` (after one retry); the
existing summary stays unchanged on failure.

### GET /assessments/people/{employee_id}/report/download
Query: `format=pdf|html`, `attempt_ids`, `language`, `confirm_stale`
(bool). Returns the file (`Content-Disposition: attachment`), name
`<Name> - Assessment report - <YYYY-MM-DD>.pdf|.html` (unsafe characters
removed). If the summary is stale and `confirm_stale` is not true: 409
`REPORT_SUMMARY_STALE`. Without a summary the file has the answer sheets and a
"No summary yet" line. Audited (`assessment_report_downloaded`).

### GET /assessments/survey/windows/{window_id}/report/download
Query: `format=pdf|html`, optional `team_id`. Same generator and page-break
rules. Shows exactly what `/assessments/survey/insights` (same window/team)
and the stored ready AI reading show; never more. Permission
`assessments.survey.insights` plus HR. Audited
(`assessment_survey_report_downloaded`).

## What the AI is given (summary)
Test names, levels, pass marks, section scores, per-question result using
the Part 0 classification (correct / wrong / not answered / mark and range),
question text and section, marker feedback. Never pictures, email, phone,
employee code or ids. Answer keys only as right/wrong outcomes.

## Accuracy rules
- The AI writes text only. Every score, count and pass mark shown is rendered
  by the backend from saved results.
- Reject a reply that contains a digit string (Western or Arabic-Indic,
  normalised) not present in the supplied data; retry once, then fail with
  502. Word limits: overview <= 70 words, each strength / needs_checking
  item <= 25 words (max 3 each), next_step <= 40 words.
- No hiring decision, no personality or psychological claims, no averaging
  tests into one overall score (system prompt + a refusal check for words like
  "hire", "reject", "personality", "IQ" in either language).
- Fixed footer the AI cannot change:
  EN "AI-assisted reading; not a hiring decision or a psychological
  assessment." AR "قراءة بمساعدة الذكاء الاصطناعي؛ ليست قرار توظيف ولا تقييماً
  نفسياً." plus the answer sheet's confidentiality line.

## Print template rules (PDF and HTML are the same document)
- A4, its own design, self-contained HTML (pictures inlined as data URIs,
  fonts from the system, no external requests).
- Page 1: manager summary, exactly one page (shrink spacing first, then
  truncate AI text at its word limit; never spill). Arabic report = RTL;
  answer sheets keep the language the test was taken in.
- Each test's answer sheet starts on a new page.
- A question block (header, picture, options, answer given, correct answer,
  mark, feedback) is one unit: `break-inside: avoid; page-break-inside:
  avoid`. A block taller than a page may break only between options, never
  inside a picture, a table or one option.
- Headings `break-after: avoid`. Score tiles, tables, feedback boxes are
  unbreakable. Pictures: `max-width: 100%; max-height: 60vh`-equivalent of
  60% of the A4 content height.
- Each question block carries `data-block="q-<attempt>-<n>"` and an invisible
  start/end text marker for the page-split test (e.g. tiny white text
  `⟦q12⟧ ... ⟦/q12⟧`) so a pypdf/pdf.js page text check can prove no block spans
  two pages.
- Survey: one chart or one question with its results per unbreakable block.

## Frontend
- New route `/assessments/people/$employeeId/report` ("Assessment report"),
  HR only in the UI too. Links: candidate page ("Exams and results" section)
  and the employee profile's assessments tab (`PersonAssessmentsTable`).
- Page: attempt picker (released only, default all), language switch
  (العربية / English), summary card (AI label, generated by/at, stale banner
  "Results changed since this summary was written" + Regenerate), backend
  score tiles, review notes, then the answer sheets (reuse
  `AnswerSheetPage`'s sheet body component; extract it if needed, no copy).
- "Download PDF" / "Download HTML": fetch with auth, save the blob with the
  server's file name; on 409 stale ask "Download the old summary anyway?"
  then retry with `confirm_stale=true`.
- Survey insights page: "Download PDF" / "Download HTML" buttons.
- Follow frontend-design skill and existing admin tokens; Arabic RTL.
