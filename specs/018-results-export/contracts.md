# Spec 018: bulk export of assessment results: contract

Owner decisions: 16 Dec 2026. Branch `feat/018-results-export` from main
`d72c324`. Wave 0 (lead): migration `20261216_000089_assessment_exports`, model
`AssessmentExport`, settings, `openpyxl==3.1.5`. **No agent writes a migration.**

## Rules (from the brief, plus owner decisions)

1. HR and general admin only (`access.require_hr()`), in every route. Leaders
   and employees get 403 from the API. Candidates' own logins never reach these routes.
2. Released attempts only (`assessment_report._released`). Voided/reset attempts excluded.
3. Excel, CSV and the comparison PDF never contain answer keys, correct answers,
   marking guides or per-question answers. **Owner decision (16 Dec): the ZIP
   contains the existing individual report PDF per person, with correct
   answers** (`assessment_report_render.render_person_pdf`, unchanged). Its audit
   entry records `contains_answer_keys: true`.
4. Every export (and every summaries job) writes one audit entry:
   action `assessment_results_exported` (or `assessment_summaries_generated`),
   entity `assessment_export`, details `{format, scope, people_count,
   attempt_count, row_count}`. No names in the details.
5. Candidates past retention (`AssessmentCandidate.delete_after <= now`) are
   never exported, and neither are candidates whose personal details were deleted.
6. AI feedback = the stored live summary (`assessment_report._live_summary`),
   never generated silently. None → "Not generated". Stale
   (`assessment_report.is_stale`) → exported with `Stale` in its own column.
7. Up to `settings.assessment_export_sync_limit` (25) people: built in the
   request and returned as a ready job (with a download). Above: background
   (FastAPI `BackgroundTasks`, same pattern as AI marking), progress on the
   row, admin notification on ready/failed. Files expire after
   `assessment_export_ttl_hours` (24): the worker step and the download route
   delete the file and set `status='expired'`.
8. "Generate missing summaries": its own job (`kind='summaries'`), at most 50
   people per job, background always, same generator as the person report
   (`assessment_report.generate_summary`, language chosen by HR, all released
   attempts). Never started by an export.

## Scope (request body, shared by preview and export)

```json
{
  "source": "results" | "candidates",
  "people": ["<employee uuid>", ...] | null,      // ticked rows; null = filters
  "filters": {
    "team_id": "<uuid>" | null,
    "instrument_id": "<uuid>" | null,             // one test
    "date_from": "YYYY-MM-DD" | null,             // submitted_at, company day
    "date_to": "YYYY-MM-DD" | null,
    "person_type": "employee" | "candidate" | null,
    "outcome": "pass" | "not_yet" | null          // attempt passed or not
  },
  "format": "xlsx" | "csv" | "pdf" | "zip",       // export only
  "language": "en" | "ar"                         // PDF/ZIP text; default en
}
```
`source = candidates` forces `person_type = candidate`. When `people` is given
the filters still narrow the attempts (test, dates, outcome) but not the people.
Max 2,000 people per export (400 `EXPORT_TOO_LARGE`).

## Domain data (agent A: `app/services/assessment_export_data.py`)

`collect(db, access, scope) -> ExportData` (HR only, bounded batched queries, no per-person queries):

```python
ExportData = {
  "people": [Person],        # sorted: type, name
  "tests": [{"instrument_id","code","title"}],   # columns of the Summary sheet, sorted by code
  "people_count": int, "attempt_count": int,
}
Person = {
  "employee_id": str, "type": "employee"|"candidate", "name": str,
  "role": str,               # candidate: position applied for; employee: job title
  "team": str,               # candidate: team applied to; employee: team names joined ", "
  "attempts": [Attempt],     # released, in scope, sorted by code then submitted_at
  "summary": None | {"text": str, "strengths": [str], "needs_checking": [str],
                     "next_step": str, "language": "en"|"ar",
                     "generated_at": iso, "stale": bool},
  "notes": [{"code": str, "kind": str, "text": str}],   # render.group_notes, en
}
Attempt = {
  "attempt_id","instrument_id","code","title","score": float|None,
  "pass_mark": float|None, "passed": bool|None,
  "sections": [{"name": str, "score": float|None}],
  "correct": int, "wrong": int, "not_answered": int, "person_marked": int,
  "ai_marked": int,          # lead, at merge: the five counts add up to the questions
  "submitted_at": iso, "time_allowed_minutes": int|None,
  "left_page_count": int|None, "left_page_seconds": int|None,
  "marking_mode": "auto"|"mixed"|"ai"|"human",
  "feedback": str,           # overall marker feedback, may be ""
}
```
`preview(db, access, scope) -> {"people_count","attempt_count","missing_summaries","stale_summaries","sync": bool}`.

The per-question counts use the spec 016 Part 0 classification (same as the
answer sheet). No per-question text leaves this module.

## Builders

- Agent A, `app/services/assessment_export_files.py`:
  - `xlsx(data) -> bytes`: sheets **Summary**, **Results** and **Notes**. Each has a frozen header row,
    auto-filter and set widths. Every text cell goes through `safe_cell`.
  - `csv_bytes(data) -> bytes`: the Results sheet as UTF-8 with BOM, CRLF.
  - `safe_cell(value)`: prefixes `'` to any text starting with `= + - @` (also
    tab or CR). Numbers stay numbers in xlsx.
  - Column headers are fixed English labels (listed in the module, tested).
- Agent B, `app/services/assessment_export_pdf.py` plus templates
  `reports/comparison_report.html.j2`. Uses the 017 base/tokens/fonts:
  - `comparison_html(data, language) -> str`, `comparison_pdf(data, language) -> bytes`:
    a cover, a people × tests table (cells coloured pass/not yet plus the word,
    blank if not taken; header row repeats), then one page per person with score bars and the
    AI summary (or "Not generated", "Stale" chip). Rows and person pages never split
    (anchors `start-row-<n>`/`end-row-<n>`, `person-<n>`).
  - `zip_bytes(db, access, people, language) -> bytes`: one
    `render_person_pdf(build_report(...))` per person, named with
    `person_file_name`. Duplicate names get " (2)".

## Jobs and API (agent C)

Service `app/services/assessment_exports.py`, routes in `app/api/v1/assessments_exports.py`
(prefix `/assessments/admin`):

| Method | Path | Body / result |
|---|---|---|
| POST | `/exports/preview` | scope → preview |
| POST | `/exports` | scope + format → `ExportJob` (ready when sync, else queued) |
| GET | `/exports` | this admin's jobs, newest first, last 7 days |
| GET | `/exports/{id}` | `ExportJob` (poll for progress) |
| GET | `/exports/{id}/download` | the file (`content_disposition`), 410 `EXPORT_EXPIRED` |
| POST | `/exports/summaries` | `{people: [uuid] (≤50), language}` → `ExportJob` kind summaries |

```json
ExportJob = {"id","kind","format","status","progress_done","progress_total",
             "people_count","attempt_count","row_count","file_name",
             "error","created_at","finished_at","expires_at","download_ready": bool}
```
Notification on finish: `TaskNotification` with `admin_user_id`,
`notification_type` `assessment_export_ready` / `assessment_export_failed`,
message names the format and count, dedupe `assessment-export:<id>`.
The worker (`app/jobs/hci.py`) gains a step: expire old files, and requeue
jobs stuck in `running` for more than 30 minutes as `failed`.
File names: `Assessment results - <YYYY-MM-DD>.xlsx|.csv`,
`Assessment comparison - <date>.pdf`, `Assessment reports - <date>.zip`.

## Web (agent D)

Files are in `frontend/admin-dashboard/src/features/assessments/`:
- `api/admin-exports.ts`, `queries/exports.ts`, `model/exports.ts`.
- `components/admin/ExportDialog.tsx`: format choice; scope "ticked rows (N)" or "everything
  matching the filters"; live preview "N people, M attempts"; the missing
  summaries count with a "Generate missing summaries first" button (separate
  confirm, max 50) and a stale count. It then shows progress, and the download when ready.
- `components/admin/ExportsPanel.tsx`: recent exports with status, progress and download.
- An Export button on Results (HR only) and Candidates (HR only). Results gains filters for
  test, date range, person type and pass/not yet, plus row checkboxes.
